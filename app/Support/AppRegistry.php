<?php

namespace App\Support;

use App\Models\User;
use Illuminate\Support\Facades\Log;

/**
 * AppRegistry
 *
 * The apps LiteOS knows about, read from their manifest.json files (the package format): the
 * bundled apps under public/assets/apps/<id>/, then the store apps installed on this LiteOS (App\Support\Packages),
 * which are marked "sandbox" and run only in the browser's sandbox.
 * The shell gets them through forClient(), printed into the desktop page, so the launcher, the dock, "Open with" and
 * settings validation all read the same list. A folder with a missing or broken manifest is skipped and logged.
 */
class AppRegistry
{
    /** @var array<string, array<string, mixed>>|null manifests by app id, in launcher order */
    private ?array $apps = null;

    public function __construct(private string $path) {}

    /**
     * Every app's manifest, keyed by id, in launcher order (config liteos.app_order first, then by name).
     *
     * @return array<string, array<string, mixed>>
     */
    public function all(): array
    {
        if ($this->apps !== null) {
            return $this->apps;
        }

        $apps = [];
        foreach (glob($this->path.'/*/manifest.json') ?: [] as $file) {
            $manifest = json_decode((string) file_get_contents($file), true);
            $folder = basename(dirname($file));
            $problem = $this->problemWith($manifest, $folder);
            if ($problem !== null) {
                Log::warning("App in {$folder}/ skipped: {$problem}");

                continue;
            }
            $apps[$manifest['id']] = $manifest;
        }

        /** A store app never takes the place of a bundled one (Packages refuses such an id anyway). */
        foreach (Packages::all() as $id => $manifest) {
            $apps[$id] ??= $manifest;
        }

        $order = array_flip(config('liteos.app_order', []));
        uasort($apps, fn (array $a, array $b) => [$order[$a['id']] ?? PHP_INT_MAX, $a['name']] <=> [$order[$b['id']] ?? PHP_INT_MAX, $b['name']]);

        return $this->apps = $apps;
    }

    /**
     * One app's manifest, or null when there is no such app.
     *
     * @return array<string, mixed>|null
     */
    public function find(string $id): ?array
    {
        return $this->all()[$id] ?? null;
    }

    /**
     * @return list<string>
     */
    public function ids(): array
    {
        return array_keys($this->all());
    }

    /**
     * The apps as the shell's registry needs them (the shell's LOS_APPS), printed into the desktop page and
     * every app window, limited to what the signed-in account may open. A signed-in account sees only the apps it may
     * open (App\Support\Capabilities); /apps/<id> refuses the rest. "material" is the window's transparency and
     * "reports" the application's loaded state.
     *
     * A store app ("sandbox") also gets the permissions and folders its manifest asks for, which the desktop's broker
     * holds it to (public/assets/js/broker.js), and its entry is /apps/<id>, which sends the frame on to its files.
     *
     * @return list<array{id: string, name: string, version: string, category: string, icon: string, c: list<string>, img: string, role: ?string, entry: string, exts: list<string>, size: list<int>, minSize: list<int>, chrome: string, material: string, single: bool, reports: bool, system: bool, uses: list<string>, sandbox: bool, permissions: list<string>, folders: list<string>}>
     */
    public function forClient(?User $user = null): array
    {
        $apps = $user === null ? $this->all() : array_intersect_key($this->all(), array_flip(Capabilities::for($user)['apps']));

        return array_values(array_map(fn (array $app) => [
            'id' => $app['id'],
            'name' => $app['name'],
            'version' => $app['version'],
            'category' => (string) ($app['category'] ?? ''),
            'summary' => (string) ($app['summary'] ?? ''),
            'author' => (string) ($app['author'] ?? ''),
            'icon' => $app['glyph'] ?? 'apps',
            'c' => $app['colors'] ?? ['#8C929C', '#5A606B'],
            'img' => $this->iconUrl($app['id']),
            'role' => $this->iconRole($app['id']),
            'entry' => $this->isPackage($app['id']) && empty($app['sandbox']) ? url('apps/'.$app['id'].'/'.$app['entry']) : url('apps/'.$app['id']),
            'exts' => array_values($app['opens'] ?? []),
            'size' => $app['window']['size'] ?? [960, 640],
            'minSize' => $app['window']['minSize'] ?? [360, 240],
            'chrome' => $app['window']['chrome'] ?? 'standard',
            'material' => ($app['window']['material'] ?? '') === 'mica' ? 'mica' : 'solid',
            'single' => (bool) ($app['window']['single'] ?? false),
            'reports' => (bool) ($app['window']['reportsReady'] ?? false),
            'system' => empty($app['sandbox']) && (bool) ($app['system'] ?? false),
            'uses' => array_values(array_filter((array) ($app['uses'] ?? []), 'is_string')),
            'sandbox' => ! empty($app['sandbox']),
            'permissions' => empty($app['sandbox']) ? [] : array_values(array_intersect((array) ($app['permissions'] ?? []), Packages::PERMISSIONS)),
            'folders' => empty($app['sandbox']) ? [] : array_values(array_filter((array) ($app['folders'] ?? []), 'is_string')),
        ], $apps));
    }

