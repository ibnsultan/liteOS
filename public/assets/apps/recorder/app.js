/*
|--------------------------------------------------------------------------
| Sound Recorder
|--------------------------------------------------------------------------
|
| Records from a microphone with the browser's MediaRecorder, as Windows' Sound Recorder does: a big record button,
| the time and a live waveform while recording, then a list of recordings to play back. Recordings are Opus in WebM,
| kept in /Music/Recordings (or the folder chosen in Settings) and named by number ("Recording 4") or by date and
| time, renamed in place. Settings (the gear beside New recording) also set the quality and the browser's noise
| suppression and echo cancellation; they are kept per user with the rest of the state.
|
| Markers are added while recording or playing (M), named, and jumped to from the list under the player. Trim keeps a
| part of a recording or cuts one out, saved as a new recording or over it (the original to the Trash), without
| decoding or encoding it again (LOS_trimAudio, assets/js/media/trim.js). The waveform zooms in (Ctrl and the wheel,
| or + and -), from waveforms kept at up to PEAKS_MAX bars.
|
| Settings also choose the format: WebM (Opus) is recorded and saved in the browser; MP3, M4A and WAV are recorded as
| WebM and made on the LiteOS server when recording stops (OS.media, App\Services\MediaJobs), which also trims those
| kinds. The microphone is chosen in Settings or under the record button, where its level shows before recording
| (only once the browser has been allowed to use it, so opening the app never asks).
|
| While recording, each second of sound is also kept in this browser (IndexedDB), so a recording cut short (the
| window or the tab closed, the computer turned off) is saved the next time Sound Recorder opens. A finished one gets
| its length written in (LOS_webmDuration, assets/js/media/webm.js) so it can be seeked, and its waveform (the
| loudness measured while recording) is kept with its length in /.apps/recorder/state.json, so a long recording is
| never decoded on the client to be drawn.
|
*/
LiteOS.ready((OS) => {
  'use strict';

  const U = OS.util;
  const esc = U.escape;
  const $ = (s, el) => (el || document).querySelector(s);
  const DIR = '/Music/Recordings';
  const STATE_DIR = '/.apps/recorder';
  const STATE_FILE = STATE_DIR + '/state.json';
  const AUDIO = ['webm', 'ogg', 'oga', 'opus', 'mp3', 'm4a', 'wav', 'aac', 'flac'];
  /** The waveform kept for each recording: 20 bars a second, at least PEAKS_MIN and at most PEAKS_MAX. */
  const PEAKS_MIN = 600;
  const PEAKS_MAX = 4000;
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
  /** Quality: the bit rate MediaRecorder is asked for (WebM); a recording made into another format is recorded at High. */
  const QUALITY = { low: 32000, medium: 64000, high: 128000 };
  /** Formats: WebM in the browser; the others on the server. */
  const FORMATS = [['webm', 'WebM (Opus)'], ['mp3', 'MP3'], ['m4a', 'M4A (AAC)'], ['wav', 'WAV']];
  /** Quality in each format's own terms (the server's App\Services\MediaJobs::QUALITY). */
  const QUALITY_LABELS = {
    webm: ['32 kb/s', '64 kb/s', '128 kb/s'], mp3: ['64 kb/s', '128 kb/s', '192 kb/s'], m4a: ['64 kb/s', '96 kb/s', '160 kb/s'], wav: ['16 kHz', '44.1 kHz', '48 kHz'],
  };
  const qualityOpts = (f) => ['low', 'medium', 'high'].map((q, i) => [q, q[0].toUpperCase() + q.slice(1) + ' (' + (QUALITY_LABELS[f] || QUALITY_LABELS.webm)[i] + ')']);
  /** The kinds the server can trim (WebM and WAV are trimmed in the browser). */
  const SERVER_TRIM = ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac'];
  const DEFAULTS = { quality: 'medium', dir: '', naming: 'number', noise: true, echo: true, format: 'webm', mic: '' };
  /** The server's media tools: { available, formats } once asked. */
  let server = { available: false, formats: [] };
  if (OS.inShell) document.documentElement.classList.add('in-shell');

  /*
  |--------------------------------------------------------------------------
  | Glyphs (in-app icons, LiteOS's line style)
  |--------------------------------------------------------------------------
  */
  const P = window.LOS_ICON_PATHS || {};
  Object.assign(P, {
    'sr-mic': 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z M5 11a7 7 0 0 0 14 0 M12 18v3',
    'sr-play': 'M8 5.5v13l10.5-6.5z',
    'sr-pause': 'M8.5 5.5v13 M15.5 5.5v13',
    'sr-back10': 'M4.5 12a7.5 7.5 0 1 0 2.2-5.3 M4.5 4v4h4 M10 10v5 M13 10h2.5v5H13z',
    'sr-fwd10': 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3 M19.5 4v4h-4 M9 10v5 M12 10h2.5v5H12z',
    'sr-pen': P.rename || 'M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4',
    'sr-folder': 'M3 7h6l2 2h10v10H3z',
    'sr-menu': 'M4 7h16 M4 12h12 M4 17h8',
    'sr-flag': 'M6 21V4 M6 4h11l-2.5 4L17 12H6',
    'sr-cut': 'M8.5 6a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0 M8.5 18a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0 M8 7.6L20 18 M8 16.4L20 6',
    'sr-zin': 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13 M15.5 15.5L20 20 M7.5 10.5h6 M10.5 7.5v6',
    'sr-zout': 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13 M15.5 15.5L20 20 M7.5 10.5h6',
    'sr-ontop': 'M3.5 5h17v14h-17z M12 11.5h6v5h-6z',
    'sr-expand': 'M14 4h6v6 M20 4l-6.5 6.5 M10 20H4v-6 M4 20l6.5-6.5',
  });
  const ico = (n, s) => OS.icon(n, s || 17);
  /**
   * A narrow window shows one pane at a time: the page (a recording, recording, or ready to record) or the list, which
   * the menu button in the title bar opens and closes (the panes slide in).
   */
  $('#menuBtn').innerHTML = ico('sr-menu', 18);
  function setPage(on) {
    document.body.classList.toggle('sr-page', !!on);
    $('#menuBtn').setAttribute('aria-expanded', String(!on));
  }
  $('#menuBtn').addEventListener('click', () => {
    const toList = document.body.classList.contains('sr-page');
    setPage(!toList);
    if (toList) { const row = $('#list .sr-row.on') || $('#list .sr-row'); if (row) row.focus({ preventScroll: true }); }
  });

  /*
  |--------------------------------------------------------------------------
  | Title bar (chrome: custom), as Clock's
  |--------------------------------------------------------------------------
  */
  (function titleBar() {
    const img = OS.sysIcon ? OS.sysIcon('app.recorder') : null;
    const mark = img ? '<img src="' + esc(img) + '" alt="" draggable="false" width="16" height="16">' : ico('sr-mic', 16);
    $('#tbIcon').innerHTML = mark;
    $('#tbIcon2').innerHTML = mark;
    $('#tbRight').style.right = (OS.win.controlsWidth || 0) + 'px';
    $('#tbNarrow').style.right = (OS.win.controlsWidth || 0) + 'px';
    OS.win.dragRegion($('#tbLeft'));
    OS.win.dragRegion($('#tbRight'));
    OS.win.dragRegion($('#tbNarrow'), (t) => !t.closest('button'));
  })();

  /*
  |--------------------------------------------------------------------------
  | Helpers
  |--------------------------------------------------------------------------
  */
  const pad = (n) => String(n).padStart(2, '0');
  /** 1:05:09, 4:07 (seconds). */
  function clock(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
  }
  const stem = (name) => name.replace(/\.[^.]+$/, '');
  const ext = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');
  const say = (t) => { const s = $('#say'); s.textContent = ''; setTimeout(() => { s.textContent = t; }, 40); };
  function whenText(mtime) {
    const d = new Date(mtime > 1e12 ? mtime : mtime * 1000);
    const today = new Date();
    const y = new Date(today); y.setDate(today.getDate() - 1);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === today.toDateString()) return 'Today, ' + time;
    if (d.toDateString() === y.toDateString()) return 'Yesterday, ' + time;
    return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  }

  /*
  |--------------------------------------------------------------------------
  | What's kept on the drive
  |--------------------------------------------------------------------------
  */
  /** files: what's kept about each recording (length, waveform), by path; settings: the Settings page. */
  const state = { files: {}, speed: 1, settings: Object.assign({}, DEFAULTS) };
  async function loadState() {
    try {
      const s = JSON.parse(String((await OS.fs.read(STATE_FILE, { track: false })).content || '{}'));
      if (s.files && typeof s.files === 'object') {
        /** Kept by name before Settings could choose the folder: those were all in the default one. */
        Object.keys(s.files).forEach((k) => { state.files[k.startsWith('/') ? k : DIR + '/' + k] = s.files[k]; });
      }
      if (SPEEDS.includes(s.speed)) state.speed = s.speed;
      if (s.settings && typeof s.settings === 'object') {
        const t = s.settings;
        if (QUALITY[t.quality]) state.settings.quality = t.quality;
        if (typeof t.dir === 'string' && t.dir.startsWith('/') && t.dir !== '/') state.settings.dir = t.dir.replace(/\/+$/, '');
        if (t.naming === 'date' || t.naming === 'number') state.settings.naming = t.naming;
        if (typeof t.noise === 'boolean') state.settings.noise = t.noise;
        if (typeof t.echo === 'boolean') state.settings.echo = t.echo;
        if (FORMATS.some(([f]) => f === t.format)) state.settings.format = t.format;
        if (typeof t.mic === 'string' && t.mic.length < 300) state.settings.mic = t.mic;
      }
    } catch (e) { /* first start */ }
  }
  /** The folder recordings are kept in. */
  const dir = () => state.settings.dir || DIR;
  /** A folder as a place: "My drive › Music › Recordings". */
  const place = (p) => ['My drive'].concat(String(p).split('/').filter(Boolean)).join(' › ');
  /** Said once when the folder chosen in Settings was gone and recordings went back to the default one. */
  let folderGone = '';
  let saving = Promise.resolve();
  function saveState() {
    const text = JSON.stringify(state);
    saving = saving.then(async () => {
      try { await OS.fs.write(STATE_FILE, text); } catch (e) {
        try { await OS.fs.mkdir('/.apps'); } catch (e2) { /* there */ }
        try { await OS.fs.mkdir(STATE_DIR); } catch (e2) { /* there */ }
        try { await OS.fs.write(STATE_FILE, text); } catch (e3) { console.warn('Sound Recorder: could not keep its state', e3); }
      }
    });
  }
  async function ensureDir() {
    let at = '';
    for (const part of dir().split('/').filter(Boolean)) {
      at += '/' + part;
      try { await OS.fs.mkdir(at); } catch (e) { /* there */ }
    }
  }
  /** The folder chosen in Settings is gone (moved, renamed, deleted): back to the default one, with a note. */
  async function checkDir() {
    if (!state.settings.dir) return;
    try { await OS.fs.stat(state.settings.dir); return; } catch (e) { /* gone */ }
    folderGone = place(state.settings.dir);
    state.settings.dir = '';
    saveState();
  }

  /*
  |--------------------------------------------------------------------------
  | The list
  |--------------------------------------------------------------------------
  */
  /** [{ name, path, mtime, size }] */
  let items = [];
  /** A path. */
  let selected = null;
  /**
   * What's kept for recordings in this folder that are gone goes too (another folder's are kept for when it's chosen
   * again).
   */
  async function loadList() {
    let list = [];
    const d = dir();
    try { list = await OS.fs.list(d); } catch (e) { list = []; }
    items = list.filter((e) => e.type !== 'dir' && AUDIO.includes(ext(e.name))).map((e) => Object.assign({}, e, { path: e.path || d + '/' + e.name }))
      .sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    const paths = new Set(items.map((e) => e.path));
    let gone = false;
    Object.keys(state.files).forEach((p) => { if (U.dirname(p) === d && !paths.has(p)) { delete state.files[p]; gone = true; } });
    if (gone) saveState();
    renderList();
  }
  function lengthOf(e) { const f = state.files[e.path]; return f && f.duration ? f.duration / 1000 : null; }
  /** The empty list shows Sound Recorder's own icon from the set (a microphone). */
  const emptyMark = (() => { const img = OS.sysIcon ? OS.sysIcon('app.recorder') : null; return img ? '<img src="' + esc(img) + '" alt="" draggable="false" width="48" height="48">' : ico('sr-mic', 40); })();
  function renderList() {
    const el = $('#list');
    const live = rec ? '<button type="button" class="sr-row on" role="option" aria-selected="true" data-live><b><span class="sr-live"></span>' + esc(rec.name) + '</b><span>Recording now</span></button>' : '';
    el.innerHTML = live + (items.length || rec ? items.map((e) => {
      const len = lengthOf(e);
      const on = !rec && e.path === selected;
      return '<button type="button" class="sr-row' + (on ? ' on' : '') + '" role="option" aria-selected="' + on + '" data-path="' + esc(e.path) + '"><b>' + esc(stem(e.name)) + '</b><span>' + esc(whenText(e.mtime)) + (len != null ? ' · ' + clock(len) : '') + '</span></button>';
    }).join('') : '<div class="sr-empty">' + emptyMark + '<div class="sr-empty-title">No recordings yet</div>' +
      '<div>Use New recording, or press R, to record your first one.</div></div>');
  }
  $('#list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-path]');
    if (b && !rec) { select(b.dataset.path, true); setPage(true); }
    if (e.target.closest('[data-live]')) { if (!$('#recTime')) renderRecording(); setGear(false); setPage(true); }
  });
  $('#list').addEventListener('keydown', (e) => {
    const rows = [...$('#list').querySelectorAll('[data-path]')];
    const at = rows.indexOf(document.activeElement);
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) {
      e.preventDefault();
      const next = rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
      next.focus();
      if (!rec) select(next.dataset.path, true);
    }
  });
  $('#newBtn').addEventListener('click', () => {
    setPage(true);
    setGear(false);
    if (rec) { if (!$('#recTime')) renderRecording(); return; }
    selected = null; trim = null; stopPlayer(); renderList(); renderReady();
  });

  /*
  |--------------------------------------------------------------------------
  | Ready
  |--------------------------------------------------------------------------
  */
  const main = $('#main');
  function renderReady(note, error) {
    stopMeter();
    main.classList.remove('top');
    if (!note && folderGone) { note = folderGone + ' wasn’t found, so recordings are kept in ' + place(dir()) + ' again.'; error = true; }
    const f = format();
    main.innerHTML = '<button type="button" class="sr-rec" id="recBtn" aria-label="Start recording" title="Start recording (R)"><span class="dot"></span></button>' +
      '<div class="sr-lead">Start recording</div>' +
      '<div class="sr-input">' + comboHtml('micBtn', micOpts(), micValue(), 'Microphone') +
      '<div class="sr-level" id="lvlWrap" hidden><div class="sr-level-bar" id="lvl"></div></div>' +
      '<button type="button" class="sr-link" id="lvlCheck" hidden>Check the microphone</button></div>' +
      '<div class="sr-note' + (error ? ' err' : '') + '">' + esc(note || 'Recordings are kept in ' + place(dir()) + (f !== 'webm' ? ', saved as ' + formatName(f) : '') + '.') + '</div>';
    $('#recBtn').addEventListener('click', startRecording);
    startMeter(false);
  }

  /*
  |--------------------------------------------------------------------------
  | Microphones and the level before recording
  |--------------------------------------------------------------------------
  */
  /** The microphones the browser lists ([{ id, label }]); their names come once it has been allowed to use one. */
  let mics = [];
  async function loadMics() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      mics = all.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .map((d, i) => ({ id: d.deviceId, label: d.label || 'Microphone ' + (i + 1) }));
    } catch (e) { mics = []; }
    const b = $('#micBtn');
    if (b && !flyout) { const o = micOpts().find((x) => x[0] === micValue()); b.dataset.value = micValue(); b.querySelector('span').textContent = o ? o[1] : 'Default microphone'; }
    if ($('.sr-set')) { const c = $('#setMic'); if (c && !flyout) { const o = micOpts().find((x) => x[0] === micValue()); c.dataset.value = micValue(); c.querySelector('span').textContent = o ? o[1] : 'Default microphone'; } }
  }
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', loadMics);
  const micOpts = () => [['', 'Default microphone']].concat(mics.map((m) => [m.id, m.label]));
  /** The microphone chosen, while it's connected; otherwise the default. */
  const micValue = () => (state.settings.mic && mics.some((m) => m.id === state.settings.mic) ? state.settings.mic : '');
  function audioConstraints(exact) {
    const c = { echoCancellation: state.settings.echo, noiseSuppression: state.settings.noise, autoGainControl: true };
    if (exact && micValue()) c.deviceId = { exact: micValue() };
    return c;
  }
  /** The chosen microphone, or the default when it can't be opened (unplugged since). */
  async function openMic() {
    try { return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(true) }); } catch (e) {
      if (micValue() && e && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError' || e.name === 'NotReadableError')) return navigator.mediaDevices.getUserMedia({ audio: audioConstraints(false) });
      throw e;
    }
  }
  /** The level meter while it runs: { stream, ac, analyser, buf, raf, level }. */
  let meter = null;
  async function micAllowed() {
    try { return (await navigator.permissions.query({ name: 'microphone' })).state === 'granted'; } catch (e) { return false; }
  }
  /**
   * The level under the record button. It opens the microphone only when the browser already allows it (or when
   * Check the microphone is pressed), and lets go of it when the page changes or the window is hidden.
   */
  async function startMeter(asked) {
    stopMeter();
    if (!navigator.mediaDevices || !$('#recBtn')) return;
    const allowed = asked || await micAllowed();
    const check = $('#lvlCheck');
    if (!allowed) { if (check) check.hidden = false; return; }
    let stream;
    try { stream = await openMic(); } catch (e) {
      if (check) check.hidden = false;
      if (asked) { const n = main.querySelector('.sr-note'); if (n) { n.textContent = e && e.name === 'NotAllowedError' ? 'Sound Recorder isn’t allowed to use the microphone.' : 'The microphone couldn’t be started.'; n.classList.add('err'); } }
      return;
    }
    if (!$('#recBtn') || rec || document.hidden) { stream.getTracks().forEach((t) => t.stop()); return; }
    if (check) check.hidden = true;
    const wrap = $('#lvlWrap');
    if (wrap) wrap.hidden = false;
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const analyser = ac.createAnalyser();
    analyser.fftSize = 1024;
    ac.createMediaStreamSource(stream).connect(analyser);
    meter = { stream, ac, analyser, buf: new Float32Array(analyser.fftSize), raf: 0, level: 0 };
    loadMics();
    const m = meter;
    const draw = () => {
      if (meter !== m) return;
      m.analyser.getFloatTimeDomainData(m.buf);
      let sum = 0;
      for (let i = 0; i < m.buf.length; i++) sum += m.buf[i] * m.buf[i];
      const v = Math.min(1, Math.sqrt(sum / m.buf.length) * 5);
      m.level = Math.max(v, m.level * 0.9);
      const bar = $('#lvl');
      if (bar) { bar.style.width = (m.level * 100).toFixed(1) + '%'; bar.classList.toggle('hot', m.level > 0.92); }
      m.raf = requestAnimationFrame(draw);
    };
    draw();
  }
  function stopMeter() {
    if (!meter) return;
    cancelAnimationFrame(meter.raf);
    meter.stream.getTracks().forEach((t) => t.stop());
    try { meter.ac.close(); } catch (e) { /* closed */ }
    meter = null;
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopMeter(); else if ($('#recBtn')) startMeter(false); });
  main.addEventListener('click', (e) => {
    if (e.target.closest('#lvlCheck')) { startMeter(true); return; }
    const b = e.target.closest('#micBtn');
    if (b) openCombo(b, micOpts(), (v) => { changeSetting('mic', v); startMeter(false); });
  });

  /** The format recordings are saved in: one made on the server only while the server can. */
  const format = () => (state.settings.format !== 'webm' && server.available ? state.settings.format : 'webm');
  const formatName = (f) => (FORMATS.find((x) => x[0] === f) || FORMATS[0])[1];

  /*
  |--------------------------------------------------------------------------
  | Settings
  |--------------------------------------------------------------------------
  */
  /** The gear beside New recording shows Settings in the page; it looks pressed while they are open. */
  $('#setBtn').innerHTML = ico('settings', 17);
  function setGear(on) { $('#setBtn').setAttribute('aria-pressed', String(!!on)); }
  const dateStamp = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + '.' + pad(d.getMinutes());
  const NAMING_OPTS = () => [['number', 'Numbered (Recording 3)'], ['date', 'Date and time (' + dateStamp(new Date()) + ')']];
  const sw = (key, label) => {
    const on = !!state.settings[key];
    return '<span class="sr-tog"><button type="button" class="switch" role="switch" aria-checked="' + on + '" data-set="' + key + '" aria-label="' + esc(label) + '"></button><span>' + (on ? 'On' : 'Off') + '</span></span>';
  };
  const setRow = (title, sub, ctl, warn) => '<div class="sr-set-row"><div class="sr-set-text"><div class="sr-set-title">' + esc(title) + '</div>' +
    (sub ? '<div class="sr-set-sub' + (warn ? ' warn' : '') + '">' + esc(sub) + '</div>' : '') + '</div><span class="sr-set-end">' + ctl + '</span></div>';
  function renderSettings() {
    const s = state.settings;
    main.classList.add('top');
    main.innerHTML = '<div class="sr-set"><h1>Settings</h1>' +
      '<div class="sr-set-group">Recording</div>' +
      setRow('Recording format', !server.available ? 'MP3, M4A and WAV are made on the LiteOS server, which can’t convert sound (ffmpeg isn’t installed there).'
        : format() === 'webm' ? 'Recorded and saved in the browser.' : 'Recorded, then made into ' + formatName(format()) + ' on the LiteOS server when you stop.',
        comboHtml('setFormat', server.available ? FORMATS : FORMATS.slice(0, 1), format(), 'Recording format')) +
      setRow('Quality', format() === 'wav' ? 'The sample rate: Low suits speech; High keeps the most detail.' : 'Low suits speech and keeps files small; High suits music.', comboHtml('setQuality', qualityOpts(format()), s.quality, 'Quality')) +
      setRow('Microphone', mics.length ? 'Also chosen under the record button.' : 'Their names show once the browser has been allowed to use the microphone.', comboHtml('setMic', micOpts(), micValue(), 'Microphone')) +
      setRow('Noise suppression', 'Quietens steady sounds around you, such as a fan.', sw('noise', 'Noise suppression')) +
      setRow('Echo cancellation', 'Takes out the sound of the speakers when the microphone picks it up.', sw('echo', 'Echo cancellation')) +
      '<div class="sr-set-group">Saving</div>' +
      setRow('Save recordings to', folderGone ? folderGone + ' wasn’t found, so recordings are kept in ' + place(dir()) + ' again.' : place(dir()),
        '<button type="button" class="sr-btn" id="setChange">Change</button>' + (s.dir ? '<button type="button" class="sr-btn" id="setReset">Reset</button>' : ''), !!folderGone) +
      setRow('Name new recordings', '', comboHtml('setNaming', NAMING_OPTS(), s.naming, 'Name new recordings')) +
      (rec ? '<div class="sr-set-note">Changes apply from the next recording.</div>' : '') + '</div>';
  }
  function showSettings() {
    closeCombo();
    stopMeter();
    if (!rec) { selected = null; trim = null; stopPlayer(); }
    setGear(true);
    loadMics();
    renderList();
    renderSettings();
    setPage(true);
  }
  /** The gear always opens Settings (New recording or a recording leaves them), so in a narrow window it never closes them unseen. */
  $('#setBtn').addEventListener('click', showSettings);
  function changeSetting(key, value) {
    state.settings[key] = value;
    saveState();
  }
  main.addEventListener('click', async (e) => {
    if (!e.target.closest('.sr-set')) return;
    const sw2 = e.target.closest('[data-set]');
    if (sw2) {
      changeSetting(sw2.dataset.set, sw2.getAttribute('aria-checked') !== 'true');
      renderSettings();
      const again = main.querySelector('[data-set="' + sw2.dataset.set + '"]');
      if (again) again.focus();
      return;
    }
    const c = e.target.closest('.combo');
    if (c && c.id === 'setFormat') { openCombo(c, server.available ? FORMATS : FORMATS.slice(0, 1), (v) => { changeSetting('format', v); renderSettings(); const again = $('#setFormat'); if (again) again.focus(); }); return; }
    if (c && c.id === 'setQuality') { openCombo(c, qualityOpts(format()), (v) => changeSetting('quality', v)); return; }
    if (c && c.id === 'setMic') { openCombo(c, micOpts(), (v) => changeSetting('mic', v)); return; }
    if (c && c.id === 'setNaming') { openCombo(c, NAMING_OPTS(), (v) => changeSetting('naming', v)); return; }
    if (e.target.closest('#setChange')) {
      const d = await OS.dialog.folder({ title: 'Save recordings in', startIn: dir() });
      if (!d) return;
      if (d === '/' || !d.startsWith('/')) { OS.notify('Choose a folder in My drive.', { type: 'error', title: 'Can’t save there' }); return; }
      folderGone = '';
      changeSetting('dir', d.replace(/\/+$/, '') === DIR ? '' : d.replace(/\/+$/, ''));
      await loadList();
      renderSettings();
      say('Recordings are saved to ' + place(dir()));
      return;
    }
    if (e.target.closest('#setReset')) {
      folderGone = '';
      changeSetting('dir', '');
      await loadList();
      renderSettings();
      say('Recordings are saved to ' + place(dir()));
      const b = $('#setChange');
      if (b) b.focus();
    }
  });

  /**
   * Combo box, as Clock's and Settings': a button that opens LiteOS's own flyout of choices (never the browser's
   * select).
   */
  function comboHtml(id, opts, value, aria) {
    const cur = opts.find((o) => String(o[0]) === String(value)) || opts[0];
    return '<button type="button" class="combo" id="' + id + '" data-value="' + esc(cur[0]) + '" aria-haspopup="listbox" aria-expanded="false" aria-label="' + esc(aria) + '">' +
      '<span>' + esc(cur[1]) + '</span>' + OS.icon('down', 14) + '</button>';
  }
  let flyout = null;
  function openCombo(btn, opts, onPick) {
    closeCombo();
    let at = Math.max(0, opts.findIndex((o) => String(o[0]) === btn.dataset.value));
    const el = document.createElement('div');
    el.className = 'st-flyout';
    el.setAttribute('role', 'listbox');
    el.innerHTML = opts.map(([, l], i) => '<button type="button" class="st-opt' + (i === at ? ' on' : '') + '" role="option" data-i="' + i + '" aria-selected="' + (i === at) + '">' + esc(l) + '</button>').join('');
    document.body.appendChild(el);
    const r = btn.getBoundingClientRect();
    el.style.minWidth = r.width + 'px';
    const below = window.innerHeight - r.bottom - 12;
    const up = el.offsetHeight > below && r.top > below;
    el.style.maxHeight = Math.min(300, up ? r.top - 12 : below) + 'px';
    el.style.top = (up ? r.top - 4 - el.offsetHeight : r.bottom + 4) + 'px';
    el.style.left = Math.max(8, Math.min(r.left, window.innerWidth - el.offsetWidth - 8)) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    const pick = (i) => {
      closeCombo();
      btn.dataset.value = opts[i][0];
      btn.querySelector('span').textContent = opts[i][1];
      onPick(opts[i][0]);
      btn.focus();
    };
    const mark = (i) => { at = (i + opts.length) % opts.length; [...el.children].forEach((c, j) => { c.classList.toggle('on', j === at); c.setAttribute('aria-selected', j === at); }); el.children[at].focus(); };
    el.addEventListener('click', (e) => { const o = e.target.closest('.st-opt'); if (o) pick(+o.dataset.i); });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); mark(at + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(at - 1); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(at); }
      else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); closeCombo(); btn.focus(); }
    });
    flyout = { el, btn };
    el.children[at].focus();
  }
  function closeCombo() {
    if (!flyout) return;
    flyout.btn.setAttribute('aria-expanded', 'false');
    flyout.el.remove();
    flyout = null;
  }
  document.addEventListener('mousedown', (e) => { if (flyout && !flyout.el.contains(e.target) && e.target.closest('.combo') !== flyout.btn) closeCombo(); }, true);
  window.addEventListener('resize', closeCombo);

  /*
  |--------------------------------------------------------------------------
  | Recording
  |--------------------------------------------------------------------------
  */
  let rec = null;
  /** The browser's own saved copy of a recording in progress (IndexedDB), by user. */
  const DB_NAME = 'liteos.recorder.' + ((OS.user && (OS.user.username || OS.user.id)) || 'me');
  function db() {
    return new Promise((res, rej) => {
      let r;
      try { r = indexedDB.open(DB_NAME, 1); } catch (e) { rej(e); return; }
      r.onupgradeneeded = () => { r.result.createObjectStore('parts'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function idb(mode, fn) {
    try {
      const d = await db();
      return await new Promise((res, rej) => {
        const t = d.transaction('parts', mode);
        const out = fn(t.objectStore('parts'));
        t.oncomplete = () => { d.close(); res(out && 'result' in out ? out.result : undefined); };
        t.onerror = () => { d.close(); rej(t.error); };
      });
    } catch (e) { return undefined; }
  }
  const keep = (key, value) => idb('readwrite', (s) => s.put(value, key));

  /** "Recording 4", or "Recording 2026-12-02 14.30" (a colon can't be in a file's name), as Settings say. */
  function nextName() {
    const taken = new Set(items.map((e) => stem(e.name).toLowerCase()));
    if (state.settings.naming === 'date') {
      const base = 'Recording ' + dateStamp(new Date());
      let name = base, n = 2;
      while (taken.has(name.toLowerCase())) name = base + ' (' + n++ + ')';
      return name;
    }
    let n = 1;
    while (taken.has('recording ' + n)) n++;
    return 'Recording ' + n;
  }
  function mimeType() {
    const kinds = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    return kinds.find((k) => window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(k)) || '';
  }
  async function startRecording() {
    if (rec) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { renderReady('This browser can’t record sound.', true); return; }
    stopPlayer();
    stopMeter();
    let stream;
    try {
      stream = await openMic();
    } catch (e) {
      const why = e && e.name === 'NotAllowedError' ? 'Sound Recorder isn’t allowed to use the microphone. Allow it in the browser’s site settings, then try again.'
        : e && e.name === 'NotFoundError' ? 'No microphone was found. Connect one, then try again.'
          : 'The microphone couldn’t be started' + (e && e.message ? ': ' + e.message : '.');
      renderReady(why, true);
      return;
    }
    const type = mimeType();
    let mr;
    const bits = format() === 'webm' ? QUALITY[state.settings.quality] || 64000 : QUALITY.high;
    try { mr = new MediaRecorder(stream, Object.assign({ audioBitsPerSecond: bits }, type ? { mimeType: type } : {})); } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      renderReady('This browser can’t record sound in a format Sound Recorder knows.', true);
      return;
    }
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const analyser = ac.createAnalyser();
    analyser.fftSize = 2048;
    ac.createMediaStreamSource(stream).connect(analyser);
    rec = {
      id: Date.now().toString(36), name: nextName(), mr, stream, ac, analyser, type: mr.mimeType || type || 'audio/webm',
      chunks: [], peaks: [], markers: [], started: performance.now(), pausedFor: 0, pausedAt: 0, part: 0, buf: new Float32Array(analyser.fftSize),
    };
    const r = rec;
    mr.ondataavailable = (e) => {
      if (!e.data || !e.data.size) return;
      r.chunks.push(e.data);
      keep(r.id + ':' + String(r.part++).padStart(6, '0'), e.data);
      keep(r.id + ':meta', { name: r.name, type: r.type, ms: elapsed(r), started: Date.now(), markers: r.markers.map((m) => ({ t: m.t, name: m.name })) });
    };
    mr.onstop = () => finishRecording(r);
    mr.start(1000);
    setGear(false);
    renderList();
    renderRecording();
    setPage(true);
    say('Recording');
    tick();
  }
  const elapsed = (r) => (r.pausedAt || performance.now()) - r.started - r.pausedFor;

  /**
   * Keep on top: the recording alone in a small window that stays above the other windows (OS.win.compact), as Clock's
   * timers: its name, the time, the live waveform and the marker, stop and pause buttons. The arrows (or Escape) go
   * back to the whole of Sound Recorder; stopping goes back too.
   */
  let mini = false;
  function setMini(on) {
    on = !!on && !!rec;
    if (on === mini) return;
    mini = on;
    document.body.classList.toggle('sr-mini', mini);
    OS.win.compact(mini, { width: 300, height: 220 });
    if (rec) renderRecording();
    say(mini ? 'Kept on top. Escape goes back to Sound Recorder.' : 'Back to Sound Recorder');
    const b = $(mini ? '#stopBtn' : '#topBtn');
    if (b) b.focus();
  }

  function renderRecording() {
    stopMeter();
    main.classList.remove('top');
    const time = '<div class="sr-time" id="recTime" role="timer" aria-label="Time recorded">0:00<small>.00</small></div>';
    const ctls = '<div class="sr-ctls"><button type="button" class="sr-round" id="markBtn" aria-label="Add a marker" title="Add a marker (M)">' + ico('sr-flag', 18) + '</button>' +
      '<button type="button" class="sr-rec" id="stopBtn" aria-label="Stop recording" title="Stop (R)"><span class="sq"></span></button>' +
      '<button type="button" class="sr-round" id="pauseBtn" aria-label="Pause" title="Pause (Space)">' + ico('sr-pause', 18) + '</button></div>';
    if (mini) {
      main.innerHTML = '<div class="sr-mini-top" id="miniTop"><button type="button" class="sr-mini-back" id="backBtn" aria-label="Back to Sound Recorder" title="Back to Sound Recorder (Escape)">' + ico('sr-expand', 15) + '</button>' +
        '<span class="sr-live" aria-hidden="true"></span><span class="sr-mini-name">' + esc(rec ? rec.name : '') + '</span></div>' +
        time + '<canvas class="sr-wave" id="liveWave" aria-hidden="true"></canvas>' + ctls;
      $('#backBtn').addEventListener('click', () => setMini(false));
      if (OS.win.dragRegion) OS.win.dragRegion($('#miniTop'), (el) => !el.closest('button'));
    } else {
      main.innerHTML = time + '<canvas class="sr-wave" id="liveWave" aria-hidden="true"></canvas>' + ctls +
        '<div class="sr-note" id="recNote">' + recNote() + '</div>' +
        (OS.inShell ? '<button type="button" class="sr-ontop" id="topBtn" aria-label="Keep on top" title="Keep on top">' + ico('sr-ontop', 17) + '</button>' : '');
      const t = $('#topBtn');
      if (t) t.addEventListener('click', () => setMini(true));
    }
    $('#stopBtn').addEventListener('click', stopRecording);
    $('#pauseBtn').addEventListener('click', pauseRecording);
    $('#markBtn').addEventListener('click', addRecMarker);
    if (rec && rec.pausedAt) { const b = $('#pauseBtn'); b.innerHTML = ico('sr-mic', 18); b.setAttribute('aria-label', 'Go on recording'); b.title = 'Go on recording (Space)'; }
  }
  function recNote() {
    const n = rec ? rec.markers.length : 0;
    return n ? n + (n === 1 ? ' marker' : ' markers') + '. M adds another; R stops and saves.' : 'Space pauses. M adds a marker. R stops and saves.';
  }
  /** A marker while recording: kept with the recording when it's saved (and with what's kept in the browser). */
  function addRecMarker() {
    const r = rec;
    if (!r) return;
    const t = Math.round(elapsed(r));
    if (r.markers.some((m) => Math.abs(m.t - t) < 300)) return;
    const m = { t, name: 'Marker ' + (r.markers.length + 1), pi: r.peaks.length };
    r.markers.push(m);
    const n = $('#recNote');
    if (n) n.textContent = recNote();
    drawLive(r);
    say(m.name + ' added at ' + clock(t / 1000));
  }
  /** A loudness every 50 ms: drawn as it comes, kept (shrunk) for the recording's own waveform. */
  function tick() {
    const r = rec;
    if (!r) return;
    if (!r.pausedAt) {
      r.analyser.getFloatTimeDomainData(r.buf);
      let sum = 0;
      for (let i = 0; i < r.buf.length; i++) sum += r.buf[i] * r.buf[i];
      const rms = Math.sqrt(sum / r.buf.length);
      const now = elapsed(r);
      if (!r.lastPeak || now - r.lastPeak >= 50) { r.peaks.push(Math.min(1, rms * 4)); r.lastPeak = now; }
      const t = $('#recTime');
      if (t) { const s = now / 1000; t.innerHTML = clock(s) + '<small>.' + pad(Math.floor((s % 1) * 100)) + '</small>'; }
      drawLive(r);
    }
    requestAnimationFrame(tick);
  }
  function drawLive(r) {
    const c = $('#liveWave');
    if (!c) return;
    const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const step = 5, n = Math.floor(w / step), from = Math.max(0, r.peaks.length - n);
    /** Drawn against the loudest of what's in view, so a quiet voice still shows its shape. */
    let top = 0.05;
    for (let i = from; i < r.peaks.length; i++) if (r.peaks[i] > top) top = r.peaks[i];
    g.fillStyle = '#D63B41';
    for (let i = from; i < r.peaks.length; i++) {
      const a = Math.max(2, (r.peaks[i] / top) * h * 0.95);
      const x = w - (r.peaks.length - i) * step;
      g.fillRect(x, (h - a) / 2, 3, a);
    }
    /** Markers scroll with the sound, a line with a flag at the top. */
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#1B1F24';
    r.markers.forEach((m) => {
      const x = Math.round(w - (r.peaks.length - m.pi) * step);
      if (x < 0) return;
      g.fillRect(x, 0, 1, h);
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 7, 3.5); g.lineTo(x, 7); g.closePath(); g.fill();
    });
  }
  function pauseRecording() {
    const r = rec;
    if (!r) return;
    const b = $('#pauseBtn');
    if (r.pausedAt) {
      r.pausedFor += performance.now() - r.pausedAt;
      r.pausedAt = 0;
      r.mr.resume();
      document.body.classList.remove('sr-paused');
      if (b) { b.innerHTML = ico('sr-pause', 18); b.setAttribute('aria-label', 'Pause'); b.title = 'Pause (Space)'; }
      say('Recording again');
    } else {
      r.pausedAt = performance.now();
      r.mr.pause();
      document.body.classList.add('sr-paused');
      if (b) { b.innerHTML = ico('sr-mic', 18); b.setAttribute('aria-label', 'Go on recording'); b.title = 'Go on recording (Space)'; }
      say('Paused');
    }
  }
  function stopRecording() {
    const r = rec;
    if (!r || r.stopping) return;
    r.stopping = true;
    if (r.pausedAt) { r.pausedFor += performance.now() - r.pausedAt; r.pausedAt = 0; }
    r.ms = elapsed(r);
    say('Stopped. Saving ' + r.name);
    try { r.mr.stop(); } catch (e) { finishRecording(r); }
  }
  /**
   * The loudness measured while recording (about 20 a second), shrunk to at most PEAKS_MAX bars (or stretched to
   * PEAKS_MIN for a short one) of 0 to 100, the loudest moment the top.
   */
  function shrink(peaks) {
    if (!peaks.length) return [];
    const top = Math.max(0.02, ...peaks);
    const out = [];
    const count = Math.max(PEAKS_MIN, Math.min(PEAKS_MAX, peaks.length));
    for (let i = 0; i < count; i++) {
      const a = Math.floor((i * peaks.length) / count), b = Math.max(a + 1, Math.floor(((i + 1) * peaks.length) / count));
      let m = 0;
      for (let j = a; j < b && j < peaks.length; j++) m = Math.max(m, peaks[j]);
      out.push(Math.round(Math.min(1, m / top) * 100));
    }
    return out;
  }
  async function finishRecording(r) {
    if (r.finished) return;
    r.finished = true;
    r.stream.getTracks().forEach((t) => t.stop());
    try { r.ac.close(); } catch (e) { /* closed */ }
    document.body.classList.remove('sr-paused');
    if (mini) { mini = false; document.body.classList.remove('sr-mini'); OS.win.compact(false); }
    rec = null;
    const ms = r.ms || elapsed(r);
    closeCombo();
    setGear(false);
    main.classList.remove('top');
    main.innerHTML = '<div class="sr-note">Saving “' + esc(r.name) + '”' + (format() !== 'webm' ? ' as ' + formatName(format()) : '') + '…</div>';
    const saved = await saveRecording(r.name, r.chunks, r.type, ms, shrink(r.peaks), r.markers.map((m) => ({ t: m.t, name: m.name })));
    if (saved) {
      await idb('readwrite', (s) => s.delete(IDBKeyRange.bound(r.id + ':', r.id + ':￿')));
      await loadList();
      select(saved.path);
      say('Saved ' + r.name + ', ' + clock(ms / 1000));
    } else {
      renderList();
      renderReady('“' + r.name + '” couldn’t be saved to your drive. It is kept in this browser and saved the next time Sound Recorder opens.', true);
    }
  }
  /**
   * A recording to the drive, its length written in; what's kept about it (length, waveform, markers) to the state.
   * In another format it's made on the server first; if that fails it's saved as recorded, and says so.
   */
  async function saveRecording(name, chunks, type, ms, peaks, markers) {
    if (!chunks.length) return null;
    let blob = new Blob(chunks, { type });
    if (/webm/.test(type) && window.LOS_webmDuration) { try { blob = await window.LOS_webmDuration(blob, ms); } catch (e) { /* as it is */ } }
    let file = name + (/ogg/.test(type) ? '.ogg' : /mp4/.test(type) ? '.m4a' : '.webm');
    const f = format();
    if (f !== 'webm') {
      try {
        const out = await OS.media.audio(blob, { to: f, quality: state.settings.quality });
        blob = out.blob;
        type = out.mime;
        file = name + '.' + out.ext;
        if (out.ms) ms = out.ms;
      } catch (e) {
        OS.notify('“' + name + '” is saved as WebM instead: ' + (e && e.message ? e.message : 'the server couldn’t convert it.'), { type: 'error', title: 'Not saved as ' + formatName(f) });
      }
    }
    try {
      await ensureDir();
      const d = dir();
      const res = await OS.fs.upload(d, [new File([blob], file, { type })]);
      const entry = Array.isArray(res) && res[0] ? res[0] : { name: file, path: d + '/' + file };
      if (!entry.path) entry.path = d + '/' + entry.name;
      state.files[entry.path] = { duration: Math.round(ms), peaks, markers: markers || [] };
      saveState();
      return entry;
    } catch (e) {
      console.warn('Sound Recorder: not saved', e);
      return null;
    }
  }
  /** Recordings cut short before (the window closed while recording) are put together and saved now. */
  async function recover() {
    const keys = (await idb('readonly', (s) => s.getAllKeys())) || [];
    const ids = [...new Set(keys.map((k) => String(k).split(':')[0]))];
    for (const id of ids) {
      const meta = await idb('readonly', (s) => s.get(id + ':meta'));
      const parts = await idb('readonly', (s) => s.getAll(IDBKeyRange.bound(id + ':0', id + ':9')));
      if (meta && parts && parts.length) {
        await loadList();
        const name = items.some((e) => stem(e.name).toLowerCase() === String(meta.name).toLowerCase()) ? nextName() : meta.name;
        const saved = await saveRecording(name, parts, meta.type || 'audio/webm', meta.ms || parts.length * 1000, [], Array.isArray(meta.markers) ? meta.markers : []);
        if (!saved) continue;
        OS.notify('“' + name + '” was being recorded when Sound Recorder closed. What was recorded is saved.', { title: 'Recording saved' });
      }
      await idb('readwrite', (s) => s.delete(IDBKeyRange.bound(id + ':', id + ':￿')));
    }
  }
  /** Closing the window while recording asks first; what's recorded so far is kept either way. */
  window.addEventListener('beforeunload', (e) => { if (rec) { e.preventDefault(); e.returnValue = ''; } });

  /*
  |--------------------------------------------------------------------------
  | Playing
  |--------------------------------------------------------------------------
  */
  /** { audio, path, entry, raf } */
  let player = null;
  /** How far the waveform is zoomed in (1 is the whole recording) and where its view starts (seconds). */
  let zoom = 1, viewStart = 0;
  /** Trimming: null, or { mode: 'keep' | 'remove', s, e } (seconds): the selection and what happens to it. */
  let trim = null;
  let trimBusy = false;
  function stopPlayer() {
    if (!player) return;
    try { player.audio.pause(); player.audio.removeAttribute('src'); player.audio.load(); } catch (e) { /* gone */ }
    cancelAnimationFrame(player.raf);
    player = null;
  }
  function select(path, keepFocus) {
    const entry = items.find((e) => e.path === path);
    if (!entry) return;
    if (selected !== path || !player) { stopPlayer(); selected = path; trim = null; zoom = 1; viewStart = 0; }
    closeCombo();
    setGear(false);
    main.classList.remove('top');
    renderList();
    renderPlayer(entry);
    if (keepFocus) { const row = $('#list').querySelector('[data-path="' + CSS.escape(path) + '"]'); if (row) row.focus(); }
  }
  /** 0:12.4 (seconds, to the tenth). */
  const clock10 = (sec) => clock(sec) + '.' + Math.floor(((sec || 0) % 1) * 10);
  const fileOf = (entry) => state.files[entry.path] || {};
  /**
   * A recording's address with its version (modified time and size) on it: a recording saved over keeps its path, and
   * the browser would otherwise play, measure or trim the copy it kept of the old one.
   */
  const srcOf = (entry) => { const u = OS.fs.rawUrl(entry.path); return u + (u.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent((entry.mtime || 0) + '-' + (entry.size || 0)); };
  async function bytesOf(entry) {
    if (OS.fs.isUsb && OS.fs.isUsb(entry.path)) return OS.fs.readBlob(entry.path);
    const res = await fetch(srcOf(entry), { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new Error('“' + entry.name + '” couldn’t be read.');
    return res.blob();
  }
  const markersOf = (entry) => (Array.isArray(fileOf(entry).markers) ? fileOf(entry).markers : []);
  function renderPlayer(entry) {
    stopMeter();
    const len = lengthOf(entry);
    main.innerHTML = '<div class="sr-player' + (trim ? ' trimming' : '') + '">' +
      '<div class="sr-head"><div style="min-width:0"><div class="sr-title">' + esc(stem(entry.name)) + '</div>' +
      '<div class="sr-sub" id="plSub">' + esc(whenText(entry.mtime)) + (len != null ? ' · ' + clock(len) : '') + ' · ' + esc(ext(entry.name).toUpperCase()) + ' · ' + esc(U.formatSize ? U.formatSize(entry.size || 0) : '') + '</div></div>' +
      '<span class="sr-acts"><button type="button" class="icon-btn" data-pa="trim" title="Trim" aria-label="Trim" aria-pressed="' + !!trim + '">' + ico('sr-cut', 16) + '</button>' +
      '<button type="button" class="icon-btn" data-pa="rename" title="Rename (F2)" aria-label="Rename">' + ico('sr-pen', 16) + '</button>' +
      '<button type="button" class="icon-btn" data-pa="show" title="Show in Files" aria-label="Show in Files">' + ico('sr-folder', 16) + '</button>' +
      '<button type="button" class="icon-btn danger" data-pa="delete" title="Delete (Del)" aria-label="Delete">' + ico('trash', 16) + '</button></span></div>' +
      '<div class="sr-seek" id="seek" tabindex="0" role="slider" aria-label="Position" aria-valuemin="0" aria-valuenow="0"><canvas id="plWave"></canvas><div class="sr-head-line" id="plHead" style="left:0"></div>' +
      (trim ? '<div class="sr-handle" data-h="s" tabindex="0" role="slider" aria-label="Start of the selection"></div><div class="sr-handle" data-h="e" tabindex="0" role="slider" aria-label="End of the selection"></div>' : '') + '</div>' +
      '<div class="sr-scroll" id="plScroll" hidden><div class="sr-thumb" id="plThumb"></div></div>' +
      '<div class="sr-times"><span id="plAt">0:00</span><span class="sr-zoom">' +
      '<button type="button" class="icon-btn" data-pa="zout" title="Zoom out (-)" aria-label="Zoom out">' + ico('sr-zout', 16) + '</button>' +
      '<span id="plZoom" class="sr-zoom-lbl">1×</span>' +
      '<button type="button" class="icon-btn" data-pa="zin" title="Zoom in (+)" aria-label="Zoom in">' + ico('sr-zin', 16) + '</button></span>' +
      '<span id="plLen">' + (len != null ? clock(len) : '') + '</span></div>' +
      '<div id="plCtl"></div><div class="sr-marks" id="plMarks"></div></div>';
    if (!player || player.path !== entry.path) {
      const audio = new Audio();
      audio.preload = 'metadata';
      audio.src = srcOf(entry);
      audio.playbackRate = state.speed;
      player = { audio, path: entry.path, entry, raf: 0 };
      audio.addEventListener('loadedmetadata', () => {
        if (isFinite(audio.duration) && audio.duration > 0 && !lengthOf(entry)) {
          state.files[entry.path] = Object.assign(state.files[entry.path] || {}, { duration: Math.round(audio.duration * 1000) });
          saveState();
          renderList();
          const l = $('#plLen');
          if (l) l.textContent = clock(audio.duration);
        }
        drawPlayer();
      });
      audio.addEventListener('play', paintPlay);
      audio.addEventListener('pause', paintPlay);
      audio.addEventListener('ended', paintPlay);
      audio.addEventListener('error', () => { const s = $('#plSub'); if (s) s.textContent = 'This recording couldn’t be played.'; });
    }
    player.entry = entry;
    renderCtl();
    renderMarks();
    paintPlay();
    drawPlayer();
    peaksFor(entry);
  }
  /** Under the waveform: the playing controls, or while trimming, what to do with the selection and how to save. */
  function renderCtl() {
    const el = $('#plCtl');
    if (!el) return;
    if (!trim) {
      el.innerHTML = '<div class="sr-pctls"><button type="button" class="sr-speed" id="speedBtn" aria-label="Speed" title="Speed">' + state.speed + '×</button>' +
        '<button type="button" class="icon-btn" data-pa="back" title="Back 10 seconds (Left)" aria-label="Back 10 seconds">' + ico('sr-back10', 20) + '</button>' +
        '<button type="button" class="sr-play" id="playBtn" aria-label="Play" title="Play (Space)">' + ico('sr-play', 20) + '</button>' +
        '<button type="button" class="icon-btn" data-pa="fwd" title="Forward 10 seconds (Right)" aria-label="Forward 10 seconds">' + ico('sr-fwd10', 20) + '</button>' +
        '<span class="sr-slot"><button type="button" class="icon-btn" data-pa="mark" title="Add a marker (M)" aria-label="Add a marker">' + ico('sr-flag', 18) + '</button></span></div>';
      return;
    }
    const seg = (m, label) => '<button type="button" role="radio" data-tm="' + m + '" aria-checked="' + (trim.mode === m) + '">' + label + '</button>';
    el.innerHTML = '<div class="sr-trim">' +
      '<div class="sr-seg" role="radiogroup" aria-label="The selection">' + seg('keep', 'Keep the selection') + seg('remove', 'Cut it out') + '</div>' +
      '<div class="sr-trim-info" id="trimInfo"></div>' +
      '<div class="sr-trim-acts"><button type="button" class="sr-play small" id="playBtn" aria-label="Play" title="Play (Space)">' + ico('sr-play', 16) + '</button>' +
      '<span class="sr-flex"></span>' +
      '<button type="button" class="sr-btn" data-ta="cancel">Cancel</button>' +
      '<button type="button" class="sr-btn" data-ta="over" title="The original goes to the Trash">Save over</button>' +
      '<button type="button" class="sr-btn primary" data-ta="new">Save as new</button></div></div>';
    trimInfo();
  }
  function trimInfo() {
    const el = $('#trimInfo');
    if (!el || !trim) return;
    const total = totalOf();
    const left = trim.mode === 'keep' ? trim.e - trim.s : total - (trim.e - trim.s);
    el.textContent = 'Selection ' + clock10(trim.s) + ' to ' + clock10(trim.e) + ' · ' + (trim.mode === 'keep' ? 'keeps ' : 'leaves ') + clock10(Math.max(0, left));
    main.querySelectorAll('.sr-handle').forEach((h) => {
      const v = trim[h.dataset.h];
      h.setAttribute('aria-valuemin', '0');
      h.setAttribute('aria-valuemax', String(Math.round(total * 10) / 10));
      h.setAttribute('aria-valuenow', String(Math.round(v * 10) / 10));
      h.setAttribute('aria-valuetext', clock10(v));
    });
  }
  function renderMarks() {
    const el = $('#plMarks');
    if (!el || !player) return;
    const list = markersOf(player.entry);
    el.innerHTML = list.length ? '<div class="sr-marks-head">Markers</div>' + list.map((m, i) =>
      '<div class="sr-mark"><button type="button" class="sr-mark-go" data-mi="' + i + '" title="Go to ' + esc(m.name) + '"><b>' + esc(m.name) + '</b><span>' + clock10(m.t / 1000) + '</span></button>' +
      '<button type="button" class="icon-btn" data-ma="rename" data-mi="' + i + '" title="Rename" aria-label="Rename ' + esc(m.name) + '">' + ico('sr-pen', 15) + '</button>' +
      '<button type="button" class="icon-btn danger" data-ma="delete" data-mi="' + i + '" title="Delete" aria-label="Delete ' + esc(m.name) + '">' + ico('trash', 15) + '</button></div>').join('') : '';
  }
  function paintPlay() {
    const b = $('#playBtn');
    if (!b || !player) return;
    const on = !player.audio.paused && !player.audio.ended;
    const small = b.classList.contains('small');
    b.innerHTML = ico(on ? 'sr-pause' : 'sr-play', small ? 16 : 20);
    b.setAttribute('aria-label', on ? 'Pause' : (trim ? 'Play what’s kept' : 'Play'));
    b.title = (on ? 'Pause' : (trim ? 'Play what’s kept' : 'Play')) + ' (Space)';
    cancelAnimationFrame(player.raf);
    if (on) { const loop = () => { drawPlayer(); if (player && !player.audio.paused) player.raf = requestAnimationFrame(loop); }; loop(); }
  }
  function totalOf() {
    if (!player) return 0;
    const d = player.audio.duration;
    return isFinite(d) && d > 0 ? d : (lengthOf(player.entry) || 0);
  }
  /** What's in view: the whole recording at 1×, a part of it zoomed in. */
  function view() {
    const total = totalOf();
    const span = total ? total / zoom : 1;
    viewStart = Math.max(0, Math.min(viewStart, Math.max(0, total - span)));
    return { total, start: viewStart, span };
  }
  const maxZoom = () => Math.max(1, Math.min(64, (totalOf() || 0) / 2));
  /** Zooms by a factor, the moment at `at` (seconds) staying where it is on the screen. */
  function zoomBy(factor, at) {
    if (!player) return;
    const v = view();
    if (at == null) at = Math.min(Math.max(player.audio.currentTime || 0, v.start), v.start + v.span);
    const frac = v.span ? (at - v.start) / v.span : 0;
    zoom = Math.max(1, Math.min(maxZoom(), zoom * factor));
    const span = v.total / zoom;
    viewStart = at - frac * span;
    drawPlayer();
  }
  const kept = (t) => !trim || (trim.mode === 'keep' ? t >= trim.s && t <= trim.e : !(t > trim.s && t < trim.e));
  function drawPlayer() {
    const c = $('#plWave');
    if (!c || !player) return;
    const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!w) return;
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const playing = !player.audio.paused && !player.audio.ended;
    let at = player.audio.currentTime || 0;
    /** Playing while trimming plays only what's kept: the end of the selection stops it, a part cut out is skipped. */
    if (trim && playing) {
      if (trim.mode === 'keep' && at >= trim.e) { player.audio.pause(); player.audio.currentTime = trim.s; at = trim.s; }
      else if (trim.mode === 'remove' && at > trim.s && at < trim.e) { player.audio.currentTime = trim.e; at = trim.e; }
    }
    let v = view();
    /** Zoomed in and playing, the view follows the playhead. */
    if (playing && zoom > 1 && (at > v.start + v.span || at < v.start)) { viewStart = at - v.span * 0.1; v = view(); }
    const total = v.total;
    const toX = (t) => ((t - v.start) / v.span) * w;
    const f = fileOf(player.entry);
    const peaks = f.peaks && f.peaks.length ? f.peaks : null;
    const css = getComputedStyle(document.documentElement);
    const done = css.getPropertyValue('--accent').trim() || '#2F6FD6';
    const rest = css.getPropertyValue('--line-strong').trim() || '#B9BEC6';
    const ink = css.getPropertyValue('--text').trim() || '#1B1F24';
    if (trim && total) {
      const x1 = toX(trim.s), x2 = toX(trim.e);
      g.globalAlpha = 0.12;
      g.fillStyle = trim.mode === 'keep' ? done : '#D63B41';
      g.fillRect(x1, 0, x2 - x1, h);
      g.globalAlpha = 1;
    }
    const step = 4, n = Math.floor(w / step);
    for (let i = 0; i < n; i++) {
      const t = v.start + (i / n) * v.span;
      const val = peaks && total ? peaks[Math.min(peaks.length - 1, Math.floor((t / total) * peaks.length))] / 100 : 0.08;
      const a = Math.max(2, val * h * 0.9);
      g.globalAlpha = kept(t) ? 1 : 0.3;
      g.fillStyle = t <= at ? done : rest;
      g.fillRect(i * step, (h - a) / 2, 2.5, a);
    }
    g.globalAlpha = 1;
    /** Markers: a thin line with a flag at the top. */
    g.fillStyle = ink;
    markersOf(player.entry).forEach((m) => {
      const x = toX(m.t / 1000);
      if (x < -6 || x > w + 6) return;
      g.fillRect(Math.round(x), 0, 1, h);
      g.beginPath(); g.moveTo(Math.round(x), 0); g.lineTo(Math.round(x) + 7, 3.5); g.lineTo(Math.round(x), 7); g.closePath(); g.fill();
    });
    const head = $('#plHead');
    if (head) { const x = toX(at); head.style.display = x < 0 || x > w ? 'none' : ''; head.style.left = ((x / w) * 100).toFixed(3) + '%'; }
    /** A handle out of view (zoomed in) is hidden, so it can't push the page sideways. */
    main.querySelectorAll('.sr-handle').forEach((hd) => { const x = toX(trim[hd.dataset.h]); hd.style.visibility = x < -1 || x > w + 1 ? 'hidden' : ''; hd.style.left = ((Math.max(0, Math.min(w, x)) / w) * 100).toFixed(3) + '%'; });
    const sc = $('#plScroll');
    if (sc) {
      sc.hidden = zoom <= 1;
      const th = $('#plThumb');
      if (th && total) { th.style.left = ((v.start / total) * 100) + '%'; th.style.width = Math.max(3, (v.span / total) * 100) + '%'; }
    }
    const z = $('#plZoom');
    if (z) z.textContent = (zoom < 10 ? Math.round(zoom * 10) / 10 : Math.round(zoom)) + '×';
    const t = $('#plAt');
    if (t) t.textContent = trim ? clock10(at) : clock(at);
    const s = $('#seek');
    if (s) { s.setAttribute('aria-valuemax', String(Math.round(total))); s.setAttribute('aria-valuenow', String(Math.round(at))); s.setAttribute('aria-valuetext', clock(at) + ' of ' + clock(total)); }
  }
  /** A recording made here brought its waveform; another (a short one) is measured once and kept. */
  const measuring = new Set();
  async function peaksFor(entry) {
    const f = state.files[entry.path];
    if ((f && f.peaks && f.peaks.length) || measuring.has(entry.path)) return;
    /** A long one keeps the plain line: decoding it would need too much memory on a thin client. */
    if ((entry.size || 0) > 8 * 1024 * 1024) return;
    measuring.add(entry.path);
    try {
      const buf = await (await bytesOf(entry)).arrayBuffer();
      const ac = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 44100, 44100);
      const audio = await ac.decodeAudioData(buf);
      const data = audio.getChannelData(0);
      const count = Math.max(PEAKS_MIN, Math.min(PEAKS_MAX, Math.round(audio.duration * 20)));
      const per = Math.max(1, Math.floor(data.length / count));
      const raw = [];
      for (let i = 0; i < count; i++) {
        let m = 0;
        for (let j = i * per; j < (i + 1) * per && j < data.length; j++) { const v = Math.abs(data[j]); if (v > m) m = v; }
        raw.push(m);
      }
      const top = Math.max(0.01, ...raw);
      state.files[entry.path] = Object.assign(state.files[entry.path] || {}, { peaks: raw.map((v) => Math.round((v / top) * 100)), duration: (state.files[entry.path] || {}).duration || Math.round(audio.duration * 1000) });
      saveState();
      if (player && player.path === entry.path) drawPlayer();
      renderList();
    } catch (e) { /* drawn as a line */ }
    measuring.delete(entry.path);
  }
  function togglePlay() {
    if (!player) return;
    if (player.audio.paused) {
      if (trim) {
        const at = player.audio.currentTime || 0;
        if (trim.mode === 'keep' && (at < trim.s || at >= trim.e - 0.05)) player.audio.currentTime = trim.s;
      }
      player.audio.play().catch(() => {});
    } else player.audio.pause();
  }
  /** Keeps a moment in view when zoomed in (after a jump). */
  function reveal(t) {
    const v = view();
    if (zoom > 1 && (t < v.start || t > v.start + v.span)) viewStart = t - v.span * 0.25;
  }
  function seekBy(sec) {
    if (!player) return;
    player.audio.currentTime = Math.max(0, Math.min(totalOf() || 0, (player.audio.currentTime || 0) + sec));
    reveal(player.audio.currentTime);
    drawPlayer();
  }
  /** The moment (seconds) under a point of the waveform. */
  function timeAt(clientX) {
    const s = $('#seek');
    const r = s.getBoundingClientRect();
    const v = view();
    return Math.max(0, Math.min(v.total, v.start + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * v.span));
  }
  function seekTo(clientX) {
    if (!$('#seek') || !player) return;
    player.audio.currentTime = timeAt(clientX);
    drawPlayer();
  }
  function setTrim(s, e) {
    const total = totalOf();
    trim.s = Math.max(0, Math.min(total, Math.min(s, e)));
    trim.e = Math.max(0, Math.min(total, Math.max(s, e)));
    trimInfo();
    drawPlayer();
  }
  main.addEventListener('pointerdown', (e) => {
    const sc = e.target.closest('#plScroll');
    if (sc && player) {
      /** The bar under a zoomed waveform: drag to move the view. */
      sc.setPointerCapture(e.pointerId);
      const moveView = (ev) => {
        const r = sc.getBoundingClientRect();
        const v = view();
        viewStart = ((ev.clientX - r.left) / r.width) * v.total - v.span / 2;
        drawPlayer();
      };
      moveView(e);
      const upv = () => { sc.removeEventListener('pointermove', moveView); sc.removeEventListener('pointerup', upv); };
      sc.addEventListener('pointermove', moveView);
      sc.addEventListener('pointerup', upv);
      return;
    }
    const s = e.target.closest('#seek');
    if (!s || !player) return;
    s.setPointerCapture(e.pointerId);
    const handle = e.target.closest('.sr-handle');
    let move;
    if (trim && handle) {
      /** A handle: moves that end of the selection. */
      const which = handle.dataset.h;
      move = (ev) => { const t = timeAt(ev.clientX); if (which === 's') setTrim(Math.min(t, trim.e), trim.e); else setTrim(trim.s, Math.max(t, trim.s)); };
    } else if (trim) {
      /** Anywhere else while trimming: a click moves the playhead, a drag makes a new selection. */
      const from = timeAt(e.clientX), x0 = e.clientX;
      player.audio.currentTime = from;
      drawPlayer();
      move = (ev) => { if (Math.abs(ev.clientX - x0) > 3) setTrim(from, timeAt(ev.clientX)); };
    } else {
      seekTo(e.clientX);
      move = (ev) => seekTo(ev.clientX);
    }
    const up = () => { s.removeEventListener('pointermove', move); s.removeEventListener('pointerup', up); };
    s.addEventListener('pointermove', move);
    s.addEventListener('pointerup', up);
  });
  /** Ctrl and the wheel zoom the waveform around the pointer; the wheel alone moves a zoomed one along. */
  main.addEventListener('wheel', (e) => {
    const s = e.target.closest('#seek, #plScroll');
    if (!s || !player) return;
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.25 : 0.8, timeAt(e.clientX)); return; }
    if (zoom > 1) {
      e.preventDefault();
      const v = view();
      viewStart += ((e.deltaX || e.deltaY) / 400) * v.span;
      drawPlayer();
    }
  }, { passive: false });
  main.addEventListener('click', async (e) => {
    if (e.target.closest('#playBtn')) { togglePlay(); return; }
    if (e.target.closest('#speedBtn')) {
      const r = e.target.closest('#speedBtn').getBoundingClientRect();
      OS.menu(SPEEDS.map((v) => ({ label: v + '×', checked: state.speed === v, action: () => { state.speed = v; if (player) player.audio.playbackRate = v; saveState(); const b = $('#speedBtn'); if (b) b.textContent = v + '×'; } })), { x: r.left, y: r.top - SPEEDS.length * 34 - 8 });
      return;
    }
    const tm = e.target.closest('[data-tm]');
    if (tm && trim) {
      trim.mode = tm.dataset.tm;
      /** Cutting out the whole recording means nothing: a third in the middle is picked to start from. */
      const total = totalOf();
      if (trim.mode === 'remove' && trim.e - trim.s >= total - 0.05) { trim.s = total / 3; trim.e = (total * 2) / 3; }
      main.querySelectorAll('[data-tm]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tm === trim.mode)));
      trimInfo();
      drawPlayer();
      return;
    }
    const ta = e.target.closest('[data-ta]');
    if (ta && trim && !trimBusy) {
      if (ta.dataset.ta === 'cancel') exitTrim();
      else saveTrim(ta.dataset.ta === 'over');
      return;
    }
    const mk = e.target.closest('[data-mi]');
    if (mk && player) {
      const i = +mk.dataset.mi;
      const list = markersOf(player.entry);
      const m = list[i];
      if (!m) return;
      if (mk.dataset.ma === 'delete') {
        list.splice(i, 1);
        saveState();
        renderMarks();
        drawPlayer();
        say(m.name + ' deleted');
        const next = main.querySelector('.sr-mark-go[data-mi="' + Math.min(i, list.length - 1) + '"]');
        if (next) next.focus();
      } else if (mk.dataset.ma === 'rename') {
        const name = await OS.dialog.prompt({ title: 'Rename marker', label: 'Name', value: m.name, okLabel: 'Rename' });
        if (name == null || !name.trim()) return;
        m.name = name.trim().slice(0, 80);
        saveState();
        renderMarks();
      } else {
        player.audio.currentTime = m.t / 1000;
        reveal(m.t / 1000);
        drawPlayer();
        say(m.name + ', ' + clock(m.t / 1000));
      }
      return;
    }
    const a = e.target.closest('[data-pa]');
    if (!a) return;
    const act = a.dataset.pa;
    if (act === 'back') seekBy(-10);
    else if (act === 'fwd') seekBy(10);
    else if (act === 'mark') addMarker();
    else if (act === 'zin') zoomBy(2);
    else if (act === 'zout') zoomBy(0.5);
    else if (act === 'trim') { if (trim) exitTrim(); else enterTrim(); }
    else if (act === 'rename') renameSelected();
    else if (act === 'delete') removeSelected();
    else if (act === 'show' && selected) OS.open('files', { path: U.dirname(selected), select: selected });
  });
  main.addEventListener('keydown', (e) => {
    const hd = e.target.closest('.sr-handle');
    if (hd && trim) {
      /** A handle with the keys: Left and Right move it a tenth of a second (Shift, a second), Home and End to the ends. */
      const d = e.shiftKey ? 1 : 0.1;
      const k = hd.dataset.h;
      let t = trim[k];
      if (e.key === 'ArrowLeft') t -= d; else if (e.key === 'ArrowRight') t += d; else if (e.key === 'Home') t = 0; else if (e.key === 'End') t = totalOf(); else return;
      e.preventDefault();
      e.stopPropagation();
      if (k === 's') setTrim(Math.min(t, trim.e), trim.e); else setTrim(trim.s, Math.max(t, trim.s));
      return;
    }
    if (!e.target.closest('#seek')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); seekBy(-5); } else if (e.key === 'ArrowRight') { e.preventDefault(); seekBy(5); } else if (e.key === 'Home') { e.preventDefault(); seekBy(-1e9); } else if (e.key === 'End') { e.preventDefault(); seekBy(1e9); }
  });
  new ResizeObserver(() => { if (player) drawPlayer(); }).observe(main);

  /*
  |--------------------------------------------------------------------------
  | Markers
  |--------------------------------------------------------------------------
  */
  /** A marker where the recording is playing (or paused), named "Marker 1", "Marker 2", ... (renamed in the list). */
  function addMarker() {
    if (!player || trim) return;
    const f = state.files[player.entry.path] = state.files[player.entry.path] || {};
    const list = f.markers = Array.isArray(f.markers) ? f.markers : [];
    const t = Math.round((player.audio.currentTime || 0) * 1000);
    if (list.some((m) => Math.abs(m.t - t) < 100)) { say('There’s a marker here already'); return; }
    const m = { t, name: freeMarkerName(list) };
    list.push(m);
    list.sort((a, b) => a.t - b.t);
    saveState();
    renderMarks();
    drawPlayer();
    say(m.name + ' added at ' + clock(t / 1000));
  }
  function freeMarkerName(list) {
    const taken = new Set(list.map((m) => String(m.name).toLowerCase()));
    let n = list.length + 1;
    while (taken.has('marker ' + n)) n++;
    return 'Marker ' + n;
  }

  /*
  |--------------------------------------------------------------------------
  | Trimming
  |--------------------------------------------------------------------------
  */
  /**
   * Trimming works on the file itself, without decoding or encoding it again (LOS_trimAudio, assets/js/media/trim.js):
   * WebM (what Sound Recorder records) and WAV. Other kinds wait for the formats through the server (phase 3).
   */
  function enterTrim() {
    if (!player || rec) return;
    const kinds = (window.LOS_trimKinds || []).concat(server.available ? SERVER_TRIM : []);
    if (!kinds.includes(ext(player.entry.name))) {
      OS.notify(SERVER_TRIM.includes(ext(player.entry.name)) ? 'This kind of recording is trimmed on the LiteOS server, which can’t convert sound (ffmpeg isn’t installed there).' : 'This kind of recording can’t be trimmed.', { type: 'error', title: 'Can’t trim this recording' });
      return;
    }
    const total = totalOf();
    if (!total) { OS.notify('The recording’s length isn’t known yet. Try again in a moment.', { type: 'error', title: 'Can’t trim yet' }); return; }
    player.audio.pause();
    trim = { mode: 'keep', s: 0, e: total };
    renderPlayer(player.entry);
    const h = main.querySelector('.sr-handle[data-h="s"]');
    if (h) h.focus({ preventScroll: true });
    say('Trimming. Drag the handles, or drag across the waveform, to choose the part to keep.');
  }
  function exitTrim() {
    if (!trim) return;
    trim = null;
    if (player) { player.audio.pause(); renderPlayer(player.entry); }
    const b = main.querySelector('[data-pa="trim"]');
    if (b) b.focus();
  }
  /** The parts kept, in milliseconds. */
  function keptRanges() {
    const total = totalOf() * 1000;
    return trim.mode === 'keep' ? [[trim.s * 1000, trim.e * 1000]] : [[0, trim.s * 1000], [trim.e * 1000, total + 1000]].filter(([a, z]) => z - a > 1);
  }
  /** The waveform of what's kept: the parts of the old one, joined. */
  function keptPeaks(peaks, totalMs, ranges) {
    if (!Array.isArray(peaks) || !peaks.length || !totalMs) return [];
    let out = [];
    ranges.forEach(([a, z]) => {
      out = out.concat(peaks.slice(Math.floor((a / totalMs) * peaks.length), Math.ceil((Math.min(z, totalMs) / totalMs) * peaks.length)));
    });
    if (out.length > PEAKS_MAX) out = shrinkInts(out, PEAKS_MAX);
    const top = Math.max(1, ...out);
    return out.map((v) => Math.round((v / top) * 100));
  }
  function shrinkInts(list, count) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const a = Math.floor((i * list.length) / count), b = Math.max(a + 1, Math.floor(((i + 1) * list.length) / count));
      let m = 0;
      for (let j = a; j < b && j < list.length; j++) m = Math.max(m, list[j]);
      out.push(m);
    }
    return out;
  }
  /** Markers in what's kept, moved to their new times; those in a part cut out go. */
  function keptMarkers(markers, totalMs, ranges) {
    const out = [];
    let offset = 0;
    ranges.forEach(([a, z]) => {
      (markers || []).forEach((m) => { if (m.t >= a && m.t < z) out.push({ t: Math.round(offset + m.t - a), name: m.name }); });
      offset += Math.min(z, totalMs) - a;
    });
    return out;
  }
  function trimmedName(entry) {
    const taken = new Set(items.map((e) => stem(e.name).toLowerCase()));
    const base = stem(entry.name) + ' (trimmed';
    let name = base + ')', n = 2;
    while (taken.has(name.toLowerCase())) name = base + ' ' + n++ + ')';
    return name;
  }
  async function saveTrim(over) {
    if (!player || !trim || trimBusy) return;
    const entry = player.entry;
    const totalMs = totalOf() * 1000;
    const ranges = keptRanges();
    const left = ranges.reduce((a, [x, z]) => a + Math.min(z, totalMs) - x, 0);
    if (left < 200) { OS.notify('Nothing would be left of the recording. Choose a smaller part to cut out.', { type: 'error', title: 'Can’t trim' }); return; }
    trimBusy = true;
    main.querySelectorAll('[data-ta], [data-tm]').forEach((b) => { b.disabled = true; });
    const info = $('#trimInfo');
    if (info) info.textContent = 'Saving…';
    let removed = false;
    try {
      const blob = await bytesOf(entry);
      /** WebM and WAV are cut here, copying what's kept; other kinds on the server, at about the quality they had. */
      const res = (window.LOS_trimKinds || []).includes(ext(entry.name)) ? await window.LOS_trimAudio(blob, ext(entry.name), ranges)
        : await OS.media.audio(blob, { to: ext(entry.name), quality: 'same', keep: ranges });
      const f = fileOf(entry);
      const peaks = keptPeaks(f.peaks, totalMs, ranges);
      const markers = keptMarkers(f.markers, totalMs, ranges);
      const d = U.dirname(entry.path);
      let file = trimmedName(entry) + '.' + ext(entry.name);
      if (over) {
        /** Save over: the original goes to the Trash first, so it can be got back. */
        player.audio.pause();
        stopPlayer();
        await OS.fs.remove([entry.path]);
        removed = true;
        delete state.files[entry.path];
        file = entry.name;
      }
      const up = await OS.fs.upload(d, [new File([res.blob], file, { type: res.blob.type })]);
      const ne = Array.isArray(up) && up[0] ? up[0] : { name: file, path: d + '/' + file };
      if (!ne.path) ne.path = d + '/' + ne.name;
      state.files[ne.path] = { duration: Math.round(res.ms), peaks, markers };
      saveState();
      trim = null; zoom = 1; viewStart = 0; trimBusy = false;
      await loadList();
      select(ne.path);
      OS.notify(over ? '“' + stem(entry.name) + '” is now ' + clock(res.ms / 1000) + ' long. The original is in the Trash.' : 'Saved as “' + stem(ne.name) + '”, ' + clock(res.ms / 1000) + ' long.', { title: 'Recording trimmed' });
      say('Trimmed. ' + clock(res.ms / 1000) + ' long.');
    } catch (err) {
      trimBusy = false;
      OS.notify((err && err.message ? err.message : 'The recording couldn’t be trimmed.') + (removed ? ' The original is in the Trash.' : ''), { type: 'error', title: 'Couldn’t trim' });
      if (removed) { trim = null; selected = null; await loadList(); if (items.length) select(items[0].path); else renderReady(); return; }
      main.querySelectorAll('[data-ta], [data-tm]').forEach((b) => { b.disabled = false; });
      trimInfo();
    }
  }

  async function renameSelected() {
    const entry = items.find((e) => e.path === selected);
    if (!entry) return;
    const name = await OS.dialog.prompt({ title: 'Rename recording', label: 'Name', value: stem(entry.name), okLabel: 'Rename' });
    if (name == null || !name.trim() || name.trim() === stem(entry.name)) return;
    const clean = name.trim().replace(/[\\/:*?"<>|]/g, '-');
    const file = clean + '.' + ext(entry.name);
    if (items.some((e) => e.name.toLowerCase() === file.toLowerCase())) { OS.notify('There’s already a recording called “' + clean + '”.', { type: 'error', title: 'Couldn’t rename' }); return; }
    stopPlayer();
    try {
      const res = await OS.fs.rename(entry.path, file);
      selected = (res && res.path) || U.dirname(entry.path) + '/' + file;
      if (state.files[entry.path]) { state.files[selected] = state.files[entry.path]; delete state.files[entry.path]; saveState(); }
      await loadList();
      select(selected);
      say('Renamed to ' + clean);
    } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t rename' }); }
  }
  async function removeSelected() {
    const entry = items.find((e) => e.path === selected);
    if (!entry) return;
    stopPlayer();
    try {
      await OS.fs.remove([entry.path]);
      delete state.files[entry.path];
      saveState();
      selected = null;
      await loadList();
      if (items.length) select(items[0].path); else renderReady();
      OS.notify('“' + stem(entry.name) + '” was moved to the Trash.', { title: 'Recording deleted' });
      say(stem(entry.name) + ' moved to the Trash');
    } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t delete' }); }
  }

  /*
  |--------------------------------------------------------------------------
  | Keys
  |--------------------------------------------------------------------------
  */
  document.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea, dialog, .st-flyout')) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && (e.key === 'r' || e.key === 'R')) { e.preventDefault(); if (rec) stopRecording(); else startRecording(); return; }
    if (ctrl || e.altKey) return;
    /** R starts a recording, or stops and saves the one going (as Ctrl+R, which a browser outside LiteOS keeps for itself). */
    if ((e.key === 'r' || e.key === 'R') && !e.repeat && !e.shiftKey && (rec || !trim)) { e.preventDefault(); if (rec) stopRecording(); else startRecording(); return; }
    /** Escape leaves the compact view, or trimming without saving. */
    if (e.key === 'Escape' && mini) { e.preventDefault(); setMini(false); return; }
    if (e.key === 'Escape' && trim && !trimBusy) { e.preventDefault(); exitTrim(); return; }
    /** F2 renames and Delete deletes the recording picked, wherever the focus is in the window (not while trimming). */
    if (e.key === 'F2' && selected && !rec && !trim) { e.preventDefault(); renameSelected(); return; }
    if (e.key === 'Delete' && selected && !rec && !trim) { e.preventDefault(); removeSelected(); return; }
    /** M adds a marker, recording or playing; + and - zoom the waveform. */
    if ((e.key === 'm' || e.key === 'M') && !e.repeat) { if (rec) { e.preventDefault(); addRecMarker(); } else if (player && !trim) { e.preventDefault(); addMarker(); } return; }
    if ((e.key === '+' || e.key === '=') && player && !rec) { e.preventDefault(); zoomBy(2); return; }
    if (e.key === '-' && player && !rec) { e.preventDefault(); zoomBy(0.5); return; }
    if (e.key === ' ' && !(e.target.closest && e.target.closest('button:not(#seek)'))) {
      if (rec) { e.preventDefault(); pauseRecording(); } else if (player) { e.preventDefault(); togglePlay(); }
    } else if (player && !rec && !(e.target.closest && e.target.closest('#seek, #list, .sr-handle'))) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); seekBy(-10); } else if (e.key === 'ArrowRight') { e.preventDefault(); seekBy(10); }
    }
  });

  /*
  |--------------------------------------------------------------------------
  | Menus and start
  |--------------------------------------------------------------------------
  */
  if (OS.win.setMenus) {
    OS.win.setMenus([
      { label: 'File', items: [
        { label: 'New recording', key: 'R', icon: 'plus', action: () => (rec ? stopRecording() : startRecording()) },
        { label: 'Keep on top', icon: 'pin', action: () => { if (rec) setMini(true); else OS.notify('Keep on top is for a recording going on. Start one, then choose it again.', { title: 'Nothing recording' }); } },
        { label: 'Open the Recordings folder', icon: 'folder', action: async () => { await ensureDir(); OS.open('files', { path: dir() }); } },
        { label: 'Settings', icon: 'settings', action: showSettings },
      ] },
    ]);
  }
  OS.win.setTitle('Sound Recorder');
  /** With nothing recorded yet, the record button shows, not an empty list. */
  loadState().then(async () => {
    try { server = Object.assign(server, await OS.media.status()); } catch (e) { /* the formats on the server stay off */ }
    loadMics();
    await checkDir();
    await recover();
    await loadList();
    renderReady();
    setPage(!items.length);
  });
});
