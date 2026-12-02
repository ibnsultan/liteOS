<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use IntlChar;

/**
 * CharmapData
 *
 * Builds Character Map's data (public/assets/apps/charmap/data/) from the Unicode tables in PHP's intl extension (ICU),
 * so a newer PHP brings a newer Unicode by running it again:
 *   blocks.json    { unicode, blocks: [[first, last, name, [[from, to], ...the characters assigned]], ...] }
 *   names.txt      one "hex;NAME" line per named character; names made by a rule (CJK ideographs, Hangul syllables,
 *                  Tangut...) are left out, the app makes them
 *   entities.json  { codepoint: "&name;" }: HTML 4's names first (&rarr;), then HTML5's for the rest
 *   emoji.json     { emoji, groups: [[name, [[emoji, name, light-skin-tone form?], ...]], ...] } from Unicode's emoji
 *                  list, read from storage/app/unicode/emoji-test-<version>.txt (downloaded once by hand; without it
 *                  the emoji are left as they were)
 * Surrogates, controls, unassigned code points and the huge private use areas aren't listed.
 */
class CharmapData extends Command
{
    protected $signature = 'liteos:charmap-data';

    protected $description = 'Build Character Map\'s Unicode data (blocks, names, HTML entities) from PHP\'s intl';

    /**
     * @var list<string> blocks that have nothing to show
     */
    const SKIP = ['High Surrogates', 'High Private Use Surrogates', 'Low Surrogates', 'Supplementary Private Use Area-A', 'Supplementary Private Use Area-B', 'Specials', 'Tags', 'Variation Selectors Supplement'];

