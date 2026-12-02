<?php

namespace App\Http\Controllers\Os;

use App\Http\Controllers\Controller;
use App\Services\CalendarFetcher;
use App\Services\FrameChecker;
use App\Services\WebFetcher;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

/**
 * WebController
 *
 * The Browser's server side (/os/net/*, the MVP's net.framecheck and net.fetch): checking whether a page can be shown
 * in a frame, and saving a web file into the drive. Both only reach public addresses (App\Support\PublicAddress).
 */
class WebController extends Controller
{
    /**
     * Whether a page can be shown in a frame, from its framing rules.
     */
    public function framecheck(Request $request, FrameChecker $checker): JsonResponse
    {
        $this->result = $checker->check((string) $request->query('url'), $request->getSchemeAndHttpHost());

        return $this->jsonSuccess();
    }

    /**
     * Saves a web file into the drive on the server. A guest's files are in its browser instead, so guests are refused.
     */
    public function fetch(Request $request, WebFetcher $fetcher): JsonResponse
    {
        if ($request->user()->isGuest()) {
            return $this->jsonError('Guests can’t download files to this computer yet.', 403);
        }
        $this->result = $fetcher->download($request->user(), (string) $request->input('url'), (string) $request->input('dir', '/Downloads'), (string) $request->input('name', ''));

        return $this->jsonSuccess();
    }

    /**
     * Calendar's subscriptions: a calendar published on the web, as text.
     */
    public function calendar(Request $request, CalendarFetcher $fetcher): JsonResponse
    {
        $this->result = $fetcher->fetch((string) $request->query('url'));

        return $this->jsonSuccess();
    }

    /**
     * The /os/net routes; downloads and calendar subscriptions share the net-fetch rate limit.
     */
    public static function routes(): void
    {
        Route::get('/framecheck', [self::class, 'framecheck'])->name('net.framecheck');
        Route::post('/fetch', [self::class, 'fetch'])->middleware('throttle:net-fetch')->name('net.fetch');
        Route::get('/calendar', [self::class, 'calendar'])->middleware('throttle:net-fetch')->name('net.calendar');
    }
}
