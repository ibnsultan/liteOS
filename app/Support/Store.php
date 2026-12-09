<?php

namespace App\Support;

use App\Services\WebClient;
use Illuminate\Support\Facades\Cache;

/**
 * Store
 *
 * The store an administrator set (system setting storeUrl): its catalog.json, read on the server and cached for a few
 * minutes, and its package downloads. Requests go * through the guarded web client;
 * the store's own host may be on the local network (an internal server such as http://store.lan,
 * and redirects to any other host must be public as usual.
 */
class Store
{
    /** How long a catalog is kept before it is read again, in seconds. */
    const CACHE_SECONDS = 300;

    /** The largest catalog accepted, in bytes. */
    const MAX_CATALOG_BYTES = 4 * 1024 * 1024;

    /** The catalog format LiteOS understands. */
    const FORMAT = 1;

    /** The store's catalog address, or null when none is set. */
    public static function url(): ?string
    {
        $url = SystemSettings::get('storeUrl');

        return is_string($url) && $url !== '' ? $url : null;
    }

    /**
     * The catalog: { name, updated, apps: [...] }, every relative address (icon, each version's url) made absolute
     * against the catalog's own. Stops with a plain-sentence error when no store is set or it can't be read.
     *
     * @return array{name: string, updated: string, apps: list<array<string, mixed>>}
     */
    public static function catalog(bool $fresh = false): array
    {
        $url = self::url();
        abort_if($url === null, 409, 'Set the store’s address first.');
        $key = 'store.catalog.'.sha1($url);
        if ($fresh) {
            Cache::forget($key);
        }

        return Cache::remember($key, self::CACHE_SECONDS, fn () => self::read($url));
    }

    /**
     * The catalog's components ("kind": "component").
     *
     * @return list<array<string, mixed>>
     */
    public static function components(bool $fresh = false): array
    {
        return array_values(array_filter(self::catalog($fresh)['apps'], fn (array $a) => ($a['kind'] ?? 'app') === 'component'));
    }

    /**
     * The catalog's apps (no "kind", or "kind": "app").
     *
     * @return list<array<string, mixed>>
     */
    public static function apps(bool $fresh = false): array
    {
        return array_values(array_filter(self::catalog($fresh)['apps'], fn (array $a) => ($a['kind'] ?? 'app') === 'app'));
    }

    /**
     * Saves the file at $url to $to, refusing anything larger than $max bytes. $progress($bytes) is told how much has
     * arrived as it comes in.
     *
     * @param  (callable(int): void)|null  $progress
     */
    public static function download(string $url, string $to, int $max, ?callable $progress = null): void
    {
        $transfer = app(WebClient::class)->open($url, [], ['connect' => 15], self::host());
        try {
            abort_unless($transfer->status === 200, 502, 'The store answered with an error ('.$transfer->status.').');
            $out = fopen($to, 'wb');
            abort_if($out === false, 500, 'Couldn’t save the download.');
            $bytes = 0;
            foreach ($transfer->chunks() as $chunk) {
                $bytes += strlen($chunk);
                if ($bytes > $max) {
                    fclose($out);
                    abort(422, 'The download is larger than the store said.');
                }
                fwrite($out, $chunk);
                if ($progress) {
                    $progress($bytes);
                }
            }
            fclose($out);
        } finally {
            $transfer->close();
        }
    }

    /**
     * A catalog icon as a data: URI, read on the server and kept for a day, so pages show it without loading anything
     * from the store themselves (an https page can't load an http store's pictures). Only SVG and PNG up to 64 KB; null
     * when it can't be read.
     */
    public static function icon(?string $url): ?string
    {
        if ($url === null || $url === '') {
            return null;
        }

        return Cache::remember('store.icon.'.sha1($url), 86400, function () use ($url) {
            try {
                $transfer = app(WebClient::class)->open($url, [], ['connect' => 5, 'total' => 10], self::host());
                try {
                    if ($transfer->status !== 200) {
                        return null;
                    }
                    $body = '';
                    foreach ($transfer->chunks() as $chunk) {
                        $body .= $chunk;
                        if (strlen($body) > 65536) {
                            return null;
                        }
                    }
                } finally {
                    $transfer->close();
                }
            } catch (\Throwable) {
                return null;
            }
            $type = str_starts_with($body, 'PNG') ? 'image/png' : (str_contains(substr($body, 0, 512), '<svg') ? 'image/svg+xml' : null);

            return $type ? 'data:'.$type.';base64,'.base64_encode($body) : null;
        });
    }

    /**
     * The store's host name, which may be on the local network.
     */
    private static function host(): ?string
    {
        $url = self::url();

        return $url === null ? null : strtolower((string) parse_url($url, PHP_URL_HOST));
    }

    /**
     * Reads and checks the catalog.
     *
     * @return array{name: string, updated: string, apps: list<array<string, mixed>>}
     */
    private static function read(string $url): array
    {
        $transfer = app(WebClient::class)->open($url, ['Accept' => 'application/json'], ['connect' => 10, 'total' => 30], self::host());
        try {
            abort_unless($transfer->status === 200, 502, 'The store answered with an error ('.$transfer->status.').');
            $body = '';
            foreach ($transfer->chunks() as $chunk) {
                $body .= $chunk;
                abort_if(strlen($body) > self::MAX_CATALOG_BYTES, 502, 'The store’s catalog is too large.');
            }
        } finally {
            $transfer->close();
        }

        $catalog = json_decode($body, true);
        abort_unless(is_array($catalog) && isset($catalog['apps']) && is_array($catalog['apps']), 502, 'That address isn’t a LiteOS store catalog.');
        abort_unless(($catalog['format'] ?? null) === self::FORMAT, 502, 'The store’s catalog is in a format this LiteOS doesn’t read.');

        $apps = [];
        foreach ($catalog['apps'] as $app) {
            if (! is_array($app) || ! is_string($app['id'] ?? null) || ! is_array($app['versions'] ?? null)) {
                continue;
            }
            if (is_string($app['icon'] ?? null)) {
                $app['icon'] = PublicAddress::resolve($url, $app['icon']);
            }
            $app['versions'] = array_values(array_filter(array_map(function ($v) use ($url) {
                if (! is_array($v) || ! is_string($v['url'] ?? null) || ! is_string($v['version'] ?? null)) {
                    return null;
                }
                $v['url'] = PublicAddress::resolve($url, $v['url']);

                return $v;
            }, $app['versions'])));
            $apps[] = $app;
        }

        return ['name' => (string) ($catalog['name'] ?? 'Store'), 'updated' => (string) ($catalog['updated'] ?? ''), 'apps' => $apps];
    }
}