    public function handle(): int
    {
        if (! class_exists(IntlChar::class)) {
            $this->error('PHP\'s intl extension is needed. Turn it on in php.ini and run this again.');

            return self::FAILURE;
        }
        $out = public_path('assets/apps/charmap/data');
        if (! is_dir($out)) {
            mkdir($out, 0775, true);
        }

        $blocks = [];
        $names = [];
        $cur = null;
        for ($cp = 0; $cp <= 0x10FFFF; $cp++) {
            $code = IntlChar::getIntPropertyValue($cp, IntlChar::PROPERTY_BLOCK);
            if ($code === IntlChar::BLOCK_CODE_NO_BLOCK) {
                $cur = null;

                continue;
            }
            $name = self::blockName((string) IntlChar::getPropertyValueName(IntlChar::PROPERTY_BLOCK, $code, IntlChar::LONG_PROPERTY_NAME));
            if (! $cur || $cur[2] !== $name) {
                if ($cur) {
                    $blocks[] = $cur;
                }
                $cur = [$cp, $cp, $name, []];
            }
            $cur[1] = $cp;
            $type = IntlChar::charType($cp);
            if (in_array($type, [IntlChar::CHAR_CATEGORY_UNASSIGNED, IntlChar::CHAR_CATEGORY_SURROGATE, IntlChar::CHAR_CATEGORY_CONTROL_CHAR], true)) {
                continue;
            }
            $last = count($cur[3]) - 1;
            if ($last >= 0 && $cur[3][$last][1] === $cp - 1) {
                $cur[3][$last][1] = $cp;
            } else {
                $cur[3][] = [$cp, $cp];
            }
            $char = (string) IntlChar::charName($cp);
            if ($char !== '' && ! preg_match('/^(CJK UNIFIED IDEOGRAPH|CJK COMPATIBILITY IDEOGRAPH|HANGUL SYLLABLE|TANGUT IDEOGRAPH|KHITAN SMALL SCRIPT CHARACTER|NUSHU CHARACTER)-?/', $char)) {
                $names[] = dechex($cp).';'.$char;
            }
        }
        if ($cur) {
            $blocks[] = $cur;
        }
        $blocks = array_values(array_filter($blocks, fn ($b) => ! in_array($b[2], self::SKIP, true) && count($b[3])));

        $entities = [];
        foreach ([ENT_HTML401, ENT_HTML5] as $flavour) {
            foreach (get_html_translation_table(HTML_ENTITIES, $flavour | ENT_QUOTES, 'UTF-8') as $char => $entity) {
                if (mb_strlen($char, 'UTF-8') !== 1 || str_starts_with($entity, '&#')) {
                    continue;
                }
                $entities[mb_ord($char, 'UTF-8')] ??= $entity;
            }
        }
        ksort($entities);

        $version = implode('.', array_slice(IntlChar::getUnicodeVersion(), 0, 2));
        file_put_contents($out.'/blocks.json', json_encode(['unicode' => $version, 'blocks' => $blocks], JSON_UNESCAPED_SLASHES));
        file_put_contents($out.'/names.txt', implode("\n", $names)."\n");
        file_put_contents($out.'/entities.json', json_encode($entities, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
        $this->info('Unicode '.$version.': '.count($blocks).' blocks, '.count($names).' names, '.count($entities).' HTML entities.');

        $source = storage_path('app/unicode/emoji-test-'.$version.'.txt');
        if (! is_file($source)) {
            $this->warn('Emoji left as they were: put Unicode\'s list at '.$source.' (from https://unicode.org/Public/emoji/'.$version.'/emoji-test.txt) and run this again.');

            return self::SUCCESS;
        }
        $groups = self::emoji((string) file_get_contents($source));
        file_put_contents($out.'/emoji.json', json_encode(['emoji' => $version, 'groups' => $groups], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
        $this->info('Emoji '.$version.': '.array_sum(array_map(fn ($g) => count($g[1]), $groups)).' emoji in '.count($groups).' groups.');

        return self::SUCCESS;
    }

    /**
     * Unicode's emoji list (emoji-test.txt) as emoji.json's groups: [[name, [[emoji, name, toned?], ...]], ...] in
     * Unicode's order, fully qualified emoji only, without the Component group and with only the countries' flags. An emoji that takes a skin tone has
     * its light-skin-tone form as the third item; the app swaps U+1F3FB for the tone picked. The other toned forms
     * aren't listed.
     */
    private static function emoji(string $text): array
    {
        $groups = [];
        $at = [];
        $group = null;
        $toned = [];
        $subgroup = '';
        foreach (explode("\n", $text) as $line) {
            if (preg_match('/^# subgroup: (.+)$/', trim($line), $m)) {
                $subgroup = $m[1];

                continue;
            }
            /** Of the flags, only the countries' (no chequered, pirate or subdivision flags). */
            if (in_array($subgroup, ['flag', 'subdivision-flag'], true)) {
                continue;
            }
            if (preg_match('/^# group: (.+)$/', trim($line), $m)) {
                $group = $m[1] === 'Component' ? null : count($groups);
                if ($group !== null) {
                    $groups[] = [ucfirst(strtolower(str_replace(' & ', ' and ', $m[1]))), []];
                }

                continue;
            }
            if ($group === null || ! preg_match('/^([0-9A-F ]+?)\s*; fully-qualified\s*# (\S+) E[\d.]+ (.+)$/', $line, $m)) {
                continue;
            }
            $codes = array_map('hexdec', explode(' ', $m[1]));
            $tones = array_values(array_filter($codes, fn ($c) => $c >= 0x1F3FB && $c <= 0x1F3FF));
            $plain = implode(' ', array_filter($codes, fn ($c) => $c !== 0xFE0F && ($c < 0x1F3FB || $c > 0x1F3FF)));
            if ($tones) {
                if (count(array_unique($tones)) === 1 && $tones[0] === 0x1F3FB) {
                    $toned[$plain] ??= $m[2];
                }

                continue;
            }
            $at[$plain] = [$group, count($groups[$group][1])];
            $groups[$group][1][] = [$m[2], $m[3]];
        }
        foreach ($toned as $plain => $emoji) {
            if (isset($at[$plain])) {
                [$g, $i] = $at[$plain];
                $groups[$g][1][$i][2] = $emoji;
            }
        }

        return $groups;
    }

    /**
     * ICU's long block name as Unicode writes it: "Latin_1_Supplement" -> "Latin-1 Supplement", "Greek_And_Coptic" ->
     * "Greek and Coptic", "Arabic_Presentation_Forms_A" -> "Arabic Presentation Forms-A".
     */
    private static function blockName(string $name): string
    {
        $name = str_replace('_', ' ', $name);
        $name = (string) preg_replace('/\bLatin 1\b/', 'Latin-1', $name);
        $name = (string) preg_replace('/\b(Extended|Area|Supplement|Forms|Symbols|Arrows) ([A-Z])$/', '$1-$2', $name);
        $name = str_replace([' And ', ' Of ', ' For '], [' and ', ' of ', ' for '], $name);

        return (string) preg_replace('/\bCJK\b/i', 'CJK', $name);
    }
}
