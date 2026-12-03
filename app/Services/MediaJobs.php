<?php

namespace App\Services;

use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;
use RuntimeException;
use Symfony\Component\Process\Process;

/**
 * MediaJobs
 *
 * The server's media work (docs: liteapps/docs/media-roadmap.md, M1): sound turned into another format, or a part of
 * it kept, with ffmpeg, so a thin client never decodes or encodes it. The browser sends the file (a guest's files and a
 * USB stick's are in the browser, so it always sends it), gets back a one-time result to fetch, and saves that where it
 * wants. Only ffmpeg and ffprobe run, with arguments built here from a short list of formats; nothing the user sends
 * reaches the command line but numbers.
 *
 * How many run at once is capped for the whole server and for each account (config liteos.media). Each running job
 * keeps a slot in the cache with the time it started; a slot older than the longest a job may run is free again, so a
 * worker that died never keeps one. Results wait in storage/app/media-jobs for a while, then are cleared.
 */
class MediaJobs
{
    /**
     * Each format: the extension written, its type, and the encoder's arguments ({k} the bit rate in kb/s, {r} the
     * sample rate).
     *
     * @var array<string, array{ext: string, mime: string, args: list<string>}>
     */
    const FORMATS = [
        'mp3' => ['ext' => 'mp3', 'mime' => 'audio/mpeg', 'args' => ['-c:a', 'libmp3lame', '-b:a', '{k}k']],
        'm4a' => ['ext' => 'm4a', 'mime' => 'audio/mp4', 'args' => ['-c:a', 'aac', '-b:a', '{k}k', '-movflags', '+faststart']],
        'aac' => ['ext' => 'aac', 'mime' => 'audio/aac', 'args' => ['-c:a', 'aac', '-b:a', '{k}k', '-f', 'adts']],
        'wav' => ['ext' => 'wav', 'mime' => 'audio/wav', 'args' => ['-c:a', 'pcm_s16le', '-ar', '{r}']],
        'flac' => ['ext' => 'flac', 'mime' => 'audio/flac', 'args' => ['-c:a', 'flac']],
        'ogg' => ['ext' => 'ogg', 'mime' => 'audio/ogg', 'args' => ['-c:a', 'libopus', '-b:a', '{k}k']],
        'oga' => ['ext' => 'oga', 'mime' => 'audio/ogg', 'args' => ['-c:a', 'libopus', '-b:a', '{k}k', '-f', 'ogg']],
        'opus' => ['ext' => 'opus', 'mime' => 'audio/ogg', 'args' => ['-c:a', 'libopus', '-b:a', '{k}k']],
        'webm' => ['ext' => 'webm', 'mime' => 'audio/webm', 'args' => ['-c:a', 'libopus', '-b:a', '{k}k']],
    ];

    /**
     * Quality, as Sound Recorder's Settings name it: the bit rate (kb/s) for each lossy format, the sample rate for WAV.
     *
     * @var array<string, array<string, int>>
     */
    const QUALITY = [
        'low' => ['mp3' => 64, 'm4a' => 64, 'aac' => 64, 'ogg' => 32, 'oga' => 32, 'opus' => 32, 'webm' => 32, 'wav' => 16000],
        'medium' => ['mp3' => 128, 'm4a' => 96, 'aac' => 96, 'ogg' => 64, 'oga' => 64, 'opus' => 64, 'webm' => 64, 'wav' => 44100],
        'high' => ['mp3' => 192, 'm4a' => 160, 'aac' => 160, 'ogg' => 128, 'oga' => 128, 'opus' => 128, 'webm' => 128, 'wav' => 48000],
    ];

    /**
     * Whether ffmpeg and ffprobe can be run here (remembered for a minute).
     */
    public function available(): bool
    {
        return Cache::remember('media-jobs:available', 60, function () {
            try {
                $p = new Process([$this->bin('ffmpeg'), '-version']);
                $p->setTimeout(10)->run();
                $q = new Process([$this->bin('ffprobe'), '-version']);
                $q->setTimeout(10)->run();

                return $p->isSuccessful() && $q->isSuccessful();
            } catch (\Throwable) {
                return false;
            }
        });
    }

