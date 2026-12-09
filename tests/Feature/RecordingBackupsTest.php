<?php

namespace Tests\Feature;

use App\Models\User;
use App\Support\Role;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

/**
 * RecordingBackupsTest
 *
 * Sound Recorder's copy of a recording in progress on the server (/os/media/backup, backups, backup-file,
 * backup-drop): parts kept in order and joined, the recording's details cleaned, each account seeing only its own,
 * and a guest (whose copy stays in the browser) turned away.
 */
class RecordingBackupsTest extends TestCase
{
    use RefreshDatabase;

    private User $amina;

    protected function setUp(): void
    {
        parent::setUp();
        $this->amina = User::factory()->create(['username' => 'amina']);
    }

    protected function tearDown(): void
    {
        foreach (glob(storage_path('app/recording-backups/'.$this->amina->getAuthIdentifier().'/*'), GLOB_ONLYDIR) ?: [] as $dir) {
            array_map('unlink', glob($dir.'/*') ?: []);
            @rmdir($dir);
        }
        parent::tearDown();
    }

    private function part(string $id, int $n, string $bytes, ?array $meta = null)
    {
        $data = ['id' => $id, 'part' => $n, 'file' => UploadedFile::fake()->createWithContent('part', $bytes)];
        if ($meta) {
            $data['meta'] = json_encode($meta);
        }

        return $this->actingAs($this->amina)->post('/os/media/backup', $data, ['Accept' => 'application/json']);
    }

    public function test_parts_are_kept_listed_joined_and_dropped(): void
    {
        $this->part('rec1', 1, 'BB')->assertOk();
        $this->part('rec1', 0, 'AA', ['name' => 'Recording 3', 'type' => 'audio/webm;codecs=opus', 'ms' => 2000, 'markers' => [['t' => 1.5, 'name' => 'Here']]])->assertOk();

        $this->actingAs($this->amina)->getJson('/os/media/backups')->assertOk()
            ->assertJsonPath('result.0.id', 'rec1')->assertJsonPath('result.0.parts', 2)
            ->assertJsonPath('result.0.meta.name', 'Recording 3')->assertJsonPath('result.0.meta.markers.0.name', 'Here');

        $file = $this->actingAs($this->amina)->get('/os/media/backup-file?id=rec1')->assertOk()->assertHeader('Content-Type', 'audio/webm;codecs=opus');
        $this->assertSame('AABB', $file->streamedContent());

        $this->actingAs($this->amina)->postJson('/os/media/backup-drop', ['id' => 'rec1'])->assertOk();
        $this->actingAs($this->amina)->getJson('/os/media/backups')->assertOk()->assertJsonCount(0, 'result');
    }

    public function test_an_account_sees_only_its_own(): void
    {
        $this->part('rec2', 0, 'AA')->assertOk();
        $bilal = User::factory()->create(['username' => 'bilal']);
        $this->actingAs($bilal)->getJson('/os/media/backups')->assertOk()->assertJsonCount(0, 'result');
        $this->actingAs($bilal)->get('/os/media/backup-file?id=rec2')->assertNotFound();
    }

    public function test_bad_names_and_parts_are_turned_down(): void
    {
        $this->part('../x', 0, 'AA')->assertStatus(422);
        $this->part('rec3', -1, 'AA')->assertStatus(422);
    }

    public function test_a_guest_is_turned_away(): void
    {
        $guest = User::factory()->create(['username' => 'guest', 'role' => Role::Guest]);
        $this->actingAs($guest)->getJson('/os/media/backups')->assertForbidden();
    }
}
