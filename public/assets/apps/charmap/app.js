/*
|--------------------------------------------------------------------------
| Character Map
|--------------------------------------------------------------------------
|
| Every Unicode character (Unicode 15, data/), by block or by search, to copy into anything. The grid is one long
| sheet of blocks, each with its heading; only the rows in view are drawn, so the 150,000 characters stay light on a
| 1 GB thin client. A click picks a character and shows its details (name, code point, block, category, HTML entity,
| UTF-8 and UTF-16, and Windows' Alt code where there is one); a double click or Enter adds it to the characters to
| copy. Search takes a name ("arrow right"), a code point (U+2192, 2192) or the character itself; the names (1 MB)
| load once, the first time they are needed. In a narrow window the blocks are a flyout and the details sit under
| the grid.
|
| Recent (the last 40 copied or added), Favourites (the star; dragged into order) and the emoji (Unicode's groups,
| names and skin tones, data/emoji.json; country flags drawn with Twemoji's font in fonts/) are a second sheet of
| strings. The font button shows the grid in a font on this computer, the characters it lacks greyed: a probe font
| made in memory tells them apart. Recent, Favourites, the skin tone and the font are kept in
| /.apps/charmap/state.json.
|
| A font file opened from Files (.ttf, .otf, .woff, .woff2) is read by fontinfo.js and shown as a sample at six sizes,
| what it says about itself and its characters; Install copies it to /.apps/fonts/, which every app registers
| (OS.fonts in sdk.js).
|
*/
/** The app's folder (the window page is at /apps/charmap, the data next to this script). */
const CHARMAP_BASE = new URL('.', document.currentScript.src).href;

