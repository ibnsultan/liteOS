/*
|--------------------------------------------------------------------------
| WebM length
|--------------------------------------------------------------------------
|
| The browser's MediaRecorder writes WebM as it goes, so the file has no length in it and players can't seek it until
| it has played through. LOS_webmDuration(blob, ms) writes the length in (the same code as the desktop's screen
| recordings in capture.js). Loaded by apps that record: Sound Recorder.
|
*/
(function () {
  'use strict';

  /**
   * withDuration
   *
   * The browser's WebM has no length written in it (it is written as it goes), so players can't seek it until it has
   * played through. This writes the length into the file's Info: the header is read, Info is rebuilt with a Duration
   * (in its own timecode units), and the rest of the file is kept as it is. A file that isn't laid out as expected
   * comes back unchanged.
   *
   * The elements looked for are EBML (0x1A45DFA3), Segment (0x18538067), Info (0x1549A966) and, in Info,
   * TimecodeScale (0x2AD7B1); an old Duration (0x4489) goes. A cluster before any Info leaves the file as it is.
   */
  async function withDuration(blob, ms) {
    const head = new Uint8Array(await blob.slice(0, Math.min(blob.size, 1 << 16)).arrayBuffer());
    const idAt = (p) => {
      const b = head[p];
      const len = b & 0x80 ? 1 : b & 0x40 ? 2 : b & 0x20 ? 3 : b & 0x10 ? 4 : 0;
      if (!len || p + len > head.length) throw new Error('bad id');
      let v = 0;
      for (let i = 0; i < len; i++) v = v * 256 + head[p + i];
      return { len, v };
    };
    const sizeAt = (p) => {
      const b = head[p];
      let len = 1, mask = 0x80;
      while (len <= 8 && !(b & mask)) { len++; mask >>= 1; }
      if (len > 8 || p + len > head.length) throw new Error('bad size');
      let v = b & (mask - 1);
      let unknown = v === mask - 1;
      for (let i = 1; i < len; i++) { v = v * 256 + head[p + i]; if (head[p + i] !== 255) unknown = false; }
      return { len, v, unknown };
    };
    const size8 = (n) => { const out = new Uint8Array(8); out[0] = 0x01; for (let i = 7; i >= 1; i--) { out[i] = n % 256; n = Math.floor(n / 256); } return out; };
    const join = (parts) => { const n = parts.reduce((a, x) => a + x.length, 0); const out = new Uint8Array(n); let o = 0; parts.forEach((x) => { out.set(x, o); o += x.length; }); return out; };

    let e = idAt(0);
    if (e.v !== 0x1A45DFA3) return blob;
    let s = sizeAt(e.len);
    let p = e.len + s.len + s.v;
    e = idAt(p);
    if (e.v !== 0x18538067) return blob;
    const segAt = p;
    const seg = sizeAt(p + e.len);
    const segData = p + e.len + seg.len;
    p = segData;
    while (p < head.length - 12) {
      e = idAt(p);
      s = sizeAt(p + e.len);
      if (e.v === 0x1549A966) {
        const infoData = p + e.len + s.len;
        const infoEnd = infoData + s.v;
        if (s.unknown || infoEnd > head.length) return blob;
        let q = infoData;
        let scale = 1000000;
        const kept = [];
        while (q < infoEnd) {
          const ce = idAt(q);
          const cs = sizeAt(q + ce.len);
          const end = q + ce.len + cs.len + cs.v;
          if (ce.v === 0x2AD7B1) { let v = 0; for (let i = q + ce.len + cs.len; i < end; i++) v = v * 256 + head[i]; scale = v || scale; }
          if (ce.v !== 0x4489) kept.push(head.subarray(q, end));
          q = end;
        }
        const dur = new Uint8Array(11);
        dur.set([0x44, 0x89, 0x88]);
        new DataView(dur.buffer).setFloat64(3, (ms * 1e6) / scale);
        const body = join(kept.concat([dur]));
        const info = join([new Uint8Array([0x15, 0x49, 0xA9, 0x66]), size8(body.length), body]);
        const delta = info.length - (infoEnd - p);
        const segHead = seg.unknown ? head.subarray(segAt, segData) : join([new Uint8Array([0x18, 0x53, 0x80, 0x67]), size8(seg.v + delta)]);
        return new Blob([head.subarray(0, segAt), segHead, head.subarray(segData, p), info, blob.slice(infoEnd)], { type: blob.type });
      }
      if (s.unknown) return blob;
      p += e.len + s.len + s.v;
    }
    return blob;
  }

  window.LOS_webmDuration = withDuration;
})();
