<?php

namespace Tests\Feature;

use App\Models\User;
use App\Support\AppRegistry;
use App\Support\Guest;
use App\Support\Sdk;
use App\Support\SystemSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * SdkTest
 *
 * SDK v1: /sdk/v1/liteos.js and /sdk/v1/ui.css built from the files bundled apps
 * load, the range check installation will use, and apps that are packages of static files served from their folder
 * under the same checks as a bundled app's page.
 */
class SdkTest extends TestCase
{
    use RefreshDatabase;

    private string $apps;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('drives');
        $this->apps = sys_get_temp_dir().DIRECTORY_SEPARATOR.'los-sdk-'.bin2hex(random_bytes(4));
        $pkg = $this->apps.DIRECTORY_SEPARATOR.'co.test.hello';
        File::ensureDirectoryExists($pkg.DIRECTORY_SEPARATOR.'lib');
        File::put($pkg.'/manifest.json', json_encode(['id' => 'co.test.hello', 'name' => 'Hello', 'version' => '1.2.0', 'sdk' => '^1.0', 'entry' => 'index.html', 'icon' => 'icon.svg']));
        File::put($pkg.'/icon.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"/>');
        File::put($pkg.'/index.html', '<!doctype html><script src="/sdk/v1/liteos.js"></script><script src="lib/app.js"></script>');
        File::put($pkg.'/lib/app.js', 'LiteOS.ready(() => {});');
        File::put($this->apps.'/secret.txt', 'outside the package');
        $settings = $this->apps.DIRECTORY_SEPARATOR.'settings';
        File::copyDirectory(public_path('assets/apps/settings'), $settings);
        config(['liteos.apps_path' => $this->apps]);
        $this->app->forgetScopedInstances();
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->apps);
        parent::tearDown();
    }

    /**
     * @return array<string, array{0: string, 1: string, 2: bool}>
     */
    public static function ranges(): array
    {
        return [
            'caret same major' => ['^1.0', '1.4.2', true],
            'caret lower minor' => ['^1.5', '1.4.2', false],
            'caret next major' => ['^1.0', '2.0.0', false],
            'caret zero major pins minor' => ['^0.3', '0.3.9', true],
            'caret zero major other minor' => ['^0.3', '0.4.0', false],
            'tilde same minor' => ['~1.4', '1.4.7', true],
            'tilde next minor' => ['~1.4', '1.5.0', false],
            'at least' => ['>=1.2', '3.0.0', true],
            'at least, lower' => ['>=1.2', '1.1.9', false],
            'exact' => ['1.0.0', '1.0.0', true],
            'exact, other' => ['1.0', '1.0.1', false],
            'any' => ['*', '7.1.0', true],
            'not understood' => ['1.x || 2', '1.0.0', false],
            'empty' => ['', '1.0.0', false],
        ];
    }

    #[DataProvider('ranges')]
    public function test_a_version_satisfies_a_manifests_range(string $range, string $version, bool $expected): void
    {
        $this->assertSame($expected, Sdk::satisfies($range, $version));
    }

    public function test_the_php_and_javascript_versions_match(): void
    {
        $this->assertStringContainsString("const SDK_VERSION = '".Sdk::VERSION."';", (string) file_get_contents(public_path('assets/js/sdk.js')));
        $this->assertTrue(Sdk::satisfies('^1.0'));
    }

    public function test_the_sdk_script_is_the_bundled_files_after_the_accounts_config(): void
    {
        $this->actingAs(User::factory()->create(['username' => 'amina']));
        $res = $this->get('/sdk/v1/liteos.js')->assertOk()->assertHeader('Content-Type', 'text/javascript; charset=utf-8');
        $js = $res->getContent();

        $this->assertStringContainsString('no-store', (string) $res->headers->get('Cache-Control'));
        $this->assertStringStartsWith('/* LiteOS SDK '.Sdk::VERSION.' */', $js);
        $this->assertMatchesRegularExpression('/^window\.LOS_CONFIG = \{.*"account":"amina"/m', $js);
        $this->assertStringContainsString((string) file_get_contents(public_path('assets/js/sdk.js')), $js);
        $this->assertLessThan(strpos($js, '/* sdk.js */'), strpos($js, '/* apps.js */'));
        $this->assertStringNotContainsString('/* guest-drive.js */', $js);
    }

    public function test_a_guests_sdk_starts_with_its_browser_drive(): void
    {
        User::factory()->admin()->create();
        SystemSettings::save(['guestEnabled' => true]);
        $this->actingAs(Guest::account());

        $js = $this->get('/sdk/v1/liteos.js')->assertOk()->getContent();
        $this->assertLessThan(strpos($js, '/* range.js */'), strpos($js, '/* guest-drive.js */'));
    }

    public function test_the_ui_stylesheet_inlines_the_os_look(): void
    {
        $this->actingAs(User::factory()->create());
        $res = $this->get('/sdk/v1/ui.css')->assertOk()->assertHeader('Content-Type', 'text/css; charset=utf-8');
        $css = $res->getContent();

        $this->assertStringNotContainsString('@import', $css);
        $this->assertLessThan(strpos($css, '/* app.css */'), strpos($css, '/* tokens.css */'));
        $this->get('/sdk/v1/ui.css', ['If-None-Match' => $res->headers->get('ETag')])->assertStatus(304);
    }

    public function test_signed_out_the_sdk_is_the_bridge(): void
    {
        $js = $this->get('/sdk/v1/liteos.js')->assertOk()->getContent();
        $this->assertStringContainsString('"bridge":true', $js);
        $this->assertStringContainsString('"csrf":""', $js);
    }

    public function test_a_package_is_served_from_its_folder_with_the_package_policy(): void
    {
        $this->actingAs(User::factory()->create());

        $page = $this->get('/apps/co.test.hello/index.html')->assertOk()->assertHeader('Content-Type', 'text/html; charset=utf-8');
        $policy = (string) $page->headers->get('Content-Security-Policy');
        $this->assertStringContainsString("script-src 'self'", $policy);
        $this->assertStringNotContainsString('unsafe-inline', $policy);
        $this->assertStringNotContainsString('nonce-', $policy);

        $this->get('/apps/co.test.hello/lib/app.js')->assertOk()->assertHeader('Content-Type', 'text/javascript; charset=utf-8');
        $this->get('/apps/co.test.hello?path=/a.txt&win=w2')->assertRedirect(url('apps/co.test.hello/index.html').'?path=%2Fa.txt&win=w2');
    }

    public function test_the_shell_opens_a_package_at_its_entry_and_knows_its_version(): void
    {
        $app = collect(app(AppRegistry::class)->forClient())->firstWhere('id', 'co.test.hello');

        $this->assertSame(url('apps/co.test.hello/index.html'), $app['entry']);
        $this->assertSame('1.2.0', $app['version']);
    }

    public function test_nothing_outside_the_package_is_served(): void
    {
        $this->actingAs(User::factory()->create());

        $this->get('/apps/co.test.hello/../secret.txt')->assertNotFound();
        $this->get('/apps/co.test.hello/%2e%2e/secret.txt')->assertNotFound();
        $this->get('/apps/co.test.hello/missing.js')->assertNotFound();
        $this->get('/apps/co.test.nope/index.html')->assertNotFound();
    }

    public function test_a_package_follows_the_app_gate(): void
    {
        $this->actingAs(User::factory()->local(['apps' => ['settings']])->create());
        $this->get('/apps/co.test.hello/index.html')->assertForbidden();
        $this->get('/apps/co.test.hello/lib/app.js')->assertForbidden();

        $this->actingAs(User::factory()->create());
        SystemSettings::save(['disabledApps' => ['co.test.hello']]);
        $this->get('/apps/co.test.hello/index.html')->assertForbidden();
    }
}
