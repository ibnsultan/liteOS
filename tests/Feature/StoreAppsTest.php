<?php

namespace Tests\Feature;

use App\Models\AppInstall;
use App\Models\StoreApp;
use App\Models\User;
use App\Services\WebClient;
use App\Support\AppRegistry;
use App\Support\Capabilities;
use App\Support\Guest;
use App\Support\Packages;
use App\Support\PublicAddress;
use App\Support\SystemSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;
use ZipArchive;

/**
 * StoreAppsTest
 *
 * Apps from the store's catalog: an administrator approves one (downloaded, its
 * size, checksum, id, version, permissions and folders checked against the catalog), it is unpacked once, and each
 * standard account installs it for itself; Local accounts and the guest get it from their lists. Removing it takes it
 * from everyone.
 */
class StoreAppsTest extends TestCase
{
    use RefreshDatabase;

    private string $root;

    private User $admin;

    /** @var array<string, array{0: int, 1: array<string, string>, 2: string}> */
    private array $web = [];

    /** @var array<string, array<string, mixed>> */
    private array $catalog = [];

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('drives');
        Cache::flush();
        $this->root = sys_get_temp_dir().DIRECTORY_SEPARATOR.'los-store-'.bin2hex(random_bytes(4));
        config(['liteos.packages_path' => $this->root]);
        Packages::forget();
        $this->admin = User::factory()->admin()->create(['username' => 'owner']);
        PublicAddress::resolveUsing(fn () => ['10.0.0.5']);
        SystemSettings::save(['storeUrl' => 'http://store.test/catalog.json']);
    }

    protected function tearDown(): void
    {
        WebClient::stopFaking();
        PublicAddress::resolveUsing(null);
        File::deleteDirectory($this->root);
        Packages::forget();
        parent::tearDown();
    }

    /**
     * Puts an app in the fake store. $manifest changes the zip's manifest, $entry the catalog's latest version entry,
     * $files adds files to the zip.
     *
     * @param  array<string, mixed>  $manifest
     * @param  array<string, mixed>  $entry
     * @param  array<string, string>  $files
     */
    private function offer(string $id = 'co.test.notes', string $version = '1.0.0', array $manifest = [], array $entry = [], array $files = []): void
    {
        $m = array_merge(['id' => $id, 'name' => 'Notes', 'version' => $version, 'sdk' => '^1.0', 'entry' => 'index.html', 'icon' => 'icon.svg',
            'permissions' => ['files.folder'], 'folders' => ['/Notes'], 'summary' => 'Notes.'], $manifest);
        $path = tempnam(sys_get_temp_dir(), 'loszip');
        $zip = new ZipArchive;
        $zip->open($path, ZipArchive::OVERWRITE);
        $zip->addFromString('manifest.json', json_encode($m));
        foreach ($files + ['index.html' => '<!doctype html>', 'app.js' => '1;', 'icon.svg' => '<svg/>'] as $n => $c) {
            $zip->addFromString($n, $c);
        }
        $zip->close();
        $bytes = (string) file_get_contents($path);
        unlink($path);

        $url = 'dist/'.$id.'-'.$version.'.zip';
        $this->web['store.test/'.$url] = [200, ['Content-Type' => 'application/zip'], $bytes];
        $this->catalog[$id] = ['id' => $id, 'name' => 'Notes', 'summary' => 'Notes.', 'description' => 'Longer words.', 'latest' => $version,
            'versions' => [array_merge(['version' => $version, 'sdk' => '^1.0', 'permissions' => ['files.folder'], 'folders' => ['/Notes'],
                'url' => $url, 'size' => strlen($bytes), 'sha256' => hash('sha256', $bytes)], $entry)]];
        $this->web['store.test/catalog.json'] = [200, ['Content-Type' => 'application/json'], json_encode(['name' => 'Test', 'format' => 1, 'apps' => array_values($this->catalog)])];
        WebClient::fake($this->web);
        Cache::flush();
    }

    private function approve(string $id = 'co.test.notes')
    {
        $res = $this->actingAs($this->admin)->postJson('/os/store/approve', ['id' => $id]);
        Packages::forget();
        $this->app->forgetScopedInstances();

        return $res;
    }

    public function test_approving_unpacks_the_app_once_and_records_it(): void
    {
        $this->offer();
        $this->approve()->assertOk()->assertJsonPath('result.version', '1.0.0');

        $row = StoreApp::query()->find('co.test.notes');
        $this->assertSame('Notes', $row->name);
        $this->assertSame($this->admin->id, $row->approved_by);
        $this->assertSame('Longer words.', $row->manifest['description']);
        $this->assertFileExists(Packages::folder('co.test.notes', '1.0.0').'/index.html');
        $this->assertNull(Packages::progress('co.test.notes'));
        $this->approve()->assertStatus(409);
    }

    public function test_each_refusal_leaves_nothing_behind(): void
    {
        $cases = [
            'bad checksum' => [[], ['sha256' => str_repeat('0', 64)], [], 'checksum'],
            'wrong size' => [[], ['size' => 10], [], 'store said'],
            'id mismatch' => [['id' => 'co.test.other'], [], [], 'id or version'],
            'version mismatch' => [['version' => '9.9.9'], [], [], 'id or version'],
            'SDK too new in the catalog' => [[], ['sdk' => '^7.0'], [], 'newer LiteOS'],
            'SDK too new in the manifest' => [['sdk' => '^7.0'], [], [], 'newer LiteOS'],
            'unsafe zip' => [[], [], ['../escape.js' => 'x'], 'unsafe name'],
            'more permissions than the catalog' => [['permissions' => ['files.drive']], [], [], 'other permissions'],
            'other folders than the catalog' => [['folders' => ['/Documents']], [], [], 'other folders'],
            'a component' => [['kind' => 'component'], [], [], 'component'],
        ];
        foreach ($cases as $name => [$manifest, $entry, $files, $reason]) {
            $this->offer('co.test.notes', '1.0.0', $manifest, $entry, $files);
            $res = $this->approve();
            $this->assertContains($res->status(), [422, 502], $name);
            $this->assertStringContainsString($reason, (string) $res->json('message'), $name);
            $this->assertNull(StoreApp::query()->find('co.test.notes'), $name);
        }
        $this->approve('co.test.missing')->assertNotFound();
        $this->assertSame([], glob($this->root.'/co.test.notes/*') ?: []);
    }

    public function test_only_administrators_approve_and_remove(): void
    {
        $this->offer();
        $user = User::factory()->create();
        $this->actingAs($user)->postJson('/os/store/approve', ['id' => 'co.test.notes'])->assertForbidden();
        $this->actingAs($user)->getJson('/os/store/catalog')->assertForbidden();
        $this->approve()->assertOk();
        $this->actingAs($user)->postJson('/os/store/remove', ['id' => 'co.test.notes'])->assertForbidden();
    }

    public function test_the_admin_catalog_lists_the_stores_apps_with_what_is_approved(): void
    {
        $this->offer();
        $this->offer('co.test.board');
        $this->approve()->assertOk();
        $list = collect($this->actingAs($this->admin)->getJson('/os/store/catalog')->assertOk()->json('result.apps'))->keyBy('id');
        $this->assertSame('1.0.0', $list['co.test.notes']['approved']);
        $this->assertNull($list['co.test.board']['approved']);
        $this->assertSame(['files.folder'], $list['co.test.notes']['permissions']);
    }

    public function test_a_standard_account_installs_and_opens_it_and_uninstalls(): void
    {
        $this->offer();
        $this->approve()->assertOk();
        $user = User::factory()->create();

        /** on the server, but in nobody's launcher until they install it */
        $this->assertNotContains('co.test.notes', Capabilities::for($user)['apps']);
        $this->actingAs($user)->get('/apps/co.test.notes')->assertForbidden();
        $listed = $this->actingAs($user)->getJson('/os/store/apps')->assertOk();
        $this->assertTrue($listed->json('result.mayInstall'));
        $this->assertFalse($listed->json('result.apps.0.installed'));

        $this->actingAs($user)->postJson('/os/store/install', ['id' => 'co.test.notes'])->assertOk();
        $this->assertContains('co.test.notes', Capabilities::for($user)['apps']);
        $this->assertTrue($this->actingAs($user)->getJson('/os/store/apps')->json('result.apps.0.installed'));
        $this->assertNotNull(collect(app(AppRegistry::class)->forClient($user))->firstWhere('id', 'co.test.notes'));
        $this->actingAs($user)->get('/apps/co.test.notes')->assertRedirect();
        $launcher = $this->actingAs($user)->getJson('/os/store/launcher')->assertOk()->json('result');
        $this->assertTrue(collect($launcher)->firstWhere('id', 'co.test.notes')['sandbox']);

        /** Another account still hasn't. */
        $this->assertNotContains('co.test.notes', Capabilities::for(User::factory()->create())['apps']);

        $this->actingAs($user)->postJson('/os/store/uninstall', ['id' => 'co.test.notes'])->assertOk();
        $this->assertNotContains('co.test.notes', Capabilities::for($user)['apps']);
        $this->assertFileExists(Packages::folder('co.test.notes', '1.0.0').'/index.html');
    }

    public function test_local_and_guest_accounts_get_store_apps_from_their_lists_only(): void
    {
        $this->offer();
        $this->approve()->assertOk();
        $local = User::factory()->local(['apps' => ['notepad']])->create();
        $this->actingAs($local)->postJson('/os/store/install', ['id' => 'co.test.notes'])->assertForbidden();
        $this->assertFalse($this->actingAs($local)->getJson('/os/store/apps')->json('result.mayInstall'));
        $this->assertNotContains('co.test.notes', Capabilities::for($local)['apps']);

        $listed = User::factory()->local(['apps' => ['notepad', 'co.test.notes']])->create();
        $this->assertContains('co.test.notes', Capabilities::for($listed)['apps']);

        SystemSettings::save(['guestEnabled' => true, 'guestApps' => ['co.test.notes']]);
        $guest = Guest::account();
        $this->assertContains('co.test.notes', Capabilities::for($guest)['apps']);
        $this->assertFalse(Packages::mayInstall($guest));
    }

    public function test_an_app_switched_off_cant_be_installed_and_leaves_launchers(): void
    {
        $this->offer();
        $this->approve()->assertOk();
        $user = User::factory()->create();
        Packages::installFor($user, 'co.test.notes');
        SystemSettings::save(['disabledApps' => ['co.test.notes']]);
        $this->assertNotContains('co.test.notes', Capabilities::for($user)['apps']);
        $other = User::factory()->create();
        $this->actingAs($other)->postJson('/os/store/install', ['id' => 'co.test.notes'])->assertStatus(409);
    }

    public function test_removing_takes_it_from_everyone_and_keeps_their_data(): void
    {
        $this->offer();
        $this->approve()->assertOk();
        $user = User::factory()->create();
        Packages::installFor($user, 'co.test.notes');
        Storage::disk('drives')->put($user->username.'/.apps/co.test.notes/storage.json', '{"a":1}');

        $this->actingAs($this->admin)->postJson('/os/store/remove', ['id' => 'co.test.notes'])->assertOk();
        Packages::forget();
        $this->app->forgetScopedInstances();
        $this->assertSame(0, AppInstall::query()->count());
        $this->assertDirectoryDoesNotExist($this->root.'/co.test.notes');
        $this->assertNotContains('co.test.notes', Capabilities::for($user)['apps']);
        $this->assertTrue(Storage::disk('drives')->exists($user->username.'/.apps/co.test.notes/storage.json'));
        $this->actingAs($this->admin)->postJson('/os/store/remove', ['id' => 'co.test.notes'])->assertNotFound();
    }

    public function test_an_update_asking_for_more_needs_approving_again(): void
    {
        $this->offer();
        $this->approve()->assertOk();
        $this->offer('co.test.notes', '1.1.0', ['permissions' => ['files.folder', 'net.fetch'], 'folders' => ['/Notes', '/Shared']],
            ['permissions' => ['files.folder', 'net.fetch'], 'folders' => ['/Notes', '/Shared']]);

        $item = collect($this->actingAs($this->admin)->getJson('/os/store/catalog')->json('result.apps'))->firstWhere('id', 'co.test.notes');
        $this->assertSame(['permissions' => ['net.fetch'], 'folders' => ['/Shared']], $item['changes']);
        $this->assertTrue($item['sdkOk']);

        $this->approve()->assertStatus(409)->assertJsonPath('message', fn ($m) => str_contains($m, 'asks for more'));
        $this->assertSame('1.0.0', StoreApp::query()->find('co.test.notes')->version);

        $this->actingAs($this->admin)->postJson('/os/store/approve', ['id' => 'co.test.notes', 'accept' => true])->assertOk()->assertJsonPath('result.version', '1.1.0');
        $this->assertSame(['files.folder', 'net.fetch'], StoreApp::query()->find('co.test.notes')->manifest['permissions']);
    }

    public function test_an_update_asking_for_less_needs_no_second_approval(): void
    {
        $this->offer();
        $this->approve()->assertOk();
        $this->offer('co.test.notes', '1.1.0', ['permissions' => [], 'folders' => []], ['permissions' => [], 'folders' => []]);
        $this->approve()->assertOk()->assertJsonPath('result.version', '1.1.0');
    }

    public function test_rolling_back_returns_to_the_previous_version_and_forward_again(): void
    {
        $this->offer();
        $this->approve()->assertOk();
        $this->actingAs($this->admin)->postJson('/os/store/rollback', ['id' => 'co.test.notes'])->assertStatus(409);
        $this->offer('co.test.notes', '1.1.0', ['name' => 'Notes Two']);
        $this->approve()->assertOk();

        $this->actingAs($this->admin)->postJson('/os/store/rollback', ['id' => 'co.test.notes'])->assertOk()->assertJsonPath('result.version', '1.0.0');
        Packages::forget();
        $row = StoreApp::query()->find('co.test.notes');
        $this->assertSame(['1.0.0', '1.1.0', 'Notes'], [$row->version, $row->previous_version, $row->name]);
        $this->assertSame('Longer words.', $row->manifest['description']);
        $this->assertSame('1.0.0', Packages::find('co.test.notes')['version']);

        $this->actingAs($this->admin)->postJson('/os/store/rollback', ['id' => 'co.test.notes'])->assertOk()->assertJsonPath('result.version', '1.1.0');
        $this->actingAs(User::factory()->create())->postJson('/os/store/rollback', ['id' => 'co.test.notes'])->assertForbidden();
    }

    public function test_an_open_window_keeps_the_version_it_started_with(): void
    {
        $this->offer('co.test.notes', '1.0.0', [], [], ['app.js' => 'one;']);
        $this->approve()->assertOk();
        $user = User::factory()->create();
        Packages::installFor($user, 'co.test.notes');
        $old = Packages::token($user, 'co.test.notes');

        $this->offer('co.test.notes', '1.1.0', [], [], ['app.js' => 'two;']);
        $this->approve()->assertOk();
        $new = Packages::token($user, 'co.test.notes');

        $this->assertSame('one;', $this->get('/apps/co.test.notes/~'.$old.'/app.js')->assertOk()->streamedContent());
        $this->assertSame('two;', $this->get('/apps/co.test.notes/~'.$new.'/app.js')->assertOk()->streamedContent());

        /** once its version is gone from the server, an old window gets the version in use */
        $this->offer('co.test.notes', '1.2.0', [], [], ['app.js' => 'three;']);
        $this->approve()->assertOk();
        $this->assertSame('three;', $this->get('/apps/co.test.notes/~'.$old.'/app.js')->assertOk()->streamedContent());
    }

    public function test_a_new_version_keeps_the_previous_one_and_the_installs(): void
    {
        $this->offer();
        $this->approve()->assertOk();
        $user = User::factory()->create();
        Packages::installFor($user, 'co.test.notes');
        $this->offer('co.test.notes', '1.1.0');
        $this->approve()->assertOk()->assertJsonPath('result.version', '1.1.0');

        $row = StoreApp::query()->find('co.test.notes');
        $this->assertSame('1.0.0', $row->previous_version);
        $this->assertDirectoryExists(Packages::folder('co.test.notes', '1.0.0'));
        $this->assertContains('co.test.notes', Capabilities::for($user)['apps']);
    }
}
