<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\WebClient;
use App\Support\PublicAddress;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

/**
 * PackageRelayTest
 *
 * The package relay (/os/net/package) that Composer in the browser's sandbox downloads through: package hosts only,
 * over https, redirects checked against the same list, GitHub's API archive links sent to codeload, and the headers
 * Composer reads handed back, and the shared cache of package lists and exact-commit archives.
 */
class PackageRelayTest extends TestCase
{
    use RefreshDatabase;

    private string $cache;

    protected function setUp(): void
    {
        parent::setUp();
        $this->cache = sys_get_temp_dir().DIRECTORY_SEPARATOR.'los-pkg-'.bin2hex(random_bytes(4));
        config(['liteos.packages.cache_path' => $this->cache]);
        $this->actingAs(User::factory()->create(['username' => 'amina']));
        PublicAddress::resolveUsing(fn () => ['93.184.216.34']);
    }

    protected function tearDown(): void
    {
        WebClient::stopFaking();
        PublicAddress::resolveUsing(null);
        File::deleteDirectory($this->cache);
        parent::tearDown();
    }

    public function test_a_package_list_comes_back_with_the_headers_composer_reads(): void
    {
        WebClient::fake(['https://repo.packagist.org/packages.json' => [200, ['Content-Type' => 'application/json', 'Last-Modified' => 'Sat, 05 Dec 2026 10:00:00 GMT', 'Set-Cookie' => 'x=1'], '{"packages":[]}']]);

        $response = $this->get('/os/net/package?url='.urlencode('https://repo.packagist.org/packages.json'), ['X-Los-If-Modified-Since' => 'Fri, 04 Dec 2026 10:00:00 GMT']);

        $response->assertOk();
        $this->assertSame('{"packages":[]}', $response->streamedContent());
        $headers = json_decode($response->headers->get('X-Los-Headers'), true);
        $this->assertSame('application/json', $headers['content-type']);
        $this->assertSame('Sat, 05 Dec 2026 10:00:00 GMT', $headers['last-modified']);
        $this->assertArrayNotHasKey('set-cookie', $headers);
        $this->assertArrayNotHasKey('if-modified-since', WebClient::sent()[0]['headers']);
    }

    public function test_a_package_list_asked_again_comes_from_the_cache_and_unchanged_is_a_304(): void
    {
        WebClient::fake(['https://repo.packagist.org/p2/psr/log.json' => [200, ['Content-Type' => 'application/json', 'Last-Modified' => 'Sat, 05 Dec 2026 10:00:00 GMT'], '{"packages":{}}']]);
        $url = '/os/net/package?url='.urlencode('https://repo.packagist.org/p2/psr/log.json');

        $this->get($url)->assertOk();
        $again = $this->get($url);
        $this->assertSame('{"packages":{}}', $again->streamedContent());
        $this->get($url, ['X-Los-If-Modified-Since' => 'Sat, 05 Dec 2026 10:00:00 GMT'])->assertStatus(304);
        $this->assertCount(1, WebClient::sent());

        $this->travel(config('liteos.packages.list_seconds') + 1)->seconds();
        $this->get($url)->assertOk();
        $this->assertCount(2, WebClient::sent());
    }

    public function test_an_exact_commit_archive_is_kept_for_everyone(): void
    {
        $sha = str_repeat('ab12', 10);
        WebClient::fake(['https://codeload.github.com/php-fig/log/legacy.zip/'.$sha => [200, ['Content-Type' => 'application/zip'], 'PKzip']]);
        $url = '/os/net/package?url='.urlencode('https://api.github.com/repos/php-fig/log/zipball/'.$sha);

        $this->assertSame('PKzip', $this->get($url)->streamedContent());
        $this->actingAs(User::factory()->create(['username' => 'sam']));
        $this->assertSame('PKzip', $this->get($url)->streamedContent());
        $this->assertCount(1, WebClient::sent());
    }

    public function test_other_hosts_and_plain_http_are_refused(): void
    {
        WebClient::fake(['*' => [200, [], 'secret']]);

        $this->get('/os/net/package?url='.urlencode('https://example.com/data'))->assertForbidden();
        $this->get('/os/net/package?url='.urlencode('http://repo.packagist.org/packages.json'))->assertForbidden();
        $this->get('/os/net/package?url='.urlencode('https://user:pw@repo.packagist.org/x'))->assertForbidden();
        $this->assertSame([], WebClient::sent());
    }

    public function test_a_redirect_off_the_list_is_not_followed(): void
    {
        WebClient::fake([
            'https://github.com/a/b/archive.zip' => [302, ['Location' => 'https://evil.example/archive.zip'], ''],
            'https://evil.example/*' => [200, [], 'bad'],
        ]);

        $this->get('/os/net/package?url='.urlencode('https://github.com/a/b/archive.zip'))->assertForbidden();
        $this->assertCount(1, WebClient::sent());
    }

    public function test_github_api_archives_go_to_codeload(): void
    {
        WebClient::fake(['https://codeload.github.com/laravel/framework/legacy.zip/abc123' => [200, ['Content-Type' => 'application/zip'], 'PK']]);

        $response = $this->get('/os/net/package?url='.urlencode('https://api.github.com/repos/laravel/framework/zipball/abc123'));

        $response->assertOk();
        $this->assertSame('PK', $response->streamedContent());
        $this->assertSame('https://codeload.github.com/laravel/framework/legacy.zip/abc123', WebClient::sent()[0]['url']);
    }
}
