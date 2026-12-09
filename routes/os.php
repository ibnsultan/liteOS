<?php

/**
 * Desktop API
 *
 * The desktop's API (prefix /os, names os.*, signed in only; see RouteServiceProvider). One line per controller, each
 * controller lists its own routes in routes(). Actions map to /os/a/b (GET for reads, POST for changes), so the
 * shell's api() maps actions to URLs with one rule (LOS_endpoint in apps.js).
 *
 * Each group asks the gate for what it needs (App\Support\Capabilities), so a limited account is refused here even
 * when an app calls the API directly; the account routes ask per route (AccountController).
 */

use App\Http\Controllers\Os\AccountController;
use App\Http\Controllers\Os\ComponentsController;
use App\Http\Controllers\Os\DriveController;
use App\Http\Controllers\Os\MediaController;
use App\Http\Controllers\Os\PackageController;
use App\Http\Controllers\Os\SettingsController;
use App\Http\Controllers\Os\StoreController;
use App\Http\Controllers\Os\StreamController;
use App\Http\Controllers\Os\SystemController;
use App\Http\Controllers\Os\TrashController;
use App\Http\Controllers\Os\UsageController;
use App\Http\Controllers\Os\UsersController;
use App\Http\Controllers\Os\WebController;
use Illuminate\Support\Facades\Route;

Route::prefix('settings')->group(fn () => SettingsController::routes());
Route::prefix('account')->group(fn () => AccountController::routes());
Route::prefix('usage')->group(fn () => UsageController::routes());
Route::middleware('can:drive')->group(function () {
    Route::prefix('fs')->group(fn () => DriveController::routes());
    Route::prefix('trash')->group(fn () => TrashController::routes());
});
Route::middleware('can:media')->prefix('media')->group(fn () => MediaController::routes());
Route::middleware('can:web')->prefix('net')->group(function () {
    WebController::routes();
    StreamController::routes();
    PackageController::routes();
});

/** The components the account's apps may use, for any account; the rest of /components is for administrators. */
Route::get('/components/mine', [ComponentsController::class, 'mine'])->name('components.mine');
Route::get('/components/hashes', [ComponentsController::class, 'hashes'])->name('components.hashes');
Route::get('/components/builds', [ComponentsController::class, 'builds'])->name('components.builds');
Route::post('/components/choose', [ComponentsController::class, 'choose'])->name('components.choose');

/** Store apps: listing and installing for any account (Packages refuses Local accounts and the guest). */
Route::prefix('store')->group(fn () => StoreController::routes());

/** Administrators only */
Route::middleware('can:admin')->group(function () {
    Route::prefix('users')->group(fn () => UsersController::routes());
    Route::prefix('system')->group(fn () => SystemController::routes());
    Route::prefix('components')->group(fn () => ComponentsController::routes());
    Route::prefix('store')->group(fn () => StoreController::adminRoutes());
});
