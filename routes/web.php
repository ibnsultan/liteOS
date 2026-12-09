<?php

use App\Http\Controllers\AppsController;
use App\Http\Controllers\Auth\LockController;
use App\Http\Controllers\Auth\SetupController;
use App\Http\Controllers\Auth\SignInController;
use App\Http\Controllers\AuthController;
use App\Http\Controllers\ComponentFilesController;
use App\Http\Controllers\SdkController;
use App\Http\Controllers\ShellController;
use App\Http\Middleware\EnsureAccountActive;
use App\Http\Middleware\EnsureSetUp;
use App\Http\Middleware\EnsureUnlocked;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Session\Middleware\AuthenticateSession;
use Illuminate\Session\Middleware\StartSession;
use Illuminate\Support\Facades\Route;
use Illuminate\View\Middleware\ShareErrorsFromSession;

/**
 * Pages
 *
 * First-run setup, signing in, the lock screen, and once in, the desktop and each app window's page.
 */
SetupController::routes();

/**
 * Code's live preview page: framed by the Code app in a sandbox with an opaque origin, so it gets no session, no
 * sign-in check and no CSRF check (AppsController::codePreview). It holds nothing and shows only what Code posts it.
 */
Route::get('/apps/code/preview', [AppsController::class, 'codePreview'])->name('apps.code.preview')
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class, AuthenticateSession::class]);

/**
 * A store app's files (App\Support\Packages), for its sandboxed frame: the frame's origin is opaque, so its requests
 * carry no cookies, and the account comes from the signed token in the path instead (AppsController::sandboxed).
 */
Route::get('/apps/{app}/~{token}/{path}', [AppsController::class, 'sandboxed'])->name('apps.sandboxed')
    ->where(['app' => '[a-z0-9]+(\.[a-z0-9-]+)+', 'token' => '[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', 'path' => '.+'])
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class, AuthenticateSession::class]);

/**
 * The SDK a package's page loads. A signed-in page of LiteOS itself gets the whole SDK; a store app's sandboxed page
 * (no cookies, another site to the browser) gets the bridge to the desktop instead (SdkController).
 */
Route::get('/sdk/v1/liteos.js', [SdkController::class, 'script'])->name('sdk.script');
Route::get('/sdk/v1/ui.css', [SdkController::class, 'styles'])->name('sdk.styles');

Route::middleware(EnsureSetUp::class)->group(function () {
    SignInController::routes();
    LockController::routes();

    Route::middleware(['auth', EnsureAccountActive::class, EnsureUnlocked::class])->group(function () {
        Route::get('/', [ShellController::class, 'show'])->name('home');
        Route::get('/apps/{app}', [AppsController::class, 'show'])->name('apps.show');

        /** A package's files (reverse-domain id, such as co.liteos.hello) and the SDK it loads. */
        Route::get('/apps/{app}/{path}', [AppsController::class, 'file'])->name('apps.file')
            ->where(['app' => '[a-z0-9]+(\.[a-z0-9-]+)+', 'path' => '.+']);

        /** An approved component's files, downloaded into the browser's cache (App\Support\Components). */
        Route::get('/components/{id}/{version}/{path}', [ComponentFilesController::class, 'file'])->name('components.file')
            ->where(['id' => '[a-z0-9]+(\.[a-z0-9-]+)+', 'version' => '[0-9A-Za-z.+-]+', 'path' => '.+']);
    });
});

/**
 * Session API
 *
 * What the running desktop asks about its session, answered in JSON (prefix /auth, names auth.*).
 */
Route::prefix('auth')->group(fn () => AuthController::routes());