    /**
     * Turns a sound file into another format, keeping only the parts given (milliseconds) when there are any. The
     * quality is low, medium or high, or "same" to keep about the bit rate the file had (for a trim).
     *
     * @param  list<array{0: float, 1: float}>  $keep
     * @return array{id: string, size: int, ms: int, mime: string, ext: string}
     */
    public function audio(UploadedFile $file, string $to, string $quality, array $keep, int|string $user): array
    {
        $format = self::FORMATS[$to] ?? throw new RuntimeException('Sound can’t be saved as '.strtoupper($to).'.');
        $maxMb = max(1, (int) config('liteos.media.max_mb'));
        if ($file->getSize() > $maxMb * 1024 * 1024) {
            throw new RuntimeException("The file is larger than the server takes ($maxMb MB).");
        }
        if (! $this->available()) {
            throw new RuntimeException('The server can’t convert sound: ffmpeg isn’t installed there.');
        }

        $slot = $this->take($user);
        $dir = $this->dir();
        $in = $dir.'/'.Str::uuid()->toString().'.in';
        $id = Str::uuid()->toString();
        $out = $dir.'/'.$id.'.'.$format['ext'];
        try {
            $file->move($dir, basename($in));
            $probe = $this->probe($in);
            $max = (int) config('liteos.media.max_seconds');
            if ($probe['seconds'] <= 0) {
                throw new RuntimeException('That isn’t a sound file the server can read.');
            }
            if ($max > 0 && $probe['seconds'] > $max) {
                throw new RuntimeException('The recording is longer than the server takes ('.intdiv($max, 60).' minutes).');
            }

            $rate = self::QUALITY[$quality][$to] ?? null;
            if ($quality === 'same' || $rate === null) {
                $rate = $to === 'wav' ? ($probe['sampleRate'] ?: 48000) : max(32, min(320, (int) round(($probe['bitRate'] ?: 128000) / 1000)));
            }
            $args = array_map(fn ($a) => strtr($a, ['{k}' => (string) $rate, '{r}' => (string) $rate]), $format['args']);

            $cmd = [$this->bin('ffmpeg'), '-hide_banner', '-nostdin', '-y', '-i', $in, '-vn', '-map_metadata', '-1'];
            $ranges = $this->ranges($keep, $probe['seconds'] * 1000);
            if ($ranges) {
                $parts = [];
                $labels = '';
                foreach ($ranges as $i => [$a, $z]) {
                    $parts[] = sprintf('[0:a:0]atrim=start=%.3F:end=%.3F,asetpts=PTS-STARTPTS[a%d]', $a / 1000, $z / 1000, $i);
                    $labels .= "[a$i]";
                }
                $cmd = array_merge($cmd, ['-filter_complex', implode(';', $parts).';'.$labels.'concat=n='.count($ranges).':v=0:a=1[out]', '-map', '[out]']);
            } else {
                $cmd = array_merge($cmd, ['-map', '0:a:0']);
            }
            $cmd = array_merge($cmd, $args, [$out]);

            $p = new Process($cmd);
            $p->setTimeout(max(10, (int) config('liteos.media.timeout')))->run();
            if (! $p->isSuccessful() || ! is_file($out) || filesize($out) === 0) {
                @unlink($out);
                throw new RuntimeException('The server couldn’t convert the sound.');
            }
            $ms = (int) round($this->probe($out)['seconds'] * 1000);
            Cache::put('media-jobs:result:'.$id, ['user' => (string) $user, 'path' => $out, 'mime' => $format['mime']], now()->addMinutes(30));

            return ['id' => $id, 'size' => (int) filesize($out), 'ms' => $ms, 'mime' => $format['mime'], 'ext' => $format['ext']];
        } finally {
            @unlink($in);
            $this->free($user, $slot);
            $this->sweep();
        }
    }

    /**
     * A finished result, for the account that asked for it: [path, mime], or null. It can be fetched once.
     *
     * @return array{0: string, 1: string}|null
     */
    public function result(string $id, int|string $user): ?array
    {
        if (! Str::isUuid($id)) {
            return null;
        }
        $r = Cache::get('media-jobs:result:'.$id);
        if (! is_array($r) || $r['user'] !== (string) $user || ! is_file($r['path'])) {
            return null;
        }
        Cache::forget('media-jobs:result:'.$id);

        return [$r['path'], $r['mime']];
    }

