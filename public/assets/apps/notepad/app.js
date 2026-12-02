/**
 * LiteOS Notepad
 *
 * One plain text file per window, opened from Files (OS.args.path) or with File > Open. The text is a <textarea>, so
 * typing, undo and the clipboard are the browser's own; edits made from the menus (Replace, Time/Date) go through
 * insertText so they can be undone too. A file keeps its line endings (Windows CRLF or Unix LF) when it is saved.
 * Word wrap, the zoom and the status bar are remembered per account in this browser.
 */
LiteOS.ready((OS) => {
  'use strict';
  const U = OS.util;
  const $ = (s) => document.querySelector(s);

  /** Larger files are refused: a textarea slows down well before this on a 1 GB thin client. */
  const MAX_OPEN = 5 * 1024 * 1024;
  const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

  const ta = $('#text');
  const findBar = $('#find');
  const findInput = $('#findInput');
  const replaceInput = $('#replaceInput');

  /** The open file: its path (null until saved), name, the text as last saved, its line endings and mtime. */
  const doc = { path: null, name: 'Untitled.txt', saved: '', eol: 'CRLF', savedEol: 'CRLF', mtime: null, saving: false };

  /*
  |--------------------------------------------------------------------------
  | Preferences
  |--------------------------------------------------------------------------
  */
  const PREF_KEY = 'liteos.notepad.prefs.' + ((OS.user && OS.user.username) || 'guest');
  const prefs = Object.assign({ wrap: true, zoom: 1, status: true }, (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch (e) { return {}; } })());
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) { /* private window */ } };

  /** Word wrap, the zoom and the status bar as the preferences say. */
  function applyPrefs() {
    ta.classList.toggle('wrap', !!prefs.wrap);
    ta.setAttribute('wrap', prefs.wrap ? 'soft' : 'off');
    document.documentElement.style.setProperty('--np-zoom', String(prefs.zoom));
    $('#status').hidden = !prefs.status;
    $('#stZoom').textContent = Math.round(prefs.zoom * 100) + '%';
    scheduleMenus();
  }
  function zoom(step) {
    const i = ZOOMS.findIndex((z) => Math.abs(z - prefs.zoom) < 0.001);
    prefs.zoom = step === 0 ? 1 : ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i < 0 ? 4 : i) + step))];
    savePrefs();
    applyPrefs();
  }

  /*
  |--------------------------------------------------------------------------
  | The window: title, unsaved changes, status bar
  |--------------------------------------------------------------------------
  */
  const isDirty = () => ta.value !== doc.saved || doc.eol !== doc.savedEol;
  let wasDirty = null;
  function updateChrome() {
    const dirty = isDirty();
    if (dirty !== wasDirty) { wasDirty = dirty; OS.win.setDirty(dirty); }
    OS.win.setTitle(doc.name + ' - Notepad');
  }
  function updateStatus() {
    const at = ta.selectionStart;
    const before = ta.value.slice(0, at);
    const line = before.split('\n').length;
    const col = at - before.lastIndexOf('\n');
    const sel = Math.abs(ta.selectionEnd - ta.selectionStart);
    $('#stPos').textContent = 'Ln ' + line + ', Col ' + col;
    $('#stChars').textContent = sel ? sel.toLocaleString() + ' of ' + ta.value.length.toLocaleString() + ' characters' : ta.value.length.toLocaleString() + (ta.value.length === 1 ? ' character' : ' characters');
    $('#stEol').textContent = doc.eol === 'CRLF' ? 'Windows (CRLF)' : 'Unix (LF)';
  }
  ta.addEventListener('input', () => { updateChrome(); updateStatus(); if (!findBar.hidden) countMatches(); });
  ['keyup', 'mouseup', 'select', 'focus'].forEach((t) => ta.addEventListener(t, updateStatus));
  document.addEventListener('selectionchange', () => { if (document.activeElement === ta) updateStatus(); });

  /** Put text in the editor as a new file: the cursor at the start, no undo back into the last file. */
  function load(text, file) {
    doc.eol = /\r\n/.test(text) ? 'CRLF' : (/\n/.test(text) ? 'LF' : 'CRLF');
    const value = text.replace(/\r\n?/g, '\n');
    doc.path = file ? file.path : null;
    doc.name = file ? U.basename(file.path) : 'Untitled.txt';
    doc.mtime = file && file.mtime != null ? file.mtime : null;
    doc.saved = value;
    doc.savedEol = doc.eol;
    ta.value = value;
    ta.setSelectionRange(0, 0);
    ta.scrollTop = 0;
    ta.scrollLeft = 0;
    OS.win.setItem(doc.path ? { kind: 'file', name: doc.path } : null);
    updateChrome();
    updateStatus();
    ta.focus();
  }

  /** Whether the unsaved text may be dropped (asks first when there is any). */
  async function mayDiscard(what) {
    if (!isDirty()) return true;
    return OS.dialog.confirm({ title: 'Discard your changes?', message: 'Your changes to ' + doc.name + ' aren’t saved. ' + what, okLabel: 'Don’t save', danger: true });
  }

  /*
  |--------------------------------------------------------------------------
  | Files
  |--------------------------------------------------------------------------
  */
  async function openPath(path) {
    try {
      const info = await OS.fs.stat(path);
      if ((info.size || 0) > MAX_OPEN) {
        OS.notify(U.basename(path) + ' is ' + U.formatSize(info.size) + '. Notepad opens files up to ' + U.formatSize(MAX_OPEN) + '.', { type: 'error', title: 'File too large' });
        return;
      }
      const r = await OS.fs.read(path);
      const text = String(r.content == null ? '' : r.content);
      if (text.indexOf('\u0000') !== -1 && !(await OS.dialog.confirm({ title: 'Open binary file?', message: U.basename(path) + ' contains binary data. Editing and saving it as text can damage it.', okLabel: 'Open anyway', danger: true }))) return;
      load(text, { path, mtime: (r.entry || info).mtime });
    } catch (e) {
      OS.notify(U.basename(path) + ': ' + e.message, { type: 'error', title: 'Couldn’t open file' });
    }
  }
  async function newFile() {
    if (!(await mayDiscard('Start a new file anyway?'))) return;
    load('', null);
  }
  async function openFile() {
    if (!(await mayDiscard('Open another file anyway?'))) return;
    const p = await OS.dialog.open({ title: 'Open', accept: ['txt', 'log', 'text'], startIn: doc.path ? U.dirname(doc.path) : '/Documents' });
    if (p) openPath(p);
  }
  /** Save to the file, or to a new one (Save as, or a file never saved). Resolves to whether it was saved. */
  async function save(as) {
    if (doc.saving) return false;
    let path = doc.path;
    if (!path || as) {
      const p = await OS.dialog.save({ title: as ? 'Save as' : 'Save', defaultName: doc.name, ext: 'txt', startIn: doc.path ? U.dirname(doc.path) : '/Documents' });
      if (!p) return false;
      path = p;
    }
    if (path === doc.path && doc.mtime != null) {
      let now = null;
      try { now = await OS.fs.stat(path); } catch (e) { now = null; }
      if (now && now.mtime !== doc.mtime && !(await OS.dialog.confirm({ title: 'File changed on the drive', message: doc.name + ' was changed somewhere else after you opened it. Saving replaces those changes with yours.', okLabel: 'Replace', danger: true }))) return false;
    }
    doc.saving = true;
    const text = ta.value;
    try {
      const entry = await OS.fs.write(path, doc.eol === 'CRLF' ? text.replace(/\n/g, '\r\n') : text);
      doc.path = path;
      doc.name = U.basename(path);
      doc.saved = text;
      doc.savedEol = doc.eol;
      doc.mtime = entry && entry.mtime != null ? entry.mtime : null;
      OS.win.setItem({ kind: 'file', name: path });
      updateChrome();
      return true;
    } catch (e) {
      OS.notify(e.message, { type: 'error', title: 'Couldn’t save ' + U.basename(path) });
      return false;
    } finally {
      doc.saving = false;
    }
  }

  /*
  |--------------------------------------------------------------------------
  | Editing
  |--------------------------------------------------------------------------
  */
  /** Replace the selection with text as if typed, so Undo takes it back. */
  function insert(text) {
    ta.focus();
    if (!document.execCommand('insertText', false, text)) {
      ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  }
  function timeDate() {
    const d = new Date();
    insert(d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' ' + d.toLocaleDateString());
  }
  async function goToLine() {
    const lines = ta.value.split('\n');
    const now = ta.value.slice(0, ta.selectionStart).split('\n').length;
    const v = await OS.dialog.prompt({ title: 'Go to line', label: 'Line number (1 to ' + lines.length + ')', value: String(now), okLabel: 'Go to' });
    const n = parseInt(v, 10);
    if (!n) { ta.focus(); return; }
    const line = Math.max(1, Math.min(lines.length, n));
    let at = 0;
    for (let i = 0; i < line - 1; i++) at += lines[i].length + 1;
    ta.focus();
    ta.setSelectionRange(at, at);
    scrollToCaret();
    updateStatus();
  }
  /** Bring the caret into view: blur and focus makes the browser scroll a textarea to it. */
  function scrollToCaret() { ta.blur(); ta.focus(); }
  function setEol(eol) {
    if (doc.eol === eol) return;
    doc.eol = eol;
    updateChrome();
    updateStatus();
    scheduleMenus();
  }
  async function clipboard(kind) {
    ta.focus();
    if (kind === 'paste') {
      try { insert(await navigator.clipboard.readText()); } catch (e) { OS.notify('Use Ctrl+V to paste here.', { title: 'Paste' }); }
      return;
    }
    if (!document.execCommand(kind)) OS.notify('Use Ctrl+' + (kind === 'cut' ? 'X' : 'C') + ' here.', { title: kind === 'cut' ? 'Cut' : 'Copy' });
  }

  /*
  |--------------------------------------------------------------------------
  | Find and replace
  |--------------------------------------------------------------------------
  */
  const find = { matchCase: false };
  $('#findPrev').innerHTML = OS.icon('chevUp', 15);
  $('#findNext').innerHTML = OS.icon('down', 15);
  $('#findClose').innerHTML = OS.icon('x', 14);
  $('#replaceToggle').innerHTML = OS.icon('rename', 15);

  function showFind(replace) {
    findBar.hidden = false;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (sel && !sel.includes('\n')) findInput.value = sel;
    setReplace(!!replace || !$('#replaceRow').hidden);
    (replace && findInput.value ? replaceInput : findInput).focus();
    findInput.select();
    countMatches();
  }
  function hideFind() { findBar.hidden = true; ta.focus(); }
  function setReplace(on) {
    $('#replaceRow').hidden = !on;
    $('#replaceToggle').setAttribute('aria-expanded', String(on));
    $('#replaceToggle').classList.toggle('active', on);
  }
  const norm = (s) => (find.matchCase ? s : s.toLowerCase());
  function matches() {
    const q = findInput.value;
    if (!q) return [];
    const hay = norm(ta.value);
    const needle = norm(q);
    const out = [];
    for (let i = hay.indexOf(needle); i !== -1 && out.length < 10000; i = hay.indexOf(needle, i + needle.length)) out.push(i);
    return out;
  }
  function countMatches() {
    const el = $('#findCount');
    const q = findInput.value;
    const all = matches();
    el.classList.toggle('none', !!q && !all.length);
    if (!q) { el.textContent = ''; return; }
    if (!all.length) { el.textContent = 'No results'; return; }
    const at = all.indexOf(ta.selectionStart);
    el.textContent = (at >= 0 && ta.selectionEnd - ta.selectionStart === q.length ? (at + 1) + ' of ' : '') + all.length.toLocaleString() + (at >= 0 ? '' : all.length === 1 ? ' result' : ' results');
  }
  /** Select the next (or previous) match after the selection, going round the end. */
  function findStep(back) {
    const all = matches();
    if (!all.length) { countMatches(); return false; }
    const q = findInput.value.length;
    let i;
    if (back) { i = all.filter((m) => m < ta.selectionStart).pop(); if (i == null) i = all[all.length - 1]; }
    else { i = all.find((m) => m >= ta.selectionEnd || (m > ta.selectionStart && ta.selectionEnd - ta.selectionStart !== q)); if (i == null) i = all[0]; }
    ta.focus();
    ta.setSelectionRange(i, i + q);
    scrollToCaret();
    if (!findBar.hidden) { const keep = document.activeElement; countMatches(); updateStatus(); if (keep !== ta) keep.focus(); }
    return true;
  }
  function selectionIsMatch() {
    const q = findInput.value;
    return !!q && norm(ta.value.slice(ta.selectionStart, ta.selectionEnd)) === norm(q);
  }
  function replaceOne() {
    if (!findInput.value) return;
    if (selectionIsMatch()) insert(replaceInput.value);
    findStep(false);
    replaceInput.focus();
  }
  function replaceAll() {
    const q = findInput.value;
    if (!q) return;
    const all = matches();
    if (!all.length) { countMatches(); return; }
    let out = '';
    let from = 0;
    for (const m of all) { out += ta.value.slice(from, m) + replaceInput.value; from = m + q.length; }
    out += ta.value.slice(from);
    ta.focus();
    ta.select();
    insert(out);
    ta.setSelectionRange(0, 0);
    OS.notify(all.length.toLocaleString() + (all.length === 1 ? ' match was' : ' matches were') + ' replaced.', { type: 'success', title: 'Replace all' });
    countMatches();
  }
  findInput.addEventListener('input', () => { if (findInput.value) { const s = ta.selectionStart; ta.setSelectionRange(s, s); findStep(false); findInput.focus(); } countMatches(); });
  findInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey); findInput.focus(); } });
  replaceInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); replaceOne(); } });
  $('#findPrev').addEventListener('click', () => { findStep(true); findInput.focus(); });
  $('#findNext').addEventListener('click', () => { findStep(false); findInput.focus(); });
  $('#findClose').addEventListener('click', hideFind);
  $('#findCase').addEventListener('click', (e) => { find.matchCase = !find.matchCase; e.currentTarget.setAttribute('aria-pressed', String(find.matchCase)); countMatches(); });
  $('#replaceToggle').addEventListener('click', () => { setReplace($('#replaceRow').hidden); ($('#replaceRow').hidden ? findInput : replaceInput).focus(); });
  $('#replaceOne').addEventListener('click', replaceOne);
  $('#replaceAll').addEventListener('click', replaceAll);

  /*
  |--------------------------------------------------------------------------
  | Menus and keys
  |--------------------------------------------------------------------------
  */
  function menus() {
    return [
      { label: 'File', items: [
        { label: 'New', key: 'Ctrl+Alt+N', icon: 'plus', action: newFile },
        { label: 'Open…', key: 'Ctrl+O', icon: 'open', action: openFile },
        'sep',
        { label: 'Save', key: 'Ctrl+S', icon: 'save', action: () => save(false) },
        { label: 'Save as…', key: 'Ctrl+Shift+S', action: () => save(true) },
      ] },
      { label: 'Edit', items: [
        { label: 'Undo', key: 'Ctrl+Z', icon: 'undo', action: () => { ta.focus(); document.execCommand('undo'); } },
        { label: 'Redo', key: 'Ctrl+Y', icon: 'redo', action: () => { ta.focus(); document.execCommand('redo'); } },
        'sep',
        { label: 'Cut', key: 'Ctrl+X', icon: 'cut', action: () => clipboard('cut') },
        { label: 'Copy', key: 'Ctrl+C', icon: 'copy', action: () => clipboard('copy') },
        { label: 'Paste', key: 'Ctrl+V', icon: 'paste', action: () => clipboard('paste') },
        'sep',
        { label: 'Find…', key: 'Ctrl+F', icon: 'search', action: () => showFind(false) },
        { label: 'Find next', key: 'F3', action: () => (findInput.value ? findStep(false) : showFind(false)) },
        { label: 'Replace…', key: 'Ctrl+H', action: () => showFind(true) },
        { label: 'Go to line…', key: 'Ctrl+G', action: goToLine },
        'sep',
        { label: 'Select all', key: 'Ctrl+A', action: () => { ta.focus(); ta.select(); } },
        { label: 'Time/Date', key: 'F5', icon: 'clock', action: timeDate },
      ] },
      { label: 'View', items: [
        { label: 'Zoom in', key: 'Ctrl+=', icon: 'zoomIn', action: () => zoom(1) },
        { label: 'Zoom out', key: 'Ctrl+-', icon: 'zoomOut', action: () => zoom(-1) },
        { label: 'Restore default zoom', key: 'Ctrl+0', action: () => zoom(0) },
        'sep',
        { label: 'Word wrap', checked: !!prefs.wrap, action: () => { prefs.wrap = !prefs.wrap; savePrefs(); applyPrefs(); } },
        { label: 'Status bar', checked: !!prefs.status, action: () => { prefs.status = !prefs.status; savePrefs(); applyPrefs(); } },
        'sep',
        { label: 'Line endings', items: [
          { label: 'Windows (CRLF)', checked: doc.eol === 'CRLF', action: () => setEol('CRLF') },
          { label: 'Unix (LF)', checked: doc.eol === 'LF', action: () => setEol('LF') },
        ] },
      ] },
    ];
  }
  let menuRaf = 0;
  function scheduleMenus() {
    if (menuRaf) return;
    menuRaf = requestAnimationFrame(() => { menuRaf = 0; OS.win.setMenus(menus()); });
  }

  document.addEventListener('keydown', (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const run = (fn) => { e.preventDefault(); fn(); };
    if (ctrl && e.altKey && k === 'n') return run(newFile);
    if (ctrl && !e.altKey) {
      if (k === 's') return run(() => save(e.shiftKey));
      if (k === 'o') return run(openFile);
      if (k === 'f') return run(() => showFind(false));
      if (k === 'h') return run(() => showFind(true));
      if (k === 'g') return run(goToLine);
      if (k === '=' || k === '+') return run(() => zoom(1));
      if (k === '-') return run(() => zoom(-1));
      if (k === '0') return run(() => zoom(0));
    }
    if (e.key === 'F3') return run(() => (findInput.value ? findStep(e.shiftKey) : showFind(false)));
    if (e.key === 'F5' && document.activeElement === ta) return run(timeDate);
    if (e.key === 'Escape' && !findBar.hidden) return run(hideFind);
    if (e.key === 'Tab' && document.activeElement === ta && !ctrl && !e.altKey && !e.shiftKey) return run(() => insert('\t'));
  });
  ta.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1 : -1); } }, { passive: false });

  /*
  |--------------------------------------------------------------------------
  | Start
  |--------------------------------------------------------------------------
  */
  applyPrefs();
  load('', null);
  if (typeof OS.args.path === 'string' && OS.args.path) openPath(OS.args.path);
});
