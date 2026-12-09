<?php

namespace App\Support;

use Illuminate\Support\Facades\File;
use ZipArchive;

/**
 * SafeZip
 *
 * Unpacking a zip from the store (a component, App\Support\Components, or an app, App\Support\Packages) without
 * letting it write outside its folder: every name must be relative and plain (no "..", no drive letters, no
 * backslashes), no entry may be a link, and the files and bytes are capped. The files go to a temporary folder first
 * and are moved into place only when all of them are out.
 */
class SafeZip
{
    /**
     * Opens a zip, or stops with a plain-sentence error.
     */
    public static function open(string $path, string $what): ZipArchive
    {
        $zip = new ZipArchive;
        abort_unless($zip->open($path) === true, 422, 'The '.$what.' isn’t a zip file.');

        return $zip;
    }

    /**
     * The zip's file names (folders left out) after checking each one, or stops with a plain-sentence error.
     *
     * @return list<string>
     */
    public static function entries(ZipArchive $zip, int $maxFiles, int $maxBytes, string $what): array
    {
        abort_if($zip->numFiles > $maxFiles, 422, 'The '.$what.' holds too many files.');
        $total = 0;
        $names = [];
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $stat = $zip->statIndex($i);
            $name = (string) $stat['name'];
            if (str_ends_with($name, '/')) {
                continue;
            }
            abort_unless(self::safeName($name), 422, 'The '.$what.' holds a file with an unsafe name ('.$name.').');
            $zip->getExternalAttributesIndex($i, $os, $attr);
            abort_if($os === ZipArchive::OPSYS_UNIX && (($attr >> 16) & 0170000) === 0120000, 422, 'The '.$what.' holds a link, which isn’t allowed.');
            $total += (int) $stat['size'];
            abort_if($total > $maxBytes, 422, 'The '.$what.' unpacks to more than LiteOS allows.');
            $names[] = $name;
        }

        return $names;
    }

    /**
     * Unpacks the named files to $dest, replacing what was there, through a temporary folder beside it.
     *
     * @param  list<string>  $names
     */
    public static function extract(ZipArchive $zip, array $names, string $dest, string $what): void
    {
        $tmp = $dest.'.tmp-'.bin2hex(random_bytes(4));
        File::ensureDirectoryExists($tmp, 0775);
        if (! $zip->extractTo($tmp, $names)) {
            File::deleteDirectory($tmp);
            abort(500, 'Couldn’t unpack the '.$what.'.');
        }
        File::deleteDirectory($dest);
        if (! Fs::rename($tmp, $dest)) {
            File::deleteDirectory($tmp);
            abort(500, 'Couldn’t put the '.$what.' in place.');
        }
    }

    /**
     * Whether a name inside a zip stays inside the folder it is unpacked to: relative, forward slashes, no empty, "."
     * or ".." parts, no drive letters or control characters.
     */
    public static function safeName(string $name): bool
    {
        if ($name === '' || strlen($name) > 400 || str_starts_with($name, '/') || str_contains($name, '\\') || str_contains($name, ':')
            || preg_match('/[\x00-\x1f]/', $name)) {
            return false;
        }
        foreach (explode('/', $name) as $part) {
            if ($part === '' || $part === '.' || $part === '..') {
                return false;
            }
        }

        return true;
    }
}
