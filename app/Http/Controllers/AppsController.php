<?php

namespace App\Http\Controllers;

use App\Support\AppRegistry;
use App\Support\Capabilities;
use App\Support\Packages;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Vite;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

/**
 * AppsController
 *
 * An app window's page (/apps/<id>): resources/views/apps/<id>.blade.php for a bundled app. The desktop opens it in an
 * iframe and passes what to open in the query string (?path=/Documents/a.ldoc&win=w3), which the SDK reads.
 *
 * Every page carries a script policy: scripts come only from LiteOS itself, plus
 * the one inline script holding LOS_CONFIG, which carries this request's nonce. WebAssembly may be compiled (SQLite,
 * libarchive, pdf.js). A script injected into an app's page (a crafted file name or document) doesn't run.
 */
class AppsController extends Controller
{
    /**
     * Apps whose pages can't take the script policy yet, with the reason. They keep the default headers
     * (App\Http\Middleware\SecurityHeaders) until the reason is fixed.
     *
     * @var array<string, string>
     */
    const WITHOUT_SCRIPT_POLICY = [
        'code' => 'its live preview writes the page into a srcdoc frame, which would inherit the policy',
    ];

    /**
     * The policy of Code's live preview page (codePreview). The page someone is writing runs there with its own inline
     * scripts and anything from the web over https (and data:/blob:), never plain http. It has no route to LiteOS: the
     * frame is sandboxed without allow-same-origin, so its origin is opaque, and project files are inlined, not linked.
     */
    const CODE_PREVIEW_POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: data: blob:; "
        ."style-src 'unsafe-inline' https: data: blob:; img-src https: data: blob:; font-src https: data:; "
        ."media-src https: data: blob:; connect-src https:; frame-src https:; worker-src blob:; form-action 'none'; "
        ."base-uri 'none'; object-src 'none'; frame-ancestors 'self'";

    /**
     * The policy of a package's pages (file()): scripts from LiteOS's origin only, which is the package's own files
     * and /sdk/v1/. No inline scripts at all.
     */
    const PACKAGE_POLICY = "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'";

    /**
     * The sandbox every response for a store app carries (sandboxed()), whatever its type, so even a file opened on
     * its own (an SVG, a page typed into the address bar) runs with an opaque origin: no cookies, no storage of
     * LiteOS's, no reaching into the desktop. Same as the sandbox attribute on its frame (os.js).
     */
    const SANDBOX = 'sandbox allow-scripts allow-forms allow-popups allow-downloads';

    /**
     * The types a package's files are served with, by extension; anything else is a download (application/octet-stream).
     *
     * @var array<string, string>
     */
    const PACKAGE_TYPES = [
        'html' => 'text/html; charset=utf-8', 'htm' => 'text/html; charset=utf-8', 'js' => 'text/javascript; charset=utf-8',
        'mjs' => 'text/javascript; charset=utf-8', 'css' => 'text/css; charset=utf-8', 'json' => 'application/json',
        'svg' => 'image/svg+xml', 'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'gif' => 'image/gif',
        'webp' => 'image/webp', 'ico' => 'image/x-icon', 'woff2' => 'font/woff2', 'woff' => 'font/woff', 'ttf' => 'font/ttf',
        'otf' => 'font/otf', 'wasm' => 'application/wasm', 'txt' => 'text/plain; charset=utf-8', 'md' => 'text/markdown; charset=utf-8',
        'mp3' => 'audio/mpeg', 'ogg' => 'audio/ogg', 'wav' => 'audio/wav', 'mp4' => 'video/mp4', 'webm' => 'video/webm',
        'zip' => 'application/zip', 'whl' => 'application/zip', 'tar' => 'application/x-tar', 'gz' => 'application/gzip',
        'data' => 'application/octet-stream', 'onnx' => 'application/octet-stream',
    ];

    public function show(Request $request, string $app, AppRegistry $apps): Response|RedirectResponse
    {
        /**
         * A store app's page is its entry file behind a token for this account (sandboxed()), so its relative links
         * resolve inside its folder and its own requests, which carry no cookies, still reach its files.
         */
        if ($apps->isSandboxed($app)) {
            Gate::authorize('app', $app);
            if ($request->user()->isGuest() && $request->header('Sec-Fetch-Dest') !== 'iframe') {
                return redirect()->route('home');
            }
            $query = $request->getQueryString();

            return redirect(url('apps/'.$app.'/~'.Packages::token($request->user(), $app).'/'.$apps->find($app)['entry']).($query ? '?'.$query : ''));
        }

        /** A package's page is its entry file, so its relative links resolve inside its folder (file()). */
        if ($apps->isPackage($app)) {
            $query = $request->getQueryString();

            return redirect(url('apps/'.$app.'/'.$apps->find($app)['entry']).($query ? '?'.$query : ''));
        }
        abort_if($apps->find($app) === null || ! view()->exists('apps.'.$app), 404);

        /** An app the account isn't allowed (a Local account's list, Capabilities) is refused and logged. */
        Gate::authorize('app', $app);

        /**
         * A guest uses apps only in the desktop's windows, never as pages of their own: the browser says how the page
         * is being loaded (Sec-Fetch-Dest), and anything but a frame (a typed address, a new tab, an old browser that
         * doesn't say) goes back to the desktop. The SDK does the same in the browser (sdk.js).
         */
        if ($request->user()->isGuest() && $request->header('Sec-Fetch-Dest') !== 'iframe') {
            return redirect()->route('home');
        }

        if (isset(self::WITHOUT_SCRIPT_POLICY[$app])) {
            return response()->view('apps.'.$app);
        }

        $nonce = Vite::useCspNonce();

        return response()->view('apps.'.$app)->header('Content-Security-Policy', self::scriptPolicy($nonce));
    }

