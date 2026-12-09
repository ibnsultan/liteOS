<?php

namespace App\Http\Controllers\Os;

use App\Http\Controllers\Controller;
use App\Models\Component;
use App\Support\Components;
use App\Support\Sdk;
use App\Support\Store;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * ComponentsController
 *
 * mine() is for every signed-in account (routes/os.php); the rest is behind the "admin" gate.
 *
 * Components for administrators (/os/components, behind the "admin" gate; App\Support\Components): what the store
 * offers, which are approved, and approving or removing one. Settings › System › Components uses it until the Store
 * app exists.
 */
class ComponentsController extends Controller
{
    /**
     * The store's address, its components with what is approved of each, and the approved ones the store no longer
     * lists. "error" says why the store couldn't be read, while what is approved is still listed.
     */
    public function catalog(Request $request): JsonResponse
    {
        $approved = Component::query()->get()->keyBy('id');
        $offered = [];
        $error = null;
        if (Store::url() !== null) {
            try {
                $offered = Store::components($request->boolean('fresh'));
            } catch (HttpException $e) {
                $error = $e->getMessage();
            }
        }

        $list = [];
        foreach ($offered as $entry) {
            $row = $approved->pull($entry['id']);
            $latest = collect($entry['versions'])->firstWhere('version', $entry['latest'] ?? null) ?? [];
            $list[] = [
                'id' => $entry['id'],
                'name' => (string) ($entry['name'] ?? $entry['id']),
                'summary' => (string) ($entry['summary'] ?? ''),
                'description' => (string) ($entry['description'] ?? ''),
                'author' => (string) ($entry['author'] ?? ''),
                'provides' => (string) ($entry['provides'] ?? ''),
                'latest' => (string) ($entry['latest'] ?? ''),
                'size' => (int) ($latest['size'] ?? 0),
                'memory' => (int) ($entry['memory'] ?? 0),
                'licence' => (string) ($entry['licence'] ?? ''),
                'icon' => Store::icon($entry['icon'] ?? null),
                'approved' => $row?->version,
                'approvedAt' => $row?->approved_at?->toIso8601String(),
                'unpacked' => $row ? (int) ($row->manifest['size'] ?? 0) : null,
                'previous' => $row?->previous_version,
                'sdkOk' => Sdk::satisfies((string) ($latest['sdk'] ?? '')),
                'default' => (bool) $row?->is_default,
            ];
        }
        foreach ($approved as $row) {
            $list[] = [
                'id' => $row->id, 'name' => (string) ($row->manifest['name'] ?? $row->id), 'summary' => (string) ($row->manifest['summary'] ?? ''),
                'description' => (string) ($row->manifest['description'] ?? ''), 'author' => (string) ($row->manifest['author'] ?? ''),
                'provides' => $row->provides, 'latest' => null, 'size' => 0, 'memory' => (int) ($row->manifest['memory'] ?? 0),
                'licence' => (string) ($row->manifest['licence'] ?? ''), 'icon' => null, 'approved' => $row->version,
                'approvedAt' => $row->approved_at?->toIso8601String(), 'unpacked' => (int) ($row->manifest['size'] ?? 0),
                'previous' => $row->previous_version, 'sdkOk' => true, 'default' => $row->is_default,
            ];
        }

        $this->result = ['store' => Store::url(), 'error' => $error, 'components' => $list];

        return $this->jsonSuccess();
    }

    /**
     * The approved components the signed-in account's apps may use, as the page's LOS_CONFIG has them, but as they are
     * now: a window opened before an approval asks here instead of waiting to be reloaded (the Store). Any account.
     */
    public function mine(Request $request): JsonResponse
    {
        $this->result = Components::forClient($request->user());

        return $this->jsonSuccess();
    }

    /** Every approved build the account may use, with the one it uses for each name (Components::builds). Any account. */
    public function builds(Request $request): JsonResponse
    {
        $this->result = Components::builds($request->user());

        return $this->jsonSuccess();
    }

    /** The account chooses the build it uses for that build's name. Any account whose apps use it. */
    public function choose(Request $request): JsonResponse
    {
        $c = Components::choose($request->user(), (string) $request->input('id'));
        $this->result = ['id' => $c->id, 'provides' => $c->provides];

        return $this->jsonSuccess();
    }

    /** Makes a build the default for its name (administrators). */
    public function makeDefault(Request $request): JsonResponse
    {
        $c = Components::makeDefault((string) $request->input('id'));
        $this->result = ['id' => $c->id, 'provides' => $c->provides];

        return $this->jsonSuccess();
    }

    /**
     * The SHA-256 of each file of one version of a component (Components::hashes), for the desktop to check this
     * device's cached copy before an app loads it. Any account that may use the component; the version on the server
     * or the one before it.
     */
    public function hashes(Request $request): JsonResponse
    {
        $component = Component::query()->find((string) $request->query('id'));
        $version = (string) $request->query('version');
        abort_if($component === null || ! in_array($version, array_filter([$component->version, $component->previous_version]), true), 404, 'That component isn’t approved.');
        abort_unless(Components::mayUse($request->user(), $component), 403, 'None of your apps use this component.');
        $this->result = Components::hashes($component->id, $version);

        return $this->jsonSuccess();
    }

    /** How an approval is getting on (Components::progress), or null. */
    public function progress(Request $request): JsonResponse
    {
        $this->result = Components::progress((string) $request->query('id'));

        return $this->jsonSuccess();
    }

    public function approve(Request $request): JsonResponse
    {
        $component = Components::approve((string) $request->input('id'), $request->user());
        $this->result = ['id' => $component->id, 'version' => $component->version];

        return $this->jsonSuccess();
    }

    public function rollback(Request $request): JsonResponse
    {
        $component = Components::rollback((string) $request->input('id'), $request->user());
        $this->result = ['id' => $component->id, 'version' => $component->version];

        return $this->jsonSuccess();
    }

    public function remove(Request $request): JsonResponse
    {
        Components::remove((string) $request->input('id'));
        $this->result = true;

        return $this->jsonSuccess();
    }

    public static function routes(): void
    {
        Route::get('/catalog', [self::class, 'catalog'])->name('components.catalog');
        Route::get('/progress', [self::class, 'progress'])->name('components.progress');
        Route::post('/approve', [self::class, 'approve'])->name('components.approve');
        Route::post('/remove', [self::class, 'remove'])->name('components.remove');
        Route::post('/rollback', [self::class, 'rollback'])->name('components.rollback');
        Route::post('/default', [self::class, 'makeDefault'])->name('components.default');
    }
}