LiteOS.ready((OS) => {
  'use strict';

  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
  const esc = (s) => OS.util.escape(s == null ? '' : String(s));
  const ico = (n, s) => OS.icon(n, s || 16);
  const hex = (cp) => cp.toString(16).toUpperCase().padStart(4, '0');
  const uplus = (cp) => 'U+' + hex(cp);

  /** Pixels: a cell, a block heading. */
  const CELL = 44;
  const HEAD = 52;
  const narrow = window.matchMedia('(max-width: 720px)');

  const st = {
    blocks: [],
    /** All the characters shown, block after block, and where each block starts in it. */
    cps: null,
    starts: [],
    cols: 12,
    /** Rows: [{ y, h, block, from (index into cps), n }] for the current width. */
    rows: [],
    total: 0,
    sel: null,
    entities: {},
    names: null,
    namesLoading: null,
    query: '',
    results: [],
    rsel: 0,
    /** What the sheet shows: the blocks (the grid), Recent and Favourites ('mine'), or the emoji. */
    view: 'blocks',
    place: '',
    /** The other sheet: its characters (strings: an emoji can be several code points), its sections, the one picked. */
    items: [],
    secs: [],
    isel: -1,
    /** Kept in /.apps/charmap/state.json. */
    recent: [],
    favs: [],
    tone: 0,
    font: '',
    emoji: null,
    emojiBy: null,
    localFonts: null,
  };

  $('#searchIco').innerHTML = ico('search', 14);
  $('#searchClear').innerHTML = ico('x', 14);
  $('#searchBtn').innerHTML = ico('search', 16);

  /*
  |--------------------------------------------------------------------------
  | Names: from names.txt, or made by rule; in sentence case
  |--------------------------------------------------------------------------
  */
  const ACRONYMS = new Set(['CJK', 'APL', 'IPA', 'OCR', 'ASCII', 'NKO', 'QR', 'TV', 'DVD', 'SOS', 'OK', 'ATM', 'WC', 'UTF', 'DNA', 'SM']);
  function sentence(name) {
    const words = name.split(' ').map((w, i) => {
      if (w.length === 1 || ACRONYMS.has(w) || /\d/.test(w) && /^[A-Z0-9-]+$/.test(w) && w.length <= 4) return w;
      const lw = w.toLowerCase();
      return i === 0 ? lw.charAt(0).toUpperCase() + lw.slice(1) : lw;
    });
    return words.join(' ');
  }
  const JAMO_L = ['G', 'GG', 'N', 'D', 'DD', 'R', 'M', 'B', 'BB', 'S', 'SS', '', 'J', 'JJ', 'C', 'K', 'T', 'P', 'H'];
  const JAMO_V = ['A', 'AE', 'YA', 'YAE', 'EO', 'E', 'YEO', 'YE', 'O', 'WA', 'WAE', 'OE', 'YO', 'U', 'WEO', 'WE', 'WI', 'YU', 'EU', 'YI', 'I'];
  const JAMO_T = ['', 'G', 'GG', 'GS', 'N', 'NJ', 'NH', 'D', 'L', 'LG', 'LM', 'LB', 'LS', 'LT', 'LP', 'LH', 'M', 'B', 'BS', 'S', 'SS', 'NG', 'J', 'C', 'K', 'T', 'P', 'H'];
  /** Names Unicode makes by rule (ideographs, Hangul syllables), not listed in names.txt. */
  function ruleName(cp, block) {
    if (cp >= 0xAC00 && cp <= 0xD7A3) {
      const s = cp - 0xAC00;
      return 'Hangul syllable ' + (JAMO_L[Math.floor(s / 588)] + JAMO_V[Math.floor((s % 588) / 28)] + JAMO_T[s % 28]).toLowerCase();
    }
    const b = block ? block[2] : '';
    if (/^CJK Unified Ideographs/.test(b)) return 'CJK unified ideograph-' + hex(cp);
    if (/^CJK Compatibility Ideographs/.test(b)) return 'CJK compatibility ideograph-' + hex(cp);
    if (/^Tangut( Supplement)?$/.test(b)) return 'Tangut ideograph-' + hex(cp);
    if (b === 'Khitan Small Script') return 'Khitan small script character-' + hex(cp);
    if (b === 'Nushu') return 'Nushu character-' + hex(cp);
    return '';
  }
  function nameOf(cp) {
    const raw = st.names && st.names.get(cp);
    if (raw) return sentence(raw);
    const r = ruleName(cp, blockOf(cp));
    if (r) return r;
    return st.names ? 'Unnamed character' : '';
  }
  /** names.txt once ("hex;NAME" lines): a Map, and the text kept for searching. */
  function loadNames() {
    if (st.names) return Promise.resolve();
    if (!st.namesLoading) {
      st.namesLoading = fetch(CHARMAP_BASE + 'data/names.txt').then((r) => { if (!r.ok) throw new Error('names'); return r.text(); }).then((t) => {
        const m = new Map();
        const list = [];
        t.split('\n').forEach((line) => {
          const i = line.indexOf(';');
          if (i < 1) return;
          const cp = parseInt(line.slice(0, i), 16);
          const name = line.slice(i + 1);
          m.set(cp, name);
          list.push([cp, name.toLowerCase()]);
        });
        st.names = m;
        st.nameList = list;
      }).catch(() => { st.namesLoading = null; });
    }
    return st.namesLoading;
  }

  /*
  |--------------------------------------------------------------------------
  | A character's facts
  |--------------------------------------------------------------------------
  */
  const CATS = [
    ['Lu', 'Uppercase letter'], ['Ll', 'Lowercase letter'], ['Lt', 'Titlecase letter'], ['Lm', 'Modifier letter'], ['Lo', 'Letter'],
    ['Mn', 'Combining mark'], ['Mc', 'Spacing mark'], ['Me', 'Enclosing mark'],
    ['Nd', 'Digit'], ['Nl', 'Letter number'], ['No', 'Number'],
    ['Pc', 'Connector punctuation'], ['Pd', 'Dash'], ['Ps', 'Opening punctuation'], ['Pe', 'Closing punctuation'], ['Pi', 'Opening quotation mark'], ['Pf', 'Closing quotation mark'], ['Po', 'Punctuation'],
    ['Sm', 'Math symbol'], ['Sc', 'Currency symbol'], ['Sk', 'Modifier symbol'], ['So', 'Symbol'],
    ['Zs', 'Space'], ['Zl', 'Line separator'], ['Zp', 'Paragraph separator'],
    ['Cc', 'Control'], ['Cf', 'Format character'], ['Co', 'Private use'],
  ].map(([c, label]) => [new RegExp('^\\p{' + c + '}$', 'u'), c, label]);
  function category(cp) {
    const ch = String.fromCodePoint(cp);
    const hit = CATS.find((x) => x[0].test(ch));
    return hit ? { code: hit[1], label: hit[2] } : { code: 'Cn', label: 'Unassigned' };
  }
  /**
   * Whether a font on this computer can draw the character: it is drawn on a small canvas in the grid's fonts and
   * compared with the box drawn for characters no font has (an unassigned code point). The answer is kept, so each
   * character is drawn once at most, and only when it scrolls into view.
   */
  const FONTS = 'system-ui, "Segoe UI", "Noto Sans", "Noto Sans Symbols", "Noto Sans Symbols 2", "Noto Sans Math", "Segoe UI Symbol", "Segoe UI Emoji", "Noto Color Emoji", "Noto Sans CJK SC", sans-serif';
  const PROBE = '"LiteOS Probe"';
  const probe = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 40;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.textAlign = 'center';
    x.textBaseline = 'alphabetic';
    return x;
  })();
  /** On the alphabetic baseline, so a glyph from a font further down the list lands where it would on its own. */
  function ink(text, font) {
    probe.font = '26px ' + (font || FONTS);
    probe.clearRect(0, 0, 40, 40);
    probe.fillText(text, 20, 30);
    const d = probe.getImageData(0, 0, 40, 40).data;
    let h = 0, n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 96) { h = (Math.imul(h, 31) + i) | 0; n++; }
    return n ? h : 0;
  }
  const BOXES = new Set([ink('\u0378'), ink('\u{E01F0}'), ink('\u{3FFFD}')].filter(Boolean));
  const drawable = new Map();
  /**
   * With a font picked, a character counts only if that font has it: it is drawn in the font with the probe font
   * after it (one square for every code point, made below), so a character the font lacks comes out as the square.
   */
  let probeSquare = null;
  function hasGlyph(cp, plain) {
    const key = plain && st.font ? -1 - cp : cp;
    let ok = drawable.get(key);
    if (ok === undefined) {
      const ch = String.fromCodePoint(cp);
      if (st.font && !plain && probeSquare != null) {
        const h = ink(ch, quoted(st.font) + ', ' + PROBE);
        ok = h !== 0 && h !== probeSquare;
      } else {
        const h = ink(ch);
        ok = h !== 0 && !BOXES.has(h);
      }
      drawable.set(key, ok);
    }
    return ok;
  }
  const quoted = (f) => '"' + String(f).replace(/["\\]/g, '') + '"';
  const fontsFor = (f) => (f ? quoted(f) + ', ' + FONTS : FONTS);

  /**
   * The probe font: a TrueType font made here, in memory, whose one glyph (a square) stands for every code point
   * (a cmap of format 13). Nothing is downloaded.
   */
  function probeFont() {
    const W = () => {
      const a = [];
      const w = {
        u8: (v) => { a.push(v & 255); return w; },
        u16: (v) => w.u8(v >> 8).u8(v),
        i16: (v) => w.u16(v & 0xFFFF),
        u32: (v) => w.u16(v >>> 16).u16(v & 0xFFFF),
        many: (f, list) => { list.forEach((v) => w[f](v)); return w; },
        out: () => a,
      };
      return w;
    };
    const names = [[1, 'LiteOS Probe'], [2, 'Regular'], [3, 'LiteOS Probe'], [4, 'LiteOS Probe'], [5, 'Version 1.0'], [6, 'LiteOSProbe']];
    const name = W().u16(0).u16(names.length).u16(6 + 12 * names.length);
    let off = 0;
    names.forEach(([id, s]) => { name.u16(3).u16(1).u16(0x409).u16(id).u16(s.length * 2).u16(off); off += s.length * 2; });
    names.forEach(([, s]) => { for (const c of s) name.u16(c.charCodeAt(0)); });
    const tables = {
      'OS/2': W().u16(4).i16(1000).u16(400).u16(5).u16(0).many('i16', [650, 600, 0, 75, 650, 600, 0, 350, 50, 300]).i16(0).many('u8', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
        .many('u32', [1, 0, 0, 0]).many('u8', [76, 84, 79, 83]).u16(0x40).u16(0x20).u16(0xFFFF).i16(800).i16(-200).i16(0).u16(800).u16(200).u32(1).u32(0).i16(500).i16(700).u16(0).u16(0x20).u16(1),
      cmap: W().u16(0).u16(1).u16(3).u16(10).u32(12).u16(13).u16(0).u32(28).u32(0).u32(1).u32(0).u32(0x10FFFF).u32(1),
      glyf: W().i16(1).i16(100).i16(0).i16(900).i16(800).u16(3).u16(0).many('u8', [1, 1, 1, 1]).many('i16', [100, 0, 800, 0]).many('i16', [0, 800, 0, -800]).u16(0),
      head: W().u32(0x10000).u32(0x10000).u32(0).u32(0x5F0F3CF5).u16(0x000B).u16(1000).many('u32', [0, 0, 0, 0]).i16(100).i16(0).i16(900).i16(800).u16(0).u16(8).i16(2).i16(0).i16(0),
      hhea: W().u32(0x10000).i16(800).i16(-200).i16(0).u16(1000).i16(0).i16(100).i16(900).i16(1).i16(0).i16(0).many('i16', [0, 0, 0, 0]).i16(0).u16(2),
      hmtx: W().u16(1000).i16(0).u16(1000).i16(100),
      loca: W().u16(0).u16(0).u16(18),
      maxp: W().u32(0x10000).many('u16', [2, 4, 1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0]),
      name,
      post: W().u32(0x30000).u32(0).i16(-100).i16(50).many('u32', [0, 0, 0, 0, 0]),
    };
    const tags = Object.keys(tables).sort();
    const sum = (b) => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3])) >>> 0; return s; };
    const pad = (b) => { const c = b.slice(); while (c.length % 4) c.push(0); return c; };
    const head = W().u32(0x10000).u16(tags.length).u16(128).u16(3).u16(tags.length * 16 - 128);
    let at = 12 + 16 * tags.length;
    const body = [];
    let headAt = 0;
    tags.forEach((t) => {
      const b = tables[t].out();
      const p = pad(b);
      head.many('u8', [...t].map((c) => c.charCodeAt(0))).u32(sum(p)).u32(at).u32(b.length);
      if (t === 'head') headAt = at;
      body.push(...p);
      at += p.length;
    });
    const font = head.out().concat(body);
    const adj = (0xB1B0AFBA - sum(font)) >>> 0;
    [adj >>> 24, (adj >>> 16) & 255, (adj >>> 8) & 255, adj & 255].forEach((v, i) => { font[headAt + 8 + i] = v; });
    return new Uint8Array(font).buffer;
  }
  const probeReady = (async () => {
    try {
      const face = new FontFace('LiteOS Probe', probeFont());
      await face.load();
      document.fonts.add(face);
      probeSquare = ink('A', PROBE);
      if (!probeSquare) probeSquare = null;
    } catch (e) { probeSquare = null; }
  })();
  /** Whether a font is on this computer: a word in it doesn't come out as the probe's squares. */
  const present = (f) => probeSquare != null && ink('Rag', quoted(f) + ', ' + PROBE) !== ink('Rag', PROBE);
  /**
   * What a cell shows: a mark on a dotted circle, a space or an invisible character as its short code, and a
   * character no font here can draw as its code too, greyed (missing: true).
   */
  function glyph(cp, plain) {
    const cat = category(cp).code;
    if (cat === 'Zs' || cat === 'Zl' || cat === 'Zp' || cat === 'Cf' || cat === 'Cc') return { text: hex(cp), cls: ' code' };
    if (!hasGlyph(cp, plain)) return { text: hex(cp), cls: ' code nofont', missing: true };
    if (cat === 'Mn' || cat === 'Me' || cat === 'Mc') return { text: '◌' + String.fromCodePoint(cp), cls: '' };
    return { text: String.fromCodePoint(cp), cls: '' };
  }
  /** Blocks of scripts written right to left: their rows run from the right, as their readers expect. */
  const RTL = /^(Hebrew|Arabic.*|Syriac.*|Thaana|NKo|Samaritan|Mandaic|Adlam|Hanifi Rohingya|Mende Kikakui|Old South Arabian|Old North Arabian|Avestan|Imperial Aramaic|Inscriptional .*|Nabataean|Palmyrene|Hatran|Phoenician|Lydian|Manichaean|Psalter Pahlavi|Kharoshthi|Old Hungarian|Old Sogdian|Sogdian|Elymaic|Chorasmian|Yezidi|Old Uyghur|Cypriot Syllabary|Meroitic .*|Indic Siyaq Numbers|Ottoman Siyaq Numbers|Rumi Numeral Symbols)$/;
  const rtl = (bi) => RTL.test(st.blocks[bi][2]);

  /**
   * The emoji icons from the icon set (categories/symbolic/emoji-*), drawn as a mask in the text colour so they follow
   * the theme; the rest come from the shell's in-app icons.
   */
  const SET_ICONS = new URL('../../../icons/liteos/light/categories/symbolic/', CHARMAP_BASE).href;
  const EMOJI_ICONS = { smile: 'people', hand: 'body', paw: 'nature', food: 'food', travel: 'travel', ball: 'activities', bulb: 'objects', heart: 'symbols', flag: 'flags' };
  const pico = (n, s) => (EMOJI_ICONS[n] ? '<span class="cm-sico" aria-hidden="true" style="--ico:url(&quot;' + SET_ICONS + 'emoji-' + EMOJI_ICONS[n] + '-symbolic.svg&quot;);width:' + (s || 16) + 'px;height:' + (s || 16) + 'px"></span>' : ico(n, s));
  const CAT_ICONS = ['smile', 'hand', 'paw', 'food', 'travel', 'ball', 'bulb', 'heart', 'flag'];
  /** Skin tones: none (the yellow of the emoji as they come), then Unicode's five. */
  const TONES = [
    { label: 'No skin tone', colour: '#F5C83D', cp: '' },
    { label: 'Light skin tone', colour: '#F7DECE', cp: '\u{1F3FB}' },
    { label: 'Medium-light skin tone', colour: '#E0BB95', cp: '\u{1F3FC}' },
    { label: 'Medium skin tone', colour: '#BF8F68', cp: '\u{1F3FD}' },
    { label: 'Medium-dark skin tone', colour: '#9B643D', cp: '\u{1F3FE}' },
    { label: 'Dark skin tone', colour: '#594539', cp: '\u{1F3FF}' },
  ];
  /** Common fonts looked for on this computer, before the browser is asked for them all. */
  const COMMON_FONTS = ['Arial', 'Arial Black', 'Bahnschrift', 'Calibri', 'Cambria', 'Candara', 'Cantarell', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel', 'Courier New', 'DejaVu Sans', 'DejaVu Sans Mono', 'DejaVu Serif', 'Franklin Gothic Medium', 'Gabriola', 'Georgia', 'Helvetica', 'Impact', 'Liberation Mono', 'Liberation Sans', 'Liberation Serif', 'Lucida Console', 'Lucida Sans Unicode', 'Menlo', 'Monaco', 'Noto Sans', 'Noto Serif', 'Palatino Linotype', 'Segoe Print', 'Segoe Script', 'Segoe UI', 'Segoe UI Emoji', 'Segoe UI Historic', 'Segoe UI Symbol', 'Sitka Text', 'Sylfaen', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Ubuntu', 'Verdana'];
  const utf8 = (cp) => [...new TextEncoder().encode(String.fromCodePoint(cp))].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
  const utf16 = (cp) => { const s = String.fromCodePoint(cp); return [...Array(s.length)].map((_, i) => s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join(' '); };
  /** Windows' Alt+0nnn: the characters of code page 1252 above ASCII, shown only on Windows. */
  const CP1252 = { 0x20AC: 128, 0x201A: 130, 0x0192: 131, 0x201E: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135, 0x02C6: 136, 0x2030: 137, 0x0160: 138, 0x2039: 139, 0x0152: 140, 0x017D: 142, 0x2018: 145, 0x2019: 146, 0x201C: 147, 0x201D: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x02DC: 152, 0x2122: 153, 0x0161: 154, 0x203A: 155, 0x0153: 156, 0x017E: 158, 0x0178: 159 };
  const onWindows = /win/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
  function altCode(cp) {
    if (!onWindows) return '';
    const b = cp >= 0xA0 && cp <= 0xFF ? cp : CP1252[cp];
    return b ? 'Alt+0' + b : '';
  }

  /*
  |--------------------------------------------------------------------------
  | Blocks and the characters in them
  |--------------------------------------------------------------------------
  */
  function blockIndexOfCp(cp) {
    let lo = 0, hi = st.blocks.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const b = st.blocks[mid];
      if (cp < b[0]) hi = mid - 1; else if (cp > b[1]) lo = mid + 1; else return mid;
    }
    return -1;
  }
  const blockOf = (cp) => st.blocks[blockIndexOfCp(cp)] || null;
  /** The index of a character in the sheet, or -1 (unassigned, or in a block not shown). */
  function indexOf(cp) {
    const bi = blockIndexOfCp(cp);
    if (bi < 0) return -1;
    const a = st.starts[bi];
    const b = bi + 1 < st.starts.length ? st.starts[bi + 1] : st.cps.length;
    let lo = a, hi = b - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (st.cps[mid] === cp) return mid;
      if (st.cps[mid] < cp) lo = mid + 1; else hi = mid - 1;
    }
    return -1;
  }
  function buildChars() {
    let n = 0;
    st.blocks.forEach((b) => b[3].forEach(([a, z]) => { n += z - a + 1; }));
    st.cps = new Int32Array(n);
    let i = 0;
    st.starts = st.blocks.map((b) => {
      const at = i;
      b[3].forEach(([a, z]) => { for (let c = a; c <= z; c++) st.cps[i++] = c; });
      return at;
    });
  }

  /*
  |--------------------------------------------------------------------------
  | The grid: rows laid out for the width, only those in view drawn
  |--------------------------------------------------------------------------
  */
  const grid = $('#grid');
  function layout() {
    const w = grid.clientWidth - 24;
    st.cols = Math.max(4, Math.floor(w / CELL));
    const rows = [];
    let y = 0;
    st.blocks.forEach((b, bi) => {
      rows.push({ y, h: HEAD, block: bi, head: true });
      y += HEAD;
      const from = st.starts[bi];
      const count = (bi + 1 < st.starts.length ? st.starts[bi + 1] : st.cps.length) - from;
      for (let k = 0; k < count; k += st.cols) {
        rows.push({ y, h: CELL, block: bi, from: from + k, n: Math.min(st.cols, count - k) });
        y += CELL;
      }
    });
    st.rows = rows;
    st.total = y + 12;
    $('#spacer').style.height = st.total + 'px';
  }
  function rowAtY(y) {
    let lo = 0, hi = st.rows.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (st.rows[mid].y <= y) lo = mid; else hi = mid - 1;
    }
    return lo;
  }
  /** The row holding the character at index i. */
  function rowOfIndex(i) {
    let lo = 0, hi = st.rows.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      const r = st.rows[mid];
      const at = r.head ? st.starts[r.block] : r.from;
      if (at <= i) lo = mid; else hi = mid - 1;
    }
    while (st.rows[lo].head && lo + 1 < st.rows.length) lo++;
    return lo;
  }
  let drawn = '';
  function draw(force) {
    if (!st.rows.length) return;
    const top = grid.scrollTop;
    const a = Math.max(0, rowAtY(top) - 4);
    const b = Math.min(st.rows.length - 1, rowAtY(top + grid.clientHeight) + 4);
    const sig = a + ':' + b + ':' + st.sel + ':' + st.cols;
    if (!force && sig === drawn) return;
    drawn = sig;
    let h = '';
    for (let r = a; r <= b; r++) {
      const row = st.rows[r];
      if (row.head) {
        const bl = st.blocks[row.block];
        h += '<div class="cm-bh" style="top:' + row.y + 'px" role="row"><div class="cm-ch-t"><b>' + esc(bl[2]) + '</b><span>' + uplus(bl[0]) + ' to ' + uplus(bl[1]) + '</span></div></div>';
        continue;
      }
      h += '<div class="cm-row' + (rtl(row.block) ? ' rtl' : '') + '" style="top:' + row.y + 'px" role="row">';
      for (let k = 0; k < row.n; k++) {
        const cp = st.cps[row.from + k];
        const g = glyph(cp);
        const on = cp === st.sel;
        h += '<span class="cm-c' + g.cls + (on ? ' on' : '') + '" role="gridcell" data-cp="' + cp + '" aria-selected="' + on + '"' + (on ? ' id="cmSel"' : '') + (g.missing ? ' title="No font on this computer has this character"' : '') + '>' + esc(g.text) + '</span>';
      }
      h += '</div>';
    }
    const sp = $('#spacer');
    sp.innerHTML = h;
    if (st.sel != null) grid.setAttribute('aria-activedescendant', 'cmSel');
    const tr = st.rows[rowAtY(top + 8)];
    markBlock(tr.block);
    /** The bar names the block only once its own heading has scrolled away, so the name isn't there twice. */
    const head = st.rows[rowAtY(top)];
    $('#barTitle').style.visibility = head && head.head && head.y >= top - 2 ? 'hidden' : '';
  }
  grid.addEventListener('scroll', () => draw(false), { passive: true });
  new ResizeObserver(() => { if (!st.cps || grid.hidden) return; const keep = st.sel; layout(); if (keep != null) reveal(keep, false); draw(true); }).observe(grid);

  /** Scrolls so the character is in view (at the top of its block's rows when far away). */
  function reveal(cp, smooth) {
    const i = indexOf(cp);
    if (i < 0) return;
    const r = st.rows[rowOfIndex(i)];
    if (r.y < grid.scrollTop + HEAD || r.y + r.h > grid.scrollTop + grid.clientHeight) {
      grid.scrollTo({ top: Math.max(0, r.y - HEAD - CELL), behavior: smooth ? 'smooth' : 'auto' });
    }
  }
  function select(cp, opts) {
    const o = opts || {};
    st.sel = cp;
    if (o.reveal !== false) reveal(cp, !!o.smooth);
    draw(true);
    showDetail();
  }

  grid.addEventListener('click', (e) => { const c = e.target.closest('[data-cp]'); if (c) { select(+c.dataset.cp, { reveal: false }); grid.focus({ preventScroll: true }); } });
  grid.addEventListener('dblclick', (e) => { const c = e.target.closest('[data-cp]'); if (c) addChar(+c.dataset.cp); });
  grid.addEventListener('keydown', (e) => {
    if (st.sel == null) { if (/^Arrow|Home|End|Page/.test(e.key)) { e.preventDefault(); select(st.cps[0]); } return; }
    const i = indexOf(st.sel);
    const r = st.rows[rowOfIndex(i)];
    const col = i - r.from;
    let j = null;
    const back = rtl(r.block) ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') j = e.key === back ? i - 1 : i + 1;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      let ri = rowOfIndex(i) + (e.key === 'ArrowDown' ? 1 : -1);
      while (st.rows[ri] && st.rows[ri].head) ri += e.key === 'ArrowDown' ? 1 : -1;
      const nr = st.rows[ri];
      if (nr) j = nr.from + Math.min(col, nr.n - 1);
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      const y = r.y + (e.key === 'PageDown' ? 1 : -1) * (grid.clientHeight - CELL);
      let ri = rowAtY(Math.max(0, y));
      while (st.rows[ri] && st.rows[ri].head) ri++;
      const nr = st.rows[ri];
      if (nr) j = nr.from + Math.min(col, nr.n - 1);
    } else if (e.key === 'Home') j = e.ctrlKey ? 0 : r.from;
    else if (e.key === 'End') j = e.ctrlKey ? st.cps.length - 1 : r.from + r.n - 1;
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addChar(st.sel); return; }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { e.preventDefault(); copyCurrent(); return; }
    if (j == null) return;
    e.preventDefault();
    j = Math.max(0, Math.min(st.cps.length - 1, j));
    select(st.cps[j]);
  });

  /*
  |--------------------------------------------------------------------------
  | The blocks: the list at the side, or a flyout in a narrow window
  |--------------------------------------------------------------------------
  */
  function renderBlocks() {
    $('#blocks').innerHTML = st.blocks.map((b, i) => '<button type="button" class="cm-blk" data-b="' + i + '" title="' + esc(b[2] + ', ' + uplus(b[0]) + ' to ' + uplus(b[1])) + '">' + esc(b[2]) + '</button>').join('');
  }
  let shownBlock = -1;
  function markBlock(bi) {
    if (bi === shownBlock || st.view !== 'blocks') return;
    shownBlock = bi;
    $$('.cm-blk.on').forEach((x) => { x.classList.remove('on'); x.removeAttribute('aria-current'); });
    const b = $('.cm-blk[data-b="' + bi + '"]');
    if (b) {
      b.classList.add('on');
      b.setAttribute('aria-current', 'true');
      const nav = $('#blocks');
      if (b.offsetTop < nav.scrollTop || b.offsetTop + b.offsetHeight > nav.scrollTop + nav.clientHeight) nav.scrollTop = b.offsetTop - nav.clientHeight / 2;
    }
    $('#blockBtn').innerHTML = '<span>' + esc(st.blocks[bi] ? st.blocks[bi][2] : '') + '</span>' + ico('down', 12);
    const bl = st.blocks[bi];
    $('#barTitle').innerHTML = bl ? '<b>' + esc(bl[2]) + '</b><span>' + uplus(bl[0]) + ' to ' + uplus(bl[1]) + '</span>' : '';
  }
  function goBlock(bi) {
    if (st.query) closeSearch();
    if (st.view !== 'blocks') setView('blocks');
    const r = st.rows.findIndex((x) => x.head && x.block === bi);
    if (r >= 0) grid.scrollTop = st.rows[r].y;
    const first = st.cps[st.starts[bi]];
    select(first, { reveal: false });
  }
  $('#blocks').addEventListener('click', (e) => { const b = e.target.closest('[data-b]'); if (b) goBlock(+b.dataset.b); });
  let flyout = null;
  function closeFlyout() { if (flyout) { flyout.remove(); flyout = null; } }
  $('#blockBtn').addEventListener('click', (e) => {
    if (flyout) { closeFlyout(); return; }
    const r = e.currentTarget.getBoundingClientRect();
    flyout = document.createElement('div');
    flyout.className = 'cm-fly';
    flyout.setAttribute('role', 'listbox');
    flyout.setAttribute('aria-label', 'Blocks');
    flyout.innerHTML = placesHtml('option') + '<div class="cm-side-sec">Blocks</div>' +
      st.blocks.map((b, i) => '<button type="button" role="option" class="cm-blk' + (st.view === 'blocks' && i === shownBlock ? ' on' : '') + '" data-b="' + i + '">' + esc(b[2]) + '</button>').join('');
    flyout.style.left = r.left + 'px';
    flyout.style.top = (r.bottom + 4) + 'px';
    document.body.appendChild(flyout);
    const on = $('.on', flyout);
    if (on) flyout.scrollTop = on.offsetTop - 120;
    flyout.addEventListener('click', (ev) => {
      const p = ev.target.closest('[data-view]');
      if (p) { closeFlyout(); openPlace(p.dataset.view); return; }
      const b = ev.target.closest('[data-b]');
      if (b) { closeFlyout(); goBlock(+b.dataset.b); }
    });
  });
  document.addEventListener('pointerdown', (e) => {
    if (flyout && !flyout.contains(e.target) && !e.target.closest('#blockBtn')) closeFlyout();
    if (pop && !pop.el.contains(e.target) && !e.target.closest('#' + pop.from)) closePop();
  }, true);

  /*
  |--------------------------------------------------------------------------
  | Recent, Favourites and Emoji: the other sheet
  |--------------------------------------------------------------------------
  | One sheet of sections of characters as strings (an emoji with a skin tone, a flag or a family is several code
  | points): Recent and Favourites together, or the emoji in Unicode's groups. A click picks one, a double click or
  | Enter adds it, the arrows move by rows within and across the sections; favourites can be dragged into order.
  */
  const coll = $('#coll');
  const PLACES = [['recent', 'clock', 'Recent'], ['fav', 'star', 'Favourites'], ['emoji', 'smile', 'Emoji']];
  function placesHtml(role) {
    const list = st.file ? [['file', 'text', st.file.info.family || st.file.name]].concat(PLACES) : PLACES;
    return list.map(([v, i, label]) => '<button type="button"' + (role ? ' role="' + role + '"' : '') + ' class="cm-blk cm-place' + (st.view !== 'blocks' && st.place === v ? ' on' : '') + '" data-view="' + v + '"><span class="cm-pico">' + pico(i, 16) + '</span><span>' + esc(label) + '</span></button>').join('');
  }
  const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const cpsOf = (t) => [...t].map((c) => c.codePointAt(0));
  function loadEmoji() {
    if (!st.emojiLoading) {
      st.emojiLoading = fetch(CHARMAP_BASE + 'data/emoji.json').then((r) => { if (!r.ok) throw new Error('emoji'); return r.json(); }).then((d) => {
        st.emoji = d.groups;
        const by = new Map();
        d.groups.forEach(([g, list]) => list.forEach(([t, n, toned]) => {
          by.set(t, { n: capital(n), g });
          if (toned) TONES.forEach((x, k) => { if (k) by.set(toned.replace(/\u{1F3FB}/gu, x.cp), { n: capital(n) + ': ' + x.label.toLowerCase(), g }); });
        }));
        st.emojiBy = by;
      }).catch(() => { st.emojiLoading = null; });
    }
    return st.emojiLoading;
  }
  function emojiItem([t, n, toned], g) {
    if (toned && st.tone) return { t: toned.replace(/\u{1F3FB}/gu, TONES[st.tone].cp), n: capital(n) + ': ' + TONES[st.tone].label.toLowerCase(), g };
    return { t, n: capital(n), g };
  }
  /**
   * What a cell of the other sheet shows: one code point as in the grid, a sequence as it is. Emoji are drawn in the
   * emoji fonts whatever font is picked, so they are checked against the system's fonts.
   */
  function cellGlyph(t) {
    const core = cpsOf(t).filter((c) => c !== 0xFE0F);
    if (core.length !== 1) return { text: t, cls: '' };
    if (st.view === 'file' && !st.query) {
      const cat = category(core[0]).code;
      if (/^(Zs|Zl|Zp|Cf|Cc)$/.test(cat)) return { text: hex(core[0]), cls: ' code' };
      return { text: /^M/.test(cat) ? '◌' + t : t, cls: '' };
    }
    const g = glyph(core[0], !!(st.emojiBy && st.emojiBy.has(t)));
    return g.cls || g.text.charAt(0) === '◌' ? g : { text: t, cls: '' };
  }
  function sections() {
    if (st.view === 'file') return fileSections();
    if (st.view === 'emoji') return (st.emoji || []).map(([g, list]) => ({ title: g, items: list.map((e) => emojiItem(e, g)) }));
    const item = (t) => ({ t });
    return [
      { title: 'Recent', clear: 'recent', items: st.recent.map(item), empty: 'The characters you copy or add show here.' },
      { title: 'Favourites', note: st.favs.length > 1 ? 'Drag to put them in order' : '', items: st.favs.map(item), fav: true, empty: 'Star a character to keep it here.' },
    ];
  }
  function renderColl(keep) {
    const was = keep && st.items[st.isel] ? st.items[st.isel].t : null;
    const old = st.isel;
    st.items = [];
    st.secs = [];
    let h = st.view === 'file' ? specimenHtml() : '';
    sections().forEach((s, si) => {
      h += '<div class="cm-ch' + (s.note ? ' two' : '') + '" id="cmSec' + si + '"><div class="cm-ch-t"><b>' + esc(s.title) + '</b>' + (s.note ? '<span>' + esc(s.note) + '</span>' : '') + '</div>' +
        (s.clear && s.items.length ? '<button type="button" class="btn cm-chbtn" data-clear="' + s.clear + '">Clear</button>' : '') + '</div>';
      st.secs.push({ from: st.items.length, n: s.items.length });
      if (!s.items.length) { h += '<div class="cm-cempty">' + esc(s.empty) + '</div>'; return; }
      h += '<div class="cm-cg' + (s.fav ? ' fav' : '') + '" role="row"' + (s.items.length > 200 ? ' style="content-visibility:auto;contain-intrinsic-size:auto ' + Math.ceil(s.items.length / 10) * CELL + 'px"' : '') + '>';
      s.items.forEach((it) => {
        const i = st.items.length;
        st.items.push(it);
        const g = cellGlyph(it.t);
        const emo = !g.cls && st.emojiBy && st.emojiBy.has(it.t) ? ' emo' : '';
        h += '<span class="cm-c' + g.cls + emo + '" role="gridcell" data-i="' + i + '"' + (s.fav ? ' draggable="true"' : '') + (g.missing ? ' title="No font on this computer has this character"' : '') + '>' + esc(g.text) + '</span>';
      });
      h += '</div>';
    });
    coll.innerHTML = h;
    let i = was != null ? st.items.findIndex((x) => x.t === was) : -1;
    if (i < 0 && keep && old >= 0) i = Math.min(old, st.items.length - 1);
    pickItem(i, false);
  }
  function pickItem(i, scroll) {
    const old = $('#cmPick', coll);
    if (old) { old.classList.remove('on'); old.removeAttribute('id'); old.setAttribute('aria-selected', 'false'); }
    st.isel = i;
    const el = i >= 0 ? coll.querySelector('[data-i="' + i + '"]') : null;
    if (el) {
      el.classList.add('on');
      el.id = 'cmPick';
      el.setAttribute('aria-selected', 'true');
      coll.setAttribute('aria-activedescendant', 'cmPick');
      if (scroll) el.scrollIntoView({ block: 'nearest' });
    } else coll.removeAttribute('aria-activedescendant');
    showDetail();
  }
  async function setView(v, sec) {
    if (st.query) closeSearch();
    st.view = v;
    $('#app').dataset.view = v;
    grid.hidden = v !== 'blocks';
    coll.hidden = v === 'blocks';
    $('#cats').hidden = v !== 'emoji';
    $('#toneBtn').hidden = v !== 'emoji';
    $('#fontBtn').hidden = v === 'emoji' || v === 'file';
    /** A font file's own view draws in that font; elsewhere the font picked. */
    $('#app').style.setProperty('--cm-fonts', v === 'file' && st.file ? quoted(st.file.family) + ', ' + FONTS : fontsFor(st.font));
    $('#places').innerHTML = placesHtml();
    if (v === 'blocks') {
      st.place = '';
      $('#places').innerHTML = placesHtml();
      shownBlock = -1;
      draw(true);
      showDetail();
      grid.focus({ preventScroll: true });
      return;
    }
    $$('.cm-blk.on', $('#blocks')).forEach((x) => { x.classList.remove('on'); x.removeAttribute('aria-current'); });
    shownBlock = -1;
    const label = v === 'file' && st.file ? st.file.info.family || st.file.name : (PLACES.find((p) => p[0] === st.place) || PLACES[0])[2];
    $('#blockBtn').innerHTML = '<span>' + esc(label) + '</span>' + ico('down', 12);
    $('#barTitle').innerHTML = v === 'emoji' ? '' : v === 'file' ? '<b>' + esc(st.file.name) + '</b><span>' + esc(st.file.path.slice(0, -st.file.name.length - 1) || '/') + '</span>' : '<b>Recent and favourites</b>';
    $('#barTitle').style.visibility = '';
    coll.innerHTML = '<div class="cm-cempty">Loading…</div>';
    await loadEmoji();
    if (st.view !== v) return;
    if (v === 'emoji') paintCats();
    renderColl(false);
    const head = $('#cmSec' + (sec || 0), coll);
    coll.scrollTop = head && sec ? head.offsetTop - 4 : 0;
    const s = st.secs[sec || 0];
    let first = s && s.n ? s.from : st.items.length ? 0 : -1;
    /** A font file starts on its first character that shows (not the space). */
    if (v === 'file') { const k = st.items.findIndex((x) => !cellGlyph(x.t).cls); if (k >= 0) first = k; }
    pickItem(first, false);
    coll.focus({ preventScroll: true });
  }
  function openPlace(p) {
    st.place = p;
    if (p === 'file') setView('file', 0);
    else if (p === 'emoji') setView('emoji', 0);
    else setView('mine', p === 'fav' ? 1 : 0);
  }
  $('#places').addEventListener('click', (e) => { const p = e.target.closest('[data-view]'); if (p) openPlace(p.dataset.view); });

  coll.addEventListener('click', (e) => {
    const c = e.target.closest('[data-clear]');
    if (c) { st.recent = []; saveSoon(); renderColl(true); return; }
    const cell = e.target.closest('[data-i]');
    if (cell) { pickItem(+cell.dataset.i, false); coll.focus({ preventScroll: true }); }
  });
  coll.addEventListener('dblclick', (e) => { const cell = e.target.closest('[data-i]'); if (cell) addText(st.items[+cell.dataset.i].t); });
  coll.addEventListener('contextmenu', (e) => {
    const cell = e.target.closest('[data-i]');
    if (!cell) return;
    e.preventDefault();
    pickItem(+cell.dataset.i, false);
    cellMenu(st.items[st.isel].t, { x: e.clientX, y: e.clientY });
  });
  grid.addEventListener('contextmenu', (e) => {
    const cell = e.target.closest('[data-cp]');
    if (!cell) return;
    e.preventDefault();
    select(+cell.dataset.cp, { reveal: false });
    cellMenu(String.fromCodePoint(+cell.dataset.cp), { x: e.clientX, y: e.clientY });
  });
  function cellMenu(t, at) {
    const fav = st.favs.includes(t);
    OS.menu([
      { label: 'Copy', key: 'Ctrl+C', icon: 'copy', action: copyCurrent },
      { label: 'Add to characters to copy', key: 'Enter', icon: 'plus', action: () => addText(t) },
      'sep',
      { label: fav ? 'Remove from favourites' : 'Add to favourites', icon: 'star', action: () => toggleFav(t) },
    ], at);
  }
  /** The arrows: by one along the sheet, by rows within a section and on into the next or the last. */
  coll.addEventListener('keydown', (e) => {
    const n = st.items.length;
    if (!n || e.target.closest('input, textarea, button')) return;
    let i = st.isel < 0 ? 0 : st.isel;
    const si = st.secs.findIndex((s) => i >= s.from && i < s.from + s.n);
    const s = st.secs[si];
    const cols = Math.max(1, Math.floor((coll.clientWidth - 24) / CELL));
    const col = (i - s.from) % cols;
    const row = Math.floor((i - s.from) / cols);
    const lastRow = Math.floor((s.n - 1) / cols);
    let j = null;
    if (e.key === 'ArrowRight') j = i + 1;
    else if (e.key === 'ArrowLeft') j = i - 1;
    else if (e.key === 'ArrowDown') {
      if (row < lastRow) j = Math.min(i + cols, s.from + s.n - 1);
      else { const nx = st.secs.slice(si + 1).find((x) => x.n); if (nx) j = nx.from + Math.min(col, nx.n - 1); }
    } else if (e.key === 'ArrowUp') {
      if (row > 0) j = i - cols;
      else { const pv = st.secs.slice(0, si).reverse().find((x) => x.n); if (pv) j = pv.from + Math.min(Math.floor((pv.n - 1) / cols) * cols + col, pv.n - 1); }
    } else if (e.key === 'Home') j = e.ctrlKey ? 0 : s.from + row * cols;
    else if (e.key === 'End') j = e.ctrlKey ? n - 1 : Math.min(s.from + row * cols + cols - 1, s.from + s.n - 1);
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addText(st.items[i].t); return; }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { e.preventDefault(); copyCurrent(); return; }
    else if (e.key === 'Delete' && st.view === 'mine') { e.preventDefault(); const t = st.items[i].t; if (si === 1) toggleFav(t); else { st.recent = st.recent.filter((x) => x !== t); saveSoon(); renderColl(true); } return; }
    if (j == null) return;
    e.preventDefault();
    pickItem(Math.max(0, Math.min(n - 1, j)), true);
  });
  /** Favourites in the order the user drags them to. */
  let dragFrom = -1;
  coll.addEventListener('dragstart', (e) => {
    const cell = e.target.closest('.fav [data-i]');
    if (!cell) { e.preventDefault(); return; }
    dragFrom = st.favs.indexOf(st.items[+cell.dataset.i].t);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', st.items[+cell.dataset.i].t);
  });
  coll.addEventListener('dragover', (e) => { if (dragFrom >= 0 && e.target.closest('.fav')) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } });
  coll.addEventListener('drop', (e) => {
    const cell = e.target.closest('.fav [data-i]');
    if (dragFrom < 0 || !e.target.closest('.fav')) return;
    e.preventDefault();
    const t = st.favs[dragFrom];
    const to = cell ? st.favs.indexOf(st.items[+cell.dataset.i].t) : st.favs.length - 1;
    st.favs.splice(dragFrom, 1);
    st.favs.splice(to, 0, t);
    dragFrom = -1;
    saveSoon();
    renderColl(false);
    pickItem(st.items.findIndex((x) => x.t === t), false);
  });
  coll.addEventListener('dragend', () => { dragFrom = -1; });

  /** The emoji categories on the bar: a click goes to the group, the one in view is marked. */
  function paintCats() {
    $('#cats').innerHTML = (st.emoji || []).map(([g], i) => '<button type="button" class="icon-btn cm-cat" data-sec="' + i + '" aria-label="' + esc(g) + '" title="' + esc(g) + '">' + pico(CAT_ICONS[i] || 'smile', 16) + '</button>').join('');
    markCat();
  }
  function markCat() {
    if (st.view !== 'emoji') return;
    const top = coll.scrollTop + 8;
    let on = 0;
    $$('.cm-ch', coll).forEach((h, i) => { if (h.offsetTop <= top) on = i; });
    $$('.cm-cat').forEach((b, i) => b.classList.toggle('on', i === on));
  }
  $('#cats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sec]');
    if (!b) return;
    const head = $('#cmSec' + b.dataset.sec, coll);
    if (head) coll.scrollTop = head.offsetTop - 4;
    const s = st.secs[+b.dataset.sec];
    if (s && s.n) pickItem(s.from, false);
  });
  coll.addEventListener('scroll', markCat, { passive: true });

  /*
  |--------------------------------------------------------------------------
  | Flyouts on the bar: the skin tone and the font
  |--------------------------------------------------------------------------
  */
  let pop = null;
  function closePop() { if (pop) { pop.el.remove(); pop = null; } }
  function openPop(from, html, cls) {
    closePop();
    const btn = $('#' + from);
    const r = btn.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'cm-fly ' + (cls || '');
    el.innerHTML = html;
    document.body.appendChild(el);
    el.style.top = (r.bottom + 4) + 'px';
    el.style.left = Math.max(8, Math.min(r.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 8)) + 'px';
    pop = { el, from };
    return el;
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop) { closePop(); } });
  function paintTone() {
    const t = TONES[st.tone] || TONES[0];
    $('#toneBtn').innerHTML = '<span class="cm-swatch" style="background:' + t.colour + '"></span>' + ico('down', 12);
    $('#toneBtn').title = 'Skin tone: ' + t.label.replace(/ skin tone$/, '').toLowerCase();
  }
  $('#toneBtn').addEventListener('click', () => {
    if (pop && pop.from === 'toneBtn') { closePop(); return; }
    const el = openPop('toneBtn', TONES.map((t, k) => '<button type="button" role="option" class="cm-tone' + (k === st.tone ? ' on' : '') + '" data-tone="' + k + '" aria-label="' + esc(t.label) + '" title="' + esc(t.label) + '"><span class="cm-swatch" style="background:' + t.colour + '"></span></button>').join(''), 'cm-tones');
    el.setAttribute('role', 'listbox');
    el.setAttribute('aria-label', 'Skin tone');
    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-tone]');
      if (!b) return;
      st.tone = +b.dataset.tone;
      closePop();
      paintTone();
      saveSoon();
      const keepAt = st.isel;
      renderColl(false);
      pickItem(keepAt, false);
    });
  });
  function paintFont() {
    $('#fontBtn').innerHTML = '<span style="font-family:' + esc(fontsFor(st.font)) + '">' + esc(st.font || 'System default') + '</span>' + ico('down', 12);
  }
  function applyFont() {
    $('#app').style.setProperty('--cm-fonts', fontsFor(st.font));
    drawable.clear();
    paintFont();
    if (st.view === 'blocks') draw(true); else renderColl(true);
    if (st.query) paintResults(st.results, true);
    showDetail();
  }
  /** The fonts on this computer, from the browser (Chromium asks the user once), as family names. */
  async function loadLocalFonts(asked) {
    try {
      const list = await window.queryLocalFonts();
      st.localFonts = [...new Set(list.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
    } catch (e) {
      if (asked) OS.notify('The browser didn’t list the fonts on this computer.', { type: 'error', title: 'Couldn’t list the fonts' });
    }
  }
  let common = null;
  $('#fontBtn').addEventListener('click', async () => {
    if (pop && pop.from === 'fontBtn') { closePop(); return; }
    await probeReady;
    await refreshInstalled();
    if (!common) common = COMMON_FONTS.filter(present);
    const list = st.localFonts || common;
    const inst = [...new Set(st.installed.map((x) => x.family))].sort((a, b) => a.localeCompare(b));
    const row = (f) => '<button type="button" role="option" class="cm-blk cm-font' + (f === st.font ? ' on' : '') + '" data-font="' + esc(f) + '" style="font-family:' + esc(fontsFor(f)) + '">' + (f === st.font ? ico('check', 14) : '<span class="cm-fcheck"></span>') + '<span>' + esc(f || 'System default') + '</span></button>';
    const el = openPop('fontBtn',
      (list.length > 12 ? '<label class="cm-search cm-ffind">' + ico('search', 14) + '<input type="search" placeholder="Find a font" aria-label="Find a font" autocomplete="off" spellcheck="false"></label>' : '') +
      '<div class="cm-flist" role="listbox" aria-label="Fonts">' + row('') + (inst.length ? '<div class="cm-side-sec">Installed</div>' + inst.map(row).join('') : '') + '<div class="cm-side-sec">' + (st.localFonts ? 'On this computer' : 'Fonts') + '</div>' + list.map(row).join('') + '</div>' +
      (!st.localFonts && 'queryLocalFonts' in window ? '<button type="button" class="cm-blk cm-fall" data-all="1">' + ico('desktop', 14) + '<span>Show all the fonts on this computer</span></button>' : ''),
      'cm-fonts');
    const find = $('input', el);
    if (find) {
      find.focus();
      find.addEventListener('input', () => { const q = find.value.trim().toLowerCase(); $$('[data-font]', el).forEach((b) => { b.hidden = !!q && !!b.dataset.font && !b.dataset.font.toLowerCase().includes(q); }); });
    }
    const on = $('.cm-font.on', el);
    if (on) on.scrollIntoView({ block: 'nearest' });
    el.addEventListener('click', async (ev) => {
      if (ev.target.closest('[data-all]')) { closePop(); await loadLocalFonts(true); if (st.localFonts) $('#fontBtn').click(); return; }
      const b = ev.target.closest('[data-font]');
      if (!b) return;
      st.font = b.dataset.font;
      closePop();
      saveSoon();
      /** An installed font is fetched the first time it's used: before its characters are checked. */
      if (st.font) { try { await document.fonts.load('26px ' + quoted(st.font)); } catch (er) { /* drawn in another font */ } }
      applyFont();
    });
  });

  /*
  |--------------------------------------------------------------------------
  | A font file: its sample, what it says about itself, its characters, and installing it
  |--------------------------------------------------------------------------
  | Opened from Files (or File > Open font file): fontinfo.js reads its tables, the browser draws it as a web font of
  | its own, and the sheet shows a sample at six sizes, its details and the characters it has, by block. Installing
  | copies it to /.apps/fonts/ and lists it in fonts.json, which every LiteOS frame reads (OS.fonts in sdk.js).
  */
  const FONT_EXT = /\.(ttf|otf|woff2?)$/i;
  const FONTS_DIR = '/.apps/fonts';
  const SIZES = [12, 18, 24, 36, 48, 72];
  const PANGRAM = 'The quick brown fox jumps over the lazy dog';
  let fileSeq = 0;
  st.installed = [];
  async function refreshInstalled() {
    try { st.installed = (await OS.fonts.list()) || []; } catch (e) { st.installed = []; }
  }
  const has = (cp) => !!(st.file && st.file.info.ranges.some(([a, z]) => cp >= a && cp <= z));
  /** A sample in the font's own script when it hasn't the Latin letters: the first letters it has. */
  function defaultSample() {
    if ([...'Thequickbrownfx'].every((c) => has(c.codePointAt(0)))) return PANGRAM;
    const out = [];
    for (const [a, z] of st.file.info.ranges) {
      for (let c = Math.max(a, 0x21); c <= z && out.length < 32; c++) if (/\p{L}|\p{N}|\p{S}/u.test(String.fromCodePoint(c))) out.push(String.fromCodePoint(c));
      if (out.length >= 32) break;
    }
    return out.join('');
  }
  async function openFontFile(path) {
    const name = String(path).split('/').pop();
    try {
      const blob = await OS.fs.readBlob(path);
      if (blob.size > 40 * 1024 * 1024) throw new Error('The font file is too big to open here (over 40 MB).');
      const buf = await blob.arrayBuffer();
      const info = await window.LOS_fontInfo(buf, CHARMAP_BASE + 'vendor/brotli-decode.min.js');
      const family = 'LiteOS File ' + (++fileSeq);
      const face = new FontFace(family, buf);
      try { await face.load(); } catch (e) { throw new Error('This browser can’t draw this font.'); }
      document.fonts.add(face);
      if (st.file && st.file.face) document.fonts.delete(st.file.face);
      st.file = { path, name, buf, info, family, face, sample: '' };
      st.file.sample = defaultSample();
      await refreshInstalled();
      st.place = 'file';
      await setView('file', 0);
    } catch (e) {
      OS.notify((e && e.message) || 'The font couldn’t be read.', { type: 'error', title: 'Couldn’t open “' + name + '”' });
    }
  }
  async function pickFontFile() {
    const path = await OS.dialog.open({ title: 'Open a font', accept: ['ttf', 'otf', 'woff', 'woff2'] });
    if (path) openFontFile(path);
  }
  /** Its characters by block (and the private use areas, where icon fonts keep theirs), as the sheet's sections. */
  function fileSections() {
    const f = st.file;
    if (!f) return [];
    const fr = f.info.ranges;
    const out = [];
    let j = 0;
    st.blocks.forEach((b) => {
      const items = [];
      b[3].forEach(([a, z]) => {
        while (j < fr.length && fr[j][1] < a) j++;
        for (let k = j; k < fr.length && fr[k][0] <= z; k++) {
          for (let c = Math.max(a, fr[k][0]); c <= Math.min(z, fr[k][1]); c++) items.push({ t: String.fromCodePoint(c) });
        }
      });
      if (items.length) out.push({ title: b[2], items });
    });
    const pua = [];
    fr.forEach(([a, z]) => {
      for (const [p, q] of [[0xE000, 0xF8FF], [0xF0000, 0xFFFFD], [0x100000, 0x10FFFD]]) {
        for (let c = Math.max(a, p); c <= Math.min(z, q) && pua.length < 6000; c++) pua.push({ t: String.fromCodePoint(c) });
      }
    });
    if (pua.length) out.push({ title: 'Private use', note: 'Characters with no meaning in Unicode, often icons', items: pua });
    if (!out.length) out.push({ title: 'Characters', items: [], empty: 'The font doesn’t say which characters it has.' });
    return out;
  }
  function installedEntry() {
    const f = st.file;
    if (!f) return null;
    const style = f.info.style || 'Regular';
    return st.installed.find((x) => x.family === (f.info.family || f.name) && (x.style || 'Regular') === style) || null;
  }
  function specimenHtml() {
    const f = st.file, i = f.info;
    const count = i.ranges.reduce((n, [a, z]) => n + z - a + 1, 0);
    const inst = installedEntry();
    const fact = (k, v) => (v ? '<button type="button" class="cm-code" data-copy="' + esc(v) + '" title="Copy ' + esc(k.toLowerCase()) + '"><span class="cm-ck">' + k + '</span><span class="cm-cv cm-fv">' + esc(v) + '</span><span class="cm-ci" aria-hidden="true">' + ico('copy', 13) + '</span></button>' : '');
    const ff = quoted(f.family);
    return '<section class="cm-spec" aria-label="' + esc(i.family || f.name) + '">' +
      '<div class="cm-spec-head"><div class="cm-spec-title"><div class="cm-spec-name" style="font-family:' + esc(ff) + ', ' + esc(FONTS) + '">' + esc(i.family || f.name.replace(FONT_EXT, '')) + '</div>' +
      '<div class="cm-sub">' + esc([i.style || 'Regular', i.format, count.toLocaleString() + (count === 1 ? ' character' : ' characters')].join(' · ')) + '</div></div>' +
      (inst ? '<span class="cm-spec-ok">' + ico('check', 14) + '<span>Installed</span></span><button type="button" class="btn" data-font-act="uninstall">Uninstall</button>'
        : '<button type="button" class="btn btn-primary" data-font-act="install">Install</button>') + '</div>' +
      '<input class="input cm-sample" type="text" value="' + esc(f.sample) + '" aria-label="Sample text" spellcheck="false" style="font-family:' + esc(ff) + ', ' + esc(FONTS) + '">' +
      '<div class="cm-sizes">' + SIZES.map((z) => '<div class="cm-size"><span class="cm-size-n">' + z + '</span><div class="cm-size-t" style="font-size:' + z + 'px;font-family:' + esc(ff) + ', ' + esc(FONTS) + '">' + esc(f.sample) + '</div></div>').join('') + '</div>' +
      '<div class="cm-codes cm-facts"><div class="cm-sec">About the font</div>' + fact('Full name', i.full) + fact('Version', i.version) + fact('Designer', i.designer) + fact('Designer’s site', i.designerUrl) +
      fact('Maker', i.vendor) + fact('Maker’s site', i.vendorUrl) + fact('Description', i.description) + fact('Copyright', i.copyright) + fact('Trademark', i.trademark) +
      fact('Licence', i.license) + fact('Licence link', i.licenseUrl) + fact('Glyphs', i.glyphs ? i.glyphs.toLocaleString() : '') + fact('File', f.path) + '</div>' +
      '</section>';
  }
  coll.addEventListener('input', (e) => {
    if (!e.target.classList.contains('cm-sample') || !st.file) return;
    st.file.sample = e.target.value;
    $$('.cm-size-t', coll).forEach((el) => { el.textContent = e.target.value; });
  });
  coll.addEventListener('click', (e) => {
    const c = e.target.closest('.cm-facts [data-copy]');
    if (c) { copyText(c.dataset.copy, 'Copied'); return; }
    const a = e.target.closest('[data-font-act]');
    if (a) { if (a.dataset.fontAct === 'install') installFont(); else uninstallFont(); }
  });
  const fontFileName = (n) => n.replace(/[^\w.\- ]+/g, '_').slice(0, 120);
  async function writeFontList(list) {
    await OS.fs.write(FONTS_DIR + '/fonts.json', JSON.stringify(list, null, 1));
    await OS.fonts.changed();
    await refreshInstalled();
  }
  async function installFont() {
    const f = st.file, i = f.info;
    const family = i.family || f.name.replace(FONT_EXT, '');
    const style = i.style || 'Regular';
    const file = fontFileName(f.name);
    try {
      for (const d of ['/.apps', FONTS_DIR]) { try { await OS.fs.mkdir(d); } catch (e) { /* there */ } }
      await OS.fs.writeBase64(FONTS_DIR + '/' + file, await OS.util.toBase64(new Blob([f.buf])));
      const now = await OS.fonts.list();
      const old = now.filter((x) => x.file !== file && x.family === family && (x.style || 'Regular') === style);
      const list = now.filter((x) => x.file !== file && !old.includes(x)).concat([{ family, style, weight: i.weight, italic: i.italic, file }]);
      await writeFontList(list);
      for (const o of old) { try { await OS.fs.remove(FONTS_DIR + '/' + o.file); } catch (e) { /* gone */ } }
      OS.notify(family + ' ' + style + ' is installed. Text set in it now shows in every app.', { title: 'Font installed' });
    } catch (e) {
      OS.notify((e && e.message) || 'The font couldn’t be copied to your drive.', { type: 'error', title: 'Couldn’t install the font' });
    }
    renderColl(true);
  }
  async function uninstallFont() {
    const inst = installedEntry();
    if (!inst) return;
    const ok = await OS.dialog.confirm({ title: 'Uninstall ' + inst.family + ' ' + (inst.style || 'Regular') + '?', message: 'Text set in it will show in another font. The file goes to Trash.', okLabel: 'Uninstall', danger: true });
    if (!ok) return;
    try {
      await writeFontList((await OS.fonts.list()).filter((x) => x !== inst && x.file !== inst.file));
      try { await OS.fs.remove(FONTS_DIR + '/' + inst.file); } catch (e) { /* gone */ }
      OS.notify(inst.family + ' ' + (inst.style || 'Regular') + ' is uninstalled.', { title: 'Font uninstalled' });
    } catch (e) {
      OS.notify((e && e.message) || 'The font list couldn’t be saved.', { type: 'error', title: 'Couldn’t uninstall the font' });
    }
    renderColl(true);
  }

  /*
  |--------------------------------------------------------------------------
  | Details of the character picked
  |--------------------------------------------------------------------------
  */
  /** What the details show for one code point, or for a string (an emoji sequence, a favourite). */
  function infoOfCp(cp, text) {
    const b = blockOf(cp);
    const e = st.emojiBy && text ? st.emojiBy.get(text) : null;
    const g = glyph(cp, !!e);
    return { text: text || String.fromCodePoint(cp), big: e ? text : g.text, cls: e ? ' emo' : g.cls, missing: g.missing, name: e ? e.n : nameOf(cp), sub: e ? e.g : category(cp).label + (b ? ' · ' + b[2] : '') };
  }
  function infoOfText(t, it) {
    const core = cpsOf(t).filter((c) => c !== 0xFE0F);
    const e = it && it.n ? it : st.emojiBy && st.emojiBy.get(t);
    if (core.length === 1) {
      const info = infoOfCp(core[0], t);
      if (e) { info.name = e.n; info.sub = e.g; }
      if (st.view === 'file' && !st.query) { const g = cellGlyph(t); info.big = g.text; info.cls = g.cls; info.missing = false; }
      return info;
    }
    const g = cellGlyph(t);
    return { text: t, big: g.text, cls: e && !g.cls ? ' emo' : g.cls, name: e ? e.n : core.map((c) => nameOf(c)).filter(Boolean).join(' + '), sub: e ? e.g : 'A sequence of ' + core.length + ' characters' };
  }
  function currentInfo() {
    if (st.query && st.rpick) return infoOfText(st.rpick);
    if (st.view !== 'blocks' && !st.query) { const it = st.items[st.isel]; return it ? infoOfText(it.t, it) : null; }
    return st.sel == null ? null : infoOfCp(st.sel);
  }
  function showDetail() {
    const box = $('#detail');
    const info = currentInfo();
    if (!info) { box.innerHTML = '<div class="cm-none">' + (st.view === 'blocks' ? 'Pick a character to see its details.' : '') + '</div>'; return; }
    const cps = cpsOf(info.text);
    const one = cps.length === 1;
    const ent = one ? st.entities[cps[0]] || '&#' + cps[0] + ';' : cps.map((c) => '&#' + c + ';').join('');
    const alt = one ? altCode(cps[0]) : '';
    const fav = st.favs.includes(info.text);
    const code = (k, v) => '<button type="button" class="cm-code" data-copy="' + esc(v) + '" title="Copy ' + esc(k) + '"><span class="cm-ck">' + k + '</span><span class="cm-cv">' + esc(v) + '</span><span class="cm-ci" aria-hidden="true">' + ico('copy', 13) + '</span></button>';
    const bytes = new TextEncoder().encode(info.text);
    box.innerHTML = '<div class="cm-head"><div class="cm-big' + info.cls + '" aria-hidden="true">' + esc(info.big) + '</div>' +
      '<div class="cm-title"><div class="cm-name">' + (info.name ? esc(info.name) : '<span class="cm-wait">Loading the name…</span>') + '</div>' +
      '<div class="cm-sub">' + esc(info.sub) + '</div>' +
      (info.missing ? '<div class="cm-sub cm-nofont">' + (st.font ? esc(st.font) + ' hasn’t got it' : 'No font on this computer has it') + '</div>' : '') + '</div>' +
      '<div class="cm-acts"><button type="button" class="btn btn-primary" data-act="copy">' + ico('copy', 14) + '<span>Copy</span></button><button type="button" class="btn" data-act="add">' + ico('plus', 14) + '<span>Add</span></button>' +
      '<button type="button" class="btn cm-star' + (fav ? ' on' : '') + '" data-act="fav" aria-pressed="' + fav + '" aria-label="' + (fav ? 'Remove from favourites' : 'Add to favourites') + '" title="' + (fav ? 'Remove from favourites' : 'Add to favourites') + '">' + ico('star', 15) + '</button></div></div>' +
      '<div class="cm-codes"><div class="cm-sec">Codes</div>' + code(one ? 'Code point' : 'Code points', cps.map(uplus).join(' ')) + code('HTML', ent) +
      code('UTF-8', [...bytes].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')) + code('UTF-16', cps.map(utf16).join(' ')) + (alt ? code('Keyboard', alt) : '') + '</div>';
    if (!info.name) loadNames().then(() => showDetail());
  }
  $('#detail').addEventListener('click', (e) => {
    const c = e.target.closest('[data-copy]');
    if (c) { copyText(c.dataset.copy, 'Copied ' + c.dataset.copy); return; }
    const a = e.target.closest('[data-act]');
    const info = currentInfo();
    if (!a || !info) return;
    if (a.dataset.act === 'copy') copyCurrent();
    else if (a.dataset.act === 'fav') toggleFav(info.text);
    else addText(info.text);
  });

  /*
  |--------------------------------------------------------------------------
  | Copying: one character, or the characters built up at the bottom
  |--------------------------------------------------------------------------
  */
  const buffer = $('#buffer');
  async function copyText(text, msg) {
    if (!text) return;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
      const t = document.createElement('textarea');
      t.value = text;
      t.style.position = 'fixed';
      t.style.opacity = '0';
      document.body.appendChild(t);
      t.select();
      try { ok = document.execCommand('copy'); } catch (er) { ok = false; }
      t.remove();
    }
    OS.notify(ok ? (msg || 'Copied') + ' to the clipboard.' : 'The clipboard couldn’t be reached.', ok ? { title: 'Copied' } : { type: 'error', title: 'Couldn’t copy' });
  }
  function addText(ch) {
    const a = buffer.selectionStart != null && document.activeElement === buffer ? buffer.selectionStart : buffer.value.length;
    const z = buffer.selectionEnd != null && document.activeElement === buffer ? buffer.selectionEnd : buffer.value.length;
    buffer.value = buffer.value.slice(0, a) + ch + buffer.value.slice(z);
    buffer.setSelectionRange(a + ch.length, a + ch.length);
    remember(ch);
  }
  const addChar = (cp) => addText(String.fromCodePoint(cp));
  /** Copies the character picked (in the grid, the results or the other sheet), and keeps it in Recent. */
  function copyCurrent() {
    const info = currentInfo();
    if (!info) return;
    const cps = cpsOf(info.text);
    copyText(info.text, 'Copied ' + (cps.length === 1 ? uplus(cps[0]) : info.name || info.text));
    remember(info.text);
  }
  /** Recent: the last 40 copied or added, the latest first. */
  function remember(t) {
    if (!t || [...t].length > 16) return;
    st.recent = [t].concat(st.recent.filter((x) => x !== t)).slice(0, 40);
    saveSoon();
    if (st.view === 'mine' && !st.query) renderColl(true);
  }
  function toggleFav(t) {
    if (st.favs.includes(t)) st.favs = st.favs.filter((x) => x !== t);
    else st.favs = st.favs.concat([t]);
    saveSoon();
    if (st.view === 'mine' && !st.query) renderColl(true); else showDetail();
  }

  /*
  |--------------------------------------------------------------------------
  | Kept on the drive: /.apps/charmap/state.json (Recent, Favourites, the skin tone, the font)
  |--------------------------------------------------------------------------
  */
  const STATE_DIR = '/.apps/charmap';
  const STATE_FILE = STATE_DIR + '/state.json';
  async function loadState() {
    try {
      const r = await OS.fs.read(STATE_FILE, { track: false });
      const s = JSON.parse(String(r.content || '{}'));
      const strings = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x && [...x].length <= 16) : []);
      st.recent = strings(s.recent).slice(0, 40);
      st.favs = strings(s.favs).slice(0, 500);
      st.tone = s.tone >= 0 && s.tone < TONES.length ? s.tone | 0 : 0;
      st.font = typeof s.font === 'string' ? s.font.slice(0, 120) : '';
    } catch (e) { /* the first start, or an unreadable file: start afresh */ }
  }
  let saving = Promise.resolve();
  function save() {
    const text = JSON.stringify({ recent: st.recent, favs: st.favs, tone: st.tone, font: st.font });
    saving = saving.then(async () => {
      try { await OS.fs.write(STATE_FILE, text); } catch (e) {
        try { await OS.fs.mkdir('/.apps'); } catch (e2) { /* there */ }
        try { await OS.fs.mkdir(STATE_DIR); } catch (e2) { /* there */ }
        try { await OS.fs.write(STATE_FILE, text); } catch (e3) { console.warn('Character Map: could not keep its state', e3); }
      }
    });
  }
  let saveTimer = 0;
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 600); }
  $('#copyBtn').addEventListener('click', () => copyText(buffer.value, 'The characters were copied'));
  $('#clearBtn').addEventListener('click', () => { buffer.value = ''; buffer.focus(); });

  /*
  |--------------------------------------------------------------------------
  | Search: a name, a code point, or the character itself
  |--------------------------------------------------------------------------
  */
  const input = $('#searchInput');
  const resultsBox = $('#results');
  const LIMIT = 400;
  function codeQuery(q) {
    const m = q.match(/^(?:u\+|0x|\\u)?([0-9a-f]{2,6})$/i);
    if (!m) return null;
    const cp = parseInt(m[1], 16);
    return cp <= 0x10FFFF && indexOf(cp) >= 0 ? cp : null;
  }
  async function runSearch() {
    const q = st.query;
    if (!q) return;
    const out = [];
    const seen = new Set();
    const push = (cp) => { if (!seen.has(cp) && indexOf(cp) >= 0) { seen.add(cp); out.push(cp); } };
    const chars = [...q];
    if (chars.length <= 2 && !/^[a-z0-9 ]+$/i.test(q)) chars.forEach((c) => push(c.codePointAt(0)));
    const code = codeQuery(q.trim());
    if (code != null) push(code);
    resultsBox.innerHTML = '<div class="cm-rcount">' + (out.length ? '' : 'Searching…') + '</div>';
    paintResults(out, false);
    if (!/[a-z]{2,}/i.test(q)) { paintResults(out, true); return; }
    await loadNames();
    if (st.query !== q) return;
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = st.nameList || [];
    for (let i = 0; i < list.length && out.length < LIMIT; i++) {
      const n = list[i][1];
      if (words.every((w) => n.includes(w))) push(list[i][0]);
    }
    /**
     * The best first: every word at the start of a word in the name ("right" in "rightwards"), then characters that
     * stand alone before combining marks, then shorter names, then by code point.
     */
    const starts = words.map((w) => new RegExp('(^|[\\s-])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const rank = (cp) => {
      const n = (st.names.get(cp) || '').toLowerCase();
      return [starts.every((r) => r.test(n)) ? 0 : 1, /^\p{M}$/u.test(String.fromCodePoint(cp)) ? 1 : 0, n.length, cp];
    };
    const head = out.filter((cp) => !st.names.has(cp) || (code != null && cp === code));
    const keyed = out.filter((cp) => !head.includes(cp)).map((cp) => [rank(cp), cp]);
    keyed.sort((a, b) => a[0][0] - b[0][0] || a[0][1] - b[0][1] || a[0][2] - b[0][2] || a[0][3] - b[0][3]);
    const rest = keyed.map((x) => x[1]);
    let all = head.concat(rest);
    /**
     * Emoji by their own names ("thumbs up"): one already found by its Unicode name takes its place in colour, the
     * rest (sequences, and names Unicode words differently) come after, or first in the emoji view.
     */
    await loadEmoji();
    if (st.query !== q) return;
    if (st.emoji) {
      const hits = [];
      st.emoji.forEach(([g, list]) => list.forEach((e) => { const n = e[1].toLowerCase(); if (words.every((w) => n.includes(w))) hits.push(emojiItem(e, g).t); }));
      const byCore = new Map();
      hits.forEach((t) => { const c = cpsOf(t).filter((x) => x !== 0xFE0F); if (c.length === 1) byCore.set(c[0], t); });
      all = all.map((cp) => byCore.get(cp) || cp);
      const shown = new Set(all.filter((x) => typeof x === 'string'));
      const extra = hits.filter((t) => !shown.has(t)).slice(0, 120);
      all = st.view === 'emoji' ? extra.concat(all) : all.concat(extra);
    }
    paintResults(all, true);
  }
  function marked(text) {
    const words = st.query.toLowerCase().split(/\s+/).filter((w) => /[a-z]/i.test(w));
    let h = esc(text);
    words.forEach((w) => { h = h.replace(new RegExp('(' + esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'), '<mark>$1</mark>'); });
    return h;
  }
  function paintResults(list, done) {
    st.results = list;
    st.rsel = Math.min(st.rsel, Math.max(0, list.length - 1));
    const n = list.length;
    const head = done ? (n ? n + (n >= LIMIT ? '+ characters, the first ' + LIMIT + ' shown' : n === 1 ? ' character' : ' characters') : 'No character matches “' + esc(st.query) + '”') : 'Searching…';
    resultsBox.innerHTML = '<div class="cm-rcount" role="status">' + head + '</div>' + list.map((x, i) => {
      const str = typeof x === 'string';
      const g = str ? cellGlyph(x) : glyph(x);
      const e = str && st.emojiBy ? st.emojiBy.get(x) : null;
      const name = str ? (e ? e.n : infoOfText(x).name) : nameOf(x) || uplus(x);
      const code = str ? cpsOf(x).filter((c) => c !== 0xFE0F).map(uplus).join(' ') : uplus(x);
      return '<div class="cm-res' + (i === st.rsel ? ' on' : '') + '" role="option" data-r="' + i + '" aria-selected="' + (i === st.rsel) + '"' + (i === st.rsel ? ' id="cmRes"' : '') + '><b class="' + (g.cls.trim() + (e && !g.cls ? ' emo' : '')).trim() + '">' + esc(g.text) + '</b><span class="cm-rn">' + marked(name) + '</span><span class="cm-rc">' + esc(code) + '</span></div>';
    }).join('');
    if (list.length) {
      const cur = list[st.rsel];
      if (typeof cur === 'string') st.rpick = cur; else { st.rpick = null; st.sel = cur; }
      showDetail();
      resultsBox.setAttribute('aria-activedescendant', 'cmRes');
    }
  }
  const resultText = (x) => (typeof x === 'string' ? x : String.fromCodePoint(x));
  function openSearch() {
    $('#app').classList.add('searching');
    input.focus();
    input.select();
  }
  function closeSearch() {
    st.query = '';
    st.rpick = null;
    input.value = '';
    $('#searchClear').hidden = true;
    resultsBox.hidden = true;
    grid.hidden = st.view !== 'blocks';
    coll.hidden = st.view === 'blocks';
    $('#app').classList.remove('searching');
    if (st.view === 'blocks' && st.sel != null) { reveal(st.sel, false); draw(true); }
    showDetail();
  }
  let timer = 0;
  input.addEventListener('input', () => {
    st.query = input.value.trim();
    $('#searchClear').hidden = !input.value;
    if (!st.query) { closeSearch(); input.focus(); return; }
    grid.hidden = true;
    coll.hidden = true;
    resultsBox.hidden = false;
    st.rsel = 0;
    clearTimeout(timer);
    timer = setTimeout(runSearch, 120);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeSearch(); grid.focus(); }
    else if (e.key === 'ArrowDown' && st.results.length) { e.preventDefault(); moveResult(1); }
    else if (e.key === 'ArrowUp' && st.results.length) { e.preventDefault(); moveResult(-1); }
    else if (e.key === 'Enter' && st.results.length) { e.preventDefault(); addText(resultText(st.results[st.rsel])); }
  });
  function moveResult(d) {
    st.rsel = Math.max(0, Math.min(st.results.length - 1, st.rsel + d));
    paintResults(st.results, true);
    const el = $('#cmRes');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }
  resultsBox.addEventListener('click', (e) => { const r = e.target.closest('[data-r]'); if (r) { st.rsel = +r.dataset.r; paintResults(st.results, true); } });
  resultsBox.addEventListener('dblclick', (e) => { const r = e.target.closest('[data-r]'); if (r) addText(resultText(st.results[+r.dataset.r])); });
  resultsBox.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveResult(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (st.results.length) addText(resultText(st.results[st.rsel])); }
    else if (e.key === 'Escape') { e.preventDefault(); closeSearch(); grid.focus(); }
  });
  $('#searchClear').addEventListener('click', () => { closeSearch(); input.focus(); });
  $('#searchBtn').addEventListener('click', () => { if ($('#app').classList.contains('searching') && !st.query) { $('#app').classList.remove('searching'); return; } openSearch(); });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); openSearch(); }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); pickFontFile(); }
  });

  /*
  |--------------------------------------------------------------------------
  | Kept across a restart: the character picked and the characters to copy
  |--------------------------------------------------------------------------
  */
  OS.win.keepState(() => ({ sel: st.sel, buffer: buffer.value.slice(0, 2000), view: st.view, place: st.place, pick: st.items[st.isel] ? st.items[st.isel].t : null, file: st.file ? st.file.path : null }));
  if (OS.win.setMenus) {
    OS.win.setMenus([
      { label: 'File', items: [
        { label: 'Open font file…', key: 'Ctrl+O', icon: 'open', action: pickFontFile },
      ] },
      { label: 'Edit', items: [
        { label: 'Copy character', key: 'Ctrl+C', icon: 'copy', action: copyCurrent },
        { label: 'Add to characters to copy', key: 'Enter', icon: 'plus', action: () => { const i = currentInfo(); if (i) addText(i.text); } },
        { label: 'Add to favourites', icon: 'star', action: () => { const i = currentInfo(); if (i && !st.favs.includes(i.text)) toggleFav(i.text); } },
        { label: 'Copy characters', action: () => copyText(buffer.value, 'The characters were copied') },
        { label: 'Clear characters', action: () => { buffer.value = ''; } },
        'sep',
        { label: 'Search…', key: 'Ctrl+F', icon: 'search', action: openSearch },
      ] },
      { label: 'View', items: [
        { label: 'Recent and favourites', icon: 'clock', action: () => openPlace('recent') },
        { label: 'Emoji', action: () => openPlace('emoji') },
        { label: 'Blocks', icon: 'grid', action: () => { if (st.view !== 'blocks') setView('blocks'); } },
      ] },
    ]);
  }

  /*
  |--------------------------------------------------------------------------
  | Starting
  |--------------------------------------------------------------------------
  */
  showDetail();
  $('#places').innerHTML = placesHtml();
  paintTone();
  paintFont();
  /** Fonts the user let the browser list before come back without asking again. */
  if ('queryLocalFonts' in window && navigator.permissions) {
    navigator.permissions.query({ name: 'local-fonts' }).then((p) => { if (p.state === 'granted') loadLocalFonts(false); }).catch(() => { /* not known to this browser */ });
  }
  Promise.all([fetch(CHARMAP_BASE + 'data/blocks.json').then((r) => r.json()), fetch(CHARMAP_BASE + 'data/entities.json').then((r) => r.json()), loadState()]).then(async ([data, ents]) => {
    st.blocks = data.blocks.filter((b) => b[2] !== 'Private Use Area');
    st.entities = ents;
    buildChars();
    renderBlocks();
    /** The font picked last time: an installed one is registered by the SDK and fetched on use, so it's loaded first. */
    if (st.font) {
      await probeReady;
      try { await OS.fonts.list(); await document.fonts.load('26px ' + quoted(st.font)); } catch (e) { /* drawn in another font */ }
      drawable.clear();
      $('#app').style.setProperty('--cm-fonts', fontsFor(st.font));
    }
    paintTone();
    paintFont();
    layout();
    const back = OS.win.restored;
    if (back && typeof back.buffer === 'string') buffer.value = back.buffer;
    const start = back && back.sel != null && indexOf(back.sel) >= 0 ? back.sel : 0xC9;
    select(start, { reveal: true });
    grid.focus({ preventScroll: true });
    const fontArg = back ? back.file : OS.args && OS.args.path;
    if (typeof fontArg === 'string' && FONT_EXT.test(fontArg)) await openFontFile(fontArg);
    else if (back && (back.view === 'mine' || back.view === 'emoji')) {
      st.place = back.place || (back.view === 'emoji' ? 'emoji' : 'recent');
      await setView(back.view, 0);
      const i = back.pick ? st.items.findIndex((x) => x.t === back.pick) : -1;
      if (i >= 0) pickItem(i, true);
    }
    /** The names in the background once the window is up, so the first search is quick. */
    setTimeout(() => loadNames().then(() => showDetail()), 1500);
  }).catch(() => {
    $('#detail').innerHTML = '<div class="cm-none">The character data couldn’t be loaded. Close Character Map and open it again.</div>';
  });
  narrow.addEventListener('change', () => { if (st.sel != null) showDetail(); });
  /** Another font file opened from Files while the window is open. */
  OS.win.onArgs((args) => { if (args && typeof args.path === 'string' && FONT_EXT.test(args.path) && st.blocks.length) openFontFile(args.path); });
});
