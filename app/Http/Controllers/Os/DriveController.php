<?php

namespace App\Http\Controllers\Os;

use App\Http\Controllers\Controller;
use App\Support\Drive;
use App\Support\OtherDrives;
use App\Support\RecentFiles;
use App\Support\StorageReport;
use App\Support\Trash;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * DriveController
 *
 * The signed-in user's drive (/os/fs/*): reads are GET with the path in the query string, changes are POST. All the
 * rules live in App\Support\Drive.
 *
 * An administrator may read another account's drive by adding owner (a username) to the reads (list, stat, read,
 * raw, search) and from to copy (copying out of it into their own drive): App\Support\OtherDrives checks it is
 * allowed and logs each opening. Every change refuses owner: other accounts' files are read-only.
 */
class DriveController extends Controller
{
    /** Types the browser may show inline; anything else is sent as a download-type octet stream. */
    const TYPES = [
        'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'gif' => 'image/gif', 'webp' => 'image/webp',
        'bmp' => 'image/bmp', 'svg' => 'image/svg+xml', 'ico' => 'image/x-icon',
        'mp4' => 'video/mp4', 'm4v' => 'video/mp4', 'webm' => 'video/webm', 'ogv' => 'video/ogg', 'mov' => 'video/quicktime',
        'mp3' => 'audio/mpeg', 'wav' => 'audio/wav', 'ogg' => 'audio/ogg', 'oga' => 'audio/ogg', 'm4a' => 'audio/mp4',
        'flac' => 'audio/flac', 'aac' => 'audio/aac',
        'pdf' => 'application/pdf', 'txt' => 'text/plain; charset=utf-8', 'md' => 'text/plain; charset=utf-8',
        'html' => 'text/html; charset=utf-8', 'htm' => 'text/html; charset=utf-8', 'css' => 'text/css; charset=utf-8',
        'js' => 'text/javascript; charset=utf-8', 'json' => 'application/json; charset=utf-8', 'csv' => 'text/csv; charset=utf-8',
        'vtt' => 'text/vtt; charset=utf-8', 'srt' => 'text/plain; charset=utf-8', 'm3u' => 'audio/x-mpegurl', 'm3u8' => 'application/vnd.apple.mpegurl',
    ];

    public function list(Request $request): JsonResponse
    {
        $this->result = $this->drive($request, 'list')->list((string) $request->query('path', '/'));

        return $this->jsonSuccess();
    }

    /**
     * A folder's whole tree in one reply (Drive::tree): skip is a comma-separated list of folder names to leave out,
     * limit at most 50,000 items.
     */
    public function tree(Request $request): JsonResponse
    {
        $skip = array_values(array_filter(explode(',', (string) $request->query('skip', ''))));
        $limit = max(1, min(50000, (int) $request->query('limit', 20000)));
        $this->result = $this->drive($request, 'list')->tree((string) $request->query('path', '/'), $skip, $limit);

        return $this->jsonSuccess();
    }

