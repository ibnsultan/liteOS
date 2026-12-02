<?php

namespace App\Services;

/**
 * CalendarFetcher
 *
 * Calendar's subscriptions: reads a calendar published on the web (an .ics address, webcal:// included) and hands its
 * text to the app, which keeps a copy in /Calendar and refreshes it. Only public addresses are reached (WebClient and
 * App\Support\PublicAddress), the answer must look like a calendar (BEGIN:VCALENDAR) and is capped at MAX_BYTES.
 */
class CalendarFetcher
{
    const MAX_BYTES = 4 * 1024 * 1024;

    public function __construct(private WebClient $web) {}

    /**
     * The calendar's text and the address it came from (after redirects).
     *
     * @return array{content: string, url: string}
     */
    public function fetch(string $url): array
    {
        $url = trim($url);
        if (preg_match('#^webcals?://#i', $url)) {
            $url = 'https://'.preg_replace('#^webcals?://#i', '', $url);
        }
        abort_unless(preg_match('#^https?://#i', $url) === 1 && strlen($url) < 2048, 422, 'That isn’t a web address. It starts with https:// or webcal://.');

        $web = $this->web->open($url, [
            'User-Agent' => 'Mozilla/5.0 (LiteOS Calendar)',
            'Accept' => 'text/calendar, text/plain;q=0.8, */*;q=0.5',
        ], ['connect' => 15, 'total' => 60]);
        if ($web->status >= 400) {
            $web->close();
            abort(502, 'The website answered with an error ('.$web->status.').');
        }

        $body = '';
        foreach ($web->chunks() as $chunk) {
            $body .= $chunk;
            if (strlen($body) > self::MAX_BYTES) {
                $web->close();
                abort(413, 'That calendar is larger than '.(self::MAX_BYTES / 1048576).' MB.');
            }
        }
        $body = (string) preg_replace('/^\xEF\xBB\xBF/', '', $body);
        abort_unless(stripos(ltrim($body), 'BEGIN:VCALENDAR') === 0, 422, 'That address doesn’t give a calendar (an .ics file).');

        return ['content' => $body, 'url' => $web->url];
    }
}
