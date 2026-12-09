<?php

namespace App\Http\Controllers\Os;

use App\Http\Controllers\Controller;
use App\Services\MediaJobs;
use App\Services\PictureJobs;
use App\Services\RecordingBackups;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Route;
use RuntimeException;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * MediaController
 *
 * The server's media tools (/os/media/*, App\Services\MediaJobs): whether they can be used, sound converted or a part
 * of it kept, and the result fetched once. Sound Recorder uses them for MP3, M4A and WAV, and to trim those. Photos
 * uses the picture ones (App\Services\PictureJobs) for pictures over 16 megapixels: opened on the server, read a part
 * at a time, and saved from the bands the browser draws. Sound Recorder keeps its copy of a recording in progress here
 * (App\Services\RecordingBackups), for accounts with a drive, so none of it stays in the browser.
 */
class MediaController extends Controller
{
    public function status(MediaJobs $jobs): JsonResponse
    {
        $this->result = ['available' => $jobs->available(), 'formats' => array_keys(MediaJobs::FORMATS), 'maxMb' => (int) config('liteos.media.max_mb')];

        return $this->jsonSuccess();
    }

    /**
     * file: the sound; to: the format; quality: low, medium, high or same; keep: [[fromMs, toMs], ...] as JSON (optional).
     */
    public function audio(Request $request, MediaJobs $jobs): JsonResponse
    {
        $file = $request->file('file');
        abort_if(! $file || ! $file->isValid(), 400, 'No sound was sent.');
        $to = strtolower((string) $request->input('to', ''));
        $quality = (string) $request->input('quality', 'medium');
        abort_if(! in_array($quality, ['low', 'medium', 'high', 'same'], true), 400, 'That quality isn’t known.');
        $keep = json_decode((string) $request->input('keep', '[]'), true);

        try {
            $this->result = $jobs->audio($file, $to, $quality, is_array($keep) ? $keep : [], $request->user()->getAuthIdentifier());
        } catch (RuntimeException $e) {
            return $this->jsonError($e->getMessage(), 422);
        }

        return $this->jsonSuccess();
    }

    /**
     * file: a very large picture, decoded and kept on the server to be read a part at a time.
     */
    public function picture(Request $request, PictureJobs $jobs): JsonResponse
    {
        $file = $request->file('file');
        abort_if(! $file || ! $file->isValid(), 400, 'No picture was sent.');

        return $this->picturing(fn () => $jobs->open($file, $request->user()->getAuthIdentifier()));
    }

    /**
     * id, x, y, w, h (pixels of the picture as it shows), s (a scale up to 1), preview (1 for a JPEG when it can be).
     */
    public function region(Request $request, PictureJobs $jobs): Response|JsonResponse
    {
        try {
            [$bytes, $mime] = $jobs->region((string) $request->query('id', ''), $request->user()->getAuthIdentifier(),
                (int) $request->query('x', 0), (int) $request->query('y', 0), (int) $request->query('w', 0), (int) $request->query('h', 0),
                (float) $request->query('s', 1), $request->query('preview') === '1');
        } catch (RuntimeException $e) {
            return $this->jsonError($e->getMessage(), 422);
        }

        return response($bytes, 200, ['Content-Type' => $mime, 'Cache-Control' => 'no-store']);
    }

    /**
     * id, index, file: one band of the edited picture, as PNG.
     */
    public function band(Request $request, PictureJobs $jobs): JsonResponse
    {
        $file = $request->file('file');
        abort_if(! $file || ! $file->isValid(), 400, 'No band was sent.');

        return $this->picturing(function () use ($request, $jobs, $file) {
            $jobs->band((string) $request->input('id', ''), $request->user()->getAuthIdentifier(), (int) $request->input('index', -1), $file);

            return ['ok' => true];
        });
    }

    /**
     * id, w, h, count (bands), format (jpeg, png, webp), quality: the bands joined and saved, a result to fetch once.
     */
    public function join(Request $request, PictureJobs $jobs): JsonResponse
    {
        return $this->picturing(fn () => $jobs->join((string) $request->input('id', ''), $request->user()->getAuthIdentifier(),
            (int) $request->input('w', 0), (int) $request->input('h', 0), (int) $request->input('count', 0),
            strtolower((string) $request->input('format', '')), (int) $request->input('quality', 90)));
    }

