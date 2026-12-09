<?php

namespace Tests\Feature;

use App\Models\User;
use App\Support\Drive;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * DriveTest
 *
 * The drive (/os/fs/*): its arguments, replies and messages, and the rules that keep each user inside their own drive
 * and quota.
 */
class DriveTest extends TestCase
{
    use RefreshDatabase;

    private User $amina;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('drives');
        $this->amina = User::factory()->create(['username' => 'amina']);
        Drive::ensureHome('amina');
        $this->actingAs($this->amina);
    }

    private function makeFile(string $path, string $content): void
    {
        File::put(Drive::root('amina').$path, $content);
    }

    public function test_a_folder_lists_folders_first_then_files_by_name_without_hidden_items(): void
    {
        $this->makeFile('/Documents/b10.txt', 'b');
        $this->makeFile('/Documents/b9.txt', 'a');
        File::makeDirectory(Drive::root('amina').'/Documents/Zeta');
        File::makeDirectory(Drive::root('amina').'/Documents/.app-data');

        $this->getJson('/os/fs/list?path=/Documents')
            ->assertOk()
            ->assertJsonPath('result.*.name', ['Zeta', 'b9.txt', 'b10.txt'])
            ->assertJsonPath('result.1.path', '/Documents/b9.txt')
            ->assertJsonPath('result.1.type', 'file')
            ->assertJsonPath('result.1.ext', 'txt')
            ->assertJsonPath('result.1.size', 1);
    }

    public function test_a_folders_tree_comes_in_one_reply_without_hidden_or_skipped_folders(): void
    {
        $root = Drive::root('amina').'/Documents/site';
        File::makeDirectory($root.'/src/lib', 0755, true);
        File::makeDirectory($root.'/node_modules/pkg', 0755, true);
        File::makeDirectory($root.'/.git');
        File::put($root.'/index.php', '<?php');
        File::put($root.'/src/lib/a.php', 'abc');
        File::put($root.'/node_modules/pkg/x.js', 'x');
        File::put($root.'/.env', 'SECRET=1');
        File::put($root.'/.git/HEAD', 'ref');

        $reply = $this->getJson('/os/fs/tree?path=/Documents/site&skip=node_modules')->assertOk()->json('result');

        $paths = collect($reply['items'])->pluck('path')->sort()->values()->all();
        $this->assertSame(['index.php', 'src', 'src/lib', 'src/lib/a.php'], $paths);
        $this->assertSame(3, collect($reply['items'])->firstWhere('path', 'src/lib/a.php')['size']);
        $this->assertFalse($reply['more']);
        $this->assertIsInt($reply['now']);

        $this->getJson('/os/fs/tree?path=/Documents/site&limit=2')->assertOk()->assertJsonPath('result.more', true)->assertJsonCount(2, 'result.items');
        $this->getJson('/os/fs/tree?path=/Documents/missing')->assertNotFound();
        $this->getJson('/os/fs/tree?path=/../../')->assertStatus(400);
    }

    public function test_many_files_are_read_in_one_reply_without_hidden_or_outside_files(): void
    {
        $root = Drive::root('amina').'/Documents/site';
        File::makeDirectory($root.'/src', 0755, true);
        File::put($root.'/index.php', '<?php echo 1;');
        File::put($root.'/src/logo.bin', "\x00\x01\x02");
        File::put($root.'/.env', 'SECRET=1');

        $response = $this->postJson('/os/fs/bundle', ['path' => '/Documents/site', 'files' => ['index.php', 'src/logo.bin', '.env', 'missing.txt', '../../other.txt']]);
        $response->assertOk();
        $bytes = $response->streamedContent();

        $length = unpack('N', substr($bytes, 0, 4))[1];
        $this->assertSame(['index.php', 'src/logo.bin'], json_decode(substr($bytes, 4, $length), true));
        $offset = 4 + $length;
        $files = [];
        foreach (['index.php', 'src/logo.bin'] as $name) {
            $size = unpack('N', substr($bytes, $offset, 4))[1];
            $files[$name] = substr($bytes, $offset + 4, $size);
            $offset += 4 + $size;
        }
        $this->assertSame('<?php echo 1;', $files['index.php']);
        $this->assertSame("\x00\x01\x02", $files['src/logo.bin']);
        $this->assertSame(strlen($bytes), $offset);
    }

    public function test_many_files_are_saved_at_once_with_their_folders(): void
    {
        File::makeDirectory(Drive::root('amina').'/Documents/site');
        File::put(Drive::root('amina').'/Documents/site/composer.lock', 'old');

        $files = [
            'vendor/autoload.php' => '<?php // autoload',
            'vendor/a/b/src/X.php' => "\x00binary",
            'composer.lock' => 'new',
            '.env' => 'SECRET=1',
            '../../escape.txt' => 'out',
        ];

        /** More files than PHP takes as uploads in one form (max_file_uploads, 20 by default); the body has no limit. */
        for ($i = 0; $i < 30; $i++) {
            $files['vendor/many/f'.$i.'.php'] = '<?php // '.$i;
        }
        $index = json_encode(array_map(fn ($path, $content) => [$path, strlen($content)], array_keys($files), $files));
        $body = pack('N', strlen($index)).$index.implode('', $files);

        $this->call('POST', '/os/fs/writemany?path=/Documents/site', [], [], [], ['CONTENT_TYPE' => 'application/octet-stream', 'HTTP_ACCEPT' => 'application/json'], $body)
            ->assertOk()->assertJsonPath('result.saved', 33);

        $root = Drive::root('amina').'/Documents/site';
        $this->assertSame('<?php // autoload', File::get($root.'/vendor/autoload.php'));
        $this->assertSame("\x00binary", File::get($root.'/vendor/a/b/src/X.php'));
        $this->assertSame('new', File::get($root.'/composer.lock'));
        $this->assertFileDoesNotExist($root.'/.env');
        $this->assertFileDoesNotExist(Drive::root('amina').'/escape.txt');
        $this->getJson('/os/fs/recent')->assertOk()->assertJsonMissing(['path' => '/Documents/site/vendor/autoload.php']);
    }

    public function test_writing_reading_and_stat(): void
    {
        $this->postJson('/os/fs/write', ['path' => '/Documents/note.md', 'content' => '# Hello'])
            ->assertOk()
            ->assertJsonPath('result.path', '/Documents/note.md');

        $this->getJson('/os/fs/read?path=/Documents/note.md')->assertOk()->assertJsonPath('result.content', '# Hello');
        $this->getJson('/os/fs/stat?path=/Documents/note.md')->assertOk()->assertJsonPath('result.size', 7);
        $this->postJson('/os/fs/write', ['path' => '/Documents/note.md', 'content' => 'again', 'overwrite' => false])
            ->assertStatus(409)
            ->assertJsonPath('message', 'A file with that name already exists.');
    }

    public function test_a_new_empty_file_can_be_created(): void
    {
        $this->postJson('/os/fs/write', ['path' => '/Documents/Untitled.ldoc', 'content' => '', 'overwrite' => false])
            ->assertOk()
            ->assertJsonPath('result.size', 0);
    }

    public function test_a_drive_wiped_while_signed_in_starts_again_with_the_standard_folders(): void
    {
        File::deleteDirectory(Drive::root('amina'));

        $this->getJson('/os/fs/list?path=/Documents')->assertOk()->assertJsonPath('result', []);
        foreach (Drive::HOME_FOLDERS as $folder) {
            $this->assertDirectoryExists(Drive::root('amina').'/'.$folder);
        }
    }

    public function test_a_standard_folder_the_user_deleted_is_not_brought_back(): void
    {
        File::deleteDirectory(Drive::root('amina').'/Music');

        $this->getJson('/os/fs/list?path=/')->assertOk();
        $this->assertDirectoryDoesNotExist(Drive::root('amina').'/Music');
    }

    public function test_pictures_are_written_from_base64(): void
    {
        $png = base64_encode("\x89PNG\r\n\x1a\nfake");
        $this->postJson('/os/fs/write', ['path' => '/Pictures/frame.png', 'content' => $png, 'encoding' => 'base64'])->assertOk();

        $this->assertSame("\x89PNG\r\n\x1a\nfake", File::get(Drive::root('amina').'/Pictures/frame.png'));
    }

    public function test_paths_cannot_leave_the_drive(): void
    {
        File::put(Storage::disk('drives')->path('secret.txt'), 'not yours');

        foreach (['/../secret.txt', '/Documents/../../secret.txt', '..\\secret.txt'] as $path) {
            $this->getJson('/os/fs/read?path='.urlencode($path))
                ->assertStatus(400)
                ->assertJsonPath('message', 'Invalid path.');
        }
        $this->postJson('/os/fs/write', ['path' => '/../amina-escape.txt', 'content' => 'x'])->assertStatus(400);
        $this->postJson('/os/fs/move', ['paths' => ['/Documents'], 'dest' => '/..'])->assertStatus(400);
        $this->assertFileDoesNotExist(Storage::disk('drives')->path('amina-escape.txt'));
    }

    public function test_one_user_never_sees_another_users_files(): void
    {
        User::factory()->create(['username' => 'baraka']);
        Drive::ensureHome('baraka');
        File::put(Drive::root('baraka').'/Documents/private.txt', 'baraka only');

        $this->getJson('/os/fs/read?path=/Documents/private.txt')->assertNotFound()->assertJsonPath('message', 'File not found.');
        $this->getJson('/os/fs/search?q=private')->assertOk()->assertJsonCount(0, 'result');
    }

    public function test_names_with_forbidden_characters_are_refused(): void
    {
        $this->postJson('/os/fs/mkdir', ['path' => '/Documents/a:b'])
            ->assertStatus(400)
            ->assertJsonPath('message', 'File names can’t contain < > : " | ? * characters.');
    }

    public function test_folders_are_made_renamed_and_kept_unique(): void
    {
        $this->postJson('/os/fs/mkdir', ['path' => '/Documents/Plans'])->assertOk();
        $this->postJson('/os/fs/mkdir', ['path' => '/Documents/Plans'])->assertStatus(409)->assertJsonPath('message', 'Something with that name already exists.');

        $this->postJson('/os/fs/rename', ['path' => '/Documents/Plans', 'name' => '2027'])
            ->assertOk()
            ->assertJsonPath('result.path', '/Documents/2027');
        $this->postJson('/os/fs/rename', ['path' => '/', 'name' => 'x'])->assertStatus(400)->assertJsonPath('message', 'You can’t rename your drive.');
    }

    public function test_copying_into_a_folder_with_the_same_name_adds_a_number(): void
    {
        $this->makeFile('/Documents/report.txt', 'r');
        $this->makeFile('/Desktop/report.txt', 'other');

        $this->postJson('/os/fs/copy', ['paths' => ['/Documents/report.txt'], 'dest' => '/Desktop'])
            ->assertOk()
            ->assertJsonPath('result.0.path', '/Desktop/report (2).txt');
        $this->postJson('/os/fs/move', ['paths' => ['/Documents/report.txt'], 'dest' => '/Pictures'])
            ->assertOk()
            ->assertJsonPath('result.0.path', '/Pictures/report.txt');
        $this->assertFileDoesNotExist(Drive::root('amina').'/Documents/report.txt');
    }

    public function test_a_folder_cannot_be_moved_into_itself(): void
    {
        File::makeDirectory(Drive::root('amina').'/Documents/Inner');

        $this->postJson('/os/fs/move', ['paths' => ['/Documents'], 'dest' => '/Documents/Inner'])
            ->assertStatus(400)
            ->assertJsonPath('message', 'You can’t move a folder into itself.');
    }

    public function test_the_quota_stops_writes_copies_and_uploads(): void
    {
        $this->amina->update(['quota_mb' => 10]);
        $this->makeFile('/Documents/big.bin', str_repeat('x', 9 * 1024 * 1024));

        $this->postJson('/os/fs/write', ['path' => '/Documents/more.txt', 'content' => str_repeat('y', 2 * 1024 * 1024)])
            ->assertStatus(507)
            ->assertJsonPath('message', 'Not enough storage space. Empty the Trash or ask an administrator for more space.');
        $this->postJson('/os/fs/copy', ['paths' => ['/Documents/big.bin'], 'dest' => '/Desktop'])->assertStatus(507);
        $this->post('/os/fs/upload', ['path' => '/Documents', 'files' => [UploadedFile::fake()->create('clip.mp4', 3 * 1024)]], ['Accept' => 'application/json'])
            ->assertStatus(507);

        $this->getJson('/os/fs/usage')->assertJsonPath('result.quota', 10 * 1024 * 1024);
    }

    public function test_uploads_are_saved_with_unique_names(): void
    {
        $this->makeFile('/Pictures/photo.jpg', 'old');

        $this->post('/os/fs/upload', ['path' => '/Pictures', 'files' => [UploadedFile::fake()->image('photo.jpg'), UploadedFile::fake()->image('second.png')]], ['Accept' => 'application/json'])
            ->assertOk()
            ->assertJsonPath('result.0.path', '/Pictures/photo (2).jpg')
            ->assertJsonPath('result.1.path', '/Pictures/second.png');
    }

    public function test_an_upload_with_no_files_explains_the_size_limit(): void
    {
        $this->post('/os/fs/upload', ['path' => '/Pictures'], ['Accept' => 'application/json'])
            ->assertStatus(413)
            ->assertJsonPath('success', false);
    }

    public function test_search_finds_names_and_kinds_but_never_hidden_app_data(): void
    {
        $this->makeFile('/Music/Morning Song.mp3', 'a');
        $this->makeFile('/Documents/song lyrics.txt', 'b');
        File::makeDirectory(Drive::root('amina').'/.player');
        $this->makeFile('/.player/song-cache.mp3', 'c');

        $this->getJson('/os/fs/search?q=SONG')->assertJsonCount(2, 'result');
        $this->getJson('/os/fs/search?q=&kind=audio')->assertJsonCount(1, 'result')->assertJsonPath('result.0.name', 'Morning Song.mp3');
    }

    public function test_files_opened_or_saved_show_in_recent_but_app_data_does_not(): void
    {
        $this->postJson('/os/fs/write', ['path' => '/Documents/a.txt', 'content' => 'a']);
        $this->postJson('/os/fs/write', ['path' => '/Documents/b.txt', 'content' => 'b']);
        File::makeDirectory(Drive::root('amina').'/.browser');
        $this->postJson('/os/fs/write', ['path' => '/.browser/data.json', 'content' => '{}']);
        $this->getJson('/os/fs/read?path=/Documents/a.txt');
        $this->getJson('/os/fs/read?path=/Documents/b.txt&track=0');

        $this->getJson('/os/fs/recent')->assertOk()->assertJsonPath('result.*.path', ['/Documents/a.txt', '/Documents/b.txt']);
    }

    public function test_raw_serves_the_file_sandboxed_and_answers_range_requests(): void
    {
        $this->makeFile('/Videos/clip.mp4', '0123456789');

        $this->get('/os/fs/raw?path=/Videos/clip.mp4')
            ->assertOk()
            ->assertHeader('Content-Type', 'video/mp4')
            ->assertHeader('Content-Security-Policy', "sandbox allow-scripts; default-src 'self' data: blob: 'unsafe-inline'");

        $partial = $this->get('/os/fs/raw?path=/Videos/clip.mp4', ['Range' => 'bytes=2-5']);
        $partial->assertStatus(206)->assertHeader('Content-Range', 'bytes 2-5/10');
        $this->assertSame('2345', $partial->streamedContent());

        $this->get('/os/fs/raw?path=/Videos/clip.mp4&download=1')->assertDownload('clip.mp4');
    }

    public function test_reading_a_binary_file_as_text_is_refused_clearly(): void
    {
        $this->makeFile('/Pictures/x.png', "\x89PNG\xff\xfe");

        $this->getJson('/os/fs/read?path=/Pictures/x.png')
            ->assertStatus(415)
            ->assertJsonPath('message', 'This file can’t be opened as text.');
    }

    public function test_this_device_lists_the_drive_with_a_generic_disk_until_it_has_its_own_icon(): void
    {
        $this->getJson('/os/fs/drives')
            ->assertOk()
            ->assertJsonCount(1, 'result')
            ->assertJsonPath('result.0.path', '/')
            ->assertJsonPath('result.0.name', 'My drive')
            ->assertJsonPath('result.0.icon', null);

        $this->makeFile('/brand.ico', 'x');
        $this->makeFile('/Pictures/deep.ico', 'x');
        $this->getJson('/os/fs/drives')->assertJsonPath('result.0.icon', '/brand.ico');

        $this->makeFile('/autorun.ico', 'x');
        $this->getJson('/os/fs/drives')->assertJsonPath('result.0.icon', '/autorun.ico');
    }

    public function test_a_files_text_is_saved_exactly_with_its_spaces_and_final_newline(): void
    {
        $text = '    indented first line
last line

';
        $this->postJson('/os/fs/write', ['path' => '/Documents/main.py', 'content' => $text])->assertOk();

        $this->getJson('/os/fs/read?path=/Documents/main.py')->assertJsonPath('result.content', $text);
    }
}
