<?php

namespace App\Http\Controllers\Os;

use App\Http\Controllers\Controller;
use App\Models\StoreApp;
use App\Support\AppRegistry;
use App\Support\Capabilities;
use App\Support\Packages;
use App\Support\Sdk;
use App\Support\Store;
use App\Support\SystemSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * StoreController
 *
 * Store apps (/os/store, App\Support\Packages). Every account: the store apps on this LiteOS with whether it has each
 * (apps), and installing or uninstalling one for itself (administrators and standard accounts only; the others are
 * told to ask an administrator). Administrators (adminRoutes(), behind the "admin" gate): the store's apps with what
 * is approved of each (catalog), approving one with its progress, and removing one from the server.
 */
class StoreController extends Controller
{
    /**
     * The store apps on this LiteOS, as the Store app lists them: what each is, the permissions it asks for, whether
     * the account has it ("installed": in its launcher), and whether the account installs apps itself ("mayInstall").
     */
    public function apps(Request $request, AppRegistry $registry): JsonResponse
    {
        $user = $request->user();
        $has = array_flip(Capabilities::for($user)['apps']);
        $off = array_flip(Capabilities::cleanDisabledApps(SystemSettings::get('disabledApps')));
        $list = [];
        foreach (Packages::all() as $id => $m) {
            $list[] = [
                'id' => $id,
                'name' => (string) $m['name'],
                'summary' => (string) ($m['summary'] ?? ''),
                'description' => (string) ($m['description'] ?? ''),
                'author' => (string) ($m['author'] ?? ''),
                'category' => (string) ($m['category'] ?? ''),
                'version' => (string) $m['version'],
                'icon' => $registry->iconUrl($id),
                'permissions' => array_values(array_intersect((array) ($m['permissions'] ?? []), Packages::PERMISSIONS)),
                'folders' => array_values(array_filter((array) ($m['folders'] ?? []), 'is_string')),
                'installed' => isset($has[$id]),
                'off' => isset($off[$id]),
            ];
        }
        $this->result = ['mayInstall' => Packages::mayInstall($user), 'apps' => $list];

        return $this->jsonSuccess();
    }

    /**
     * The account's apps as the desktop lists them (AppRegistry::forClient), asked again after it installs or
     * uninstalls a store app, so the launcher, the taskbar and "Open with" follow without reloading.
     */
    public function launcher(Request $request, AppRegistry $registry): JsonResponse
    {
        $this->result = $registry->forClient($request->user());

        return $this->jsonSuccess();
    }

    public function install(Request $request): JsonResponse
    {
        Packages::installFor($request->user(), (string) $request->input('id'));
        $this->result = true;

        return $this->jsonSuccess();
    }

    public function uninstall(Request $request): JsonResponse
    {
        Packages::uninstallFor($request->user(), (string) $request->input('id'));
        $this->result = true;

        return $this->jsonSuccess();
    }

    /**
     * The store's apps with what is approved of each, and the store apps on this LiteOS the store no longer lists.
     * "error" says why the store couldn't be read, while what is on this LiteOS is still listed.
     */
    public function catalog(Request $request): JsonResponse
    {
        $approved = StoreApp::query()->withCount('installs')->get()->keyBy('id');
        $offered = [];
        $error = null;
        if (Store::url() !== null) {
            try {
                $offered = Store::apps($request->boolean('fresh'));
            } catch (HttpException $e) {
                $error = $e->getMessage();
            }
        }
        $list = [];
        foreach ($offered as $entry) {
            $row = $approved->pull($entry['id']);
            $v = collect($entry['versions'])->firstWhere('version', $entry['latest'] ?? null) ?? [];
            $list[] = [
                'id' => $entry['id'],
                'name' => (string) ($entry['name'] ?? $entry['id']),
                'summary' => (string) ($entry['summary'] ?? ''),
                'description' => (string) ($entry['description'] ?? ''),
                'author' => (string) ($entry['author'] ?? ''),
                'category' => (string) ($entry['category'] ?? ''),
                'latest' => (string) ($entry['latest'] ?? ''),
                'size' => (int) ($v['size'] ?? 0),
                'permissions' => array_values((array) ($v['permissions'] ?? [])),
                'folders' => array_values((array) ($v['folders'] ?? [])),
                'icon' => Store::icon($entry['icon'] ?? null),
                'approved' => $row?->version,
                'approvedAt' => $row?->approved_at?->toIso8601String(),
                'installs' => $row ? (int) $row->installs_count : 0,
                'previous' => $row?->previous_version,
                'sdkOk' => Sdk::satisfies((string) ($v['sdk'] ?? '')),

                /** What the store's newer version asks for that the one in use doesn't (it needs approving again). */
                'changes' => $row && $row->version !== ($entry['latest'] ?? null) ? Packages::changes($row->manifest, $v) : null,
            ];
        }
        foreach ($approved as $row) {
            $m = $row->manifest;
            $list[] = [
                'id' => $row->id, 'name' => $row->name, 'summary' => (string) ($m['summary'] ?? ''),
                'description' => (string) ($m['description'] ?? ''), 'author' => (string) ($m['author'] ?? ''),
                'category' => (string) ($m['category'] ?? ''), 'latest' => null, 'size' => 0,
                'permissions' => array_values((array) ($m['permissions'] ?? [])), 'folders' => array_values((array) ($m['folders'] ?? [])),
                'icon' => null, 'approved' => $row->version, 'approvedAt' => $row->approved_at?->toIso8601String(),
                'installs' => (int) $row->installs_count, 'previous' => $row->previous_version, 'sdkOk' => true, 'changes' => null,
            ];
        }
        $this->result = ['store' => Store::url(), 'error' => $error, 'apps' => $list];

        return $this->jsonSuccess();
    }

    /** How an approval is getting on (Packages::progress), or null. */
    public function progress(Request $request): JsonResponse
    {
        $this->result = Packages::progress((string) $request->query('id'));

        return $this->jsonSuccess();
    }

    public function approve(Request $request): JsonResponse
    {
        $app = Packages::approve((string) $request->input('id'), $request->user(), $request->boolean('accept'));
        $this->result = ['id' => $app->id, 'version' => $app->version];

        return $this->jsonSuccess();
    }

    public function rollback(Request $request): JsonResponse
    {
        $app = Packages::rollback((string) $request->input('id'), $request->user());
        $this->result = ['id' => $app->id, 'version' => $app->version];

        return $this->jsonSuccess();
    }

    public function remove(Request $request): JsonResponse
    {
        Packages::remove((string) $request->input('id'));
        $this->result = true;

        return $this->jsonSuccess();
    }

    /** For every account. */
    public static function routes(): void
    {
        Route::get('/apps', [self::class, 'apps'])->name('store.apps');
        Route::get('/launcher', [self::class, 'launcher'])->name('store.launcher');
        Route::post('/install', [self::class, 'install'])->name('store.install');
        Route::post('/uninstall', [self::class, 'uninstall'])->name('store.uninstall');
    }

    /** For administrators. */
    public static function adminRoutes(): void
    {
        Route::get('/catalog', [self::class, 'catalog'])->name('store.catalog');
        Route::get('/progress', [self::class, 'progress'])->name('store.progress');
        Route::post('/approve', [self::class, 'approve'])->name('store.approve');
        Route::post('/remove', [self::class, 'remove'])->name('store.remove');
        Route::post('/rollback', [self::class, 'rollback'])->name('store.rollback');
    }
}
