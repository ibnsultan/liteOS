<?php

namespace App\Support;

use App\Models\AppInstall;
use App\Models\StoreApp;
use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;

/**
 * Packages
 *
 * Store apps on this LiteOS: packages of static files from other people.
 * An administrator approves one from the store (approve(): downloaded, checked against the catalog's size, checksum,
 * permissions and folders), or puts one on from the command line (install(): php artisan liteos:install-package).
 * Either way it is unpacked once to storage/app/apps/<id>/<version>/ (config liteos.packages_path), outside the public
 * folder, and recorded in the apps table (App\Models\StoreApp); the previous version stays on disk for a roll back.
 *
 * The files are shared. A standard account or an administrator installs the app for themselves (installFor(): a row
 * in app_installs), which puts it in their launcher and file associations; a Local account or the guest gets the store
 * apps an administrator adds to its list instead (App\Support\Capabilities).
 *
 * They are never trusted: their files are served only through AppsController::sandboxed, with the browser's sandbox,
 * and they reach LiteOS only through the bridge (public/assets/js/bridge.js) and the desktop's broker
 * (public/assets/js/broker.js), which checks their permissions. A sandboxed page has an opaque origin, so its own
 * requests carry no cookies: its files are reached by a token in the path (token()), signed with the app key, naming
 * the account, the app and when it runs out.
 */
class Packages
{
    /** The permissions a package may ask for in its manifest. */
    const PERMISSIONS = ['files.pick', 'files.folder', 'files.drive', 'net.fetch', 'media.stream', 'clipboard'];

    /** The most a package may unpack to, in bytes, and the most files it may hold. */
    const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;

    const MAX_FILES = 5000;

    /** How long a token for a package's files lasts, in seconds. */
    const TOKEN_SECONDS = 12 * 3600;

    /** @var array<string, array<string, mixed>>|null manifests of the store apps, by id */
    private static ?array $cache = null;

    public static function root(): string
    {
        return (string) (config('liteos.packages_path') ?: storage_path('app'.DIRECTORY_SEPARATOR.'apps'));
    }

    public static function folder(string $id, string $version): string
    {
        return self::root().DIRECTORY_SEPARATOR.$id.DIRECTORY_SEPARATOR.$version;
    }

    /**
     * Every store app's manifest, by id, with "version" the one in use and "sandbox" true. Empty before the apps table
     * exists (a fresh install still migrating).
     *
     * @return array<string, array<string, mixed>>
     */
    public static function all(): array
    {
        if (self::$cache !== null) {
            return self::$cache;
        }
        try {
            $rows = StoreApp::query()->orderBy('name')->get();
        } catch (QueryException) {
            return [];
        }
        $out = [];
        foreach ($rows as $row) {
            $out[$row->id] = array_merge($row->manifest, ['id' => $row->id, 'version' => $row->version, 'sandbox' => true]);
        }

        return self::$cache = $out;
    }

    public static function find(string $id): ?array
    {
        return self::all()[$id] ?? null;
    }

    /** Forgets what was read, after a change. */
    public static function forget(): void
    {
        self::$cache = null;
    }

    /**
     * Putting apps on and taking them off (administrators)
     *
     * How an approval is getting on, for the Store to show while the request runs: { stage: 'download' | 'check' |
     * 'unpack', loaded, total } (bytes), or null when none is running.
     *
     * @return array{stage: string, loaded: int, total: int}|null
     */
    public static function progress(string $id): ?array
    {
        $p = Cache::get('app.progress.'.$id);

        return is_array($p) ? $p : null;
    }

    private static function report(string $id, string $stage, int $loaded = 0, int $total = 0): void
    {
        Cache::put('app.progress.'.$id, ['stage' => $stage, 'loaded' => $loaded, 'total' => $total], 600);
    }