    /**
     * Code's live preview page (/apps/code/preview), loaded into the app's sandboxed preview frame. It is an empty page
     * with its own policy (CODE_PREVIEW_POLICY): Code posts it the document to show, which it writes over itself, so the
     * document runs under this policy instead of inheriting the app window's, as a srcdoc frame would. The page holds
     * nothing of anyone's, so it needs no session: a reload started inside the opaque frame comes without cookies.
     */
    public function codePreview(): Response
    {
        return response()->view('apps.code-preview')->header('Content-Security-Policy', self::CODE_PREVIEW_POLICY);
    }

    /**
     * A file of an app that is a package of static files (/apps/<id>/<path>, App\Support\AppRegistry::isPackage): its
     * entry page and whatever that page loads. Every file goes through the same checks as a bundled app's page (the
     * account may open the app; a guest only inside the desktop's windows), and pages get the script policy without a
     * nonce, since a package has no inline script: its code comes from its own files and /sdk/v1/.
     */
    public function file(Request $request, string $app, string $path, AppRegistry $apps): Response|BinaryFileResponse|RedirectResponse
    {
        abort_unless($apps->isPackage($app), 404);

        /**
         * Of a store app, only its icon is served here, to any signed-in account (the Store shows apps it hasn't
         * installed); the rest goes through sandboxed().
         */
        if ($apps->isSandboxed($app)) {
            abort_unless($path === $apps->find($app)['icon'], 404);

            return $this->packageFile($apps->folder($app), $path, ['Cache-Control' => 'private, max-age=86400']);
        }
        Gate::authorize('app', $app);

        $root = realpath($apps->folder($app));
        $abs = $root ? realpath($root.DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $path)) : false;
        abort_if($abs === false || ! is_file($abs) || ! str_starts_with($abs, $root.DIRECTORY_SEPARATOR), 404);

        $ext = strtolower(pathinfo($abs, PATHINFO_EXTENSION));
        $headers = ['Content-Type' => self::PACKAGE_TYPES[$ext] ?? 'application/octet-stream', 'Cache-Control' => 'no-cache'];
        if ($ext === 'html' || $ext === 'htm') {
            if ($request->user()->isGuest() && $request->header('Sec-Fetch-Dest') !== 'iframe') {
                return redirect()->route('home');
            }
            $headers['Content-Security-Policy'] = self::PACKAGE_POLICY;
        }

        return response()->file($abs, $headers);
    }

    /**
     * A store app's file (/apps/<id>/~<token>/<path>, App\Support\Packages), for its sandboxed frame. The token names
     * the account (the frame's requests carry no cookies), which must still be allowed the app. Every file carries the
     * sandbox and a policy keeping the page to its own files and the SDK: nothing from the web, no frames, no forms
     * sent anywhere. What it may do beyond that it asks the desktop for (public/assets/js/broker.js).
     */
    public function sandboxed(Request $request, string $app, string $token, string $path, AppRegistry $apps): Response|BinaryFileResponse
    {
        abort_unless($apps->isSandboxed($app), 404);
        $user = Packages::verify($token, $app);
        abort_unless($user !== null && Capabilities::allowsApp($user, $app), 404);
        $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
        if (($ext === 'html' || $ext === 'htm') && $user->isGuest() && $request->header('Sec-Fetch-Dest') !== 'iframe') {
            abort(404);
        }

        $origin = $request->getSchemeAndHttpHost();
        $own = $origin.'/apps/'.$app.'/~'.$token.'/';
        $sdk = $origin.'/sdk/v1/';
        $icons = $origin.'/icons/';

        /** The version the window opened with, after an update or a roll back. */
        return $this->packageFile(Packages::folderFor($token, $app), $path, [
            'Cache-Control' => 'private, no-cache',
            'Content-Security-Policy' => self::SANDBOX.'; '
                ."default-src 'none'; script-src {$own} {$sdk} blob: 'wasm-unsafe-eval'; style-src {$own} {$sdk} 'unsafe-inline'; "
                ."img-src {$own} {$icons} data: blob:; font-src {$own} {$sdk} data:; media-src {$own} data: blob:; "
                ."connect-src {$own} data: blob:; worker-src {$own} blob:; manifest-src 'none'; frame-src 'none'; "
                ."form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'",

            /** Every request of an opaque origin is another origin's: module scripts, fetch() and fonts need this. */
            'Access-Control-Allow-Origin' => '*',
            'Referrer-Policy' => 'no-referrer',
        ]);
    }

    /**
     * A file of a store app's folder, inside it and of a known type, always with the sandbox and "nosniff" (a file is
     * never read as another type than its name says).
     *
     * @param  array<string, string>  $headers
     */
    private function packageFile(string $folder, string $path, array $headers): BinaryFileResponse
    {
        $root = realpath($folder);
        $abs = $root ? realpath($root.DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $path)) : false;
        abort_if($abs === false || ! is_file($abs) || ! str_starts_with($abs, $root.DIRECTORY_SEPARATOR), 404);
        $ext = strtolower(pathinfo($abs, PATHINFO_EXTENSION));

        return response()->file($abs, $headers + [
            'Content-Type' => self::PACKAGE_TYPES[$ext] ?? 'application/octet-stream',
            'Content-Security-Policy' => self::SANDBOX,
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    /**
     * The policy for an app page, with this request's nonce.
     */
    public static function scriptPolicy(string $nonce): string
    {
        return "script-src 'self' 'nonce-{$nonce}' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'";
    }
}
