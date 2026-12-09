<?php

namespace Tests\Feature;

use App\Http\Controllers\AppsController;
use App\Models\StoreApp;
use App\Models\User;
use App\Support\AppRegistry;
use App\Support\Guest;
use App\Support\Packages;
use App\Support\SafeZip;
use App\Support\SystemSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Tests\TestCase;
use ZipArchive;

/**
 * PackagesTest
 *
 * Store apps installed on this LiteOS: checked and unpacked outside the public
 * folder, listed with the bundled apps as sandboxed, and served only behind a signed token with the browser's sandbox
 * on every file. Their page's SDK is the bridge, which holds nothing of anyone's.
 */
class PackagesTest extends TestCase
{
    use RefreshDatabase;

    private string $root;

    private string $work;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('drives');
        $this->root = sys_get_temp_dir().DIRECTORY_SEPARATOR.'los-pkg-'.bin2hex(random_bytes(4));
        $this->work = $this->root.'-work';
        File::ensureDirectoryExists($this->work);
        config(['liteos.packages_path' => $this->root]);
        Packages::forget();
        $this->app->forgetScopedInstances();
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->root);
        File::deleteDirectory($this->work);
        Packages::forget();
        parent::tearDown();
    }

    /**
     * A package zip: the manifest (merged over a valid one) and files, by name.
     *
     * @param  array<string, mixed>  $manifest
     * @param  array<string, string>  $files
     */
    private function zip(array $manifest = [], array $files = [], ?string $name = null): string
    {
        $m = array_merge(['id' => 'co.test.notes', 'name' => 'Notes', 'version' => '1.0.0', 'sdk' => '^1.0', 'entry' => 'index.html', 'icon' => 'icon.svg', 'permissions' => ['files.pick']], $manifest);
        $files += [
            'manifest.json' => json_encode($m),
            'index.html' => '<!doctype html><script src="/sdk/v1/liteos.js"></script><script src="app.js"></script>',
            'app.js' => 'LiteOS.ready(() => {});',
            'icon.svg' => '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        ];
        $path = $this->work.DIRECTORY_SEPARATOR.($name ?? bin2hex(random_bytes(4))).'.zip';
        $zip = new ZipArchive;
        $zip->open($path, ZipArchive::CREATE | ZipArchive::OVERWRITE);
        foreach ($files as $n => $content) {
            if ($content !== null) {
                $zip->addFromString($n, $content);
            }
        }
        $zip->close();

        return $path;
    }

    private function install(array $manifest = [], array $files = []): array
    {
        $m = Packages::install($this->zip($manifest, $files));
        $this->app->forgetScopedInstances();

        return $m;
    }

    /** A standard account that installed the app for itself. */
    private function owner(string $id = 'co.test.notes'): User
    {
        $user = User::factory()->create();
        Packages::installFor($user, $id);

        return $user;
    }

    /** The URL the desktop's frame ends up on for the app: /apps/<id> sends it on behind a token. */
    private function entryFor(User $user, string $id = 'co.test.notes'): string
    {
        $to = $this->actingAs($user)->get('/apps/'.$id.'?win=w1')->assertRedirect()->headers->get('Location');
        $this->assertMatchesRegularExpression('#/apps/'.preg_quote($id, '#').'/~[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/index\.html\?win=w1$#', $to);

        return (string) parse_url($to, PHP_URL_PATH);
    }

    public function test_an_installed_package_is_listed_as_a_sandboxed_app_with_its_permissions(): void
    {
        $this->install(['permissions' => ['files.folder'], 'folders' => ['/Notes']]);
        $this->assertDirectoryExists($this->root.'/co.test.notes/1.0.0');

        $user = $this->owner();
        $app = collect(app(AppRegistry::class)->forClient($user))->firstWhere('id', 'co.test.notes');
        $this->assertNotNull($app);
        $this->assertTrue($app['sandbox']);
        $this->assertFalse($app['system']);
        $this->assertSame(['files.folder'], $app['permissions']);
        $this->assertSame(['/Notes'], $app['folders']);
        $this->assertSame(url('apps/co.test.notes'), $app['entry']);
        $this->assertSame(url('apps/co.test.notes/icon.svg').'?v=1.0.0', $app['img']);
        $this->assertFalse(collect(app(AppRegistry::class)->forClient($user))->firstWhere('id', 'settings')['sandbox']);
    }

    public function test_installing_a_new_version_replaces_the_old_one(): void
    {
        $this->install();
        $this->install(['version' => '1.1.0']);

        /** The version replaced stays for a roll back; the one before it goes. */
        $this->assertDirectoryExists($this->root.'/co.test.notes/1.0.0');
        $this->install(['version' => '1.2.0']);
        $this->assertDirectoryDoesNotExist($this->root.'/co.test.notes/1.0.0');
        $this->assertDirectoryExists($this->root.'/co.test.notes/1.1.0');
        $this->assertSame('1.2.0', Packages::find('co.test.notes')['version']);
        $this->assertSame('1.1.0', StoreApp::query()->find('co.test.notes')->previous_version);
    }

    public function test_a_bad_package_is_refused_with_a_reason(): void
    {
        $cases = [
            [['kind' => 'component'], [], 'component'],
            [['id' => 'notes'], [], 'reverse-domain'],
            [['id' => 'settings.x', 'name' => ''], [], 'name'],
            [['version' => '1.0'], [], 'version'],
            [['sdk' => '^9.0'], [], 'newer LiteOS'],
            [['entry' => 'missing.html'], [], 'entry'],
            [['icon' => 'missing.svg'], [], 'icon'],
            [['permissions' => ['settings.write']], [], 'permission'],
            [['permissions' => ['files.folder']], [], 'folders'],
            [['permissions' => ['files.folder'], 'folders' => ['/../etc']], [], 'plain drive path'],
            [[], ['../evil.js' => 'x'], 'unsafe name'],
            [[], ['manifest.json' => 'not json'], 'manifest'],
        ];
        foreach ($cases as [$manifest, $files, $reason]) {
            try {
                Packages::install($this->zip($manifest, $files));
                $this->fail('Installed a package that should be refused ('.$reason.').');
            } catch (HttpException $e) {
                $this->assertSame(422, $e->getStatusCode());
                $this->assertStringContainsString($reason, $e->getMessage());
            }
        }
        $this->assertSame([], Packages::all());
    }

    public function test_a_package_cant_take_a_bundled_apps_id(): void
    {
        File::ensureDirectoryExists(public_path('assets/apps/co.test.taken'));
        try {
            $this->expectException(HttpException::class);
            Packages::install($this->zip(['id' => 'co.test.taken']));
        } finally {
            File::deleteDirectory(public_path('assets/apps/co.test.taken'));
        }
    }

    public function test_safe_names_stay_inside_the_folder(): void
    {
        foreach (['a.js', 'lib/a.js', 'a b/c.d'] as $ok) {
            $this->assertTrue(SafeZip::safeName($ok), $ok);
        }
        foreach (['', '/a', '../a', 'a/../../b', 'a\\b', 'C:/a', 'a//b', "a\0b", './a'] as $bad) {
            $this->assertFalse(SafeZip::safeName($bad), $bad);
        }
    }

    public function test_every_file_is_served_behind_the_token_with_the_sandbox(): void
    {
        $this->install([], ['data/notes.json' => '{}', 'pic.png' => 'x']);
        $user = $this->owner();
        $entry = $this->entryFor($user);
        $dir = substr($entry, 0, -strlen('index.html'));

        /** without cookies, as the sandboxed frame asks */
        $this->app['auth']->forgetGuards();
        foreach (['index.html' => 'text/html; charset=utf-8', 'app.js' => 'text/javascript; charset=utf-8', 'icon.svg' => 'image/svg+xml', 'data/notes.json' => 'application/json', 'pic.png' => 'image/png'] as $file => $type) {
            $res = $this->call('GET', $dir.$file, [], [], [], ['HTTP_SEC_FETCH_DEST' => 'iframe']);
            $res->assertOk()->assertHeader('Content-Type', $type)->assertHeader('X-Content-Type-Options', 'nosniff');
            $policy = (string) $res->headers->get('Content-Security-Policy');
            $this->assertStringStartsWith(AppsController::SANDBOX, $policy, $file);
            $this->assertStringNotContainsString('allow-same-origin', $policy);
            $this->assertDoesNotMatchRegularExpression("/(script|connect)-src [^;]*'self'/", $policy);
            $this->assertStringNotContainsString("'unsafe-eval'", $policy);
            $this->assertNull($res->headers->get('Set-Cookie'), $file);
        }
    }

    public function test_the_token_must_be_genuine_current_and_for_this_app_and_account(): void
    {
        $this->install();
        $this->install(['id' => 'co.test.other']);
        $user = $this->owner();
        $good = Packages::token($user, 'co.test.notes');
        $this->get('/apps/co.test.notes/~'.$good.'/app.js')->assertOk();

        [$body, $sig] = explode('.', $good);
        $this->get('/apps/co.test.notes/~'.$body.'.'.strrev($sig).'/app.js')->assertNotFound();
        $this->get('/apps/co.test.other/~'.$good.'/app.js')->assertNotFound();
        $this->get('/apps/co.test.notes/~'.Packages::token($user, 'co.test.notes', time() - Packages::TOKEN_SECONDS - 1).'/app.js')->assertNotFound();

        /** an account that may no longer open the app (disabled, or a Local account without it) */
        $user->forceFill(['disabled_at' => now()])->save();
        $this->get('/apps/co.test.notes/~'.$good.'/app.js')->assertNotFound();
        $local = User::factory()->local(['apps' => ['notepad']])->create();
        $this->get('/apps/co.test.notes/~'.Packages::token($local, 'co.test.notes').'/app.js')->assertNotFound();
    }

    public function test_paths_cant_leave_the_package(): void
    {
        $this->install();
        File::put($this->root.'/co.test.notes/secret.txt', 'outside');
        $t = Packages::token($this->owner(), 'co.test.notes');
        foreach (['../secret.txt', '..%2Fsecret.txt', '%2e%2e/secret.txt', '../installed.json', 'nothing.js'] as $p) {
            $this->get('/apps/co.test.notes/~'.$t.'/'.$p)->assertNotFound();
        }
    }

    public function test_only_the_icon_is_served_with_the_session_and_it_is_sandboxed_too(): void
    {
        $this->install();
        $this->actingAs(User::factory()->create());
        $icon = $this->get('/apps/co.test.notes/icon.svg')->assertOk();
        $this->assertSame(AppsController::SANDBOX, $icon->headers->get('Content-Security-Policy'));
        $this->get('/apps/co.test.notes/index.html')->assertNotFound();
        $this->get('/apps/co.test.notes/app.js')->assertNotFound();
    }

    public function test_a_guest_gets_a_store_apps_page_only_in_a_frame(): void
    {
        $this->install();
        User::factory()->admin()->create(['username' => 'owner']);
        SystemSettings::save(['guestEnabled' => true, 'guestApps' => ['co.test.notes']]);
        $guest = Guest::account();
        $this->actingAs($guest)->get('/apps/co.test.notes')->assertRedirect(route('home'));
        $t = Packages::token($guest, 'co.test.notes');
        $this->get('/apps/co.test.notes/~'.$t.'/index.html')->assertNotFound();
        $this->call('GET', '/apps/co.test.notes/~'.$t.'/index.html', [], [], [], ['HTTP_SEC_FETCH_DEST' => 'iframe'])->assertOk();
    }

    public function test_a_sandboxed_page_gets_the_bridge_without_any_account_data(): void
    {
        $user = User::factory()->create();
        $this->actingAs($user);
        $own = $this->get('/sdk/v1/liteos.js', ['Sec-Fetch-Site' => 'same-origin'])->assertOk()->getContent();
        $this->assertStringContainsString(csrf_token(), $own);
        $this->assertStringNotContainsString('/* bridge.js */', $own);

        $bridge = $this->get('/sdk/v1/liteos.js', ['Sec-Fetch-Site' => 'cross-site'])->assertOk()->getContent();
        $this->assertStringContainsString('/* bridge.js */', $bridge);
        $this->assertStringContainsString('"csrf":""', $bridge);
        $this->assertStringContainsString('"bridge":true', $bridge);
        $this->assertStringNotContainsString(csrf_token(), $bridge);
        $this->assertStringNotContainsString($user->username, $bridge);
        $this->assertStringNotContainsString('/* usb.js */', $bridge);

        $this->app['auth']->forgetGuards();
        $this->flushSession();
        $this->assertStringContainsString('/* bridge.js */', $this->get('/sdk/v1/liteos.js')->assertOk()->getContent());
        $this->get('/sdk/v1/ui.css')->assertOk()->assertHeader('Access-Control-Allow-Origin', '*');
    }

    public function test_the_artisan_commands_install_and_remove(): void
    {
        $zip = $this->zip();
        $this->artisan('liteos:install-package', ['zip' => $zip])->expectsOutputToContain('Notes 1.0.0 (co.test.notes) is installed.')->assertSuccessful();
        $this->artisan('liteos:install-package', ['zip' => $this->zip(['version' => 'x'])])->expectsOutputToContain('version')->assertFailed();
        Packages::forget();
        $this->artisan('liteos:remove-package', ['id' => 'co.test.notes'])->assertSuccessful();
        $this->assertDirectoryDoesNotExist($this->root.'/co.test.notes');
        $this->artisan('liteos:remove-package', ['id' => 'co.test.notes'])->assertFailed();
    }
}
