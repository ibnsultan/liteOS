<?php

namespace App\Http\Controllers\Os;

use App\Http\Controllers\Controller;
use App\Services\PackageRelay;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * PackageController
 *
 * The package relay (/os/net/package?url=…, GET): Composer's downloads for Composer running in the browser's sandbox
 * in Code and the Terminal. See App\Services\PackageRelay.
 */
class PackageController extends Controller
{
    public function package(Request $request, PackageRelay $relay): StreamedResponse
    {
        $headers = [];
        foreach (PackageRelay::PASS as $name) {
            $headers[$name] = (string) $request->header('X-Los-'.$name, '');
        }

        return $relay->relay((string) $request->query('url', ''), $headers, (string) $request->header('X-Los-User-Agent', ''));
    }

    public static function routes(): void
    {
        Route::get('/package', [self::class, 'package'])->middleware('throttle:net-package')->name('net.package');
    }
}
