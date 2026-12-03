/*
|--------------------------------------------------------------------------
| Marks
|--------------------------------------------------------------------------
|
| window.LOS_marks: how a mark is drawn on a picture, shared by Screenshot's markup and Photos' Mark up. A mark is a
| plain object in the picture's pixels:
|
|   { t: 'pen' | 'hl', color, size, pts: [[x, y], ...], arrow }     a pen or highlighter stroke (arrow: 'end' or
|                                                                    'both' puts arrowheads on a pen's ends)
|   { t: 'arrow' | 'line' | 'rect' | 'ellipse', color, size, a, b }  a shape from point a to point b (an arrow with
|                                                                    both: true has a head at each end)
|   { t: 'shape', kind, fill, feel, seed, color, size, a, b }         a shape in the box from a to b:
|       kind: line, triangle, rtriangle, rect, rrect, diamond, pentagon, hexagon, star, ellipse
|       fill: none, solid, soft (an outline with a light fill of its colour)
|       feel: normal, dashed, dotted, sketch (drawn by hand: two wobbly strokes), spongy (stippled dots)
|       seed: fixes the wobble and the dots, so the shape is drawn the same every time and at every size
|   { t: 'text', color, size, x, y, text, font }                      text (font: a family; none for the system's)
|   { t: 'blur' | 'pixelate', x, y, w, h }                            blocks too big for text under them to be read
|   { t: 'soft', x, y, w, h, amount }                                 a soft blur (amount: its radius in pixels)
|
| draw() reads the canvas under a blur, so marks are drawn in order on the picture itself, with no transform set.
|
*/
(function () {
  /** Photos' palette, as Windows' editor: warm colours, then cool ones and the greys, eight a row. */
  const PALETTE = ['#FFD82E', '#FFAE1F', '#F7631E', '#E31C2C', '#5E2D91', '#9549B8', '#D11A7A', '#C4004D',
    '#4CC9F5', '#0A7BE0', '#0050B5', '#86C40C', '#10A846', '#F2F2F2', '#B5B5B5', '#202020'];
  const COLORS = ['#111111', '#FFFFFF', '#E3342F', '#F59E0B', '#16A34A', '#2F6FD6', '#7C3AED', '#DB2777', '#0891B2', '#8C929C', '#92400E', '#FACC15'];
  const SHAPES = [
    { id: 'arrow', label: 'Arrow', icon: 'arrow' },
    { id: 'rect', label: 'Rectangle', icon: 'square' },
    { id: 'ellipse', label: 'Ellipse', icon: 'circle' },
    { id: 'line', label: 'Line', icon: 'line' },
  ];

  /** A rectangle with its width and height made positive. */
  const norm = (r) => ({ x: Math.min(r.x, r.x + r.w), y: Math.min(r.y, r.y + r.h), w: Math.abs(r.w), h: Math.abs(r.h) });
  /** An arrowhead at point b, coming from point a. */
  function head(c, a, b, size) {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const len = Math.max(12, size * 4);
    [-0.45, 0.45].forEach((d) => { c.moveTo(b[0], b[1]); c.lineTo(b[0] - len * Math.cos(ang + d), b[1] - len * Math.sin(ang + d)); });
  }
  /** For a stroke's end: a point far enough back along it to give the end a steady direction. */
  function back(pts, fromEnd, dist) {
    const n = pts.length;
    const p0 = fromEnd ? pts[n - 1] : pts[0];
    for (let i = 1; i < n; i++) {
      const p = fromEnd ? pts[n - 1 - i] : pts[i];
      if (Math.hypot(p[0] - p0[0], p[1] - p0[1]) >= dist) return p;
    }
    return fromEnd ? pts[0] : pts[n - 1];
  }
  /** A small seeded random number source (mulberry32), for a sketch's wobble and a sponge's dots. */
  function rng(seed) {
    let a = (seed >>> 0) || 1;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * A shape's outline as points: { pts, closed }. Polygons by their corners; the rounded rectangle and the ellipse
   * as many short sides, so every feel (sketch, sponge) works on them the same way. The line runs from a to b.
   */
  function outline(op) {
    if (op.kind === 'line') return { pts: [op.a, op.b], closed: false };
    const x = Math.min(op.a[0], op.b[0]), y = Math.min(op.a[1], op.b[1]);
    const w = Math.abs(op.b[0] - op.a[0]), h = Math.abs(op.b[1] - op.a[1]);
    const cx = x + w / 2, cy = y + h / 2;
    const ring = (n, r, turn) => Array.from({ length: n }, (_, i) => {
      const t = turn + (i * Math.PI * 2) / n;
      return [cx + Math.cos(t) * (w / 2) * (r ? r(i) : 1), cy + Math.sin(t) * (h / 2) * (r ? r(i) : 1)];
    });
    let pts;
    switch (op.kind) {
      case 'triangle': pts = [[cx, y], [x + w, y + h], [x, y + h]]; break;
      case 'rtriangle': pts = [[x, y], [x + w, y + h], [x, y + h]]; break;
      case 'diamond': pts = [[cx, y], [x + w, cy], [cx, y + h], [x, cy]]; break;
      case 'pentagon': pts = ring(5, null, -Math.PI / 2); break;
      case 'hexagon': pts = ring(6, null, 0); break;
      case 'star': pts = ring(10, (i) => (i % 2 ? 0.42 : 1), -Math.PI / 2); break;
      case 'ellipse': pts = ring(72, null, 0); break;
      case 'rrect': {
        const r = Math.min(w, h) * 0.2;
        pts = [];
        [[x + w - r, y + r, -Math.PI / 2], [x + w - r, y + h - r, 0], [x + r, y + h - r, Math.PI / 2], [x + r, y + r, Math.PI]].forEach(([ax, ay, a0]) => {
          for (let i = 0; i <= 8; i++) { const t = a0 + (i / 8) * (Math.PI / 2); pts.push([ax + Math.cos(t) * r, ay + Math.sin(t) * r]); }
        });
        break;
      }
      default: pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    }
    return { pts, closed: true };
  }

  /** The outline cut into short steps (for the wobble and the dots), each about step long. */
  function walk(o, step) {
    const src = o.closed ? o.pts.concat([o.pts[0]]) : o.pts;
    const out = [src[0]];
    for (let i = 1; i < src.length; i++) {
      const [ax, ay] = src[i - 1], [bx, by] = src[i];
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step));
      for (let j = 1; j <= n; j++) out.push([ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n]);
    }
    return out;
  }

  /** Draws a shape mark: its fill, then its outline with the feel chosen. */
  function drawShape(c, op) {
    const o = outline(op);
    const size = Math.max(0.5, op.size);
    const path = (pts, closed) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))); if (closed) c.closePath(); };
    if (o.closed && (op.fill === 'solid' || op.fill === 'soft')) {
      c.fillStyle = op.color;
      c.globalAlpha = op.fill === 'soft' ? 0.28 : 1;
      path(o.pts, true);
      c.fill();
      c.globalAlpha = 1;
      if (op.fill === 'solid' && (op.feel || 'normal') === 'normal') return;
    }
    c.strokeStyle = op.color;
    c.fillStyle = op.color;
    c.lineWidth = size;
    const feel = op.feel || 'normal';
    const rand = rng(op.seed || 1);
    if (feel === 'dashed' || feel === 'dotted' || feel === 'normal') {
      if (feel === 'dashed') c.setLineDash([size * 3, size * 2.2]);
      if (feel === 'dotted') { c.setLineDash([0.01, size * 2.2]); c.lineCap = 'round'; }
      path(o.pts, o.closed);
      c.stroke();
      c.setLineDash([]);
    } else if (feel === 'sketch') {
      const step = Math.max(6, size * 5);
      const amp = size * 0.7 + 1;
      c.lineWidth = Math.max(0.5, size * 0.8);
      for (let pass = 0; pass < 2; pass++) {
        const pts = walk(o, step).map((p) => [p[0] + (rand() - 0.5) * 2 * amp, p[1] + (rand() - 0.5) * 2 * amp]);
        path(pts, false);
        c.stroke();
      }
    } else if (feel === 'spongy') {
      const step = Math.max(1.5, size * 0.6);
      walk(o, step).forEach((p) => {
        for (let k = 0; k < 2; k++) {
          const r = size * (0.15 + rand() * 0.35);
          const dx = (rand() - 0.5) * size * 1.6, dy = (rand() - 0.5) * size * 1.6;
          c.globalAlpha = 0.45 + rand() * 0.55;
          c.beginPath();
          c.arc(p[0] + dx, p[1] + dy, r, 0, Math.PI * 2);
          c.fill();
        }
      });
      c.globalAlpha = 1;
    }
  }

  const fontOf = (op) => op.size + 'px ' + (op.font ? '"' + String(op.font).replace(/"/g, '') + '", ' : '') + 'system-ui, "Segoe UI", sans-serif';

  /** Draws one mark on a canvas context. */
  function draw(c, op) {
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    if (op.t === 'pen' || op.t === 'hl') {
      c.strokeStyle = op.color;
      c.lineWidth = op.t === 'hl' ? op.size * 4 : op.size;
      if (op.t === 'hl') { c.globalAlpha = 0.4; c.lineCap = 'square'; }
      c.beginPath();
      op.pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
      if (op.pts.length === 1) c.lineTo(op.pts[0][0] + 0.1, op.pts[0][1]);
      if (op.t === 'pen' && op.arrow && op.pts.length > 1) {
        const n = op.pts.length, d = Math.max(10, op.size * 3);
        head(c, back(op.pts, true, d), op.pts[n - 1], op.size);
        if (op.arrow === 'both') head(c, back(op.pts, false, d), op.pts[0], op.size);
      }
      c.stroke();
    } else if (op.t === 'line' || op.t === 'arrow') {
      c.strokeStyle = op.color;
      c.lineWidth = op.size;
      c.beginPath();
      c.moveTo(op.a[0], op.a[1]);
      c.lineTo(op.b[0], op.b[1]);
      if (op.t === 'arrow') {
        head(c, op.a, op.b, op.size);
        if (op.both) head(c, op.b, op.a, op.size);
      }
      c.stroke();
    } else if (op.t === 'rect') {
      c.strokeStyle = op.color;
      c.lineWidth = op.size;
      c.strokeRect(Math.min(op.a[0], op.b[0]), Math.min(op.a[1], op.b[1]), Math.abs(op.b[0] - op.a[0]), Math.abs(op.b[1] - op.a[1]));
    } else if (op.t === 'ellipse') {
      c.strokeStyle = op.color;
      c.lineWidth = op.size;
      c.beginPath();
      c.ellipse((op.a[0] + op.b[0]) / 2, (op.a[1] + op.b[1]) / 2, Math.abs(op.b[0] - op.a[0]) / 2, Math.abs(op.b[1] - op.a[1]) / 2, 0, 0, Math.PI * 2);
      c.stroke();
    } else if (op.t === 'shape') {
      drawShape(c, op);
    } else if (op.t === 'text') {
      c.fillStyle = op.color;
      c.font = fontOf(op);
      c.textBaseline = 'top';
      String(op.text).split('\n').forEach((line, i) => c.fillText(line, op.x, op.y + i * op.size * 1.25));
    } else if (op.t === 'blur' || op.t === 'pixelate') {
      const r = norm(op);
      if (r.w >= 1 && r.h >= 1) {
        /** Blocks a tenth of the box's short side (8 pixels at least), so they look the same at any size it's drawn at. */
        const k = Math.max(8, Math.round(Math.min(r.w, r.h) / 10));
        const small = document.createElement('canvas');
        small.width = Math.max(1, Math.round(r.w / k));
        small.height = Math.max(1, Math.round(r.h / k));
        small.getContext('2d').drawImage(c.canvas, r.x, r.y, r.w, r.h, 0, 0, small.width, small.height);
        c.imageSmoothingEnabled = false;
        c.drawImage(small, 0, 0, small.width, small.height, r.x, r.y, r.w, r.h);
      }
    } else if (op.t === 'soft') {
      const r = norm(op);
      if (r.w >= 1 && r.h >= 1) {
        const a = Math.max(2, op.amount || Math.min(r.w, r.h) / 10);
        const pad = Math.ceil(a * 2);
        const sx = Math.max(0, Math.floor(r.x - pad)), sy = Math.max(0, Math.floor(r.y - pad));
        const sw = Math.min(c.canvas.width, Math.ceil(r.x + r.w + pad)) - sx, sh = Math.min(c.canvas.height, Math.ceil(r.y + r.h + pad)) - sy;
        if (sw > 0 && sh > 0) {
          const part = document.createElement('canvas');
          part.width = sw; part.height = sh;
          const pc = part.getContext('2d');
          pc.filter = 'blur(' + a.toFixed(1) + 'px)';
          pc.drawImage(c.canvas, sx, sy, sw, sh, 0, 0, sw, sh);
          c.beginPath();
          c.rect(r.x, r.y, r.w, r.h);
          c.clip();
          c.drawImage(part, sx, sy);
          part.width = 0; part.height = 0;
        }
      }
    }
    c.restore();
  }

  /** The box a mark covers. */
  function box(op) {
    if (op.pts) {
      const xs = op.pts.map((p) => p[0]), ys = op.pts.map((p) => p[1]);
      const pad = (op.t === 'hl' ? op.size * 2 : op.size / 2) + 2;
      return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + 2 * pad, h: Math.max(...ys) - Math.min(...ys) + 2 * pad };
    }
    if (op.a) { const p = op.size / 2 + 2; return { x: Math.min(op.a[0], op.b[0]) - p, y: Math.min(op.a[1], op.b[1]) - p, w: Math.abs(op.b[0] - op.a[0]) + 2 * p, h: Math.abs(op.b[1] - op.a[1]) + 2 * p }; }
    if (op.t === 'text') {
      const lines = String(op.text).split('\n');
      return { x: op.x, y: op.y, w: Math.max(...lines.map((l) => l.length)) * op.size * 0.6, h: lines.length * op.size * 1.25 };
    }
    return norm(op);
  }

  /** Whether a point (within slack pixels) touches a mark: near a stroke's points or a shape's line, inside a box. */
  function hit(op, x, y, slack) {
    const s = slack || 6;
    const near = (ax, ay, bx, by, w) => {
      const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
      return Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) <= w;
    };
    if (op.pts) {
      const w = (op.t === 'hl' ? op.size * 2 : op.size / 2) + s;
      if (op.pts.length === 1) return Math.hypot(x - op.pts[0][0], y - op.pts[0][1]) <= w;
      for (let i = 1; i < op.pts.length; i++) if (near(op.pts[i - 1][0], op.pts[i - 1][1], op.pts[i][0], op.pts[i][1], w)) return true;
      return false;
    }
    if (op.t === 'line' || op.t === 'arrow' || (op.t === 'shape' && op.kind === 'line')) return near(op.a[0], op.a[1], op.b[0], op.b[1], op.size / 2 + s);
    const b = box(op);
    return x >= b.x - s && x <= b.x + b.w + s && y >= b.y - s && y <= b.y + b.h + s;
  }

  /**
   * A copy of a mark with every point moved by fn([x, y]) -> [x, y] and its sizes multiplied by k: for drawing marks
   * kept in one space (a picture's frame) in another (the window, or the saved picture).
   */
  function mapped(op, fn, k) {
    const o = Object.assign({}, op);
    if (op.pts) o.pts = op.pts.map(fn);
    if (op.a) { o.a = fn(op.a); o.b = fn(op.b); }
    if (op.size != null) o.size = op.size * k;
    if (op.amount != null) o.amount = op.amount * k;
    if (op.t === 'text') { const p = fn([op.x, op.y]); o.x = p[0]; o.y = p[1]; }
    if (op.w != null && op.t !== 'text') {
      const p = fn([op.x, op.y]), q = fn([op.x + op.w, op.y + op.h]);
      Object.assign(o, norm({ x: p[0], y: p[1], w: q[0] - p[0], h: q[1] - p[1] }));
    }
    return o;
  }

  window.LOS_marks = { COLORS, PALETTE, SHAPES, norm, draw, box, hit, mapped };
})();
