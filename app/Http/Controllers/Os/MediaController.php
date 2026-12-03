<?php

namespace App\Http\Controllers\Os;

use App\Http\Controllers\Controller;
use App\Services\MediaJobs;
use App\Services\PictureJobs;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Route;
use RuntimeException;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

/**
 * MediaController
 *
 * The server's media tools (/os/media/*, App\Services\MediaJobs): whether they can be used, sound converted or a part
 * of it kept, and the result fetched once. Sound Recorder uses them for MP3, M4A and WAV, and to trim those. Photos
 * uses the picture ones (App\Services\PictureJobs) for pictures over 16 megapixels: opened on the server, read a part
 * at a time, and saved from the bands the browser draws.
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
    }
}