    /**
     * Whether the app is a package of static files (a store app, reverse-domain id such as co.liteos.hello), served
     * from its folder at /apps/<id>/<file> (AppsController::file), rather than a bundled app with a Blade view.
     */
    public function isPackage(string $id): bool
    {
        return str_contains($id, '.') && $this->find($id) !== null;
    }

    /**
     * Whether the app is a store app installed on this LiteOS (App\Support\Packages), served only in the browser's
     * sandbox (AppsController::sandboxed).
     */
    public function isSandboxed(string $id): bool
    {
        return ! empty($this->find($id)['sandbox']);
    }

    /**
     * The folder an app's files are in.
     */
    public function folder(string $id): string
    {
        if ($this->isSandboxed($id)) {
            return Packages::folder($id, $this->find($id)['version']);
        }

        return $this->path.DIRECTORY_SEPARATOR.$id;
    }

    /**
     * The app's role in the system icon set (app.<id>) when the set has one: LiteOS's own apps take their icon from
     * there, so they look like the rest of the OS. Other apps have none and keep their package's icon.
     */
    public function iconRole(string $id): ?string
    {
        return app(SystemIcons::class)->has('app.'.$id) ? 'app.'.$id : null;
    }

    /**
     * The app's icon URL (the light theme's file from the system icon set, or the package's own icon stamped with
     * its last change so an updated icon isn't served from cache).
     */
    public function iconUrl(string $id, string $theme = 'light'): string
    {
        $role = $this->iconRole($id);
        if ($role !== null) {
            return app(SystemIcons::class)->url($role, $theme);
        }
        $icon = $this->find($id)['icon'] ?? 'icon.svg';
        if ($this->isSandboxed($id)) {
            return url('apps/'.$id.'/'.$icon).'?v='.rawurlencode($this->find($id)['version']);
        }

        return asset('assets/apps/'.$id.'/'.$icon).'?v='.@filemtime($this->path.'/'.$id.'/'.$icon);
    }

    /**
     * Why a manifest can't be used, or null when it is fine. Bundled apps may use a short id (files, documents); store
     * apps always have a reverse-domain id with a dot, so the two can never clash.
     *
     * @param  mixed  $manifest  the decoded manifest.json
     */
    private function problemWith(mixed $manifest, string $folder): ?string
    {
        if (! is_array($manifest)) {
            return 'manifest.json is missing or not valid JSON';
        }
        foreach (['id', 'name', 'version', 'entry', 'icon'] as $key) {
            if (! isset($manifest[$key]) || ! is_string($manifest[$key]) || $manifest[$key] === '') {
                return "\"{$key}\" is missing";
            }
        }
        if (! preg_match('/^[a-z0-9]+([.][a-z0-9-]+)*$/', $manifest['id'])) {
            return '"id" must be lowercase letters, digits and dots';
        }
        if ($manifest['id'] !== $folder) {
            return "the folder must be named after the id ({$manifest['id']})";
        }
        if (! is_file($this->path.'/'.$folder.'/'.$manifest['icon'])) {
            return "the icon {$manifest['icon']} is missing";
        }

        return null;
    }
}
