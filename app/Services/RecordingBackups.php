<?php

namespace App\Services;

use Illuminate\Http\UploadedFile;
use RuntimeException;

/**
 * RecordingBackups
 *
 * Sound Recorder's copy of a recording in progress, for accounts with a drive:
 * while recording, each second of sound is sent here, so a window closed mid-way (or a computer switched off) loses
 * nothing, and nothing of it stays in the browser, where the next person on a shared computer could reach it. When
 * the recording is saved the copy is dropped; one left behind is put together and saved the next time Sound Recorder
 * opens, on any computer. A guest keeps its copy in the browser instead, with its drive.
 *
 * Kept in storage/app/recording-backups/<user>/<id>/: the parts (000000.part, 000001.part, ...) in the order
 * recorded, which make the recording when joined (MediaRecorder's pieces of one stream), and meta.json (name, type,
 * length, markers). A copy not touched for a week is cleared.
 */
class RecordingBackups
{
    /** How many parts one recording may have (a second each: about 28 hours). */
    const MAX_PARTS = 100000;

    /**
     * Adds a part of a recording, and its details when given.
     *
     * @param  array<string, mixed>|null  $meta
     */
    public function put(int|string $user, string $id, int $part, UploadedFile $file, ?array $meta): void
    {
        if ($part < 0 || $part >= self::MAX_PARTS) {
            throw new RuntimeException('That part isn’t one of the recording’s.');
        }
        $dir = $this->dir($user, $id, true);
        $maxMb = max(1, (int) config('liteos.media.max_mb'));
        if ($this->size($dir) + $file->getSize() > $maxMb * 1024 * 1024) {
            throw new RuntimeException("The recording is larger than the server keeps ($maxMb MB).");
        }
        $file->move($dir, str_pad((string) $part, 6, '0', STR_PAD_LEFT).'.part');
        if ($meta !== null) {
            file_put_contents($dir.'/meta.json', json_encode($this->cleanMeta($meta)));
        }
    }

    /**
     * The recordings left behind: [{ id, meta, parts, size }], oldest first.
     *
     * @return list<array{id: string, meta: array<string, mixed>, parts: int, size: int}>
     */
    public function leftovers(int|string $user): array
    {
        $this->sweep();
        $root = $this->root($user);
        $out = [];
        foreach (glob($root.'/*', GLOB_ONLYDIR) ?: [] as $dir) {
            $parts = glob($dir.'/*.part') ?: [];
            if (! $parts) {
                $this->remove($dir);

                continue;
            }
            $meta = json_decode((string) @file_get_contents($dir.'/meta.json'), true);
            $out[] = ['id' => basename($dir), 'meta' => is_array($meta) ? $meta : [], 'parts' => count($parts), 'size' => $this->size($dir), 'at' => filemtime($dir)];
        }
        usort($out, fn ($a, $b) => $a['at'] <=> $b['at']);

        return array_map(fn ($r) => array_diff_key($r, ['at' => 1]), $out);
    }

    /**
     * The parts of a recording left behind, in order, to be sent joined.
     *
     * @return list<string>
     */
    public function parts(int|string $user, string $id): array
    {
        $dir = $this->dir($user, $id, false);
        $parts = glob($dir.'/*.part') ?: [];
        sort($parts);
        if (! $parts) {
            throw new RuntimeException('That recording isn’t on the server.');
        }

        return $parts;
    }

    /**
     * The type a recording left behind was recorded in.
     */
    public function type(int|string $user, string $id): string
    {
        $meta = json_decode((string) @file_get_contents($this->dir($user, $id, false).'/meta.json'), true);
        $type = is_array($meta) ? (string) ($meta['type'] ?? '') : '';

        return preg_match('#^audio/(webm|ogg|mp4)(;[ a-z0-9=.,]*)?$#i', $type) ? $type : 'audio/webm';
    }

    /**
     * A recording's copy let go (it was saved, or recovered).
     */
    public function drop(int|string $user, string $id): void
    {
        $this->remove($this->dir($user, $id, false));
    }

    /**
     * @param  array<string, mixed>  $meta
     * @return array<string, mixed>
     */
    private function cleanMeta(array $meta): array
    {
        $markers = [];
        foreach (array_slice(is_array($meta['markers'] ?? null) ? $meta['markers'] : [], 0, 500) as $m) {
            if (is_array($m) && is_numeric($m['t'] ?? null)) {
                $markers[] = ['t' => (float) $m['t'], 'name' => mb_substr((string) ($m['name'] ?? ''), 0, 120)];
            }
        }

        return [
            'name' => mb_substr(trim((string) ($meta['name'] ?? '')), 0, 120) ?: 'Recording',
            'type' => mb_substr((string) ($meta['type'] ?? 'audio/webm'), 0, 60),
            'ms' => max(0, (int) ($meta['ms'] ?? 0)),
            'markers' => $markers,
        ];
    }

    private function root(int|string $user): string
    {
        return storage_path('app/recording-backups/'.preg_replace('/[^A-Za-z0-9_-]/', '', (string) $user));
    }

    private function dir(int|string $user, string $id, bool $create): string
    {
        if (! preg_match('/^[a-z0-9]{1,16}$/', $id)) {
            throw new RuntimeException('That isn’t a recording’s name.');
        }
        $dir = $this->root($user).'/'.$id;
        if ($create && ! is_dir($dir)) {
            mkdir($dir, 0775, true);
        }

        return $dir;
    }

    private function size(string $dir): int
    {
        $n = 0;
        foreach (glob($dir.'/*') ?: [] as $f) {
            $n += is_file($f) ? (int) filesize($f) : 0;
        }

        return $n;
    }

    private function remove(string $dir): void
    {
        foreach (glob($dir.'/*') ?: [] as $f) {
            @unlink($f);
        }
        @rmdir($dir);
    }

    /**
     * Clears copies nobody came back for in a week.
     */
    private function sweep(): void
    {
        foreach (glob(storage_path('app/recording-backups/*/*'), GLOB_ONLYDIR) ?: [] as $dir) {
            if (filemtime($dir) < time() - 7 * 86400) {
                $this->remove($dir);
            }
        }
    }
}
