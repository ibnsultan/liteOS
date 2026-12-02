<?php

namespace Tests\Feature;

use App\Models\User;
use App\Support\Drive;
use App\Support\Role;
use App\Support\SystemSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * OtherDrivesTest
 *
 * An administrator reading another account's drive (App\Support\OtherDrives): only administrators, only with the
 * system setting on, never the Guest account or their own name, read-only, each opening logged, and the owner told once.
 */
class OtherDrivesTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    private User $sam;

    private string $log;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('drives');
        $this->log = tempnam(sys_get_temp_dir(), 'lossec');
        config(['logging.channels.security' => ['driver' => 'single', 'path' => $this->log, 'level' => 'info', 'replace_placeholders' => false]]);
        Log::forgetChannel('security');
        $this->admin = User::factory()->admin()->create(['username' => 'ann', 'name' => 'Ann']);
        $this->sam = User::factory()->create(['username' => 'sam']);
        Drive::ensureHome('ann');
        Drive::ensureHome('sam');
        File::put(Drive::root('sam').'/Documents/report.txt', 'term 1');
    }

    protected function tearDown(): void
    {
        Log::forgetChannel('security');
        @unlink($this->log);
        parent::tearDown();
    }

    private function turnOn(): void
    {
        SystemSettings::save(['adminOtherDrives' => true]);
    }

    public function test_it_is_off_until_an_administrator_turns_it_on(): void
    {
        $this->actingAs($this->admin)->getJson('/os/fs/list?path=/Documents&owner=sam')->assertForbidden();
        $this->actingAs($this->admin)->getJson('/os/fs/owners')->assertForbidden();
        $this->assertFalse($this->admin->fresh()->toPublic()['can']['otherDrives'] ?? false);
    }

    public function test_an_administrator_reads_another_drive_once_it_is_on(): void
    {
        $this->turnOn();
        $this->actingAs($this->admin)->getJson('/os/fs/list?path=/Documents&owner=sam')
            ->assertOk()->assertJsonPath('result.0.name', 'report.txt');
        $this->actingAs($this->admin)->getJson('/os/fs/read?path=/Documents/report.txt&owner=sam')
            ->assertOk()->assertJsonPath('result.content', 'term 1');
        $this->actingAs($this->admin)->getJson('/os/fs/owners')
            ->assertOk()->assertJsonPath('result.0.username', 'sam')->assertJsonCount(1, 'result');
    }

    public function test_other_accounts_cannot_open_drives_even_when_it_is_on(): void
    {
        $this->turnOn();
        $local = User::factory()->local()->create(['username' => 'lee']);
        foreach ([$this->sam, $local] as $user) {
            $this->actingAs($user)->getJson('/os/fs/list?path=/&owner=ann')->assertForbidden();
            $this->actingAs($user)->getJson('/os/fs/owners')->assertForbidden();
        }
    }

    public function test_the_guest_account_and_your_own_name_are_not_opened(): void
    {
        $this->turnOn();
        User::factory()->create(['username' => 'guest', 'role' => Role::Guest]);
        $this->actingAs($this->admin)->getJson('/os/fs/list?path=/&owner=guest')->assertNotFound();
        $this->actingAs($this->admin)->getJson('/os/fs/list?path=/&owner=nobody')->assertNotFound();
        $this->actingAs($this->admin)->getJson('/os/fs/list?path=/&owner=ann')->assertStatus(400);
    }

    public function test_another_drive_is_read_only(): void
    {
        $this->turnOn();
        $this->actingAs($this->admin)->postJson('/os/fs/write', ['path' => '/Documents/x.txt', 'content' => 'x', 'owner' => 'sam'])->assertForbidden();
        $this->actingAs($this->admin)->postJson('/os/fs/mkdir', ['path' => '/New', 'owner' => 'sam'])->assertForbidden();
        $this->actingAs($this->admin)->postJson('/os/fs/delete', ['paths' => ['/Documents/report.txt'], 'owner' => 'sam'])->assertForbidden();
        $this->actingAs($this->admin)->postJson('/os/fs/rename', ['path' => '/Documents/report.txt', 'name' => 'y.txt', 'owner' => 'sam'])->assertForbidden();
        $this->assertFileExists(Drive::root('sam').'/Documents/report.txt');
        $this->assertFileDoesNotExist(Drive::root('sam').'/Documents/x.txt');
    }

    public function test_paths_cannot_leave_the_other_drive(): void
    {
        $this->turnOn();
        $this->actingAs($this->admin)->getJson('/os/fs/read?path=/../ann/Documents&owner=sam')->assertStatus(400);
    }

    public function test_an_administrator_copies_a_file_into_their_own_drive(): void
    {
        $this->turnOn();
        $this->actingAs($this->admin)->postJson('/os/fs/copy', ['paths' => ['/Documents/report.txt'], 'dest' => '/Documents', 'from' => 'sam'])
            ->assertOk()->assertJsonPath('result.0.path', '/Documents/report.txt');
        $this->assertSame('term 1', File::get(Drive::root('ann').'/Documents/report.txt'));
        $this->assertFileExists(Drive::root('sam').'/Documents/report.txt');
    }

    public function test_each_opening_is_logged_and_the_owner_is_told_once(): void
    {
        $this->turnOn();
        $this->actingAs($this->admin)->getJson('/os/fs/list?path=/Documents&owner=sam')->assertOk();
        $this->actingAs($this->admin)->getJson('/os/fs/read?path=/Documents/report.txt&owner=sam')->assertOk();

        $log = (string) file_get_contents($this->log);
        $this->assertStringContainsString('"actor":"ann"', $log);
        $this->assertStringContainsString('"owner":"sam","action":"list","path":"/Documents"', $log);
        $this->assertStringContainsString('"action":"read","path":"/Documents/report.txt"', $log);
        $this->assertSame(1, DB::table('drive_openings')->count());

        $this->actingAs($this->sam)->postJson('/os/account/notices')
            ->assertOk()->assertJsonPath('result.driveOpenings.0.admin', 'Ann');
        $this->actingAs($this->sam)->postJson('/os/account/notices')
            ->assertOk()->assertJsonCount(0, 'result.driveOpenings');
    }

    public function test_another_drive_never_goes_into_recent_files(): void
    {
        $this->turnOn();
        $this->actingAs($this->admin)->getJson('/os/fs/read?path=/Documents/report.txt&owner=sam')->assertOk();
        $this->assertSame(0, DB::table('recent_files')->count());
    }
}
