/*
|--------------------------------------------------------------------------
| Font files: what they say about themselves
|--------------------------------------------------------------------------
|
| LOS_fontInfo(arrayBuffer, decoderUrl) reads a TrueType or OpenType font (.ttf, .otf, the first font of a .ttc), a
| WOFF (its tables unpacked with the browser's zlib) or a WOFF2 (unpacked with Google's Brotli decoder, vendor/,
| loaded only then) and gives back:
|   { format, family, style, full, version, designer, designerUrl, vendor, vendorUrl, description, license,
|     licenseUrl, copyright, trademark, weight, italic, glyphs, ranges: [[from, to], ...the code points it draws] }
| Only the tables it needs are read (name, cmap, OS/2, head, maxp); nothing is drawn or changed. A file that isn't a
| font, or is damaged, throws.
|
*/
(function () {
  'use strict';

  const tag = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  /** WOFF2's table tags by index (its table directory names the common ones by number). */
  const WOFF2_TAGS = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];
  const NEEDED = ['name', 'cmap', 'OS/2', 'head', 'maxp'];

  async function inflate(bytes) {
    const out = new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')));
    return new Uint8Array(await out.arrayBuffer());
  }

  /** The tables of a plain font at offset `at` (a collection's first font, or the file itself). */
  function sfntTables(buf, at) {
    const v = new DataView(buf);
    const n = v.getUint16(at + 4);
    const t = {};
    for (let i = 0; i < n; i++) {
      const r = at + 12 + i * 16;
      const name = tag(v, r);
      if (NEEDED.includes(name)) t[name] = new DataView(buf, v.getUint32(r + 8), v.getUint32(r + 12));
    }
    return t;
  }
  async function woffTables(buf) {
    const v = new DataView(buf);
    const n = v.getUint16(12);
    const t = {};
    for (let i = 0; i < n; i++) {
      const r = 44 + i * 20;
      const name = tag(v, r);
      if (!NEEDED.includes(name)) continue;
      const off = v.getUint32(r + 4), comp = v.getUint32(r + 8), orig = v.getUint32(r + 12);
      const raw = new Uint8Array(buf, off, comp);
      const bytes = comp < orig ? await inflate(raw) : raw.slice();
      t[name] = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }
    return t;
  }
  async function woff2Tables(buf, decoderUrl) {
    const v = new DataView(buf);
    const n = v.getUint16(12);
    const packed = v.getUint32(20);
    let p = 48;
    const base128 = () => {
      let val = 0;
      for (let i = 0; i < 5; i++) {
        const b = v.getUint8(p++);
        val = val * 128 + (b & 0x7F);
        if (!(b & 0x80)) return val;
      }
      throw new Error('bad number');
    };
    const dir = [];
    for (let i = 0; i < n; i++) {
      const flags = v.getUint8(p++);
      let name = WOFF2_TAGS[flags & 0x3F];
      if ((flags & 0x3F) === 63) { name = tag(v, p); p += 4; }
      const version = flags >> 6;
      const orig = base128();
      const transformed = (name === 'glyf' || name === 'loca') ? version !== 3 : version !== 0;
      const length = transformed ? base128() : orig;
      dir.push({ name, length });
    }
    if (v.getUint32(4) === 0x74746366) throw new Error('A WOFF2 collection isn’t read yet.');
    const { BrotliDecode } = await import(decoderUrl);
    const data = BrotliDecode(new Int8Array(buf, p, packed));
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const t = {};
    let at = 0;
    dir.forEach((d) => {
      if (NEEDED.includes(d.name)) t[d.name] = new DataView(bytes.buffer, bytes.byteOffset + at, d.length);
      at += d.length;
    });
    return t;
  }

  /** The name table's strings in English (Windows' records first, then the Mac's). */
  function names(v) {
    if (!v) return {};
    const count = v.getUint16(2), strings = v.getUint16(4);
    const best = {};
    const score = (pl, enc, lang) => (pl === 3 && (enc === 1 || enc === 10) ? (lang === 0x409 ? 4 : 3) : pl === 0 ? 2 : pl === 1 && enc === 0 && lang === 0 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const r = 6 + i * 12;
      const pl = v.getUint16(r), enc = v.getUint16(r + 2), lang = v.getUint16(r + 4), id = v.getUint16(r + 6);
      const len = v.getUint16(r + 8), off = strings + v.getUint16(r + 10);
      const s = score(pl, enc, lang);
      if (!s || (best[id] && best[id].s >= s) || off + len > v.byteLength) continue;
      let text = '';
      if (pl === 1) for (let k = 0; k < len; k++) text += String.fromCharCode(v.getUint8(off + k));
      else for (let k = 0; k + 1 < len; k += 2) text += String.fromCharCode(v.getUint16(off + k));
      best[id] = { s, text: text.replace(/\0/g, '').trim() };
    }
    const out = {};
    Object.keys(best).forEach((id) => { out[id] = best[id].text; });
    return out;
  }

  /** The code points the font draws (glyph 0 is "missing"), as ranges, from its best character map. */
  function charRanges(v) {
    if (!v) return [];
    const n = v.getUint16(2);
    const subs = [];
    for (let i = 0; i < n; i++) {
      const r = 4 + i * 8;
      const pl = v.getUint16(r), enc = v.getUint16(r + 2), off = v.getUint32(r + 4);
      if (off + 2 > v.byteLength) continue;
      const fmt = v.getUint16(off);
      const rank = (fmt === 12 || fmt === 13) && (pl === 3 || pl === 0) ? 3 : fmt === 4 && (pl === 3 && enc === 1 || pl === 0) ? 2 : fmt === 4 && pl === 3 ? 1 : 0;
      if (rank) subs.push({ rank, fmt, off });
    }
    subs.sort((a, b) => b.rank - a.rank);
    const s = subs[0];
    if (!s) return [];
    const out = [];
    const add = (a, b) => { const last = out[out.length - 1]; if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b); else out.push([a, b]); };
    if (s.fmt === 12 || s.fmt === 13) {
      const groups = v.getUint32(s.off + 12);
      for (let g = 0; g < groups; g++) {
        const r = s.off + 16 + g * 12;
        let a = v.getUint32(r);
        const b = Math.min(v.getUint32(r + 4), 0x10FFFF);
        const glyph = v.getUint32(r + 8);
        if (glyph === 0) { if (s.fmt === 13) continue; a += 1; }
        if (a <= b) add(a, b);
      }
    } else {
      const segs = v.getUint16(s.off + 6) / 2;
      const ends = s.off + 14, starts = ends + segs * 2 + 2, deltas = starts + segs * 2, ranges = deltas + segs * 2;
      for (let i = 0; i < segs; i++) {
        const end = v.getUint16(ends + i * 2), start = v.getUint16(starts + i * 2);
        const delta = v.getInt16(deltas + i * 2), ro = v.getUint16(ranges + i * 2);
        if (start === 0xFFFF) continue;
        let runFrom = -1;
        for (let c = start; c <= end; c++) {
          let glyph;
          if (ro === 0) glyph = (c + delta) & 0xFFFF;
          else {
            const at = ranges + i * 2 + ro + (c - start) * 2;
            glyph = at + 1 < v.byteLength ? v.getUint16(at) : 0;
            if (glyph) glyph = (glyph + delta) & 0xFFFF;
          }
          if (glyph && runFrom < 0) runFrom = c;
          if (!glyph && runFrom >= 0) { add(runFrom, c - 1); runFrom = -1; }
        }
        if (runFrom >= 0) add(runFrom, end);
      }
    }
    out.sort((a, b) => a[0] - b[0]);
    return out;
  }

  window.LOS_fontInfo = async function (buf, decoderUrl) {
    const v = new DataView(buf);
    if (buf.byteLength < 12) throw new Error('This isn’t a font file.');
    const sig = v.getUint32(0);
    let format, t;
    if (sig === 0x774F4646) { format = 'WOFF'; t = await woffTables(buf); }
    else if (sig === 0x774F4632) { format = 'WOFF2'; t = await woff2Tables(buf, decoderUrl); }
    else if (sig === 0x74746366) { format = 'TrueType collection'; t = sfntTables(buf, v.getUint32(12)); }
    else if (sig === 0x00010000 || sig === 0x74727565) { format = 'TrueType'; t = sfntTables(buf, 0); }
    else if (sig === 0x4F54544F) { format = 'OpenType'; t = sfntTables(buf, 0); }
    else throw new Error('This isn’t a font file.');
    if (!t.name && !t.cmap) throw new Error('The font file is damaged.');
    const nm = names(t.name);
    const os2 = t['OS/2'];
    const weight = os2 && os2.byteLength > 6 ? os2.getUint16(4) : 400;
    const italic = os2 && os2.byteLength > 64 ? !!(os2.getUint16(62) & 1) : !!(t.head && t.head.byteLength > 46 && (t.head.getUint16(44) & 2));
    return {
      format,
      family: nm[16] || nm[1] || '',
      style: nm[17] || nm[2] || '',
      full: nm[4] || '',
      version: (nm[5] || '').replace(/^Version\s*/i, ''),
      copyright: nm[0] || '',
      trademark: nm[7] || '',
      vendor: nm[8] || '',
      designer: nm[9] || '',
      description: nm[10] || '',
      vendorUrl: nm[11] || '',
      designerUrl: nm[12] || '',
      license: nm[13] || '',
      licenseUrl: nm[14] || '',
      weight,
      italic,
      glyphs: t.maxp && t.maxp.byteLength > 5 ? t.maxp.getUint16(4) : 0,
      ranges: charRanges(t.cmap),
    };
  };
})();
