/**
 * Photos
 *
 * Crop, straighten, turn, flip and resize a picture, then save it or a copy. The edits are one set of steps kept apart
 * from the picture (st), so any of them can be undone, changed or reset until saving; the picture itself is only
 * changed by Save (over the original). The editor draws from a preview of at most about 4 megapixels, so a big photo
 * stays light on a thin client, and applies the steps to the full picture only when saving (up to 16 megapixels).
 *
 * The steps, in the order they're drawn: the picture turned by quarter turns (rot), flipped as it then shows (fh, fv),
 * straightened by an angle (ang, scaled up just enough that no corner is left empty), then cropped (crop, a part of
 * that frame from 0 to 1) and resized when saved (size: a scale of the crop, or a width and height of its own).
 *
 * Opened from Files with several pictures (args.resize, their paths one a line), it shows Resize pictures instead: a
 * size (Small, Medium, Large, Phone, a width and height of your own, or a percentage), whether to only make pictures
 * smaller, to replace the originals (to the Trash) or save copies beside them ("Beach (Small).jpg"), and the format.
 * Each is drawn smaller here, or on the server when it's over 16 megapixels, one at a time.
 *
 * Opened without a picture, Photos shows your photos (every picture it can edit, anywhere on your drive, newest first,
 * by month, in rows that keep each photo's shape, as Media's Photos); one opens for editing, and the arrow at the left
 * of the editor's bar goes back to them.
 *
 * Laid out as Windows' photo editor: Reset, Undo and Redo at the left of the bar, the tools in the middle, Save options
 * (Save, and Save as copy, which asks the name, folder, format and size) and Cancel at the right. Crop's controls are
 * under the picture: the angle over a ticked slider, then turn left and right, the aspect ratio, and the flips. Adjust
 * (light and colour sliders) and Filters (Auto enhance, the filters and their strength) are panes at the side, and show
 * the picture as cropped.
 *
 * Mark up (marks, drawn by assets/js/marks.js, shared with Screenshot): a floating bar under the picture with a pen, a
 * highlighter, shapes, text, blur, pixelate and an eraser. Marks are kept in the frame's pixels (after turning and
 * straightening, before the crop), so a later crop leaves them where they were drawn and a turn or flip takes them
 * along; they're drawn last, over the colour and the vignette.
 *
 * Retouch (a spot-fix brush and red eye) and Background (blur, take out or replace what's behind the subject: found by
 * the background-removal model on this device when a mode is chosen (bg-worker.js, OS.components
 * "model.background-removal"), then added to or removed from with the background brush tool) are done by retouch.js on
 * the picture's own pixels (fixes, bg), before colour and before it's turned: on screen to the working copy (fixed),
 * and when saving to the full picture (up to 16 megapixels).
 *
 * Colour (adj, filter) is done by adjust.js (PE_adjust, WebGL): on screen from a copy of the preview of at most 2
 * megapixels (work, its result in tinted), and when saving on the saved picture itself, after the crop and resize; the
 * vignette is drawn last, so it centres on what's kept.
 *
 * A picture over 16 megapixels is opened on the server (OS.media.picture, App\Services\PictureJobs with GD), so the
 * browser never holds it whole: the preview is a small copy the server makes, and saving draws the edited picture in
 * bands of about 4 megapixels, each from the part of the picture under it (fetched at the size it's needed), sends them
 * to the server, and gets back the picture they make, at its full size. Without the server it's opened in the browser
 * as before and saved at 16 megapixels.
 *
 * PE_SCRIPT is this script's address, read while it loads (later it's gone), so the worker beside it can be found.
 */