    /**
     * id: an open picture let go (the editor moved on, or closed).
     */
    public function close(Request $request, PictureJobs $jobs): JsonResponse
    {
        return $this->picturing(function () use ($request, $jobs) {
            $jobs->close((string) $request->input('id', ''), $request->user()->getAuthIdentifier());

            return ['ok' => true];
        });
    }

    /**
     * Runs a picture step, its error said as the reply.
     */
    private function picturing(callable $fn): JsonResponse
    {
        try {
            $this->result = $fn();
        } catch (RuntimeException $e) {
            return $this->jsonError($e->getMessage(), 422);
        }

        return $this->jsonSuccess();
    }

    /**
     * id, part (from 0), file, meta (JSON, optional): a second of a recording in progress.
     */
    public function backup(Request $request, RecordingBackups $backups): JsonResponse
    {
        $this->ownDrive($request);
        $file = $request->file('file');
        abort_if(! $file || ! $file->isValid(), 400, 'No sound was sent.');
        $meta = $request->filled('meta') ? json_decode((string) $request->input('meta'), true) : null;

        return $this->picturing(function () use ($request, $backups, $file, $meta) {
            $backups->put($request->user()->getAuthIdentifier(), (string) $request->input('id', ''), (int) $request->input('part', -1), $file, is_array($meta) ? $meta : null);

            return ['ok' => true];
        });
    }

    /**
     * The recordings left behind by a window closed while recording.
     */
    public function backups(Request $request, RecordingBackups $backups): JsonResponse
    {
        $this->ownDrive($request);
        $this->result = $backups->leftovers($request->user()->getAuthIdentifier());

        return $this->jsonSuccess();
    }

    /**
     * id: a recording left behind, its parts joined.
     */
    public function backupFile(Request $request, RecordingBackups $backups): StreamedResponse|JsonResponse
    {
        $this->ownDrive($request);
        $user = $request->user()->getAuthIdentifier();
        $id = (string) $request->query('id', '');
        try {
            $parts = $backups->parts($user, $id);
            $type = $backups->type($user, $id);
        } catch (RuntimeException $e) {
            return $this->jsonError($e->getMessage(), 404);
        }

        return response()->stream(function () use ($parts) {
            foreach ($parts as $p) {
                readfile($p);
            }
        }, 200, ['Content-Type' => $type, 'Cache-Control' => 'no-store']);
    }

    /**
     * id: a recording's copy let go, once it's saved.
     */
    public function backupDrop(Request $request, RecordingBackups $backups): JsonResponse
    {
        $this->ownDrive($request);

        return $this->picturing(function () use ($request, $backups) {
            $backups->drop($request->user()->getAuthIdentifier(), (string) $request->input('id', ''));

            return ['ok' => true];
        });
    }

    /**
     * A guest keeps its recording's copy in the browser with its drive: the server holds nothing a guest writes.
     */
    private function ownDrive(Request $request): void
    {
        abort_if($request->user()->isGuest(), 403, 'A guest’s recordings are kept in this browser.');
    }

    public function result(Request $request, MediaJobs $jobs): BinaryFileResponse
    {
        $r = $jobs->result((string) $request->query('id', ''), $request->user()->getAuthIdentifier());
        abort_if(! $r, 404, 'That result isn’t there any more.');

        return response()->file($r[0], ['Content-Type' => $r[1], 'Cache-Control' => 'no-store'])->deleteFileAfterSend();
    }

    public static function routes(): void
    {
        Route::get('/status', [self::class, 'status'])->name('media.status');
        Route::post('/audio', [self::class, 'audio'])->name('media.audio');
        Route::get('/result', [self::class, 'result'])->name('media.result');
        Route::post('/picture', [self::class, 'picture'])->name('media.picture');
        Route::get('/region', [self::class, 'region'])->name('media.region');
        Route::post('/band', [self::class, 'band'])->name('media.band');
        Route::post('/join', [self::class, 'join'])->name('media.join');
        Route::post('/close', [self::class, 'close'])->name('media.close');
        Route::post('/backup', [self::class, 'backup'])->name('media.backup');
        Route::get('/backups', [self::class, 'backups'])->name('media.backups');
        Route::get('/backup-file', [self::class, 'backupFile'])->name('media.backup-file');
        Route::post('/backup-drop', [self::class, 'backupDrop'])->name('media.backup-drop');
    }
}
