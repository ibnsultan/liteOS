<?php

namespace App\Http\Controllers\Os;

use App\Http\Controllers\Controller;
use App\Support\Accounts;
use App\Support\OtherDrives;
use App\Support\SecurityLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Route;

/**
 * AccountController
 *
 * The signed-in user's own account (/os/account), from Settings › Accounts: their display name and password. Role,
 * quota and disabling are the administrator's (UsersController). An administrator can stop a Local account changing
 * either (the account.name and account.password gates). Also the notices the desktop shows once at sign-in: an
 * administrator having opened this account's files (App\Support\OtherDrives).
 */
class AccountController extends Controller
{
    public function update(Request $request): JsonResponse
    {
        $this->result = Accounts::update($request->user(), ['name' => (string) $request->input('name')])->toPublic();

        return $this->jsonSuccess();
    }

    public function password(Request $request): JsonResponse
    {
        $user = $request->user();
        if (! Hash::check((string) $request->input('current'), $user->password)) {
            SecurityLog::passwordChangeRefused($user);

            return $this->jsonError('Your current password is wrong.', 403);
        }

        $new = (string) $request->input('new');
        $this->result = Accounts::update($user, ['password' => $new])->toPublic();
        if ($new !== '') {
            SecurityLog::passwordChanged($user);
        }

        return $this->jsonSuccess();
    }

    /**
     * What the account should be told once, now: [{ admin, day }] for each administrator who opened its files and each
     * day, not yet told. Asking marks them told.
     */
    public function notices(Request $request): JsonResponse
    {
        $this->result = ['driveOpenings' => OtherDrives::takeNotices($request->user())];

        return $this->jsonSuccess();
    }

    public static function routes(): void
    {
        Route::post('/notices', [self::class, 'notices'])->name('account.notices');
        Route::post('/update', [self::class, 'update'])->middleware('can:account.name')->name('account.update');
        Route::post('/password', [self::class, 'password'])->middleware('can:account.password')->name('account.password');
    }
}
