<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

/**
 * PictureJobsTest
 *
 * Photos' very large pictures on the server (/os/media/picture, region, band, join, close): a picture opened and read
 * a part at a time, turned as its EXIF orientation says, saved from the bands the browser sends, and only for the
 * account that opened it. Small pictures stand in for large ones; the size the server takes is in the config.
 */
class PictureJobsTest extends TestCase
{
    use RefreshDatabase;

    private User $amina;

    /** @var list<string> */
    private array $opened = [];

    protected function setUp(): void
    {
        parent::setUp();
        $this->amina = User::factory()->create(['username' => 'amina']);
    }

    /**
     * What the tests opened is cleared from the server's folder.
     */
    protected function tearDown(): void
    {
        foreach ($this->opened as $id) {
            foreach (glob(storage_path('app/picture-jobs/'.$id.'.*')) ?: [] as $f) {
                @unlink($f);
            }
        }
        parent::tearDown();
    }

    /**
     * A w × h PNG, red on the left half and blue on the right.
     */
    private function png(int $w, int $h, string $name = 'picture.png'): UploadedFile
    {
        $im = imagecreatetruecolor($w, $h);
        imagefilledrectangle($im, 0, 0, intdiv($w, 2) - 1, $h - 1, imagecolorallocate($im, 255, 0, 0));
        imagefilledrectangle($im, intdiv($w, 2), 0, $w - 1, $h - 1, imagecolorallocate($im, 0, 0, 255));
        ob_start();
        imagepng($im);
        imagedestroy($im);

        return UploadedFile::fake()->createWithContent($name, (string) ob_get_clean());
    }

    private function open(UploadedFile $file): string
    {
        return $this->opened[] = $this->actingAs($this->amina)->post('/os/media/picture', ['file' => $file], ['Accept' => 'application/json'])
            ->assertOk()->json('result.id');
    }

    public function test_a_picture_is_opened_and_read_a_part_at_a_time(): void
    {
        $res = $this->actingAs($this->amina)->post('/os/media/picture', ['file' => $this->png(200, 100)], ['Accept' => 'application/json'])
            ->assertOk()->assertJsonPath('result.w', 200)->assertJsonPath('result.h', 100);
        $id = $this->opened[] = $res->json('result.id');

        $part = $this->actingAs($this->amina)->get("/os/media/region?id=$id&x=150&y=0&w=50&h=100&s=0.5")
            ->assertOk()->assertHeader('Content-Type', 'image/png');
        $im = imagecreatefromstring($part->getContent());
        $this->assertSame([25, 50], [imagesx($im), imagesy($im)]);
        $this->assertSame(255, imagecolorat($im, 10, 10) & 0xFF, 'the right half is blue');
    }

    public function test_bands_are_joined_into_the_saved_picture(): void
    {
        $id = $this->open($this->png(40, 30));
        foreach ([[40, 20], [40, 10]] as $i => [$w, $h]) {
            $this->actingAs($this->amina)->post('/os/media/band', ['id' => $id, 'index' => $i, 'file' => $this->png($w, $h, "band$i.png")], ['Accept' => 'application/json'])
                ->assertOk();
        }
        $res = $this->actingAs($this->amina)->postJson('/os/media/join', ['id' => $id, 'w' => 40, 'h' => 30, 'count' => 2, 'format' => 'jpeg', 'quality' => 80])
            ->assertOk()->assertJsonPath('result.mime', 'image/jpeg');

        $out = $this->actingAs($this->amina)->get('/os/media/result?id='.$res->json('result.id'))->assertOk();
        $file = $out->baseResponse->getFile()->getPathname();
        $this->assertSame([40, 30], array_slice(getimagesize($file), 0, 2));

        $this->actingAs($this->amina)->postJson('/os/media/close', ['id' => $id])->assertOk();
        $this->actingAs($this->amina)->get("/os/media/region?id=$id&x=0&y=0&w=10&h=10")->assertStatus(422);
    }

    public function test_a_missing_band_is_said(): void
    {
        $id = $this->open($this->png(40, 30));
        $this->actingAs($this->amina)->postJson('/os/media/join', ['id' => $id, 'w' => 40, 'h' => 30, 'count' => 2, 'format' => 'png', 'quality' => 90])
            ->assertStatus(422)->assertJsonPath('success', false);
    }

    public function test_a_picture_is_only_for_the_account_that_opened_it(): void
    {
        $id = $this->open($this->png(40, 30));
        $bilal = User::factory()->create(['username' => 'bilal']);
        $this->actingAs($bilal)->get("/os/media/region?id=$id&x=0&y=0&w=10&h=10")->assertStatus(422);
        $this->actingAs($bilal)->postJson('/os/media/close', ['id' => $id])->assertStatus(422);
    }

    public function test_pictures_over_the_limit_and_other_files_are_turned_down(): void
    {
        config(['liteos.media.picture_max_mp' => 1]);
        $this->actingAs($this->amina)->post('/os/media/picture', ['file' => $this->png(1200, 1000)], ['Accept' => 'application/json'])
            ->assertStatus(422)->assertJsonPath('success', false);
        $this->actingAs($this->amina)->post('/os/media/picture', ['file' => UploadedFile::fake()->createWithContent('notes.txt', 'not a picture')], ['Accept' => 'application/json'])
            ->assertStatus(422);
    }

    public function test_signed_out_is_refused(): void
    {
        $this->post('/os/media/picture', ['file' => $this->png(10, 10)], ['Accept' => 'application/json'])->assertUnauthorized();
    }
}
