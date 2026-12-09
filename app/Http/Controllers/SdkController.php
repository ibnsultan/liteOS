<?php

namespace App\Http\Controllers;

use App\Support\ClientConfig;
use App\Support\Sdk;
use App\Support\SessionLock;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/**
 * SdkController
 *
 * The app SDK for apps that are packages of static files (App\Support\Sdk): /sdk/v1/liteos.js and /sdk/v1/ui.css,
 * the paths a package's entry page loads. Both are built from the files bundled apps load, so the two can't drift.
 *
 * The routes sit outside the sign-in check: a store app's page is sandboxed (App\Support\Packages), so its request
 * for the script carries no cookies and comes from another site as far as the browser is concerned. It gets the
 * bridge (Sdk::bridge()), which holds nothing of anyone's and works only through the desktop.
 */
class SdkController extends Controller
{
    /**
     * The SDK script with the signed-in account's LOS_CONFIG at its head, for a page of LiteOS itself: it holds the
     * account's CSRF token and apps, so it is never cached. Anything else (signed out, locked, disabled, or asked for
     * from another site, as a sandboxed page is) gets the bridge.
     */
    public function script(Request $request): Response
    {
        $user = $request->user();
        $own = $user !== null && ! $user->isDisabled() && ! SessionLock::isLocked($request)
            && ! in_array($request->header('Sec-Fetch-Site'), ['cross-site', 'same-site'], true);

        return response($own ? Sdk::script(ClientConfig::make(), $user->isGuest()) : Sdk::bridge(), 200, [
            'Content-Type' => 'text/javascript; charset=utf-8',
            'Cache-Control' => 'no-store, private',
            'Vary' => 'Cookie, Sec-Fetch-Site',
        ]);
    }

    /**
     * The OS look (tokens, buttons, inputs, menus, dialogs). The same for everyone; the browser asks again each time
     * and gets "not modified" until the files change.
     */
    public function styles(Request $request): Response
    {
        $response = response('', 200, ['Content-Type' => 'text/css; charset=utf-8', 'Cache-Control' => 'no-cache', 'Access-Control-Allow-Origin' => '*'])
            ->setEtag(Sdk::VERSION.'-'.Sdk::changed());
        if ($response->isNotModified($request)) {
            return $response;
        }

        return $response->setContent(Sdk::styles());
    }
}
