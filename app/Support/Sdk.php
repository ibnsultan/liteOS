<?php

namespace App\Support;

/**
 * Sdk
 *
 * The app SDK, version 1. Bundled apps load its
 * files one by one through resources/views/layouts/window.blade.php; apps that are packages load /sdk/v1/liteos.js and
 * /sdk/v1/ui.css (App\Http\Controllers\SdkController), which are the same files joined, so the two can't drift.
 *
 * VERSION must match SDK_VERSION in public/assets/js/sdk.js. An app's manifest "sdk" is a range the version has to
 * satisfy (satisfies()) before the app is installed.
 */
class Sdk
{
    /** The SDK's version (semver). Raise the minor for additions, the major for anything that breaks an app. */
    const VERSION = '1.0.0';

    /** @var list<string> the scripts of /sdk/v1/liteos.js, from public/assets/js, in the window layout's order */
    const SCRIPTS = ['range.js', 'icons.js', 'apps.js', 'menu.js', 'usb.js', 'sdk.js'];

    /**
     * @var list<string> the scripts of the bridge, the SDK a store app's sandboxed page gets (bridge()): the same SDK,
     *                   talking to the desktop through bridge.js instead of reaching into it, and without the USB code
     *                   (a store app reaches files only through the desktop)
     */
    const BRIDGE_SCRIPTS = ['bridge.js', 'range.js', 'icons.js', 'apps.js', 'menu.js', 'sdk.js'];

    /** @var list<string> the stylesheets of /sdk/v1/ui.css, from public/assets/css (app.css's imports first) */
    const STYLES = ['tokens.css', 'a11y.css', 'dialog.css', 'app.css', 'range.css', 'menu.css'];

    /**
     * Whether a version satisfies a manifest's range. Understood: "^1.2" (same major, at least 1.2; for 0.x, same
     * minor), "~1.2" (same major and minor, at least 1.2), ">=1.2", an exact "1.2.0", and "*". Missing parts count as 0.
     * Anything else is false, so an app with a range LiteOS doesn't understand isn't installed.
     */
    public static function satisfies(string $range, string $version = self::VERSION): bool
    {
        $range = trim($range);
        if ($range === '*') {
            return true;
        }
        if (! preg_match('/^(\^|~|>=)?\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?$/', $range, $m) || ! ($have = self::parse($version))) {
            return false;
        }
        $op = $m[1];
        $want = [(int) $m[2], (int) ($m[3] ?? 0), (int) ($m[4] ?? 0)];
        $atLeast = $have >= $want;

        return match ($op) {
            '^' => $atLeast && ($want[0] > 0 ? $have[0] === $want[0] : $have[0] === 0 && $have[1] === $want[1]),
            '~' => $atLeast && $have[0] === $want[0] && $have[1] === $want[1],
            '>=' => $atLeast,
            default => $have === $want,
        };
    }

    /**
     * A version's [major, minor, patch], or null when it isn't one.
     *
     * @return array{0: int, 1: int, 2: int}|null
     */
    private static function parse(string $version): ?array
    {
        return preg_match('/^(\d+)\.(\d+)\.(\d+)$/', trim($version), $m) ? [(int) $m[1], (int) $m[2], (int) $m[3]] : null;
    }

    /**
     * The SDK's scripts joined, after the page's LOS_CONFIG (and, for the Guest account, its browser drive, which has
     * to come before anything asks for a file, as in resources/views/partials/config.blade.php).
     *
     * @param  array<string, mixed>  $config  App\Support\ClientConfig::make()
     */
    public static function script(array $config, bool $guest): string
    {
        $files = array_merge($guest ? ['guest-drive.js'] : [], self::SCRIPTS);
        $out = '/* LiteOS SDK '.self::VERSION." */\nwindow.LOS_CONFIG = ".json_encode($config, JSON_UNESCAPED_SLASHES | JSON_HEX_TAG).";\n";
        foreach ($files as $file) {
            $out .= "\n/* ".$file." */\n".file_get_contents(public_path('assets/js/'.$file)).";\n";
        }

        return $out;
    }

    /**
     * The SDK for a store app's sandboxed page (App\Support\Packages): LOS_CONFIG holds only what is the same for
     * everyone (no account, no CSRF token, no apps), and bridge.js gets the rest from the desktop once it is connected.
     */
    public static function bridge(): string
    {
        $config = [
            'base' => rtrim(url('/'), '/').'/',
            'version' => (string) config('liteos.version'),
            'csrf' => '',
            'apps' => [],
            'components' => [],
            'guest' => false,
            'account' => null,
            'can' => null,
            'kinds' => config('liteos.kinds'),
            'wallpapers' => [],
            'accents' => [],
            'systemIcons' => app(SystemIcons::class)->forClient(),
            'bridge' => true,
        ];
        $out = '/* LiteOS SDK '.self::VERSION." (bridge) */\nwindow.LOS_CONFIG = ".json_encode($config, JSON_UNESCAPED_SLASHES | JSON_HEX_TAG).";\n";
        foreach (self::BRIDGE_SCRIPTS as $file) {
            $out .= "\n/* ".$file." */\n".file_get_contents(public_path('assets/js/'.$file)).";\n";
        }

        return $out;
    }

    /**
     * The OS look joined into one stylesheet. app.css's @import lines are left out: what they import comes first.
     */
    public static function styles(): string
    {
        $out = '/* LiteOS SDK '.self::VERSION." */\n";
        foreach (self::STYLES as $file) {
            $css = (string) file_get_contents(public_path('assets/css/'.$file));
            $out .= "\n/* ".$file." */\n".preg_replace('/^\s*@import\s[^;]+;\s*$/m', '', $css)."\n";
        }

        return $out;
    }

    /**
     * When the files behind the SDK last changed, for the stylesheet's ETag.
     */
    public static function changed(): int
    {
        return max(array_map(fn (string $f) => (int) @filemtime(public_path('assets/css/'.$f)), self::STYLES));
    }
}
