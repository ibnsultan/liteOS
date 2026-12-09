<?php

namespace Tests\Feature;

use App\Models\User;
use App\Support\AppRegistry;
use App\Support\Capabilities;
use App\Support\Drive;
use App\Support\Guest;
use App\Support\SystemSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * DisabledAppsTest
 *
 * Built-in apps an administrator switched off for everyone (system setting disabledApps): gone from every account type's apps and refused at /apps/<id>, while system apps can't be switched off and
 * the Local and Guest choices are kept for when the app comes back.
 */
class DisabledAppsTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('drives');
        $this->admin = User::factory()->admin()->create(['username' => 'owner']);
    }

    /**
     * The app ids in the LOS_CONFIG printed into an app page.
     *
     * @return list<string>
     */
    private function clientApps(string $page): array
    {
        preg_match('/window\.LOS_CONFIG = (\{.*\});/', $page, $m);

        return array_column(json_decode($m[1], true)['apps'], 'id');
    }

    public function test_a_switched_off_app_is_gone_for_every_account_type(): void
    {
        SystemSettings::save(['disabledApps' => ['sheets', 'notes'], 'guestEnabled' => true, 'guestApps' => ['notes', 'notepad']]);
        $local = User::factory()->local(['apps' => ['sheets', 'notepad']])->create(['username' => 'lina']);
        Drive::ensureHome('lina');

        foreach ([$this->admin, User::factory()->create(), $local, Guest::account()] as $user) {
            $apps = Capabilities::for($user)['apps'];
            $this->assertNotContains('sheets', $apps, $user->role->value);
            $this->assertNotContains('notes', $apps, $user->role->value);
            $this->assertContains('settings', $apps, $user->role->value);
        }
        $this->assertSame(['notepad', 'store', 'settings'], Capabilities::for($local)['apps']);
        $this->assertSame(['notepad', 'store', 'settings'], Capabilities::for(Guest::account())['apps']);
    }

    public function test_the_page_is_refused_and_left_out_of_the_app_list(): void
    {
        SystemSettings::save(['disabledApps' => ['sheets']]);
        $this->actingAs($this->admin);

        $this->get('/apps/sheets')->assertForbidden();
        $this->assertNotContains('sheets', $this->clientApps($this->get('/apps/notes')->assertOk()->getContent()));
        $this->assertNotContains('sheets', $this->clientApps($this->get('/')->getContent()));
    }

    public function test_system_apps_and_unknown_ids_cant_be_switched_off(): void
    {
        $saved = SystemSettings::save(['disabledApps' => ['files', 'settings', 'nope', 'sheets', 'sheets', 7]]);

        $this->assertSame(['sheets'], $saved['disabledApps']);
        $this->assertSame(['files', 'settings'], array_values(array_intersect(['files', 'settings'], Capabilities::for($this->admin)['apps'])));
    }

    public function test_switching_back_on_restores_the_local_and_guest_choices(): void
    {
        $local = User::factory()->local(['apps' => ['sheets']])->create(['username' => 'lina']);
        SystemSettings::save(['disabledApps' => ['sheets']]);
        $this->assertNotContains('sheets', Capabilities::for($local->fresh())['apps']);

        SystemSettings::save(['disabledApps' => []]);
        $this->assertContains('sheets', Capabilities::for($local->fresh())['apps']);
    }

    public function test_administrators_save_it_from_settings_and_get_every_app_to_choose_from(): void
    {
        $this->actingAs($this->admin)
            ->postJson('/os/system/save', ['system' => ['disabledApps' => ['code']]])
            ->assertOk()->assertJsonPath('result.disabledApps', ['code']);

        $apps = $this->getJson('/os/system/get')->assertOk()->json('result.apps');
        $this->assertSame(app(AppRegistry::class)->ids(), array_column($apps, 'id'));
        $this->assertTrue(collect($apps)->firstWhere('id', 'files')['system']);
    }

    public function test_only_administrators_switch_apps_off(): void
    {
        $this->actingAs(User::factory()->create())
            ->postJson('/os/system/save', ['system' => ['disabledApps' => ['code']]])
            ->assertForbidden();

        $this->assertSame([], SystemSettings::get('disabledApps'));
    }
}
