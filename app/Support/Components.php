<?php

namespace App\Support;

use App\Models\Component;
use App\Models\ComponentChoice;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;

/**
 * Components
 *
 * Runtimes, models and tools from the store that apps load in the browser. An
 * administrator approves one: LiteOS downloads its zip from the store, checks its size and SHA-256 against the catalog
 * and its manifest against the catalog entry, and unpacks it to storage/app/components/<id>/<version>/. Devices then
 * download its files from /components/<id>/<version>/<file> into the browser's cache.
 *
 * Several approved builds may provide one name (runtime.python: Python core and Python full). One of them is the
 * default; each account may choose another (table component_choices), and everything that asks for the name gets
 * that account's build (forClient()). A device keeps one build per name (assets/js/components.js). A new version of
 * the same build keeps the previous one on disk, for devices that still have it and for a later roll back.
 *
 * Who may download a component's files: an account that may open an app listing the component's name in "uses".
 */
class Components
{
    /** A component's name, as apps ask for it: runtime.python, model.background-removal. */
    const NAME_PATTERN = '/^[a-z0-9]+(\.[a-z0-9-]+)+$/';

    /** The most a component may unpack to, in bytes, and the most files it may hold. */
    const MAX_UNPACKED_BYTES = 2 * 1024 * 1024 * 1024;

    const MAX_FILES = 20000;

    /**
     * How an approval is getting on, for the Store to show while the request runs: { stage: 'download' | 'check' |
     * 'unpack', loaded, total } (bytes), or null when none is running. Kept in the cache for a few minutes.
     *
     * @return array{stage: string, loaded: int, total: int}|null
     */
    public static function progress(string $id): ?array
    {
        $p = Cache::get('component.progress.'.$id);

        return is_array($p) ? $p : null;
    }

    private static function report(string $id, string $stage, int $loaded = 0, int $total = 0): void
    {
        Cache::put('component.progress.'.$id, ['stage' => $stage, 'loaded' => $loaded, 'total' => $total], 600);
    }

    /** Where approved components are unpacked (config liteos.components_path, storage/app/components by default). */
    public static function root(): string
    {
        return (string) (config('liteos.components_path') ?: storage_path('app'.DIRECTORY_SEPARATOR.'components'));
    }

    /** The folder of one version of a component. */
    public static function folder(string $id, string $version): string
    {
        return self::root().DIRECTORY_SEPARATOR.$id.DIRECTORY_SEPARATOR.$version;
    }

