/**
 * Photos: retouch and background
 *
 * window.PE_retouch: the work behind Retouch and Background, on the picture itself (its own pixels, before it's turned
 * or cropped, and before colour). apply(src, k, fixes, bg, full) gives a copy of src (a canvas holding the picture at
 * k of its size) with them done:
 *
 *   fixes: [{ t: 'heal', pts: [[x, y], ...], r }]   a spot brushed over, filled from the pixels around it
 *          [{ t: 'redeye', x, y, r }]              red pupils in the circle made dark
 *   bg:    { mode: 'none' | 'blur' | 'remove' | 'replace', amount, color, strokes: [{ keep, pts, r, soft }], auto,
 *          autoAt }
 *          the subject is what the model found (auto: the id of a mask in masks, found by bg-worker.js and stretched
 *          over the whole picture) plus what the strokes painted (keep), less what they erased; the rest is the
 *          background, blurred, taken out (transparent) or replaced by a colour. With no subject the background is
 *          left alone. autoAt ([x, y], optional) is where the picture's corner is when src is only a part of it.
 *   full:  ([w, h], optional) the whole picture's size at k, when src is only a part of it (a band of a large picture
 *          saved through the server), so the subject's edge is softened as it is on the whole picture.
 */
(function () {
  /** The masks the model found, by id (a canvas each, white, its alpha the subject), kept while Photos is open. */
  const masks = new Map();
  const hasSubject = (bg) => !!bg && ((bg.auto && masks.has(bg.auto)) || (bg.strokes && bg.strokes.some((s) => s.keep)));
  const isBusy = (fixes, bg) => (fixes && fixes.length) || (bg && bg.mode !== 'none' && hasSubject(bg));

  /**
   * Fills the pixels of data (w × h, RGBA) where hole is 1, from the others, by push-pull: the pixels around the hole
   * are averaged down to coarser and coarser levels, and the hole is filled back up from them, so it takes on the
   * colours and light of its surroundings without seams.
   */
  function fillHoles(data, hole, w, h) {
    const levels = [];
    let lw = w, lh = h;
    let r = new Float32Array(w * h), g = new Float32Array(w * h), b = new Float32Array(w * h), wt = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (hole[i]) continue;
      r[i] = data[i * 4]; g[i] = data[i * 4 + 1]; b[i] = data[i * 4 + 2]; wt[i] = 1;
    }
    levels.push({ w: lw, h: lh, r, g, b, wt });
    while (lw > 1 || lh > 1) {
      const nw = Math.ceil(lw / 2), nh = Math.ceil(lh / 2);
      const R = new Float32Array(nw * nh), G = new Float32Array(nw * nh), B = new Float32Array(nw * nh), W = new Float32Array(nw * nh);
      const p = levels[levels.length - 1];
      for (let y = 0; y < lh; y++) {
        for (let x = 0; x < lw; x++) {
          const i = y * lw + x, j = (y >> 1) * nw + (x >> 1), q = p.wt[i];
          if (!q) continue;
          R[j] += p.r[i] * q; G[j] += p.g[i] * q; B[j] += p.b[i] * q; W[j] += q;
        }
      }
      for (let j = 0; j < nw * nh; j++) {
        if (W[j] > 0) { R[j] /= W[j]; G[j] /= W[j]; B[j] /= W[j]; W[j] = Math.min(1, W[j]); }
      }
      levels.push({ w: nw, h: nh, r: R, g: G, b: B, wt: W });
      lw = nw; lh = nh;
    }
    for (let L = levels.length - 2; L >= 0; L--) {
      const c = levels[L], p = levels[L + 1];
      for (let y = 0; y < c.h; y++) {
        for (let x = 0; x < c.w; x++) {
          const i = y * c.w + x;
          if (c.wt[i] >= 1) continue;

          /** The coarser level read between its pixels (bilinear), so the fill has no blocks. */
          const fx = Math.min(p.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5)), fy = Math.min(p.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
          const xa = Math.floor(fx), ya = Math.floor(fy), xb = Math.min(p.w - 1, xa + 1), yb = Math.min(p.h - 1, ya + 1), tx = fx - xa, ty = fy - ya;
          const at = (arr) => (arr[ya * p.w + xa] * (1 - tx) + arr[ya * p.w + xb] * tx) * (1 - ty) + (arr[yb * p.w + xa] * (1 - tx) + arr[yb * p.w + xb] * tx) * ty;
          const a = c.wt[i];
          c.r[i] = c.r[i] * a + at(p.r) * (1 - a);
          c.g[i] = c.g[i] * a + at(p.g) * (1 - a);
          c.b[i] = c.b[i] * a + at(p.b) * (1 - a);
          c.wt[i] = 1;
        }
      }
    }
    const top = levels[0];

    /** A few passes softening the filled pixels toward their neighbours, the pixels around kept as they are. */
    for (let pass = 0; pass < 6; pass++) {
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (!hole[i]) continue;
          const n = [i - 1, i + 1, i - w, i + w];
          top.r[i] = (top.r[i] * 2 + top.r[n[0]] + top.r[n[1]] + top.r[n[2]] + top.r[n[3]]) / 6;
          top.g[i] = (top.g[i] * 2 + top.g[n[0]] + top.g[n[1]] + top.g[n[2]] + top.g[n[3]]) / 6;
          top.b[i] = (top.b[i] * 2 + top.b[n[0]] + top.b[n[1]] + top.b[n[2]] + top.b[n[3]]) / 6;
        }
      }
    }
    for (let i = 0; i < w * h; i++) {
      if (!hole[i]) continue;
      data[i * 4] = top.r[i]; data[i * 4 + 1] = top.g[i]; data[i * 4 + 2] = top.b[i]; data[i * 4 + 3] = 255;
    }
  }

  /** One brushed spot on ctx (k: canvas pixels per picture pixel). */
  function heal(ctx, op, k) {
    const cw = ctx.canvas.width, ch = ctx.canvas.height;
    const r = Math.max(1.5, op.r * k);
    const xs = op.pts.map((p) => p[0] * k), ys = op.pts.map((p) => p[1] * k);
    const pad = Math.ceil(r * 2.5) + 2;
    const x0 = Math.max(0, Math.floor(Math.min(...xs) - pad)), y0 = Math.max(0, Math.floor(Math.min(...ys) - pad));
    const x1 = Math.min(cw, Math.ceil(Math.max(...xs) + pad)), y1 = Math.min(ch, Math.ceil(Math.max(...ys) + pad));
    const w = x1 - x0, h = y1 - y0;
    if (w < 2 || h < 2) return;
    const m = document.createElement('canvas');
    m.width = w; m.height = h;
    const mc = m.getContext('2d', { willReadFrequently: true });
    mc.strokeStyle = '#000';
    mc.lineWidth = r * 2;
    mc.lineCap = 'round';
    mc.lineJoin = 'round';
    mc.beginPath();
    op.pts.forEach((p, i) => (i ? mc.lineTo(p[0] * k - x0, p[1] * k - y0) : mc.moveTo(p[0] * k - x0, p[1] * k - y0)));
    if (op.pts.length === 1) mc.lineTo(op.pts[0][0] * k - x0 + 0.1, op.pts[0][1] * k - y0);
    mc.stroke();
    const md = mc.getImageData(0, 0, w, h).data;
    const hole = new Uint8Array(w * h);
    let any = false;
    for (let i = 0; i < w * h; i++) if (md[i * 4 + 3] > 40) { hole[i] = 1; any = true; }
    if (!any) return;
    const img = ctx.getImageData(x0, y0, w, h);
    fillHoles(img.data, hole, w, h);
    ctx.putImageData(img, x0, y0);
    m.width = 0;
  }

  /** Red pupils in a circle: where red stands well above green and blue, it's brought down to them. */
  function redeye(ctx, op, k) {
    const cw = ctx.canvas.width, ch = ctx.canvas.height;
    const r = Math.max(2, op.r * k), cx = op.x * k, cy = op.y * k;
    const x0 = Math.max(0, Math.floor(cx - r)), y0 = Math.max(0, Math.floor(cy - r));
    const x1 = Math.min(cw, Math.ceil(cx + r)), y1 = Math.min(ch, Math.ceil(cy + r));
    const w = x1 - x0, h = y1 - y0;
    if (w < 1 || h < 1) return;
    const img = ctx.getImageData(x0, y0, w, h), d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x0 + x - cx, dy = y0 + y - cy, dist = Math.hypot(dx, dy) / r;
        if (dist > 1) continue;
        const i = (y * w + x) * 4, R = d[i], G = d[i + 1], B = d[i + 2];
        if (R > 60 && R > G * 1.4 && R > B * 1.4) {
          const t = dist < 0.8 ? 1 : (1 - dist) / 0.2;
          const dark = Math.min(G, B) * 0.9;
          d[i] = R + (dark - R) * t;
          d[i + 1] = G + (G * 0.85 - G) * t;
          d[i + 2] = B + (B * 0.85 - B) * t;
        }
      }
    }
    ctx.putImageData(img, x0, y0);
  }

  /**
   * The subject, as an alpha mask the size of a canvas, its edge softened: the model's mask (auto) stretched over the
   * whole picture (at k, its corner at autoAt), then the strokes painted on it and erased from it.
   */
  function subjectMask(w, h, strokes, k, full, auto, autoAt) {
    const m = document.createElement('canvas');
    m.width = w; m.height = h;
    const c = m.getContext('2d');
    const found = auto && masks.get(auto);
    if (found) {
      c.imageSmoothingQuality = 'high';
      c.drawImage(found, (autoAt ? autoAt[0] : 0) * k, (autoAt ? autoAt[1] : 0) * k, full ? full[0] : w, full ? full[1] : h);
    }
    c.lineCap = 'round';
    c.lineJoin = 'round';

    /** A soft stroke (soft, 0 to 100) is drawn apart and blurred by up to its own radius. */
    const draw = (g, s) => {
      g.strokeStyle = '#fff';
      g.lineWidth = Math.max(1, s.r * 2 * k);
      g.beginPath();
      s.pts.forEach((p, i) => (i ? g.lineTo(p[0] * k, p[1] * k) : g.moveTo(p[0] * k, p[1] * k)));
      if (s.pts.length === 1) g.lineTo(s.pts[0][0] * k + 0.1, s.pts[0][1] * k);
      g.stroke();
    };
    strokes.forEach((s) => {
      c.globalCompositeOperation = s.keep ? 'source-over' : 'destination-out';
      if (!s.soft) { draw(c, s); return; }
      const t = document.createElement('canvas');
      t.width = w; t.height = h;
      const tg = t.getContext('2d');
      tg.lineCap = 'round';
      tg.lineJoin = 'round';
      draw(tg, s);
      c.filter = 'blur(' + Math.max(0.5, (s.soft / 100) * s.r * k).toFixed(1) + 'px)';
      c.drawImage(t, 0, 0);
      c.filter = 'none';
      t.width = 0;
    });
    const soft = Math.max(1, Math.round(Math.min(full ? full[0] : w, full ? full[1] : h) / 300));
    const f = document.createElement('canvas');
    f.width = w; f.height = h;
    const fc = f.getContext('2d');
    fc.filter = 'blur(' + soft + 'px)';
    fc.drawImage(m, 0, 0);
    m.width = 0;
    return f;
  }

  function background(ctx, bg, k, full) {
    const w = ctx.canvas.width, h = ctx.canvas.height;
    const mask = subjectMask(w, h, bg.strokes, k, full, bg.auto, bg.autoAt);
    const subject = document.createElement('canvas');
    subject.width = w; subject.height = h;
    const sc = subject.getContext('2d');
    sc.drawImage(ctx.canvas, 0, 0);
    sc.globalCompositeOperation = 'destination-in';
    sc.drawImage(mask, 0, 0);
    ctx.save();
    if (bg.mode === 'blur') {
      const amount = Math.max(1, (bg.amount || 12) * k);
      const blurred = document.createElement('canvas');
      blurred.width = w; blurred.height = h;
      const bc = blurred.getContext('2d');
      bc.filter = 'blur(' + amount.toFixed(1) + 'px)';
      bc.drawImage(ctx.canvas, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(blurred, 0, 0);
      blurred.width = 0;
    } else if (bg.mode === 'replace') {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = bg.color || '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.clearRect(0, 0, w, h);
    }
    ctx.drawImage(subject, 0, 0);
    ctx.restore();
    subject.width = 0;
    mask.width = 0;
  }

  /** A copy of src with the fixes and the background done (src itself when there's nothing to do). */
  function apply(src, k, fixes, bg, full) {
    if (!isBusy(fixes, bg)) return src;
    const out = document.createElement('canvas');
    out.width = src.width; out.height = src.height;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0);
    (fixes || []).forEach((op) => { if (op.t === 'heal') heal(ctx, op, k); else if (op.t === 'redeye') redeye(ctx, op, k); });
    if (bg && bg.mode !== 'none' && hasSubject(bg)) background(ctx, bg, k, full);
    return out;
  }

  window.PE_retouch = { apply, subjectMask, isBusy, hasSubject, masks };
})();
