<?php

namespace App\Support;

use App\Models\User;

/**
 * Capabilities
 *
 * What an account may do, decided in one place. The gates in AppServiceProvider, the routes,
 * the settings filter, the app list sent to the browser and User::toPublic()['can'] all ask for(), so the server and
 * the UI can't disagree.
 *
 * Administrators and standard users can do everything they could before; only administrators manage accounts and the
 * system. A Local account gets the role's limited defaults, which an administrator can tune with the switches stored
 * in users.permissions: web (bool), apps (list of app ids, or null for config liteos.local_apps), changeName and
 * changePassword (bool). "drive" is a drive on the server; "files" is having files at all, which a guest also has, in
 * its browser (public/guest-sw.js). The Guest account has no drive on the server, can't lock (there's no password to
 * unlock with) and gets web access and apps from the system settings guestWeb and guestApps. A disabled account can
 * do nothing. An app an administrator switched off for everyone (system setting disabledApps) is in no account's list.
 */
class Capabilities
{
    /** @var list<string> the switches an administrator may set on a Local account */
    const SWITCHES = ['web', 'changeName', 'changePassword'];

    /**
     * The built-in Guest account is set for all guests at once in the system settings; its files stay in the browser.
     *
     * @return array{drive: bool, files: bool, web: bool, apps: list<string>, settingsDevice: bool, changeName: bool, changePassword: bool, lock: bool, usb: bool, print: bool, admin: bool, otherDrives: bool}
     */
    public static function for(User $user): array
    {
        if ($user->isDisabled()) {
            return ['drive' => false, 'files' => false, 'web' => false, 'apps' => [], 'settingsDevice' => false, 'changeName' => false,
                'changePassword' => false, 'lock' => false, 'usb' => false, 'print' => false, 'admin' => false, 'otherDrives' => false];
        }

        $installed = self::enabledApps();

        if ($user->isGuest()) {
            $web = (bool) SystemSettings::get('guestWeb');
            $apps = SystemSettings::get('guestApps') ?? config('liteos.local_apps', []);

            return ['drive' => false, 'files' => true, 'web' => $web, 'apps' => self::allowedApps(is_array($apps) ? $apps : [], $installed, $web),
                'settingsDevice' => false, 'changeName' => false, 'changePassword' => false, 'lock' => false, 'usb' => false,
                'print' => true, 'admin' => false, 'otherDrives' => false];
        }

        if (! $user->isLocal()) {
            return ['drive' => true, 'files' => true, 'web' => true, 'apps' => self::withOwnStoreApps($user, $installed), 'settingsDevice' => true, 'changeName' => true,
                'changePassword' => true, 'lock' => true, 'usb' => true, 'print' => true, 'admin' => $user->isAdmin(),
                'otherDrives' => OtherDrives::allowed($user)];
        }

        $switches = self::cleanPermissions($user->permissions ?? []);
        $web = $switches['web'] ?? true;
        $apps = $switches['apps'] ?? config('liteos.local_apps', []);

        return [
            'drive' => true,
            'files' => true,
            'web' => $web,
            'apps' => self::allowedApps($apps, $installed, $web),
            'settingsDevice' => false,
            'changeName' => $switches['changeName'] ?? true,
            'changePassword' => $switches['changePassword'] ?? true,
            'lock' => true,
            'usb' => true,
            'print' => true,
            'admin' => false,
            'otherDrives' => false,
        ];
    }

    /**
     * The installed apps in launcher order, without those an administrator switched off for everyone (system setting
     * disabledApps). Every account's apps come from this list, so a switched-off app leaves the launcher, the dock,
     * "Open with", file associations and the "app" gate for every account type at once.
     *
     * @return list<string>
     */
    public static function enabledApps(): array
    {
        $off = self::cleanDisabledApps(SystemSettings::get('disabledApps'));

        return array_values(array_diff(app(AppRegistry::class)->ids(), $off));
    }

    /**
     * An administrator's or standard account's apps: the bundled ones, plus only the store apps it installed for itself
     * (App\Support\Packages). A store app on the server isn't in anyone's launcher until they install it.
     *
     * @param  list<string>  $enabled
     * @return list<string>
     */
    private static function withOwnStoreApps(User $user, array $enabled): array
    {
        $registry = app(AppRegistry::class);
        $own = array_flip(Packages::installedBy($user));

        return array_values(array_filter($enabled, fn (string $id) => ! $registry->isSandboxed($id) || isset($own[$id])));
    }

    /**
     * A list of apps to switch off, keeping installed app ids only and never a system app ("system": true in its
     * manifest: Files and Settings), which can't be switched off.
     *
     * @return list<string>
     */
    public static function cleanDisabledApps(mixed $ids): array
    {
        if (! is_array($ids)) {
            return [];
        }
        $apps = app(AppRegistry::class);

        return array_values(array_unique(array_filter($ids, fn ($id) => is_string($id) && ($app = $apps->find($id)) !== null
            && empty($app['system']))));
    }

    /**
     * Whether the account may open the app.
     */
    public static function allowsApp(User $user, string $id): bool
    {
        return in_array($id, self::for($user)['apps'], true);
    }

    /**
     * An administrator's switches for a Local account, keeping only known keys with acceptable values. "apps" keeps
     * installed app ids only; null (or leaving it out) means the default list.
     *
     * @param  array<mixed>  $in
     * @return array{web?: bool, changeName?: bool, changePassword?: bool, apps?: list<string>|null}
     */
    public static function cleanPermissions(array $in): array
    {
        $out = [];
        foreach (self::SWITCHES as $key) {
            if (array_key_exists($key, $in)) {
                $out[$key] = (bool) $in[$key];
            }
        }
        if (array_key_exists('apps', $in)) {
            $installed = app(AppRegistry::class)->ids();
            $out['apps'] = is_array($in['apps'])
                ? array_values(array_unique(array_filter($in['apps'], fn ($id) => is_string($id) && in_array($id, $installed, true))))
                : null;
        }

        return $out;
    }

    /**
     * The apps from the list that are installed, in launcher order, with Settings and the Store always (Settings is
     * where anyone locks, signs out or changes their wallpaper; the Store is where anyone gets the components their apps
     * use) and the Browser only with web access.
     *
     * @param  array<mixed>  $wanted
     * @param  list<string>  $installed
     * @return list<string>
     */
    private static function allowedApps(array $wanted, array $installed, bool $web): array
    {
        return array_values(array_filter($installed, fn (string $id) => $id === 'settings' || $id === 'store'
            || (in_array($id, $wanted, true) && ($id !== 'browser' || $web))));
    }
}