    /**
     * Approves the catalog's latest version of a component for everyone. Another build of the same name stays: the
     * first approved for a name is its default.
     */
    public static function approve(string $id, User $by): Component
    {
        $entry = collect(Store::components(true))->firstWhere('id', $id);
        abort_if($entry === null, 404, 'The store has no component with that name.');
        $provides = (string) ($entry['provides'] ?? '');
        abort_unless(preg_match(self::NAME_PATTERN, $provides) === 1, 422, 'The store lists that component without a valid "provides" name.');
        $latest = (string) ($entry['latest'] ?? '');
        $v = collect($entry['versions'])->firstWhere('version', $latest);
        abort_if($v === null, 422, 'The store lists no files for that component’s latest version.');
        abort_unless(preg_match('/^[0-9A-Za-z.+-]{1,40}$/', $latest) === 1, 422, 'The store lists that component with an unusual version number.');
        abort_unless(Sdk::satisfies((string) ($v['sdk'] ?? '')), 422, 'That component needs a newer LiteOS (SDK '.($v['sdk'] ?? '?').').');

        $current = Component::query()->find($id);
        abort_if($current !== null && $current->version === $latest, 409, ($entry['name'] ?? $id).' '.$latest.' is already approved.');

        @set_time_limit(0);
        $size = (int) ($v['size'] ?? 0);
        abort_unless($size > 0, 422, 'The store lists that component without its size.');
        $zip = tempnam(sys_get_temp_dir(), 'loscomp');
        $last = 0;
        try {
            self::report($id, 'download', 0, $size);

            /** Told about every half megabyte, so the cache isn't written for each chunk. */
            Store::download((string) $v['url'], $zip, $size, function (int $bytes) use ($id, $size, &$last) {
                if ($bytes - $last >= 524288 || $bytes >= $size) {
                    $last = $bytes;
                    self::report($id, 'download', $bytes, $size);
                }
            });
            abort_unless(filesize($zip) === $size, 422, 'The download isn’t the size the store said. Nothing was changed.');
            self::report($id, 'check', $size, $size);
            abort_unless(hash_equals(strtolower((string) ($v['sha256'] ?? '')), hash_file('sha256', $zip)), 422, 'The download doesn’t match the store’s checksum. Nothing was changed.');
            self::report($id, 'unpack', $size, $size);
            $manifest = self::unpack($zip, $id, $latest, $provides);

            /** The store's longer description (its about.md) and author, for the Store app's page. */
            $manifest['description'] = (string) ($entry['description'] ?? '');
            $manifest['author'] = (string) ($manifest['author'] ?? $entry['author'] ?? '');
        } finally {
            @unlink($zip);
            Cache::forget('component.progress.'.$id);
        }

        return DB::transaction(function () use ($id, $latest, $provides, $manifest, $current, $by) {
            if ($current !== null) {
                /** keep one previous version on disk; anything older goes */
                if ($current->previous_version !== null && $current->previous_version !== $latest) {
                    File::deleteDirectory(self::folder($id, $current->previous_version));
                }
            }

            return Component::query()->updateOrCreate(['id' => $id], [
                'provides' => $provides,
                'version' => $latest,
                'manifest' => $manifest,
                'approved_by' => $by->id,
                'approved_at' => now(),
                'previous_version' => $current?->version,
                'is_default' => $current?->is_default ?? ! Component::query()->where('provides', $provides)->where('id', '!=', $id)->exists(),
            ]);
        });
    }

    /** Makes a build the one accounts get for its name until they choose another. */
    public static function makeDefault(string $id): Component
    {
        $row = Component::query()->find($id);
        abort_unless($row !== null, 404, 'That component isn’t approved.');
        DB::transaction(function () use ($row) {
            Component::query()->where('provides', $row->provides)->update(['is_default' => false]);
            $row->update(['is_default' => true]);
        });

        return $row;
    }

    /**
     * The account's choice of build for the build's name. Choosing the default clears the choice, so the account
     * follows the default if an administrator changes it.
     */
    public static function choose(User $user, string $id): Component
    {
        $row = Component::query()->find($id);
        abort_unless($row !== null, 404, 'That component isn’t approved.');
        abort_unless(self::mayUse($user, $row), 403, 'None of your apps use '.($row->manifest['name'] ?? $id).'.');
        if ($row->is_default) {
            ComponentChoice::query()->where('user_id', $user->id)->where('provides', $row->provides)->delete();
        } else {
            ComponentChoice::query()->updateOrCreate(['user_id' => $user->id, 'provides' => $row->provides], ['component_id' => $id, 'chosen_at' => now()]);
        }

        return $row;
    }

    /**
     * The build the account uses for each name: its choice while that build is approved, else the default (or, if
     * none is marked, the build approved first).
     *
     * @return array<string, Component> by name
     */
    private static function inUse(User $user): array
    {
        $rows = Component::query()->orderBy('approved_at')->get()->groupBy('provides');
        $chosen = ComponentChoice::query()->where('user_id', $user->id)->pluck('component_id', 'provides');
        $out = [];
        foreach ($rows as $provides => $builds) {
            $out[$provides] = $builds->firstWhere('id', $chosen[$provides] ?? null) ?? $builds->firstWhere('is_default', true) ?? $builds->first();
        }

        return $out;
    }

