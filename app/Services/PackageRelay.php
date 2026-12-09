<?php

namespace App\Services;

use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * PackageRelay
 *
 * Fetches what Composer asks for (package lists and package archives) on a user's behalf, for Composer running in the
 * browser's sandbox in Code and the Terminal, which has no network of its own. Only https addresses on the package
 * hosts (config liteos.packages.hosts) are reached, each redirect checked too, and only public addresses
 * (WebClient). GitHub's API archive links go straight to codeload.github.com, the address they redirect to: the API
 * allows 60 requests an hour for the whole server, codeload has no such limit.
 *
 * The answer is the host's status and body, with the headers Composer reads (content type, ETag, Last-Modified) in
 * X-Los-Headers as JSON. Package lists and archives of an exact commit are kept on the server for every account a
 * while (config liteos.packages: the shared cache), so Composer's repeated requests and other people's installs of the
 * same packages don't go to the host again.
 */
class PackageRelay
{
    /** Request headers passed on: what Composer sends to ask for a list only when it changed. */
    const PASS = ['accept', 'if-modified-since', 'if-none-match'];

    /** Response headers handed back. */
    const KEEP = ['content-type', 'etag', 'last-modified', 'date'];

    public function __construct(private WebClient $client) {}

    /** Whether Composer may reach an address: https, on one of the package hosts. */
    public function allowed(string $url): bool
    {
        $parts = parse_url($url);
        if (! is_array($parts) || strtolower($parts['scheme'] ?? '') !== 'https' || isset($parts['user']) || isset($parts['pass'])) {
            return false;
        }

        return in_array(strtolower($parts['host'] ?? ''), array_map('strtolower', config('liteos.packages.hosts', [])), true);
    }

    /** api.github.com/repos/{owner}/{repo}/zipball/{ref} as the codeload.github.com address it redirects to. */
    public function rewrite(string $url): string
    {
        if (preg_match('#^https://api\.github\.com/repos/([^/]+)/([^/]+)/zipball/([^/?\#]+)#i', $url, $m)) {
            return 'https://codeload.github.com/'.$m[1].'/'.$m[2].'/legacy.zip/'.$m[3];
        }

        return $url;
    }

    /**
     * @param  array<string, string>  $headers  the request's headers (lower-case names)
     */
    public function relay(string $url, array $headers, string $userAgent): StreamedResponse
    {
        abort_unless(strlen($url) < 4096 && $this->allowed($url), 403, 'Composer can only reach package hosts: '.implode(', ', config('liteos.packages.hosts', [])).'.');
        $url = $this->rewrite($url);

        $send = ['User-Agent' => mb_substr($userAgent !== '' ? $userAgent : 'Composer (LiteOS package relay)', 0, 200)];
        foreach (self::PASS as $name) {
            if (($headers[$name] ?? '') !== '') {
                $send[$name] = mb_substr($headers[$name], 0, 500);
            }
        }
        $kind = $this->cacheKind($url);
        if ($kind !== null) {
            return $this->cached($url, $kind, $send, $headers);
        }
        $transfer = $this->client->open($url, $send, ['connect' => 15, 'total' => 600], null, fn (string $hop) => $this->allowed($hop));
        $max = max(1, (int) config('liteos.packages.max_mb')) * 1048576;
        $length = (int) $transfer->header('Content-Length');
        if ($length > $max && $transfer->header('Content-Encoding') === '') {
            $transfer->close();
            abort(413, 'That download is larger than '.config('liteos.packages.max_mb').' MB.');
        }

        $kept = [];
        foreach (self::KEEP as $name) {
            if ($transfer->header($name) !== '') {
                $kept[$name] = $transfer->header($name);
            }
        }

        return response()->stream(function () use ($transfer, $max) {
            $sent = 0;
            foreach ($transfer->chunks() as $chunk) {
                $sent += strlen($chunk);
                if ($sent > $max) {
                    break;
                }
                echo $chunk;
                flush();
            }
        }, $transfer->status, [
            'Content-Type' => 'application/octet-stream',
            'X-Los-Headers' => json_encode($kept, JSON_UNESCAPED_SLASHES),
            'Cache-Control' => 'no-store',
        ]);
    }

    /**
     * The shared cache
     *
     * What may be kept for everyone: 'list' for Packagist's package lists (kept a few minutes), 'archive' for a
     * codeload archive of an exact commit (it never changes; kept some days), or null.
     */
    public function cacheKind(string $url): ?string
    {
        if ((int) config('liteos.packages.cache_mb') <= 0) {
            return null;
        }
        if (preg_match('#^https://(repo\.)?packagist\.org/[^?\#]+\.json$#i', $url)) {
            return 'list';
        }
        if (preg_match('#^https://codeload\.github\.com/[^/]+/[^/]+/legacy\.zip/[0-9a-f]{40}$#i', $url)) {
            return 'archive';
        }

        return null;
    }

