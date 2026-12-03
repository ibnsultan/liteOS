<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\MediaJobs;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

/**
 * MediaTest
 *
 * The server's media tools (/os/media/*): converting sound, keeping parts of it, fetching the result once and only
 * as the account that asked, and turning down what it can't do. The conversions run the real ffmpeg, so they are
 * skipped where it isn't installed.
 */
class MediaTest extends TestCase
{
    use RefreshDatabase;

    private User $amina;

    protected function setUp(): void
    {
        parent::setUp();
        $this->amina = User::factory()->create(['username' => 'amina']);
    }

    /**
     * A WAV file of a tone: 8 kHz, mono, 16 bits.
     */
    private function wav(float $seconds): UploadedFile
    {
        $rate = 8000;
        $n = (int) ($rate * $seconds);
        $data = '';
        for ($i = 0; $i < $n; $i++) {
            $data .= pack('v', (int) (sin($i / 5) * 8000) & 0xFFFF);
        }
        $head = 'RIFF'.pack('V', 36 + strlen($data)).'WAVEfmt '.pack('VvvVVvv', 16, 1, 1, $rate, $rate * 2, 2, 16).'data'.pack('V', strlen($data));

        return UploadedFile::fake()->createWithContent('tone.wav', $head.$data);
    }

    private function needsFfmpeg(): void
    {
        if (! app(MediaJobs::class)->available()) {
            $this->markTestSkipped('ffmpeg isn’t installed here.');
        }
    }

    public function test_status_says_whether_the_tools_are_there(): void
    {
        $this->actingAs($this->amina)->getJson('/os/media/status')
            ->assertOk()->assertJsonPath('success', true)->assertJsonStructure(['result' => ['available', 'formats', 'maxMb']]);
    }

    public function test_sound_is_converted_and_fetched_once(): void
    {
        $this->needsFfmpeg();
        $res = $this->actingAs($this->amina)->post('/os/media/audio', ['file' => $this->wav(2), 'to' => 'mp3', 'quality' => 'low'], ['Accept' => 'application/json'])
            ->assertOk()->assertJsonPath('result.ext', 'mp3')->assertJsonPath('result.mime', 'audio/mpeg');
        $this->assertEqualsWithDelta(2000, $res->json('result.ms'), 120);

        $id = $res->json('result.id');
        $this->actingAs($this->amina)->get('/os/media/result?id='.$id)->assertOk()->assertHeader('Content-Type', 'audio/mpeg');
        $this->actingAs($this->amina)->get('/os/media/result?id='.$id)->assertNotFound();
    }

    public function test_parts_are_kept_and_joined(): void
    {
        $this->needsFfmpeg();
        $res = $this->actingAs($this->amina)->post('/os/media/audio', [
            'file' => $this->wav(3), 'to' => 'wav', 'quality' => 'same', 'keep' => json_encode([[0, 500], [1500, 3000]]),
        ], ['Accept' => 'application/json'])->assertOk();
        $this->assertEqualsWithDelta(2000, $res->json('result.ms'), 60);
    }

    public function test_a_result_is_only_for_the_account_that_asked(): void
    {
        $this->needsFfmpeg();
        $id = $this->actingAs($this->amina)->post('/os/media/audio', ['file' => $this->wav(1), 'to' => 'wav'], ['Accept' => 'application/json'])->json('result.id');
        $other = User::factory()->create(['username' => 'baraka']);
        $this->actingAs($other)->get('/os/media/result?id='.$id)->assertNotFound();
    }

    public function test_unknown_formats_and_qualities_are_turned_down(): void
    {
        $this->actingAs($this->amina)->post('/os/media/audio', ['file' => $this->wav(1), 'to' => 'exe'], ['Accept' => 'application/json'])
            ->assertStatus(422)->assertJsonPath('success', false);
        $this->actingAs($this->amina)->post('/os/media/audio', ['file' => $this->wav(1), 'to' => 'mp3', 'quality' => '-filter'], ['Accept' => 'application/json'])
            ->assertStatus(400);
    }

    public function test_signed_out_is_refused(): void
    {
        $this->getJson('/os/media/status')->assertUnauthorized();
    }
}
