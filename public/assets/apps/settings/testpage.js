/**
 * The printer test page
 *
 * LOS_testPage({ printer, account }) resolves to a one-page A4 PDF (a Blob) for Settings > Printers > Print a test page.
 * It is drawn with pdf-lib, loaded the first time a page is printed. Everything is a vector: the inks are real CMYK
 * (a cyan block is cyan ink alone, the grey steps black ink alone), the text is black ink in Helvetica, and the
 * gradients are fine strips. The page checks, top to bottom: each ink from 100% to 10% and the colours they mix,
 * gradients, grey steps, detail (a star, hairlines, small type), alignment of the colours to black, size (a 10 cm and
 * a 4 inch ruler) and large even areas, inside a dashed frame 6 mm from every edge.
 */
(function () {
  'use strict';

  const PDFLIB = window.LOS_BASE + 'assets/vendor/pdf-lib-1.17.1.min.js';
  const KITE = window.LOS_BASE + 'assets/img/kite-blue.svg';
  let loading = null;

  /** pdf-lib, loaded once. */
  function lib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (!loading) {
      loading = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = PDFLIB;
        s.onload = () => resolve(window.PDFLib);
        s.onerror = () => { loading = null; reject(new Error('The test page couldn’t be made.')); };
        document.head.appendChild(s);
      });
    }
    return loading;
  }

  /** The kite's outline (its one path), or null when the file can't be read: the page then goes without it. */
  async function kitePath() {
    try {
      const svg = await (await fetch(KITE)).text();
      const m = /\sd="([^"]+)"/.exec(svg);
      return m ? m[1] : null;
    } catch (e) {
      return null;
    }
  }

  /** Helvetica can only write Latin-1: anything else (a narrow space in a time, say) becomes a plain space. */
  const latin = (t) => String(t).replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');

  window.LOS_testPage = async function (info) {
    const P = await lib();
    const { PDFDocument, StandardFonts, cmyk, rgb } = P;
    const doc = await PDFDocument.create();
    doc.setTitle('LiteOS printer test page');
    doc.setCreator('LiteOS');
    const MM = 72 / 25.4;
    const page = doc.addPage([210 * MM, 297 * MM]);
    const H = 297;
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);

    /** Inks. Text and lines are black ink only, so a colour fault never hides the words. */
    const K = (t) => cmyk(0, 0, 0, t);
    const INK = { C: (t) => cmyk(t, 0, 0, 0), M: (t) => cmyk(0, t, 0, 0), Y: (t) => cmyk(0, 0, t, 0), K };
    const TEXT = K(0.92), MUTED = K(0.6), RULE = K(0.25);
    const BLUE = rgb(0x2F / 255, 0x6F / 255, 0xD6 / 255);

    /** Drawing in millimetres from the top left, as the page is laid out. */
    const rect = (x, y, w, h, color) => page.drawRectangle({ x: x * MM, y: (H - y - h) * MM, width: w * MM, height: h * MM, color });
    const box = (x, y, w, h, borderColor, borderWidth, dash) => page.drawRectangle({ x: x * MM, y: (H - y - h) * MM, width: w * MM, height: h * MM, borderColor, borderWidth, borderDashArray: dash });
    const line = (x1, y1, x2, y2, color, pt) => page.drawLine({ start: { x: x1 * MM, y: (H - y1) * MM }, end: { x: x2 * MM, y: (H - y2) * MM }, thickness: pt, color });
    const ring = (cx, cy, r, color, pt) => page.drawCircle({ x: cx * MM, y: (H - cy) * MM, size: r * MM, borderColor: color, borderWidth: pt });
    const shape = (d, color) => page.drawSvgPath(d, { x: 0, y: H * MM, scale: MM, color });
    /** size in millimetres (the cap-to-baseline em), anchored start, middle or end at x. */
    const text = (x, y, t, size, o) => {
      o = o || {};
      const f = o.bold ? bold : font;
      const s = latin(t);
      const w = f.widthOfTextAtSize(s, size * MM) / MM;
      const at = o.a === 'middle' ? x - w / 2 : o.a === 'end' ? x - w : x;
      page.drawText(s, { x: at * MM, y: (H - y) * MM, size: size * MM, font: f, color: o.color || TEXT });
      return w;
    };
    const M = 12, W = 210 - 2 * M;
    const section = (y, title, hint) => { const w = text(M, y, title.toUpperCase(), 2.5, { bold: true }); text(M + w + 3, y, hint, 2.5, { color: MUTED }); };

    /** The frame 6 mm in from the paper's edge, and crop marks outside its corners. */
    box(6, 6, 198, 285, K(0.35), 0.5, [2.8, 2.8]);
    for (const [x, y, dx, dy] of [[6, 6, 1, 1], [204, 6, -1, 1], [6, 291, 1, -1], [204, 291, -1, -1]]) {
      line(x, y - 4 * dy, x, y - dy, TEXT, 0.7);
      line(x - 4 * dx, y, x - dx, y, TEXT, 0.7);
    }

    /** Header: the kite, the title, and which printer, when, from whom and on what paper. */
    const kite = await kitePath();
    if (kite) page.drawSvgPath(kite, { x: M * MM, y: (H - 14) * MM, scale: (13 * MM) / 512, color: BLUE });
    text(M + 16, 20.2, 'LiteOS', 3.2, { bold: true, color: BLUE });
    text(M + 16, 27, 'Printer test page', 6.4, { bold: true });
    const when = new Date().toLocaleString([], { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    [['Printer', info.printer], ['Printed', when], ['From', info.account], ['Paper', 'A4, print at 100% (actual size)']].forEach(([k, v], i) => {
      const y = 15.5 + i * 3.9;
      text(130, y, k, 2.4, { color: MUTED });
      text(146, y, v || '', 2.4);
    });
    line(M, 34, 210 - M, 34, TEXT, 1);

    /** Colour: each ink from 100% to 10%, and beside them the colours two or more inks make. */
    let y = 42;
    section(y, 'Colour', 'every block should be even, with no stripes, streaks or blotches');
    const cw = 13.2, chh = 8.4, gx = M + 7;
    const LETTER = { C: cmyk(1, 0, 0, 0), M: cmyk(0, 1, 0, 0), Y: cmyk(0, 0, 0.9, 0.2), K: TEXT };
    ['C', 'M', 'Y', 'K'].forEach((k, r) => {
      const ry = y + 3.5 + r * (chh + 1.6);
      text(M + 1.5, ry + chh / 2 + 1.2, k, 3.4, { bold: true, color: LETTER[k] });
      for (let i = 0; i < 10; i++) rect(gx + i * (cw + 0.8), ry, cw, chh, INK[k](1 - i * 0.1));
    });
    for (let i = 0; i < 10; i++) text(gx + i * (cw + 0.8) + cw / 2, y + 3.5 + 4 * (chh + 1.6) + 2.4, (100 - i * 10) + '%', 2.1, { color: MUTED, a: 'middle' });
    const mx = gx + 10 * (cw + 0.8) + 4;
    [['Red', cmyk(0, 1, 1, 0)], ['Green', cmyk(1, 0, 1, 0)], ['Blue', cmyk(1, 1, 0, 0)], ['Rich black', cmyk(0.6, 0.4, 0.4, 1)]].forEach(([n, c], i) => {
      const yy = y + 3.5 + i * (chh + 1.6);
      rect(mx, yy, chh, chh, c);
      text(mx + chh + 2, yy + chh / 2 + 0.9, n, 2.4);
    });

    /** Gradients, as fine strips of one ink rising from bare paper, and the spectrum. */
    y = 96;
    section(y, 'Gradients', 'should change smoothly, without bands or jumps');
    const STRIPS = 180;
    const hue = (t) => {
      const h = t * 6, i = Math.floor(h) % 6, f = h - Math.floor(h);
      return [[1, f, 0], [1 - f, 1, 0], [0, 1, f], [0, 1 - f, 1], [f, 0, 1], [1, 0, 1 - f]][i];
    };
    [['Black', 'K'], ['Cyan', 'C'], ['Magenta', 'M'], ['Yellow', 'Y'], ['Spectrum', null]].forEach(([n, k], r) => {
      const yy = y + 3.5 + r * 5.6, x0 = M + 18, bw = W - 18, sw = bw / STRIPS;
      text(M, yy + 3.2, n, 2.4, { color: MUTED });
      for (let i = 0; i < STRIPS; i++) {
        const t = (i + 0.5) / STRIPS;
        rect(x0 + i * sw, yy, i < STRIPS - 1 ? sw * 2 : sw, 4.2, k ? INK[k](t) : rgb(...hue(t)));
      }
    });

    /** Grey steps, black ink alone, from bare paper to solid. */
    y = 134;
    section(y, 'Grey steps', 'every step should look different; 0% is the bare paper');
    const gw = W / 11;
    for (let i = 0; i <= 10; i++) {
      if (i) rect(M + i * gw, y + 3.5, gw, 10, K(i / 10));
      text(M + i * gw + gw / 2, y + 17, (i * 10) + '%', 2.1, { color: MUTED, a: 'middle' });
    }
    box(M, y + 3.5, W, 10, RULE, 0.5);

    /** Detail: a star whose spokes should stay apart toward the middle, hairlines, and small type. */
    y = 161;
    section(y, 'Detail', 'the star stays sharp toward the middle; thin lines and small text are unbroken');
    const cx = M + 24, cy = y + 28, rad = 22, n = 36;
    let star = '';
    for (let i = 0; i < n; i++) {
      const a1 = (i / n) * 2 * Math.PI, a2 = ((i + 0.5) / n) * 2 * Math.PI;
      star += 'M' + cx + ' ' + cy + 'L' + (cx + rad * Math.cos(a1)).toFixed(3) + ' ' + (cy + rad * Math.sin(a1)).toFixed(3) +
        'A' + rad + ' ' + rad + ' 0 0 1 ' + (cx + rad * Math.cos(a2)).toFixed(3) + ' ' + (cy + rad * Math.sin(a2)).toFixed(3) + 'Z';
    }
    shape(star, K(1));
    ring(cx, cy, rad, K(1), 0.7);
    const lx = M + 56;
    [0.1, 0.25, 0.5, 1, 2].forEach((pt, i) => {
      const yy = y + 9 + i * 8.5;
      text(lx, yy + 0.9, pt + ' pt', 2.4, { color: MUTED });
      line(lx + 12, yy, lx + 56, yy, K(1), pt);
    });
    const tx = lx + 64, PT = 25.4 / 72;
    let ty = y + 7;
    [4, 5, 6, 8, 10, 12, 14].forEach((pt) => {
      ty += pt * PT * 1.25 + 1.6;
      text(tx, ty, pt + ' pt  The quick brown fox', pt * PT);
    });

    /** Alignment: each colour's cross printed on a fine black one; size: rulers to measure. */
    y = 220;
    section(y, 'Alignment', 'each colour sits on its black cross');
    const cross = (x0, y0, color, pt) => {
      ring(x0, y0, 5, color, pt);
      ring(x0, y0, 2.6, color, pt);
      line(x0 - 7.5, y0, x0 + 7.5, y0, color, pt);
      line(x0, y0 - 7.5, x0, y0 + 7.5, color, pt);
    };
    [['C', 'Cyan'], ['M', 'Magenta'], ['Y', 'Yellow']].forEach(([k, name], i) => {
      const x0 = M + 9 + i * 19;
      cross(x0, y + 13, INK[k](1), 1);
      cross(x0, y + 13, K(1), 0.3);
      text(x0, y + 25, name, 2.2, { color: MUTED, a: 'middle' });
    });
    const rx = M + 70;
    const w = text(rx, y, 'SIZE', 2.5, { bold: true });
    text(rx + w + 3, y, 'should measure exactly 10 cm and 4 in', 2.5, { color: MUTED });
    line(rx, y + 8, rx + 100, y + 8, K(1), 0.7);
    for (let i = 0; i <= 100; i++) {
      line(rx + i, y + 8, rx + i, y + 8 + (i % 10 === 0 ? 3.2 : i % 5 === 0 ? 2.2 : 1.3), K(1), 0.5);
      if (i % 10 === 0) text(rx + i, y + 14.4, String(i / 10), 2.2, { a: 'middle' });
    }
    text(rx + 103, y + 10.5, 'cm', 2.2, { color: MUTED });
    const IN = 25.4;
    line(rx, y + 20, rx + 4 * IN, y + 20, K(1), 0.7);
    for (let i = 0; i <= 32; i++) {
      const x0 = rx + (i * IN) / 8;
      line(x0, y + 20, x0, y + 20 + (i % 8 === 0 ? 3.2 : i % 4 === 0 ? 2.2 : 1.3), K(1), 0.5);
      if (i % 8 === 0) text(x0, y + 26.4, String(i / 8), 2.2, { a: 'middle' });
    }
    text(rx + 4 * IN + 3, y + 22.5, 'in', 2.2, { color: MUTED });

    /** Large areas, where streaks and white lines show best. */
    y = 256;
    section(y, 'Large areas', 'white lines here mean clogged nozzles or a worn drum');
    [K(1), K(0.5), BLUE].forEach((c, i) => rect(M + i * (W / 3) + (i ? 0.6 : 0), y + 3.5, W / 3 - (i === 1 ? 1.2 : 0.6), 12, c));

    line(M, 280, 210 - M, 280, RULE, 0.7);
    text(M, 285, 'The dashed frame is 6 mm from every edge of the paper: an uneven gap means the paper went in crooked or off-centre.', 2.3, { color: MUTED });

    return new Blob([await doc.save()], { type: 'application/pdf' });
  };
})();
