<?php

namespace App\Services;

use GdImage;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * PictureJobs
 *
 * Very large pictures for Photos (docs: liteapps/docs/media-roadmap.md, Photos phase 5): a picture over what the
 * browser saves itself (16 megapixels) is decoded here with GD, so a 48-megapixel phone photo never has to fit in a thin
 * client's memory.
 *
 *   open()    the picture is sent once, decoded, turned as its EXIF orientation says, and kept as a GD2 file, which
 *             can be read a part at a time; it gives an id and the picture's width and height (as it shows).
 *   region()  a part of it, at a scale, as PNG (or JPEG for a preview): the editor's preview, and the pixels each band
 *             of the saved picture is drawn from.
 *   band()    a band of the edited picture, drawn by the browser from a region, as PNG.
 *   join()    the bands put together in one picture, saved as JPEG, PNG or WebP, and handed over as a one-time result
 *             (MediaJobs' /os/media/result), which the browser saves where it wants.
 *   close()   the picture let go, when the editor moves on.
 *
 * Only the account that opened a picture can read it or add to it. What's kept waits in storage/app/picture-jobs for an
 * hour at most. Decoding and joining take a lot of memory, so only a few run at once on the server (config
 * liteos.media.pictures).
 */
class PictureJobs
{
    /** @var array<string, array{0: string, 1: string}> */
    const FORMATS = ['jpeg' => ['jpg', 'image/jpeg'], 'png' => ['png', 'image/png'], 'webp' => ['webp', 'image/webp']];

    /**
     * Decodes a picture and keeps it to be read a part at a time.
     *
     * @return array{id: string, w: int, h: int, alpha: bool}
     */
    public function open(UploadedFile $file, int|string $user): array
    {
        $maxMb = max(1, (int) config('liteos.media.max_mb'));
        if ($file->getSize() > $maxMb * 1024 * 1024) {
            throw new RuntimeException("The picture is larger than the server takes ($maxMb MB).");
        }
        $path = $file->getRealPath();
        $info = @getimagesize($path);
        if (! $info || ! $info[0] || ! $info[1]) {
            throw new RuntimeException('That isn’t a picture the server can read.');
        }
        [$rw, $rh] = [(int) $info[0], (int) $info[1]];
        $maxMp = max(1, (int) config('liteos.media.picture_max_mp'));
        if ($rw * $rh > $maxMp * 1_000_000) {
            throw new RuntimeException("The picture is larger than the server edits ($maxMp megapixels).");
        }

        return $this->heavy(function () use ($path, $info, $rw, $rh, $user) {
            $this->roomFor($rw * $rh);
            $im = $this->decode($path, (int) $info[2]);
            $orientation = 1;
            if ((int) $info[2] === IMAGETYPE_JPEG && function_exists('exif_read_data')) {
                $exif = @exif_read_data($path);
                $orientation = (int) ($exif['Orientation'] ?? 1);
                if ($orientation < 1 || $orientation > 8) {
                    $orientation = 1;
                }
            }
            $alpha = in_array((int) $info[2], [IMAGETYPE_PNG, IMAGETYPE_WEBP, IMAGETYPE_GIF], true);
            $id = Str::uuid()->toString();
            imagesavealpha($im, true);
            imagegd2($im, $this->dir().'/'.$id.'.gd2', 256, IMG_GD2_RAW);
            imagedestroy($im);
            [$w, $h] = $orientation >= 5 ? [$rh, $rw] : [$rw, $rh];
            Cache::put('picture-jobs:'.$id, ['user' => (string) $user, 'rw' => $rw, 'rh' => $rh, 'w' => $w, 'h' => $h, 'o' => $orientation, 'alpha' => $alpha], now()->addHour());
            $this->sweep();

            return ['id' => $id, 'w' => $w, 'h' => $h, 'alpha' => $alpha];
        });
    }

    /**
     * A part of an open picture (x, y, w, h in its pixels as it shows), scaled by s (at most 1), as [bytes, mime]: PNG,
     * or JPEG when asked for a preview of a picture with no transparency.
     *
     * @return array{0: string, 1: string}
     */
    public function region(string $id, int|string $user, int $x, int $y, int $w, int $h, float $s, bool $preview): array
    {
        $m = $this->meta($id, $user);
        $x = max(0, min($m['w'] - 1, $x));
        $y = max(0, min($m['h'] - 1, $y));
        $w = max(1, min($m['w'] - $x, $w));
        $h = max(1, min($m['h'] - $y, $h));
        $s = max(0.01, min(1.0, $s));
        $ow = max(1, (int) round($w * $s));
        $oh = max(1, (int) round($h * $s));
        if ($ow * $oh > 16_000_000) {
            throw new RuntimeException('That part of the picture is too large to send at once.');
        }
        $this->roomFor($w * $h + $ow * $oh);

        [$rx, $ry, $rw, $rh] = $this->toRaw($m, $x, $y, $w, $h);
        $part = @imagecreatefromgd2part($this->dir().'/'.$id.'.gd2', $rx, $ry, $rw, $rh);
        if (! $part) {
            throw new RuntimeException('The picture isn’t on the server any more. Open it again.');
        }
        $part = $this->orient($part, $m['o']);
        if ($ow !== $w || $oh !== $h) {
            $small = $this->canvas($ow, $oh, $m['alpha']);
            imagecopyresampled($small, $part, 0, 0, 0, 0, $ow, $oh, imagesx($part), imagesy($part));
            imagedestroy($part);
            $part = $small;
        }
        ob_start();
        if ($preview && ! $m['alpha']) {
            imagejpeg($part, null, 92);
            $mime = 'image/jpeg';
        } else {
            imagesavealpha($part, true);
            imagepng($part, null, 1);
            $mime = 'image/png';
        }
        imagedestroy($part);

        return [(string) ob_get_clean(), $mime];
    }

    /**
     * A band of the edited picture (the index-th from the top), as the browser drew it.
     */
    public function band(string $id, int|string $user, int $index, UploadedFile $file): void
    {
        $this->meta($id, $user);
        if ($index < 0 || $index > 999) {
            throw new RuntimeException('That band isn’t one of the picture’s.');
        }
        $info = @getimagesize($file->getRealPath());
        if (! $info || (int) $info[2] !== IMAGETYPE_PNG) {
            throw new RuntimeException('A band has to be a PNG picture.');
        }
        $file->move($this->dir(), $id.'.b'.str_pad((string) $index, 3, '0', STR_PAD_LEFT).'.png');
    }

    /**
     * The bands joined into one w × h picture in a format (quality 1 to 100 for JPEG and WebP), kept as a result to be
     * fetched once (MediaJobs::result). The bands are then let go; the picture stays until close(), so it can be saved again.
     *
     * @return array{id: string, size: int, mime: string, ext: string}
     */
    public function join(string $id, int|string $user, int $w, int $h, int $count, string $format, int $quality): array
    {
        $m = $this->meta($id, $user);
        [$ext, $mime] = self::FORMATS[$format] ?? throw new RuntimeException('Pictures can’t be saved as '.strtoupper($format).'.');
        $maxMp = max(1, (int) config('liteos.media.picture_max_mp'));
        if ($w < 1 || $h < 1 || $w * $h > $maxMp * 1_000_000) {
            throw new RuntimeException("The saved picture would be larger than the server makes ($maxMp megapixels).");
        }
        if ($count < 1 || $count > 1000) {
            throw new RuntimeException('The picture has no bands to join.');
        }
        $quality = max(1, min(100, $quality));

        return $this->heavy(function () use ($id, $user, $w, $h, $count, $format, $ext, $mime, $quality) {
            $this->roomFor($w * $h);
            $alpha = $format !== 'jpeg';
            $out = $this->canvas($w, $h, $alpha);
            if (! $alpha) {
                imagefill($out, 0, 0, imagecolorallocate($out, 255, 255, 255));
                imagealphablending($out, true);
            }
            $y = 0;
            for ($i = 0; $i < $count; $i++) {
                $f = $this->dir().'/'.$id.'.b'.str_pad((string) $i, 3, '0', STR_PAD_LEFT).'.png';
                $b = is_file($f) ? @imagecreatefrompng($f) : false;
                if (! $b) {
                    imagedestroy($out);
                    throw new RuntimeException('A part of the picture didn’t reach the server. Save it again.');
                }
                imagecopy($out, $b, 0, $y, 0, 0, min($w, imagesx($b)), imagesy($b));
                $y += imagesy($b);
                imagedestroy($b);
            }
            if ($y < $h) {
                imagedestroy($out);
                throw new RuntimeException('A part of the picture didn’t reach the server. Save it again.');
            }
            $rid = Str::uuid()->toString();
            $dir = storage_path('app/media-jobs');
            if (! is_dir($dir)) {
                mkdir($dir, 0775, true);
            }
            $file = $dir.'/'.$rid.'.'.$ext;
            $ok = match ($format) {
                'jpeg' => imagejpeg($out, $file, $quality),
                'png' => imagesavealpha($out, true) && imagepng($out, $file, 6),
                'webp' => imagesavealpha($out, true) && imagewebp($out, $file, $quality),
            };
            imagedestroy($out);
            if (! $ok || ! is_file($file) || filesize($file) === 0) {
                @unlink($file);
                throw new RuntimeException('The server couldn’t save the picture.');
            }
            Cache::put('media-jobs:result:'.$rid, ['user' => (string) $user, 'path' => $file, 'mime' => $mime], now()->addMinutes(30));
            foreach (glob($this->dir().'/'.$id.'.b*.png') ?: [] as $f) {
                @unlink($f);
            }

            return ['id' => $rid, 'size' => (int) filesize($file), 'mime' => $mime, 'ext' => $ext];
        });
    }

    /**
     * Lets an open picture go, with any bands sent for it.
     */
    public function close(string $id, int|string $user): void
    {
        $this->meta($id, $user);
        foreach (glob($this->dir().'/'.$id.'.*') ?: [] as $f) {
            @unlink($f);
        }
        Cache::forget('picture-jobs:'.$id);
    }

    /**
     * @return array{user: string, rw: int, rh: int, w: int, h: int, o: int, alpha: bool}
     */
    private function meta(string $id, int|string $user): array
    {
        $m = Str::isUuid($id) ? Cache::get('picture-jobs:'.$id) : null;
        if (! is_array($m) || $m['user'] !== (string) $user || ! is_file($this->dir().'/'.$id.'.gd2')) {
            throw new RuntimeException('The picture isn’t on the server any more. Open it again.');
        }

        return $m;
    }

    private function decode(string $path, int $type): GdImage
    {
        $im = match ($type) {
            IMAGETYPE_JPEG => @imagecreatefromjpeg($path),
            IMAGETYPE_PNG => @imagecreatefrompng($path),
            IMAGETYPE_WEBP => @imagecreatefromwebp($path),
            IMAGETYPE_GIF => @imagecreatefromgif($path),
            IMAGETYPE_BMP => @imagecreatefrombmp($path),
            IMAGETYPE_AVIF => function_exists('imagecreatefromavif') ? @imagecreatefromavif($path) : false,
            default => false,
        };
        if (! $im) {
            throw new RuntimeException('The server couldn’t read the picture. It may be damaged.');
        }
        if (! imageistruecolor($im)) {
            imagepalettetotruecolor($im);
        }

        return $im;
    }

    /**
     * The part of the picture as stored (before its EXIF orientation) that a part as it shows comes from.
     *
     * @param  array{rw: int, rh: int, o: int}  $m
     * @return array{0: int, 1: int, 2: int, 3: int}
     */
    private function toRaw(array $m, int $x, int $y, int $w, int $h): array
    {
        $rw = $m['rw'];
        $rh = $m['rh'];
        $map = fn (int $px, int $py): array => match ($m['o']) {
            2 => [$rw - $px, $py],
            3 => [$rw - $px, $rh - $py],
            4 => [$px, $rh - $py],
            5 => [$py, $px],
            6 => [$py, $rh - $px],
            7 => [$rw - $py, $rh - $px],
            8 => [$rw - $py, $px],
            default => [$px, $py],
        };
        [$ax, $ay] = $map($x, $y);
        [$bx, $by] = $map($x + $w, $y + $h);

        return [min($ax, $bx), min($ay, $by), abs($bx - $ax), abs($by - $ay)];
    }

    /**
     * A part as stored turned the way it shows (EXIF orientation 2 to 8).
     */
    private function orient(GdImage $im, int $o): GdImage
    {
        if ($o === 2) {
            imageflip($im, IMG_FLIP_HORIZONTAL);
        } elseif ($o === 3) {
            imageflip($im, IMG_FLIP_BOTH);
        } elseif ($o === 4) {
            imageflip($im, IMG_FLIP_VERTICAL);
        } elseif ($o >= 5) {
            $turned = imagerotate($im, $o === 8 ? 90 : 270, 0);
            imagedestroy($im);
            $im = $turned;
            if ($o === 5) {
                imageflip($im, IMG_FLIP_HORIZONTAL);
            } elseif ($o === 7) {
                imageflip($im, IMG_FLIP_VERTICAL);
            }
        }

        return $im;
    }

    private function canvas(int $w, int $h, bool $alpha): GdImage
    {
        $c = imagecreatetruecolor($w, $h);
        if ($alpha) {
            imagealphablending($c, false);
            imagefill($c, 0, 0, imagecolorallocatealpha($c, 0, 0, 0, 127));
            imagesavealpha($c, true);
        }

        return $c;
    }

    /**
     * Raises PHP's memory limit for this request enough for a picture of this many pixels (GD keeps 4 bytes a pixel).
     */
    private function roomFor(int $pixels): void
    {
        $need = $pixels * 5 + 128 * 1024 * 1024;
        $limit = (string) ini_get('memory_limit');
        if ($limit === '-1') {
            return;
        }
        $have = (int) $limit * match (strtolower(substr($limit, -1))) {
            'g' => 1024 ** 3,
            'm' => 1024 ** 2,
            'k' => 1024,
            default => 1,
        };
        if ($have < $need) {
            ini_set('memory_limit', (string) (int) ceil($need / 1024 / 1024).'M');
        }
    }

    /**
     * Runs a step that takes a lot of memory, when one of the server's few places for it is free.
     *
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    private function heavy(callable $fn): mixed
    {
        $n = max(1, (int) config('liteos.media.pictures'));
        for ($i = 0; $i < $n; $i++) {
            $lock = Cache::lock('picture-jobs:slot:'.$i, 300);
            if ($lock->get()) {
                try {
                    return $fn();
                } finally {
                    $lock->release();
                }
            }
        }
        throw new RuntimeException('The server is busy with other large pictures. Try again in a moment.');
    }

    private function dir(): string
    {
        $dir = storage_path('app/picture-jobs');
        if (! is_dir($dir)) {
            mkdir($dir, 0775, true);
        }

        return $dir;
    }

    /**
     * Clears what was left over an hour ago (pictures not saved, and their bands).
     */
    private function sweep(): void
    {
        foreach (glob($this->dir().'/*') ?: [] as $f) {
            if (is_file($f) && filemtime($f) < time() - 3600) {
                @unlink($f);
            }
        }
    }
}