    /**
     * Approves the catalog's latest version of an app: downloaded from the store, its size and SHA-256 checked against
     * the catalog, and its manifest's id, version, permissions and folders against the catalog entry, so the store
     * can't show one set of permissions and ship another. A newer version of an app already here is an update: everyone
     * who has it moves to it, and the version it replaces stays for a roll back. An update that asks for permissions or
     * folders the current version doesn't have is refused until it is approved again knowing that ($accept).
     */
    public static function approve(string $id, User $by, bool $accept = false): StoreApp
    {
        $entry = collect(Store::apps(true))->firstWhere('id', $id);
        abort_if($entry === null, 404, 'The store has no app with that id.');
        $latest = (string) ($entry['latest'] ?? '');
        $v = collect($entry['versions'])->firstWhere('version', $latest);
        abort_if($v === null, 422, 'The store lists no files for that app’s latest version.');
        abort_unless(Sdk::satisfies((string) ($v['sdk'] ?? '')), 422, 'That app needs a newer LiteOS (SDK '.($v['sdk'] ?? '?').').');
        $current = StoreApp::query()->find($id);
        abort_if($current !== null && $current->version === $latest, 409, ($entry['name'] ?? $id).' '.$latest.' is already approved.');
        $added = $current === null ? ['permissions' => [], 'folders' => []] : self::changes($current->manifest, $v);
        abort_if(($added['permissions'] !== [] || $added['folders'] !== []) && ! $accept, 409,
            ($entry['name'] ?? $id).' '.$latest.' asks for more than the version in use. Approve it again to update; until then everyone keeps '.$current?->version.'.');

        @set_time_limit(0);
        $size = (int) ($v['size'] ?? 0);
        abort_unless($size > 0 && $size <= self::MAX_UNPACKED_BYTES, 422, 'The store lists that app without a usable size.');
        $zip = tempnam(sys_get_temp_dir(), 'losapp');
        $last = 0;
        try {
            self::report($id, 'download', 0, $size);
            Store::download((string) $v['url'], $zip, $size, function (int $bytes) use ($id, $size, &$last) {
                if ($bytes - $last >= 262144 || $bytes >= $size) {
                    $last = $bytes;
                    self::report($id, 'download', $bytes, $size);
                }
            });
            abort_unless(filesize($zip) === $size, 422, 'The download isn’t the size the store said. Nothing was changed.');
            self::report($id, 'check', $size, $size);
            abort_unless(hash_equals(strtolower((string) ($v['sha256'] ?? '')), hash_file('sha256', $zip)), 422, 'The download doesn’t match the store’s checksum. Nothing was changed.');
            self::report($id, 'unpack', $size, $size);
            $manifest = self::unpack($zip, [
                'id' => $id,
                'version' => $latest,
                'permissions' => array_values((array) ($v['permissions'] ?? [])),
                'folders' => array_values((array) ($v['folders'] ?? [])),
            ]);
        } finally {
            @unlink($zip);
            Cache::forget('app.progress.'.$id);
        }

        /** The store's longer description (its about.md), for the Store app's page. */
        $manifest['description'] = (string) ($entry['description'] ?? '');

        return self::record($manifest, $by);
    }

    /**
     * What a catalog version asks for that the approved manifest doesn't: permissions and folders added. Ones taken away
     * need no approval.
     *
     * @param  array<string, mixed>  $manifest
     * @param  array<string, mixed>  $version
     * @return array{permissions: list<string>, folders: list<string>}
     */
    public static function changes(array $manifest, array $version): array
    {
        return [
            'permissions' => array_values(array_diff(self::set((array) ($version['permissions'] ?? [])), self::set((array) ($manifest['permissions'] ?? [])))),
            'folders' => array_values(array_diff(self::set((array) ($version['folders'] ?? [])), self::set((array) ($manifest['folders'] ?? [])))),
        ];
    }

    /**
     * Goes back to the version before the one in use (kept on disk by record()), for everyone who has the app. The
     * version it leaves becomes the one to go forward to again. Windows already open keep the version they started with.
     */
    public static function rollback(string $id, User $by): StoreApp
    {
        $row = StoreApp::query()->find($id);
        abort_unless($row !== null, 404, 'No store app with that id is on this LiteOS.');
        $prev = $row->previous_version;
        $file = $prev === null ? null : self::folder($id, $prev).DIRECTORY_SEPARATOR.'manifest.json';
        $manifest = $file !== null && is_file($file) ? json_decode((string) file_get_contents($file), true) : null;
        abort_unless(is_array($manifest), 409, 'There is no earlier version of '.$row->name.' to go back to.');
        $manifest['description'] = (string) ($row->manifest['description'] ?? '');
        $row->update([
            'name' => (string) ($manifest['name'] ?? $row->name),
            'version' => $prev,
            'previous_version' => $row->version,
            'manifest' => $manifest,
            'approved_by' => $by->id,
            'approved_at' => now(),
        ]);
        self::forget();

        return $row;
    }

    /**
     * Puts a package's zip on from the command line (replacing another version of it) after checking its files and
     * its manifest. Returns the manifest.
     *
     * @return array<string, mixed>
     */
    public static function install(string $zipPath, ?User $by = null): array
    {
        $manifest = self::unpack($zipPath, null);
        self::record($manifest, $by);

        return $manifest;
    }

