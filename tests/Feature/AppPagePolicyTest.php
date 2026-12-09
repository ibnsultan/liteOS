<?php

namespace Tests\Feature;

use App\Http\Controllers\AppsController;
use App\Models\User;
use App\Support\AppRegistry;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * App pages carry a script policy (App\Http\Controllers\AppsController): scripts only from LiteOS itself and the
 * LOS_CONFIG script with this request's nonce, so a script injected into an app's page doesn't run. Code's live preview
 * runs from a page of its own with its own policy (AppsController::codePreview).
 */
class AppPagePolicyTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('drives');
        $this->actingAs(User::factory()->create(['username' => 'amina']));
    }

    /**
     * The nonce in the page's policy, or null when it has none.
     */
    private function nonceOf(string $policy): ?string
    {
        return preg_match("/'nonce-([^']+)'/", $policy, $m) ? $m[1] : null;
    }

    public function test_every_app_page_carries_the_policy_and_its_config_script_the_matching_nonce(): void
    {
        foreach (app(AppRegistry::class)->ids() as $id) {
            if (isset(AppsController::WITHOUT_SCRIPT_POLICY[$id]) || ! view()->exists('apps.'.$id)) {
                continue;
            }
            $page = $this->get('/apps/'.$id)->assertOk();
            $policy = (string) $page->headers->get('Content-Security-Policy');
            $nonce = $this->nonceOf($policy);

            $this->assertNotNull($nonce, "/apps/{$id} has no nonce in its policy");
            $this->assertStringContainsString("script-src 'self' 'nonce-", $policy);
            $this->assertStringContainsString("frame-ancestors 'self'", $policy);
            $this->assertStringNotContainsString('unsafe-inline', $policy);
            $page->assertSee('<script nonce="'.$nonce.'">window.LOS_CONFIG', false);
        }
    }

    public function test_each_request_gets_a_new_nonce(): void
    {
        $first = $this->nonceOf((string) $this->get('/apps/sheets')->headers->get('Content-Security-Policy'));
        $second = $this->nonceOf((string) $this->get('/apps/sheets')->headers->get('Content-Security-Policy'));

        $this->assertNotSame($first, $second);
    }

    public function test_code_carries_the_policy_and_points_its_preview_frame_at_the_preview_page(): void
    {
        $page = $this->get('/apps/code')->assertOk();

        $this->assertNotNull($this->nonceOf((string) $page->headers->get('Content-Security-Policy')));
        $page->assertSee('data-src="'.route('apps.code.preview').'"', false);
    }

    /**
     * The preview page runs the page someone is writing: its own inline scripts and https, nothing from LiteOS, framed
     * only by LiteOS. It needs no session, so it works signed out and starts none.
     */
    public function test_the_code_preview_page_carries_the_preview_policy_without_a_session(): void
    {
        auth()->logout();
        $page = $this->get('/apps/code/preview?t=abc')->assertOk()
            ->assertHeader('Content-Security-Policy', AppsController::CODE_PREVIEW_POLICY)
            ->assertCookieMissing(config('session.cookie'));
        $policy = (string) $page->headers->get('Content-Security-Policy');

        $this->assertStringContainsString("script-src 'unsafe-inline'", $policy);
        $this->assertStringContainsString("frame-ancestors 'self'", $policy);
        $page->assertSee("__losPreview: 'ready'", false);
    }
}
