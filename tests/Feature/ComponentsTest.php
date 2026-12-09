<?php

namespace Tests\Feature;

use App\Models\Component;
use App\Models\ComponentChoice;
use App\Models\User;
use App\Services\WebClient;
use App\Support\Components;
use App\Support\PublicAddress;
use App\Support\SystemSettings;
use Illuminate\Cache\Events\KeyWritten;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Tests\TestCase;
use ZipArchive;

/**
 * ComponentsTest
 *
 * Components from the store: the store's catalog read through the guarded client
 * (its own host may be on the local network), approving a component with its size, checksum and manifest checked and
 * its zip unpacked safely, one approved component per name, and its files served only to accounts whose apps use it.
 * Code lists "runtime.python" in "uses", so the tests use that name.
 */
class ComponentsTest extends TestCase
{
    use RefreshDatabase;

    private string $root;

    private User $admin;

    /** @var array<string, array{0: int, 1: array<string, string>, 2: string}> */
    private array $web = [];

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('drives');
        Cache::flush();
        $this->root = sys_get_temp_dir().DIRECTORY_SEPARATOR.'los-comp-'.bin2hex(random_bytes(4));
        config(['liteos.components_path' => $this->root]);
        $this->admin = User::factory()->admin()->create(['username' => 'owner']);
        PublicAddress::resolveUsing(fn () => ['10.0.0.5']);
        SystemSettings::save(['storeUrl' => 'http://store.test/catalog.json']);
    }

    protected function tearDown(): void
    {
        WebClient::stopFaking();
        PublicAddress::resolveUsing(null);
        File::deleteDirectory($this->root);
        parent::tearDown();
    }

    /**
     * A component zip with these files (name => content), its manifest first.
     *
     * @param  array<string, string>  $files
     * @param  array<string, mixed>  $manifest
     */
    private function zip(array $manifest, array $files): string
    {
        $path = tempnam(sys_get_temp_dir(), 'loszip');
        $zip = new ZipArchive;
        $zip->open($path, ZipArchive::OVERWRITE);
        $zip->addFromString('manifest.json', json_encode($manifest));
        foreach ($files as $name => $content) {
            $zip->addFromString($name, $content);
        }
        $zip->close();
        $bytes = (string) file_get_contents($path);
        unlink($path);

        return $bytes;
    }

    /**
     * Puts a component in the fake store: its catalog entry and its zip.
     *
     * @param  array<string, string>|null  $files
     * @param  array<string, mixed>  $over  changes to the catalog entry's latest version
     */
    private function offer(string $id, string $version = '1.0.0', ?array $files = null, array $over = [], string $provides = 'runtime.python'): void
    {
        $manifest = ['id' => $id, 'kind' => 'component', 'provides' => $provides, 'name' => 'Py '.$id, 'version' => $version, 'sdk' => '^1.0', 'icon' => 'icon.svg', 'memory' => 512, 'summary' => 'Python.'];
        $zip = $this->zip($manifest, $files ?? ['icon.svg' => '<svg/>', 'py.wasm' => str_repeat('w', 100), 'lib/std.zip' => 'std']);
        $url = 'dist/'.$id.'-'.$version.'.zip';
        $this->web['store.test/'.$url] = [200, ['Content-Type' => 'application/zip'], $zip];
        $this->catalog[$id] = ['id' => $id, 'kind' => 'component', 'provides' => $provides, 'name' => $manifest['name'], 'summary' => 'Python.', 'memory' => 512,
            'latest' => $version, 'versions' => [array_merge(['version' => $version, 'sdk' => '^1.0', 'url' => $url, 'size' => strlen($zip), 'sha256' => hash('sha256', $zip)], $over)]];
        $this->web['store.test/catalog.json'] = [200, ['Content-Type' => 'application/json'], json_encode(['name' => 'Test', 'format' => 1, 'apps' => array_values($this->catalog)])];
        WebClient::fake($this->web);
        Cache::flush();
    }

    /** @var array<string, array<string, mixed>> */
    private array $catalog = [];

    public function test_approving_unpacks_the_component_and_records_its_files(): void
    {
        $this->offer('co.test.python');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk()
            ->assertJsonPath('result.version', '1.0.0');

        $row = Component::query()->find('co.test.python');
        $this->assertSame('runtime.python', $row->provides);
        $this->assertSame(['lib/std.zip', 'py.wasm'], $row->manifest['files']);
        $this->assertSame(103, $row->manifest['size']);
        $this->assertFileExists(Components::folder('co.test.python', '1.0.0').'/py.wasm');
    }

    public function test_an_approval_reports_its_progress_and_clears_it_when_done(): void
    {
        $this->offer('co.test.python');
        $seen = [];
        Event::listen(KeyWritten::class, function ($e) use (&$seen) {
            if ($e->key === 'component.progress.co.test.python') {
                $seen[] = $e->value['stage'];
            }
        });
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();

        $this->assertSame(['download', 'download', 'check', 'unpack'], $seen);
        $this->getJson('/os/components/progress?id=co.test.python')->assertOk()->assertJsonPath('result', null);
    }

    public function test_a_wrong_checksum_or_size_changes_nothing(): void
    {
        $this->offer('co.test.python', over: ['sha256' => str_repeat('0', 64)]);
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertStatus(422);

        $this->offer('co.test.python', over: ['size' => 10]);
        $this->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertStatus(422);

        $this->assertSame(0, Component::query()->count());
        $this->assertDirectoryDoesNotExist(Components::folder('co.test.python', '1.0.0'));
    }

    public function test_a_zip_that_would_write_outside_its_folder_is_refused(): void
    {
        $this->offer('co.test.python', files: ['icon.svg' => '<svg/>', '../evil.js' => 'x']);
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertStatus(422);

        $this->assertSame(0, Component::query()->count());
        $this->assertFileDoesNotExist($this->root.'/co.test.python/evil.js');
    }

    public function test_a_manifest_that_disagrees_with_the_catalog_is_refused(): void
    {
        $this->offer('co.test.python');
        $this->catalog['co.test.python']['provides'] = 'runtime.php';
        $this->web['store.test/catalog.json'][2] = json_encode(['format' => 1, 'apps' => array_values($this->catalog)]);
        WebClient::fake($this->web);
        Cache::flush();

        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertStatus(422);
    }

    public function test_several_builds_of_a_name_stay_approved_and_the_first_is_the_default(): void
    {
        $this->offer('co.test.python-core');
        $this->offer('co.test.python-full');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python-core'])->assertOk();
        $this->postJson('/os/components/approve', ['id' => 'co.test.python-full'])->assertOk();

        $this->assertEqualsCanonicalizing(['co.test.python-core', 'co.test.python-full'], Component::query()->pluck('id')->all());
        $this->assertTrue(Component::query()->find('co.test.python-core')->is_default);
        $this->assertFalse(Component::query()->find('co.test.python-full')->is_default);
        $this->assertDirectoryExists($this->root.'/co.test.python-core');

        /** The SDK still gets one build per name. */
        $this->assertSame(['co.test.python-core'], collect($this->getJson('/os/components/mine')->json('result'))->pluck('id')->all());
    }

    public function test_each_account_uses_the_build_it_chose_and_the_rest_the_default(): void
    {
        $this->offer('co.test.python-core');
        $this->offer('co.test.python-full');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python-core'])->assertOk();
        $this->postJson('/os/components/approve', ['id' => 'co.test.python-full'])->assertOk();
        $x = User::factory()->create();
        $y = User::factory()->create();

        $this->actingAs($x)->postJson('/os/components/choose', ['id' => 'co.test.python-full'])->assertOk();
        $this->assertSame(['co.test.python-full'], collect($this->getJson('/os/components/mine')->json('result'))->pluck('id')->all());
        $builds = collect($this->getJson('/os/components/builds')->json('result'))->keyBy('id');
        $this->assertSame([false, true], [$builds['co.test.python-core']['inUse'], $builds['co.test.python-full']['inUse']]);
        $this->assertTrue($builds['co.test.python-core']['default']);
        $this->assertSame(['co.test.python-core'], collect($this->actingAs($y)->getJson('/os/components/mine')->json('result'))->pluck('id')->all());

        /** choosing the default again clears the choice, so the account follows the default from then on */
        $this->actingAs($x)->postJson('/os/components/choose', ['id' => 'co.test.python-core'])->assertOk();
        $this->assertSame(0, ComponentChoice::query()->count());

        /** an account whose apps don't use the name can't choose a build of it */
        $this->actingAs(User::factory()->local(['apps' => ['notepad']])->create())->postJson('/os/components/choose', ['id' => 'co.test.python-full'])->assertForbidden();
        $this->actingAs($x)->postJson('/os/components/choose', ['id' => 'co.test.nothing'])->assertNotFound();
    }

    public function test_only_administrators_change_the_default_and_removing_it_passes_it_on(): void
    {
        $this->offer('co.test.python-core');
        $this->offer('co.test.python-full');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python-core'])->assertOk();
        $this->postJson('/os/components/approve', ['id' => 'co.test.python-full'])->assertOk();
        $user = User::factory()->create();
        $this->actingAs($user)->postJson('/os/components/default', ['id' => 'co.test.python-full'])->assertForbidden();

        $this->actingAs($this->admin)->postJson('/os/components/default', ['id' => 'co.test.python-full'])->assertOk();
        $this->assertSame(['co.test.python-full'], Component::query()->where('is_default', true)->pluck('id')->all());
        $this->assertSame(['co.test.python-full'], collect($this->actingAs($user)->getJson('/os/components/mine')->json('result'))->pluck('id')->all());

        /** an account that chose the build being removed goes back to the default, which passes to the other build */
        $this->actingAs($user)->postJson('/os/components/choose', ['id' => 'co.test.python-core'])->assertOk();
        $this->actingAs($this->admin)->postJson('/os/components/remove', ['id' => 'co.test.python-full'])->assertOk();
        $this->assertTrue(Component::query()->find('co.test.python-core')->is_default);
        $this->actingAs($this->admin)->postJson('/os/components/remove', ['id' => 'co.test.python-core'])->assertOk();
        $this->assertSame(0, ComponentChoice::query()->count());
    }

    public function test_a_new_version_keeps_the_previous_one(): void
    {
        $this->offer('co.test.python', '1.0.0');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();
        $this->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertStatus(409);
        $this->offer('co.test.python', '1.1.0');
        $this->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();

        $row = Component::query()->find('co.test.python');
        $this->assertSame(['1.1.0', '1.0.0'], [$row->version, $row->previous_version]);
        $this->assertDirectoryExists(Components::folder('co.test.python', '1.0.0'));
        $this->get('/components/co.test.python/1.0.0/py.wasm')->assertOk();
    }

    public function test_rolling_back_returns_to_the_previous_version_and_forward_again(): void
    {
        $this->offer('co.test.python', '1.0.0', ['icon.svg' => '<svg/>', 'py.wasm' => 'old']);
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();
        $this->postJson('/os/components/rollback', ['id' => 'co.test.python'])->assertStatus(409);
        $this->offer('co.test.python', '1.1.0', ['icon.svg' => '<svg/>', 'py.wasm' => 'newer', 'extra.js' => '1;']);
        $this->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();

        $this->postJson('/os/components/rollback', ['id' => 'co.test.python'])->assertOk()->assertJsonPath('result.version', '1.0.0');
        $row = Component::query()->find('co.test.python');
        $this->assertSame(['1.0.0', '1.1.0'], [$row->version, $row->previous_version]);

        /** The record describes the version in use again: its files and download size. */
        $this->assertSame(['py.wasm'], $row->manifest['files']);
        $this->assertSame(3, $row->manifest['size']);

        $this->postJson('/os/components/rollback', ['id' => 'co.test.python'])->assertOk()->assertJsonPath('result.version', '1.1.0');
        $this->assertSame(['extra.js', 'py.wasm'], Component::query()->find('co.test.python')->manifest['files']);
        $this->actingAs(User::factory()->create())->postJson('/os/components/rollback', ['id' => 'co.test.python'])->assertForbidden();
    }

    public function test_the_catalog_says_when_a_newer_version_needs_a_newer_liteos(): void
    {
        $this->offer('co.test.python', '1.0.0');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();
        $this->offer('co.test.python', '2.0.0', over: ['sdk' => '^7.0']);
        $item = collect($this->getJson('/os/components/catalog')->assertOk()->json('result.components'))->firstWhere('id', 'co.test.python');
        $this->assertSame(['1.0.0', '2.0.0', false], [$item['approved'], $item['latest'], $item['sdkOk']]);
        $this->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertStatus(422);
        $this->assertSame('1.0.0', Component::query()->find('co.test.python')->version);
    }

    public function test_files_go_only_to_accounts_whose_apps_use_the_component(): void
    {
        $this->offer('co.test.python');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();

        $res = $this->get('/components/co.test.python/1.0.0/lib/std.zip')->assertOk();
        $this->assertStringContainsString('immutable', (string) $res->headers->get('Cache-Control'));
        $this->get('/components/co.test.python/9.9.9/py.wasm')->assertNotFound();
        $this->get('/components/co.test.python/1.0.0/../../secret')->assertNotFound();

        $this->actingAs(User::factory()->local(['apps' => ['notepad']])->create(['username' => 'lina']));
        $this->get('/components/co.test.python/1.0.0/py.wasm')->assertForbidden();
    }

    public function test_the_page_lists_the_components_an_account_may_use(): void
    {
        $this->offer('co.test.python');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();

        $page = $this->get('/apps/code')->assertOk()->getContent();
        preg_match('/window\.LOS_CONFIG = (\{.*\});/', $page, $m);
        $list = json_decode($m[1], true)['components'];
        $this->assertSame('runtime.python', $list[0]['provides']);
        $this->assertContains('code', $list[0]['apps']);
        $this->assertSame(url('components/co.test.python/1.0.0').'/', $list[0]['base']);

        $local = User::factory()->local(['apps' => ['notepad']])->create(['username' => 'lina']);
        $this->assertSame([], Components::forClient($local));
    }

    public function test_any_account_asks_which_components_its_apps_may_use_now(): void
    {
        $this->offer('co.test.python');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();

        $this->actingAs(User::factory()->create())->getJson('/os/components/mine')->assertOk()
            ->assertJsonPath('result.0.id', 'co.test.python');
        $this->actingAs(User::factory()->local(['apps' => ['notepad']])->create(['username' => 'lina']))->getJson('/os/components/mine')->assertOk()
            ->assertJsonPath('result', []);
    }

    public function test_the_catalog_lists_components_and_what_is_approved(): void
    {
        $this->offer('co.test.python');
        $this->actingAs($this->admin)->getJson('/os/components/catalog')->assertOk()
            ->assertJsonPath('result.store', 'http://store.test/catalog.json')
            ->assertJsonPath('result.components.0.id', 'co.test.python')
            ->assertJsonPath('result.components.0.approved', null);
    }

    public function test_removing_takes_the_component_off_the_server(): void
    {
        $this->offer('co.test.python');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();
        $this->postJson('/os/components/remove', ['id' => 'co.test.python'])->assertOk();

        $this->assertSame(0, Component::query()->count());
        $this->assertDirectoryDoesNotExist($this->root.'/co.test.python');
    }

    public function test_only_administrators_approve_and_the_store_address_is_checked(): void
    {
        $this->offer('co.test.python');
        $this->actingAs(User::factory()->create())->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertForbidden();

        $this->actingAs($this->admin)->postJson('/os/system/save', ['system' => ['storeUrl' => 'ftp://store.test/catalog.json']])->assertStatus(422);
        $this->postJson('/os/system/save', ['system' => ['storeUrl' => '']])->assertOk()->assertJsonPath('result.storeUrl', null);
    }

    public function test_devices_get_each_files_hash_to_check_their_cached_copy(): void
    {
        $this->offer('co.test.python');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();

        /** a standard account may use it (Code lists runtime.python): every downloaded file, not the manifest or the icon */
        $this->actingAs(User::factory()->create())->getJson('/os/components/hashes?id=co.test.python&version=1.0.0')->assertOk()
            ->assertExactJson(['success' => true, 'message' => '', 'result' => ['lib/std.zip' => hash('sha256', 'std'), 'py.wasm' => hash('sha256', str_repeat('w', 100))]]);

        /** after a new version, the one before it is still answered (devices may have it); any other isn't */
        $this->offer('co.test.python', '1.1.0');
        $this->actingAs($this->admin)->postJson('/os/components/approve', ['id' => 'co.test.python'])->assertOk();
        $this->getJson('/os/components/hashes?id=co.test.python&version=1.0.0')->assertOk();
        $this->getJson('/os/components/hashes?id=co.test.python&version=0.9.0')->assertNotFound();
        $this->getJson('/os/components/hashes?id=co.test.nothing&version=1.0.0')->assertNotFound();

        /** an account none of whose apps use it gets nothing */
        $this->actingAs(User::factory()->local(['apps' => ['notepad']])->create())
            ->getJson('/os/components/hashes?id=co.test.python&version=1.1.0')->assertForbidden();
    }

    public function test_only_the_store_host_may_be_on_the_local_network(): void
    {
        $this->assertSame('10.0.0.5', PublicAddress::check('http://store.test/catalog.json', 'store.test')->ip);

        $this->expectException(HttpException::class);
        PublicAddress::check('http://other.test/x', 'store.test');
    }
}
