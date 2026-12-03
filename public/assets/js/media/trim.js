/*
|--------------------------------------------------------------------------
| Cutting sound without re-encoding
|--------------------------------------------------------------------------
|
| LOS_trimAudio(blob, kind, keep) keeps the parts of a recording given as [[fromMs, toMs], ...] and joins them, for
| WebM (what MediaRecorder writes: the Opus packets are copied and their times rewritten) and WAV (the samples are
| copied). Nothing is decoded or encoded again, so it is quick, loses nothing and needs little memory on a thin
| client. Other kinds are turned down (they go through the server with the formats of Sound Recorder's phase 3).
| -> { blob, ms }. Loaded by Sound Recorder.
|
*/
(function () {
  'use strict';

  const join = (parts) => {
    const n = parts.reduce((a, x) => a + x.length, 0);
    const out = new Uint8Array(n);
    let o = 0;
    parts.forEach((x) => { out.set(x, o); o += x.length; });
    return out;
  };

  /*
  |--------------------------------------------------------------------------
  | WebM
  |--------------------------------------------------------------------------
  */
  const ID = { EBML: 0x1A45DFA3, Segment: 0x18538067, Info: 0x1549A966, Tracks: 0x1654AE6B, Cluster: 0x1F43B675, Timecode: 0xE7, SimpleBlock: 0xA3, BlockGroup: 0xA0, Block: 0xA1, TimecodeScale: 0x2AD7B1 };
  /** Elements that end a cluster written without a size (a new cluster, or what follows the clusters). */
  const TOP = new Set([ID.Cluster, 0x1C53BB6B, 0x1254C367, 0x1941A469, 0x1043A770, 0x114D9B74, ID.Info, ID.Tracks]);

  function reader(b) {
    const id = (p) => {
      const x = b[p];
      const len = x & 0x80 ? 1 : x & 0x40 ? 2 : x & 0x20 ? 3 : x & 0x10 ? 4 : 0;
      if (!len || p + len > b.length) throw new Error('This recording isn’t laid out as expected.');
      let v = 0;
      for (let i = 0; i < len; i++) v = v * 256 + b[p + i];
      return { len, v };
    };
    const size = (p) => {
      const x = b[p];
      let len = 1, mask = 0x80;
      while (len <= 8 && !(x & mask)) { len++; mask >>= 1; }
      if (len > 8 || p + len > b.length) throw new Error('This recording isn’t laid out as expected.');
      let v = x & (mask - 1);
      let unknown = v === mask - 1;
      for (let i = 1; i < len; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 255) unknown = false; }
      return { len, v, unknown };
    };
    const uint = (from, to) => { let v = 0; for (let i = from; i < to; i++) v = v * 256 + b[i]; return v; };
    return { id, size, uint };
  }

  /** The frames of a WebM file: { head (the EBML header), tracks (the Tracks element), frames: [{ ms, track, data }] }. */
  function parseWebm(b) {
    const r = reader(b);
    let e = r.id(0);
    if (e.v !== ID.EBML) throw new Error('This isn’t a WebM file.');
    let s = r.size(e.len);
    const head = b.subarray(0, e.len + s.len + s.v);
    let p = head.length;
    e = r.id(p);
    if (e.v !== ID.Segment) throw new Error('This isn’t a WebM file.');
    s = r.size(p + e.len);
    p += e.len + s.len;
    const segEnd = s.unknown ? b.length : Math.min(b.length, p + s.v);
    let scale = 1000000;
    let tracks = null;
    const frames = [];
    const block = (from, to, clusterTc) => {
      /** A block: the track number (a vint), its time from the cluster's (signed, 16 bits), flags, then the packet. */
      const t = r.size(from);
      const at = from + t.len;
      const rel = (b[at] << 24 >> 16) | b[at + 1];
      frames.push({ ms: ((clusterTc + rel) * scale) / 1e6, track: b.subarray(from, at), data: b.subarray(at + 3, to) });
    };
    while (p < segEnd - 2) {
      e = r.id(p);
      s = r.size(p + e.len);
      const data = p + e.len + s.len;
      if (e.v === ID.Info) {
        let q = data;
        while (q < data + s.v) {
          const ce = r.id(q), cs = r.size(q + ce.len), cd = q + ce.len + cs.len;
          if (ce.v === ID.TimecodeScale) scale = r.uint(cd, cd + cs.v) || scale;
          q = cd + cs.v;
        }
        p = data + s.v;
      } else if (e.v === ID.Tracks) {
        tracks = b.subarray(p, data + s.v);
        p = data + s.v;
      } else if (e.v === ID.Cluster) {
        const end = s.unknown ? segEnd : Math.min(segEnd, data + s.v);
        let q = data, tc = 0;
        while (q < end - 2) {
          const ce = r.id(q);
          if (s.unknown && TOP.has(ce.v)) break;
          const cs = r.size(q + ce.len), cd = q + ce.len + cs.len, cEnd = Math.min(end, cd + cs.v);
          if (ce.v === ID.Timecode) tc = r.uint(cd, cEnd);
          else if (ce.v === ID.SimpleBlock) block(cd, cEnd, tc);
          else if (ce.v === ID.BlockGroup) {
            let g = cd;
            while (g < cEnd) {
              const ge = r.id(g), gs = r.size(g + ge.len), gd = g + ge.len + gs.len;
              if (ge.v === ID.Block) block(gd, gd + gs.v, tc);
              g = gd + gs.v;
            }
          }
          q = cEnd;
        }
        p = q;
      } else {
        if (s.unknown) break;
        p = data + s.v;
      }
    }
    if (!tracks || !frames.length) throw new Error('This recording has no sound in it to keep.');
    return { head, tracks, frames };
  }

  const vint8 = (n) => { const out = new Uint8Array(8); out[0] = 0x01; for (let i = 7; i >= 1; i--) { out[i] = n % 256; n = Math.floor(n / 256); } return out; };
  const idBytes = (v) => { const out = []; while (v > 0) { out.unshift(v & 255); v = Math.floor(v / 256); } return new Uint8Array(out); };
  const el = (id, body) => join([idBytes(id), vint8(body.length), body]);
  const uintBody = (n) => { const out = []; do { out.unshift(n % 256); n = Math.floor(n / 256); } while (n > 0); return new Uint8Array(out); };
  const floatBody = (x) => { const out = new Uint8Array(8); new DataView(out.buffer).setFloat64(0, x); return out; };
  const text = (s) => new TextEncoder().encode(s);

  function cutWebm(b, keep) {
    const { head, tracks, frames } = parseWebm(b);
    const out = [];
    let offset = 0;
    keep.forEach(([from, to]) => {
      let last = null;
      frames.forEach((f) => {
        if (f.ms >= from && f.ms < to) { out.push({ ms: offset + (f.ms - from), track: f.track, data: f.data }); last = f.ms; }
      });
      if (last != null) offset += Math.min(to, last + 20) - from;
    });
    if (!out.length) throw new Error('Nothing would be left of the recording.');
    /** Clusters of up to 5 seconds, each packet's time from its cluster's, in milliseconds. */
    const clusters = [];
    let i = 0;
    while (i < out.length) {
      const start = Math.round(out[i].ms);
      const parts = [el(ID.Timecode, uintBody(start))];
      while (i < out.length && Math.round(out[i].ms) - start < 5000) {
        const f = out[i];
        const rel = Math.round(f.ms) - start;
        const hdr = new Uint8Array(3);
        /** Every Opus packet stands on its own, so each is marked a keyframe. */
        hdr[0] = (rel >> 8) & 255; hdr[1] = rel & 255; hdr[2] = 0x80;
        parts.push(el(ID.SimpleBlock, join([f.track, hdr, f.data])));
        i++;
      }
      clusters.push(el(ID.Cluster, join(parts)));
    }
    const ms = offset;
    /** Info: the time unit (1 ms), the muxing and writing app, and the length. */
    const info = el(ID.Info, join([
      el(ID.TimecodeScale, uintBody(1000000)),
      el(0x4D80, text('LiteOS')),
      el(0x5741, text('LiteOS Sound Recorder')),
      el(0x4489, floatBody(ms)),
    ]));
    const body = join([info, tracks].concat(clusters));
    return { bytes: join([head, idBytes(ID.Segment), vint8(body.length), body]), ms };
  }

  /*
  |--------------------------------------------------------------------------
  | WAV
  |--------------------------------------------------------------------------
  */
  function cutWav(b, keep) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const tag = (p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
    if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('This isn’t a WAV file.');
    let p = 12, fmt = null, data = null;
    while (p + 8 <= b.length) {
      const n = dv.getUint32(p + 4, true);
      if (tag(p) === 'fmt ') fmt = b.subarray(p, p + 8 + n);
      if (tag(p) === 'data') { data = { at: p + 8, n: Math.min(n, b.length - p - 8) }; break; }
      p += 8 + n + (n & 1);
    }
    if (!fmt || !data) throw new Error('This WAV file isn’t laid out as expected.');
    const fdv = new DataView(fmt.buffer, fmt.byteOffset, fmt.byteLength);
    const rate = fdv.getUint32(12, true), align = fdv.getUint16(20, true) || 1;
    const at = (ms) => Math.max(0, Math.min(data.n, Math.floor((ms / 1000) * rate) * align));
    const parts = keep.map(([from, to]) => b.subarray(data.at + at(from), data.at + at(to)));
    const len = parts.reduce((a, x) => a + x.length, 0);
    if (!len) throw new Error('Nothing would be left of the recording.');
    const riff = new Uint8Array(12), dh = new Uint8Array(8);
    riff.set(text('RIFF')); new DataView(riff.buffer).setUint32(4, 4 + fmt.length + 8 + len, true); riff.set(text('WAVE'), 8);
    dh.set(text('data')); new DataView(dh.buffer).setUint32(4, len, true);
    return { bytes: join([riff, fmt, dh].concat(parts)), ms: (len / align / rate) * 1000 };
  }

  /** Which kinds can be cut here: by the file's extension. */
  const KINDS = { webm: cutWebm, weba: cutWebm, wav: cutWav };

  async function trimAudio(blob, kind, keep) {
    const cut = KINDS[String(kind).toLowerCase()];
    if (!cut) throw new Error('Only WebM and WAV recordings can be cut for now.');
    const ranges = keep.map(([a, z]) => [Math.max(0, a), Math.max(0, z)]).filter(([a, z]) => z - a > 1);
    if (!ranges.length) throw new Error('Nothing would be left of the recording.');
    const res = cut(new Uint8Array(await blob.arrayBuffer()), ranges);
    return { blob: new Blob([res.bytes], { type: blob.type || (kind === 'wav' ? 'audio/wav' : 'audio/webm') }), ms: res.ms };
  }

  window.LOS_trimAudio = trimAudio;
  window.LOS_trimKinds = Object.keys(KINDS);
})();