    /**
     * An address answered from the cache, fetched first if it isn't there or has gone stale. The host is asked for the
     * whole of it (no If-Modified-Since), so the copy is complete; Composer's own If-Modified-Since or If-None-Match is
     * then answered here, with a 304 when its copy is the same.
     *
     * @param  array<string, string>  $send  headers for the host
     * @param  array<string, string>  $asked  the request's headers (lower-case names)
     */
    private function cached(string $url, string $kind, array $send, array $asked): StreamedResponse
    {
        $dir = (string) config('liteos.packages.cache_path');
        $key = $dir.DIRECTORY_SEPARATOR.sha1($url);
        $meta = is_file($key.'.json') ? json_decode((string) file_get_contents($key.'.json'), true) : null;
        $maxAge = $kind === 'list' ? (int) config('liteos.packages.list_seconds') : (int) config('liteos.packages.archive_days') * 86400;
        if (! is_array($meta) || ! is_file($key.'.body') || now()->getTimestamp() - (int) ($meta['at'] ?? 0) > $maxAge) {
            unset($send['if-modified-since'], $send['if-none-match']);
            $meta = $this->store($url, $send, $key, $dir);
            if ($meta === null) {
                return $this->relayUncached($url, $send);
            }
        }
        $kept = $meta['headers'] ?? [];
        $same = (($asked['if-none-match'] ?? '') !== '' && ($asked['if-none-match'] ?? '') === ($kept['etag'] ?? null))
            || (($asked['if-modified-since'] ?? '') !== '' && ($asked['if-modified-since'] ?? '') === ($kept['last-modified'] ?? null));
        $headers = ['Content-Type' => 'application/octet-stream', 'X-Los-Headers' => json_encode($kept, JSON_UNESCAPED_SLASHES), 'Cache-Control' => 'no-store', 'X-Los-Cache' => 'hit'];
        if ($same) {
            return response()->stream(fn () => null, 304, $headers);
        }
        $body = $key.'.body';

        return response()->stream(function () use ($body) {
            $handle = fopen($body, 'rb');
            if ($handle) {
                fpassthru($handle);
                fclose($handle);
            }
        }, 200, $headers);
    }

    /**
     * Fetches an address whole into the cache. -> its metadata, or null when it can't be kept (not a 200, too large),
     * in which case the caller relays it as usual.
     *
     * @param  array<string, string>  $send
     * @return array{url: string, at: int, headers: array<string, string>}|null
     */
    private function store(string $url, array $send, string $key, string $dir): ?array
    {
        $transfer = $this->client->open($url, $send, ['connect' => 15, 'total' => 600], null, fn (string $hop) => $this->allowed($hop));
        if ($transfer->status !== 200) {
            $transfer->close();

            return null;
        }
        $max = max(1, (int) config('liteos.packages.max_mb')) * 1048576;
        if (! is_dir($dir)) {
            @mkdir($dir, 0775, true);
        }
        $temp = $key.'.'.bin2hex(random_bytes(4)).'.part';
        $handle = @fopen($temp, 'wb');
        if (! $handle) {
            $transfer->close();

            return null;
        }
        $size = 0;
        foreach ($transfer->chunks() as $chunk) {
            $size += strlen($chunk);
            if ($size > $max) {
                break;
            }
            fwrite($handle, $chunk);
        }
        fclose($handle);
        if ($size > $max) {
            @unlink($temp);
            abort(413, 'That download is larger than '.config('liteos.packages.max_mb').' MB.');
        }
        $kept = [];
        foreach (self::KEEP as $name) {
            if ($transfer->header($name) !== '') {
                $kept[$name] = $transfer->header($name);
            }
        }
        $meta = ['url' => $url, 'at' => now()->getTimestamp(), 'headers' => $kept];
        @rename($temp, $key.'.body');
        file_put_contents($key.'.json', json_encode($meta, JSON_UNESCAPED_SLASHES), LOCK_EX);
        if (random_int(1, 40) === 1) {
            $this->sweep($dir);
        }

        return $meta;
    }

    /** Keeps the cache under its size: archives past their days go, then the oldest until it fits. */
    private function sweep(string $dir): void
    {
        $files = [];
        $total = 0;
        foreach (glob($dir.DIRECTORY_SEPARATOR.'*.body') ?: [] as $body) {
            $files[] = [$body, (int) filemtime($body), (int) filesize($body)];
            $total += (int) filesize($body);
        }
        usort($files, fn (array $a, array $b) => $a[1] <=> $b[1]);
        $limit = (int) config('liteos.packages.cache_mb') * 1048576;
        $oldest = now()->getTimestamp() - (int) config('liteos.packages.archive_days') * 86400;
        foreach ($files as [$body, $time, $size]) {
            if ($time >= $oldest && $total <= $limit) {
                break;
            }
            @unlink($body);
            @unlink(substr($body, 0, -5).'.json');
            $total -= $size;
        }
    }

    /**
     * @param  array<string, string>  $send
     */
    private function relayUncached(string $url, array $send): StreamedResponse
    {
        $transfer = $this->client->open($url, $send, ['connect' => 15, 'total' => 600], null, fn (string $hop) => $this->allowed($hop));
        $kept = [];
        foreach (self::KEEP as $name) {
            if ($transfer->header($name) !== '') {
                $kept[$name] = $transfer->header($name);
            }
        }

        return response()->stream(function () use ($transfer) {
            foreach ($transfer->chunks() as $chunk) {
                echo $chunk;
            }
        }, $transfer->status, ['Content-Type' => 'application/octet-stream', 'X-Los-Headers' => json_encode($kept, JSON_UNESCAPED_SLASHES), 'Cache-Control' => 'no-store']);
    }
}