const PE_SCRIPT = document.currentScript ? document.currentScript.src : location.href;
LiteOS.ready((OS) => {
  const $ = (s, r) => (r || document).querySelector(s);
  const U = OS.util;
  const esc = U.escape;

  const KINDS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'];
  const FORMATS = [['jpeg', 'JPEG', 'image/jpeg'], ['png', 'PNG', 'image/png'], ['webp', 'WebP', 'image/webp']];
  const PREVIEW_PX = 4e6;
  const SAVE_PX = 16e6;

  /** The aspect ratios, each the way round it's shown (9:16 is upright, 16:9 lying down), as Windows' crop has them. */
  const RATIOS = [['free', 'Free'], ['orig', 'Original'], ['1:1', 'Square'], ['9:16', '9:16'], ['16:9', '16:9'], ['4:5', '4:5'], ['5:4', '5:4'],
    ['3:4', '3:4'], ['4:3', '4:3'], ['2:3', '2:3'], ['3:2', '3:2'], ['5:7', '5:7'], ['7:5', '7:5'], ['1:2', '1:2'], ['2:1', '2:1']];
  const SCALES = [['100', '100%'], ['75', '75%'], ['50', '50%'], ['25', '25%']];

  const P =window.LOS_ICON_PATHS || {};
  Object.assign(P, {
    'pe-rotl': 'M4 9V4.5 M4 9h4.5 M4.6 8.6A8 8 0 1 1 4 13',
    'pe-rotr': 'M20 9V4.5 M20 9h-4.5 M19.4 8.6A8 8 0 1 0 20 13',
    'pe-fliph': 'M12 3v18 M9 6L3 18h6z M15 6l6 12h-6z',
    'pe-flipv': 'M3 12h18 M6 9L18 3v6z M6 15l12 6v-6z',
    'pe-compare': 'M4 5h16v14H4z M12 3v18',
    'pe-unlink': 'M9.5 7.5L11 6a4 4 0 0 1 5.7 5.7L15 13.3 M8.9 10.7L7.3 12.3A4 4 0 0 0 13 18l1.5-1.5 M4 4l16 16',
    'pe-ratio': 'M4 6h16v12H4z M8 10v4 M8 10h3',
  });
  const A = window.PE_adjust;
  const RT = window.PE_retouch;
  const M = window.LOS_marks;
  const LIGHT = [['brightness', 'Brightness'], ['exposure', 'Exposure'], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'], ['vignette', 'Vignette']];
  const COLOUR = [['saturation', 'Saturation'], ['warmth', 'Warmth'], ['tint', 'Tint'], ['sharpness', 'Sharpness']];
  const ico = (n, s) => OS.icon(n, s || 18);

  /**
   * The tools' and the sliders' icons, drawn for Photos as Windows' editor has them: 20 px, a light 1.5 line and parts
   * filled (half a circle for contrast, the lower part for shadows), so they read at a glance. The shell's glyphs (a
   * heavier line for 16 px) stay for the bar's other buttons.
   */
  const PE_ICONS = {
    crop: '<path d="M7 3v13a1 1 0 0 0 1 1h13"/><path d="M3 7h13a1 1 0 0 1 1 1v13"/>',
    adjust: '<circle cx="12" cy="12" r="4.2"/><path d="M12 7.8a4.2 4.2 0 0 1 0 8.4z" fill="currentColor" stroke="none"/><path d="M12 2.8v1.8M12 19.4v1.8M2.8 12h1.8M19.4 12h1.8M5.5 5.5l1.3 1.3M17.2 17.2l1.3 1.3M5.5 18.5l1.3-1.3M17.2 6.8l1.3-1.3"/>',
    filters: '<circle cx="9" cy="9.5" r="5"/><circle cx="15" cy="9.5" r="5"/><circle cx="12" cy="14.8" r="5"/>',
    markup: '<path d="M14.6 4.6a2 2 0 0 1 2.8 0l2 2a2 2 0 0 1 0 2.8L9.5 19.3 4 20l.7-5.5z"/><path d="M13 6.2l4.8 4.8"/>',
    retouch: '<path d="M8.5 20h11"/><path d="M13.2 4.8a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8L10 20H6.7l-2.4-2.4a2 2 0 0 1 0-2.8z"/><path d="M8.5 9.5l6 6"/>',
    brightness: '<circle cx="12" cy="12" r="3.8"/><path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4"/>',
    exposure: '<circle cx="12" cy="12" r="8.5"/><path d="M18.01 5.99A8.5 8.5 0 0 1 5.99 18.01z" fill="currentColor" stroke="none"/><path d="M7 9.5h4M9 7.5v4"/>',
    contrast: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none"/>',
    highlights: '<circle cx="12" cy="12" r="8.5"/><path d="M4.15 8.75A8.5 8.5 0 0 1 19.85 8.75z" fill="currentColor" stroke="none"/>',
    shadows: '<circle cx="12" cy="12" r="8.5"/><path d="M4.15 15.25A8.5 8.5 0 0 0 19.85 15.25z" fill="currentColor" stroke="none"/>',
    vignette: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M5 6.5h14v11H5z M12 8.4c-3 0-5.3 1.6-5.3 3.6s2.3 3.6 5.3 3.6 5.3-1.6 5.3-3.6-2.3-3.6-5.3-3.6z" fill="currentColor" fill-rule="evenodd" stroke="none" opacity=".45"/>',
    saturation: '<path d="M16.8 3.8a2.2 2.2 0 0 1 3.1 3.1l-2 2-3.1-3.1z" fill="currentColor"/><path d="M13.4 5.8l4.8 4.8"/><path d="M15.2 8.4l-8.8 8.8-1 3.1 3.1-1 8.8-8.8"/>',
    warmth: '<path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z"/><circle cx="12" cy="17.6" r="1.9" fill="currentColor" stroke="none"/><path d="M12 9v6.6"/>',
    tint: '<path d="M12 3.2c3.4 4.3 5.8 7.6 5.8 10.6a5.8 5.8 0 0 1-11.6 0c0-3 2.4-6.3 5.8-10.6z" fill="currentColor"/>',
    sharpness: '<path d="M7 4.5h10l3.5 4.5L12 20 3.5 9z"/><path d="M3.5 9h17M9.5 4.5 8 9l4 11 4-11-1.5-4.5"/>',
    pen: '<path d="M8 20.5 9 14l3-10 3 10 1 6.5"/><path d="M9 14h6"/><circle cx="12" cy="10.2" r="1" fill="currentColor" stroke="none"/>',
    hl: '<path d="M7.5 20.5V15l2.2-2.2V6.2L14.3 4v8.8l2.2 2.2v5.5"/><path d="M7.5 15h9"/>',
    arrow: '<path d="M5 19 19 5M10 5h9v9"/>',
    rect: '<rect x="4" y="6" width="16" height="12" rx="1.5"/>',
    ellipse: '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>',
    line: '<path d="M5 19 19 5"/>',
    text: '<path d="M5 6.5v-2h14v2M12 4.5v15M9 19.5h6"/>',
    soft: '<circle cx="12" cy="12" r="8.5" stroke-dasharray="2.4 2.4"/><circle cx="12" cy="12" r="4.6" fill="currentColor" stroke="none" opacity=".5"/>',
    pixelate: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 4h5.3v5.3H4zM14.7 4H20v5.3h-5.3zM9.3 9.3h5.4v5.4H9.3zM4 14.7h5.3V20H4zM14.7 14.7H20V20h-5.3z" fill="currentColor" stroke="none" opacity=".7"/>',
    eraser: '<path d="M8.5 20h11"/><path d="M13.2 4.8a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8L10 20H6.7l-2.4-2.4a2 2 0 0 1 0-2.8z"/><path d="M8.5 9.5l6 6"/>',
    'm-free': '<path d="M6 5.5c5-.5 11 .3 11 1.8S6 9 6 10.6s11 .9 11 2.5S6 14.9 6 16.4s7 .9 11 .8"/>',
    'm-free-end': '<path d="M6 5.5c5-.5 11 .3 11 1.8S6 9 6 10.6s11 .9 11 2.5S6 14.9 6 16.4s7 .9 11 .8"/><path d="M17 17.2l-2.6-1.9M17 17.2l-2.7 1.7"/>',
    'm-free-both': '<path d="M6 5.5c5-.5 11 .3 11 1.8S6 9 6 10.6s11 .9 11 2.5S6 14.9 6 16.4s7 .9 11 .8"/><path d="M17 17.2l-2.6-1.9M17 17.2l-2.7 1.7"/><path d="M6 5.5l2.7-1.6M6 5.5l2.6 1.9"/>',
    'm-line': '<path d="M5 19 19 5"/>',
    'm-arrow': '<path d="M5 19 19 5M12 5h7v7"/>',
    'm-arrow2': '<path d="M5 19 19 5M12 5h7v7M12 19H5v-7"/>',
    's-line': '<path d="M5 19 19 5"/>',
    's-triangle': '<path d="M12 4.5 20.5 19h-17z"/>',
    's-rtriangle': '<path d="M4.5 4.5v14.5h15z"/>',
    's-rect': '<rect x="4" y="6" width="16" height="12" rx=".5"/>',
    's-rrect': '<rect x="4" y="6" width="16" height="12" rx="3.5"/>',
    's-diamond': '<path d="M12 3.5 20.5 12 12 20.5 3.5 12z"/>',
    's-pentagon': '<path d="M12 3.8 20.2 9.7 17.1 19.3H6.9L3.8 9.7z"/>',
    's-hexagon': '<path d="M7.6 4.4h8.8l4.4 7.6-4.4 7.6H7.6L3.2 12z"/>',
    's-star': '<path d="M12 3.5l2.5 5.3 5.8.7-4.3 4 1.1 5.8L12 16.5l-5.1 2.8 1.1-5.8-4.3-4 5.8-.7z"/>',
    's-ellipse': '<circle cx="12" cy="12" r="8.2"/>',
    'f-none': '<rect x="5" y="5" width="14" height="14" rx="2"/>',
    'f-solid': '<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>',
    'f-soft': '<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" fill-opacity=".3"/>',
    'k-normal': '<path d="M4 12h16"/>',
    'k-dashed': '<path d="M4 12h3.5M10.2 12h3.6M16.5 12H20"/>',
    'k-dotted': '<path d="M4.5 12h.01M8.3 12h.01M12 12h.01M15.7 12h.01M19.5 12h.01" stroke-width="2.4"/>',
    'k-sketch': '<path d="M4 11.2c3-.9 5.5.6 8.2-.2s5-.8 7.8.2"/><path d="M4.4 13.2c2.8.6 5.6-.5 8.1.3s4.9.4 7.1-.6"/>',
    'k-spongy': '<g fill="currentColor" stroke="none"><circle cx="4.8" cy="12.4" r="1"/><circle cx="7.4" cy="11.2" r=".8"/><circle cx="9.6" cy="12.8" r="1.1"/><circle cx="12.2" cy="11.4" r=".9"/><circle cx="14.6" cy="12.6" r="1"/><circle cx="17" cy="11.5" r=".8"/><circle cx="19.3" cy="12.5" r="1"/><circle cx="8.3" cy="13.6" r=".55"/><circle cx="16" cy="10.5" r=".55"/></g>',
    background: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="12" cy="10" r="2.6"/><path d="M7.5 19.5c.8-3 2.4-4.5 4.5-4.5s3.7 1.5 4.5 4.5"/>',
    heal: '<rect x="2.8" y="8.8" width="18.4" height="6.4" rx="3.2" transform="rotate(-45 12 12)"/><path d="M10.6 10.6h.01M13.4 13.4h.01M13.4 10.6h.01M10.6 13.4h.01" stroke-width="2"/>',
    redeye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
    'bg-blur': '<rect x="3" y="4" width="18" height="16" rx="2" stroke-dasharray="2.2 2.2"/><circle cx="12" cy="10.5" r="2.4"/><path d="M8 19c.7-2.6 2.1-3.9 4-3.9s3.3 1.3 4 3.9"/>',
    'bg-remove': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h3v3H3zM9 4h3v3H9zM15 4h3v3h-3zM18 9h3v3h-3zM3 15h3v3H3zM18 15h3v3h-3z" fill="currentColor" stroke="none" opacity=".45"/><circle cx="12" cy="10.5" r="2.4"/><path d="M8 19c.7-2.6 2.1-3.9 4-3.9s3.3 1.3 4 3.9"/>',
    'bg-replace': '<rect x="3" y="4" width="18" height="16" rx="2" fill="currentColor" fill-opacity=".25"/><circle cx="12" cy="10.5" r="2.4"/><path d="M8 19c.7-2.6 2.1-3.9 4-3.9s3.3 1.3 4 3.9"/>',
    'brush-keep': '<path d="M14.5 4.5l5 5-7.5 7.5-5-5z"/><path d="M7 12c-2 .5-3 2-3 4.5V20h3.5c2.5 0 4-1 4.5-3"/><path d="M17.5 15.5v5M15 18h5"/>',
    'brush-erase': '<path d="M8.5 20h11"/><path d="M13.2 4.8a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8L10 20H6.7l-2.4-2.4a2 2 0 0 1 0-2.8z"/>',
    wand: '<path d="M4 20 14.5 9.5"/><path d="M13 8l3 3"/><path d="M17.5 2.8l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" fill="currentColor"/><path d="M8.5 3.5l.4 1 1 .4-1 .4-.4 1-.4-1-1-.4 1-.4z" fill="currentColor"/><path d="M19.5 10.5l.4 1 1 .4-1 .4-.4 1-.4-1-1-.4 1-.4z" fill="currentColor"/>',
  };
  const peIcon = (n, size) => '<svg class="ico" width="' + (size || 20) + '" height="' + (size || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PE_ICONS[n] + '</svg>';
  $('#homeBtn').innerHTML = ico('back');
  $('#undoBtn').innerHTML = ico('undo');
  $('#redoBtn').innerHTML = ico('redo');
  $('#compareBtn').innerHTML = ico('pe-compare');
  $('#infoBtn').innerHTML = ico('info');
  $('#saveBtn').insertAdjacentHTML('beforeend', ico('down', 14));

  /** In a narrow window Save options and Cancel show only these (photos.css). */
  $('#saveIco').innerHTML = ico('save', 18);
  $('#cancelIco').innerHTML = ico('x', 18);
  document.querySelectorAll('.pe-tool').forEach((b) => { b.innerHTML = peIcon(b.dataset.tool, 20) + '<span class="pe-tool-name">' + b.getAttribute('aria-label') + '</span>'; });
  const ACT_ICONS = { 'turn-l': 'pe-rotl', 'turn-r': 'pe-rotr', 'flip-h': 'pe-fliph', 'flip-v': 'pe-flipv' };
  document.querySelectorAll('#cropbar [data-act]').forEach((b) => { b.innerHTML = ico(ACT_ICONS[b.dataset.act], 20); });

  const box = $('#viewBox');
  const pane = $('#pane');
  const view = $('#view');
  const cropEl = $('#crop');
  const bar = $('#cropbar');
  const fly = $('#flyout');

  /** The picture open: its file, the full picture, the preview drawn from, and its size. */
  let file = null;
  let img = null;
  let imgUrl = '';
  let prev = null;
  let sw = 0, sh = 0;

  /** A picture over 16 megapixels opened on the server: { id, w, h, alpha }, or null. */
  let big = null;
  const letBigGo = () => { if (big) { OS.media.close(big.id); big = null; } };
  window.addEventListener('pagehide', letBigGo);

  /** The copy colour is worked out on (at most 2 megapixels), what it gives, and the colour that was last worked out. */
  let work = null;
  const tinted = document.createElement('canvas');
  let tintKey = '';

  /** The working copy with the retouching and the background done, and what they were when it was made. */
  let fixed = null;
  let fixKey = '';
  let tool = 'crop';

  const fresh = () => ({ rot: 0, fh: false, fv: false, ang: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, ratio: 'free', size: null, adj: A.neutral(), filter: { id: 'none', s: 100 }, marks: [],
    fixes: [], bg: { mode: 'none', amount: 12, color: '#FFFFFF', strokes: [] } });
  let st = fresh();
  let base = JSON.stringify(st);
  let undos = [], redos = [];
  let pending = null;
  let compare = false;
  let busy = false;

  /** Where the picture is on the stage: its top left and CSS pixels per picture pixel. */
  let fit = { x: 0, y: 0, k: 1 };

  /** How the last save was made, offered again in Save as copy. */
  let last = { format: '', quality: 90 };

  const say = (t) => { const s = $('#say'); s.textContent = ''; setTimeout(() => { s.textContent = t; }, 40); };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const extOf = (n) => (String(n).includes('.') ? String(n).split('.').pop().toLowerCase() : '');
  const stemOf = (n) => String(n).replace(/\.[^.]+$/, '');

  /** A copy's name: "Beach (edited)", not "Beach (edited) (edited)" for a copy of a copy. */
  const copyName = () => stemOf(file.name).replace(/ \(edited\)( \(\d+\))?$/, '') + ' (edited)';

  /** A folder as a place: "My drive › Pictures". */
  const place = (p) => ['My drive'].concat(String(p).split('/').filter(Boolean)).join(' › ');
  const snap = () => JSON.stringify(st);
  const edited = () => snap() !== JSON.stringify(fresh());

  /**
   * Keyboard
   *
   * Each group of buttons (the tools, the mark up tools, the colours, the kinds of stroke and shape, the ratios, the
   * filters, the photos) is one stop for Tab, marked data-rove="row" or "grid": the arrow keys move in it (up and down
   * to the nearest button above or below in a grid), Home and End go to its ends. The stop is the button chosen, or the
   * one last moved to. data-rove-pick chooses as it moves, for radio buttons that are quick to apply.
   */
  const roveItems = (g) => [...g.querySelectorAll('button')].filter((b) => !b.disabled && !b.closest('[hidden]') && b.closest('[data-rove]') === g);

  function rove(root) {
    const groups = [...(root || document).querySelectorAll('[data-rove]')];
    if (root && root.matches && root.matches('[data-rove]')) groups.push(root);
    groups.forEach((g) => {
      const items = roveItems(g);
      if (!items.length) return;
      const on = items.find((b) => ['aria-checked', 'aria-selected', 'aria-pressed'].some((x) => b.getAttribute(x) === 'true'))
        || items.find((b) => b.hasAttribute('data-roved') && b.tabIndex === 0) || items[0];
      items.forEach((b) => { b.tabIndex = b === on ? 0 : -1; b.setAttribute('data-roved', ''); });
    });
  }
  document.addEventListener('keydown', (e) => {
    const g = e.target.closest && e.target.closest('[data-rove]');
    if (!g || e.ctrlKey || e.altKey || e.metaKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const items = roveItems(g);
    const at = items.indexOf(e.target);
    if (at < 0) return;
    let n = null;
    if (e.key === 'Home') n = items[0];
    else if (e.key === 'End') n = items[items.length - 1];
    else if (e.key === 'ArrowLeft' || (e.key === 'ArrowUp' && g.dataset.rove !== 'grid')) n = items[at - 1];
    else if (e.key === 'ArrowRight' || (e.key === 'ArrowDown' && g.dataset.rove !== 'grid')) n = items[at + 1];
    else {
      const r = e.target.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, down = e.key === 'ArrowDown';
      let best = Infinity;
      items.forEach((b) => {
        const q = b.getBoundingClientRect(), dy = q.top + q.height / 2 - cy;
        if (down ? dy <= r.height / 2 : dy >= -r.height / 2) return;
        const d = Math.abs(dy) * 4 + Math.abs(q.left + q.width / 2 - cx);
        if (d < best) { best = d; n = b; }
      });
    }
    if (!n) return;
    e.preventDefault();
    e.stopPropagation();
    items.forEach((b) => { b.tabIndex = b === n ? 0 : -1; });
    n.focus();
    n.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (g.hasAttribute('data-rove-pick')) n.click();
  });

  /** A choice clicked becomes its group's stop. */
  document.addEventListener('click', (e) => {
    const g = e.target.closest && e.target.closest('[data-rove]');
    if (g) setTimeout(() => rove(g), 0);
  });

  let described = '';

  /** What the picture shows, for screen readers (the canvas is an image named after it). */
  function describe() {
    const v = $('#view');
    let t = 'No picture open';
    if (img && file) {
      const o = outSize();
      t = file.name + (compare ? ', as it was' : edited() ? ', edited, ' + o.w + ' by ' + o.h + ' pixels once saved' : ', ' + sw + ' by ' + sh + ' pixels');
    }
    if (t !== described) { described = t; v.setAttribute('aria-label', t); }
  }

  /** A slider in the pane is read with the value shown beside it. */
  document.addEventListener('input', (e) => {
    const r = e.target;
    if (r.type !== 'range' || !r.id) return;
    const out = document.querySelector('output[for="' + r.id + '"]');
    if (out && r.id !== 'angIn') setTimeout(() => r.setAttribute('aria-valuetext', out.textContent), 0);
  });

  /**
   * The steps
   *
   * The frame the picture fills once turned: its width and height in picture pixels.
   */
  const frameW = () => (st.rot % 2 ? sh : sw);
  const frameH = () => (st.rot % 2 ? sw : sh);

  /** How much a W × H frame turned by angle a has to grow to cover the frame it was in. */
  function cover(W, H, a) {
    const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    return Math.max((W * c + H * s) / W, (W * s + H * c) / H);
  }

  /**
   * Draws the frame (turned, flipped, straightened) from src at k pixels per picture pixel, its top left at 0, 0. part
   * ({ x, y, w, h } in picture pixels) says src holds only that part of the picture.
   */
  function drawFrame(g, src, k, part) {
    const W = frameW() * k, H = frameH() * k, a = (st.ang * Math.PI) / 180;
    g.save();
    g.translate(W / 2, H / 2);
    g.rotate(a);
    const c = cover(W, H, a);
    g.scale(c, c);
    g.scale(st.fh ? -1 : 1, st.fv ? -1 : 1);
    g.rotate((st.rot * Math.PI) / 2);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    if (part) g.drawImage(src, (part.x - sw / 2) * k, (part.y - sh / 2) * k, part.w * k, part.h * k);
    else g.drawImage(src, (-sw * k) / 2, (-sh * k) / 2, sw * k, sh * k);
    g.restore();
  }

  function cropPx() {
    const W = frameW(), H = frameH(), c = st.crop;
    return { x: c.x * W, y: c.y * H, w: Math.max(1, Math.round(c.w * W)), h: Math.max(1, Math.round(c.h * H)) };
  }

  function outSize() {
    const c = cropPx();
    if (st.size && st.size.f) return { w: Math.max(1, Math.round(c.w * st.size.f)), h: Math.max(1, Math.round(c.h * st.size.f)) };
    if (st.size) return { w: st.size.w, h: st.size.h };
    return { w: c.w, h: c.h };
  }

  /** The saved size, made smaller when it's over what the browser saves (16 megapixels), unless the server saves it. */
  function saveSize() {
    const o = outSize();
    const px = o.w * o.h;
    if (px <= SAVE_PX || big) return { w: o.w, h: o.h, capped: false };
    const f = Math.sqrt(SAVE_PX / px);
    return { w: Math.max(1, Math.floor(o.w * f)), h: Math.max(1, Math.floor(o.h * f)), capped: true };
  }

  /**
   * The edited picture, w × h, drawn from src (which has k pixels per picture pixel); white behind it for JPEG.
   * colour true works the light, colour and filter out on the result (src is then the picture as it was); false
   * leaves them (src already has them, as tinted does). The vignette is drawn either way.
   */
  function render(src, k, w, h, opaque, colour) {
    return renderBand(src, k, null, w, h, 0, h, opaque, colour);
  }

  /**
   * Rows top to bottom (from 0) of the edited picture, w × h, as render() draws it whole; src holds part of the
   * picture (null: all of it).
   */
  function renderBand(src, k, part, w, h, top, bottom, opaque, colour) {
    const c = cropPx();
    let cv = document.createElement('canvas');
    cv.width = w;
    cv.height = bottom - top;
    const g = cv.getContext('2d');
    if (opaque) { g.fillStyle = '#fff'; g.fillRect(0, 0, w, cv.height); }
    g.save();
    g.translate(0, -top);
    g.scale(w / (c.w * k), h / (c.h * k));
    g.translate(-c.x * k, -c.y * k);
    drawFrame(g, src, k, part);
    g.restore();
    if (colour && A.busyColour(st.adj, st.filter)) {
      const done = A.apply(cv, st.adj, st.filter);
      cv.width = 0; cv.height = 0;
      cv = done;
    }
    A.vignette(cv.getContext('2d'), 0, -top, w, h, st.adj.vignette);
    if (st.marks && st.marks.length) {
      const sx = w / c.w, sy = h / c.h, mg = cv.getContext('2d');
      st.marks.forEach((m) => M.draw(mg, M.mapped(m, (q) => [(q[0] - c.x) * sx, (q[1] - c.y) * sy - top], sx)));
    }
    return cv;
  }

  /** Works the retouching, then the light, colour and filter, out on the working copy again when they've changed. */
  function retint(force) {
    if (!work) return;
    const fk = JSON.stringify([st.fixes, st.bg]);
    if (force || fk !== fixKey || !fixed) {
      fixKey = fk;
      if (fixed && fixed !== work) { fixed.width = 0; fixed.height = 0; }
      fixed = RT.apply(work, work.width / sw, st.fixes, st.bg);
      tintKey = '';
      maskKey = '';
    }
    const key = JSON.stringify([st.adj, st.filter]);
    if (!force && key === tintKey) return;
    tintKey = key;
    A.apply(fixed, st.adj, st.filter, tinted);
  }

  /** A point of the frame back in the picture's own pixels (undoing the straightening, the flips and the turns). */
  function frameToSource(q) {
    const W = frameW(), H = frameH(), a = (st.ang * Math.PI) / 180, c = cover(W, H, a);
    const x = q[0] - W / 2, y = q[1] - H / 2;
    let x1 = (x * Math.cos(-a) - y * Math.sin(-a)) / c, y1 = (x * Math.sin(-a) + y * Math.cos(-a)) / c;
    if (st.fh) x1 = -x1;
    if (st.fv) y1 = -y1;
    const t = (-st.rot * Math.PI) / 2;
    return [x1 * Math.cos(t) - y1 * Math.sin(t) + sw / 2, x1 * Math.sin(t) + y1 * Math.cos(t) + sh / 2];
  }
  const coverNow = () => cover(frameW(), frameH(), (st.ang * Math.PI) / 180);
  let maskKey = '';
  let maskCv = null;

  /** The subject painted for Background, tinted in the accent, for showing over the picture while it's painted. */
  function maskOverlay() {
    if (!work || !RT.hasSubject(st.bg)) return null;
    const key = JSON.stringify([st.bg.strokes, st.bg.auto]) + work.width;
    if (key === maskKey && maskCv) return maskCv;
    maskKey = key;
    if (maskCv) { maskCv.width = 0; maskCv.height = 0; }
    maskCv = RT.subjectMask(work.width, work.height, st.bg.strokes, work.width / sw, undefined, st.bg.auto);
    const g = maskCv.getContext('2d');
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2F6FD6';
    g.fillRect(0, 0, maskCv.width, maskCv.height);
    return maskCv;
  }
  let checker = null;

  /** A checkerboard, under a picture whose background was taken out. */
  function checkerOf(g) {
    if (!checker) {
      const c = document.createElement('canvas');
      c.width = c.height = 16;
      const x = c.getContext('2d');
      x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, 16, 16);
      x.fillStyle = '#D9DCE1'; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8);
      checker = c;
    }
    return g.createPattern(checker, 'repeat');
  }
  const bgRemoved = () => st.bg.mode === 'remove' && RT.hasSubject(st.bg);

  /** The ratio width / height the crop keeps, or 0 for a free one; Original is the picture's own, as it's turned. */
  function ratioValue() {
    if (st.ratio === 'free') return 0;
    if (st.ratio === 'orig') return frameW() / Math.max(1, frameH());
    const [a, b] = st.ratio.split(':').map(Number);
    return a / b;
  }

  /** The largest crop of the ratio that fits the frame, kept round the crop's middle. */
  function fitRatio() {
    const r = ratioValue();
    if (!r) return;
    const W = frameW(), H = frameH();
    let w = W, h = W / r;
    if (h > H) { h = H; w = H * r; }
    const c = st.crop;
    const cx = (c.x + c.w / 2) * W, cy = (c.y + c.h / 2) * H;
    const x = clamp(cx - w / 2, 0, W - w), y = clamp(cy - h / 2, 0, H - h);
    st.crop = { x: x / W, y: y / H, w: w / W, h: h / H };
  }

  /**
   * The crop after dragging handle h ('move', a side 'n'..'w' or a corner 'nw'..) by dx, dy (parts of the frame), in
   * frame pixels so a ratio stays exact; a corner keeps the opposite one where it is, a side keeps the crop's middle.
   */
  function adjust(c0, h, dx, dy) {
    const W = frameW(), H = frameH();
    const x = c0.x * W, y = c0.y * H, w = c0.w * W, hh = c0.h * H;
    const DX = dx * W, DY = dy * H;
    const min = Math.max(8, Math.min(W, H) * 0.02);
    const r = ratioValue();
    if (h === 'move') return { x: clamp(x + DX, 0, W - w) / W, y: clamp(y + DY, 0, H - hh) / H, w: c0.w, h: c0.h };
    let l = x, t = y, rt = x + w, b = y + hh;
    if (h.includes('w')) l = clamp(l + DX, 0, rt - min);
    if (h.includes('e')) rt = clamp(rt + DX, l + min, W);
    if (h.includes('n')) t = clamp(t + DY, 0, b - min);
    if (h.includes('s')) b = clamp(b + DY, t + min, H);
    if (r) {
      let nw = rt - l, nh = b - t;
      if (h.length === 2) {
        if (nw / r > nh) nh = nw / r; else nw = nh * r;
        const ax = h.includes('w') ? x + w : x, ay = h.includes('n') ? y + hh : y;
        const f = Math.min(1, (h.includes('w') ? ax : W - ax) / nw, (h.includes('n') ? ay : H - ay) / nh);
        nw *= f; nh *= f;
        l = h.includes('w') ? ax - nw : ax; t = h.includes('n') ? ay - nh : ay;
      } else if (h === 'e' || h === 'w') {
        nh = nw / r;
        const cy = y + hh / 2, f = Math.min(1, (2 * Math.min(cy, H - cy)) / nh);
        if (f < 1) { nh *= f; nw = nh * r; if (h === 'w') l = rt - nw; }
        t = cy - nh / 2;
      } else {
        nw = nh * r;
        const cx = x + w / 2, f = Math.min(1, (2 * Math.min(cx, W - cx)) / nw);
        if (f < 1) { nw *= f; nh = nw / r; if (h === 'n') t = b - nh; }
        l = cx - nw / 2;
      }
      rt = l + nw; b = t + nh;
    }
    return { x: l / W, y: t / H, w: (rt - l) / W, h: (b - t) / H };
  }

  /**
   * Undo and redo
   *
   * A change takes a copy of the steps when it starts (begin) and keeps it for Undo when it ends (commit) if anything
   * changed, so dragging the crop or the angle is one step however long it goes on.
   */
  function begin() { if (pending == null) pending = snap(); }
  function commit() {
    if (pending == null) return;
    const now = snap();
    if (now !== pending) { undos.push(pending); if (undos.length > 200) undos.shift(); redos = []; }
    pending = null;
    changed();
  }
  function changed() {
    OS.win.setDirty(snap() !== base);
    retint();
    paint();
    if (tool === 'filters') thumbsSoon();
    if (!fly.hidden) paintFlyout();
  }
  function undo() {
    if (!undos.length || busy) return;
    redos.push(snap());
    st = JSON.parse(undos.pop());
    changed();
    say('Undone');
  }
  function redo() {
    if (!redos.length || busy) return;
    undos.push(snap());
    st = JSON.parse(redos.pop());
    changed();
    say('Redone');
  }

  /**
   * Crop's tools
   *
   * A quarter turn, 1 to the right and -1 to the left; the crop turns with the picture.
   */
  function turn(dir) {
    if (!img || busy) return;
    begin();
    const W0 = frameW(), H0 = frameH();
    st.marks = st.marks.map((m) => M.mapped(m, dir > 0 ? (q) => [H0 - q[1], q[0]] : (q) => [q[1], W0 - q[0]], 1));
    const c = st.crop;
    st.crop = dir > 0 ? { x: 1 - (c.y + c.h), y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - (c.x + c.w), w: c.h, h: c.w };

    /** A picture flipped one way turns the other way inside its flip. */
    const back = st.fh !== st.fv;
    st.rot = (st.rot + ((dir > 0) !== back ? 1 : 3)) % 4;
    if (st.ratio.includes(':')) st.ratio = st.ratio.split(':').reverse().join(':');
    if (st.size && !st.size.f) st.size = { w: st.size.h, h: st.size.w };
    commit();
    say(dir > 0 ? 'Turned right' : 'Turned left');
  }

  /** A flip, across (horizontal) or upside down; a straightening angle is mirrored with it. */
  function flip(across) {
    if (!img || busy) return;
    begin();
    const W0 = frameW(), H0 = frameH();
    st.marks = st.marks.map((m) => M.mapped(m, across ? (q) => [W0 - q[0], q[1]] : (q) => [q[0], H0 - q[1]], 1));
    const c = st.crop;
    if (across) { st.fh = !st.fh; st.crop = { x: 1 - (c.x + c.w), y: c.y, w: c.w, h: c.h }; } else { st.fv = !st.fv; st.crop = { x: c.x, y: 1 - (c.y + c.h), w: c.w, h: c.h }; }
    st.ang = -st.ang;
    commit();
    say(across ? 'Flipped across' : 'Flipped upside down');
  }

  function setRatio(id) {
    begin();
    st.ratio = id;
    fitRatio();
    commit();
    const l = RATIOS.find((x) => x[0] === id)[1];
    say(id === 'free' ? 'Free crop' : l + ' crop');
  }

  /** A ratio's tile icon: its shape, drawn to fit 20 × 20 (Free and Original have glyphs). */
  function ratioIcon(id) {
    if (id === 'free') return ico('pe-ratio', 22);
    if (id === 'orig') return ico('image', 22);
    const [x, y] = id.split(':').map(Number);
    const r = x / y, w = r >= 1 ? 18 : 18 * r, h = r >= 1 ? 18 / r : 18;
    return '<svg class="ico" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="' + (12 - w / 2).toFixed(2) + '" y="' + (12 - h / 2).toFixed(2) + '" width="' + w.toFixed(2) + '" height="' + h.toFixed(2) + '" rx="2.5"/></svg>';
  }

  /**
   * The aspect ratio button swaps the crop controls for a row of the ratios (scrolling sideways, with an arrow when
   * they don't all fit), each a tile with its shape and name; Done (or Escape) goes back.
   */
  function openRatios() {
    if (!img) return;
    const strip = $('#rstrip');
    strip.innerHTML = RATIOS.map(([id, label]) => '<button type="button" class="pe-rtile" role="radio" data-ratio="' + id + '" aria-checked="' + (st.ratio === id) + '">' +
      '<span class="pe-rico">' + ratioIcon(id) + '</span><span class="pe-rname">' + label + '</span></button>').join('');
    $('#cropMain').hidden = true;
    $('#ratios').hidden = false;
    $('#ratioBtn').setAttribute('aria-expanded', 'true');
    paint();
    rove(strip.parentElement);
    const on = strip.querySelector('[aria-checked="true"]') || strip.firstElementChild;
    on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    on.focus();
    ratioArrow();
  }
  function closeRatios() {
    if ($('#ratios').hidden) return;
    $('#ratios').hidden = true;
    $('#cropMain').hidden = false;
    $('#ratioBtn').setAttribute('aria-expanded', 'false');
    paint();
    $('#ratioBtn').focus();
  }
  const ratiosOpen = () => !$('#ratios').hidden;
  $('#rmore').innerHTML = ico('forward', 18);
  $('#rless').innerHTML = ico('back', 18);
  const ratioArrow = () => scroller($('#rstrip'), $('#rless'), $('#rmore'));
  $('#rstrip').addEventListener('click', (e) => {
    const t = e.target.closest('[data-ratio]');
    if (!t || !img) return;
    setRatio(t.dataset.ratio);
    $('#rstrip').querySelectorAll('[data-ratio]').forEach((b) => b.setAttribute('aria-checked', String(b === t)));
  });
  $('#ratiosDone').addEventListener('click', closeRatios);

  function reset() {
    if (!img || busy || !edited()) return;
    begin();
    st = fresh();
    commit();
    say('All edits taken off');
  }

  /**
   * Drawing
   *
   * Painting the picture or its compare view, marks, the crop frame and bars.
   */
  function paint() {
    paintBar();
    describe();
    if (!img) return;
    const r = box.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.max(1, Math.round(r.width * dpr)), ch = Math.max(1, Math.round(r.height * dpr));
    if (view.width !== cw || view.height !== ch) { view.width = cw; view.height = ch; }
    const g = view.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cw, ch);
    const m = r.width < 420 ? 16 : 36;
    const cropping = tool === 'crop' && !compare;
    const c = cropPx();
    const W = compare ? sw : cropping ? frameW() : c.w, H = compare ? sh : cropping ? frameH() : c.h;
    const k = Math.max(0.01, Math.min((r.width - 2 * m) / W, (r.height - 2 * m) / H, 4));
    fit = { x: Math.round((r.width - W * k) / 2), y: Math.round((r.height - H * k) / 2), k };
    if (scan && !scan.hidden) placeScan();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.translate(fit.x, fit.y);
    if (compare) {
      g.imageSmoothingQuality = 'high';
      g.drawImage(prev, 0, 0, sw * k, sh * k);
    } else if (cropping) {
      g.save();
      g.beginPath();
      g.rect(0, 0, frameW() * k, frameH() * k);
      g.clip();
      if (bgRemoved()) { g.fillStyle = checkerOf(g); g.fillRect(0, 0, frameW() * k, frameH() * k); }
      drawFrame(g, tinted, k);
      g.restore();
      A.vignette(g, st.crop.x * frameW() * k, st.crop.y * frameH() * k, c.w * k, c.h * k, st.adj.vignette);
    } else {
      g.save();
      g.beginPath();
      g.rect(0, 0, c.w * k, c.h * k);
      g.clip();
      if (bgRemoved()) { g.fillStyle = checkerOf(g); g.fillRect(0, 0, c.w * k, c.h * k); }
      g.translate(-c.x * k, -c.y * k);
      drawFrame(g, tinted, k);

      /** The subject's mask, tinted, while the background brush tool is on (as Windows shows it). */
      if (tool === 'background' && bgUi.on && RT.hasSubject(st.bg)) {
        const mo = maskOverlay();
        if (mo) { g.globalAlpha = 0.32; drawFrame(g, mo, k); g.globalAlpha = 1; }
      }
      g.restore();
      A.vignette(g, 0, 0, c.w * k, c.h * k, st.adj.vignette);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    view_ = { ox: cropping ? 0 : c.x, oy: cropping ? 0 : c.y, k, dpr, w: W * k, h: H * k };
    if (!base_ || base_.width !== cw || base_.height !== ch) { base_ = base_ || document.createElement('canvas'); base_.width = cw; base_.height = ch; }
    const bg = base_.getContext('2d');
    bg.clearRect(0, 0, cw, ch);
    bg.drawImage(view, 0, 0);
    if (!compare) drawMarks(g);
    cropEl.hidden = !cropping;
    $('#clip').hidden = !cropping;
    $('#badge').hidden = !compare;
    if (cropping) placeCrop();
    if (!busy) $('#info').textContent = '';
    if (!$('#infoFly').hidden) paintInfo();
    paintCropBar();
    paintPane();
  }

  /** The picture as drawn before the marks (so a mark being drawn only redraws the marks), and how it's placed. */
  let base_ = null;
  let view_ = { ox: 0, oy: 0, k: 1, dpr: 1, w: 0, h: 0 };

  /** A point of the frame in the window's canvas pixels. */
  const toView = (q) => [((q[0] - view_.ox) * view_.k + fit.x) * view_.dpr, ((q[1] - view_.oy) * view_.k + fit.y) * view_.dpr];
  function drawMarks(g) {
    const list = live ? st.marks.concat([live]) : st.marks;
    if (!list.length) return;
    g.save();
    g.beginPath();
    g.rect(fit.x * view_.dpr, fit.y * view_.dpr, view_.w * view_.dpr, view_.h * view_.dpr);
    g.clip();
    list.forEach((m) => M.draw(g, M.mapped(m, toView, view_.k * view_.dpr)));
    g.restore();
  }

  /** While a mark is drawn: the picture kept from the last paint, and the marks again. */
  function paintMarks() {
    if (!base_) { paint(); return; }
    const g = view.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, view.width, view.height);
    g.drawImage(base_, 0, 0);
    drawMarks(g);
  }

  function placeCrop() {
    const c = st.crop, W = frameW() * fit.k, H = frameH() * fit.k;
    const clip = $('#clip'), dim = $('#dim');
    clip.style.left = fit.x + 'px'; clip.style.top = fit.y + 'px'; clip.style.width = W + 'px'; clip.style.height = H + 'px';
    dim.style.left = c.x * W + 'px'; dim.style.top = c.y * H + 'px'; dim.style.width = c.w * W + 'px'; dim.style.height = c.h * H + 'px';
    cropEl.style.left = fit.x + c.x * W + 'px';
    cropEl.style.top = fit.y + c.y * H + 'px';
    cropEl.style.width = c.w * W + 'px';
    cropEl.style.height = c.h * H + 'px';
  }

  function paintBar() {
    const open = !!img;
    $('#undoBtn').disabled = !open || !undos.length || busy;
    $('#redoBtn').disabled = !open || !redos.length || busy;
    $('#resetBtn').disabled = !open || !edited() || busy;
    $('#saveBtn').disabled = !open || busy;
    $('#compareBtn').disabled = !open;
    $('#infoBtn').disabled = !open;
    $('#compareBtn').setAttribute('aria-pressed', String(compare));
    document.querySelectorAll('.pe-tool').forEach((b) => { b.disabled = !open; });
  }

  function paintCropBar() {
    bar.hidden = !img || tool !== 'crop';
    $('#markbar').hidden = !img || tool !== 'markup';
    box.classList.toggle('marking', (tool === 'markup' || tool === 'retouch' || (tool === 'background' && bgUi.on)) && !compare);
    box.dataset.mtool = tool === 'retouch' && rt.mode === 'redeye' ? 'redeye' : tool === 'markup' ? mk.tool : 'brush';
    const a = $('#angIn');
    if (document.activeElement !== a || pending == null) a.value = String(st.ang);
    $('#angOut').textContent = (st.ang > 0 ? '+' : '') + st.ang + '°';
    a.setAttribute('aria-valuetext', st.ang + ' degrees');
    const l = (RATIOS.find((x) => x[0] === st.ratio) || RATIOS[0])[1];
    $('#ratioText').textContent = l;
    $('#ratioIco').innerHTML = ratioIcon(st.ratio);
    $('#ratioBtn').setAttribute('aria-label', 'Aspect ratio: ' + l);
    if (ratiosOpen()) $('#rstrip').querySelectorAll('[data-ratio]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.ratio === st.ratio)));
  }

  /**
   * The tools
   *
   * Crop has its controls under the picture; Adjust and Filters have a pane at the side and show the picture cropped.
   */
  function setTool(t) {
    if (!img || t === tool) return;
    if (ratiosOpen()) { $('#ratios').hidden = true; $('#cropMain').hidden = false; $('#ratioBtn').setAttribute('aria-expanded', 'false'); }
    tool = t;
    document.querySelectorAll('.pe-tool').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tool === tool)));
    rove($('#bar'));
    buildPane();
    paint();
    rove(document);
    if (tool === 'filters') thumbsSoon(0);
    if (tool !== 'markup') { closeMfly(); commitText(); }
    say({ crop: 'Crop', adjust: 'Adjust', filters: 'Filters', markup: 'Mark up. ' + MTOOL_NAMES[mk.tool], retouch: 'Retouch', background: 'Background. Choose Blur, Remove or Replace.' }[tool]);
  }
  $('#tools').addEventListener('click', (e) => {
    const b = e.target.closest('.pe-tool');
    if (b && !b.disabled) setTool(b.dataset.tool);
  });

  const sliderRow = ([k, label]) => '<div class="pe-adj-row"><label class="pe-adj-name" for="adj-' + k + '">' + peIcon(k, 20) + '<span>' + label + '</span></label>' +
    '<output id="out-' + k + '" for="adj-' + k + '">0</output>' +
    '<input type="range" id="adj-' + k + '" data-adj="' + k + '" min="-100" max="100" step="1" value="0" title="Double-click to set it back to 0"></div>';

  function buildPane() {
    if (tool === 'adjust') {
      pane.setAttribute('aria-label', 'Adjust');
      pane.innerHTML = '<section class="pe-adj"><h3 class="pe-adj-head">Light</h3>' + LIGHT.map(sliderRow).join('') + '</section>' +
        '<section class="pe-adj"><h3 class="pe-adj-head">Colour</h3>' + COLOUR.map(sliderRow).join('') + '</section>' +
        (A.hasGL() ? '' : '<div class="pe-note">This browser can’t draw with WebGL, so highlights, shadows, tint and sharpness don’t change the picture here.</div>');
    } else if (tool === 'filters') {
      pane.setAttribute('aria-label', 'Filters');
      pane.innerHTML = '<button type="button" class="pe-auto" id="autoBtn">' + peIcon('wand', 20) + '<span>Auto enhance</span></button>' +
        '<div class="pe-adj-row" id="fsRow"><label class="pe-adj-name" for="fsIn"><span>Strength</span></label><output id="fsOut" for="fsIn"></output>' +
        '<input type="range" id="fsIn" min="0" max="100" step="1"></div>' +
        '<div class="pe-fgrid" role="radiogroup" aria-label="Filters" data-rove="grid">' +
        A.FILTERS.map(([id, label]) => '<button type="button" class="pe-ftile" role="radio" data-f="' + id + '" aria-checked="false">' +
          '<span class="pe-fthumb"><canvas width="1" height="1"></canvas><span class="pe-fcheck" aria-hidden="true">' + ico('check', 22) + '</span></span><span class="pe-fname">' + label + '</span></button>').join('') +
        '</div>';
    } else if (tool === 'retouch') {
      pane.setAttribute('aria-label', 'Retouch');
      pane.innerHTML = '<section class="pe-adj"><h3 class="pe-adj-head">Retouch</h3>' +
        '<div class="pe-seg" data-rove="row" data-rove-pick role="radiogroup" aria-label="Tool">' + [['heal', 'Spot fix'], ['redeye', 'Red eye']].map(([id, l]) =>
          '<button type="button" class="pe-segb" role="radio" data-rt="' + id + '" aria-checked="false">' + peIcon(id === 'heal' ? 'heal' : 'redeye', 18) + '<span>' + l + '</span></button>').join('') + '</div>' +
        '<div class="pe-adj-row"><label class="pe-adj-name" for="rtSize"><span>Brush size</span></label><output id="rtSizeOut" for="rtSize"></output>' +
        '<input type="range" id="rtSize" min="6" max="120" step="1"></div>' +
        '<p class="pe-note" id="rtNote"></p>' +
        '<button type="button" class="btn" id="rtClear">Take off all fixes</button></section>';
    } else if (tool === 'background') {
      pane.setAttribute('aria-label', 'Background');
      pane.innerHTML = '<section class="pe-adj pe-bgpane"><h3 class="pe-adj-head">Background</h3>' +
        '<div class="pe-bgmodes" role="radiogroup" aria-label="What to do with the background" data-rove="row" data-rove-pick>' + [['blur', 'Blur'], ['remove', 'Remove'], ['replace', 'Replace']].map(([id, l]) =>
          '<button type="button" class="pe-bgmode" role="radio" data-bg="' + id + '" aria-checked="false"><span class="pe-bgico"><img src="' + esc(new URL('bg-sample-' + id + '.jpg', PE_SCRIPT).href) + '" alt="" draggable="false"></span><span>' + l + '</span></button>').join('') + '</div>' +
        '<div class="pe-bgstate" id="bgState" aria-live="polite" hidden></div>' +
        '<div class="pe-adj-row" id="bgAmtRow"><label class="pe-adj-name" for="bgAmt"><span>Blur intensity</span></label><output id="bgAmtOut" for="bgAmt"></output><input type="range" id="bgAmt" min="2" max="60" step="1"></div>' +
        '<div id="bgColRow">' + palette(st.bg.color).replace('aria-label="Colour"', 'aria-label="Background colour"') + '</div>' +
        '<div class="pe-msep" role="separator"></div>' +
        '<div class="pe-adj-row pe-switchrow"><span class="pe-adj-name">' + peIcon('brush-keep', 18) + '<span id="bgBrushLbl">Background brush tool</span></span>' +
        '<span class="pe-tog"><span id="bgBrushTxt">Off</span><button type="button" class="switch" role="switch" id="bgBrushOn" aria-checked="false" aria-labelledby="bgBrushLbl"></button></span></div>' +
        '<div id="bgBrushBox">' +
        '<div class="pe-seg" data-rove="row" data-rove-pick role="radiogroup" aria-label="Brush">' + [['keep', 'Add mask'], ['erase', 'Remove mask']].map(([id, l]) =>
          '<button type="button" class="pe-segb" role="radio" data-brush="' + id + '" aria-checked="false">' + peIcon('brush-' + id, 18) + '<span>' + l + '</span></button>').join('') + '</div>' +
        '<div class="pe-adj-row"><label class="pe-adj-name" for="bgSize"><span>Brush size</span></label><output id="bgSizeOut" for="bgSize"></output><input type="range" id="bgSize" min="6" max="200" step="1"></div>' +
        '<div class="pe-adj-row"><label class="pe-adj-name" for="bgSoft"><span>Brush softness</span></label><output id="bgSoftOut" for="bgSoft"></output><input type="range" id="bgSoft" min="0" max="100" step="1"></div>' +
        '</div>' +
        '<button type="button" class="btn" id="bgReset">Reset background</button></section>';
    } else pane.innerHTML = '';
    pane.hidden = !['adjust', 'filters', 'retouch', 'background'].includes(tool);
    paintPane();
    rove(pane);
  }

  function paintPane() {
    if (pane.hidden) return;
    if (tool === 'retouch') {
      pane.querySelectorAll('[data-rt]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.rt === rt.mode)));
      const rs = $('#rtSize');
      if (document.activeElement !== rs) rs.value = String(rt.size);
      $('#rtSizeOut').textContent = String(rt.size);
      $('#rtNote').textContent = rt.mode === 'heal' ? 'Brush over a spot, a blemish or something small to take it out. It is filled from what is around it.' : 'Click the middle of each red eye. The brush size is how big a circle is looked at.';
      $('#rtClear').disabled = !st.fixes.length;
      return;
    }
    if (tool === 'background') {
      /** The mode chosen, also while its subject is still being found: its own controls show at once. */
      const shown = auto.pendingMode || st.bg.mode;
      pane.querySelectorAll('[data-bg]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.bg === shown)));
      $('#bgAmtRow').hidden = shown !== 'blur';
      $('#bgColRow').hidden = shown !== 'replace';
      pane.querySelectorAll('[data-brush]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.brush === bgUi.brush)));

      const ba = $('#bgAmt');
      if (document.activeElement !== ba || pending == null) ba.value = String(st.bg.amount);
      $('#bgAmtOut').textContent = String(st.bg.amount);
      const sw_ = $('#bgBrushOn');
      sw_.setAttribute('aria-checked', String(bgUi.on));
      $('#bgBrushTxt').textContent = bgUi.on ? 'On' : 'Off';
      $('#bgBrushBox').hidden = !bgUi.on;
      const bs = $('#bgSize');
      if (document.activeElement !== bs) bs.value = String(bgUi.size);
      $('#bgSizeOut').textContent = String(bgUi.size);
      const bf = $('#bgSoft');
      if (document.activeElement !== bf) bf.value = String(bgUi.soft);
      $('#bgSoftOut').textContent = String(bgUi.soft);
      pane.querySelectorAll('#bgColRow [data-color]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.color.toLowerCase() === st.bg.color.toLowerCase())));
      $('#bgReset').disabled = !st.bg.strokes.length && !st.bg.auto && st.bg.mode === 'none';
      paintBgState();
      return;
    }
    if (tool === 'adjust') {
      A.ADJ.forEach((k) => {
        const el = $('#adj-' + k);
        if (!el) return;
        if (document.activeElement !== el || pending == null) el.value = String(st.adj[k]);
        fillFrom0(el);
        $('#out-' + k).textContent = String(st.adj[k]);
      });
    } else if (tool === 'filters') {
      pane.querySelectorAll('[data-f]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.f === st.filter.id)));
      const on = st.filter.id !== 'none';
      $('#fsRow').hidden = !on;
      const fs = $('#fsIn');
      if (document.activeElement !== fs || pending == null) fs.value = String(st.filter.s);
      fillFrom0(fs);
      $('#fsOut').textContent = String(st.filter.s);
    }
  }

  /** A slider's fill (range.js does it for values set from code; this is for the ones set before it ran). */
  const fillFrom0 = (el) => { if (window.LOS_rangeFill) window.LOS_rangeFill(el); };

  /**
   * Finding the subject
   *
   * As in Windows' photo editor, choosing Blur, Remove or Replace finds the subject itself: the background-removal
   * model on this device (a component, OS.components) runs on the working copy in a worker (bg-worker.js), and its mask
   * becomes the subject (st.bg.auto, an id in PE_retouch.masks), in the same step as the mode, so one Undo takes both
   * back. The background brush tool (off until switched on) then adds to the mask or removes from it.
   *
   * When the model isn't on this device, choosing a mode offers to download the one an administrator approved (the
   * desktop asks first) and then finds the subject. When none is approved, the mode is set, the brush tool is switched
   * on, and a line says to paint the subject.
   */
  const MODEL = 'model.background-removal';
  const WORKER = new URL('bg-worker.js', PE_SCRIPT).href;

  /** What the pane shows: the model's info (null: none approved), what is happening, and the mode being applied. */
  const auto = { info: undefined, state: 'idle', pct: 0, pendingMode: null, note: '' };
  let bgWorker = null;
  let maskSeq = 0;
  let findSeq = 0;
  const finding = new Map();
  async function refreshModel() {
    auto.info = await OS.components.info(MODEL).catch(() => null);
    return auto.info;
  }

  /** The line under the modes: what is happening, or why the subject has to be painted. */
  function paintBgState() {
    const el = $('#bgState');
    if (!el) return;
    let t = '';

    /** While finding, the picture shows it (placeScan) and a screen reader hears it (say); no line. */
    if (auto.state === 'finding') t = '';
    else if (auto.state === 'getting') t = 'Downloading ' + (auto.info ? auto.info.name : 'the background-removal model') + '… ' + auto.pct + '%';
    else t = auto.note;
    if (el.dataset.text !== t) { el.dataset.text = t; el.innerHTML = '<span class="pe-note">' + esc(t) + '</span>'; }
    el.hidden = !t;
    placeScan();
  }

  /** The picture as it is on screen now (just where it's drawn), with where it sits, or null. */
  function snapPicture() {
    const c = cropPx();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(c.w * fit.k), h = Math.round(c.h * fit.k);
    if (w < 2 || h < 2) return null;
    const cv = document.createElement('canvas');
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    cv.getContext('2d').drawImage(view, Math.round(fit.x * dpr), Math.round(fit.y * dpr), cv.width, cv.height, 0, 0, cv.width, cv.height);
    return { cv, x: fit.x, y: fit.y, w, h };
  }

  /**
   * The result shown by one last sweep of the light that ran while the model worked: the picture as it was is laid
   * over the result and wiped away behind the band, so the shimmer turns into the reveal. With reduced motion it
   * fades.
   */
  function reveal(before) {
    if (!before) return;
    const el = document.createElement('div');
    el.className = 'pe-reveal';
    el.setAttribute('aria-hidden', 'true');
    el.style.left = before.x + 'px'; el.style.top = before.y + 'px';
    el.style.width = before.w + 'px'; el.style.height = before.h + 'px';
    before.cv.className = 'pe-reveal-old';
    el.appendChild(before.cv);
    box.appendChild(el);
    if (scan) scan.hidden = true;
    let gone = false;
    const done = () => { if (gone) return; gone = true; el.remove(); before.cv.width = 0; };
    el.addEventListener('animationend', (e) => { if (e.target === before.cv) done(); });
    setTimeout(done, 2000);
  }
  let scan = null;

  /**
   * While the model looks for the subject, a light sweeps across the picture (over exactly where it's drawn, fit), so
   * it's plain the picture is being worked on; the model can't say how far it has got.
   */
  function placeScan() {
    const on = auto.state === 'finding' && tool === 'background' && !!img;
    if (!on) { if (scan) scan.hidden = true; return; }
    if (!scan) {
      scan = document.createElement('div');
      scan.className = 'pe-scan';
      scan.setAttribute('aria-hidden', 'true');
      box.appendChild(scan);
    }
    const c = cropPx();
    scan.style.left = fit.x + 'px';
    scan.style.top = fit.y + 'px';
    scan.style.width = Math.round(c.w * fit.k) + 'px';
    scan.style.height = Math.round(c.h * fit.k) + 'px';
    scan.hidden = false;
  }

  /** Chooses what to do with the background; the first time, finds the subject for it. */
  async function chooseMode(m) {
    if (auto.state !== 'idle') return;
    if (st.bg.mode === m) { begin(); st.bg = Object.assign({}, st.bg, { mode: 'none' }); commit(); say('Background left as it is'); return; }
    if (RT.hasSubject(st.bg)) { begin(); st.bg = Object.assign({}, st.bg, { mode: m }); commit(); say(MODE_NAMES[m]); return; }
    auto.note = '';
    auto.pendingMode = m;
    paintPane();
    const i = await refreshModel();
    if (!i) {
      auto.pendingMode = null;
      bgUi.on = true;
      auto.note = 'No background-removal model is approved here, so paint the subject with the brush.' + (OS.user && OS.user.role === 'admin' ? ' Approve a model in the Store to have it found for you.' : '');
      begin(); st.bg = Object.assign({}, st.bg, { mode: m }); commit();
      say(MODE_NAMES[m] + '. Paint over what to keep.');
      return;
    }
    if (!i.onDevice) {
      auto.state = 'getting'; auto.pct = 0; paintPane();
      const ok = await OS.components.get(MODEL, { onProgress: (l, t) => { const p = t ? Math.floor((l / t) * 100) : 0; if (p !== auto.pct) { auto.pct = p; paintBgState(); } } });
      auto.state = 'idle';
      await refreshModel();
      if (!ok) { auto.pendingMode = null; auto.note = 'Without the model, turn on the background brush tool and paint the subject.'; paintPane(); return; }
    }
    await findSubject(m);
  }
  const MODE_NAMES = { blur: 'Blur', remove: 'Remove', replace: 'Replace' };

  /** Runs the model on the working copy; its mask becomes the subject, with mode m, in one step. */
  async function findSubject(m) {
    if (!work) return;
    auto.state = 'finding'; paintPane(); say('Finding the subject');
    try {
      const comp = await OS.components.load(MODEL);
      if (!bgWorker) {
        bgWorker = new Worker(WORKER, { type: 'module' });
        bgWorker.onmessage = (e) => { const f = finding.get(e.data.id); if (f) { finding.delete(e.data.id); f(e.data); } };
        bgWorker.onerror = (e) => { finding.forEach((f) => f({ ok: false, error: e.message || 'The model stopped.' })); finding.clear(); bgWorker = null; };
      }
      const bitmap = await createImageBitmap(work);
      const id = ++findSeq;
      const r = await new Promise((resolve) => { finding.set(id, resolve); bgWorker.postMessage({ id, comp, bitmap }, [bitmap]); });
      if (!r.ok) throw new Error(r.error);
      const cv = document.createElement('canvas');
      cv.width = r.mask.width; cv.height = r.mask.height;
      cv.getContext('2d').drawImage(r.mask, 0, 0);
      r.mask.close();
      const key = 'm' + (++maskSeq);
      RT.masks.set(key, cv);
      const before = snapPicture();
      begin();
      st.bg = Object.assign({}, st.bg, { auto: key, mode: m });
      commit();
      reveal(before);
      say(MODE_NAMES[m] + '. Subject found');
    } catch (e) {
      auto.note = 'The subject couldn’t be found. Turn on the background brush tool and paint it.';
      OS.notify(e.message || 'The model couldn’t run.', { type: 'error', title: 'Couldn’t find the subject' });
    } finally {
      auto.state = 'idle';
      auto.pendingMode = null;
      paintPane();
    }
  }

  /** Retouch's tool and brush, and Background's brush (how they're set, not part of the edit). */
  const rt = { mode: 'heal', size: 30 };

  /** on: the background brush tool switched on (painting the picture does nothing while it's off); soft: 0 to 100. */
  const bgUi = { brush: 'keep', size: 60, on: false, soft: 0 };
  pane.addEventListener('click', (e) => {
    if (!img || busy) return;
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.rt) { rt.mode = b.dataset.rt; paintPane(); paintCropBar(); say(b.textContent); return; }
    if (b.dataset.brush) { bgUi.brush = b.dataset.brush; paintPane(); say(b.textContent); return; }
    if (b.dataset.bg) { chooseMode(b.dataset.bg); return; }
    if (b.id === 'bgBrushOn') { bgUi.on = !bgUi.on; paintPane(); paint(); say(bgUi.on ? 'Background brush tool on. Paint to add to the subject.' : 'Background brush tool off'); return; }
    if (b.closest('#bgColRow') && b.dataset.color) { begin(); st.bg = Object.assign({}, st.bg, { color: b.dataset.color }); commit(); return; }
    if (b.id === 'rtClear') { begin(); st.fixes = []; commit(); say('All fixes taken off'); return; }
    if (b.id === 'bgReset') { begin(); st.bg = { mode: 'none', amount: 12, color: '#FFFFFF', strokes: [] }; auto.note = ''; commit(); say('Background reset'); }
  });
  pane.addEventListener('input', (e) => {
    if (e.target.id === 'rtSize') { rt.size = +e.target.value; $('#rtSizeOut').textContent = e.target.value; return; }
    if (e.target.id === 'bgSize') { bgUi.size = +e.target.value; $('#bgSizeOut').textContent = e.target.value; return; }
    if (e.target.id === 'bgSoft') { bgUi.soft = +e.target.value; $('#bgSoftOut').textContent = e.target.value; return; }
    if (e.target.id === 'bgAmt') { begin(); st.bg = Object.assign({}, st.bg, { amount: +e.target.value }); $('#bgAmtOut').textContent = e.target.value; tintSoon(); }
  });
  pane.addEventListener('change', (e) => { if (e.target.id === 'bgAmt') { commit(); say('Blur ' + st.bg.amount); } });

  /** A brush stroke being made for Retouch or Background: its points in the picture's pixels and on screen. */
  let liveBrush = null;

  function paintBrushLive() {
    paintMarks();
    if (!liveBrush) return;
    const g = view.getContext('2d');
    const r = box.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 0.45;
    g.strokeStyle = liveBrush.tool === 'background' ? (bgUi.brush === 'keep' ? (getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2F6FD6') : '#E31C2C') : '#FFFFFF';
    g.lineWidth = liveBrush.size * dpr;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    liveBrush.screen.forEach((p, i) => { const x = (p[0] - r.left) * dpr, y = (p[1] - r.top) * dpr; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    if (liveBrush.screen.length === 1) g.lineTo((liveBrush.screen[0][0] - r.left) * dpr + 0.1, (liveBrush.screen[0][1] - r.top) * dpr);
    g.stroke();
    g.restore();
  }

  /** Live while a slider moves: the colour worked out again at most once a frame. */
  let tintFrame = 0;
  function tintSoon() {
    if (tintFrame) return;
    tintFrame = requestAnimationFrame(() => { tintFrame = 0; retint(); paint(); });
  }
  pane.addEventListener('input', (e) => {
    if (!img) return;
    const k = e.target.dataset.adj;
    if (k) { begin(); st.adj = Object.assign({}, st.adj, { [k]: +e.target.value }); $('#out-' + k).textContent = e.target.value; fillFrom0(e.target); tintSoon(); return; }
    if (e.target.id === 'fsIn') { begin(); st.filter = { id: st.filter.id, s: +e.target.value }; $('#fsOut').textContent = e.target.value; fillFrom0(e.target); tintSoon(); }
  });
  pane.addEventListener('change', (e) => {
    const k = e.target.dataset.adj;
    if (k) { commit(); say(LIGHT.concat(COLOUR).find((x) => x[0] === k)[1] + ' ' + st.adj[k]); return; }
    if (e.target.id === 'fsIn') { commit(); say('Strength ' + st.filter.s); }
  });
  pane.addEventListener('dblclick', (e) => {
    const k = e.target.dataset && e.target.dataset.adj;
    if (k && img) { begin(); st.adj = Object.assign({}, st.adj, { [k]: 0 }); commit(); say(LIGHT.concat(COLOUR).find((x) => x[0] === k)[1] + ' 0'); return; }
    if (e.target.id === 'fsIn' && img) { begin(); st.filter = { id: st.filter.id, s: 100 }; commit(); }
  });
  pane.addEventListener('click', (e) => {
    if (!img || busy) return;
    const t = e.target.closest('[data-f]');
    if (t) {
      begin();
      st.filter = { id: t.dataset.f, s: t.dataset.f === st.filter.id ? st.filter.s : 100 };
      commit();
      say(t.querySelector('.pe-fname').textContent + (t.dataset.f === 'none' ? '' : ' filter'));
      return;
    }
    if (e.target.closest('#autoBtn')) {
      begin();
      st.adj = Object.assign(A.auto(prev), { vignette: st.adj.vignette, sharpness: st.adj.sharpness, brightness: 0, tint: 0 });
      commit();
      const set = LIGHT.concat(COLOUR).filter(([k]) => st.adj[k]).map(([k, l]) => l.toLowerCase() + ' ' + st.adj[k]);
      say(set.length ? 'Auto enhance set ' + set.join(', ') + '. Adjust shows them.' : 'Auto enhance: the picture needs nothing');
    }
  });

  /** The filters' small pictures: the edit so far (cropped, its light and colour) with each filter, at strength 100. */
  let thumbTimer = 0;
  function thumbsSoon(ms) {
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(thumbs, ms == null ? 300 : ms);
  }
  function thumbs() {
    if (tool !== 'filters' || !img) return;
    const c = cropPx();
    const f = Math.min(1, 192 / Math.max(c.w, c.h));
    const w = Math.max(1, Math.round(c.w * f)), h = Math.max(1, Math.round(c.h * f));
    const src = fixed || prev;
    const kp = src.width / sw;
    const keep = st.filter;
    st.filter = { id: 'none', s: 100 };
    const small = render(src, kp, w, h, false, true);
    st.filter = keep;
    pane.querySelectorAll('[data-f]').forEach((b) => {
      const cv = b.querySelector('canvas');
      cv.width = w; cv.height = h;
      const id = b.dataset.f;
      if (id === 'none') cv.getContext('2d').drawImage(small, 0, 0);
      else A.apply(small, A.neutral(), { id, s: 100 }, cv);
    });
    small.width = 0; small.height = 0;
  }

  /**
   * A row that scrolls sideways (no scrollbar): the chevrons show only when there's more that way and move it by most
   * of its width; the mouse wheel (up and down, or sideways) scrolls it too.
   */
  function scroller(strip, prevBtn, nextBtn) {
    if (!strip || strip._scroller) { if (strip && strip._scroller) strip._scroller(); return; }
    const paint = () => {
      const more = strip.scrollWidth - strip.clientWidth > 2;
      if (prevBtn) prevBtn.hidden = !more || strip.scrollLeft <= 2;
      if (nextBtn) nextBtn.hidden = !more || strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 2;
    };
    strip._scroller = paint;
    strip.addEventListener('scroll', paint, { passive: true });
    strip.addEventListener('wheel', (e) => {
      if (strip.scrollWidth <= strip.clientWidth) return;
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!d) return;
      e.preventDefault();
      strip.scrollLeft += d * (e.deltaMode === 1 ? 32 : 1);
    }, { passive: false });
    const by = (dir) => strip.scrollBy({ left: dir * Math.max(60, strip.clientWidth * 0.75), behavior: 'smooth' });
    if (prevBtn) prevBtn.addEventListener('click', () => by(-1));
    if (nextBtn) nextBtn.addEventListener('click', () => by(1));
    new ResizeObserver(paint).observe(strip);
    paint();
  }

  /**
   * Mark up
   *
   * The bar under the picture: the tool chosen shows a caret, and choosing it again opens its options (colour, size,
   * shape, font, how soft a blur is; the eraser's "Take off all marks"). Sizes are as they look on screen when drawn.
   */
  const MTOOL_NAMES = { pen: 'Pen', hl: 'Highlighter', shape: 'Shapes', text: 'Text', soft: 'Blur', pixelate: 'Pixelate', eraser: 'Eraser' };
  const SHAPE_NAMES = { arrow: 'Arrow', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line' };

  /** The pen's strokes and the highlighter's, as Windows' editor has them; the shapes the Shapes tool draws. */
  const PEN_MODES = [['free', 'Freehand'], ['free-end', 'Freehand, ending in an arrow'], ['free-both', 'Freehand, with an arrow at both ends'], ['line', 'Straight line'], ['arrow', 'Arrow'], ['arrow2', 'Double arrow']];
  const HL_MODES = [['free', 'Freehand'], ['line', 'Straight line']];
  const FORMS = [['line', 'Line'], ['triangle', 'Triangle'], ['rtriangle', 'Right triangle'], ['rect', 'Rectangle'], ['rrect', 'Rounded rectangle'],
    ['diamond', 'Diamond'], ['pentagon', 'Pentagon'], ['hexagon', 'Hexagon'], ['star', 'Star'], ['ellipse', 'Circle or ellipse']];
  const FILLS = [['none', 'Outline'], ['solid', 'Filled'], ['soft', 'Outline and a light fill']];
  const FEELS = [['normal', 'Normal'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['sketch', 'Sketchy'], ['spongy', 'Spongy']];
  const formName = (k) => (FORMS.find((f) => f[0] === k) || [k, k])[1];
  const mk = {
    tool: 'pen', form: 'rect', font: '',
    pen: { color: '#0A7BE0', size: 3, mode: 'free' }, hl: { color: '#FFD82E', size: 6, mode: 'free' }, shape: { color: '#E31C2C', size: 3, fill: 'none', feel: 'normal' },
    text: { color: '#E31C2C', size: 28 }, soft: { size: 12 },
  };
  let live = null;
  const mtools = $('#mtools');
  const mfly = $('#mfly');
  const textIn = $('#textIn');

  function paintMtools() {
    mtools.querySelectorAll('[data-m]').forEach((b) => {
      const m = b.dataset.m;
      b.innerHTML = peIcon(m === 'shape' ? 's-' + mk.form : m, 20) + (mk[m] && mk[m].color ? '<span class="pe-mline" style="background:' + mk[m].color + '"></span>' : '');
      b.setAttribute('aria-pressed', String(m === mk.tool));
      if (m === 'shape') b.setAttribute('aria-label', 'Shapes: ' + formName(mk.form));
    });
    box.dataset.mtool = mk.tool;
    rove(mtools.parentElement);
  }
  paintMtools();

  mtools.addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]');
    if (!b || !img) return;
    const m = b.dataset.m;
    commitText();
    if (m === mk.tool) { if (mfly.hidden) openMfly(b); else closeMfly(); return; }
    mk.tool = m;
    closeMfly();
    paintMtools();
    say(MTOOL_NAMES[m]);
  });

  const COLOUR_NAMES = ['Yellow', 'Amber', 'Orange', 'Red', 'Purple', 'Violet', 'Magenta', 'Crimson', 'Sky blue', 'Blue', 'Navy', 'Lime', 'Green', 'White', 'Grey', 'Black'];
  const palette = (cur) => '<div class="pe-palette" role="radiogroup" aria-label="Colour" data-rove="grid" data-rove-pick>' + M.PALETTE.map((c, i) =>
    '<button type="button" class="pe-swatch" role="radio" data-color="' + c + '" aria-checked="' + (c.toLowerCase() === String(cur).toLowerCase()) + '" aria-label="' + COLOUR_NAMES[i] + '" title="' + COLOUR_NAMES[i] + '" style="--c:' + c + '"></button>').join('') + '</div>';
  const sizeRow = (v, min, max, label) => '<div class="pe-msize"><input type="range" id="mSize" min="' + min + '" max="' + max + '" step="1" value="' + v + '" aria-label="' + label + '"><output id="mSizeOut" for="mSize">' + v + '</output></div>';
  const modeRow = (list, cur, label) => '<div class="pe-msep" role="separator"></div><div class="pe-mmodes" role="radiogroup" data-rove="row" data-rove-pick aria-label="' + label + '">' + list.map(([id, l]) =>
    '<button type="button" class="pe-mmode" role="radio" data-mode="' + id + '" aria-checked="' + (id === cur) + '" aria-label="' + l + '" title="' + l + '">' + peIcon('m-' + id, 22) + '</button>').join('') + '</div>';

  const carousel = (inner) => '<div class="pe-car"><button type="button" class="pe-car-btn pe-car-prev" tabindex="-1" aria-label="Back" title="Back" hidden>' + ico('back', 16) + '</button>' +
    '<div class="pe-car-strip">' + inner + '</div><button type="button" class="pe-car-btn pe-car-next" tabindex="-1" aria-label="More" title="More" hidden>' + ico('forward', 16) + '</button></div>';

  /**
   * The options of the tool chosen, in a flyout over the bar, as Windows' editor: a preview of the stroke in its
   * colour and size, the size, sixteen colours, then the kinds of stroke (the shapes; the font for text).
   */
  async function openMfly(btn) {
    const t = mk.tool;
    let html = '';
    if (t === 'pen') html = '<canvas class="pe-mprev" id="mPrev" aria-hidden="true"></canvas>' + sizeRow(mk.pen.size, 1, 24, 'Size') + palette(mk.pen.color) + modeRow(PEN_MODES, mk.pen.mode, 'Stroke');
    else if (t === 'hl') html = '<canvas class="pe-mprev" id="mPrev" aria-hidden="true"></canvas>' + sizeRow(mk.hl.size, 2, 24, 'Size') + palette(mk.hl.color) + modeRow(HL_MODES, mk.hl.mode, 'Stroke');
    else if (t === 'shape') {
      const group = (attr, list, cur, label, pre) => '<span class="pe-cgroup" role="radiogroup" data-rove="row" data-rove-pick aria-label="' + label + '">' +
        list.map(([id, l]) => '<button type="button" class="pe-mmode" role="radio" data-' + attr + '="' + id + '" aria-checked="' + (id === cur) + '" aria-label="' + l + '" title="' + l + '">' + peIcon(pre + id, 22) + '</button>').join('') + '</span>';
      html = '<canvas class="pe-mprev tall" id="mPrev" aria-hidden="true"></canvas>' + sizeRow(mk.shape.size, 1, 24, 'Line') + palette(mk.shape.color) +
        '<div class="pe-msep" role="separator"></div>' + carousel(group('mode', FORMS, mk.form, 'Shape', 's-')) +
        '<div class="pe-msep" role="separator"></div>' + carousel(group('fill', FILLS, mk.shape.fill, 'Fill', 'f-') + '<span class="pe-cdiv" aria-hidden="true"></span>' + group('feel', FEELS, mk.shape.feel, 'Feel', 'k-'));
    }
    else if (t === 'text') {
      html = '<canvas class="pe-mprev text" id="mPrev" aria-hidden="true"></canvas>' + sizeRow(mk.text.size, 10, 160, 'Size') + palette(mk.text.color) +
        '<div class="pe-msep" role="separator"></div><div class="pe-mfont">' + comboHtml('mFont', [['', 'System font']], mk.font, 'Font') + '</div>';
    } else if (t === 'soft') html = '<div class="pe-mtitle">Softness</div>' + sizeRow(mk.soft.size, 2, 40, 'Softness');
    else if (t === 'eraser') html = '<button type="button" class="btn" id="mClear"' + (st.marks.length ? '' : ' disabled') + '>Take off all marks</button>';
    else return;
    mfly.innerHTML = html;
    mfly.classList.toggle('narrow', t === 'soft' || t === 'eraser');
    mfly.setAttribute('aria-label', MTOOL_NAMES[t] + ' options');
    mfly.hidden = false;
    rove(mfly);
    const r = btn.getBoundingClientRect(), pr = mfly.parentElement.getBoundingClientRect();
    mfly.style.left = Math.max(8, Math.min(pr.width - mfly.offsetWidth - 8, r.left - pr.left + r.width / 2 - mfly.offsetWidth / 2)) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    mfly.querySelectorAll('.pe-car').forEach((c) => scroller(c.querySelector('.pe-car-strip'), c.querySelector('.pe-car-prev'), c.querySelector('.pe-car-next')));
    const onTool = mfly.querySelector('.pe-car [aria-checked="true"]');
    if (onTool) onTool.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    drawPreview();
    const first = mfly.querySelector('.pe-swatch[aria-checked="true"], button, input');
    if (first) first.focus();
    if (t === 'text') {
      const fonts = await fontFamilies();
      const fb = $('#mFont');
      if (fb) { fb._opts = [['', 'System font']].concat(fonts.map((f) => [f, f])); setCombo(fb, fb._opts, mk.font); }
    }
  }

  /** The stroke (or shape, or text) as it will be drawn, its size kept within the strip at the top of the options. */
  function drawPreview() {
    const cv = $('#mPrev');
    if (!cv) return;
    const t = mk.tool;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const o = mk[t];
    const size = Math.min(o.size, t === 'hl' ? 4 : 12);
    const y = h / 2, x0 = 6, x1 = w - 6;
    const wave = () => { const pts = []; for (let x = x0; x <= x1; x += 4) pts.push([x, y + Math.sin((x - x0) / (x1 - x0) * Math.PI * 2) * (h / 2 - size - 4) * 0.35]); return pts; };
    let op;
    if (t === 'pen') {
      const m = o.mode;
      if (m === 'line') op = { t: 'line', color: o.color, size, a: [x0 + 8, y], b: [x1 - 8, y] };
      else if (m === 'arrow' || m === 'arrow2') op = { t: 'arrow', color: o.color, size, a: [x0 + 10, y], b: [x1 - 10, y], both: m === 'arrow2' };
      else op = { t: 'pen', color: o.color, size, pts: wave(), arrow: m === 'free-end' ? 'end' : m === 'free-both' ? 'both' : undefined };
      if (op.arrow) op.pts = op.pts.map((q) => [Math.min(Math.max(q[0], x0 + 12), x1 - 12), q[1]]);
    } else if (t === 'hl') op = { t: 'hl', color: o.color, size, pts: o.mode === 'line' ? [[x0 + 8, y], [x1 - 8, y]] : wave() };
    else if (t === 'shape') {
      const sh = h - 10 - size;
      op = mk.form === 'line' ? { t: 'shape', kind: 'line', feel: o.feel, seed: 7, color: o.color, size, a: [x0 + 30, y + sh / 3], b: [x1 - 30, y - sh / 3] }
        : { t: 'shape', kind: mk.form, fill: o.fill, feel: o.feel, seed: 7, color: o.color, size, a: [w / 2 - sh * 1.3, (h - sh) / 2], b: [w / 2 + sh * 1.3, (h + sh) / 2] };
    } else if (t === 'text') op = { t: 'text', color: o.color, size: Math.min(o.size, h - 10), x: 8, y: (h - Math.min(o.size, h - 10) * 1.1) / 2, text: 'Aa Bb Cc', font: mk.font };
    if (op) M.draw(g, op);
  }
  function closeMfly() {
    if (mfly.hidden) return;
    closeCombo();
    mfly.hidden = true;
    mfly.innerHTML = '';
    mtools.querySelectorAll('[aria-expanded]').forEach((b) => b.removeAttribute('aria-expanded'));
  }
  let fontList = null;

  /** The installed fonts' families (Settings › Personalisation › Fonts), once. */
  async function fontFamilies() {
    if (fontList) return fontList;
    try { fontList = [...new Set(((await OS.fonts.list()) || []).map((f) => f.family).filter(Boolean))].sort((a, b) => a.localeCompare(b)); } catch (e) { fontList = []; }
    return fontList;
  }
  mfly.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const t = mk.tool;
    if (b.dataset.color) {
      mk[t].color = b.dataset.color;
      mfly.querySelectorAll('[data-color]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      paintMtools();
      drawPreview();
      return;
    }
    if (b.dataset.fill || b.dataset.feel) {
      const key = b.dataset.fill ? 'fill' : 'feel';
      mk.shape[key] = b.dataset[key];
      mfly.querySelectorAll('[data-' + key + ']').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      drawPreview();
      say(b.getAttribute('aria-label'));
      return;
    }
    if (b.dataset.mode) {
      if (t === 'shape') mk.form = b.dataset.mode; else mk[t].mode = b.dataset.mode;
      mfly.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      paintMtools();
      drawPreview();
      say(b.getAttribute('aria-label'));
      return;
    }
    if (b.id === 'mFont') { openCombo(b, b._opts || [['', 'System font']], (f) => { mk.font = f; setCombo(b, b._opts, f); drawPreview(); }); return; }
    if (b.id === 'mClear') { begin(); st.marks = []; commit(); closeMfly(); say('All marks taken off'); }
  });
  mfly.addEventListener('input', (e) => {
    if (e.target.id !== 'mSize') return;
    mk[mk.tool].size = +e.target.value;
    $('#mSizeOut').textContent = e.target.value;
    drawPreview();
  });
  mfly.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMfly(); const b = mtools.querySelector('[aria-pressed="true"]'); if (b) b.focus(); } });
  document.addEventListener('pointerdown', (e) => { if (!mfly.hidden && !mfly.contains(e.target) && !e.target.closest('#mtools, .pe-cfly')) closeMfly(); });

  /** A point under the pointer, in the frame's pixels. */
  function toFrame(e) {
    const r = box.getBoundingClientRect();
    return [(e.clientX - r.left - fit.x) / fit.k + view_.ox, (e.clientY - r.top - fit.y) / fit.k + view_.oy];
  }
  let erasing = false;

  /** Takes off the mark on top under a point; true when one went. */
  function eraseAt(q) {
    for (let i = st.marks.length - 1; i >= 0; i--) {
      if (M.hit(st.marks[i], q[0], q[1], 6 / fit.k)) { st.marks = st.marks.slice(0, i).concat(st.marks.slice(i + 1)); return true; }
    }
    return false;
  }
  box.addEventListener('pointerdown', (e) => {
    if ((tool === 'retouch' || (tool === 'background' && bgUi.on)) && !compare && img && !busy && e.button === 0) {
      const q = frameToSource(toFrame(e));
      const size = tool === 'retouch' ? rt.size : bgUi.size;
      const r = size / 2 / fit.k / coverNow();
      if (tool === 'retouch' && rt.mode === 'redeye') {
        begin();
        st.fixes = st.fixes.concat([{ t: 'redeye', x: q[0], y: q[1], r }]);
        commit();
        say('Red eye fixed');
        return;
      }
      liveBrush = { tool, pts: [q], r, size, screen: [[e.clientX, e.clientY]] };
      box.setPointerCapture(e.pointerId);
      e.preventDefault();
      paintBrushLive();
      return;
    }
    if (tool !== 'markup' || compare || !img || busy || e.button !== 0) return;
    if (e.target === textIn) return;
    commitText();
    closeMfly();
    const q = toFrame(e);
    const k = fit.k;
    const t = mk.tool;
    if (t === 'text') { e.preventDefault(); startText(e, q); return; }
    if (t === 'eraser') { begin(); erasing = true; if (eraseAt(q)) paint(); box.setPointerCapture(e.pointerId); return; }
    if (t === 'pen') {
      const m = mk.pen.mode;
      if (m === 'line' || m === 'arrow' || m === 'arrow2') live = { t: m === 'line' ? 'line' : 'arrow', color: mk.pen.color, size: mk.pen.size / k, a: q, b: q, both: m === 'arrow2' || undefined };
      else live = { t: 'pen', color: mk.pen.color, size: mk.pen.size / k, pts: [q], arrow: m === 'free-end' ? 'end' : m === 'free-both' ? 'both' : undefined };
    } else if (t === 'hl') live = { t: 'hl', color: mk.hl.color, size: mk.hl.size / k, pts: mk.hl.mode === 'line' ? [q, q] : [q], straight: mk.hl.mode === 'line' || undefined };
    else if (t === 'shape') live = { t: 'shape', kind: mk.form, fill: mk.shape.fill, feel: mk.shape.feel, seed: 1 + Math.floor(Math.random() * 2147483646), color: mk.shape.color, size: mk.shape.size / k, a: q, b: q };
    else if (t === 'soft' || t === 'pixelate') live = { t, x: q[0], y: q[1], w: 0, h: 0, amount: mk.soft.size / k };
    box.setPointerCapture(e.pointerId);
    e.preventDefault();
    paintMarks();
  });
  box.addEventListener('pointermove', (e) => {
    if (liveBrush) {
      const last = liveBrush.screen[liveBrush.screen.length - 1];
      if (Math.hypot(e.clientX - last[0], e.clientY - last[1]) < 2) return;
      liveBrush.screen.push([e.clientX, e.clientY]);
      liveBrush.pts.push(frameToSource(toFrame(e)));
      paintBrushLive();
      return;
    }
    if (erasing) { if (eraseAt(toFrame(e))) paint(); return; }
    if (!live) return;
    const q = toFrame(e);
    if (live.straight) live.pts = [live.pts[0], q];
    else if (live.pts) {
      const last = live.pts[live.pts.length - 1];
      if (Math.hypot(q[0] - last[0], q[1] - last[1]) * fit.k < 1.5) return;
      live.pts.push(q);
    } else if (live.a) {
      live.b = e.shiftKey && live.t !== 'arrow' && live.t !== 'line' && live.kind !== 'line' ? [live.a[0] + Math.sign(q[0] - live.a[0]) * Math.max(Math.abs(q[0] - live.a[0]), Math.abs(q[1] - live.a[1])), live.a[1] + Math.sign(q[1] - live.a[1]) * Math.max(Math.abs(q[0] - live.a[0]), Math.abs(q[1] - live.a[1]))] : q;
    } else { live.w = q[0] - live.x; live.h = q[1] - live.y; }
    paintMarks();
  });
  const endMark = () => {
    if (liveBrush) {
      const lb = liveBrush;
      liveBrush = null;
      const pts = lb.pts.map((q) => [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]);
      begin();
      if (lb.tool === 'retouch') { st.fixes = st.fixes.concat([{ t: 'heal', pts, r: lb.r }]); commit(); say('Spot fixed'); return; }
      const keep = bgUi.brush === 'keep';
      st.bg = Object.assign({}, st.bg, { mode: st.bg.mode === 'none' && keep ? 'blur' : st.bg.mode, strokes: st.bg.strokes.concat([bgUi.soft ? { keep, pts, r: lb.r, soft: bgUi.soft } : { keep, pts, r: lb.r }]) });
      commit();
      say(keep ? 'Added to the mask' : 'Removed from the mask');
      return;
    }
    if (erasing) { erasing = false; commit(); return; }
    if (!live) return;
    const m = live;
    live = null;
    if (m.straight) { delete m.straight; if (Math.hypot(m.pts[1][0] - m.pts[0][0], m.pts[1][1] - m.pts[0][1]) * fit.k < 4) { paintMarks(); return; } }
    const tiny = m.a ? Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]) * fit.k < 4 : m.w != null ? Math.abs(m.w) * fit.k < 4 || Math.abs(m.h) * fit.k < 4 : false;
    if (tiny) { paintMarks(); return; }
    const done = m.w != null ? Object.assign(m, M.norm(m)) : m;
    begin();
    st.marks = st.marks.concat([done]);
    commit();
    say((done.t === 'soft' ? 'Blur' : done.t === 'pixelate' ? 'Pixelation' : done.t === 'shape' ? formName(done.kind) : SHAPE_NAMES[done.t] || MTOOL_NAMES[done.t]) + ' added');
  };
  box.addEventListener('pointerup', endMark);
  box.addEventListener('pointercancel', endMark);

  let textAt = null;

  /** Text is typed where it's clicked (Enter adds it, Shift+Enter starts a new line, Escape leaves it out). */
  function startText(e, q) {
    const r = box.getBoundingClientRect();
    textAt = q;
    textIn.value = '';
    textIn.style.left = (e.clientX - r.left) + 'px';
    textIn.style.top = (e.clientY - r.top) + 'px';
    textIn.style.fontSize = mk.text.size + 'px';
    textIn.style.color = mk.text.color;
    textIn.style.fontFamily = (mk.font ? '"' + mk.font + '", ' : '') + 'system-ui, "Segoe UI", sans-serif';
    textIn.hidden = false;
    fitText();
    setTimeout(() => textIn.focus(), 0);
  }
  function fitText() {
    textIn.style.height = 'auto';
    textIn.style.width = 'auto';
    textIn.style.height = textIn.scrollHeight + 'px';
    textIn.style.width = Math.max(40, textIn.scrollWidth + 4) + 'px';
  }
  function commitText() {
    if (textIn.hidden) return;
    const text = textIn.value.replace(/\s+$/, '');
    textIn.hidden = true;
    if (!text || !textAt) { textAt = null; return; }
    begin();
    st.marks = st.marks.concat([{ t: 'text', color: mk.text.color, size: mk.text.size / fit.k, x: textAt[0], y: textAt[1], text, font: mk.font }]);
    textAt = null;
    commit();
    say('Text added');
  }
  textIn.addEventListener('input', fitText);
  textIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitText(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); textIn.hidden = true; textAt = null; }
  });
  textIn.addEventListener('blur', () => setTimeout(commitText, 0));

  /**
   * Crop's controls
   *
   * Turning, flipping and straightening, and the aspect ratio button.
   */
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !img) return;
    if (b.id === 'ratioBtn') { openRatios(); return; }
    const act = b.dataset.act;
    if (act === 'turn-l') turn(-1);
    else if (act === 'turn-r') turn(1);
    else if (act === 'flip-h') flip(true);
    else if (act === 'flip-v') flip(false);
  });
  const ang = $('#angIn');
  ang.addEventListener('input', () => {
    if (!img) return;
    begin();
    st.ang = +ang.value;
    paint();
  });
  ang.addEventListener('change', () => { commit(); say('Straightened ' + st.ang + ' degrees'); });
  ang.addEventListener('dblclick', () => {
    if (!img) return;
    begin();
    st.ang = 0;
    commit();
    say('Straightened 0 degrees');
  });

  /**
   * The crop frame
   *
   * Dragging the frame or its handles, and moving it with the arrow keys.
   */
  let drag = null;
  cropEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !img || busy) return;
    const hd = e.target.closest('[data-h]');
    drag = { h: hd ? hd.dataset.h : 'move', x0: e.clientX, y0: e.clientY, c0: Object.assign({}, st.crop) };
    begin();
    cropEl.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  cropEl.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.x0) / (frameW() * fit.k), dy = (e.clientY - drag.y0) / (frameH() * fit.k);
    st.crop = adjust(drag.c0, drag.h, dx, dy);
    placeCrop();
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    commit();
    const c = cropPx();
    say('Crop ' + c.w + ' by ' + c.h + ' pixels');
  };
  cropEl.addEventListener('pointerup', endDrag);
  cropEl.addEventListener('pointercancel', endDrag);

  /** Arrow keys move the crop by 1% of the picture (10% with Ctrl); with Shift they move its right and bottom sides. */
  cropEl.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d || !img) return;
    e.preventDefault();
    const step = e.ctrlKey ? 0.1 : 0.01;
    begin();
    st.crop = adjust(st.crop, e.shiftKey ? (d[0] ? 'e' : 's') : 'move', d[0] * step, d[1] * step);
    commit();
  });
  cropEl.addEventListener('keyup', (e) => {
    if (!e.key.startsWith('Arrow')) return;
    const c = cropPx();
    say('Crop ' + c.w + ' by ' + c.h + ' pixels, ' + Math.round(st.crop.x * 100) + '% from the left, ' + Math.round(st.crop.y * 100) + '% from the top');
  });

  /**
   * Opening a picture
   *
   * Empty state, file picker, unsaved edits, and big pictures on the server.
   */
  function showEmpty() {
    const el = $('#empty');
    const icon = OS.sysIcon ? OS.sysIcon('app.photos') : '';
    el.innerHTML = (icon ? '<img src="' + esc(icon) + '" alt="">' : '') +
      '<div class="pe-empty-title">Open a picture to edit</div>' +
      '<div class="pe-empty-text">Crop it, straighten it, change its light and colour, or give it a filter. The picture isn’t changed until you save, and Save as copy keeps it as it was.</div>' +
      '<button type="button" class="btn btn-primary" id="openBtn">Open a picture</button>';
    el.hidden = false;
    bar.hidden = true;
    pane.hidden = true;
    cropEl.hidden = true;
    $('#clip').hidden = true;
    $('#info').textContent = '';
    $('#openBtn').addEventListener('click', pickFile);
    paintBar();
    OS.win.loaded();
  }

  async function pickFile() {
    if (!(await mayLeave())) return;
    const path = await OS.dialog.open({ title: 'Open a picture', accept: KINDS, startIn: file ? U.dirname(file.path) : '/Pictures' });
    if (path) openPath(path);
  }

  async function mayLeave() {
    if (!img || snap() === base) return true;
    return OS.dialog.confirm({ title: 'Leave your edits?', message: 'The edits to “' + file.name + '” haven’t been saved. They’ll be lost.', okLabel: 'Leave them', danger: true });
  }

  /**
   * A picture's width and height from the first part of its file (JPEG, PNG, WebP, GIF, BMP), without decoding it;
   * null when it can't tell (AVIF).
   */
  async function pictureSize(blob) {
    const d = new DataView(await blob.slice(0, Math.min(blob.size, 1 << 20)).arrayBuffer());
    const n = d.byteLength, u = (i) => d.getUint8(i);
    if (n > 24 && d.getUint32(0) === 0x89504E47) return { w: d.getUint32(16), h: d.getUint32(20) };
    if (n > 10 && u(0) === 0x47 && u(1) === 0x49 && u(2) === 0x46) return { w: d.getUint16(6, true), h: d.getUint16(8, true) };
    if (n > 26 && u(0) === 0x42 && u(1) === 0x4D) return { w: Math.abs(d.getInt32(18, true)), h: Math.abs(d.getInt32(22, true)) };
    if (n > 30 && d.getUint32(0) === 0x52494646 && d.getUint32(8) === 0x57454250) {
      const kind = String.fromCharCode(u(12), u(13), u(14), u(15));
      if (kind === 'VP8X') return { w: 1 + (u(24) | (u(25) << 8) | (u(26) << 16)), h: 1 + (u(27) | (u(28) << 8) | (u(29) << 16)) };
      if (kind === 'VP8 ') return { w: d.getUint16(26, true) & 0x3fff, h: d.getUint16(28, true) & 0x3fff };
      if (kind === 'VP8L') { const b = d.getUint32(21, true); return { w: 1 + (b & 0x3fff), h: 1 + ((b >> 14) & 0x3fff) }; }
    }
    if (n > 4 && u(0) === 0xFF && u(1) === 0xD8) {
      let i = 2;
      while (i + 9 < n) {
        if (u(i) !== 0xFF) { i++; continue; }
        const m = u(i + 1);
        if (m === 0xFF) { i++; continue; }
        if (m === 0x01 || (m >= 0xD0 && m <= 0xD8)) { i += 2; continue; }
        if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { w: d.getUint16(i + 7), h: d.getUint16(i + 5) };
        i += 2 + d.getUint16(i + 2);
      }
    }
    return null;
  }

  async function canvasOf(blob) {
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close();
    return c;
  }

  /** A large picture opened on the server, and the preview of it the server made: { big, prev }. */
  async function openBig(blob) {
    const b = await OS.media.picture(blob);
    try {
      const f = Math.min(1, Math.sqrt(PREVIEW_PX / (b.w * b.h)));
      const c = await canvasOf(await OS.media.region(b.id, { x: 0, y: 0, w: b.w, h: b.h, s: f, preview: true }));
      return { big: b, prev: c };
    } catch (e) {
      OS.media.close(b.id);
      throw e;
    }
  }

  async function openPath(path) {
    const name = String(path).split('/').pop();
    if (!KINDS.includes(extOf(name))) { OS.notify('Photos opens JPEG, PNG, WebP, GIF, BMP and AVIF pictures.', { type: 'error', title: 'Can’t open “' + name + '”' }); if (!img && $('#home').hidden) showHome(); return; }
    setBusy(true);
    OS.win.loading('Opening the picture');
    try {
      /** Read fresh, never from the browser's cache: a picture just saved over keeps its address. */
      let blob;
      if (OS.fs.isUsb(path)) blob = await OS.fs.readBlob(path);
      else {
        const res = await fetch(OS.fs.rawUrl(path), { cache: 'no-store', credentials: 'same-origin' });
        if (!res.ok) throw new Error('“' + name + '” couldn’t be read.');
        blob = await res.blob();
      }
      letBigGo();
      const dims = await pictureSize(blob).catch(() => null);
      let opened = null;
      if (dims && dims.w * dims.h > SAVE_PX) {
        OS.win.loading('Opening a large picture on the server');
        opened = await openBig(blob).catch((e) => { OS.notify(e.message + ' It’s opened here and saved at 16 megapixels at most.', { type: 'warning', title: 'Opened in the browser' }); return null; });
      }
      if (prev) { prev.width = 0; prev.height = 0; }
      if (imgUrl) { URL.revokeObjectURL(imgUrl); imgUrl = ''; }
      if (opened) {
        big = opened.big;
        prev = opened.prev;
        img = prev;
        sw = big.w;
        sh = big.h;
      } else {
        const url = URL.createObjectURL(blob);
        const im = new Image();
        im.src = url;
        try { await im.decode(); } catch (e) { URL.revokeObjectURL(url); throw new Error('“' + name + '” couldn’t be opened. It may be damaged, or in a form this browser can’t show.'); }
        img = im;
        imgUrl = url;
        sw = im.naturalWidth;
        sh = im.naturalHeight;
        const f = Math.min(1, Math.sqrt(PREVIEW_PX / (sw * sh)));
        prev = document.createElement('canvas');
        prev.width = Math.max(1, Math.round(sw * f));
        prev.height = Math.max(1, Math.round(sh * f));
        const g = prev.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(im, 0, 0, prev.width, prev.height);
      }
      const fw = Math.min(1, Math.sqrt(2e6 / (prev.width * prev.height)));
      if (work && work !== prev) { work.width = 0; work.height = 0; }
      if (fw < 1) {
        work = document.createElement('canvas');
        work.width = Math.max(1, Math.round(prev.width * fw));
        work.height = Math.max(1, Math.round(prev.height * fw));
        const wg = work.getContext('2d');
        wg.imageSmoothingQuality = 'high';
        wg.drawImage(prev, 0, 0, work.width, work.height);
      } else work = prev;
      file = { path, name, ext: extOf(name) };
      infoStat = null;
      closeInfo();
      st = fresh();
      retint(true);
      base = snap();
      undos = []; redos = []; pending = null; compare = false; live = null; liveBrush = null; fixKey = ''; fixed = null;
      $('#empty').hidden = true;
      leaveHome();
      if (tool !== 'crop') buildPane();
      OS.win.setTitle(name);
      OS.win.setDirty(false);
      busy = false;
      paint();
      say(name + ' open, ' + sw + ' by ' + sh + ' pixels');
    } catch (e) {
      OS.notify(e.message, { type: 'error', title: 'Can’t open the picture' });
      if (!img && $('#home').hidden) showHome();
    } finally {
      OS.win.loaded();
      setBusy(false);
    }
  }

  function setBusy(on) {
    busy = on;
    document.body.classList.toggle('pe-busy', on);
    paintBar();
  }

  /**
   * All photos
   *
   * The drive's pictures by month, newest first, in justified rows.
   */
  const home = $('#home');
  const ratios = {};
  let homeList = [];

  async function showHome() {
    document.body.classList.add('pe-home');
    home.hidden = false;
    $('#empty').hidden = true;
    OS.win.setTitle('Photos');
    OS.win.setDirty(false);
    home.innerHTML = '<div class="pe-hhead"><h1 class="pe-htitle">All photos</h1><span class="spacer"></span>' +
      '<button type="button" class="btn" id="hOpen">' + ico('open', 16) + '<span>Open a picture</span></button></div><div class="pe-hbody" id="hBody"></div>';
    $('#hOpen').addEventListener('click', pickFile);
    let list = [];
    try { list = await OS.fs.search('', 'image', 2000); } catch (e) { list = []; }
    homeList = (Array.isArray(list) ? list : []).filter((e) => KINDS.includes(extOf(e.name))).sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    const body = $('#hBody');
    if (!body) return;
    if (!homeList.length) {
      const icon = OS.sysIcon ? OS.sysIcon('app.photos') : '';
      body.innerHTML = '<div class="pe-hnone">' + (icon ? '<img src="' + esc(icon) + '" alt="">' : '') + '<div class="pe-empty-title">No photos yet</div>' +
        '<div class="pe-empty-text">Pictures on your drive show up here: JPEG, PNG, WebP, GIF, BMP and AVIF. Open one from somewhere else with Open a picture.</div></div>';
      OS.win.loaded();
      return;
    }
    const groups = [];
    let last = null;
    homeList.forEach((e, i) => {
      const d = new Date((e.mtime || 0) * 1000);
      const key = d.getFullYear() + '-' + d.getMonth();
      if (!last || last.key !== key) { last = { key, label: d.toLocaleDateString([], { month: 'long', year: 'numeric' }), list: [] }; groups.push(last); }
      last.list.push(i);
    });
    body.dataset.rove = 'grid';
    body.innerHTML = groups.map((g) => '<section class="pe-hgroup"><h2>' + esc(g.label) + '</h2><div class="pe-hgrid">' + g.list.map((i) => {
      const e = homeList[i];
      const src = OS.fs.rawUrl(e.path) + '&v=' + (e.mtime || 0);
      const when = new Date((e.mtime || 0) * 1000).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
      return '<button type="button" class="pe-ph" data-i="' + i + '" data-r="' + (ratios[src] || 1.5) + '" title="' + esc(e.name) + '" aria-label="' + esc(e.name + ', ' + when) + '"><img loading="lazy" decoding="async" alt="" src="' + esc(src) + '"></button>';
    }).join('') + '</div></section>').join('');
    body.querySelectorAll('.pe-ph img').forEach((im) => {
      const shape = () => {
        if (!im.naturalWidth) return;
        const r = Math.min(4, Math.max(0.25, im.naturalWidth / im.naturalHeight));
        ratios[im.getAttribute('src')] = r;
        im.parentElement.dataset.r = r;
        justifySoon();
      };
      if (im.complete) shape(); else im.addEventListener('load', shape, { once: true });
      im.addEventListener('error', () => { im.replaceWith(Object.assign(document.createElement('span'), { className: 'pe-ph-broken', innerHTML: ico('image', 24) })); }, { once: true });
    });
    justify();
    rove(home);
    OS.win.loaded();
    say(homeList.length + (homeList.length === 1 ? ' photo' : ' photos'));
  }
  function leaveHome() {
    if (home.hidden) return;
    home.hidden = true;
    home.innerHTML = '';
    document.body.classList.remove('pe-home');
  }

  /** Rows the same height that fill the width, each photo keeping its shape (the last row isn't stretched). */
  function justify() {
    home.querySelectorAll('.pe-hgrid').forEach((grid) => {
      const W = grid.clientWidth, gap = 4, target = W < 520 ? 120 : 170;
      if (!W) return;
      const tiles = [...grid.children];
      let row = [], sum = 0;
      const lay = (items, h) => items.forEach((t) => { t.style.width = Math.floor(+t.dataset.r * h) + 'px'; t.style.height = Math.round(h) + 'px'; });
      tiles.forEach((t) => {
        row.push(t);
        sum += +t.dataset.r;
        const h = (W - gap * (row.length - 1)) / sum;
        if (h <= target) { lay(row, h); row = []; sum = 0; }
      });
      if (row.length) lay(row, target);
    });
  }
  let justifyTimer = 0;
  const justifySoon = () => { clearTimeout(justifyTimer); justifyTimer = setTimeout(justify, 60); };
  new ResizeObserver(() => { if (!home.hidden) justifySoon(); }).observe(home);
  home.addEventListener('click', (e) => {
    const t = e.target.closest('.pe-ph');
    if (t) openPath(homeList[+t.dataset.i].path);
  });

  async function goHome() {
    if (!(await mayLeave())) return;
    closeInfo();
    closeFlyout();
    closeMfly();
    if (ratiosOpen()) { $('#ratios').hidden = true; $('#cropMain').hidden = false; }
    img = null;
    letBigGo();
    file = null;
    st = fresh();
    base = snap();
    undos = []; redos = []; pending = null; compare = false; live = null;
    showHome();
  }
  $('#homeBtn').addEventListener('click', goHome);

  /**
   * Resize pictures
   *
   * The sizes, as Windows' Image Resizer has them: each picture made to fit in the box (turned to suit it).
   */
  const BATCH_SIZES = [['small', 'Small', 854, 480], ['medium', 'Medium', 1366, 768], ['large', 'Large', 1920, 1080], ['phone', 'Phone', 320, 568]];
  const BATCH_FORMATS = [['same', 'As each picture is'], ['jpeg', 'JPEG'], ['png', 'PNG'], ['webp', 'WebP']];
  const batchHome = $('#batch');
  let bo = null;

  function showBatch(paths) {
    const list = paths.filter((p) => KINDS.includes(extOf(p)));
    if (!list.length) { showHome(); return; }
    bo = { paths: list, size: 'medium', w: 1024, h: 768, pct: 50, unit: 'px', smaller: true, turn: true, replace: false, format: 'same', quality: 90 };
    try { Object.assign(bo, JSON.parse(localStorage.getItem('photos.resize') || '{}'), { paths: list }); } catch (e) { /* the last choices are a convenience */ }
    document.body.classList.add('pe-batch');
    leaveHome();
    batchHome.hidden = false;
    OS.win.setTitle('Resize pictures');
    const n = list.length;
    const size = ([id, l, w, h]) => '<label class="pe-bsize"><input type="radio" name="bsize" value="' + id + '"' + (bo.size === id ? ' checked' : '') + '><span class="pe-bname">' + l + '</span><span class="pe-bdim">' + w + ' × ' + h + ' pixels</span></label>';
    batchHome.innerHTML = '<div class="pe-bhead"><h1 id="bTitle">Resize pictures</h1><p>' + (n === 1 ? esc(U.basename(list[0])) : n + ' pictures') + '</p></div>' +
      '<fieldset class="pe-bsizes"><legend>Size</legend>' + BATCH_SIZES.map(size).join('') +
      '<label class="pe-bsize"><input type="radio" name="bsize" value="custom"' + (bo.size === 'custom' ? ' checked' : '') + '><span class="pe-bname">Custom</span>' +
      '<span class="pe-bcustom"><input class="input" id="bW" inputmode="numeric" aria-label="Width in pixels" value="' + bo.w + '"> × <input class="input" id="bH" inputmode="numeric" aria-label="Height in pixels" value="' + bo.h + '"> pixels</span></label>' +
      '<label class="pe-bsize"><input type="radio" name="bsize" value="pct"' + (bo.size === 'pct' ? ' checked' : '') + '><span class="pe-bname">Percent</span>' +
      '<span class="pe-bcustom"><input class="input" id="bPct" inputmode="numeric" aria-label="Percent of each picture’s size" value="' + bo.pct + '"> %</span></label></fieldset>' +
      '<fieldset class="pe-bopts"><legend>Options</legend>' +
      '<label class="pe-check"><input type="checkbox" id="bSmaller"' + (bo.smaller ? ' checked' : '') + '>Make pictures smaller but not larger</label>' +
      '<label class="pe-check"><input type="checkbox" id="bTurn"' + (bo.turn ? ' checked' : '') + '>Turn the size to suit upright pictures</label>' +
      '<label class="pe-check"><input type="checkbox" id="bReplace"' + (bo.replace ? ' checked' : '') + '>Replace the originals (they go to the Trash) instead of saving copies</label>' +
      '<div class="pe-brow"><span>Format</span>' + comboHtml('bFmt', BATCH_FORMATS, bo.format, 'Format') +
      '<div class="pe-slider" id="bQ"><label for="bQIn">Quality</label><output id="bQOut" for="bQIn">' + bo.quality + '</output><input type="range" id="bQIn" min="10" max="100" step="1" value="' + bo.quality + '"></div></div></fieldset>' +
      '<div class="pe-bprog" id="bProg" hidden><span id="bProgText" role="status"></span><div class="pe-bbar"><i id="bBar"></i></div><ul class="pe-bfails" id="bFails" hidden></ul></div>' +
      '<div class="pe-bfoot"><button type="button" class="btn btn-primary" id="bGo">Resize</button><button type="button" class="btn" id="bCancel">Cancel</button></div>';
    paintBatch();
    batchHome.querySelector('input[name="bsize"]:checked').focus();
    OS.win.loaded();
    say('Resize ' + (n === 1 ? 'one picture' : n + ' pictures') + '. Choose a size.');
  }

  function paintBatch() {
    $('#bQ').hidden = bo.format === 'png';
    $('#bQOut').textContent = String(bo.quality);
  }

  batchHome.addEventListener('change', (e) => {
    const t = e.target;
    if (t.name === 'bsize') bo.size = t.value;
    else if (t.id === 'bSmaller') bo.smaller = t.checked;
    else if (t.id === 'bTurn') bo.turn = t.checked;
    else if (t.id === 'bReplace') { bo.replace = t.checked; $('#bGo').textContent = 'Resize'; }
  });
  batchHome.addEventListener('input', (e) => {
    const t = e.target;
    const num = () => Math.max(0, parseInt(String(t.value).replace(/\D/g, ''), 10) || 0);
    if (t.id === 'bW' || t.id === 'bH') { bo[t.id === 'bW' ? 'w' : 'h'] = num(); bo.size = 'custom'; batchHome.querySelector('input[value="custom"]').checked = true; }
    else if (t.id === 'bPct') { bo.pct = Math.min(1000, num()); bo.size = 'pct'; batchHome.querySelector('input[value="pct"]').checked = true; }
    else if (t.id === 'bQIn') { bo.quality = +t.value; paintBatch(); }
  });
  batchHome.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.id === 'bFmt') { openCombo(b, BATCH_FORMATS, (f) => { bo.format = f; setCombo(b, BATCH_FORMATS, f); paintBatch(); }); return; }
    if (b.id === 'bCancel') { OS.win.close ? OS.win.close() : window.close(); return; }
    if (b.id === 'bGo') runBatch();
    if (b.id === 'bShow') OS.open('files', { path: b.dataset.dir, select: b.dataset.path });
  });

  /** The size a w × h picture is made, by the choices: { w, h }, or null when it can't be told. */
  function batchTarget(w, h) {
    let f;
    if (bo.size === 'pct') f = bo.pct / 100;
    else {
      const p = BATCH_SIZES.find((x) => x[0] === bo.size);
      let bw = p ? p[2] : bo.w, bh = p ? p[3] : bo.h;
      if (!bw && !bh) return null;
      if (bo.turn && bw && bh && (h > w) !== (bh > bw)) [bw, bh] = [bh, bw];
      f = Math.min(bw ? bw / w : Infinity, bh ? bh / h : Infinity);
    }
    if (!(f > 0)) return null;
    if (bo.smaller) f = Math.min(1, f);
    return { w: Math.max(1, Math.round(w * f)), h: Math.max(1, Math.round(h * f)), f };
  }

  /** The words put after a copy's name: "Beach (Small).jpg". */
  const batchTag = () => (bo.size === 'pct' ? bo.pct + '%' : bo.size === 'custom' ? 'Custom' : BATCH_SIZES.find((x) => x[0] === bo.size)[1]);

  /** One picture made smaller (or larger) and saved; false when it was left as it was (already that size). */
  async function resizeOne(path) {
    const name = U.basename(path), ext = extOf(name);
    let blob;
    if (OS.fs.isUsb(path)) blob = await OS.fs.readBlob(path);
    else {
      const res = await fetch(OS.fs.rawUrl(path), { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) throw new Error('it couldn’t be read');
      blob = await res.blob();
    }
    const fmt = bo.format !== 'same' ? bo.format : ext === 'jpg' || ext === 'jpeg' || ext === 'avif' ? 'jpeg' : ext === 'png' || ext === 'webp' ? ext : 'png';
    const sameFormat = formatOfExt(ext) === fmt;
    let dims = await pictureSize(blob).catch(() => null);
    let cv = null;
    if (dims && dims.w * dims.h > SAVE_PX) {
      const t = batchTarget(dims.w, dims.h);
      if (!t) throw new Error('the size isn’t set');
      if (t.f === 1 && sameFormat) return false;
      const b = await OS.media.picture(blob);
      try {
        const tt = batchTarget(b.w, b.h);
        cv = await canvasOf(await OS.media.region(b.id, { x: 0, y: 0, w: b.w, h: b.h, s: Math.min(1, tt.f) }));
        if (cv.width !== tt.w || cv.height !== tt.h) cv = scaledCanvas(cv, tt.w, tt.h);
      } finally { OS.media.close(b.id); }
    } else {
      const bmp = await createImageBitmap(blob).catch(() => { throw new Error('it couldn’t be opened'); });
      const t = batchTarget(bmp.width, bmp.height);
      if (!t) { bmp.close(); throw new Error('the size isn’t set'); }
      if (t.f === 1 && sameFormat) { bmp.close(); return false; }
      cv = scaledCanvas(bmp, t.w, t.h);
      bmp.close();
    }
    const type = FORMATS.find((x) => x[0] === fmt)[2];
    if (fmt === 'jpeg') {
      const flat = document.createElement('canvas');
      flat.width = cv.width; flat.height = cv.height;
      const g = flat.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, flat.width, flat.height);
      g.drawImage(cv, 0, 0);
      cv.width = 0; cv = flat;
    }
    const out = await new Promise((res) => cv.toBlob(res, type, bo.quality / 100));
    cv.width = 0;
    if (!out || (out.type && out.type !== type)) throw new Error('this browser can’t save ' + fmt.toUpperCase());
    const dir = bo.replace && writable(U.dirname(path)) && !OS.fs.isUsb(path) ? U.dirname(path) : writable(U.dirname(path)) ? U.dirname(path) : '/Pictures';
    const newExt = sameFormat ? ext : fmt === 'jpeg' ? 'jpg' : fmt;
    const fname = (bo.replace ? stemOf(name) : stemOf(name) + ' (' + batchTag() + ')') + '.' + newExt;
    if (bo.replace) await OS.fs.remove([path]);
    const res = await OS.fs.upload(dir, [new File([out], fname, { type })]);
    return Array.isArray(res) && res[0] && res[0].path ? res[0].path : dir.replace(/\/$/, '') + '/' + fname;
  }

  /** A picture drawn at w × h, smoothly: halved a step at a time while it's more than twice as big. */
  function scaledCanvas(src, w, h) {
    let cur = src, cw = src.width, ch = src.height;
    while (cw / 2 > w && ch / 2 > h) {
      const c = document.createElement('canvas');
      c.width = Math.round(cw / 2); c.height = Math.round(ch / 2);
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(cur, 0, 0, c.width, c.height);
      if (cur !== src) cur.width = 0;
      cur = c; cw = c.width; ch = c.height;
    }
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const g = out.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur, 0, 0, w, h);
    if (cur !== src) cur.width = 0;
    return out;
  }

  async function runBatch() {
    if (bo.size === 'custom' && !bo.w && !bo.h) { OS.notify('Type a width, a height or both.', { type: 'error', title: 'Choose a size' }); $('#bW').focus(); return; }
    if (bo.size === 'pct' && !bo.pct) { OS.notify('Type a percentage above 0.', { type: 'error', title: 'Choose a size' }); $('#bPct').focus(); return; }
    if (bo.replace && !(await OS.dialog.confirm({ title: 'Replace the originals?', message: (bo.paths.length === 1 ? 'The picture' : 'The ' + bo.paths.length + ' pictures') + ' as they are now will go to the Trash, and the resized ones take their place.', okLabel: 'Replace them' }))) return;
    try { const keep = Object.assign({}, bo); delete keep.paths; localStorage.setItem('photos.resize', JSON.stringify(keep)); } catch (e) { /* the last choices are a convenience */ }
    batchHome.querySelectorAll('fieldset, #bGo').forEach((x) => { x.disabled = true; });
    const prog = $('#bProg'), text = $('#bProgText'), barEl = $('#bBar'), fails = [];
    prog.hidden = false;
    OS.win.setDirty(true);
    let done = 0, left = 0, lastPath = '';
    for (let i = 0; i < bo.paths.length; i++) {
      const p = bo.paths[i];
      text.textContent = 'Resizing ' + (i + 1) + ' of ' + bo.paths.length + ': ' + U.basename(p);
      barEl.style.width = (i / bo.paths.length) * 100 + '%';
      try {
        const r = await resizeOne(p);
        if (r) { done++; lastPath = r; } else left++;
      } catch (e) { fails.push(U.basename(p) + ': ' + (e.message || 'it couldn’t be resized')); }
    }
    barEl.style.width = '100%';
    OS.win.setDirty(false);
    const parts = [done === 1 ? 'One picture resized' : done + ' pictures resized'];
    if (left) parts.push(left === 1 ? 'one was already that size' : left + ' were already that size');
    if (fails.length) parts.push(fails.length === 1 ? 'one couldn’t be' : fails.length + ' couldn’t be');
    text.textContent = parts.join(', ') + '.';
    say(text.textContent);
    if (fails.length) { const ul = $('#bFails'); ul.hidden = false; ul.innerHTML = fails.map((f) => '<li>' + esc(f) + '</li>').join(''); }
    const foot = batchHome.querySelector('.pe-bfoot');
    foot.innerHTML = (lastPath ? '<button type="button" class="btn" id="bShow" data-dir="' + esc(U.dirname(lastPath)) + '" data-path="' + esc(lastPath) + '">Show in Files</button>' : '') +
      '<button type="button" class="btn btn-primary" id="bCancel">Close</button>';
    $('#bCancel').focus();
    if (done) OS.notify(text.textContent, { type: fails.length ? 'warning' : 'success', title: 'Resize pictures', image: lastPath, actions: [{ label: 'Show in Files', action: () => OS.open('files', { path: U.dirname(lastPath), select: lastPath }) }] });
  }

  /**
   * Properties
   *
   * The info button (or Alt+Enter): the picture's name, where it is, its type, its size on disk and in pixels, the size
   * it will be saved at once edited, and when it was last changed.
   */
  const infoFly = $('#infoFly');
  let infoStat = null;
  const TYPE_NAMES = { jpg: 'JPEG picture', jpeg: 'JPEG picture', png: 'PNG picture', webp: 'WebP picture', gif: 'GIF picture', bmp: 'Bitmap picture', avif: 'AVIF picture' };
  async function openInfo() {
    if (!img) return;
    if (!infoFly.hidden) { closeInfo(); return; }
    closeFlyout();
    infoFly.hidden = false;
    $('#infoBtn').setAttribute('aria-expanded', 'true');
    paintInfo();
    infoFly.focus();
    try { infoStat = await OS.fs.stat(file.path); } catch (e) { infoStat = null; }
    if (!infoFly.hidden) paintInfo();
  }
  function closeInfo() {
    if (infoFly.hidden) return;
    infoFly.hidden = true;
    infoFly.innerHTML = '';
    $('#infoBtn').setAttribute('aria-expanded', 'false');
  }
  function paintInfo() {
    if (!file) return;
    const o = saveSize();
    const rows = [
      ['Name', file.name],
      ['Location', OS.fs.isUsb(file.path) ? file.path.replace(/\/[^/]*$/, '') : place(U.dirname(file.path))],
      ['Type', TYPE_NAMES[file.ext] || file.ext.toUpperCase()],
      ['Dimensions', sw + ' × ' + sh + ' px'],
    ];
    if (o.w !== sw || o.h !== sh) rows.push(['Once edited', o.w + ' × ' + o.h + ' px' + (o.capped ? ' (the most the browser saves)' : '')]);
    if (infoStat && infoStat.size != null) rows.push(['Size', U.formatSize(infoStat.size)]);
    if (infoStat && infoStat.mtime) rows.push(['Modified', U.formatDate(infoStat.mtime)]);
    infoFly.innerHTML = '<h2 class="pe-fly-title">Properties</h2><dl class="pe-props">' +
      rows.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd class="selectable">' + esc(v) + '</dd>').join('') + '</dl>';
  }
  infoFly.tabIndex = -1;
  $('#infoBtn').addEventListener('click', openInfo);
  infoFly.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeInfo(); $('#infoBtn').focus(); } });
  document.addEventListener('pointerdown', (e) => { if (!infoFly.hidden && !infoFly.contains(e.target) && !e.target.closest('#infoBtn')) closeInfo(); });

  /**
   * Saving
   *
   * The format a copy is saved in by default: the last one used, else the picture's own (PNG for GIF and BMP, JPEG for
   * AVIF).
   */
  function defaultFormat() {
    if (last.format) return last.format;
    const e = file.ext;
    if (e === 'jpg' || e === 'jpeg' || e === 'avif') return 'jpeg';
    if (e === 'webp') return 'webp';
    return 'png';
  }

  /** Whether a folder takes new files (another account's drive doesn't). */
  const writable = (dir) => !(OS.fs.otherOf && OS.fs.otherOf(dir));
  const copyDir = () => (writable(U.dirname(file.path)) ? U.dirname(file.path) : '/Pictures');

  /** Save (over the original): only in its own format, on your drive (not a USB stick or another account's). */
  const canOverwrite = () => !!file && ['jpg', 'jpeg', 'png', 'webp'].includes(file.ext) && !OS.fs.isUsb(file.path) && writable(file.path);
  const formatOfExt = (e) => (e === 'jpg' || e === 'jpeg' ? 'jpeg' : e);

  /**
   * The edited picture made on the server at its full size, for a picture opened there: drawn here in bands of about
   * 4 megapixels, each from the part of the picture under it, sent as PNG and joined by the server. Each band is drawn
   * a little taller than it is (and taller still to take in a whole blur or pixelation mark, or a spot fix, it
   * touches), so sharpening and those marks come out as they would on the whole picture; the extra rows are cut off.
   */
  async function encodeBig(format, quality, progress) {
    const o = outSize();
    const w = o.w, h = o.h, c = cropPx(), sx = w / c.w, sy = h / c.h;
    const rows = clamp(Math.floor(4e6 / w), 16, h);
    const count = Math.ceil(h / rows);

    /** Output pixels per picture pixel, so each part is fetched no bigger than it's drawn. */
    const ks = Math.min(1, Math.max(sx, sy) * coverNow());
    const toOut = (q) => [(q[0] - c.x) * sx, (q[1] - c.y) * sy];
    const toSrc = (x, y) => frameToSource([c.x + x / sx, c.y + y / sy]);
    const reach = (st.marks || []).filter((m) => m.t === 'blur' || m.t === 'pixelate' || m.t === 'soft').map((m) => {
      const b = M.box(M.mapped(m, toOut, sx)), pad = m.t === 'soft' ? Math.ceil((m.amount || 10) * sx * 2) + 2 : 2;
      return [b.y - pad, b.y + b.h + pad];
    });
    const heals = (st.fixes || []).map((f) => {
      const pts = f.t === 'heal' ? f.pts : [[f.x, f.y]], pad = f.r * 2.5 + 4;
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      return { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
    });
    const blurPad = st.bg && st.bg.mode === 'blur' ? (st.bg.amount || 12) * 3 : 0;
    const over = 8;
    for (let i = 0; i < count; i++) {
      const y0 = i * rows, y1 = Math.min(h, y0 + rows);
      let top = y0 - over, bottom = y1 + over;
      reach.forEach(([a, z]) => { if (z > top && a < bottom) { top = Math.min(top, a); bottom = Math.max(bottom, z); } });
      top = Math.max(0, Math.floor(top));
      bottom = Math.min(h, Math.ceil(bottom));
      const pts = [toSrc(0, top), toSrc(w, top), toSrc(0, bottom), toSrc(w, bottom)];
      const room = 4 / ks + blurPad;
      let x0 = Math.min(...pts.map((q) => q[0])) - room, x1 = Math.max(...pts.map((q) => q[0])) + room;
      let yy0 = Math.min(...pts.map((q) => q[1])) - room, yy1 = Math.max(...pts.map((q) => q[1])) + room;
      heals.forEach((b) => { if (b.x1 > x0 && b.x0 < x1 && b.y1 > yy0 && b.y0 < yy1) { x0 = Math.min(x0, b.x0); x1 = Math.max(x1, b.x1); yy0 = Math.min(yy0, b.y0); yy1 = Math.max(yy1, b.y1); } });
      x0 = clamp(Math.floor(x0), 0, sw - 1); yy0 = clamp(Math.floor(yy0), 0, sh - 1);
      x1 = clamp(Math.ceil(x1), x0 + 1, sw); yy1 = clamp(Math.ceil(yy1), yy0 + 1, sh);
      const part = { x: x0, y: yy0, w: x1 - x0, h: yy1 - yy0 };
      const got = await canvasOf(await OS.media.region(big.id, { x: part.x, y: part.y, w: part.w, h: part.h, s: ks }));
      const k = got.width / part.w;
      let src = got;
      if (RT.isBusy(st.fixes, st.bg)) {
        const shift = (q) => [q[0] - part.x, q[1] - part.y];
        const fixes = st.fixes.map((f) => (f.t === 'heal' ? Object.assign({}, f, { pts: f.pts.map(shift) }) : Object.assign({}, f, { x: f.x - part.x, y: f.y - part.y })));
        const bg = Object.assign({}, st.bg, { strokes: st.bg.strokes.map((t) => Object.assign({}, t, { pts: t.pts.map(shift) })), autoAt: [-part.x, -part.y] });
        src = RT.apply(got, k, fixes, bg, [sw * k, sh * k]);
      }
      const drawn = renderBand(src, k, part, w, h, top, bottom, format === 'jpeg', true);
      if (src !== got) { src.width = 0; src.height = 0; }
      got.width = 0; got.height = 0;
      const band = document.createElement('canvas');
      band.width = w;
      band.height = y1 - y0;
      band.getContext('2d').drawImage(drawn, 0, y0 - top, w, y1 - y0, 0, 0, w, y1 - y0);
      drawn.width = 0; drawn.height = 0;
      const png = await new Promise((res) => band.toBlob(res, 'image/png'));
      band.width = 0; band.height = 0;
      if (!png) throw new Error('A part of the picture couldn’t be made.');
      await OS.media.band(big.id, i, png);
      if (progress) progress((i + 1) / (count + 1));
    }
    const r = await OS.media.join(big.id, { w, h, count, format, quality });
    return r.blob;
  }

  async function encode(format, quality, progress) {
    if (big) return encodeBig(format, quality, progress);
    const s = saveSize();
    const type = FORMATS.find((f) => f[0] === format)[2];
    let src = img, k = 1, full = null;
    if (RT.isBusy(st.fixes, st.bg)) {
      const f = Math.min(1, Math.sqrt(SAVE_PX / (sw * sh)));
      full = document.createElement('canvas');
      full.width = Math.max(1, Math.round(sw * f));
      full.height = Math.max(1, Math.round(sh * f));
      full.getContext('2d').drawImage(img, 0, 0, full.width, full.height);
      src = RT.apply(full, full.width / sw, st.fixes, st.bg);
      k = src.width / sw;
    }
    const cv = render(src, k, s.w, s.h, format === 'jpeg', true);
    if (full) { full.width = 0; full.height = 0; }
    if (src !== img && src !== full) { src.width = 0; src.height = 0; }
    const blob = await new Promise((res) => cv.toBlob(res, type, quality / 100));
    cv.width = 0; cv.height = 0;
    if (!blob || (blob.type && blob.type !== type)) throw new Error('This browser can’t save ' + FORMATS.find((f) => f[0] === format)[1] + ' pictures. Choose another format.');
    return blob;
  }

  /**
   * Saves the edited picture: as name in dir (a copy; "(2)" is added if the name is taken), or over the original,
   * which goes to the Trash first. The editor then opens what was saved, with no edits on it.
   */
  async function save(o) {
    if (!img || busy) return;
    closeFlyout();
    setBusy(true);
    $('#info').textContent = o.over ? 'Saving…' : 'Saving a copy…';
    say($('#info').textContent);
    let trashed = false;
    try {
      const blob = await encode(o.format, o.quality, (f) => { $('#info').textContent = (o.over ? 'Saving… ' : 'Saving a copy… ') + Math.round(f * 100) + '%'; });
      const ext = o.over ? file.ext : o.format === 'jpeg' ? 'jpg' : o.format;
      const fname = (o.over ? stemOf(file.name) : o.name) + '.' + ext;
      if (o.over) { await OS.fs.remove([file.path]); trashed = true; }
      const res = await OS.fs.upload(o.dir, [new File([blob], fname, { type: blob.type })]);
      const saved = Array.isArray(res) && res[0] && res[0].path ? res[0].path : o.dir.replace(/\/$/, '') + '/' + fname;
      last = { format: o.over ? last.format : o.format, quality: o.quality };
      OS.win.setDirty(false);
      base = snap();
      const sname = saved.split('/').pop();
      OS.notify(o.over ? '“' + sname + '” was saved. The picture as it was is in the Trash.' : '“' + sname + '” was saved in ' + place(U.dirname(saved)) + '.', {
        type: 'success', title: o.over ? 'Saved' : 'Copy saved', image: saved,
        actions: [{ label: 'Show in Files', action: () => OS.open('files', { path: U.dirname(saved), select: saved }) }],
      });
      say('Saved ' + sname);
      setBusy(false);
      await openPath(saved);
      return;
    } catch (e) {
      OS.notify(e.message + (trashed ? ' The picture as it was is in the Trash.' : ''), { type: 'error', title: 'Couldn’t save' });
    }
    setBusy(false);
    placeCrop();
  }

  function saveOver() {
    if (!img || busy || !canOverwrite()) return;
    save({ dir: U.dirname(file.path), name: stemOf(file.name), format: formatOfExt(file.ext), quality: last.quality, over: true });
  }

  function saveMenu() {
    if (!img || busy) return;
    const r = $('#saveBtn').getBoundingClientRect();
    OS.menu([
      { label: 'Save', key: 'Ctrl+S', icon: 'save', disabled: !canOverwrite(), title: canOverwrite() ? 'The picture as it is now goes to the Trash' : 'This picture can’t be saved over here; save a copy instead', action: saveOver },
      { label: 'Save as copy…', key: 'Ctrl+Shift+S', icon: 'copy', action: openFlyout },
    ], { x: r.left, y: r.bottom + 4 });
  }

  /**
   * Save as copy
   *
   * The flyout's name, folder, size, format and quality, and a size estimate.
   */
  let fo = null;
  let estTimer = 0;
  function openFlyout() {
    if (!img || busy) return;
    if (!fly.hidden) { closeFlyout(); return; }
    fo = { name: copyName(), dir: copyDir(), format: bgRemoved() && defaultFormat() === 'jpeg' ? 'png' : defaultFormat(), quality: last.quality };
    fly.innerHTML =
      '<h2 class="pe-fly-title">Save as copy</h2>' +
      '<label class="pe-field">Name<input class="input" id="foName" spellcheck="false"></label>' +
      '<div class="pe-field">Save in<div class="pe-place"><span id="foPlace"></span><button type="button" class="pe-link" id="foDir">Change</button></div></div>' +
      '<div class="pe-field">Format' + comboHtml('foFmt', FORMATS, fo.format, 'Format') + '</div>' +
      '<div class="pe-slider" id="foQ"><label for="foQIn">Quality</label><output id="foQOut" for="foQIn"></output><input type="range" id="foQIn" min="10" max="100" step="1"></div>' +
      '<div class="pe-field">Size<div class="pe-dims"><label class="pe-dim-f"><span>Width</span><input class="input" id="wIn" inputmode="numeric"></label>' +
      '<button type="button" class="pe-tb" id="linkBtn" aria-pressed="true" aria-label="Keep the proportions" title="Keep the proportions"></button>' +
      '<label class="pe-dim-f"><span>Height</span><input class="input" id="hIn" inputmode="numeric"></label>' +
      '<label class="pe-dim-f"><span>Scale</span>' + comboHtml('scaleBtn', SCALES, '100', 'Scale') + '</label></div></div>' +
      '<div class="pe-note" id="foNote"></div>' +
      '<div class="pe-actions"><button type="button" class="btn" id="foCancel">Cancel</button><button type="button" class="btn btn-primary" id="foSave">Save</button></div>';
    $('#foName').value = fo.name;
    $('#foQIn').value = String(fo.quality);
    fly.hidden = false;
    paintFlyout();
    $('#foName').focus();
    $('#foName').select();
  }
  function closeFlyout() {
    if (fly.hidden) return;
    closeCombo();
    fly.hidden = true;
    fly.innerHTML = '';
    clearTimeout(estTimer);
  }
  function paintFlyout() {
    $('#foPlace').textContent = place(fo.dir);
    $('#foPlace').title = place(fo.dir);
    setCombo($('#foFmt'), FORMATS, fo.format);
    $('#foQ').hidden = fo.format === 'png';
    $('#foQOut').textContent = String(fo.quality);
    fillFrom0($('#foQIn'));
    const o = outSize();
    const w = $('#wIn'), h = $('#hIn');
    if (document.activeElement !== w) w.value = String(o.w);
    if (document.activeElement !== h) h.value = String(o.h);
    const linked = !st.size || !!st.size.f;
    const lb = $('#linkBtn');
    lb.setAttribute('aria-pressed', String(linked));
    lb.innerHTML = ico(linked ? 'link' : 'pe-unlink', 16);
    const pct = !st.size ? 100 : st.size.f ? Math.round(st.size.f * 100) : 0;
    const known = SCALES.some((x) => +x[0] === pct);
    setCombo($('#scaleBtn'), known ? SCALES : SCALES.concat([['custom', pct ? pct + '%' : 'Custom']]), known ? String(pct) : 'custom');
    const s = saveSize();
    $('#foNote').textContent = s.w + ' × ' + s.h + ' px' + (s.capped ? ', the most the browser saves' : '') + ' · working out the size…';
    clearTimeout(estTimer);
    estTimer = setTimeout(estimate, 250);
  }

  /** About how big the file will be: a small version encoded the same way, scaled up by its pixels. */
  async function estimate() {
    if (fly.hidden || !img) return;
    const s = saveSize();
    const f = Math.min(1, Math.sqrt(250000 / (s.w * s.h)));
    const w = Math.max(1, Math.round(s.w * f)), h = Math.max(1, Math.round(s.h * f));
    const type = FORMATS.find((x) => x[0] === fo.format)[2];
    const cv = render(tinted, tinted.width / sw, w, h, fo.format === 'jpeg', false);
    const blob = await new Promise((res) => cv.toBlob(res, type, fo.quality / 100));
    cv.width = 0; cv.height = 0;
    if (fly.hidden) return;
    const note = $('#foNote');
    if (!blob || (blob.type && blob.type !== type)) { note.textContent = 'This browser can’t save this format.'; return; }
    note.textContent = s.w + ' × ' + s.h + ' px' + (s.capped ? ', the most the browser saves (16 megapixels)' : '') + ' · about ' + U.formatSize(Math.round(blob.size / (f * f)));
  }

  /** A width or height typed: the other follows while the proportions are kept. */
  function sizeTyped(isW) {
    const el = isW ? $('#wIn') : $('#hIn');
    const v = Math.round(Number(String(el.value).replace(/[^\d.]/g, '')));
    const c = cropPx();
    if (!v || v < 1 || v > 16000) { el.value = String(isW ? outSize().w : outSize().h); OS.notify('Give a size from 1 to 16000 pixels.', { title: 'That size won’t do' }); return; }
    begin();
    if (!st.size || st.size.f) {
      const f = isW ? v / c.w : v / c.h;
      st.size = Math.abs(f - 1) < 1e-6 ? null : { f };
    } else {
      const o = outSize();
      st.size = isW ? { w: v, h: o.h } : { w: o.w, h: v };
    }
    commit();
    const o = outSize();
    say(o.w + ' by ' + o.h + ' pixels');
  }
  fly.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'foFmt') { openCombo(b, FORMATS, (f) => { fo.format = f; paintFlyout(); }); return; }
    if (b.id === 'scaleBtn') {
      openCombo(b, SCALES, (v) => {
        begin();
        st.size = +v === 100 ? null : { f: +v / 100 };
        commit();
        const o = outSize();
        say(o.w + ' by ' + o.h + ' pixels');
      });
      return;
    }
    if (b.id === 'linkBtn') {
      begin();
      const o = outSize(), c = cropPx();
      st.size = st.size && !st.size.f ? { f: o.w / c.w } : { w: o.w, h: o.h };
      if (st.size.f && Math.abs(st.size.f - 1) < 1e-6) st.size = null;
      commit();
      say(st.size && !st.size.f ? 'Width and height set apart' : 'Proportions kept');
      return;
    }
    if (b.id === 'foDir') {
      const d = await OS.dialog.folder({ title: 'Save the copy in', startIn: fo.dir });
      if (d && !fly.hidden) { fo.dir = d; paintFlyout(); }
      return;
    }
    if (b.id === 'foCancel') { closeFlyout(); $('#saveBtn').focus(); return; }
    if (b.id === 'foSave') saveFromFlyout();
  });
  fly.addEventListener('input', (e) => {
    if (e.target.id === 'foQIn') { fo.quality = +e.target.value; paintFlyout(); }
  });
  fly.addEventListener('change', (e) => {
    if (e.target.id === 'wIn' || e.target.id === 'hIn') sizeTyped(e.target.id === 'wIn');
  });
  fly.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFlyout(); $('#saveBtn').focus(); return; }
    if (e.key !== 'Enter') return;
    if (e.target.id === 'foName') { e.preventDefault(); saveFromFlyout(); }
    if (e.target.id === 'wIn' || e.target.id === 'hIn') { e.preventDefault(); sizeTyped(e.target.id === 'wIn'); }
  });
  function saveFromFlyout() {
    const name = $('#foName').value.trim().replace(/[\\/:*?"<>|]/g, '-').replace(/\.(jpe?g|png|webp)$/i, '');
    if (!name) { $('#foName').focus(); OS.notify('Give the copy a name.', { title: 'No name' }); return; }
    save({ dir: fo.dir, name, format: fo.format, quality: fo.quality, over: false });
  }
  document.addEventListener('pointerdown', (e) => {
    if (!fly.hidden && !fly.contains(e.target) && !e.target.closest('.pe-cfly')) closeFlyout();
  });

  /**
   * Combo boxes
   *
   * LiteOS's combo box: a button showing the choice, opening a flyout of the others (never the browser's own select).
   */
  function comboHtml(id, opts, value, aria) {
    const cur = opts.find((o) => String(o[0]) === String(value)) || opts[0];
    return '<button type="button" class="combo" id="' + id + '" data-value="' + esc(cur[0]) + '" aria-haspopup="listbox" aria-expanded="false" aria-label="' + esc(aria) + '">' +
      '<span>' + esc(cur[1]) + '</span>' + OS.icon('down', 14) + '</button>';
  }
  function setCombo(btn, opts, value) {
    if (!btn) return;
    const cur = opts.find((o) => String(o[0]) === String(value)) || opts[0];
    btn.dataset.value = cur[0];
    btn.querySelector('span').textContent = cur[1];
  }
  let combo = null;
  function openCombo(btn, opts, onPick) {
    closeCombo();
    let at = Math.max(0, opts.findIndex((o) => String(o[0]) === btn.dataset.value));
    const el = document.createElement('div');
    el.className = 'pe-cfly';
    el.setAttribute('role', 'listbox');
    el.innerHTML = opts.map(([, l], i) => '<button type="button" class="pe-copt' + (i === at ? ' on' : '') + '" role="option" data-i="' + i + '" aria-selected="' + (i === at) + '">' + esc(l) + '</button>').join('');
    document.body.appendChild(el);
    const r = btn.getBoundingClientRect();
    el.style.minWidth = r.width + 'px';
    const below = window.innerHeight - r.bottom - 12;
    const up = el.offsetHeight > below && r.top > below;
    el.style.maxHeight = Math.min(320, up ? r.top - 12 : below) + 'px';
    el.style.top = (up ? r.top - 4 - el.offsetHeight : r.bottom + 4) + 'px';
    el.style.left = Math.max(8, Math.min(r.left, window.innerWidth - el.offsetWidth - 8)) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    const pick = (i) => { closeCombo(); onPick(opts[i][0]); btn.focus(); };
    const mark = (i) => { at = (i + opts.length) % opts.length; [...el.children].forEach((c, j) => { c.classList.toggle('on', j === at); c.setAttribute('aria-selected', j === at); }); el.children[at].focus(); };
    el.addEventListener('click', (e) => { const o = e.target.closest('.pe-copt'); if (o) pick(+o.dataset.i); });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); mark(at + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(at - 1); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(at); }
      else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); closeCombo(); btn.focus(); }
    });
    combo = { el, btn };
    el.children[at].focus();
  }
  function closeCombo() {
    if (!combo) return;
    combo.btn.setAttribute('aria-expanded', 'false');
    combo.el.remove();
    combo = null;
  }
  document.addEventListener('pointerdown', (e) => { if (combo && !combo.el.contains(e.target) && !combo.btn.contains(e.target)) closeCombo(); });
  window.addEventListener('blur', closeCombo);

  /**
   * The bar, keys and menus
   *
   * Undo, redo, reset, compare, save and cancel, the shortcuts and menus.
   */
  function setCompare(on) {
    if (!img || compare === !!on) return;
    compare = !!on;
    paint();
    say(compare ? 'Showing the picture as it was' : 'Showing your edits');
  }
  async function cancel() {
    if (!(await mayLeave())) return;
    OS.win.setDirty(false);
    OS.win.close();
  }
  $('#undoBtn').addEventListener('click', undo);
  $('#redoBtn').addEventListener('click', redo);
  $('#resetBtn').addEventListener('click', reset);
  $('#compareBtn').addEventListener('click', () => setCompare(!compare));
  $('#saveBtn').addEventListener('click', saveMenu);
  $('#cancelBtn').addEventListener('click', cancel);

  document.addEventListener('keydown', (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    const typing = e.target.closest && e.target.closest('input:not([type="range"]), textarea, .pe-flyout');
    if (ctrl && (e.key === 's' || e.key === 'S')) { e.preventDefault(); if (e.shiftKey || !canOverwrite()) openFlyout(); else saveOver(); return; }
    if (ctrl && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); pickFile(); return; }
    if (e.altKey && e.key === 'Enter') { e.preventDefault(); openInfo(); return; }
    if (typing) return;
    if (ctrl && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); undo(); return; }
    if (ctrl && (e.key === 'y' || e.key === 'Y' || (e.shiftKey && (e.key === 'z' || e.key === 'Z')))) { e.preventDefault(); redo(); return; }
    if (ctrl || e.altKey) return;
    if (e.key === '[') { e.preventDefault(); turn(-1); return; }
    if (e.key === ']') { e.preventDefault(); turn(1); return; }
    if (e.key === '\\' && !e.repeat) { e.preventDefault(); setCompare(true); return; }
    if (e.key === 'Escape' && compare) { e.preventDefault(); setCompare(false); return; }
    if (e.key === 'Escape' && ratiosOpen()) { e.preventDefault(); closeRatios(); }
  });
  document.addEventListener('keyup', (e) => {
    if (e.key === '\\') setCompare(false);
  });

  if (OS.win.setMenus) {
    OS.win.setMenus([
      { label: 'File', items: [
        { label: 'All photos', icon: 'back', action: goHome },
        { label: 'Open…', key: 'Ctrl+O', icon: 'open', action: pickFile },
        { label: 'Save', key: 'Ctrl+S', icon: 'save', action: saveOver },
        { label: 'Save as copy…', key: 'Ctrl+Shift+S', icon: 'copy', action: openFlyout },
      ] },
      { label: 'Edit', items: [
        { label: 'Undo', key: 'Ctrl+Z', icon: 'undo', action: undo },
        { label: 'Redo', key: 'Ctrl+Y', icon: 'redo', action: redo },
        { label: 'Reset', icon: 'reload', action: reset },
      ] },
    ]);
  }

  new ResizeObserver(() => { if (img) paint(); }).observe(box);
  OS.win.setTitle('Photos');
  rove(document);
  if (OS.args && OS.args.resize) showBatch(String(OS.args.resize).split(String.fromCharCode(10)).filter(Boolean));
  else if (OS.args && OS.args.path) openPath(OS.args.path); else showHome();
});