    /**
     * The length, bit rate and sample rate of a file, from ffprobe.
     *
     * @return array{seconds: float, bitRate: int, sampleRate: int}
     */
    private function probe(string $path): array
    {
        $p = new Process([$this->bin('ffprobe'), '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'format=duration,bit_rate:stream=sample_rate', '-of', 'json', $path]);
        $p->setTimeout(30)->run();
        $j = json_decode($p->getOutput(), true) ?: [];

        return [
            'seconds' => (float) ($j['format']['duration'] ?? 0),
            'bitRate' => (int) ($j['format']['bit_rate'] ?? 0),
            'sampleRate' => (int) ($j['streams'][0]['sample_rate'] ?? 0),
        ];
    }

    /**
     * The parts to keep, cleaned: in order, within the file, at most 50, each longer than a few milliseconds.
     *
     * @param  list<mixed>  $keep
     * @return list<array{0: float, 1: float}>
     */
    private function ranges(array $keep, float $totalMs): array
    {
        $out = [];
        foreach (array_slice($keep, 0, 50) as $r) {
            if (! is_array($r) || count($r) < 2 || ! is_numeric($r[0]) || ! is_numeric($r[1])) {
                continue;
            }
            $a = max(0.0, min($totalMs, (float) $r[0]));
            $z = max(0.0, min($totalMs, (float) $r[1]));
            if ($z - $a > 5) {
                $out[] = [$a, $z];
            }
        }
        usort($out, fn ($x, $y) => $x[0] <=> $y[0]);

        return $out;
    }

    private function bin(string $name): string
    {
        return (string) config('liteos.media.'.$name, $name);
    }

    private function dir(): string
    {
        $dir = storage_path('app/media-jobs');
        if (! is_dir($dir)) {
            mkdir($dir, 0775, true);
        }

        return $dir;
    }

    /**
     * Clears results nobody fetched (older than an hour).
     */
    private function sweep(): void
    {
        foreach (glob($this->dir().'/*') ?: [] as $f) {
            if (is_file($f) && filemtime($f) < time() - 3600) {
                @unlink($f);
            }
        }
    }

    /**
     * Takes a slot for the account, or says why there's none: the server's, or the account's, are all in use.
     */
    private function take(int|string $user): string
    {
        $id = bin2hex(random_bytes(8));
        try {
            $error = Cache::lock('media-jobs:slots:lock', 5)->block(3, function () use ($user, $id) {
                $slots = $this->fresh(Cache::get('media-jobs:slots', []));
                if (count($slots) >= max(1, (int) config('liteos.media.jobs'))) {
                    return 'The server is busy with other sound and video. Try again in a moment.';
                }
                $mine = array_filter($slots, fn ($s) => $s['user'] === (string) $user);
                if (count($mine) >= max(1, (int) config('liteos.media.jobs_per_user'))) {
                    return 'You already have sound being converted. Wait for it to finish.';
                }
                $slots[$id] = ['user' => (string) $user, 'at' => time()];
                Cache::put('media-jobs:slots', $slots, 86400);

                return null;
            });
        } catch (LockTimeoutException) {
            $error = 'The server is busy. Try again in a moment.';
        }
        if ($error) {
            throw new RuntimeException($error);
        }

        return $id;
    }

    private function free(int|string $user, string $id): void
    {
        try {
            Cache::lock('media-jobs:slots:lock', 5)->block(3, function () use ($id) {
                $slots = $this->fresh(Cache::get('media-jobs:slots', []));
                unset($slots[$id]);
                Cache::put('media-jobs:slots', $slots, 86400);
            });
        } catch (LockTimeoutException) {
            /* the slot frees itself once it's older than a job may run */
        }
    }

    /**
     * @param  array<string, array{user: string, at: int}>  $slots
     * @return array<string, array{user: string, at: int}>
     */
    private function fresh(array $slots): array
    {
        $oldest = time() - max(10, (int) config('liteos.media.timeout')) - 60;

        return array_filter($slots, fn ($s) => is_array($s) && ($s['at'] ?? 0) >= $oldest);
    }
}