    /**
     * The SHA-256 of every file a device downloads of one version on the server (the current one or the one before it),
     * by file name: the record a device checks its cached copy against before an app may load it (components.js). The
     * cache is the browser's and every account on the device shares it, so a file changed there must never reach the
     * next account's apps. A version's files never change, so the list is worked out once and kept.
     *
     * @return array<string, string>
     */
    public static function hashes(string $id, string $version): array
    {
        return Cache::rememberForever('component.hashes.'.$id.'.'.$version, function () use ($id, $version) {
            $root = realpath(self::folder($id, $version));
            abort_if($root === false, 404, 'That version of the component isn’t on the server.');
            $manifest = json_decode((string) @file_get_contents($root.DIRECTORY_SEPARATOR.'manifest.json'), true);
            $icon = is_array($manifest) && is_string($manifest['icon'] ?? null) ? $manifest['icon'] : null;
            $out = [];
            $files = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($root, \FilesystemIterator::SKIP_DOTS));
            foreach ($files as $file) {
                if (! $file->isFile()) {
                    continue;
                }
                $name = str_replace(DIRECTORY_SEPARATOR, '/', substr($file->getPathname(), strlen($root) + 1));
                if ($name !== 'manifest.json' && $name !== $icon) {
                    $out[$name] = hash_file('sha256', $file->getPathname());
                }
            }
            ksort($out);

            return $out;
        });
    }

    /**
     * Takes a component off the server: its row and every version's files. Devices that downloaded it keep their copy
     * until they remove it, but can't download it again.
     */
    public static function remove(string $id): void
    {
        $row = Component::query()->find($id);
        abort_unless($row !== null, 404, 'That component isn’t approved.');
        foreach (array_filter([$row->version, $row->previous_version]) as $v) {
            Cache::forget('component.hashes.'.$id.'.'.$v);
        }
        DB::transaction(function () use ($row) {
            ComponentChoice::query()->where('component_id', $row->id)->delete();
            $row->delete();

            /** Another build of the name takes over as the default. */
            if ($row->is_default) {
                Component::query()->where('provides', $row->provides)->orderBy('approved_at')->first()?->update(['is_default' => true]);
            }
        });
        File::deleteDirectory(self::root().DIRECTORY_SEPARATOR.$id);
    }

    /**
     * Goes back to the version before the current one (kept on disk by approve()); the version it leaves becomes the
     * one to go forward to again. Devices keep the copy they have until a user updates it there.
     */
    public static function rollback(string $id, User $by): Component
    {
        $row = Component::query()->find($id);
        abort_unless($row !== null, 404, 'That component isn’t approved.');
        $prev = $row->previous_version;
        abort_if($prev === null || ! is_file(self::folder($id, $prev).DIRECTORY_SEPARATOR.'manifest.json'), 409,
            'There is no earlier version of '.($row->manifest['name'] ?? $id).' to go back to.');
        $manifest = self::describe($id, $prev);
        $manifest['description'] = (string) ($row->manifest['description'] ?? '');
        $manifest['author'] = (string) ($manifest['author'] ?? $row->manifest['author'] ?? '');
        $row->update(['version' => $prev, 'previous_version' => $row->version, 'manifest' => $manifest, 'approved_by' => $by->id, 'approved_at' => now()]);

        return $row;
    }

    /**
     * Whether the account may download the component: it may open an app that uses the component's name.
     */
    public static function mayUse(User $user, Component $component): bool
    {
        return self::appsUsing($user, $component->provides) !== [];
    }

    /**
     * The components the account uses, one build per name (its choice, or the default), as the SDK needs them
     * (OS.components): the version on the server, the previous one (devices may still have it), where its files are,
     * which files, how much it downloads and the memory it wants.
     *
     * @return list<array<string, mixed>>
     */
    public static function forClient(User $user): array
    {
        $out = [];
        $rows = self::inUse($user);
        ksort($rows);
        foreach ($rows as $c) {
            $apps = self::appsUsing($user, $c->provides);
            if ($apps !== []) {
                $out[] = self::record($c, $apps) + ['default' => $c->is_default];
            }
        }

        return $out;
    }

    /**
     * Every approved build the account may use, for the Store: each as forClient() gives it, with "default" and "inUse"
     * (the build the account uses for that name).
     *
     * @return list<array<string, mixed>>
     */
    public static function builds(User $user): array
    {
        $using = array_map(fn (Component $c) => $c->id, self::inUse($user));
        $out = [];
        foreach (Component::query()->orderBy('provides')->orderBy('approved_at')->get() as $c) {
            $apps = self::appsUsing($user, $c->provides);
            if ($apps !== []) {
                $out[] = self::record($c, $apps) + ['default' => $c->is_default, 'inUse' => ($using[$c->provides] ?? null) === $c->id];
            }
        }

        return $out;
    }

    /**
     * One build as the SDK and the Store read it.
     *
     * @param  list<string>  $apps
     * @return array<string, mixed>
     */
    private static function record(Component $c, array $apps): array
    {
        $m = $c->manifest;

        return [
            'id' => $c->id,
            'provides' => $c->provides,
            'name' => (string) ($m['name'] ?? $c->id),
            'summary' => (string) ($m['summary'] ?? ''),
            'author' => (string) ($m['author'] ?? ''),
            'description' => (string) ($m['description'] ?? ''),
            'licence' => (string) ($m['licence'] ?? ''),
            'icon' => is_string($m['icon'] ?? null) && is_file(self::folder($c->id, $c->version).DIRECTORY_SEPARATOR.$m['icon'])
                ? url('components/'.$c->id.'/'.$c->version.'/'.$m['icon']) : null,
            'version' => $c->version,
            'previous' => $c->previous_version,
            'base' => url('components/'.$c->id.'/'.$c->version).'/',
            'files' => array_values($m['files'] ?? []),
            'size' => (int) ($m['size'] ?? 0),
            'memory' => (int) ($m['memory'] ?? 0),
            'apps' => $apps,
        ];
    }

    /**
     * The apps the account may open that list the name in "uses".
     *
     * @return list<string>
     */
    private static function appsUsing(User $user, string $provides): array
    {
        $registry = app(AppRegistry::class);

        return array_values(array_filter(Capabilities::for($user)['apps'],
            fn (string $id) => in_array($provides, (array) ($registry->find($id)['uses'] ?? []), true)));
    }

    /**
     * Unpacks a component's zip after checking every entry (App\Support\SafeZip), and returns its manifest with "files"
     * (every file but the manifest and the icon) and "size" (what a device downloads, in bytes).
     *
     * @return array<string, mixed>
     */
    private static function unpack(string $zipPath, string $id, string $version, string $provides): array
    {
        $zip = SafeZip::open($zipPath, 'component');
        try {
            $names = SafeZip::entries($zip, self::MAX_FILES, self::MAX_UNPACKED_BYTES, 'component');
            $manifest = json_decode((string) $zip->getFromName('manifest.json'), true);
            abort_unless(is_array($manifest), 422, 'The component has no manifest.json.');
            abort_unless(($manifest['id'] ?? null) === $id && ($manifest['version'] ?? null) === $version, 422, 'The component’s manifest doesn’t match the store’s catalog.');
            abort_unless(($manifest['kind'] ?? null) === 'component' && ($manifest['provides'] ?? null) === $provides, 422, 'The component’s manifest doesn’t say it is the component the catalog lists.');
            SafeZip::extract($zip, $names, self::folder($id, $version), 'component');
        } finally {
            $zip->close();
        }

        return self::describe($id, $version);
    }

    /**
     * A version's manifest as it is on the server, with "files" (every file but the manifest and the icon) and "size"
     * (what a device downloads, in bytes).
     *
     * @return array<string, mixed>
     */
    private static function describe(string $id, string $version): array
    {
        $dest = self::folder($id, $version);
        $manifest = json_decode((string) @file_get_contents($dest.DIRECTORY_SEPARATOR.'manifest.json'), true);
        abort_unless(is_array($manifest), 409, 'That version’s files on the server are incomplete.');
        $icon = is_string($manifest['icon'] ?? null) ? $manifest['icon'] : null;
        $files = [];
        $size = 0;
        foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($dest, \FilesystemIterator::SKIP_DOTS)) as $file) {
            $name = str_replace(DIRECTORY_SEPARATOR, '/', substr($file->getPathname(), strlen($dest) + 1));
            if ($file->isFile() && $name !== 'manifest.json' && $name !== $icon) {
                $files[] = $name;
                $size += $file->getSize();
            }
        }
        sort($files);
        $manifest['files'] = $files;
        $manifest['size'] = $size;

        return $manifest;
    }
}