    /**
     * Takes an app off this LiteOS: from every account (their installs go with its row) and its files. Users' OS.storage
     * data stays in their drives, so approving it again brings it back.
     */
    public static function remove(string $id): void
    {
        abort_unless(StoreApp::query()->whereKey($id)->exists(), 404, 'No store app with that id is on this LiteOS.');
        StoreApp::query()->whereKey($id)->delete();
        File::deleteDirectory(self::root().DIRECTORY_SEPARATOR.$id);
        self::forget();
    }

    /**
     * Records the version just unpacked as the one in use, keeping the version it replaces on disk and removing any
     * older one.
     *
     * @param  array<string, mixed>  $manifest
     */
    private static function record(array $manifest, ?User $by): StoreApp
    {
        $id = $manifest['id'];
        $version = $manifest['version'];
        $app = DB::transaction(function () use ($id, $version, $manifest, $by) {
            $current = StoreApp::query()->find($id);
            $previous = $current === null ? null : ($current->version === $version ? $current->previous_version : $current->version);

            return StoreApp::query()->updateOrCreate(['id' => $id], [
                'name' => (string) $manifest['name'],
                'version' => $version,
                'manifest' => $manifest,
                'approved_by' => $by?->id,
                'approved_at' => now(),
                'previous_version' => $previous,
            ]);
        });
        foreach (glob(self::root().DIRECTORY_SEPARATOR.$id.DIRECTORY_SEPARATOR.'*', GLOB_ONLYDIR) ?: [] as $dir) {
            if (! in_array(basename($dir), [$version, $app->previous_version], true)) {
                File::deleteDirectory($dir);
            }
        }
        self::forget();

        return $app;
    }

    /**
     * Checks a package's zip and unpacks it to its version's folder. With $expect (an approval), the manifest's id,
     * version, permissions and folders must be the catalog's.
     *
     * @param  array{id: string, version: string, permissions: list<mixed>, folders: list<mixed>}|null  $expect
     * @return array<string, mixed>
     */
    private static function unpack(string $zipPath, ?array $expect): array
    {
        $zip = SafeZip::open($zipPath, 'package');
        try {
            $names = SafeZip::entries($zip, self::MAX_FILES, self::MAX_UNPACKED_BYTES, 'package');
            $manifest = json_decode((string) $zip->getFromName('manifest.json'), true);
            abort_unless(is_array($manifest), 422, 'The package has no manifest.json.');
            self::check($manifest, $names);
            if ($expect !== null) {
                abort_unless($manifest['id'] === $expect['id'] && $manifest['version'] === $expect['version'], 422, 'The package’s manifest doesn’t match the store’s catalog (id or version). Nothing was changed.');
                $same = fn (array $a, array $b) => self::set($a) === self::set($b);
                abort_unless($same((array) ($manifest['permissions'] ?? []), $expect['permissions']), 422, 'The package asks for other permissions than the store shows. Nothing was changed.');
                abort_unless($same((array) ($manifest['folders'] ?? []), $expect['folders']), 422, 'The package names other folders than the store shows. Nothing was changed.');
            }
            SafeZip::extract($zip, $names, self::folder($manifest['id'], $manifest['version']), 'package');
        } finally {
            $zip->close();
        }

        return $manifest;
    }

    /**
     * A list as a sorted set of strings, for comparing.
     *
     * @param  array<mixed>  $list
     * @return list<string>
     */
    private static function set(array $list): array
    {
        $out = array_values(array_unique(array_map('strval', $list)));
        sort($out);

        return $out;
    }

    /**
     * Stops with a plain-sentence error when a manifest can't be installed: an app (not a component) with a
     * reverse-domain id that no bundled app has, a version, an SDK range this LiteOS satisfies, an entry page and an
     * icon in the package, and only known permissions (files.folder with its folders).
     *
     * @param  array<string, mixed>  $m
     * @param  list<string>  $names
     */
    private static function check(array $m, array $names): void
    {
        abort_if(($m['kind'] ?? 'app') !== 'app', 422, 'That is a component, not an app.');
        $id = (string) ($m['id'] ?? '');
        abort_unless(preg_match('/^[a-z0-9]+(\.[a-z0-9-]+)+$/', $id) === 1 && strlen($id) <= 120, 422, 'The package’s id must be reverse-domain, like co.example.notes.');
        abort_if(is_dir(public_path('assets/apps/'.$id)), 422, 'A built-in app already has the id '.$id.'.');
        abort_unless(is_string($m['name'] ?? null) && trim($m['name']) !== '' && mb_strlen($m['name']) <= 120, 422, 'The package has no name.');
        abort_unless(preg_match('/^\d+\.\d+\.\d+$/', (string) ($m['version'] ?? '')) === 1, 422, 'The package’s version must look like 1.0.0.');
        abort_unless(Sdk::satisfies((string) ($m['sdk'] ?? '')), 422, 'The package needs a newer LiteOS (SDK '.($m['sdk'] ?? '?').').');
        abort_unless(is_string($m['entry'] ?? null) && in_array($m['entry'], $names, true), 422, 'The package’s entry page isn’t in it.');
        abort_unless(is_string($m['icon'] ?? null) && in_array($m['icon'], $names, true), 422, 'The package’s icon isn’t in it.');
        $perms = (array) ($m['permissions'] ?? []);
        foreach ($perms as $p) {
            abort_unless(in_array($p, self::PERMISSIONS, true), 422, 'The package asks for a permission LiteOS doesn’t know ('.$p.').');
        }
        if (in_array('files.folder', $perms, true)) {
            $folders = (array) ($m['folders'] ?? []);
            abort_if($folders === [], 422, 'The package asks for files.folder without naming its folders.');
            foreach ($folders as $f) {
                abort_unless(is_string($f) && preg_match('#^/[^/.][^/]*(/[^/.][^/]*)*$#', $f) === 1, 422, 'The package names a folder that isn’t a plain drive path ('.$f.').');
            }
        }
    }

