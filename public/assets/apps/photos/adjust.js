/*
|--------------------------------------------------------------------------
| Photos: light, colour and filters
|--------------------------------------------------------------------------
|
| window.PE_adjust: the colour work behind Adjust and Filters, done by one WebGL fragment shader (or, without WebGL,
| the nearest the canvas's own filters can do). The values are those of the sliders, -100 to 100 with 0 doing nothing:
|
|   brightness, exposure, contrast, highlights, shadows, saturation, warmth, tint, sharpness  (in the shader)
|   vignette                                                                                 (drawn after the crop)
|
| A filter is a second grade on top (contrast, brightness, saturation, warmth, tint, black and white, a tone in the
| shadows and highlights, fading), mixed in by its strength. apply() works on a canvas or picture of any size: one
| bigger than the GPU takes is done in tiles that overlap by a few pixels, so sharpening has no seams.
|
*/
(function () {
  const ADJ = ['brightness', 'exposure', 'contrast', 'highlights', 'shadows', 'vignette', 'saturation', 'warmth', 'tint', 'sharpness'];

  /** The filters: [id, name, grade]. A grade's values are -1 to 1 (fade and the tones 0 to 1). */
  const FILTERS = [
    ['none', 'Original', null],
    ['vivid', 'Vivid', { con: 0.25, sat: 0.35 }],
    ['golden', 'Golden', { warm: 0.45, sat: 0.1, con: 0.1, htone: [0.03, 0.02, -0.02] }],
    ['bright', 'Bright', { bri: 0.28, con: -0.05, sat: 0.05 }],
    ['warmcon', 'Warm contrast', { con: 0.35, warm: 0.3 }],
    ['calm', 'Calm', { con: -0.2, sat: -0.25, fade: 0.3 }],
    ['coollight', 'Cool light', { bri: 0.15, warm: -0.35 }],
    ['vividcool', 'Vivid cool', { sat: 0.35, con: 0.2, warm: -0.3 }],
    ['dramatic', 'Dramatic', { con: 0.45, sat: -0.3, warm: -0.15 }],
    ['mono', 'Black and white', { mono: 1 }],
    ['monocool', 'Cool black and white', { mono: 1, tone: [-0.02, 0, 0.06], htone: [-0.01, 0, 0.03] }],
    ['monowarm', 'Sepia', { mono: 1, tone: [0.1, 0.05, -0.03], htone: [0.06, 0.02, -0.05] }],
    ['monohigh', 'Bold black and white', { mono: 1, con: 0.5 }],
    ['faded', 'Faded film', { fade: 0.6, sat: -0.2, con: -0.1 }],
    ['vintage', 'Vintage', { warm: 0.25, sat: -0.3, fade: 0.45, tint: 0.05 }],
  ];

  const VS = 'attribute vec2 p; varying vec2 v; void main() { v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }';
  const FS = [
    'precision highp float;',
    'varying vec2 v;',
    'uniform sampler2D u_img; uniform vec2 u_px;',
    'uniform float u_bri, u_exp, u_con, u_hi, u_sh, u_sat, u_warm, u_tint, u_sharp;',
    'uniform float u_fs, u_fcon, u_fbri, u_fsat, u_fwarm, u_ftint, u_ffade, u_fmono;',
    'uniform vec3 u_ftone, u_fhtone;',
    'float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }',
    'vec3 grade(vec3 c, float bri, float con, float sat, float warm, float tint) {',
    '  c = pow(max(c, 0.0), vec3(exp2(-bri * 0.8)));',
    '  float k = con >= 0.0 ? 1.0 + con : 1.0 + con * 0.8;',
    '  c = (c - 0.5) * k + 0.5;',
    '  float l = luma(c);',
    '  c = mix(vec3(l), c, 1.0 + sat);',
    '  c.r += warm * 0.10; c.b -= warm * 0.10;',
    '  c.g -= tint * 0.08; c.r += tint * 0.03; c.b += tint * 0.03;',
    '  return c;',
    '}',
    'void main() {',
    '  vec4 t = texture2D(u_img, v);',
    '  vec3 c = t.rgb;',
    '  if (u_sharp != 0.0) {',
    '    vec3 b = (texture2D(u_img, v + vec2(u_px.x, 0.0)).rgb + texture2D(u_img, v - vec2(u_px.x, 0.0)).rgb +',
    '              texture2D(u_img, v + vec2(0.0, u_px.y)).rgb + texture2D(u_img, v - vec2(0.0, u_px.y)).rgb) * 0.25;',
    '    c = u_sharp > 0.0 ? c + (c - b) * u_sharp * 1.6 : mix(c, b, -u_sharp * 0.9);',
    '  }',
    '  c *= exp2(u_exp * 1.5);',
    '  float l = luma(clamp(c, 0.0, 1.0));',
    '  c += u_hi * 0.35 * smoothstep(0.45, 1.0, l);',
    '  c += u_sh * 0.35 * (1.0 - smoothstep(0.0, 0.55, l));',
    '  c = clamp(grade(c, u_bri, u_con, u_sat, u_warm, u_tint), 0.0, 1.0);',
    '  if (u_fs > 0.0) {',
    '    vec3 f = grade(c, u_fbri, u_fcon, u_fsat, u_fwarm, u_ftint);',
    '    float fl = luma(clamp(f, 0.0, 1.0));',
    '    if (u_fmono > 0.5) f = vec3(fl);',
    '    f += u_ftone * (1.0 - fl) + u_fhtone * fl;',
    '    f = u_ffade * 0.18 + f * (1.0 - u_ffade * 0.25);',
    '    c = mix(c, clamp(f, 0.0, 1.0), u_fs);',
    '  }',
    '  gl_FragColor = vec4(c, t.a);',
    '}',
  ].join('\n');

  const neutral = () => Object.fromEntries(ADJ.map((k) => [k, 0]));
  const gradeOf = (id) => (FILTERS.find((f) => f[0] === id) || FILTERS[0])[2];
  /** Whether the shader has anything to do (the vignette is drawn apart). */
  function busyColour(adj, filter) {
    return ADJ.some((k) => k !== 'vignette' && adj[k]) || (!!filter && filter.id !== 'none' && filter.s > 0);
  }

  let engine;
  /** The WebGL side, made once; null where the browser has no WebGL. */
  function gl() {
    if (engine !== undefined) return engine;
    engine = null;
    try {
      const cv = document.createElement('canvas');
      const g = cv.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
      if (!g) return null;
      const sh = (type, src) => { const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s)); return s; };
      const prog = g.createProgram();
      g.attachShader(prog, sh(g.VERTEX_SHADER, VS));
      g.attachShader(prog, sh(g.FRAGMENT_SHADER, FS));
      g.linkProgram(prog);
      if (!g.getProgramParameter(prog, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(prog));
      g.useProgram(prog);
      const buf = g.createBuffer();
      g.bindBuffer(g.ARRAY_BUFFER, buf);
      g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
      const loc = g.getAttribLocation(prog, 'p');
      g.enableVertexAttribArray(loc);
      g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
      const tex = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, tex);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
      const u = {};
      ['u_img', 'u_px', 'u_bri', 'u_exp', 'u_con', 'u_hi', 'u_sh', 'u_sat', 'u_warm', 'u_tint', 'u_sharp', 'u_fs', 'u_fcon', 'u_fbri', 'u_fsat', 'u_fwarm', 'u_ftint', 'u_ffade', 'u_fmono', 'u_ftone', 'u_fhtone']
        .forEach((n) => { u[n] = g.getUniformLocation(prog, n); });
      const max = Math.min(4096, g.getParameter(g.MAX_TEXTURE_SIZE) || 2048, g.getParameter(g.MAX_VIEWPORT_DIMS)[0] || 2048);
      engine = { cv, g, u, max };
    } catch (e) {
      console.warn('Photos: no WebGL, using the canvas filters', e);
      engine = null;
    }
    return engine;
  }

  function setUniforms(E, adj, filter) {
    const { g, u } = E;
    const n = (k) => (adj[k] || 0) / 100;
    g.uniform1f(u.u_bri, n('brightness'));
    g.uniform1f(u.u_exp, n('exposure'));
    g.uniform1f(u.u_con, n('contrast'));
    g.uniform1f(u.u_hi, n('highlights'));
    g.uniform1f(u.u_sh, n('shadows'));
    g.uniform1f(u.u_sat, n('saturation'));
    g.uniform1f(u.u_warm, n('warmth'));
    g.uniform1f(u.u_tint, n('tint'));
    g.uniform1f(u.u_sharp, n('sharpness'));
    const f = filter && filter.id !== 'none' ? gradeOf(filter.id) : null;
    g.uniform1f(u.u_fs, f ? (filter.s == null ? 1 : filter.s / 100) : 0);
    const fv = (k) => (f && f[k]) || 0;
    g.uniform1f(u.u_fcon, fv('con'));
    g.uniform1f(u.u_fbri, fv('bri'));
    g.uniform1f(u.u_fsat, fv('sat'));
    g.uniform1f(u.u_fwarm, fv('warm'));
    g.uniform1f(u.u_ftint, fv('tint'));
    g.uniform1f(u.u_ffade, fv('fade'));
    g.uniform1f(u.u_fmono, fv('mono'));
    const t = (f && f.tone) || [0, 0, 0], ht = (f && f.htone) || [0, 0, 0];
    g.uniform3f(u.u_ftone, t[0], t[1], t[2]);
    g.uniform3f(u.u_fhtone, ht[0], ht[1], ht[2]);
  }

  /** One pass: src (w × h, no bigger than E.max) through the shader, drawn into ctx at dx, dy. */
  function pass(E, src, sx, sy, w, h, ctx, dx, dy, cut) {
    const { cv, g, u } = E;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    g.viewport(0, 0, w, h);
    let tile = src;
    if (sx || sy || (src.width !== w || src.height !== h)) {
      tile = document.createElement('canvas');
      tile.width = w; tile.height = h;
      tile.getContext('2d').drawImage(src, sx, sy, w, h, 0, 0, w, h);
    }
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, tile);
    g.uniform1i(u.u_img, 0);
    g.uniform2f(u.u_px, 1 / w, 1 / h);
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
    const c = cut || { x: 0, y: 0, w, h };
    ctx.drawImage(cv, c.x, c.y, c.w, c.h, dx + c.x, dy + c.y, c.w, c.h);
    if (tile !== src) { tile.width = 0; tile.height = 0; }
  }

  /** The canvas filters' nearest match, where there's no WebGL (no highlights, shadows, tint or sharpening). */
  function cssFilter(adj, filter) {
    const n = (k) => (adj[k] || 0) / 100;
    const f = filter && filter.id !== 'none' ? gradeOf(filter.id) : null;
    const s = f ? (filter.s == null ? 1 : filter.s / 100) : 0;
    const fv = (k) => ((f && f[k]) || 0) * s;
    const parts = [
      'brightness(' + (Math.pow(2, n('exposure') * 1.5) * (1 + (n('brightness') + fv('bri')) * 0.4)).toFixed(3) + ')',
      'contrast(' + (1 + n('contrast') + fv('con')).toFixed(3) + ')',
      'saturate(' + Math.max(0, 1 + n('saturation') + fv('sat')).toFixed(3) + ')',
    ];
    if (fv('mono')) parts.push('grayscale(' + fv('mono').toFixed(3) + ')');
    const warm = n('warmth') + fv('warm');
    if (warm > 0) parts.push('sepia(' + (warm * 0.35).toFixed(3) + ')');
    return parts.join(' ');
  }

  /**
   * src's colours with the adjustments and the filter, as a new canvas of the same size (out, when given, is drawn
   * into instead). The vignette isn't part of this: vignette() draws it once the picture has its final shape.
   */
  function apply(src, adj, filter, out) {
    const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
    const dst = out || document.createElement('canvas');
    if (dst.width !== w || dst.height !== h) { dst.width = w; dst.height = h; }
    const ctx = dst.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    if (!busyColour(adj, filter)) { ctx.drawImage(src, 0, 0, w, h); return dst; }
    const E = gl();
    if (!E) {
      ctx.filter = cssFilter(adj, filter);
      ctx.drawImage(src, 0, 0, w, h);
      ctx.filter = 'none';
      return dst;
    }
    setUniforms(E, adj, filter);
    if (w <= E.max && h <= E.max) { pass(E, src, 0, 0, w, h, ctx, 0, 0); return dst; }
    /** In tiles, each read 4 pixels wider on every side so sharpening sees its neighbours, and drawn without them. */
    const pad = 4, step = E.max - 2 * pad;
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const sx = Math.max(0, x - pad), sy = Math.max(0, y - pad);
        const tw = Math.min(w, x + step + pad) - sx, th = Math.min(h, y + step + pad) - sy;
        pass(E, src, sx, sy, tw, th, ctx, sx, sy, { x: x - sx, y: y - sy, w: Math.min(step, w - x), h: Math.min(step, h - y) });
      }
    }
    return dst;
  }

  /** The vignette over x, y, w, h: darker edges for 1 to 100, lighter ones for -1 to -100. */
  function vignette(ctx, x, y, w, h, v) {
    if (!v) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale(w / 2, h / 2);
    const g = ctx.createRadialGradient(0, 0, 0.35, 0, 0, 1.45);
    const a = Math.min(1, Math.abs(v) / 100) * 0.75;
    const c = v > 0 ? '0, 0, 0' : '255, 255, 255';
    g.addColorStop(0, 'rgba(' + c + ', 0)');
    g.addColorStop(1, 'rgba(' + c + ', ' + a.toFixed(3) + ')');
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  /**
   * Auto enhance: slider values for a picture, from a small copy of it, kept gentle. The darkest and brightest 1% set
   * how far contrast stretches, an average light well off the middle sets exposure, clipped ends ask for shadows or highlights, a dull picture
   * gets some saturation, and a colour cast (more red than blue, or the other way) is warmed or cooled away.
   */
  function auto(src) {
    const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
    const f = Math.min(1, Math.sqrt(40000 / (w0 * h0)));
    const w = Math.max(1, Math.round(w0 * f)), h = Math.max(1, Math.round(h0 * f));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const hist = new Uint32Array(256);
    let r = 0, b = 0, sat = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 16) continue;
      const R = d[i], G = d[i + 1], B = d[i + 2];
      hist[Math.round(0.2126 * R + 0.7152 * G + 0.0722 * B)]++;
      const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      sat += mx ? (mx - mn) / mx : 0;
      r += R; b += B; n++;
    }
    if (!n) return neutral();
    const pct = (p) => { let acc = 0; for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= n * p) return i / 255; } return 1; };
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += hist[i] * i;
    const mean = sum / n / 255, lo = pct(0.01), hi = pct(0.99), p5 = pct(0.05), p95 = pct(0.95);
    const out = neutral();
    const range = Math.max(0.05, hi - lo);
    out.contrast = Math.round(Math.max(0, Math.min(25, (0.95 / range - 1) * 40)));
    /** Only a picture clearly too dark or too bright is moved, and only halfway: a misty or night photo is meant so. */
    if (Math.abs(mean - 0.5) > 0.12) out.exposure = Math.round(Math.max(-20, Math.min(25, (Math.log2(0.5 / Math.max(0.02, mean)) / 1.5) * 50)));
    if (p5 < 0.08) out.shadows = 15;
    if (p95 > 0.95) out.highlights = -20;
    if (sat / n < 0.25) out.saturation = 15;
    const cast = (r - b) / n / 255;
    out.warmth = Math.round(Math.max(-30, Math.min(30, -cast * 150)));
    cv.width = 0; cv.height = 0;
    return out;
  }

  window.PE_adjust = { ADJ, FILTERS, neutral, busyColour, apply, vignette, auto, hasGL: () => !!gl() };
})();