    /**
     * Many files of a folder in one reply, for apps that copy a whole project in (PHP in Code and the Terminal), so a
     * framework's thousands of files don't take a request each. POST { path, files: [relative paths] } (at most
     * 5,000 files and 64 MB a reply; the app asks again for the rest). The reply is bytes: a 4-byte length and a JSON
     * list of the paths sent, then each file as a 4-byte length and its bytes, in that order.
     */
    public function bundle(Request $request): StreamedResponse
    {
        $files = $request->input('files', []);
        abort_unless(is_array($files), 400, 'files must be a list.');
        $list = $this->drive($request, 'read')->bundle((string) $request->input('path', '/'), array_slice(array_values($files), 0, 5000), 64 * 1048576, 16 * 1048576);

        return response()->stream(function () use ($list) {
            $index = json_encode(array_column($list, 0), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            echo pack('N', strlen($index)).$index;
            foreach ($list as [, $abs]) {
                $bytes = (string) @file_get_contents($abs);
                echo pack('N', strlen($bytes)).$bytes;
            }
        }, 200, ['Content-Type' => 'application/octet-stream', 'Cache-Control' => 'no-store']);
    }

    public function stat(Request $request): JsonResponse
    {
        $this->result = $this->drive($request, 'stat')->stat((string) $request->query('path', '/'));

        return $this->jsonSuccess();
    }

    public function read(Request $request): JsonResponse
    {
        /** Another account's file never goes into anyone's Recent. */
        $track = $request->query('track', '1') !== '0' && ! $request->filled('owner');
        $this->result = $this->drive($request, 'read')->read((string) $request->query('path'), $track);

        return $this->jsonSuccess();
    }

    /**
     * The file itself, for <img>, <video>, <audio>, previews and downloads. Range requests are answered by the
     * response itself, so video and music can seek. A user's file never runs with LiteOS's rights: it is sandboxed.
     */
    public function raw(Request $request): BinaryFileResponse
    {
        $drive = $this->drive($request, 'open');
        $clean = $drive->clean((string) $request->query('path'));
        $abs = $drive->abs($clean);
        abort_unless(is_file($abs), 404, 'File not found.');

        $headers = [
            'Content-Type' => self::TYPES[strtolower(pathinfo($clean, PATHINFO_EXTENSION))] ?? 'application/octet-stream',
            'Content-Security-Policy' => "sandbox allow-scripts; default-src 'self' data: blob: 'unsafe-inline'",
            'Cache-Control' => 'private, max-age=0, must-revalidate',
        ];

        return $request->query('download') === '1'
            ? response()->download($abs, basename($clean), $headers)
            : response()->file($abs, $headers);
    }

    /**
     * A new, empty file arrives as "" and Laravel turns empty strings into null.
     */
    public function write(Request $request): JsonResponse
    {
        $this->ownOnly($request);
        $content = $request->input('content') ?? '';
        abort_unless(is_string($content), 400, 'Content must be text.');
        if ($request->input('encoding') === 'base64') {
            $content = base64_decode($content, true);
            abort_if($content === false, 400, 'Invalid file data.');
        }

        $this->result = $this->drive($request)->write((string) $request->input('path'), $content, $request->input('overwrite', true) !== false);

        return $this->jsonSuccess();
    }

    /**
     * Many files saved under a folder in one request (Drive::writeMany), the bulk read's framing the other way: the
     * folder in ?path=, and a body of bytes (not a form, which PHP limits to max_file_uploads files): a 4-byte length and
     * a JSON list of [relative path, size], then the files' bytes one after another in that order. -> { saved }
     */
    public function writeMany(Request $request): JsonResponse
    {
        $this->ownOnly($request);
        $body = $request->getContent();
        abort_if(strlen($body) < 4, 400, 'Nothing to save.');
        $length = unpack('N', substr($body, 0, 4))[1];
        $index = json_decode(substr($body, 4, $length), true);
        abort_unless(is_array($index), 400, 'The list of files couldn’t be read.');
        $list = [];
        $at = 4 + $length;
        foreach ($index as $item) {
            abort_unless(is_array($item) && is_string($item[0] ?? null) && is_int($item[1] ?? null) && $item[1] >= 0 && $at + $item[1] <= strlen($body), 400, 'The files don’t match their list.');
            $list[] = [$item[0], substr($body, $at, $item[1])];
            $at += $item[1];
        }
        $this->result = ['saved' => $this->drive($request)->writeMany((string) $request->query('path', '/'), $list)];

        return $this->jsonSuccess();
    }

    public function mkdir(Request $request): JsonResponse
    {
        $this->ownOnly($request);
        $this->result = $this->drive($request)->mkdir((string) $request->input('path'));

        return $this->jsonSuccess();
    }

    public function rename(Request $request): JsonResponse
    {
        $this->ownOnly($request);
        $this->result = $this->drive($request)->rename((string) $request->input('path'), (string) $request->input('name'));

        return $this->jsonSuccess();
    }

    public function move(Request $request): JsonResponse
    {
        $this->ownOnly($request);
        $this->result = $this->drive($request)->transfer($this->paths($request), (string) $request->input('dest', '/'), copy: false);

        return $this->jsonSuccess();
    }

    public function copy(Request $request): JsonResponse
    {
        $this->ownOnly($request);

        /** With from: copying out of another account's drive into this one's dest. */
        if ($request->filled('from')) {
            $owner = OtherDrives::owner($request->user(), (string) $request->input('from'));
            $paths = $this->paths($request);
            OtherDrives::record($request->user(), $owner, 'copy', implode(', ', array_map('strval', array_slice($paths, 0, 20))));
            $this->result = (new Drive($request->user()))->copyFrom(new Drive($owner), $paths, (string) $request->input('dest', '/'));

            return $this->jsonSuccess();
        }
        $this->result = $this->drive($request)->transfer($this->paths($request), (string) $request->input('dest', '/'), copy: true);

        return $this->jsonSuccess();
    }

    /**
     * Moves items to the Trash (nothing is erased here).
     */
    public function delete(Request $request): JsonResponse
    {
        $this->ownOnly($request);
        $this->result = ['trashed' => Trash::for($request->user())->put($this->paths($request))];

        return $this->jsonSuccess();
    }

    public function upload(Request $request): JsonResponse
    {
        $this->ownOnly($request);
        $files = $request->file('files', []);
        $this->result = $this->drive($request)->upload((string) $request->input('path', '/'), is_array($files) ? array_values($files) : [$files]);

        return $this->jsonSuccess();
    }

    public function search(Request $request): JsonResponse
    {
        $limit = min(500, max(1, (int) $request->query('limit', 200)));
        $this->result = $this->drive($request, 'search')->search((string) $request->query('q', ''), (string) $request->query('kind', ''), $limit);

        return $this->jsonSuccess();
    }

    /**
     * The storage this device has, for Files' "This device" (like "This PC"). Today that is the user's drive; other
     * kinds (USB drives, network storage) can join the list later. A drive with an .ico at its top level shows that
     * icon instead of the generic disk.
     */
    public function drives(Request $request): JsonResponse
    {
        $user = $request->user();
        $this->result = [[
            'id' => 'drive',
            'name' => 'My drive',
            'path' => '/',
            'kind' => 'disk',
            'used' => Drive::usage($user->username),
            'quota' => Drive::quotaBytes($user),
            'icon' => (new Drive($user))->icon(),
        ]];

        return $this->jsonSuccess();
    }

    public function usage(Request $request): JsonResponse
    {
        $user = $request->user();
        $this->result = ['used' => Drive::usage($user->username), 'quota' => Drive::quotaBytes($user)];

        return $this->jsonSuccess();
    }

    /** What fills the drive: by top folder, the largest files, the Trash (System Monitor › Storage). */
    public function summary(Request $request): JsonResponse
    {
        $this->result = StorageReport::mine($request->user());

        return $this->jsonSuccess();
    }

    public function recent(Request $request): JsonResponse
    {
        $this->result = RecentFiles::list($request->user());

        return $this->jsonSuccess();
    }

    /** The accounts whose drives an administrator may open (Files' This PC › Users, Terminal's ~name). */
    public function owners(Request $request): JsonResponse
    {
        $this->result = OtherDrives::owners($request->user());

        return $this->jsonSuccess();
    }

    public function forget(Request $request): JsonResponse
    {
        $this->ownOnly($request);
        RecentFiles::forget($request->user(), (new Drive($request->user()))->clean((string) $request->input('path')));
        $this->result = RecentFiles::list($request->user());

        return $this->jsonSuccess();
    }

    /**
     * The drive a request works on: the user's own, or with owner the account an administrator may open (logged, but
     * not for a stat: those come many at a time from one look).
     */
    private function drive(Request $request, string $action = 'list'): Drive
    {
        $name = (string) $request->input('owner', '');
        if ($name === '') {
            return new Drive($request->user());
        }
        $owner = OtherDrives::owner($request->user(), $name);
        if ($action !== 'stat') {
            OtherDrives::record($request->user(), $owner, $action, (string) $request->input($action === 'search' ? 'q' : 'path', '/'));
        }

        return new Drive($owner);
    }

    /** Changes are for the user's own drive only. */
    private function ownOnly(Request $request): void
    {
        abort_if($request->filled('owner'), 403, 'Other accounts’ files are read-only.');
    }

    /**
     * @return list<mixed>
     */
    private function paths(Request $request): array
    {
        $paths = $request->input('paths', []);

        return is_array($paths) ? array_values($paths) : [];
    }

    public static function routes(): void
    {
        Route::get('/list', [self::class, 'list'])->name('fs.list');
        Route::get('/tree', [self::class, 'tree'])->name('fs.tree');
        Route::get('/stat', [self::class, 'stat'])->name('fs.stat');
        Route::get('/read', [self::class, 'read'])->name('fs.read');
        Route::get('/raw', [self::class, 'raw'])->name('fs.raw');
        Route::get('/search', [self::class, 'search'])->name('fs.search');
        Route::get('/usage', [self::class, 'usage'])->name('fs.usage');
        Route::get('/summary', [self::class, 'summary'])->name('fs.summary');
        Route::get('/drives', [self::class, 'drives'])->name('fs.drives');
        Route::get('/recent', [self::class, 'recent'])->name('fs.recent');
        Route::get('/owners', [self::class, 'owners'])->name('fs.owners');
        Route::post('/forget', [self::class, 'forget'])->name('fs.forget');
        Route::post('/bundle', [self::class, 'bundle'])->name('fs.bundle');
        Route::post('/write', [self::class, 'write'])->name('fs.write');
        Route::post('/writemany', [self::class, 'writeMany'])->name('fs.writemany');
        Route::post('/mkdir', [self::class, 'mkdir'])->name('fs.mkdir');
        Route::post('/rename', [self::class, 'rename'])->name('fs.rename');
        Route::post('/move', [self::class, 'move'])->name('fs.move');
        Route::post('/copy', [self::class, 'copy'])->name('fs.copy');
        Route::post('/delete', [self::class, 'delete'])->name('fs.delete');
        Route::post('/upload', [self::class, 'upload'])->name('fs.upload');
    }
}
