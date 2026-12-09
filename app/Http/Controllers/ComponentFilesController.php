<?php

namespace App\Http\Controllers;

use App\Models\Component;
use App\Support\Components;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

/**
 * ComponentFilesController
 *
 * An approved component's files (/components/<id>/<version>/<file>), which a device downloads into the browser's cache
 * (OS.components). Only to accounts that may open an app using the component (App\Support\Components::mayUse). The
 * version on the server and the one before it are served, so a device that still has the older one can finish a
 * download it started. A version's files never change, so they may be cached for good.
 */
class ComponentFilesController extends Controller
{
    public function file(Request $request, string $id, string $version, string $path): BinaryFileResponse
    {
        $component = Component::query()->find($id);
        abort_if($component === null || ! in_array($version, array_filter([$component->version, $component->previous_version]), true), 404);
        abort_unless(Components::mayUse($request->user(), $component), 403, 'None of your apps use this component.');

        $root = realpath(Components::folder($id, $version));
        $abs = $root ? realpath($root.DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $path)) : false;
        abort_if($abs === false || ! is_file($abs) || ! str_starts_with($abs, $root.DIRECTORY_SEPARATOR), 404);

        $ext = strtolower(pathinfo($abs, PATHINFO_EXTENSION));

        return response()->file($abs, [
            'Content-Type' => AppsController::PACKAGE_TYPES[$ext] ?? 'application/octet-stream',
            'Cache-Control' => 'private, max-age=31536000, immutable',
        ]);
    }
}