    /**
     * Installing for an account
     *
     * Whether the account installs store apps for itself: administrators and standard accounts. A Local account and
     * the guest get the store apps an administrator puts on their list.
     */
    public static function mayInstall(User $user): bool
    {
        return ! $user->isDisabled() && ! $user->isLocal() && ! $user->isGuest();
    }

    /**
     * The store apps the account installed.
     *
     * @return list<string>
     */
    public static function installedBy(User $user): array
    {
        try {
            return AppInstall::query()->where('user_id', $user->id)->pluck('app_id')->all();
        } catch (QueryException) {
            return [];
        }
    }

    public static function installFor(User $user, string $id): void
    {
        abort_unless(self::mayInstall($user), 403, 'Ask an administrator to add this app to your account.');
        abort_unless(self::find($id) !== null, 404, 'That app isn’t on this LiteOS.');
        abort_if(in_array($id, Capabilities::cleanDisabledApps(SystemSettings::get('disabledApps')), true), 409, 'An administrator switched that app off.');
        AppInstall::query()->firstOrCreate(['user_id' => $user->id, 'app_id' => $id], ['installed_at' => now()]);
    }

    /** Takes the app out of the account's launcher. What it kept with OS.storage stays in the drive. */
    public static function uninstallFor(User $user, string $id): void
    {
        abort_unless(self::mayInstall($user), 403, 'Ask an administrator to take this app off your account.');
        AppInstall::query()->where('user_id', $user->id)->where('app_id', $id)->delete();
    }

    /**
     * Tokens for the sandboxed files
     *
     * A token for one account's use of a package's files, for TOKEN_SECONDS: base64url([user id, app id, expiry,
     * version]) and its signature. The version is the one in use when the window opened, so a window keeps loading
     * its own version's files after an update or a roll back (versionOf()).
     */
    public static function token(User $user, string $id, ?int $now = null): string
    {
        $body = self::b64(json_encode([$user->id, $id, ($now ?? time()) + self::TOKEN_SECONDS, (string) (self::find($id)['version'] ?? '')]));

        return $body.'.'.self::b64(hash_hmac('sha256', $body, self::key(), true));
    }

    /**
     * The account a token was given to, when it is genuine, unexpired and for this package; else null.
     */
    public static function verify(string $token, string $id): ?User
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2 || ! hash_equals(self::b64(hash_hmac('sha256', $parts[0], self::key(), true)), $parts[1])) {
            return null;
        }
        $data = json_decode((string) base64_decode(strtr($parts[0], '-_', '+/')), true);
        if (! is_array($data) || count($data) !== 4 || $data[1] !== $id || ! is_int($data[2]) || $data[2] < time()) {
            return null;
        }

        return User::query()->find($data[0]);
    }

    /**
     * The folder a genuine token's window loads from: the version it opened with while that is still on disk, else the
     * version in use.
     */
    public static function folderFor(string $token, string $id): string
    {
        $data = json_decode((string) base64_decode(strtr(explode('.', $token)[0], '-_', '+/')), true);
        $version = is_array($data) && is_string($data[3] ?? null) ? $data[3] : '';
        $dir = self::folder($id, $version);

        return $version !== '' && preg_match('/^\d+\.\d+\.\d+$/', $version) === 1 && is_dir($dir) ? $dir : self::folder($id, (string) (self::find($id)['version'] ?? ''));
    }

    private static function key(): string
    {
        return 'packages|'.config('app.key');
    }

    private static function b64(string $bytes): string
    {
        return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
    }
}
