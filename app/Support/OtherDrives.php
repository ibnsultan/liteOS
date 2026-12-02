<?php

namespace App\Support;

use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * OtherDrives
 *
 * An administrator opening another account's drive, read-only (Terminal's cd ~sam, Files' This PC › Users): only an
 * administrator, only while the system setting adminOtherDrives is on (Settings › Accounts, off by default), and never
 * the Guest account (it has no drive here). Each opening goes to the security log (drive.other), and the owner is told
 * at their next sign-in: one row in drive_openings per owner, administrator and day, shown once by the desktop.
 */
class OtherDrives
{
    /**
     * Whether this account may open other accounts' drives now.
     */
    public static function allowed(User $user): bool
    {
        return $user->isAdmin() && ! $user->isDisabled() && (bool) SystemSettings::get('adminOtherDrives');
    }

    /**
     * The account whose drive is asked for, after the checks; aborts with a plain sentence otherwise.
     */
    public static function owner(User $admin, string $username): User
    {
        abort_unless(self::allowed($admin), 403, $admin->isAdmin()
            ? 'Opening other accounts’ files is turned off. Turn it on in Settings › Accounts.'
            : 'Only an administrator can open other accounts’ files.');
        $owner = User::query()->where('username', $username)->first();
        abort_if(! $owner || $owner->isGuest(), 404, 'There’s no account called “'.$username.'”.');
        abort_if($owner->is($admin), 400, 'That’s your own drive.');

        return $owner;
    }

    /**
     * The accounts an administrator may open: name, display name, account type, disabled, storage used and allowed.
     *
     * @return list<array{username: string, name: string, role: string, disabled: bool, used: int, quota: int}>
     */
    public static function owners(User $admin): array
    {
        abort_unless(self::allowed($admin), 403, 'Opening other accounts’ files is turned off.');

        return User::query()->orderBy('username')->get()
            ->reject(fn (User $u) => $u->is($admin) || $u->isGuest())
            ->map(fn (User $u) => [
                'username' => $u->username,
                'name' => (string) $u->name,
                'role' => $u->role->value,
                'disabled' => $u->isDisabled(),
                'used' => Drive::usage($u->username),
                'quota' => Drive::quotaBytes($u),
            ])->values()->all();
    }

    /**
     * Notes an opening: a line in the security log, and the owner's notice for the day (once per administrator).
     */
    public static function record(User $admin, User $owner, string $action, string $path): void
    {
        SecurityLog::otherDrive($owner, $action, $path);
        DB::table('drive_openings')->insertOrIgnore([
            'owner_id' => $owner->getKey(),
            'admin_id' => $admin->getKey(),
            'admin_name' => (string) ($admin->name ?: $admin->username),
            'opened_on' => now()->toDateString(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    /**
     * The openings this account hasn't been told about, oldest first, marked as told.
     *
     * @return list<array{admin: string, day: string}>
     */
    public static function takeNotices(User $owner): array
    {
        $rows = DB::table('drive_openings')->where('owner_id', $owner->getKey())->whereNull('seen_at')->orderBy('opened_on')->get();
        if ($rows->isEmpty()) {
            return [];
        }
        DB::table('drive_openings')->whereIn('id', $rows->pluck('id'))->update(['seen_at' => now(), 'updated_at' => now()]);

        return $rows->map(fn ($r) => ['admin' => (string) $r->admin_name, 'day' => (string) $r->opened_on])->values()->all();
    }
}
