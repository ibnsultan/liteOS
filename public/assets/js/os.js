/**
 * LiteOS desktop shell
 *
 * Sign-in, setup, window manager, dock/taskbar, launcher, quick settings, dialogs and the host API that apps talk to
 * (window.LiteOSHost).
 */
(function () {
  'use strict';

  const root = document.getElementById('os');
  const endpoint = (action) => window.LOS_endpoint(action);
  const rawUrl = (path, download) => endpoint('fs.raw') + '?path=' + encodeURIComponent(path) + (download ? '&download=1' : '');
  const ICON = (n, s, c) => window.LOS_sysGlyph(n, s, c);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));

  const S = { csrf: window.LOS_CONFIG.csrf, user: null, settings: null, system: {}, setupNeeded: false };
  const UI = { pop: null, lsQuery: '', recent: [], results: [], usage: null, lockShown: false };

  /**
   * What each app window asked to hear about (settings and theme changes): listener -> its window. A window's
   * listeners go when it closes or loads again: a function of a page that has gone still runs when called, and
   * holding it keeps that whole page in memory.
   */
  const subs = new Map();
  const wins = new Map();
  let zTop = 100;
  let focusedId = null;
  let winSeq = 0;
  const TASKS = { subs: new Map(), timer: 0, queued: 0, since: Date.now(), input: Date.now(), leave: new Set() };
  const PING_EVERY = 2000, PING_LATE = 5000;
  const DEFAULTS = {
    theme: 'light', accent: '#2F6FD6', wallpaper: 'siamese', wallpaperFit: 'cover', taskbar: 'floating', align: 'center',
    iconSize: 'medium', autohide: false, labels: false, topbar: true, magnify: true, transparency: true, nightLight: false,
    dnd: false, textSize: 'default', clock24: true, pinned: ['files', 'settings', 'browser', 'terminal'], desktopIcons: ['files', 'trash'],
    deskIcons: true, deskIconSize: 'medium', deskSort: 'name', deskLayout: {},
    quickAccess: ['/Desktop', '/Downloads', '/Documents', '/Pictures', '/Music', '/Videos'],
    launcherWidth: 0, appUsage: {},
  };

  /**
   * API
   *
   * An action ('fs.list') is a route (/os/fs/list, see LOS_endpoint): GET with `query` for reads (data undefined),
   * POST with a JSON or FormData body for changes. Replies are { success, message, result }; this returns `result`,
   * or throws the message (a plain sentence, shown to the user). Form data from an app window belongs to that
   * iframe's realm, so `instanceof FormData` is false there. A 423 means the session was locked in another tab: lock
   * here too.
   */
  async function api(action, data, query, retried) {
    const read = data === undefined;
    let url = endpoint(action);
    if (query && Object.keys(query).length) url += '?' + new URLSearchParams(query).toString();
    const opts = { credentials: 'same-origin', headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } };
    if (!read) {
      opts.method = 'POST';
      opts.headers['X-CSRF-TOKEN'] = S.csrf || '';
      if (Object.prototype.toString.call(data) === '[object FormData]') opts.body = data;
      else { opts.body = JSON.stringify(data || {}); opts.headers['Content-Type'] = 'application/json'; }
      if (window.LOS_perfSent) window.LOS_perfSent(opts.body);
    }
    let res;
    try { res = await fetch(url, opts); } catch (e) { throw new Error('Can’t reach the server. Check your connection.'); }
    const json = await res.json().catch(() => ({ success: false, message: 'Unexpected response from the server.' }));
    if (!res.ok || !json.success) {
      if (res.status === 419 && !retried) {
        const st = await api('auth.status');
        S.csrf = st.csrf;
        return api(action, data, query, true);
      }
      if (res.status === 401 && S.user) sessionLost();
      if (res.status === 423 && S.user) lockScreen(true);
      throw new Error(json.message || 'Request failed');
    }
    if (!read && /^(fs|trash)\./.test(action) && typeof deskFilesChanged === 'function') deskFilesChanged();
    return json.result;
  }

  function sessionLost() {
    if (!S.user) return;
    S.user = null;
    notify('You were signed out. Sign in again to continue.', { type: 'error', title: 'Signed out' });
    setTimeout(() => location.reload(), 1500);
  }

  /**
   * A refused request (401) tells the desktop its session ended, but a desktop that asks the server little (a guest's
   * files are answered in the browser) could go on looking signed in, and the next app window would then show the
   * sign-in page. So it also asks every minute and whenever the tab comes back into view; an ended session, or an
   * account an administrator disabled or that was turned off (the guest), goes back to the sign-in page. Offline, it
   * tries again later.
   */
  async function checkSession() {
    if (!S.user || UI.lockShown || document.hidden) return;
    let st;
    try { st = await api('auth.status'); } catch (e) { return; }
    if (st && st.csrf) S.csrf = st.csrf;
    if (!st || !st.user || st.user.disabled || st.user.username !== S.user.username) sessionLost();
  }
  setInterval(checkSession, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkSession(); });

  /**
   * Helpers
   *
   * Avatars, app and file tiles, sizes, paths, time and date, theme, wallpaper.
   */
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  const avatar = (u, size) => '<span class="avatar" style="width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size * 0.38) + 'px;background:' + esc(u.color || '#2F6FD6') + '">' + esc(initials(u.name)) + '</span>';
  const tileBg = (c) => 'background:linear-gradient(180deg,' + c[0] + ',' + c[1] + ')';
  const appTile = (app, size) => '<img class="appicon" src="' + app.img + '" alt="" width="' + size + '" height="' + size + '" draggable="false">';
  const fileTile = (entry, size) => window.LOS_fileTile(entry, size);
  const set = () => S.settings || DEFAULTS;
  const fmtSize = (b) => { if (b == null) return ''; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1024 && i < 4) { b /= 1024; i++; } if (i && i < 4 && Math.round(b) >= 1024) { b /= 1024; i++; } return (i ? b.toFixed(b < 10 ? 1 : 0) : b) + ' ' + u[i]; };
  const join = (a, b) => (a.replace(/\/+$/, '') + '/' + b).replace(/\/+/g, '/');
  const parent = (p) => { const s = p.replace(/\/+$/, ''); const i = s.lastIndexOf('/'); return i <= 0 ? '/' : s.slice(0, i); };
  const baseName = (p) => p.replace(/\/+$/, '').split('/').pop() || '/';

  function timeStr(d) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: !set().clock24 });
  }
  function dateStr(d, long) {
    return long ? d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
      : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  }

  function effectiveTheme() {
    const t = set().theme;
    if (t === 'auto') return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    return t === 'dark' ? 'dark' : 'light';
  }

  function wallpaperCss() {
    const w = set().wallpaper || 'siamese';
    const fit = set().wallpaperFit || 'cover';
    if (w.startsWith('file:')) {
      const url = rawUrl(w.slice(5));
      const size = fit === 'contain' ? 'contain' : fit === 'center' ? 'auto' : 'cover';
      return 'url("' + url + '") center/' + size + ' no-repeat, #1E2633';
    }
    const wp = window.LOS_WALLPAPERS.find((x) => x.id === w) || window.LOS_WALLPAPERS[0];
    return wp.css;
  }

  /**
   * The device (LiteLink)
   *
   * On a LiteLink thin client, LiteLink gives this page window.LiteLink (see docs/apps/development/litelink.md). The
   * shell uses it for the device's power (restart, shut down, End session), its sound (the volume in the top bar, the
   * tray and Quick settings), its network (an icon with its state) and Bluetooth (a Quick settings tile): each only
   * once LiteLink answered and allows that area. Anywhere else DEV.ll stays null, none of this shows, and nothing
   * calls it.
   */
  const DEV = { ll: null, caps: {}, audio: null, net: null, bt: null, started: false };

  /**
   * What this account may do with the device (OS.user.can): restarting, shutting down and Bluetooth change the device
   * for everyone, so Local accounts and guests don't get them; USB drives need can.usb.
   */
  const DEV_NEEDS = { power: 'settingsDevice', bluetooth: 'settingsDevice', storage: 'usb', print: 'print' };
  const devHas = (area) => !!(DEV.ll && DEV.caps[area]) && !(DEV_NEEDS[area] && S.user && S.user.can && !S.user.can[DEV_NEEDS[area]]);
  const devAudio = () => (devHas('audio') && DEV.caps.audio.output && DEV.audio ? DEV.audio : null);

  /**
   * Ask LiteLink, once, what it allows, then follow the device's sound, network and Bluetooth. A volume changed
   * elsewhere (LiteLink's volume menu, a headset, Settings) is followed, unless a slider is being dragged.
   */
  function startDevice() {
    if (DEV.started) return;
    DEV.started = true;
    const LL = typeof window.LiteLink === 'object' && window.LiteLink && window.LiteLink.version >= 1 ? window.LiteLink : null;
    if (!LL) return;
    DEV.readyP = Promise.resolve(LL.ready).then((caps) => {
      if (!caps) return;
      DEV.ll = LL;
      DEV.caps = caps;
      if (caps.print) LL.on('print-job', printJobEvent);
      const redraw = () => { renderBars(); if (UI.pop && UI.pop !== 'launcher') renderPop(); };
      if (caps.audio && caps.audio.output) {
        LL.audio.state().then((a) => { DEV.audio = a; redraw(); }).catch(() => {});
        LL.on('audio', (a) => { DEV.audio = a; if (!(document.activeElement && document.activeElement.matches('.qrange[data-k=volume]'))) redraw(); });
      }
      if (caps.network) {
        LL.network.state().then((n) => { DEV.net = n; redraw(); }).catch(() => {});
        LL.on('network', (n) => { DEV.net = n; redraw(); });
      }
      if (caps.bluetooth) LL.bluetooth.state().then((b) => { DEV.bt = b; redraw(); }).catch(() => {});
      redraw();
    }, () => {});
  }

  /** The volume shown: the device's on a LiteLink device, LiteOS's own app volume otherwise. */
  function volIconName() {
    const a = devAudio();
    if (a) return a.muted || !a.volume ? 'mute' : 'volume';
    const s = set();
    return s.muted || !s.volume ? 'mute' : 'volume';
  }
  const setDeviceVolume = debounce((changes) => {
    if (!devAudio()) return;
    DEV.ll.audio.set(changes).then((a) => { DEV.audio = a; }).catch((e) => notify(e.message, { type: 'error', title: 'Sound' }));
  }, 120);

  /**
   * The network icon: wired, Wi-Fi or offline, line glyphs in the text colour like the volume icon beside it (the
   * icon set's tray files are a pale grey made for dark panels, lost on a light taskbar, and solid where the rest are
   * lines).
   */
  function netIcon(size) {
    const n = DEV.net;
    return window.LOS_icon(!n || !n.connected ? 'netOffline' : n.kind === 'wifi' ? 'netWifi' : 'netWired', size || 16);
  }
  function netLabel() {
    const n = DEV.net;
    if (!n || !n.connected) return 'Not connected';
    return n.kind === 'wifi' ? 'Wi-Fi: ' + (n.wifi && n.wifi.network || n.name || 'connected') : (n.name || 'Ethernet') + ': connected';
  }
  const netButton = (cls) => (devHas('network') && DEV.net
    ? '<button class="' + cls + '" data-act="net" aria-label="Network: ' + esc(netLabel()) + '" title="' + esc(netLabel()) + '">' + netIcon(16) + '</button>' : '');

  /** Restart, shut down or end the LiteLink session: the windows close, so unsaved changes are asked about first. */
  async function deviceAction(kind) {
    const words = { restart: ['Restart the device?', 'Restart', 'Restarting…'], shutdown: ['Shut down the device?', 'Shut down', 'Shutting down…'],
      end: ['End this session?', 'End session', 'Ending the session…'] }[kind];
    const dirty = [...wins.values()].filter((w) => w.dirty);
    if (dirty.length) {
      const ok = await confirmDialog({ title: words[0], message: dirty.length + ' window(s) have unsaved changes. They will be lost.', okLabel: words[1], danger: true });
      if (!ok) return;
    }
    try {
      if (kind === 'end') await DEV.ll.session.end();
      else await DEV.ll.power[kind === 'restart' ? 'restart' : 'shutdown']();
      forgetDesk();
      showBoot(words[2]);
    } catch (e) { notify(e.message, { type: 'error', title: 'Couldn’t ' + words[1].toLowerCase() }); }
  }

  /**
   * Boot
   *
   * If the server can't be reached, keep the boot screen up and retry: the server may still be starting. Setup and
   * signing in are pages of their own (resources/views/auth); this page is only served signed in.
   */
  async function boot() {
    try {
      const s = await api('auth.status');
      Object.assign(S, { csrf: s.csrf, user: s.user, settings: s.settings, system: s.system || {}, setupNeeded: s.setupNeeded });
    } catch (e) {
      const msg = document.querySelector('#boot .boot-msg');
      if (msg) { msg.textContent = e.message + ' Retrying…'; msg.style.opacity = '.9'; }
      setTimeout(boot, 5000);
      return;
    }
    if (!S.user) { location.assign(window.LOS_BASE + (S.setupNeeded ? 'setup' : 'login')); return; }
    if (window.LOS_CONFIG.guest) await startGuestDrive();
    else dropGuestWorker();
    applyTheme();
    prepareDesktop(!!window.LOS_CONFIG.welcome);
  }

  /**
   * Guest drive
   *
   * The Guest account's files, Trash and settings live in this browser: LOS_endpoint sends the drive's actions to
   * os/guestfs/..., which assets/js/guest-drive.js answers in every guest page. Where the browser allows a service
   * worker, the same code also runs there (public/guest-sw.js), so <img>, <video> and downloads of a guest's files
   * work too; without one only fetch() reaches them. The guest's own settings are kept there as well and laid over
   * the defaults the server sent (only keys the server knows are kept).
   */
  S.guestBase = null;
  const guestSettings = (mine) => {
    const out = Object.assign({}, S.guestBase);
    Object.keys(mine || {}).forEach((k) => { if (k in S.guestBase) out[k] = mine[k]; });
    return out;
  };

  /** An account that isn't the guest has no use for a guest drive worker left on this browser by an earlier guest. */
  function dropGuestWorker() {
    const sw = navigator.serviceWorker;
    if (!sw || !sw.getRegistrations) return;
    sw.getRegistrations().then((list) => list.forEach((r) => {
      const w = r.active || r.waiting || r.installing;
      if (w && /\/guest-sw\.js(\?|$)/.test(new URL(w.scriptURL).pathname + new URL(w.scriptURL).search)) r.unregister();
    })).catch(() => {});
  }

  /** Start the guest drive. A browser that can't keep one is reported once the desktop is up. */
  async function startGuestDrive() {
    S.guestBase = S.settings;
    if (!window.LOS_guestDrive || !navigator.storage || !navigator.storage.getDirectory) return;
    const sw = navigator.serviceWorker;
    if (sw) {
      try {
        const cfg = window.LOS_CONFIG;
        await capped(sw.register(window.LOS_BASE + 'guest-sw.js?quota=' + cfg.guestQuota + '&kinds=' + encodeURIComponent(JSON.stringify(cfg.kinds || {})), { scope: window.LOS_BASE })
          .then(() => sw.ready)
          .then(() => (sw.controller ? null : new Promise((r) => sw.addEventListener('controllerchange', r, { once: true })))), 4000);
      } catch (e) { /* no service worker here: pages still answer the guest drive themselves */ }
    }
    if (navigator.storage.persist) navigator.storage.persist().catch(() => {});
    try { S.settings = guestSettings(await api('settings.get')); } catch (e) { /* the defaults, then */ }
  }

  /**
   * Preparing the desktop
   *
   * The boot screen is also the waiting room: the desktop is built behind it with the user's data already in hand
   * (what's on the desktop, recent files, storage), then it waits for the wallpaper, the icons and the fonts, so
   * nothing pops in or moves once it fades. Each wait has a cap, so a slow request never keeps the user out.
   */
  const capped = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  /** Loaded, not decode(): a page in the background never finishes decode(), and loading is the slow part anyway. */
  const loaded = (img) => (img.complete ? null : new Promise((r) => { img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); }));
  const imagesReady = (scope) => Promise.all($$('img', scope).map(loaded));
  function wallpaperReady() {
    const m = /url\(["']?([^"')]+)["']?\)/.exec(wallpaperCss());
    if (!m) return null;
    const img = new Image();
    img.src = m[1];
    return loaded(img);
  }

  /** Build the desktop behind the boot screen, restore the windows that were open (after a reload), then wait for the images and fonts before fading (see above). A hidden tab draws no frames, so that wait is capped too. Whether the kite draws or shimmers is decided in the page itself, before the first paint (components/boot). */
  async function prepareDesktop(firstRun) {
    const b = document.getElementById('boot');
    const say = (m) => { const el = b && b.querySelector('.boot-msg'); if (el) el.textContent = m; };
    if (b) b.classList.add('busy');
    say('Welcome, ' + (S.user.name || S.user.username).split(' ')[0]);
    const wall = wallpaperReady();
    await capped(Promise.allSettled([
      readDeskFiles().then((l) => { deskFiles = l; }),
      api('fs.recent').then((r) => { UI.recent = r; recentCache = { at: Date.now(), list: r }; }),
      api('fs.usage').then((u) => { UI.usage = u; }),
    ]), 6000);
    say('Setting up your desktop');
    startDesktop(false, true);
    restoreDesk();
    await capped(Promise.all([wall, imagesReady(root), document.fonts && document.fonts.ready]), 4000);
    await capped(nextFrame(), 120);
    bootDone();
    if (firstRun) setTimeout(() => notify('Open the launcher to find your apps.', { type: 'success', title: 'Welcome to LiteOS' }), 500);
    if (window.LOS_CONFIG.guest && !(navigator.storage && navigator.storage.getDirectory)) {
      setTimeout(() => notify('This browser can’t keep a guest’s files, so they can’t be saved. Use a recent Chrome, Edge or Firefox.', { type: 'error', title: 'Guest files unavailable' }), 600);
    }
  }

  /**
   * Boot screen
   *
   * Let the kite finish drawing before revealing the OS.
   */
  const BOOT_MIN_MS = 2000;

  /**
   * Fade the boot screen out. The kite draws in full on the first page of a visit; after signing in (a page before
   * this one) it only fades.
   */
  function bootDone() {
    const b = document.getElementById('boot');
    if (!b) return;
    let seen = false;
    try { seen = sessionStorage.getItem('los_booted') === '1'; sessionStorage.setItem('los_booted', '1'); } catch (e) { /* storage blocked */ }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const wait = reduced || seen ? 0 : Math.max(0, BOOT_MIN_MS - performance.now());
    setTimeout(() => {
      b.classList.add('done');
      setTimeout(() => b.classList.add('gone'), 500);
    }, wait);
  }
  function showBoot(message) {
    const b = document.getElementById('boot');
    if (!b) return;
    b.querySelector('.boot-msg').textContent = message || '';
    b.className = 'boot shimmer';
    b.setAttribute('aria-label', message || 'Please wait');
  }

  /** Apply the theme, accent and accessibility modes. Colour filters apply to the whole desktop, apps included. */
  function applyTheme() {
    const r = document.documentElement;
    r.dataset.theme = S.user ? effectiveTheme() : 'light';
    r.dataset.glass = S.user && set().transparency === false ? 'off' : 'on';
    r.style.setProperty('--accent', S.user ? set().accent : '#2F6FD6');
    applyA11y(r, S.user ? set() : {});
    const filters = { grayscale: 'grayscale(1)', invert: 'invert(1) hue-rotate(180deg)', 'grayscale-invert': 'grayscale(1) invert(1)' };
    root.style.filter = S.user && filters[set().colorFilter] ? filters[set().colorFilter] : '';
  }

  /** Accessibility modes shared by the shell and every app (see assets/css/a11y.css). */
  function applyA11y(r, s) {
    s = s || {};
    const contrast = s.contrast === 'dark' || s.contrast === 'light' ? s.contrast : 'off';
    r.dataset.contrast = contrast;
    if (contrast !== 'off') r.style.setProperty('--accent', contrast === 'dark' ? '#FFE600' : '#0000C8');
    r.dataset.motion = s.reduceMotion ? 'reduce' : 'normal';
    r.dataset.focus = s.focusRing ? 'strong' : 'normal';
    r.dataset.cursor = s.cursorSize || 'default';
    r.dataset.captions = s.captionSize || 'medium';
    const carets = { accent: 'var(--accent)', red: '#E5484D', green: '#1F9D61', purple: '#8E4EC6' };
    if (carets[s.caretColor]) { r.dataset.caret = s.caretColor; r.style.setProperty('--caret', carets[s.caretColor]); }
    else { delete r.dataset.caret; r.style.removeProperty('--caret'); }
  }


  /**
   * Setup & sign-in
   *
   * The one top bar used on every screen (setup, sign-in, lock, desktop).
   * o.launcher: brand opens the launcher · o.app: focused app name · o.menus: show app menus
   * o.desktop: show volume / search / quick-settings clock (signed-in desktop)
   *
   * On the desktop, the network and volume open Quick settings together; the date and time open the calendar, the
   * bell the notifications; what is playing sits in the middle of the bar.
   */
  function topbarHtml(o) {
    o = o || {};
    const name = esc(S.system.instanceName || 'LiteOS');
    const brand = o.launcher
      ? '<button class="brand" data-act="launcher" aria-label="Open launcher"><img src="assets/img/kite-blue.svg" alt=""><span class="brand-name">' + name + '</span></button>'
      : '<span class="brand"><img src="assets/img/kite-blue.svg" alt=""><span class="brand-name">' + name + '</span></span>';
    let left = '';
    if (o.app) {
      left += '<span class="app-name">' + esc(o.app) + '</span>';
      if (o.menus && o.menus.length) left += '<nav class="menus" aria-label="App menu">' + o.menus.map((m, i) => '<button class="mbtn" data-menu="' + i + '">' + esc(m.label) + '</button>').join('') + '</nav>';
    }
    let right;
    if (o.desktop) {
      right = trayGroup('tb-group') +
        '<button class="tb-icon" data-act="launcher" aria-label="Search" title="Search (Alt+Space)">' + ICON('search', 15) + '</button>' +
        alarmButton() +
        '<button class="status' + (UI.pop === 'cal' ? ' open' : '') + '" data-act="cal" aria-label="Calendar"><span class="tb-date" data-clock="d"></span><span data-clock="t"></span></button>' +
        '<button class="tb-icon tb-bell' + (UI.pop === 'notes' ? ' open' : '') + '" data-act="notes" aria-label="Notifications" title="Notifications">' + ICON(set().dnd ? 'bellOff' : 'bell', 15) + '<span class="tb-badge" data-badge hidden></span></button>' +
        '<button class="tb-icon" data-act="power" aria-label="Power options" title="Power">' + ICON('power', 15) + '</button>';
    } else {
      right = '<span class="status static"><span class="tb-date" data-clock="d"></span><span data-clock="t"></span></span><button class="tb-icon" data-l="power" aria-label="Power options" title="Power">' + ICON('power', 15) + '</button>';
    }
    const chip = o.desktop ? '<div class="tb-media" data-media-chip>' + mediaChip() + '</div>' : '';
    return '<div class="topbar glass">' + brand + left + '<span class="spacer"></span>' + chip + right + '</div>';
  }

  /**
   * The next alarm within a day (reminders.js keeps it in window.LOS_nextAlarm), beside the clock: its icon and time,
   * the name in the tooltip; a click opens Clock's Alarm page. Hidden when there is none (tickClock fills it in).
   */
  function alarmButton() {
    return '<button class="tb-alarm" data-act="alarm" data-clock="al" hidden>' + window.LOS_sysIconImg('tray.alarm', 16) + '<span></span></button>';
  }
  window.addEventListener('los-next-alarm', () => tickClock(document));

  /** The network and volume icons as one button that opens Quick settings (and what is playing). */
  function trayGroup(cls) {
    return '<button class="' + cls + (UI.pop === 'qs' ? ' open' : '') + '" data-act="qs" aria-label="Quick settings" title="Quick settings">' +
      (devHas('network') && DEV.net ? netIcon(16) : '') + ICON(volIconName(), 16) + '</button>';
  }


  /**
   * The power menu: lock, sign out and reload, plus the device's own (end session, restart, shut down), only on a
   * LiteLink device that allows them.
   */
  function powerMenu(btn, signedIn) {
    const r = btn.getBoundingClientRect();
    const items = [];
    if (signedIn) {
      if (!UI.lockShown && canLock()) items.push({ label: 'Lock', icon: 'lock', action: lockScreen });
      items.push({ label: 'Sign out', icon: 'logout', action: signOut });
    }
    items.push({ label: 'Reload', icon: 'reload', action: () => { showBoot('Restarting…'); setTimeout(() => location.reload(), 700); } });
    if (devHas('session') || devHas('power')) items.push('sep');
    if (devHas('session')) items.push({ label: 'End session', icon: 'external', action: () => deviceAction('end') });
    if (devHas('power')) {
      items.push({ label: 'Restart device', icon: 'rotate', action: () => deviceAction('restart') });
      items.push({ label: 'Shut down', icon: 'power', action: () => deviceAction('shutdown') });
    }
    showMenu(items, r.top > window.innerHeight / 2 ? { x: r.left, y: r.top - 6, above: true } : { x: r.right - 210, y: r.bottom + 6 });
  }

  /**
   * Desktop
   *
   * Starting the desktop, the clock, applying and saving settings, app usage.
   */
  let clockTimer = null;

  function startDesktop(firstRun, preloaded) {
    root.innerHTML =
      '<div class="wall" data-act="wall"></div><div class="desk-icons" role="list" aria-label="Desktop"></div><div class="windows"></div><div id="bars"></div><div id="pops"></div>' +
      '<div class="toasts" aria-live="polite"></div>';
    applySettings();
    startDevice();
    if (!preloaded) loadDeskFiles();
    if (!clockTimer) clockTimer = setInterval(() => tickClock(document), 10000);
    if (firstRun) {
      notify('Open the launcher to find your apps.', { type: 'success', title: 'Welcome to LiteOS' });
    }
    if (!(window.LOS_CONFIG && window.LOS_CONFIG.guest)) tellDriveOpenings();
  }

  /**
   * Once at sign-in: each administrator who opened this account's files since it was last told, and on which days
   * (App\Support\OtherDrives), so it's never hidden.
   */
  async function tellDriveOpenings() {
    let r;
    try { r = await api('account.notices', {}); } catch (e) { return; }
    const list = (r && r.driveOpenings) || [];
    if (!list.length) return;
    const day = (d) => new Date(d + 'T12:00:00').toLocaleDateString([], { day: 'numeric', month: 'long' });
    const byAdmin = new Map();
    list.forEach((o) => { if (!byAdmin.has(o.admin)) byAdmin.set(o.admin, []); byAdmin.get(o.admin).push(day(o.day)); });
    const and = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0]);
    const lines = [...byAdmin].map(([who, days]) => who + ' (an administrator) opened your files on ' + and(days) + '.');
    notify(lines.join(' ') + ' They could look at them but not change them.', { title: 'Your files were opened' });
  }

  function tickClock(scope) {
    const d = new Date();
    $$('[data-clock]', scope).forEach((n) => {
      const k = n.dataset.clock;
      if (k === 'al') {
        const a = window.LOS_nextAlarm;
        n.hidden = !a;
        if (!a) return;
        const at = new Date(a.at);
        const when = timeStr(at);
        const label = 'Next alarm: ' + a.name + ', ' + (at.toDateString() === d.toDateString() ? '' : 'tomorrow at ') + when;
        $('span', n).textContent = when;
        n.title = label;
        n.setAttribute('aria-label', label);
        return;
      }
      n.textContent = k === 't' ? timeStr(d) : k === 'd' ? dateStr(d) : k === 'dl' ? dateStr(d, true)
        : k === 'td' ? dateStr(d) + '  ' + timeStr(d) : k === 'ds' ? d.toLocaleDateString() : '';
    });
  }

  function applySettings() {
    applyTheme();
    const s = set();
    const wall = $('.wall', root);
    if (wall) wall.style.background = wallpaperCss();
    let night = $('.night', root);
    if (s.nightLight && !night) { night = document.createElement('div'); night.className = 'night'; root.appendChild(night); }
    if (!s.nightLight && night) night.remove();
    applyDim();
    root.classList.toggle('classic', s.taskbar === 'classic');
    root.classList.toggle('magnify', !!s.magnify);
    root.style.setProperty('--dock-size', ({ small: 36, medium: 44, large: 54 })[s.iconSize] + 'px');
    renderBars();
    renderDesktopIcons();
    if (UI.pop) renderPop();
    relayout();
    const state = hostState();
    subs.forEach((win, fn) => { try { fn(state); } catch (e) { subs.delete(fn); } });
  }

  /**
   * Save settings and apply them at once. App usage is counted here and saved a little later (countOpen), so the
   * shell's copy is the newest and is kept over the saved one.
   */
  async function saveSettings(changes) {
    S.settings = Object.assign({}, set(), changes);
    applySettings();
    try {
      const saved = await api('settings.save', { settings: changes });
      const usage = set().appUsage;
      S.settings = Object.assign({}, S.guestBase ? guestSettings(saved) : saved, usage ? { appUsage: usage } : {});
      applySettings();
    } catch (e) { notify(e.message, { type: 'error', title: 'Couldn’t save settings' }); }
    return S.settings;
  }

  /**
   * How often each app is opened, for the modern launcher's Popular. Counted quietly (no redraw) and saved in a
   * batch.
   */
  const saveUsage = debounce(() => { api('settings.save', { settings: { appUsage: set().appUsage } }).catch(() => {}); }, 4000);
  function countOpen(appId) {
    const usage = Object.assign({}, set().appUsage || {});
    usage[appId] = (usage[appId] || 0) + 1;
    S.settings = Object.assign({}, set(), { appUsage: usage });
    saveUsage();
  }

  function workArea() {
    const s = set();
    const floating = s.taskbar !== 'classic';
    const top = floating && s.topbar ? 34 : 0;
    const bottom = s.autohide ? 0 : floating ? Math.round(parseInt(getComputedStyle(root).getPropertyValue('--dock-size') || '44', 10) + (s.labels ? 40 : 28)) + 12 : 50;
    return { x: 0, y: top, w: window.innerWidth, h: Math.max(200, window.innerHeight - top - bottom) };
  }

  /**
   * Desktop icons
   *
   * The shortcuts the user chose in Settings › Personalisation › Desktop icons, then what is in the Desktop folder.
   */
  let deskFiles = [];
  async function readDeskFiles() {
    let list = [];
    try { list = await api('fs.list', undefined, { path: '/Desktop' }); } catch (e) { list = []; }
    list = (Array.isArray(list) ? list : []).filter((f) => f && f.name && !f.name.startsWith('.'));
    return list.sort((a, b) => (a.type === b.type ? 0 : a.type === 'dir' ? -1 : 1) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  /** Reload the Desktop folder, unless an icon is being made and named: its own code reloads when done. */
  async function loadDeskFiles() {
    if (!S.user || deskPending) return;
    const list = await readDeskFiles();
    const key = (l) => l.map((f) => f.path + '|' + f.type).join('\n');
    if (key(list) === key(deskFiles)) return;
    deskFiles = list;
    renderDesktopIcons();
  }
  let deskLoading = null;
  let deskAgain = false;

  /**
   * Something on the drive changed: look at the Desktop folder again now, and once more if more changes came
   * meanwhile (no timer: background tabs hold timers back for a long time).
   */
  function deskFilesChanged() {
    if (deskLoading) { deskAgain = true; return; }
    deskLoading = loadDeskFiles().finally(() => { deskLoading = null; if (deskAgain) { deskAgain = false; deskFilesChanged(); } });
  }
  if ('BroadcastChannel' in window) new BroadcastChannel('liteos-files').onmessage = deskFilesChanged;
  window.addEventListener('focus', deskFilesChanged);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) deskFilesChanged(); });

  const thisPcIcon = () => (window.LOS_hasSysIcon('device.computer') ? window.LOS_sysIcon('device.computer') : window.LOS_app('files').img);

  /** The desktop shortcuts. The Files shortcut is "This PC", as in Windows: the computer, opening on its drives. */
  function deskItems() {
    return (set().desktopIcons || []).map((id) => {
      if (id === 'trash') return { id, label: 'Trash', img: window.LOS_appIconUrl('trash'), open: () => openApp('files', { path: 'trash:' }) };
      const app = window.LOS_app(id);
      if (!app) return null;
      if (id === 'files') return { id, label: 'This PC', img: thisPcIcon(), open: () => openApp('files', { path: 'device:' }) };
      return { id, label: app.name, img: app.img, open: () => openApp(id) };
    }).filter(Boolean);
  }

  /** The Desktop folder's items in the order chosen in the desktop menu (Sort by), folders first like Explorer. */
  function sortedDeskFiles() {
    const by = set().deskSort || 'name';
    const ext = (f) => (f.type === 'dir' ? '' : (f.name.match(/\.([^.]+)$/) || ['', ''])[1].toLowerCase());
    const cmp = {
      name: () => 0,
      type: (a, b) => ext(a).localeCompare(ext(b)),
      size: (a, b) => (b.size || 0) - (a.size || 0),
      mtime: (a, b) => (b.mtime || 0) - (a.mtime || 0),
    }[by] || (() => 0);
    return deskFiles.slice().sort((a, b) => (a.type === b.type ? 0 : a.type === 'dir' ? -1 : 1) || cmp(a, b) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  /** New items from the desktop menu go in the Desktop folder, like Explorer's New on the desktop. */
  const DESK_NEW = [
    { label: 'Document', ext: 'ldoc', name: 'Untitled document', app: 'documents' },
    { label: 'Spreadsheet', ext: 'lsheet', name: 'Untitled spreadsheet', app: 'sheets' },
    { label: 'Presentation', ext: 'lslides', name: 'Untitled presentation', app: 'slides' },
    { label: 'Text file', ext: 'txt', name: 'New text file', app: 'code' },
  ];
  let deskPending = 0;

  /**
   * deskNew
   *
   * As in Explorer, a new item is made at once with a default name ("New folder", "New folder (2)"…), placed where the
   * desktop was right-clicked, and its name is open for typing over; Escape keeps the default.
   * The icon shows at once, its picture shimmering while the server makes the item, and its name is open for typing
   * straight away; the rename waits for the item to exist. Meanwhile the desktop isn't reloaded from the drive (that
   * would drop the icon being named). A failure to make it is handled once naming is done.
   */
  async function deskNew(t, at) {
    const taken = new Set(deskFiles.map((f) => f.name.toLowerCase()));
    let name = '';
    for (let i = 1; i <= 50 && !name; i++) {
      const n = t ? t.name + (i > 1 ? ' ' + i : '') + '.' + t.ext : 'New folder' + (i > 1 ? ' (' + i + ')' : '');
      if (!taken.has(n.toLowerCase())) name = n;
    }
    if (!name) return;
    const path = join('/Desktop', name);
    if (at) deskPlaceAt(['file:' + path], at.x, at.y);
    const entry = { name, path, type: t ? 'file' : 'dir', ext: t ? t.ext : '', size: 0, mtime: Date.now() / 1000, pending: true };
    deskFiles = deskFiles.concat(entry);
    deskPending++;
    renderDesktopIcons();
    const made = t ? api('fs.write', { path, content: '', overwrite: false }) : api('fs.mkdir', { path });
    made.catch(() => {});
    const btn = $$('.desk-icon', root).find((b) => b.dataset.file === path);
    const res = btn ? await deskRename(btn, { pending: made, entry }) : await made.then(() => ({ path }), (e) => ({ failed: e }));
    deskPending--;
    if (res && res.failed) {
      deskFiles = deskFiles.filter((f) => f !== entry);
      renderDesktopIcons();
      notify(res.failed.message, { type: 'error', title: t ? 'Couldn\u2019t create file' : 'Couldn\u2019t create folder' });
      return;
    }
    await loadDeskFiles();
    filesChanged();
    const nb = $$('.desk-icon', root).find((b) => b.dataset.file === ((res && res.path) || path));
    if (nb) selectDeskIcon(nb);
  }

  /** Give icons (by layout key) the free cells nearest to a point on screen, kept in the desktop layout. */
  function deskPlaceAt(keys, x, y) {
    const g = deskGrid();
    if (!g) return;
    const br = g.box.getBoundingClientRect();
    const c0 = Math.max(0, Math.min(g.cols - 1, Math.floor((x - br.left) / g.cw)));
    const r0 = Math.max(0, Math.min(g.rows - 1, Math.floor((y - br.top) / g.ch)));
    const layout = {};
    $$('.desk-icon', g.box).forEach((b) => { layout[b.dataset.key] = [+b.dataset.col, +b.dataset.row]; });
    const taken = new Set(Object.values(layout).map((v) => v[0] + ',' + v[1]));
    keys.forEach((k, i) => {
      const cell = freeCell(c0, Math.min(g.rows - 1, r0 + i), taken, g);
      taken.add(cell[0] + ',' + cell[1]);
      layout[k] = cell;
    });
    S.settings = Object.assign({}, set(), { deskLayout: layout });
    saveSettings({ deskLayout: layout });
  }

  /**
   * deskRename
   *
   * Renaming in place, as in Explorer: the icon's name becomes an edit box over the label (the stem selected, so
   * typing keeps the extension). Enter or a click elsewhere renames; Escape keeps the old name. The icon keeps its
   * cell. A new item (opts.pending: the request making it) can be named before it exists: the rename waits for it.
   * Resolves with { path } (where it ended up) or { failed } (the item couldn't be made).
   */
  function deskRename(btn, opts) {
    opts = opts || {};
    return new Promise((resolve) => deskRenameBox(btn, opts, resolve));
  }

  /**
   * The edit box of deskRename. While the item is still being made, the name typed shows on its icon, then it waits
   * for it; the renamed icon stays where it was.
   */
  function deskRenameBox(btn, opts, resolve) {
    const path = btn.dataset.file;
    const label = btn && $('span', btn);
    if (!path || !label || $('.desk-rename', root)) { resolve(opts.pending ? opts.pending.then(() => ({ path }), (e) => ({ failed: e })) : { path }); return; }
    selectDeskIcon(btn);
    const old = baseName(path);
    const r = label.getBoundingClientRect();
    const box = btn.getBoundingClientRect();
    const ta = document.createElement('textarea');
    ta.className = 'desk-rename';
    ta.value = old;
    ta.spellcheck = false;
    ta.setAttribute('aria-label', 'Name');
    Object.assign(ta.style, { left: (box.left - 4) + 'px', top: r.top - 2 + 'px', width: (box.width + 8) + 'px' });
    root.appendChild(ta);
    label.style.visibility = 'hidden';
    const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'; };
    fit();
    ta.focus();
    const dot = old.lastIndexOf('.');
    ta.setSelectionRange(0, btn.dataset.type !== 'dir' && dot > 0 ? dot : old.length);
    let done = false;
    const finish = async (keep) => {
      if (done) return;
      done = true;
      const name = ta.value.replace(/[\r\n]+/g, ' ').trim();
      ta.remove();
      label.style.visibility = '';
      btn.focus({ preventScroll: true });
      const bad = /[\/\\]/.test(name);
      const wanted = keep || !name || name === old || bad ? '' : name;
      if (opts.pending) {
        if (opts.entry && wanted) { opts.entry.shown = wanted; renderDesktopIcons(); }
        try { await opts.pending; } catch (e) { resolve({ failed: e }); return; }
      }
      if (bad) notify('A name can’t contain / or \\.', { type: 'error', title: 'Couldn’t rename' });
      if (!wanted) { if (opts.entry) { opts.entry.pending = false; renderDesktopIcons(); } resolve({ path }); return; }
      const lay = set().deskLayout || {};
      const cell = lay['file:' + path] || (btn.dataset.col != null ? [+btn.dataset.col, +btn.dataset.row] : null);
      try {
        const res = await api('fs.rename', { path, name });
        const to = (res && res.path) || join('/Desktop', name);
        if (cell) {
          const next = Object.assign({}, lay, { ['file:' + to]: cell });
          delete next['file:' + path];
          S.settings = Object.assign({}, set(), { deskLayout: next });
          saveSettings({ deskLayout: next });
        }
        if (opts.entry) { Object.assign(opts.entry, { name: baseName(to), path: to, shown: '', pending: false }); renderDesktopIcons(); }
        if (!opts.pending) {
          await loadDeskFiles();
          filesChanged();
          const nb = $$('.desk-icon', root).find((b) => b.dataset.file === to);
          if (nb) selectDeskIcon(nb);
        }
        resolve({ path: to });
      } catch (e) {
        notify(e.message, { type: 'error', title: 'Couldn’t rename' });
        if (opts.entry) { Object.assign(opts.entry, { shown: '', pending: false }); renderDesktopIcons(); }
        resolve({ path });
      }
    };
    ta.addEventListener('input', fit);
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(false); }
      if (e.key === 'Escape') { e.preventDefault(); finish(true); }
    });
    ta.addEventListener('blur', () => finish(false));
    ['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu'].forEach((ev) => ta.addEventListener(ev, (e) => e.stopPropagation()));
  }

  /**
   * "Next desktop background": the built-in wallpaper after the current one (from a picture of your own: the
   * first).
   */
  function nextWallpaper() {
    const list = window.LOS_WALLPAPERS || [];
    if (!list.length) return;
    const i = list.findIndex((w) => w.id === set().wallpaper);
    saveSettings({ wallpaper: list[(i + 1) % list.length].id });
  }

  /**
   * The desktop's own menu (right-click on the wallpaper), laid out like the Windows desktop menu. Add to desktop
   * offers the shortcuts that can go on the desktop: the apps and the Trash, minus those already there.
   */
  function desktopMenu(at) {
    selectDeskIcon(null);
    const s = set();
    const onDesk = s.desktopIcons || [];
    const addable = [{ id: 'trash', label: 'Trash', img: window.LOS_appIconUrl('trash') }]
      .concat(window.LOS_APPS.filter((a) => !a.system || a.id === 'files').map((a) => (a.id === 'files' ? { id: a.id, label: 'This PC', img: thisPcIcon() } : { id: a.id, label: a.name, img: a.img })))
      .filter((x) => !onDesk.includes(x.id));
    const size = s.deskIconSize || 'medium';
    const sort = s.deskSort || 'name';
    showMenu([
      { label: 'View', icon: 'grid', items: [
        { label: 'Large icons', checked: size === 'large', action: () => saveSettings({ deskIconSize: 'large' }) },
        { label: 'Medium icons', checked: size === 'medium', action: () => saveSettings({ deskIconSize: 'medium' }) },
        { label: 'Small icons', checked: size === 'small', action: () => saveSettings({ deskIconSize: 'small' }) },
        'sep',
        { label: s.deskIcons === false ? 'Show desktop icons' : 'Hide desktop icons', action: () => saveSettings({ deskIcons: s.deskIcons === false }) },
      ] },
      { label: 'Sort by', icon: 'filter', items: [['name', 'Name'], ['size', 'Size'], ['type', 'Item type'], ['mtime', 'Date modified']]
        .map(([k, label]) => ({ label, checked: sort === k, action: () => saveSettings({ deskSort: k, deskLayout: {} }) })) },
      { label: 'Refresh', icon: 'reload', action: () => { deskFiles = []; deskFilesChanged(); } },
      'sep',
      { label: 'Next desktop background', icon: 'image', disabled: !(window.LOS_WALLPAPERS || []).length, action: nextWallpaper },
      { label: 'New', icon: 'plus', items: [{ label: 'Folder', icon: 'folder', action: () => deskNew(null, at) }, 'sep']
        .concat(DESK_NEW.filter((t) => window.LOS_app(t.app)).map((t) => ({ label: t.label, img: window.LOS_app(t.app).img, action: () => deskNew(t, at) }))) },
      { label: 'Add to desktop', icon: 'desktop', disabled: !addable.length, items: addable.map((x) => ({ label: x.label, img: x.img, action: () => saveSettings({ desktopIcons: onDesk.concat(x.id) }) })) },
      'sep',
      { label: 'Personalise', icon: 'palette', action: () => openApp('settings', { section: 'personalisation' }) },
      { label: 'Taskbar settings', icon: 'taskbar', action: () => openApp('settings', { section: 'taskbar' }) },
      'sep',
      { label: 'Open Desktop folder', icon: 'folder', action: () => openApp('files', { path: '/Desktop' }) },
      ...(window.LOS_app('terminal') ? [{ label: 'Open in Terminal', icon: 'terminal', action: () => openApp('terminal', { path: '/Desktop' }) }] : []),
    ], at);
  }

  function renderDesktopIcons() {
    const box = $('.desk-icons', root);
    if (!box) return;
    const s = set();
    const top = s.taskbar !== 'classic' && s.topbar ? 34 : 0;
    box.style.top = (top + 10) + 'px';
    box.style.bottom = (s.taskbar === 'classic' ? 58 : 100) + 'px';
    box.hidden = s.deskIcons === false;
    box.dataset.size = s.deskIconSize || 'medium';
    const tileSize = ({ small: 32, medium: 44, large: 60 })[box.dataset.size] || 44;
    box.innerHTML = deskItems().map((it) => '<button class="desk-icon" role="listitem" data-key="desk:' + it.id + '" data-desk="' + it.id + '" title="' + esc(it.label) + '">' +
      '<img src="' + esc(it.img) + '" alt="" draggable="false"><span>' + esc(it.label) + '</span></button>').join('') +
      sortedDeskFiles().map((f) => '<button class="desk-icon desk-file' + (f.pending ? ' pending' : '') + '" role="listitem" data-key="file:' + esc(f.path) + '" data-file="' + esc(f.path) + '" data-type="' + esc(f.type) + '" title="' + esc(f.shown || f.name) + '">' +
        fileTile(f, tileSize, Math.round(tileSize / 4)) + '<span>' + esc(f.shown || f.name) + '</span></button>').join('');
    layoutDeskIcons();
  }

  /**
   * Desktop icons sit on a grid, filled down then across like Explorer. An icon the user dragged keeps its cell
   * (settings deskLayout: { "desk:files" | "file:/Desktop/a.txt": [column, row] }); the rest fill the free cells in
   * order.
   */
  function deskGrid() {
    const box = $('.desk-icons', root);
    const first = box && $('.desk-icon', box);
    if (!first || box.hidden) return null;
    const cw = first.offsetWidth + 6;
    const ch = Math.max(...$$('.desk-icon', box).map((b) => b.offsetHeight)) + 6;
    return { box, cw, ch, rows: Math.max(1, Math.floor((box.clientHeight + 6) / ch)), cols: Math.max(1, Math.floor((window.innerWidth - 20) / cw)) };
  }
  function layoutDeskIcons() {
    const g = deskGrid();
    if (!g) return;
    const saved = set().deskLayout || {};
    const taken = new Set();
    const icons = $$('.desk-icon', g.box);
    const place = (b, c, r) => { b.dataset.col = c; b.dataset.row = r; taken.add(c + ',' + r); b.style.left = c * g.cw + 'px'; b.style.top = r * g.ch + 'px'; };
    const rest = [];
    icons.forEach((b) => {
      const at = saved[b.dataset.key];
      if (Array.isArray(at) && at[0] < g.cols && at[1] < g.rows && !taken.has(at[0] + ',' + at[1])) place(b, at[0], at[1]);
      else rest.push(b);
    });
    let i = 0;
    rest.forEach((b) => {
      while (taken.has(Math.floor(i / g.rows) + ',' + (i % g.rows))) i++;
      place(b, Math.floor(i / g.rows), i % g.rows);
    });
  }
  window.addEventListener('resize', debounce(layoutDeskIcons, 80));

  function freeCell(c, r, taken, g) {
    for (let d = 0; d < g.cols + g.rows; d++) {
      for (let dc = -d; dc <= d; dc++) {
        for (let dr = -d; dr <= d; dr++) {
          if (Math.max(Math.abs(dc), Math.abs(dr)) !== d) continue;
          const x = c + dc; const y = r + dr;
          if (x >= 0 && y >= 0 && x < g.cols && y < g.rows && !taken.has(x + ',' + y)) return [x, y];
        }
      }
    }
    return [c, r];
  }

  /**
   * Dragging icons
   *
   * The selected icons move together, shown as a drag image above the windows. Dropped on a folder they move into
   * it, on the Trash they go to the Trash, on a Files window into the folder under the pointer there; anywhere else
   * on the desktop they take new cells: the same offset for each icon, the nearest free cell where that one is taken.
   */
  let deskDragEnded = 0;

  /** Tells open Files windows to refresh. */
  const filesSync = 'BroadcastChannel' in window ? new BroadcastChannel('liteos-files') : null;
  const filesChanged = () => { if (filesSync) filesSync.postMessage('changed'); };

  /**
   * The drop helper of an app window under the pointer (Files exposes window.__losDropAt), or null. A helper that
   * answers 'take:' to a hover wants the files themselves (the Browser, for a web page): on the drop it is called with
   * the phase 'take' and the paths of the files dragged (folders left out), and nothing is moved.
   */
  function frameDropAt(t) {
    if (!t || t.tagName !== 'IFRAME') return null;
    try { const fn = t.contentWindow && t.contentWindow.__losDropAt; return typeof fn === 'function' ? { frame: t, fn } : null; } catch (e) { return null; }
  }

  /**
   * The app frame under a point while icons are dragged. Frames take no pointer then (see .desk-dragging), so the
   * window under the point is found and its frame is looked for by where it is.
   */
  function frameAt(x, y, t) {
    if (t && t.tagName === 'IFRAME') return t;
    const w = t && t.closest && t.closest('.win');
    if (!w) return null;
    return Array.from(w.querySelectorAll('iframe')).find((f) => {
      const r = f.getBoundingClientRect();
      return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
    }) || null;
  }

  /**
   * Drag desktop icons (see above).
   *
   * An icon still being made has nothing to move yet. The drag image is copies of the icons in a layer above the
   * windows; the icons themselves stay, faded, and both let the pointer through, so what's under the pointer can be
   * found. `inFrame` is { frame, fn, dest } while over a Files window.
   */
  root.addEventListener('pointerdown', (e) => {
    const b = e.button === 0 && e.target.closest && e.target.closest('.desk-icon');
    if (!b || b.classList.contains('pending')) return;
    const g = deskGrid();
    if (!g) return;
    const sx = e.clientX;
    const sy = e.clientY;
    let drag = null;
    let over = null;
    let layer = null;
    let inFrame = null;
    b.setPointerCapture(e.pointerId);
    const leaveFrame = () => { if (inFrame) { try { inFrame.fn(0, 0, 'leave'); } catch (err) { /* frame gone */ } inFrame = null; } };
    const move = (ev) => {
      if (!drag) {
        if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return;
        if (!b.classList.contains('sel')) selectDeskIcon(b);
        drag = deskSel();
        layer = document.createElement('div');
        layer.className = 'desk-drag-layer';
        drag.forEach((x) => {
          const r = x.getBoundingClientRect();
          const c = x.cloneNode(true);
          c.classList.remove('lifted');
          Object.assign(c.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', transform: '' });
          layer.appendChild(c);
        });
        root.appendChild(layer);
        drag.forEach((x) => x.classList.add('lifted'));
        root.classList.add('desk-dragging');
      }
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      layer.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      const t = document.elementFromPoint(ev.clientX, ev.clientY);
      const fr = drag.some((x) => x.dataset.file) ? frameDropAt(frameAt(ev.clientX, ev.clientY, t)) : null;
      if (!fr || (inFrame && fr.frame !== inFrame.frame)) leaveFrame();
      if (fr) {
        const r = fr.frame.getBoundingClientRect();
        let dest = null;
        try { dest = fr.fn(ev.clientX - r.left, ev.clientY - r.top, 'hover'); } catch (err) { dest = null; }
        inFrame = Object.assign(fr, { dest });
      }
      const ic = !fr && t && t.closest && t.closest('.desk-icon');
      const target = ic && !drag.includes(ic) && (ic.dataset.type === 'dir' || ic.dataset.desk === 'trash') && drag.some((x) => x.dataset.file) ? ic : null;
      if (target !== over) { if (over) over.classList.remove('drop'); over = target; if (over) over.classList.add('drop'); }
    };
    const up = async (ev) => {
      b.removeEventListener('pointermove', move);
      b.removeEventListener('pointerup', up);
      b.removeEventListener('pointercancel', up);
      if (!drag) return;
      deskDragEnded = Date.now();
      root.classList.remove('desk-dragging');
      if (layer) layer.remove();
      drag.forEach((x) => { x.classList.remove('lifted'); x.style.transform = ''; });
      if (over) over.classList.remove('drop');
      const files = drag.filter((x) => x.dataset.file).map((x) => x.dataset.file);
      if (inFrame) {
        const dest = ev.type === 'pointercancel' ? null : inFrame.dest;
        if (dest === 'take:') {
          const r = inFrame.frame.getBoundingClientRect();
          const plain = drag.filter((x) => x.dataset.file && x.dataset.type !== 'dir').map((x) => x.dataset.file);
          try { inFrame.fn(ev.clientX - r.left, ev.clientY - r.top, 'take', plain); } catch (err) { /* frame gone */ }
          inFrame = null;
          return;
        }
        leaveFrame();
        if (dest === 'trash:') { await trashDeskFiles(drag); filesChanged(); }
        else if (dest && dest !== '/Desktop') {
          try { await api('fs.move', { paths: files, dest }); filesChanged(); }
          catch (err) { notify(err.message, { type: 'error', title: 'Couldn’t move' }); }
        }
        return;
      }
      if (over && over.dataset.desk === 'trash') { await trashDeskFiles(drag); filesChanged(); return; }
      if (over) {
        try { await api('fs.move', { paths: files, dest: over.dataset.file }); filesChanged(); }
        catch (err) { notify(err.message, { type: 'error', title: 'Couldn’t move' }); }
        return;
      }
      if (ev.type === 'pointercancel') return;
      const dc = Math.round((ev.clientX - sx) / g.cw);
      const dr = Math.round((ev.clientY - sy) / g.ch);
      if (!dc && !dr) return;
      const taken = new Set($$('.desk-icon', g.box).filter((x) => !drag.includes(x)).map((x) => x.dataset.col + ',' + x.dataset.row));
      const layout = {};
      $$('.desk-icon', g.box).forEach((x) => { if (!drag.includes(x)) layout[x.dataset.key] = [+x.dataset.col, +x.dataset.row]; });
      drag.forEach((x) => {
        const c = Math.max(0, Math.min(g.cols - 1, +x.dataset.col + dc));
        const r = Math.max(0, Math.min(g.rows - 1, +x.dataset.row + dr));
        const at = freeCell(c, r, taken, g);
        taken.add(at[0] + ',' + at[1]);
        layout[x.dataset.key] = at;
      });
      S.settings = Object.assign({}, set(), { deskLayout: layout });
      layoutDeskIcons();
      saveSettings({ deskLayout: layout });
    };
    b.addEventListener('pointermove', move);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
  });

  /**
   * Dropping from Files
   *
   * Items dragged out of a Files window (their paths travel in the drag data) can be dropped on the desktop: on a
   * folder or the Trash icon, or on empty desktop, where they move to the Desktop folder and land where they were
   * dropped, each in the free cell nearest to where it was dropped. Ctrl copies instead of moving, as in Files.
   */
  const DND = 'application/x-liteos-paths';
  const hasPaths = (e) => Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes(DND);
  const onDesktop = (t) => !!(t && t.closest && t.closest('.wall, .desk-icons'));
  let dndOver = null;
  const dndTarget = (t) => { const ic = t.closest && t.closest('.desk-icon'); return ic && (ic.dataset.type === 'dir' || ic.dataset.desk === 'trash') ? ic : null; };
  const dndMark = (ic) => { if (ic !== dndOver) { if (dndOver) dndOver.classList.remove('drop'); dndOver = ic; if (ic) ic.classList.add('drop'); } };
  root.addEventListener('dragover', (e) => {
    if (!hasPaths(e) || !onDesktop(e.target)) { dndMark(null); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move';
    dndMark(dndTarget(e.target));
  });
  root.addEventListener('dragleave', (e) => { if (!e.relatedTarget || !root.contains(e.relatedTarget)) dndMark(null); });
  root.addEventListener('drop', async (e) => {
    if (!hasPaths(e) || !onDesktop(e.target)) return;
    e.preventDefault();
    const target = dndTarget(e.target);
    dndMark(null);
    let paths = [];
    try { paths = JSON.parse(e.dataTransfer.getData(DND) || '[]'); } catch (err) { paths = []; }
    paths = paths.filter((x) => typeof x === 'string' && x.startsWith('/'));
    if (!paths.length) return;
    const copy = e.ctrlKey;
    const done = (n, where) => notify((copy ? 'Copied ' : 'Moved ') + n + (n === 1 ? ' item' : ' items') + ' to ' + where + '.', { type: 'success', title: copy ? 'Items copied' : 'Items moved' });
    try {
      if (target && target.dataset.desk === 'trash') {
        await api('fs.delete', { paths });
        notify('You can restore ' + (paths.length === 1 ? 'it' : 'them') + ' from the Trash if you need ' + (paths.length === 1 ? 'it' : 'them') + '.', { type: 'success', title: 'Moved to Trash' });
      } else if (target) {
        const dest = target.dataset.file;
        const list = paths.filter((x) => x !== dest && parent(x) !== dest);
        if (!list.length) return;
        await api(copy ? 'fs.copy' : 'fs.move', { paths: list, dest });
        done(list.length, baseName(dest));
      } else {
        const list = paths.filter((x) => parent(x) !== '/Desktop' || copy);
        if (!list.length) return;
        const g = deskGrid();
        if (g) {
          const br = g.box.getBoundingClientRect();
          const c0 = Math.max(0, Math.min(g.cols - 1, Math.floor((e.clientX - br.left) / g.cw)));
          const r0 = Math.max(0, Math.min(g.rows - 1, Math.floor((e.clientY - br.top) / g.ch)));
          const layout = {};
          $$('.desk-icon', g.box).forEach((x) => { layout[x.dataset.key] = [+x.dataset.col, +x.dataset.row]; });
          const taken = new Set(Object.values(layout).map((v) => v[0] + ',' + v[1]));
          list.forEach((x, i) => {
            const at = freeCell(c0, Math.min(g.rows - 1, r0 + i), taken, g);
            taken.add(at[0] + ',' + at[1]);
            layout['file:/Desktop/' + baseName(x)] = at;
          });
          S.settings = Object.assign({}, set(), { deskLayout: layout });
          saveSettings({ deskLayout: layout });
        }
        await api(copy ? 'fs.copy' : 'fs.move', { paths: list, dest: '/Desktop' });
      }
      filesChanged();
    } catch (err) { notify(err.message, { type: 'error', title: copy ? 'Couldn’t copy' : 'Couldn’t move' }); }
  });

  function selectDeskIcon(btn) {
    $$('.desk-icon.sel', root).forEach((b) => b.classList.remove('sel'));
    if (btn) { btn.classList.add('sel'); btn.focus({ preventScroll: true }); }
    deskAnchor = btn;
  }
  let deskAnchor = null;
  const deskSel = () => $$('.desk-icon.sel', root);

  /**
   * Several icons can be selected: Ctrl+click adds or removes one, Shift+click takes the run from the last one
   * clicked, and dragging on empty desktop draws a selection rectangle.
   */
  function deskClickSelect(b, e) {
    const all = $$('.desk-icon', root);
    if (e.shiftKey && deskAnchor && all.includes(deskAnchor)) {
      const [i, j] = [all.indexOf(deskAnchor), all.indexOf(b)].sort((x, y) => x - y);
      if (!(e.ctrlKey || e.metaKey)) all.forEach((x) => x.classList.remove('sel'));
      all.slice(i, j + 1).forEach((x) => x.classList.add('sel'));
      b.focus({ preventScroll: true });
    } else if (e.ctrlKey || e.metaKey) {
      b.classList.toggle('sel');
      b.focus({ preventScroll: true });
      deskAnchor = b;
    } else selectDeskIcon(b);
  }

  /** Move the selected files to the Trash (the shortcuts aren't files, so they stay). */
  async function trashDeskFiles(btns) {
    const paths = btns.filter((b) => b.dataset.file).map((b) => b.dataset.file);
    if (!paths.length) return;
    try {
      await api('fs.delete', { paths });
      notify('You can restore ' + (paths.length === 1 ? 'it' : 'them') + ' from the Trash if you need ' + (paths.length === 1 ? 'it' : 'them') + '.', { type: 'success', title: paths.length === 1 ? 'Moved to Trash' : paths.length + ' items moved to Trash' });
    } catch (e) { notify(e.message, { type: 'error', title: 'Couldn’t move to Trash' }); }
  }

  /**
   * The selection rectangle: drawn from a press on empty desktop; it selects every icon it touches (Ctrl keeps
   * what was already selected). The click that ends the drag must not clear the selection again.
   */
  let deskMarqueeEnded = 0;
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !(e.target.classList.contains('wall') || e.target.classList.contains('desk-icons'))) return;
    const box = $('.desk-icons', root);
    if (!box || box.hidden) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const keep = e.ctrlKey || e.metaKey ? new Set(deskSel()) : new Set();
    const icons = $$('.desk-icon', root).map((b) => [b, b.getBoundingClientRect()]);
    let mq = null;
    const target = e.target;
    target.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (!mq && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 4) return;
      if (!mq) { mq = document.createElement('div'); mq.className = 'desk-marquee'; root.appendChild(mq); closePops(); hideMenu(); }
      const x = Math.min(sx, ev.clientX);
      const y = Math.min(sy, ev.clientY);
      const w = Math.abs(ev.clientX - sx);
      const h = Math.abs(ev.clientY - sy);
      Object.assign(mq.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
      icons.forEach(([b, r]) => {
        const hit = r.left < x + w && r.right > x && r.top < y + h && r.bottom > y;
        b.classList.toggle('sel', keep.has(b) || hit);
      });
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      if (mq) {
        mq.remove();
        deskMarqueeEnded = Date.now();
        const sel = deskSel();
        deskAnchor = sel[0] || null;
        if (sel.length) sel[sel.length - 1].focus({ preventScroll: true });
      }
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  });

  function openDeskIcon(btn) {
    if (btn.classList.contains('pending')) return;
    if (btn.dataset.file) { selectDeskIcon(null); openFile(btn.dataset.file, btn.dataset.type === 'dir'); return; }
    const it = deskItems().find((x) => x.id === btn.dataset.desk);
    if (it) { selectDeskIcon(null); it.open(); }
  }

  /** A desktop file's menu. Archives are unpacked and made by Archives, in the browser, as from Files. */
  function deskFileMenu(btn, at) {
    selectDeskIcon(btn);
    const path = btn.dataset.file;
    showMenu([
      { label: 'Open', icon: 'forward', action: () => openDeskIcon(btn) },
      ...(btn.dataset.type !== 'dir' && window.LOS_editsPicture(path) ? [{ label: 'Edit', icon: 'pen', action: () => openApp('photos', { path }) }] : []),
      ...(window.LOS_opensWithCode(path, btn.dataset.type === 'dir') ? [{ label: 'Open with Code', icon: 'code', action: () => openApp('code', btn.dataset.type === 'dir' ? { folder: path } : { path }) }] : []),
      ...(btn.dataset.type === 'dir' && window.LOS_app('terminal') ? [{ label: 'Open in Terminal', icon: 'terminal', action: () => openApp('terminal', { path }) }] : []),
      { label: 'Show in Files', icon: 'folder', action: () => openApp('files', { path: '/Desktop', select: path }) },
      'sep',
      ...(btn.dataset.type !== 'dir' && /\.(zip|tar|tgz|gz|7z|rar)$/i.test(path) ? [
        { label: 'Extract Here', icon: 'archive', action: () => openApp('archives', { path, extract: 'here' }) },
        { label: 'Extract To…', icon: 'archive', action: () => openApp('archives', { path, extract: 'to' }) },
      ] : []),
      { label: 'Compress to ZIP', icon: 'archive', action: () => openApp('archives', { compress: path }) },
      'sep',
      { label: 'Rename', icon: 'rename', key: 'F2', action: () => deskRename(btn) },
      { label: 'Move to Trash', icon: 'trash', danger: true, action: async () => {
        try { await api('fs.delete', { paths: [path] }); notify('You can restore it from the Trash if you need it.', { type: 'success', title: 'Moved to Trash' }); }
        catch (e) { notify(e.message, { type: 'error', title: 'Couldn’t move to Trash' }); }
      } },
    ], at);
  }

  function deskIconMenu(btn, at) {
    const sel = deskSel();
    if (sel.length > 1 && sel.includes(btn)) {
      const files = sel.filter((b) => b.dataset.file);
      showMenu([
        { label: 'Open ' + sel.length + ' items', icon: 'forward', action: () => sel.forEach(openDeskIcon) },
        { label: 'Compress ' + files.length + ' items to ZIP', icon: 'archive', disabled: files.length < 2, action: () => openApp('archives', { compress: files.map((b) => b.dataset.file).join(String.fromCharCode(10)) }) },
        'sep',
        { label: files.length === sel.length ? 'Move to Trash' : 'Move ' + files.length + ' files to Trash', icon: 'trash', danger: true, disabled: !files.length, action: () => trashDeskFiles(files) },
      ], at);
      return;
    }
    if (btn.dataset.file) { deskFileMenu(btn, at); return; }
    selectDeskIcon(btn);
    const id = btn.dataset.desk;
    const items = [{ label: 'Open', icon: 'forward', action: () => openDeskIcon(btn) }];
    if (id === 'trash') items.push({ label: 'Empty Trash', icon: 'trash', danger: true, action: async () => {
      const ok = await confirmDialog({ title: 'Empty the Trash?', message: 'Everything in the Trash will be deleted. This can’t be undone.', okLabel: 'Empty Trash', danger: true });
      if (!ok) return;
      try { await api('trash.purge', { ids: [] }); notify('Everything in the Trash was permanently deleted.', { type: 'success', title: 'Trash emptied' }); } catch (e) { notify(e.message, { type: 'error', title: 'Couldn’t empty Trash' }); }
    } });
    items.push('sep',
      { label: 'Remove from desktop', icon: 'x', action: () => saveSettings({ desktopIcons: (set().desktopIcons || []).filter((x) => x !== id) }) },
      { label: 'Desktop icon settings', icon: 'settings', action: () => openApp('settings', { section: 'personalisation', focus: 'desktop' }) });
    showMenu(items, at);
  }

  root.addEventListener('click', (e) => {
    const b = e.target.closest('.desk-icon');
    if (b) { if (Date.now() - deskDragEnded > 300) deskClickSelect(b, e); }
    else if (e.target.classList.contains('wall') || e.target.classList.contains('desk-icons')) {
      if (Date.now() - deskMarqueeEnded > 300) selectDeskIcon(null);
      blurWindows();
    }
  });
  root.addEventListener('dblclick', (e) => { const b = e.target.closest('.desk-icon'); if (b) openDeskIcon(b); });
  root.addEventListener('keydown', (e) => {
    const b = e.target.closest && e.target.closest('.desk-icon');
    if (!b) return;
    if (e.key === 'Enter') { e.preventDefault(); (deskSel().length ? deskSel() : [b]).forEach(openDeskIcon); }
    if (e.key === 'Delete') { e.preventDefault(); trashDeskFiles(deskSel()); }
    if (e.key === 'F2' && b.dataset.file) { e.preventDefault(); deskRename(b); }
    if (e.key === 'Escape') selectDeskIcon(null);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); $$('.desk-icon', root).forEach((x) => x.classList.add('sel')); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const all = $$('.desk-icon', root);
      const next = all[all.indexOf(b) + (e.key === 'ArrowDown' ? 1 : -1)];
      if (next) selectDeskIcon(next);
    }
  });

  /**
   * Bars
   *
   * The dock, classic taskbar and top bar, and the taskbar's overflow arrows.
   */
  function dockApps() {
    const pinned = (set().pinned || []).filter((id) => window.LOS_app(id));
    const running = [...new Set([...wins.values()].map((w) => w.app.id))];

    /** A window of an app the account no longer has (uninstalled from the Store) stays on the bar until it closes. */
    const appOf = (id) => window.LOS_app(id) || [...wins.values()].find((w) => w.app.id === id).app;
    return pinned.concat(running.filter((id) => !pinned.includes(id))).map(appOf);
  }

  /**
   * Draw the dock or the classic taskbar (and the top bar). On the taskbar, the apps take the room the launcher, tray
   * and clock leave; when they don't fit, the strip scrolls (tbStrip). The bar is redrawn on every focus change, so
   * the strip stays where it was, and tbStrip runs after the clock has its text: that sets how much room the apps get.
   */
  function renderBars() {
    tasksChanged();
    const bars = $('#bars', root);
    if (!bars) return;
    const s = set();
    const focused = wins.get(focusedId);
    const fApp = focused && !focused.min ? focused.app.id : null;
    const runningIds = new Set([...wins.values()].map((w) => w.app.id));
    const apps = dockApps();
    let html = '';
    if (s.taskbar !== 'classic') {
      if (s.topbar) {
        const fw = focused && !focused.min ? focused : null;
        html += topbarHtml({ launcher: true, desktop: true, app: fw ? fw.app.name : 'Desktop', menus: fw ? windowMenus(fw) : desktopMenus() });
      }
      const sz = parseInt(getComputedStyle(root).getPropertyValue('--dock-size'), 10) || 44;
      html += '<div class="dock-wrap' + (s.autohide ? ' hide' : '') + '"><div class="dock glass">' +
        '<button class="dock-btn launcher-btn' + (UI.pop === 'launcher' ? ' open' : '') + '" data-act="launcher" aria-label="Open launcher"><span class="tile" style="background:linear-gradient(180deg,#4D8BEA,#2F6FD6)"><img src="assets/img/kite-white.svg" alt="" style="width:58%;height:58%"></span>' +
        (s.labels ? '<span class="lbl">Apps</span>' : '') + '<span class="dot"></span><span class="dock-tip">Launcher</span></button><span class="dock-sep"></span>' +
        apps.map((a) => '<button class="dock-btn' + (runningIds.has(a.id) ? ' running' : '') + '" data-app="' + a.id + '" aria-label="' + esc(a.name) + '">' +
          '<img class="tile appicon" src="' + a.img + '" alt="" draggable="false">' + (s.labels ? '<span class="lbl">' + esc(a.name) + '</span>' : '') +
          '<span class="dot"></span><span class="dock-tip">' + esc(a.name) + '</span></button>').join('') +
        '<span class="dock-sep"></span><button class="dock-btn" data-act="trash" aria-label="Trash"><img class="tile appicon" src="' + window.LOS_appIconUrl('trash') + '" alt="" draggable="false">' +
        (s.labels ? '<span class="lbl">Trash</span>' : '') + '<span class="dot"></span><span class="dock-tip">Trash</span></button></div></div>' +
        (s.autohide ? '<div class="dock-hotzone"></div>' : '');
    } else {
      html += '<div class="taskbar glass' + (s.autohide ? ' hide' : '') + '">' +
        '<button class="start' + (UI.pop === 'launcher' ? ' open' : '') + '" data-act="launcher" aria-label="Open launcher" title="Launcher"><span class="tile"><img src="assets/img/kite-white.svg" alt=""></span></button>' +
        '<div class="tb-apps"><button class="tb-scroll prev" data-act="tb-prev" aria-label="Earlier apps" tabindex="-1">' + ICON('back', 14) + '</button>' +
        '<div class="apps">' + apps.map((a) => '<button class="tb-btn' + (runningIds.has(a.id) ? ' running' : '') + (fApp === a.id ? ' focused' : '') + '" data-app="' + a.id + '"' + (runningIds.has(a.id) ? '' : ' title="' + esc(a.name) + '"') + ' aria-label="' + esc(a.name) + '">' +
          '<img class="tile appicon" src="' + a.img + '" alt="" draggable="false"><span class="bar"></span></button>').join('') + '</div>' +
        '<button class="tb-scroll next" data-act="tb-next" aria-label="More apps" tabindex="-1">' + ICON('forward', 14) + '</button></div>' +
        '<div class="tray">' + trayGroup('tb-group tray-grp') +
        alarmButton() +
        '<button class="clock' + (UI.pop === 'clock' ? ' open' : '') + '" data-act="clock" aria-label="Notifications and calendar"><b data-clock="t"></b><span data-clock="ds"></span><span class="tb-badge" data-badge hidden></span></button>' +
        '<button class="peek" data-act="peek" title="Show desktop" aria-label="Show desktop"></button></div></div>' +
        (s.autohide ? '<div class="dock-hotzone"></div>' : '');
    }
    const oldStrip = $('.taskbar .apps', bars);
    const keepScroll = oldStrip ? oldStrip.scrollLeft : 0;
    bars.innerHTML = html;
    tickClock(bars);
    noteBadge();
    fitChip();
    tbStrip(keepScroll);
    updateImmersive();
    if (s.autohide) {
      const zone = $('.dock-hotzone', bars);
      const bar = $('.dock-wrap, .taskbar', bars);
      const show = () => bar.classList.remove('hide');
      const hide = () => { if (!UI.pop) bar.classList.add('hide'); };
      zone.addEventListener('mouseenter', show);
      bar.addEventListener('mouseleave', hide);
      bar.addEventListener('mouseenter', show);
    }
  }

  let tbObserver = null;

  /**
   * The classic taskbar's app strip, when its apps overflow: arrows at its ends (only where there's more to see), the
   * mouse wheel scrolls it sideways, and the focused app is kept in view. The arrows are set first: showing them
   * narrows the strip.
   */
  function tbStrip(scroll) {
    if (tbObserver) { tbObserver.disconnect(); tbObserver = null; }
    const wrap = $('#bars .taskbar .tb-apps', root);
    if (!wrap) return;
    const strip = $('.apps', wrap);
    const sync = () => {
      const max = strip.scrollWidth - strip.clientWidth;
      wrap.classList.toggle('overflow', max > 1);
      wrap.classList.toggle('can-prev', strip.scrollLeft > 1);
      wrap.classList.toggle('can-next', strip.scrollLeft < max - 1);
    };
    strip.scrollLeft = scroll || 0;
    sync();
    const f = $('.tb-btn.focused', strip);
    if (f) {
      const s = strip.getBoundingClientRect();
      const b = f.getBoundingClientRect();
      if (b.left < s.left) strip.scrollLeft -= s.left - b.left;
      else if (b.right > s.right) strip.scrollLeft += b.right - s.right;
    }
    strip.addEventListener('scroll', sync, { passive: true });
    strip.addEventListener('wheel', (e) => {
      if (strip.scrollWidth <= strip.clientWidth) return;
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!d) return;
      e.preventDefault();
      strip.scrollLeft += d;
    }, { passive: false });
    if ('ResizeObserver' in window) { tbObserver = new ResizeObserver(sync); tbObserver.observe(strip); }
    sync();
  }
  function tbPage(dir) {
    const strip = $('#bars .taskbar .apps', root);
    if (strip) strip.scrollBy({ left: dir * Math.max(44, strip.clientWidth - 44), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  /**
   * Popovers
   *
   * Opening popups, kept notifications, the calendar and what is playing.
   */
  function togglePop(name) {
    UI.pop = UI.pop === name ? null : name;
    UI.lsQuery = '';
    UI.lsView = 'home';
    renderPop();
    syncBarState();
    if (UI.pop === 'launcher') {
      api('fs.recent').then((r) => { UI.recent = r; if (UI.pop === 'launcher' && !UI.lsQuery) renderLauncherBody(); }).catch(() => {});
    }
    if (UI.pop === 'cal' || UI.pop === 'clock') { const t = new Date(); UI.calMonth = new Date(t.getFullYear(), t.getMonth(), 1); UI.calSel = t; loadCalEvents(); }
    if (UI.pop === 'notes' || UI.pop === 'clock') { NOTES.forEach((n) => { n.read = true; }); noteBadge(); }
    if (UI.pop === 'media') UI.mediaPage = 0;
    if (UI.pop === 'qs') {
      api('fs.usage').then((u) => { UI.usage = u; if (UI.pop === 'qs') renderPop(); }).catch(() => {});
      if (devHas('bluetooth')) DEV.ll.bluetooth.state().then((b) => { DEV.bt = b; if (UI.pop === 'qs') renderPop(); }).catch(() => {});
    }
  }

  function closePops() {
    if (!UI.pop) return;
    UI.pop = null;
    renderPop();
    syncBarState();
  }

  /** Reflect which popover is open on the bar buttons without redrawing the bars. */
  function syncBarState() {
    $$('#bars [data-act=launcher]', root).forEach((b) => b.classList.toggle('open', UI.pop === 'launcher'));
    ['qs', 'cal', 'notes', 'clock', 'media'].forEach((k) => $$('#bars [data-act=' + k + ']', root).forEach((b) => b.classList.toggle('open', UI.pop === k)));
    root.classList.toggle('pop-open', !!UI.pop);
    if (!UI.pop) { const bar = $('#bars .dock-wrap, #bars .taskbar', root); if (bar && set().autohide && !bar.matches(':hover')) bar.classList.add('hide'); }
  }

  function popPosition(kind) {
    const s = set();
    const floating = s.taskbar !== 'classic';
    const dockH = parseInt(getComputedStyle(root).getPropertyValue('--dock-size'), 10) + (s.labels ? 40 : 28) + 24;
    if (kind === 'launcher') {
      if (floating) return 'left:0;right:0;margin:0 auto;bottom:' + dockH + 'px';
      return 'left:8px;bottom:58px';
    }
    if (kind === 'media' && floating && s.topbar) return 'left:calc(50% - 170px);top:42px';
    if (floating) return s.topbar ? 'right:10px;top:42px' : 'right:10px;bottom:' + dockH + 'px';
    return 'right:10px;bottom:58px';
  }

  /**
   * Draws the open popup. Redrawing the one already on screen (a quick-settings toggle, the storage figure arriving)
   * must not replay its slide-in, or pressing a tile makes the panel blink: a redraw while it is still sliding in
   * carries on from the same point, one after that has no animation. Focus stays on the same control. A stack of
   * cards animates each card, not the stack (os.css), so the running animation is looked for inside it too.
   */
  function renderPop() {
    const pops = $('#pops', root);
    const prev = UI.pop && UI.drawnPop === UI.pop && pops ? pops.querySelector('.pop:not(.closing)') : null;
    const running = prev && prev.getAnimations ? prev.getAnimations({ subtree: true }).find((x) => x.playState === 'running') : null;
    const elapsed = running ? Number(running.currentTime) || 0 : null;
    const act = prev && document.activeElement && pops.contains(document.activeElement) ? document.activeElement.dataset.act : null;
    drawPop();
    UI.drawnPop = UI.pop;
    if (!prev) return;
    const pop = pops.querySelector('.pop:not(.closing)');
    if (pop) {
      if (elapsed != null) [pop].concat([...pop.querySelectorAll('.pcard')]).forEach((x) => { x.style.animationDelay = -elapsed + 'ms'; });
      else pop.classList.add('still');
    }
    const back = act && pops.querySelector('[data-act="' + act + '"]');
    if (back) back.focus({ preventScroll: true });
  }

  /**
   * drawPop
   *
   * A closing popup is removed when its animation ends, or after a moment when animations are off. A popup redrawn in
   * place is marked still (no second slide-in): it still slides away when it closes. The volume popup drops down from
   * the top bar and rises from the taskbar's tray. The network popup shows the device's network, read only: joining
   * and switching networks stay in LiteLink. The classic launcher is Windows 10 style: a rail, every app A to Z, then
   * Popular and Recent; the right edge resizes it. In Quick settings, the device's Bluetooth tile (LiteLink only)
   * turns it on and off, and its chevron opens its page in Settings; its media cards show only with the classic
   * taskbar, as the top bar has its own chip.
   */
  function drawPop() {
    const pops = $('#pops', root);
    if (!pops) return;
    if (!UI.pop) {
      const open = pops.querySelector('.pop:not(.closing)');
      if (!open) { pops.innerHTML = ''; return; }
      open.classList.remove('still');
      [open].concat([...open.querySelectorAll('.pcard')]).forEach((x) => { x.style.animationDelay = ''; });
      open.classList.add('closing');
      const done = () => { if (!UI.pop && open.isConnected) pops.innerHTML = ''; };
      open.addEventListener('animationend', done, { once: true });
      setTimeout(done, 320);
      return;
    }
    if (UI.pop === 'vol') {
      const a = UI.anchor || { right: window.innerWidth - 200, bottom: 34 };
      const below = a.bottom < window.innerHeight / 2;
      const left = Math.max(8, Math.min(window.innerWidth - 268, (a.left || 0) - 110));
      pops.innerHTML = '<div class="pop volpop' + (below ? ' from-top' : '') + '" style="' + (below ? 'top:' + (a.bottom + 8) : 'bottom:' + (window.innerHeight - a.top + 8)) + 'px;left:' + left + 'px" role="dialog" aria-label="Volume">' +
        '<div class="qlabel">Volume</div>' + volumeRow() + '<small class="vol-hint">' +
        (devAudio() ? esc(devAudio().output ? devAudio().output.name : 'This device') : 'Sound from LiteOS apps') + '</small></div>';
      return;
    }
    if (UI.pop === 'net') {
      const a = UI.anchor || { right: window.innerWidth - 200, bottom: 34 };
      const below = a.bottom < window.innerHeight / 2;
      const left = Math.max(8, Math.min(window.innerWidth - 288, (a.left || 0) - 130));
      const n = DEV.net || {};
      const row = (k, v) => (v ? '<div class="net-row"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>' : '');
      pops.innerHTML = '<div class="pop volpop netpop' + (below ? ' from-top' : '') + '" style="' + (below ? 'top:' + (a.bottom + 8) : 'bottom:' + (window.innerHeight - a.top + 8)) + 'px;left:' + left + 'px" role="dialog" aria-label="Network">' +
        '<div class="net-head">' + netIcon(20) + '<span><b>' + esc(netLabel()) + '</b>' + (n.connected && n.ip ? '<small>' + esc(n.ip) + '</small>' : '') + '</span></div>' +
        (n.connected ? row('Gateway', n.gateway) + row('DNS', n.dns) : '') +
        (n.vpn || []).filter((v) => v.active).map((v) => row('VPN', v.name)).join('') +
        '<button class="btn net-more" data-act="net-settings">Network settings</button></div>';
      return;
    }
    if (UI.pop === 'notes' || UI.pop === 'cal' || UI.pop === 'clock' || UI.pop === 'media') {
      const pos = popPosition(UI.pop);
      const label = ({ notes: 'Notifications', cal: 'Calendar', clock: 'Notifications and calendar', media: 'What is playing' })[UI.pop];
      const cards = UI.pop === 'notes' ? notesCard() : UI.pop === 'cal' ? calCard() : UI.pop === 'media' ? mediaCards() : notesCard() + calCard();
      pops.innerHTML = '<div class="pop stack ' + UI.pop + '-pop' + (pos.includes('top:') ? ' from-top' : '') + '" style="' + pos + '" role="dialog" aria-label="' + label + '">' + cards + '</div>';
      return;
    }
    if (UI.pop === 'launcher') {
      const u = S.user;
      const classic = isClassicLauncher();
      const search = '<label class="ls-search">' + ICON('search', 16) + '<input type="text" placeholder="Search apps and files" aria-label="Search apps and files" value="' + esc(UI.lsQuery) + '"></label>';
      if (classic) {
        pops.innerHTML = '<div class="pop launcher classic" style="' + popPosition('launcher') + ';width:' + launcherWidth() + 'px" role="dialog" aria-label="Launcher">' +
          '<nav class="lc-rail" aria-label="Places">' +
            '<button class="ibtn" data-act="lc-account" title="' + esc(u.name) + '" aria-label="Your account">' + avatar(u, 28) + '</button><span class="lc-sp"></span>' +
            '<button class="ibtn" data-act="lc-docs" title="Documents" aria-label="Documents">' + window.LOS_sysIconImg('place.documents', 20, { cls: 'ico' }) + '</button>' +
            '<button class="ibtn" data-act="lc-pics" title="Pictures" aria-label="Pictures">' + window.LOS_sysIconImg('place.pictures', 20, { cls: 'ico' }) + '</button>' +
            '<button class="ibtn" data-act="open-settings" title="Settings" aria-label="Settings">' + ICON('settings', 18) + '</button>' +
            '<button class="ibtn" data-act="power" title="Power" aria-label="Power options">' + ICON('power', 18) + '</button></nav>' +
          '<div class="lc-list">' + search + '<div class="ls-body"></div></div>' +
          '<div class="lc-side"></div>' +
          '<div class="lc-size" title="Drag to resize" aria-hidden="true"></div></div>';
        wireClassicLauncher($('.pop.launcher', pops));
      } else {
        pops.innerHTML = '<div class="pop launcher" style="' + popPosition('launcher') + '" role="dialog" aria-label="Launcher">' + search +
          '<div class="ls-body"></div>' +
          '<div class="ls-foot">' + avatar(u, 34) + '<span class="who"><b>' + esc(u.name) + '</b><small>' + (({ admin: 'Administrator', local: 'Local account', guest: 'Guest' })[u.role] || 'Standard user') + '</small></span>' +
          '<button class="ibtn" data-act="open-settings" title="Settings" aria-label="Settings">' + ICON('settings', 18) + '</button>' +
          (canLock() ? '<button class="ibtn" data-act="lock" title="Lock" aria-label="Lock">' + ICON('lock', 18) + '</button>' : '') +
          '<button class="ibtn" data-act="signout" title="Sign out" aria-label="Sign out">' + ICON('power', 18) + '</button></div></div>';
      }
      const input = $('.ls-search input', pops);
      input.addEventListener('input', () => { UI.lsQuery = input.value; launcherSearch(); });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { const first = $('.ls-body [data-app], .ls-body [data-file]', pops); if (first) first.click(); }
        if (e.key === 'Escape') closePops();
      });
      renderLauncherBody();
      setTimeout(() => input.focus({ preventScroll: true }), 10);
    } else {
      const s = set();
      const u = S.user;
      const usage = UI.usage;
      const pct = usage ? Math.min(100, Math.round((usage.used / usage.quota) * 100)) : 0;
      pops.innerHTML = '<div class="pop stack qs-pop' + (popPosition('qs').includes('top:') ? ' from-top' : '') + '" style="' + popPosition('qs') + '" role="dialog" aria-label="Quick settings">' +
        (s.taskbar === 'classic' ? mediaCards(true) : '') + '<div class="pcard qs w11">' +
        qPages([
          qTile('q-theme', effectiveTheme() === 'dark', 'qs-dark', 'Dark mode'),
          qTile('q-night', s.nightLight, 'qs-night', 'Night light'),
          canFullScreen() ? qTile('q-full', !!document.fullscreenElement, 'qs-full', 'Full screen', document.fullscreenElement ? 'Leave full screen' : 'Full screen') : '',
          qTile('q-dnd', s.dnd, 'qs-focus', 'Focus', 'Do not disturb'),
          qTile('q-taskbar', s.taskbar === 'classic', 'qs-taskbar', 'Classic taskbar'),
          qTile('q-glass', s.transparency !== false, 'qs-glass', 'Transparency'),
          qTile('q-a11y', s.textSize && s.textSize !== 'default', 'qs-access', 'Accessibility', 'Larger text', 'q-a11y-more'),
          devHas('bluetooth') && DEV.bt && DEV.bt.present ? qTile('q-bt', DEV.bt.powered, 'qs-bluetooth', 'Bluetooth', 'Bluetooth', 'q-bt-more') : '',
        ]) +
        '<div class="qsliders">' + sliderRow('brightness') + sliderRow('volume') + '</div>' +
        '<div class="qfoot">' + avatar(u, 30) + '<span class="meta"><b>' + esc(u.name) + '</b><small>' + (usage ? fmtSize(usage.used) + ' of ' + fmtSize(usage.quota) : u.role === 'guest' ? 'Guest' : 'Storage…') + '</small>' +
        '<span class="meter"><i style="width:' + pct + '%"></i></span></span>' +
        '<button class="ibtn" data-act="open-settings" title="Settings" aria-label="Settings">' + ICON('settings', 17) + '</button>' +
        (canLock() ? '<button class="ibtn" data-act="lock" title="Lock" aria-label="Lock">' + ICON('lock', 17) + '</button>' : '') +
        '<button class="ibtn" data-act="power" title="Power" aria-label="Power options">' + ICON('power', 17) + '</button></div></div></div>';
      wireQPages();
    }
  }

  /**
   * Notifications kept, the calendar flyout, what is playing
   *
   * Every notification is kept here (the newest first, up to 50) and listed under the clock, or the bell in the top
   * bar, grouped by app; the count of those not seen yet shows on that button. The calendar flyout is the month with
   * the chosen day's events, read from the calendars in /Calendar (the Calendar app's .ics files). What each window
   * plays is told by the SDK (its media elements and media session): the newest shows in the middle of the top bar
   * and on top of Quick settings, every one in the media flyout; one starting pauses the others.
   */
  const NOTES = [];
  let noteSeq = 0;
  function keepNote(n) {
    n.id = ++noteSeq;
    n.time = new Date();
    n.read = UI.pop === 'notes' || UI.pop === 'clock';
    NOTES.unshift(n);
    if (NOTES.length > 50) NOTES.length = 50;
    noteBadge();
    if (UI.pop === 'notes' || UI.pop === 'clock') renderPop();
  }
  function noteBadge() {
    const n = NOTES.filter((x) => !x.read).length;
    $$('[data-badge]', root).forEach((b) => { b.textContent = n > 9 ? '9+' : String(n); b.hidden = !n; });
  }
  function notesCard() {
    const groups = [];
    NOTES.forEach((n) => { let g = groups.find((x) => x.key === (n.app || n.name)); if (!g) { g = { key: n.app || n.name, name: n.name, icon: n.icon, items: [] }; groups.push(g); } g.items.push(n); });
    const body = groups.length ? groups.map((g) => '<div class="nc-group"><div class="nc-app"><img src="' + esc(g.icon) + '" alt="">' + esc(g.name) + '</div>' +
      g.items.map((n) => '<div class="nc-item' + (n.type === 'error' ? ' err' : '') + '"><button class="nc-main" data-act="n-open" data-id="' + n.id + '"' + (n.open ? '' : ' disabled') + '>' +
        '<small>' + esc(timeStr(n.time)) + '</small><b>' + esc(n.title) + '</b>' + (n.message ? '<span>' + esc(n.message) + '</span>' : '') + '</button>' +
        '<button class="nc-x" data-act="n-x" data-id="' + n.id + '" aria-label="Dismiss" title="Dismiss">' + ICON('window.close', 12) + '</button></div>').join('') + '</div>').join('')
      : '<p class="nc-empty">No new notifications</p>';
    return '<div class="pcard notes-card"><div class="nc-head"><b>Notifications</b><span class="spacer"></span>' +
      '<button class="ibtn" data-act="n-dnd" aria-pressed="' + !!set().dnd + '" title="' + (set().dnd ? 'Turn off Do not disturb' : 'Do not disturb') + '" aria-label="Do not disturb">' + ICON(set().dnd ? 'bellOff' : 'bell', 16) + '</button>' +
      (NOTES.length ? '<button class="btn btn-sm" data-act="n-clear">Clear all</button>' : '') + '</div><div class="nc-list">' + body + '</div></div>';
  }

  const calLang = navigator.language || undefined;

  /** The first day of the week: Settings' choice, or as the language has it (LOS_ics). */
  const calFirstDay0 = () => (window.LOS_ics ? window.LOS_ics.firstDay(set()) : 0);
  const dayKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  async function loadCalEvents() {
    const all = [];
    try {
      const list = await api('fs.list', undefined, { path: '/Calendar' });
      for (const f of (list || []).filter((x) => x.type === 'file' && /\.ics$/i.test(x.name))) {
        try {
          const r = await api('fs.read', undefined, { path: f.path, track: '0' });
          const cal = window.LOS_ics.parse(r.content);
          cal.events.forEach((e) => { e.color = cal.color || '#2F6FD6'; all.push(e); });
        } catch (e) { /* a file that can't be read is left out */ }
      }
    } catch (e) { /* no /Calendar yet */ }
    UI.calEvents = all;
    if (UI.pop === 'cal' || UI.pop === 'clock') renderPop();
  }
  function calCard() {
    const today = new Date();
    const m = UI.calMonth || new Date(today.getFullYear(), today.getMonth(), 1);
    const sel = UI.calSel || today;
    const evs = UI.calEvents || [];
    const start = new Date(m.getFullYear(), m.getMonth(), 1 - ((m.getDay() - calFirstDay0() + 7) % 7));
    const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + ((calFirstDay0() + i) % 7)).toLocaleDateString(calLang, { weekday: 'short' }).slice(0, 2));
    const wn = !!set().weekNumbers && window.LOS_ics && window.LOS_ics.weekNumber;
    let grid = (wn ? '<span class="cal-wd"></span>' : '') + names.map((n) => '<span class="cal-wd">' + esc(n) + '</span>').join('');
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      if (wn && i % 7 === 0) grid += '<span class="cal-wn" title="Week ' + window.LOS_ics.weekNumber(d) + '">' + window.LOS_ics.weekNumber(d) + '</span>';
      const cls = (d.getMonth() !== m.getMonth() ? ' out' : '') + (dayKey(d) === dayKey(today) ? ' today' : '') + (dayKey(d) === dayKey(sel) ? ' sel' : '') + (window.LOS_ics && window.LOS_ics.onDay(evs, d).length ? ' has' : '');
      grid += '<button class="cal-d' + cls + '" data-act="c-day" data-day="' + dayKey(d) + '" aria-label="' + esc(d.toLocaleDateString(calLang, { dateStyle: 'full' })) + '">' + d.getDate() + '</button>';
    }
    const hasApp = !!window.LOS_app('calendar');
    const dayEvs = window.LOS_ics ? window.LOS_ics.onDay(evs, sel) : [];
    const evRows = dayEvs.length ? dayEvs.map((e) => '<button class="cal-ev" data-act="c-ev" data-day="' + dayKey(sel) + '"' + (hasApp ? '' : ' disabled') + '><i style="background:' + esc(e.color) + '"></i><small>' +
      (e.allDay ? 'All day' : esc(timeStr(e.start))) + '</small><span>' + esc(e.title || 'Untitled') + '</span></button>').join('')
      : '<p class="cal-none">' + (UI.calEvents ? 'No events' : 'Loading\u2026') + '</p>';
    const calApp = hasApp ? window.LOS_app('calendar') : null;
    return '<div class="pcard cal-card"><div class="cal-top"><b>' + esc(today.toLocaleDateString(calLang, { weekday: 'long', month: 'long', day: 'numeric' })) + '</b>' +
      (calApp ? '<button class="ibtn cal-app" data-act="c-open" title="Open Calendar" aria-label="Open Calendar"><img src="' + esc(calApp.img) + '" alt="" width="20" height="20" draggable="false"></button>' : '') + '</div>' +
      '<div class="cal-mon"><b>' + esc(m.toLocaleDateString(calLang, { month: 'long', year: 'numeric' })) + '</b><span class="spacer"></span>' +
      '<button class="ibtn" data-act="c-prev" aria-label="Previous month" title="Previous month">' + ICON('chevUp', 14) + '</button><button class="ibtn" data-act="c-next" aria-label="Next month" title="Next month">' + ICON('down', 14) + '</button></div>' +
      '<div class="cal-grid' + (wn ? ' wn' : '') + '">' + grid + '</div>' +
      '<div class="cal-evs"><div class="cal-evh">' + esc(dayKey(sel) === dayKey(today) ? 'Today' : sel.toLocaleDateString(calLang, { weekday: 'long', day: 'numeric', month: 'long' })) + '</div>' + evRows + '</div></div>';
  }

  const MEDIA = new Map();
  let mediaQueued = 0;
  const mediaList = () => [...MEDIA.values()].filter((m) => wins.has(m.winId)).sort((a, b) => (b.playing - a.playing) || (b.at - a.at));

  /** One plays at a time: when a window starts playing, the others pause. */
  function mediaReport(winId, info, ctl) {
    const old = MEDIA.get(winId);
    if (!info) { if (old) { MEDIA.delete(winId); mediaChanged(); } return; }
    const m = Object.assign(old || { winId, at: Date.now() }, info, { ctl });
    if (info.playing && !(old && old.playing)) {
      m.at = Date.now();
      MEDIA.forEach((o) => { if (o !== m && o.playing && o.ctl) { try { o.ctl.pause(); } catch (e) { /* its page has gone */ } } });
    }
    MEDIA.set(winId, m);
    mediaChanged();
  }
  function mediaChanged() {
    if (mediaQueued) return;
    mediaQueued = requestAnimationFrame(() => {
      mediaQueued = 0;
      $$('[data-media-chip]', root).forEach((c) => { c.innerHTML = mediaChip(); });
      fitChip();
      if (UI.pop === 'media' && !mediaList().length) closePops();
      else if ((UI.pop === 'qs' && set().taskbar === 'classic') || UI.pop === 'media') renderPop();
    });
  }

  /**
   * The chip stays centred on the bar, between the app's menus and the status: when there isn't room for it all, its
   * title gets shorter, and with very little room only its buttons show.
   */
  function fitChip() {
    const c = $('#bars .topbar .tb-media', root);
    if (!c || !c.firstChild) return;
    const bar = c.parentElement.getBoundingClientRect();
    const cx = bar.left + bar.width / 2;
    const lastLeft = [...c.parentElement.children].filter((x) => x !== c && !x.classList.contains('spacer') && x.getBoundingClientRect().right < cx + 4).pop();
    const firstRight = [...c.parentElement.children].find((x) => x !== c && !x.classList.contains('spacer') && x.getBoundingClientRect().left > cx - 4);
    const leftEnd = lastLeft ? lastLeft.getBoundingClientRect().right : bar.left;
    const rightStart = firstRight ? firstRight.getBoundingClientRect().left : bar.right;
    const room = Math.max(0, 2 * Math.min(cx - leftEnd - 12, rightStart - cx - 12));
    c.style.maxWidth = room + 'px';
    c.classList.toggle('tight', room < 140);
    marquee(c);
  }

  /**
   * A title longer than its room goes round like a ticker: it runs left all the way through (a second copy follows
   * it, so it never shows an empty gap), stops at the start for 3 seconds, and goes again. Reduced motion keeps it
   * still, cut short with an ellipsis. The title's whole width is measured on the track (the track clips it), and it
   * runs at 32 px a second.
   */
  function marquee(c) {
    const btn = c.querySelector('.tbm-title');
    const track = btn && btn.querySelector('.tbm-track');
    if (!track) return;
    const t = track.querySelector('.tbm-t');
    track.getAnimations().forEach((a) => a.cancel());
    track.querySelectorAll('.tbm-t ~ *').forEach((x) => x.remove());
    btn.classList.remove('rolling');
    if (set().reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const room = btn.clientWidth - 16;
    const w = track.scrollWidth;
    if (room <= 0 || w <= room) return;
    const gap = 40;
    const dist = w + gap;
    track.insertAdjacentHTML('beforeend', '<span class="tbm-gap" style="width:' + gap + 'px"></span>' + t.outerHTML);
    btn.classList.add('rolling');
    const run = (dist / 32) * 1000;
    const hold = 3000;
    track.animate([
      { transform: 'translateX(0)', offset: 0 },
      { transform: 'translateX(0)', offset: hold / (hold + run) },
      { transform: 'translateX(-' + dist + 'px)', offset: 1 },
    ], { duration: hold + run, iterations: Infinity, easing: 'linear' });
  }
  window.addEventListener('resize', () => fitChip());
  const mediaTitle = (m) => { const w = wins.get(m.winId); return m.title || (w ? w.title.replace(/ \u2014 .*$/, '') : '') || 'Playing'; };
  const mediaArt = (m, size) => { const w = wins.get(m.winId); const src = m.artwork || (w ? w.app.img : ''); return src ? '<img src="' + esc(src) + '" alt="" width="' + size + '" height="' + size + '" draggable="false">' : ''; };

  /** The top bar's media chip: play or pause first (no app icon), then the title, then previous and next. */
  function mediaChip() {
    const list = mediaList();
    const m = list[0];
    if (!m) return '';
    const b = (act, icon, label) => '<button class="tbm-b" data-act="' + act + '" data-win="' + m.winId + '" aria-label="' + label + '" title="' + label + '">' + ICON(icon, 14) + '</button>';
    return b('m-toggle', m.playing ? 'pause' : 'play', m.playing ? 'Pause' : 'Play') + '<button class="tbm-title" data-act="media" title="' + esc(mediaTitle(m)) + '"><span class="tbm-track"><span class="tbm-t">' + esc(mediaTitle(m)) + '</span></span></button>' +
      (m.canPrev ? b('m-prev', 'prev', 'Previous') : '') + (m.canNext ? b('m-next', 'next', 'Next') : '') +
      (list.length > 1 ? '<button class="tbm-more" data-act="media" title="Everything playing">+' + (list.length - 1) + '</button>' : '');
  }

  /** What is playing as cards: in Quick settings (only when something is), or the media flyout. */
  function mediaCards(inQs) {
    const list = mediaList();
    if (!list.length) return inQs ? '' : '<div class="pcard media-card"><p class="nc-empty">Nothing is playing</p></div>';
    const i = Math.max(0, Math.min(list.length - 1, UI.mediaPage || 0));
    const m = list[i];
    const w = wins.get(m.winId);
    const b = (act, icon, label, big) => '<button class="ibtn' + (big ? ' big' : '') + '" data-act="' + act + '" data-win="' + m.winId + '" aria-label="' + label + '" title="' + label + '">' + ICON(icon, big ? 20 : 16) + '</button>';
    return '<div class="pcard media-card"><div class="mc-head"><img src="' + esc(w ? w.app.img : '') + '" alt="">' + esc(w ? w.app.name : '') +
      (list.length > 1 ? '<span class="spacer"></span><small>' + (i + 1) + ' of ' + list.length + '</small><button class="ibtn" data-act="m-page" data-d="-1" aria-label="Previous">' + ICON('back', 14) + '</button><button class="ibtn" data-act="m-page" data-d="1" aria-label="Next">' + ICON('forward', 14) + '</button>' : '') + '</div>' +
      '<button class="mc-body" data-act="m-show" data-win="' + m.winId + '" title="Go to it"><span class="mc-art">' + mediaArt(m, 48) + '</span><span class="mc-text"><b>' + esc(mediaTitle(m)) + '</b>' +
      '<small>' + esc(m.artist || (w ? w.title.replace(/ \u2014 .*$/, '') : '')) + '</small></span></button>' +
      '<div class="mc-ctl">' + (m.canPrev ? b('m-prev', 'prev', 'Previous') : '') + b('m-toggle', m.playing ? 'pause' : 'play', m.playing ? 'Pause' : 'Play', true) + (m.canNext ? b('m-next', 'next', 'Next') : '') + '</div></div>';
  }

  /**
   * Snap groups (tiling)
   *
   * Windows snapped to the halves and quarters of the screen form one group, laid out by a small tree: two columns
   * split by a vertical edge (T.x), and each column holds one window or two stacked ones split at its own ratio (r).
   * The edges between tiles are shared: dragging one resizes the windows on both sides. The group minimises and comes
   * forward together, a minimised one keeps its place, and when a window leaves, the window it shared a column with
   * takes its space. With the floating bars, the group takes the whole screen and the bars slide away, the same as a
   * maximised window.
   *
   * Tiles touch: a gap would let a press through to the window behind, and the edge handles sit inside each window.
   */
  const TILE_GAP = 0;
  const TILE_MIN_W = 360;
  const TILE_MIN_H = 200;
  const newCol = () => ({ one: null, top: null, bot: null, r: 0.5 });
  const T = { x: 0.5, l: newCol(), r: newCol() };
  const ZONES = { l: ['l', 'one'], tl: ['l', 'top'], bl: ['l', 'bot'], r: ['r', 'one'], tr: ['r', 'top'], br: ['r', 'bot'] };
  const ZONE_LABEL = { l: 'Left', r: 'Right', tl: 'Top left', tr: 'Top right', bl: 'Bottom left', br: 'Bottom right' };
  const tileArea = () => (fullMax() ? { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight } : workArea());
  const tiledWins = () => [...wins.values()].filter((x) => x.tile);
  const colEmpty = (c) => !c.one && !c.top && !c.bot;

  /** Where a zone is on screen with the group's current edges (also for the drag preview of an empty zone). */
  function zoneRect(zone) {
    const a = tileArea();
    const [side, slot] = ZONES[zone];
    const lw = Math.round(a.w * T.x);
    const g = TILE_GAP / 2;
    const x = side === 'l' ? a.x : a.x + lw + g;
    const w = side === 'l' ? lw - g : a.w - lw - g;
    if (slot === 'one') return { x, y: a.y, w, h: a.h };
    const th = Math.round(a.h * T[side].r);
    return slot === 'top' ? { x, y: a.y, w, h: th - g } : { x, y: a.y + th + g, w, h: a.h - th - g };
  }

  /** Bring every window's tile, class and position in line with the tree. */
  function syncTiles() {
    const where = new Map();
    ['l', 'r'].forEach((side) => ['one', 'top', 'bot'].forEach((slot) => {
      const id = T[side][slot];
      if (id && wins.has(id)) where.set(id, side === 'l' ? { one: 'l', top: 'tl', bot: 'bl' }[slot] : { one: 'r', top: 'tr', bot: 'br' }[slot]);
      else T[side][slot] = null;
    }));
    wins.forEach((w) => {
      const z = where.get(w.id) || null;
      if (w.tile === z && !z) return;
      w.tile = z;
      w.el.classList.toggle('tiled', !!z);
      if (z) w.el.dataset.tile = z; else delete w.el.dataset.tile;
      applyRect(w);
    });
    if (!where.size) { T.x = 0.5; T.l.r = 0.5; T.r.r = 0.5; }
    updateImmersive();
  }

  /** Take a window out of the group; the window it shared a column with takes the whole column. */
  function untile(w) {
    if (!w.tile) return;
    const [side, slot] = ZONES[w.tile];
    const c = T[side];
    c[slot] = null;
    if (slot !== 'one') { const other = c.top || c.bot; c.top = null; c.bot = null; if (other) c.one = other; }
    syncTiles();
  }

  /**
   * Snap a window into a zone ('l', 'r', 'tl', 'tr', 'bl', 'br') or maximise it ('max'). Into a half, anything in
   * that column floats again; into a quarter, the half already there moves to the other quarter.
   */
  function snapWin(w, zone, opts) {
    hideSnapAssist();
    if (w.compact) return;
    if (zone === 'max') { untile(w); if (!w.max) toggleMax(w); return; }
    if (w.max) toggleMax(w);
    if (w.min) { w.min = false; w.el.classList.remove('min'); }
    if (w.tile === zone) return;
    untile(w);
    const [side, slot] = ZONES[zone];
    const c = T[side];
    if (slot === 'one') { c.one = null; c.top = null; c.bot = null; }
    else {
      const other = slot === 'top' ? 'bot' : 'top';
      if (c.one) { c[other] = c.one; c.one = null; }
    }
    c[slot] = w.id;
    syncTiles();
    focus(w);
    if (!(opts && opts.noAssist)) setTimeout(() => showSnapAssist(), 0);
  }

  /** The zone the pointer is in while dragging a window (shell coordinates), or null. */
  function zoneAt(x, y) {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const a = workArea();
    const atL = x <= 4;
    const atR = x >= W - 5;
    if (atL || atR) {
      const v = y < a.y + a.h * 0.22 ? 't' : y > a.y + a.h * 0.78 ? 'b' : '';
      return v + (atL ? 'l' : 'r');
    }
    if (y <= a.y + 2 || y <= 2) return x < W * 0.15 ? 'tl' : x > W * 0.85 ? 'tr' : 'max';
    if (y >= H - 4) return x < W * 0.15 ? 'bl' : x > W * 0.85 ? 'br' : null;
    return null;
  }

  /**
   * Snap Assist
   *
   * After a snap, an empty part of the group offers the other open windows to fill it. A press anywhere else
   * dismisses it.
   */
  let assistEl = null;
  function emptyZone() {
    if (!tiledWins().length) return null;
    for (const side of ['l', 'r']) {
      const c = T[side];
      if (colEmpty(c)) return side;
      if (!c.one && !c.top) return 't' + side;
      if (!c.one && !c.bot) return 'b' + side;
    }
    return null;
  }
  function hideSnapAssist() { if (assistEl) { assistEl.remove(); assistEl = null; } }
  function showSnapAssist() {
    hideSnapAssist();
    const zone = emptyZone();
    const list = [...wins.values()].filter((x) => !x.tile && !x.min).sort((a2, b2) => +b2.el.style.zIndex - +a2.el.style.zIndex);
    if (!zone || !list.length) return;
    const r = zoneRect(zone);
    assistEl = document.createElement('div');
    assistEl.className = 'snap-assist';
    assistEl.setAttribute('role', 'listbox');
    assistEl.setAttribute('aria-label', 'Choose a window for the ' + ZONE_LABEL[zone].toLowerCase() + ' of the screen');
    Object.assign(assistEl.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', zIndex: String(++zTop) });
    assistEl.innerHTML = '<div class="sa-list">' + list.map((x) => '<button class="sa-item" role="option" data-id="' + x.id + '">' + appTile(x.app, 32) +
      '<span>' + esc(x.title) + '</span></button>').join('') + '</div>';
    $('.windows', root).appendChild(assistEl);
    assistEl.addEventListener('click', (e) => {
      const b = e.target.closest('.sa-item');
      if (b) { const x = wins.get(b.dataset.id); if (x) snapWin(x, zone); return; }
      hideSnapAssist();
    });
    assistEl.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); hideSnapAssist(); } });
    const first = $('.sa-item', assistEl);
    if (first) first.focus({ preventScroll: true });
  }
  document.addEventListener('pointerdown', (e) => { if (assistEl && !assistEl.contains(e.target)) hideSnapAssist(); }, true);

  /**
   * One drag session for every window: the shell's own title bar and apps that draw their own (they report the
   * pointer through the SDK). Positions are in shell coordinates. Dragging a maximised or snapped window pulls it out
   * under the pointer; dropping on an edge or corner snaps it, at the top edge maximises it.
   */
  function dragSession(w, px, py) {
    const a = workArea();
    let offX = px - w.rect.x;
    let offY = py - w.rect.y;
    let moved = false;
    let zone = null;
    let ghost = null;
    const sx = px;
    const sy = py;
    let ended = false;

    /**
     * While a drag runs, a shield covers every window. A release that reaches the shell itself (the app that held the
     * pointer lost it) ends the drag, so the shield never stays up.
     */
    const stray = () => session.end();
    const session = {
      move(x, y) {
        if (ended) return;
        if (!moved && Math.abs(x - sx) + Math.abs(y - sy) < 4) return;
        if (!moved) {
          moved = true;
          root.classList.add('dragging');
          window.addEventListener('pointerup', stray, true);
          window.addEventListener('pointercancel', stray, true);
          window.addEventListener('blur', stray);
          hideSnapAssist();
          if (w.max || w.tile) {
            const r = w.el.getBoundingClientRect();
            const ratio = Math.min(0.9, Math.max(0.1, (sx - r.left) / Math.max(1, r.width)));
            if (w.max) toggleMax(w);
            untile(w);
            offX = Math.round(w.rect.w * ratio);
            offY = Math.min(20, Math.max(8, sy - r.top));
          }
        }
        w.rect.x = Math.round(x - offX);
        w.rect.y = Math.round(Math.max(a.y, Math.min(y - offY, a.y + a.h - 40)));
        applyRect(w);
        zone = w.compact ? null : zoneAt(x, y);
        if (zone && !ghost) { ghost = document.createElement('div'); ghost.className = 'snap-ghost'; $('.windows', root).appendChild(ghost); }
        if (!zone && ghost) { ghost.remove(); ghost = null; }
        if (ghost) {
          ghost.style.zIndex = String(zTop + 1);
          const g = zone === 'max' ? (fullMax() ? tileArea() : a) : zoneRect(zone);
          Object.assign(ghost.style, { left: g.x + 6 + 'px', top: g.y + 6 + 'px', width: g.w - 12 + 'px', height: g.h - 12 + 'px' });
        }
      },
      end() {
        if (ended) return;
        ended = true;
        window.removeEventListener('pointerup', stray, true);
        window.removeEventListener('pointercancel', stray, true);
        window.removeEventListener('blur', stray);
        if (w.drag && w.drag.s === session) w.drag = null;
        root.classList.remove('dragging');
        if (ghost) ghost.remove();
        if (moved && zone) snapWin(w, zone);
      },
    };
    return session;
  }

  /**
   * Top bar: app menus
   *
   * The Help menu, each window's menus and opening one from the top bar.
   */
  const helpMenu = () => ({ label: 'Help', items: [
    { label: 'Keyboard shortcuts', icon: 'info', action: () => alertDialog({ title: 'Keyboard shortcuts', message: 'Alt + Space — open the launcher. Esc — close menus and dialogs. Double-click a title bar — maximise. Drag a window to the top edge to maximise it, to the left or right edge to snap it to that half, or into a corner for a quarter. Snapped windows share their edges: drag the edge between them to resize both.' }) },
    { label: 'About ' + (S.system.instanceName || 'LiteOS'), icon: 'info', action: () => openApp('settings', { section: 'about' }) },
  ] });

  /**
   * Menus for a window: the app's own (set through the SDK) merged with standard window menus.
   *
   * The app's own commands run in the app's frame, but this menu bar belongs to the desktop, which has focus while
   * it's open. Browsers refuse a document that doesn't have focus things like the clipboard API ("Document is not
   * focused"), so give the app's frame focus back before running one of its commands (Edit › Paste, Copy…).
   */
  function windowMenus(w) {
    const std = {
      File: [{ label: 'New window', icon: 'plus', disabled: !!w.app.single, action: () => openApp(w.app.id) }, 'sep', { label: 'Close window', icon: 'x', action: () => closeWin(w) }],
      View: [
        { label: w.max ? 'Restore' : 'Maximise', icon: w.max ? 'window.restore' : 'window.maximize', action: () => toggleMax(w) },
        { label: 'Minimise', icon: 'minus', action: () => minimize(w) },
        'sep',
        { label: 'Snap', icon: 'grid', items: [
          ...['l', 'r', 'sep', 'tl', 'tr', 'bl', 'br'].map((z) => (z === 'sep' ? 'sep' : { label: ZONE_LABEL[z], checked: w.tile === z, action: () => snapWin(w, z) })),
          'sep',
          { label: 'Unsnap', disabled: !w.tile, action: () => untile(w) },
        ] },
      ],
    };
    const inApp = (items) => (items || []).map((it) => {
      if (!it || typeof it !== 'object') return it;
      const out = Object.assign({}, it);
      if (it.items) out.items = inApp(it.items);
      if (typeof it.action === 'function') {
        out.action = () => {
          const frame = $('iframe', w.el);
          try { if (frame && frame.contentWindow) frame.contentWindow.focus(); } catch (e) { /* ignore */ }
          return it.action();
        };
      }
      return out;
    });
    const menus = (w.menus || []).map((m) => ({ label: m.label, items: inApp(m.items) }));
    Object.keys(std).forEach((label) => {
      const own = menus.find((m) => m.label === label);
      if (own) own.items = own.items.concat(['sep'], std[label]);
      else menus.splice(label === 'File' ? 0 : menus.length, 0, { label, items: std[label] });
    });
    menus.push({ label: 'Window', items: [...wins.values()].map((x) => ({ label: x.title, icon: x === w ? 'check' : null, action: () => restore(x) }))
      .concat(['sep', { label: 'Minimise all', icon: 'minus', action: () => wins.forEach(minimize) }]) });
    menus.push(helpMenu());
    return menus;
  }

  function desktopMenus() { return []; }

  function openTopMenu(btn) {
    const fw = wins.get(focusedId);
    const menus = fw && !fw.min ? windowMenus(fw) : desktopMenus();
    const m = menus[+btn.dataset.menu];
    if (!m) return;
    const r = btn.getBoundingClientRect();
    btn.classList.add('open');
    UI.topMenu = btn.dataset.menu;
    showMenu(m.items, { x: r.left, y: r.bottom + 4 }, () => { btn.classList.remove('open'); UI.topMenu = null; });
  }

  /**
   * Volume
   *
   * Applies to audio/video inside LiteOS apps.
   *
   * Full screen is offered in a browser that allows it, never on a LiteLink device: LiteLink shows LiteOS full screen
   * itself, as a kiosk.
   */
  const canFullScreen = () => !!document.fullscreenEnabled && !(typeof window.LiteLink === 'object' && window.LiteLink) && !DEV.ll;
  function toggleFullScreen() {
    const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    Promise.resolve(p).catch((e) => notify(e.message, { type: 'error', title: 'Full screen' }));
  }
  document.addEventListener('fullscreenchange', () => { if (UI.pop === 'qs') renderPop(); });

  /**
   * Quick settings' tiles, six to a page (two rows of three). More than six make more pages, one above the other:
   * the wheel or a swipe moves a page at a time, and dots at the side show which page is up, as in Windows 11.
   */
  function qPages(tiles) {
    const list = tiles.filter(Boolean);
    const pages = [];
    for (let i = 0; i < list.length; i += 6) pages.push(list.slice(i, i + 6));
    if (pages.length < 2) return '<div class="qgrid">' + list.join('') + '</div>';
    const at = Math.min(UI.qsPage || 0, pages.length - 1);
    return '<div class="qpager"><div class="qpages">' + pages.map((p) => '<div class="qgrid">' + p.join('') + '</div>').join('') + '</div>' +
      '<div class="qdots" role="tablist" aria-label="Quick settings pages">' + pages.map((p, i) => '<button class="qdot' + (i === at ? ' on' : '') + '" data-act="q-page" data-page="' + i + '" role="tab" aria-selected="' + (i === at) + '" aria-label="Page ' + (i + 1) + ' of ' + pages.length + '"></button>').join('') + '</div></div>';
  }

  /** Every page as tall as a full one, back on the page that was up, and the dots following the scroll. */
  function wireQPages() {
    const box = $('#pops .qpages', root);
    if (!box) return;
    const grids = [...box.children];
    const h = grids[0].offsetHeight;
    box.parentElement.style.setProperty('--qpage-h', h + 'px');
    box.scrollTop = Math.min(UI.qsPage || 0, grids.length - 1) * h;
    box.addEventListener('scroll', () => {
      const at = Math.round(box.scrollTop / h);
      if (at === UI.qsPage) return;
      UI.qsPage = at;
      $$('.qdot', box.parentElement).forEach((d, i) => { d.classList.toggle('on', i === at); d.setAttribute('aria-selected', String(i === at)); });
    }, { passive: true });
  }

  /**
   * Quick settings toggle (Windows 11 style): a rectangular button, label underneath; `more` adds a chevron half.
   * The icon is from the tiles' own glyph family (icons.js qs-*), drawn as glyphs: never swapped for a picture from
   * the icon set.
   */
  function qTile(act, on, icon, label, title, more) {
    const t = title || label;
    const main = '<button class="qtile' + (on ? ' on' : '') + (more ? ' split' : '') + '" data-act="' + act + '" role="switch" aria-checked="' + (on ? 'true' : 'false') + '" aria-label="' + esc(t) + '" title="' + esc(t) + '">' +
      '<span class="qmain">' + window.LOS_icon(icon, 18) + '</span>' +
      (more ? '<span class="qchev" data-act="' + more + '" role="button" aria-label="' + esc(label) + ' settings">' + ICON('forward', 14) + '</span>' : '') + '</button>';
    return '<div class="qt">' + main + '<span class="ql">' + esc(label) + '</span></div>';
  }

  /**
   * Slider row for Quick settings / the volume popover. kind: 'volume' | 'brightness'. On a LiteLink device the
   * volume slider is the device's volume; LiteOS's own app volume stays in Settings › Sound.
   */
  function sliderRow(kind) {
    const s = set();
    if (kind === 'brightness') {
      const v = s.brightness == null ? 100 : s.brightness;
      return '<div class="qvol"><span class="qico" title="Brightness">' + ICON('sun', 18) + '</span>' +
        '<input class="qrange" data-k="brightness" type="range" min="20" max="100" value="' + v + '" aria-label="Brightness" style="--v:' + Math.round((v - 20) / 0.8) + '%"><span class="qpct" data-k="brightness">' + v + '%</span></div>';
    }
    const da = devAudio();
    const muted = da ? da.muted : s.muted;
    const v = muted ? 0 : da ? da.volume : (s.volume == null ? 80 : s.volume);
    return '<div class="qvol"><button class="ibtn" data-act="q-mute" aria-label="' + (muted ? 'Unmute' : 'Mute') + '">' + ICON(muted || !v ? 'mute' : 'volume', 18) + '</button>' +
      '<input class="qrange" data-k="volume" type="range" min="0" max="100" value="' + v + '" aria-label="Volume" style="--v:' + v + '%"><span class="qpct" data-k="volume">' + v + '%</span></div>';
  }

  /** Virtual brightness: a black overlay over everything (never fully dark). */
  function applyDim() {
    const b = set().brightness == null ? 100 : set().brightness;
    let dim = $('.screen-dim', root);
    if (b >= 100) { if (dim) dim.remove(); return; }
    if (!dim) { dim = document.createElement('div'); dim.className = 'screen-dim'; root.appendChild(dim); }
    dim.style.opacity = String(((100 - b) / 80) * 0.7);
  }
  const saveBrightness = debounce((v) => { api('settings.save', { settings: { brightness: v } }).catch(() => {}); }, 300);

  function volumeRow() { return sliderRow('volume'); }
  const saveVolume = debounce((v) => { api('settings.save', { settings: { volume: v, muted: false } }).catch(() => {}); }, 300);

  const launcherSearch = debounce(async () => {
    renderLauncherBody();
    const qv = UI.lsQuery.trim();
    if (!qv) return;
    try {
      const r = await api('fs.search', undefined, { q: qv, limit: 12 });
      if (UI.lsQuery.trim() === qv) { UI.results = r; renderLauncherBody(); }
    } catch (e) { /* ignore */ }
  }, 200);

  /** How long ago a moment (Unix seconds) was: "Just now", "5m ago", "3h ago", "2d ago", or the date after a week. */
  function agoText(ts) {
    if (!ts) return '';
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 60) return 'Just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    if (s < 7 * 86400) return Math.floor(s / 86400) + 'd ago';
    return new Date(ts * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  }

  /** The launcher follows the bar: the classic taskbar gets the Windows 10 style launcher, the dock the modern one. */
  const isClassicLauncher = () => set().taskbar === 'classic';
  const launcherWidth = () => Math.max(480, Math.min(set().launcherWidth || 820, window.innerWidth - 16));
  const byName = (x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base' });

  /**
   * Popular (modern): the 16 apps opened most; until there's a history, the pinned apps lead, then the rest in
   * order.
   */
  function popularApps() {
    const use = set().appUsage || {};
    const pins = set().pinned || [];
    const all = window.LOS_APPS;
    const pin = (id) => { const i = pins.indexOf(id); return i < 0 ? 999 : i; };
    return [...all].sort((x, y) => (use[y.id] || 0) - (use[x.id] || 0) || pin(x.id) - pin(y.id) || all.indexOf(x) - all.indexOf(y)).slice(0, 16);
  }
  function byLetter() {
    const groups = [];
    [...window.LOS_APPS].sort(byName).forEach((a) => {
      const l = (a.name[0] || '#').toUpperCase();
      if (!groups.length || groups[groups.length - 1][0] !== l) groups.push([l, []]);
      groups[groups.length - 1][1].push(a);
    });
    return groups;
  }

  /**
   * renderLauncherBody
   *
   * A found file shows where it is ("My drive/Desktop/samples"). All apps puts the letters on a four-column grid, so
   * every row lines up: a letter with one or two apps takes one column, with three or more two columns (four apps
   * across at most, more wrap inside it); cells are a Popular cell's width.
   */
  function renderLauncherBody() {
    const body = $('#pops .ls-body', root);
    if (!body) return;
    const classic = isClassicLauncher();
    const qv = UI.lsQuery.trim().toLowerCase();
    const fileBtn = (f) => '<button class="ls-file" data-file="' + esc(f.path) + '" data-type="' + f.type + '">' + fileTile(f, 34, 9) +
      '<span class="meta"><b>' + esc(f.name) + '</b><small>' + esc('My drive' + (parent(f.path) === '/' ? '' : parent(f.path))) + '</small></span></button>';
    const recentBtn = (f) => '<button class="ls-file" data-file="' + esc(f.path) + '" data-type="' + f.type + '" data-recent="1" title="' + esc('My drive' + f.path) + '">' + fileTile(f, 34, 9) +
      '<span class="meta"><b>' + esc(f.name) + '</b><small>' + esc(agoText(f.opened || f.mtime)) + '</small></span></button>';
    const cell = (a) => '<button class="ls-app" data-app="' + a.id + '">' + appTile(a, 40) + '<span>' + esc(a.name) + '</span></button>';
    const row = (a) => '<button class="lc-app" data-app="' + a.id + '">' + appTile(a, 28) + '<span>' + esc(a.name) + '</span></button>';
    if (qv) {
      const apps = window.LOS_APPS.filter((a) => a.name.toLowerCase().includes(qv));
      const files = (UI.results || []).filter((f) => f.name.toLowerCase().includes(qv));
      body.innerHTML = (apps.length ? '<div class="ls-head">Apps</div>' + (classic ? apps.map(row).join('') : '<div class="ls-grid">' + apps.map(cell).join('') + '</div>') : '') +
        (files.length ? '<div class="ls-head">Files</div><div class="ls-files">' + files.map(fileBtn).join('') + '</div>' : '') +
        (!apps.length && !files.length ? '<div class="ls-empty">No apps or files match “' + esc(UI.lsQuery) + '”.</div>' : '');
      return;
    }
    if (classic) {
      body.innerHTML = byLetter().map(([l, apps]) => '<div class="lc-letter">' + esc(l) + '</div>' + apps.map(row).join('')).join('');
      renderClassicSide(cell, recentBtn);
      return;
    }
    if (UI.lsView === 'all') {
      body.innerHTML = '<div class="ls-head">All apps<button class="link" data-act="ls-back">' + ICON('back', 14) + 'Back</button></div>' +
        '<div class="ls-az">' + byLetter().map(([l, apps]) => {
          const n = Math.min(apps.length, 4);
          return '<div class="ls-grp" style="grid-column:span ' + (n > 2 ? 2 : 1) + '"><div class="ls-letter">' + esc(l) + '</div>' +
            '<div class="ls-grid" style="--n:' + n + '">' + apps.map(cell).join('') + '</div></div>';
        }).join('') + '</div>';
      return;
    }
    body.innerHTML = '<div class="ls-head">Popular<button class="link" data-act="ls-all">All apps' + ICON('forward', 14) + '</button></div>' +
      '<div class="ls-grid">' + popularApps().map(cell).join('') + '</div>' +
      '<div class="ls-head">Recent' + (UI.recent.length ? '<button class="link" data-act="ls-recent">Show all' + ICON('forward', 14) + '</button>' : '') + '</div>' +
      (UI.recent.length ? '<div class="ls-files">' + UI.recent.slice(0, 6).map(recentBtn).join('') + '</div>' : '<div class="ls-empty">Files you open will show up here.</div>');
  }

  /**
   * The classic launcher's right side
   *
   * Popular as in the modern launcher (the 10 apps opened most, two rows of five), then Recent with Show all.
   */
  function renderClassicSide(cell, recentBtn) {
    const area = $('#pops .lc-side', root);
    if (!area) return;
    area.innerHTML = '<div class="lc-pop"><div class="ls-head">Popular</div><div class="ls-grid">' + popularApps().slice(0, 10).map(cell).join('') + '</div></div>' +
      '<div class="ls-head">Recent' + (UI.recent.length ? '<button class="link" data-act="ls-recent">Show all' + ICON('forward', 14) + '</button>' : '') + '</div>' +
      (UI.recent.length ? '<div class="ls-files">' + UI.recent.slice(0, 8).map(recentBtn).join('') + '</div>' : '<div class="ls-empty">Files you open will show up here.</div>');
  }

  /** The classic launcher's right edge widens or narrows it; the width is kept. */
  function wireClassicLauncher(pop) {
    if (!pop) return;
    const grip = $('.lc-size', pop);
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      const x0 = e.clientX;
      const w0 = pop.offsetWidth;
      const max = window.innerWidth - pop.getBoundingClientRect().left - 8;
      const move = (ev) => { pop.style.width = Math.max(480, Math.min(max, w0 + ev.clientX - x0)) + 'px'; };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        const w = Math.round(pop.offsetWidth);
        S.settings = Object.assign({}, set(), { launcherWidth: w });
        api('settings.save', { settings: { launcherWidth: w } }).catch(() => {});
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
  }

  /**
   * Windows
   *
   * Window sizes in the work area, what each frame may do, and opening apps.
   */
  function hostState() { return { user: S.user, settings: set(), system: S.system }; }

  function clampRect(r) {
    const a = workArea();
    r.w = Math.min(r.w, a.w);
    r.h = Math.min(r.h, a.h);
    r.x = Math.max(a.x - r.w + 120, Math.min(r.x, a.x + a.w - 120));
    r.y = Math.max(a.y, Math.min(r.y, a.y + a.h - 40));
    return r;
  }

  /** With the floating bars, a maximised window takes the whole screen and the bars hide (see updateImmersive). */
  const fullMax = () => set().taskbar !== 'classic';
  function applyRect(w) {
    const r = w.max ? (fullMax() ? { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight } : workArea()) : w.tile ? zoneRect(w.tile) : w.rect;
    Object.assign(w.el.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
  }

  function relayout() {
    wins.forEach((w) => { if (!w.max) clampRect(w.rect); applyRect(w); });
  }

  /**
   * What a window's frame may do. LiteOS's own apps get the browser features they use. A store app's frame is
   * sandboxed (no allow-same-origin: an opaque origin, so it can't reach the desktop, LiteOS's storage or its session,
   * and the server sends the same sandbox with its files, AppsController::sandboxed), and gets the camera and
   * microphone only with media.stream, the clipboard only with clipboard.
   */
  function frameRights(app) {
    if (!app.sandbox) return 'allow="fullscreen; clipboard-read; clipboard-write; autoplay; picture-in-picture; encrypted-media; web-share; accelerometer; gyroscope; camera; microphone; local-fonts"';
    const p = app.permissions || [];
    const allow = ['fullscreen', 'autoplay', 'picture-in-picture'].concat(p.includes('media.stream') ? ['camera', 'microphone'] : [], p.includes('clipboard') ? ['clipboard-read', 'clipboard-write'] : []);
    return 'sandbox="allow-scripts allow-forms allow-popups allow-downloads" allow="' + allow.join('; ') + '"';
  }

  /**
   * openApp
   *
   * A single-window app that is already open comes forward instead; one that takes new arguments itself
   * (OS.win.onArgs: Screenshot keeps unsaved markup) isn't reloaded. A new window is centred, each new window a step
   * down and right of the last, but always wholly inside the work area. The app's chrome: 'custom' means it draws its
   * own title bar (e.g. Browser tabs) and the shell keeps only the controls; material: 'mica' is a frosted window over
   * the wallpaper while Transparency effects is on (os.css). A window brought back after a reload (opts.sleep) starts
   * its app when it's first shown.
   */
  function openApp(appId, args, opts) {
    const app = window.LOS_app(appId);
    if (!app) { notify('That app isn’t installed.', { type: 'error', title: 'App not found' }); return null; }
    args = args || {};
    opts = opts || {};
    closePops();
    if (!deskRestoring) countOpen(appId);
    if (app.single) {
      const existing = [...wins.values()].find((x) => x.app.id === appId);
      if (existing) {
        if (Object.keys(args).length && typeof existing.onArgs === 'function') {
          existing.args = args;
          try { existing.onArgs(Object.assign({}, args)); } catch (err) { console.error(err); }
        } else if (Object.keys(args).length) {
          existing.args = args;
          existing.asleep = false;
          existing.el.classList.remove('asleep');
          winLoading(existing);
          existing.iframe.src = app.entry + '?' + new URLSearchParams(Object.assign({}, args, { win: existing.id }));
        }
        restore(existing);
        return existing;
      }
    }

    /**
     * args.newTab: an app with several windows that takes new arguments itself (the Browser) gets them in its window
     * that was in front last, as a desktop browser opens a link from another app in a new tab; a new window only when
     * none is open.
     */
    if (args.newTab && !app.single) {
      const open = [...wins.values()].filter((x) => x.app.id === appId && typeof x.onArgs === 'function');
      if (open.length) {
        const last = open.sort((p, q) => (+q.el.style.zIndex || 0) - (+p.el.style.zIndex || 0))[0];
        const given = Object.assign({}, args);
        delete given.newTab;
        try { last.onArgs(given); } catch (err) { console.error(err); }
        restore(last);
        return last;
      }
    }
    const id = 'w' + (++winSeq);
    const a = workArea();
    const count = wins.size;
    const w = Math.min(app.size[0], a.w - 40);
    const h = Math.min(app.size[1], a.h - 24);
    const fit = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
    const rect = clampRect({
      x: Math.round(fit(a.x + (a.w - w) / 2 + (count % 6) * 28 - 70, a.x + 8, a.x + a.w - w - 8)),
      y: Math.round(fit(a.y + Math.max(12, (a.h - h) / 2 - 20) + (count % 6) * 24, a.y + 8, a.y + a.h - h - 8)),
      w, h,
    });
    const el = document.createElement('section');
    el.className = 'win' + (app.chrome === 'custom' ? ' win-custom' : '') + (app.material === 'mica' ? ' win-mica' : '');
    el.dataset.id = id;
    el.setAttribute('aria-label', app.name);
    const minSize = app.minSize || [360, 240];
    el.style.minWidth = minSize[0] + 'px';
    el.style.minHeight = minSize[1] + 'px';
    el.innerHTML = '<div class="win-bar">' + appTile(app, 20, 6, 12) + '<span class="title"></span>' +
      '<button class="ibtn ctl" data-w="min" aria-label="Minimise">' + ICON('window.minimize', 14) + '</button>' +
      '<button class="ibtn ctl" data-w="max" aria-label="Maximise">' + ICON('window.maximize', 13) + '</button>' +
      '<button class="ibtn ctl close" data-w="close" aria-label="Close">' + ICON('window.close', 14) + '</button></div>' +
      '<div class="win-body"><iframe title="' + esc(app.name) + '" ' + frameRights(app) + ' allowfullscreen></iframe>' +
      '<div class="win-load" role="progressbar" aria-label="Opening ' + esc(app.name) + '">' + '<span class="ld-mark" aria-hidden="true">' + appTile(app, 48) + appTile(app, 48) + '</span>' +
      '<p class="ld-text" aria-live="polite"></p><span class="ld-bar" aria-hidden="true"><i></i></span></div>' +
      '<div class="win-shield"></div></div>' +
      ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((d) => '<div class="rz ' + d + '" data-rz="' + d + '"></div>').join('');
    const win = { id, app, el, iframe: $('iframe', el), title: app.name, dirty: false, max: false, min: false, rect, prev: null, tile: null, args, keep: opts.keep || null, opened: Date.now() };
    wins.set(id, win);
    $('.windows', root).appendChild(el);
    win.iframe.addEventListener('load', () => winPaged(win));
    if (opts.sleep) { win.asleep = true; el.classList.add('asleep'); }
    else wakeWin(win, true);
    setTitle(win, opts.title || app.name);
    applyRect(win);
    bindWindow(win);
    focus(win);
    return win;
  }

  /**
   * Loading cover
   *
   * The app's icon covers the window body until its page has loaded (the frame's load event fires once the SDK's
   * ready() callbacks have run). The icon runs the brand's "Shimmer" loader: it sits dimmed while a band of light
   * sweeps across a second copy of it, so any app icon works without editing the icon itself.
   *
   * An app whose manifest sets window.reportsReady keeps the cover up after its page loads, until it calls
   * OS.win.loaded() (when what it opened is on screen); meanwhile OS.win.loading(text, progress) shows a line of text
   * and a progress bar under the icon. Each message gives it another 15 s, so a slow but busy app stays covered and
   * one that has stopped answering is uncovered anyway. One that has said nothing at all a few seconds after its page
   * loaded (it failed while starting, say) is uncovered then rather than after the full wait.
   */
  const LOAD_WAIT = 15000, QUIET_WAIT = 3000;

  /** Cover the window while its page loads; never leave a window covered (LOAD_WAIT). */
  function winLoading(w) {
    forgetPage(w);
    const c = $('.win-load', w.el);
    if (!c) return;
    c.classList.remove('done');
    w.covered = true;
    w.heard = false;
    w.pingAt = 0;
    w.responding = true;
    tasksChanged();
    winLoadText(w, '', null);
    clearTimeout(w.loadTimer);
    w.loadTimer = setTimeout(() => winLoaded(w), LOAD_WAIT);
  }

  /**
   * The frame's page has loaded: uncovered now, unless the app says when it's ready. A new frame first "loads" a blank
   * page (some browsers report that after the listener is attached): not the app yet. An app that is reporting keeps
   * the wait from its last message.
   */
  function winPaged(w) {
    if (!w.covered) return;
    try { if (w.iframe.contentWindow.location.href === 'about:blank') return; } catch (e) { /* another origin: it's the app */ }
    if (!w.app.reports) { winLoaded(w); return; }
    if (w.heard) return;
    clearTimeout(w.loadTimer);
    w.loadTimer = setTimeout(() => winLoaded(w), QUIET_WAIT);
  }
  function winLoaded(w) {
    clearTimeout(w.loadTimer);
    w.covered = false;
    tasksChanged();
    const c = $('.win-load', w.el);
    if (c) requestAnimationFrame(() => c.classList.add('done'));
  }

  /**
   * The cover's line of text and progress bar. The line is a live region: rewritten only when it changes, so screen
   * readers don't repeat it on every update.
   */
  function winLoadText(w, text, progress) {
    const c = $('.win-load', w.el);
    if (!c) return;
    const line = $('.ld-text', c);
    if (line.textContent !== (text || '')) line.textContent = text || '';
    const bar = $('.ld-bar', c);
    const on = typeof progress === 'number' && isFinite(progress);
    bar.classList.toggle('on', on);
    if (!on) $('i', bar).style.width = '0';
    else $('i', bar).style.width = Math.round(Math.max(0, Math.min(1, progress)) * 100) + '%';
    if (text) c.setAttribute('aria-valuetext', text + (on ? ' ' + Math.round(progress * 100) + '%' : '')); else c.removeAttribute('aria-valuetext');
  }

  function openFile(path, isDir) {
    if (isDir) return openApp('files', { path });
    const app = window.LOS_appForFile(path);
    if (app) return openApp(app.id, { path });
    notify('No app can open “' + baseName(path) + '”. It will be downloaded instead.', { title: 'Downloading file' });
    window.open(rawUrl(path, true), '_blank', 'noopener');
    return null;
  }

  /** Start a window's app (a window brought back asleep after a reload starts it when it's first shown). */
  function wakeWin(w, fresh) {
    if (!fresh && !w.asleep) return;
    w.asleep = false;
    w.el.classList.remove('asleep');
    winLoading(w);
    w.iframe.src = w.app.entry + '?' + new URLSearchParams(Object.assign({}, w.args, { win: w.id }));
  }

  function setTitle(w, title) {
    w.title = title || w.app.name;
    const t = $('.title', w.el);
    t.innerHTML = esc(w.title) + (w.dirty ? '<span class="dirty" title="Unsaved changes"></span>' : '');
    tasksChanged();
  }

  /**
   * focus
   *
   * Picking another window dismisses Snap Assist, and a snapped window comes forward with the rest of its group. The
   * window left behind is copied while it shows. The front window also gets the keyboard: an app that cancels
   * pointerdown (a canvas editor) would otherwise leave focus in the window behind, and a later click there would go
   * unnoticed (see raiseFramed).
   */
  function focus(w) {
    if (!w) return;
    if (w.asleep && !w.min && !deskRestoring) wakeWin(w);
    if (focusedId === w.id && !w.min && w.el.style.zIndex == zTop) return;
    if (assistEl && !w.tile) hideSnapAssist();
    if (w.tile) tiledWins().forEach((x) => { if (x !== w && !x.min) x.el.style.zIndex = String(++zTop); });
    if (focusedId && focusedId !== w.id) snapLater(wins.get(focusedId));
    w.el.style.zIndex = String(++zTop);
    if (w.blocker) w.blocker.box.style.zIndex = String(++zTop);
    wins.forEach((x) => { if (x.compact && x !== w && !x.min) x.el.style.zIndex = String(++zTop); });
    w.lastFocus = Date.now();
    focusedId = w.id;
    wins.forEach((x) => x.el.classList.toggle('focused', x === w));
    if (document.activeElement !== w.iframe) { try { w.iframe.contentWindow.focus(); } catch (e) { /* ignore */ } }
    renderBars();
  }

  function focusTopmost() {
    let best = null;
    const rank = (x) => +x.el.style.zIndex - (x.compact ? 1e9 : 0);
    wins.forEach((x) => { if (!x.min && (!best || rank(x) > rank(best))) best = x; });
    if (best) focus(best); else { focusedId = null; wins.forEach((x) => x.el.classList.remove('focused')); renderBars(); }
  }

  /**
   * Minimise a window. A snapped window keeps its place in the group while minimised, and comes back to it. A
   * minimised window's card shows it as it was: if its copy is old, it is copied first, invisible but still laid out
   * (a fraction of a second), and only then taken off the screen. Coming back, it fades in again.
   */
  function minimize(w) {
    hideSnapAssist();
    w.min = true;
    w.el.classList.remove('settled');
    if (Date.now() - (w.snapAt || 0) > SNAP_GAP && !w.snapNo && !appPreview(w) && snappable(w)) {
      w.el.classList.add('minimizing');
      const done = () => { w.el.classList.remove('minimizing'); if (w.min) w.el.classList.add('min'); };
      w.snapAt = 0;
      snapshot(w).then(done, done);
    } else w.el.classList.add('min');
    if (focusedId === w.id) focusTopmost(); else renderBars();
  }

  function restore(w) {
    w.min = false;
    w.el.classList.remove('min', 'minimizing');
    focus(w);
  }

  /** The smallest size a window may be resized to: the app's, or the compact view's while compact. */
  const minOf = (w) => (w.compact ? w.compact.min : w.app.minSize || [360, 240]);

  /**
   * compactWin
   *
   * Compact view (OS.win.compact): the window becomes small and stays above the other windows, like Windows' compact
   * overlay, for a timer or a calculator kept in sight. It starts at the top right of the work area, can be moved and
   * resized but not maximised or snapped, and has no Maximise button. Turned off, it goes back to where it was.
   */
  function compactWin(w, on, width, height) {
    if (!!w.compact === !!on) return;
    const fit = (v, d, lo, hi) => Math.max(lo, Math.min(hi, Math.round(+v || d)));
    if (on) {
      if (w.max) toggleMax(w);
      untile(w);
      const a = workArea();
      const cw = fit(width, 320, 200, Math.min(560, a.w));
      const ch = fit(height, 200, 120, Math.min(480, a.h));
      w.compact = { back: Object.assign({}, w.rect), min: [Math.min(cw, 220), Math.min(ch, 130)] };
      w.rect = { x: a.x + a.w - cw - 16, y: a.y + 16, w: cw, h: ch };
      w.el.classList.add('compact');
    } else {
      w.rect = clampRect(Object.assign({}, w.compact.back));
      w.compact = null;
      w.el.classList.remove('compact');
    }
    const mn = minOf(w);
    w.el.style.minWidth = mn[0] + 'px';
    w.el.style.minHeight = mn[1] + 'px';
    applyRect(w);
    focus(w);
    w.el.style.zIndex = String(++zTop);
  }

  /** Maximise or restore a window; maximising takes it out of the group. */
  function toggleMax(w) {
    if (w.compact) return;
    if (!w.max && w.tile) untile(w);
    if (w.max) { w.max = false; w.el.classList.remove('max'); }
    else { w.max = true; w.el.classList.add('max'); }
    $('[data-w=max]', w.el).innerHTML = ICON(w.max ? 'window.restore' : 'window.maximize', 13);
    $('[data-w=max]', w.el).setAttribute('aria-label', w.max ? 'Restore' : 'Maximise');
    applyRect(w);
    updateImmersive();
  }

  /**
   * Close a window, asking first if it has unsaved changes. It leaves its snap group after leaving the list, so the
   * closing window stays where it is while it fades; an open Snap Assist is drawn again, as the closed window may have
   * been one of its choices.
   */
  async function closeWin(w, force) {
    if (w.dirty && !force) {
      focus(w);
      const ok = await confirmDialog({ title: 'Close ' + w.app.name + '?', message: 'You have unsaved changes in “' + w.title.replace(/ — .*$/, '') + '”. They will be lost.', okLabel: 'Close without saving', danger: true });
      if (!ok) return false;
    }
    if (w.blocker) w.blocker.cancel();
    w.el.classList.add('closing');
    if (PV.peek === w) peekWin(null);
    dropSnap(w);
    const qi = snapQ.indexOf(w);
    if (qi >= 0) snapQ.splice(qi, 1);
    wins.delete(w.id);
    forgetPage(w);
    if (w.tile) untile(w);
    if (assistEl) showSnapAssist();
    setTimeout(() => w.el.remove(), 120);
    if (focusedId === w.id) focusTopmost(); else renderBars();
    return true;
  }

  function bindWindow(w) {
    const bar = $('.win-bar', w.el);
    w.el.addEventListener('mousedown', () => { focus(w); closePops(); });
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-w]');
      if (!b) return;
      if (b.dataset.w === 'min') minimize(w);
      else if (b.dataset.w === 'max') toggleMax(w);
      else closeWin(w);
    });
    bar.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) toggleMax(w); });
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      startDrag(w, e);
    });
    $$('.rz', w.el).forEach((h) => h.addEventListener('pointerdown', (e) => { if (e.button === 0) startResize(w, e, h.dataset.rz); }));
  }

  function startDrag(w, e) {
    const target = e.target;
    target.setPointerCapture(e.pointerId);
    const d = dragSession(w, e.clientX, e.clientY);
    const move = (ev) => d.move(ev.clientX, ev.clientY);
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      target.removeEventListener('lostpointercapture', up);
      d.end();
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
    target.addEventListener('lostpointercapture', up);
  }

  function startResize(w, e, dir) {
    e.stopPropagation();
    focus(w);
    const handle = e.target;
    handle.setPointerCapture(e.pointerId);
    const start = Object.assign({}, w.rect);
    const sx = e.clientX;
    const sy = e.clientY;
    const [minW, minH] = minOf(w);
    const a = workArea();
    root.classList.add('dragging');
    if (w.tile) { tileResize(w, handle, dir); return; }
    const move = (ev) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      const r = Object.assign({}, start);
      if (dir.includes('e')) r.w = Math.max(minW, start.w + dx);
      if (dir.includes('s')) r.h = Math.max(minH, start.h + dy);
      if (dir.includes('w')) { r.w = Math.max(minW, start.w - dx); r.x = start.x + start.w - r.w; }
      if (dir.includes('n')) { r.h = Math.max(minH, start.h - dy); r.y = start.y + start.h - r.h; if (r.y < a.y) { r.h -= a.y - r.y; r.y = a.y; } }
      w.rect = r;
      applyRect(w);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      handle.removeEventListener('lostpointercapture', up);
      root.classList.remove('dragging');
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
    handle.addEventListener('lostpointercapture', up);
  }

  /**
   * Resizing a snapped window moves the edges it shares with the rest of the group (its outer edges have no
   * handles).
   */
  function tileResize(w, handle, dir) {
    const [side, slot] = ZONES[w.tile];
    const ta = tileArea();
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const move = (ev) => {
      const xEdge = (side === 'l' && dir.includes('e')) || (side === 'r' && dir.includes('w'));
      const yEdge = (slot === 'top' && dir.includes('s')) || (slot === 'bot' && dir.includes('n'));
      if (xEdge) { const m = Math.min(0.45, TILE_MIN_W / ta.w); T.x = clamp((ev.clientX - ta.x) / ta.w, m, 1 - m); }
      if (yEdge) { const m = Math.min(0.45, TILE_MIN_H / ta.h); T[side].r = clamp((ev.clientY - ta.y) / ta.h, m, 1 - m); }
      tiledWins().forEach(applyRect);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      handle.removeEventListener('lostpointercapture', up);
      root.classList.remove('dragging');
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
    handle.addEventListener('lostpointercapture', up);
  }

  /**
   * A click on an app in the dock or taskbar: open it, bring it forward, or, when it is already in front, cycle
   * through this app's windows, or minimise if there is only one.
   */
  function appClicked(appId) {
    const list = [...wins.values()].filter((w) => w.app.id === appId);
    if (!list.length) { openApp(appId); return; }
    const f = wins.get(focusedId);
    if (f && f.app.id === appId && !f.min) {
      if (list.length > 1) {
        const sorted = list.sort((x, y) => +x.el.style.zIndex - +y.el.style.zIndex);
        restore(sorted[0]);
      } else minimize(f);
      return;
    }
    const top = list.sort((x, y) => +y.el.style.zIndex - +x.el.style.zIndex)[0];
    restore(top);
  }

  /**
   * The desktop across a reload
   *
   * A reload (F5 on the desktop, the browser's button, an accident) keeps the session but would lose every window.
   * Just before the page goes, the shell writes down what is open: each window's app, what it was opened with, its
   * place and size, maximised / snapped / minimised, the stacking order and the focus, plus whatever small state the
   * app hands over (OS.win.keepState). It goes in sessionStorage: this tab only, gone when the tab closes, a couple
   * of KB, written once at unload so it costs nothing while you work. Only references are kept, never file contents.
   *
   * After the reload the boot screen rebuilds the windows behind it. Every one reopens through the normal path, so
   * the server checks each file again. The windows you can see start at once (the top few); the rest come back asleep
   * (their frame and icon) and start when first shown, so a dozen windows don't all load together. The record
   * belongs to the user who wrote it: another user signing in on this tab doesn't get it, and signing out clears it.
   */
  const DESK_KEY = 'los_desk';
  const DESK_MAX_WINS = 20;

  /** Windows that start straight away after a reload; the rest wait to be shown. */
  const DESK_EAGER = 3;
  const KEEP_MAX = 32 * 1024;
  let deskRestoring = false;
  let deskOff = false;

  /**
   * The state an app hands over through OS.win.keepState(fn), if it is small enough. A window never started since
   * the reload keeps what it had then.
   */
  function keepOf(w) {
    if (w.asleep) return w.keep || null;
    if (w.app.sandbox) return w.sandboxKeep || null;
    try {
      const fn = w.iframe.contentWindow.LiteOS && w.iframe.contentWindow.LiteOS.win._keep;
      if (!fn) return null;
      const json = JSON.stringify(fn());
      return json && json.length <= KEEP_MAX ? JSON.parse(json) : null;
    } catch (e) { return null; }
  }

  /**
   * Write down what is open. It runs at unload (every frame is still alive, so apps can hand over their state) and
   * when the tab goes to the background (a browser may discard a background tab and reload it later).
   */
  function saveDesk() {
    if (deskOff || !S.user || !$('.windows', root)) return;
    const list = [...wins.values()].sort((a, b) => +a.el.style.zIndex - +b.el.style.zIndex).slice(-DESK_MAX_WINS);
    const rec = {
      v: 1, user: S.user.username, at: Date.now(),
      tiles: { x: T.x, l: T.l.r, r: T.r.r },
      focused: list.findIndex((w) => w.id === focusedId),
      wins: list.map((w) => ({ app: w.app.id, args: w.args || {}, title: w.title, rect: w.compact ? w.compact.back : w.rect, max: w.max, min: w.min, tile: w.tile, keep: keepOf(w) })),
    };
    try { if (rec.wins.length) sessionStorage.setItem(DESK_KEY, JSON.stringify(rec)); else sessionStorage.removeItem(DESK_KEY); } catch (e) { /* storage full or blocked */ }
  }
  function forgetDesk() { deskOff = true; try { sessionStorage.removeItem(DESK_KEY); } catch (e) { /* blocked */ } }
  window.addEventListener('beforeunload', saveDesk);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveDesk(); });

  /**
   * restoreDesk
   *
   * Rebuild the windows written down before a reload. The top few windows that aren't minimised start now; the rest
   * start when first shown. A single-window app listed twice is only opened once. Then the snap layout: its edges,
   * then each window back in its zone.
   */
  function restoreDesk() {
    let rec = null;
    try { rec = JSON.parse(sessionStorage.getItem(DESK_KEY) || 'null'); } catch (e) { rec = null; }
    if (!rec || rec.v !== 1 || rec.user !== S.user.username || !Array.isArray(rec.wins) || !rec.wins.length) return;
    const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
    const cleanArgs = (a) => Object.fromEntries(Object.entries(a && typeof a === 'object' ? a : {})
      .filter(([k, v]) => k !== 'win' && typeof v === 'string' && k.length < 40 && v.length < 2048).slice(0, 20));
    const list = rec.wins.slice(-DESK_MAX_WINS);
    const eager = new Set(list.map((s, i) => (s && !s.min ? i : -1)).filter((i) => i >= 0).slice(-DESK_EAGER));
    const made = [];
    deskRestoring = true;
    try {
      list.forEach((s, i) => {
        if (!s || !window.LOS_app(s.app)) return;
        const w = openApp(s.app, cleanArgs(s.args), { sleep: !eager.has(i), keep: s.keep && typeof s.keep === 'object' ? s.keep : null, title: typeof s.title === 'string' ? s.title.slice(0, 200) : '' });
        if (!w || made.some(([x]) => x === w)) return;
        const mn = w.app.minSize || [360, 240];
        if (s.rect) w.rect = clampRect({ x: num(s.rect.x, w.rect.x), y: num(s.rect.y, w.rect.y), w: Math.max(mn[0], num(s.rect.w, w.rect.w)), h: Math.max(mn[1], num(s.rect.h, w.rect.h)) });
        if (s.max && !w.max) toggleMax(w); else applyRect(w);
        made.push([w, s, i]);
      });
      if (rec.tiles) {
        const r = (v) => Math.max(0.15, Math.min(0.85, num(v, 0.5)));
        T.x = r(rec.tiles.x); T.l.r = r(rec.tiles.l); T.r.r = r(rec.tiles.r);
      }
      made.forEach(([w, s]) => { if (s.tile && ZONES[s.tile] && !w.max) { const [side, slot] = ZONES[s.tile]; T[side][slot] = w.id; } });
      syncTiles();
      made.forEach(([w, s]) => { if (s.min) { w.min = true; w.el.classList.add('min'); } });
    } finally { deskRestoring = false; }
    const f = made.find(([, , i]) => i === rec.focused);
    if (f && !f[0].min) focus(f[0]); else focusTopmost();
  }

  /**
   * Window previews
   *
   * Resting the pointer on a running app in the dock or taskbar shows a card for each of its windows: its icon,
   * title, shape and a close button. A card doesn't draw a copy of the window, which would mean rendering every app
   * twice; hovering a card "peeks" at the real window instead (shown where it is, even when minimised, with the
   * others faded out). Nothing runs until the pointer rests on a button, and the cards are removed once it leaves.
   */
  const PV = { el: null, app: null, showT: 0, hideT: 0, peek: null };

  /**
   * The pictures on the cards
   *
   * An app that draws on a canvas (Board, a playing video in Media) hands over what it shows through
   * LiteOS.win.preview(fn), copied small on each hover (a few ms). Other windows get a snapshot taken when they are
   * minimised or lose focus: in idle time, one at a time, at most once every few seconds a window, kept as a small
   * JPEG (some 10 KB). A window holding another site's page (the Browser) or a very large page can't be copied
   * cheaply, so its card keeps the icon.
   *
   * The card's picture at twice its size, for sharp screens.
   */
  const SNAP_W = 384;

  /** A window is copied at most this often (ms). */
  const SNAP_GAP = 4000;

  /** Bigger pages keep the icon. */
  const SNAP_MAX_NODES = 5000;
  const snapQ = [];
  let snapBusy = false;
  const idle = window.requestIdleCallback ? (f) => window.requestIdleCallback(f, { timeout: 2000 }) : (f) => setTimeout(f, 200);
  function appPreview(w) {
    try {
      const fn = w.iframe.contentWindow.LiteOS && w.iframe.contentWindow.LiteOS.win._preview;
      const src = fn ? [].concat(fn() || []).filter(Boolean) : [];
      if (!src.length) return null;
      const sw = src[0].videoWidth || src[0].naturalWidth || src[0].width;
      const sh = src[0].videoHeight || src[0].naturalHeight || src[0].height;
      if (!sw || !sh) return null;
      const c = document.createElement('canvas');
      c.width = SNAP_W; c.height = Math.round(SNAP_W * sh / sw);
      const x = c.getContext('2d');
      src.forEach((s) => x.drawImage(s, 0, 0, c.width, c.height));
      return c;
    } catch (e) { return null; }
  }

  /**
   * Whether a window's page can be copied: our own page (not another origin), loaded (not still opening, or not
   * started yet), with no frames of other sites, not too large.
   */
  function snappable(w) {
    if (w.covered || w.asleep) return null;
    try {
      const doc = w.iframe.contentDocument;
      if (!doc || !doc.body || doc.querySelector('iframe, frame, embed, object')) return null;
      if (doc.getElementsByTagName('*').length > SNAP_MAX_NODES) return null;
      return doc;
    } catch (e) { return null; }
  }
  function snapLater(w) {
    if (!w || w.snapNo || Date.now() - Math.max(w.snapAt || 0, w.snapTry || 0) < SNAP_GAP || snapQ.includes(w)) return;
    snapQ.push(w);
    pumpSnaps();
  }
  function pumpSnaps() {
    if (snapBusy || !snapQ.length) return;
    snapBusy = true;
    idle(async () => {
      const w = snapQ.shift();
      try { if (wins.has(w.id) && !w.min) await snapshot(w); } finally { snapBusy = false; pumpSnaps(); }
    });
  }

  /**
   * Copy a window's page for its card. What each copy costs is measured for the browser's performance tools; if the
   * cards are open, the new copy shows at once. A page that can't be copied keeps the icon on its card.
   */
  async function snapshot(w) {
    w.snapTry = Date.now();
    const doc = snappable(w);
    if (!doc) return;
    const t0 = performance.now();
    try {
      const canvas = await drawPage(doc);
      if (!canvas) return;
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
      if (!blob || !wins.has(w.id)) return;
      if (w.snapUrl) URL.revokeObjectURL(w.snapUrl);
      w.snapUrl = URL.createObjectURL(blob);
      w.snapAt = Date.now();
      w.snapMs = Math.round(performance.now() - t0);
      w.snapKb = Math.round(blob.size / 1024);
      try { performance.measure('liteos:window-snapshot', { start: t0, detail: { app: w.app.id, kb: w.snapKb } }); } catch (e) { /* older browsers */ }
      if (PV.el && PV.app === w.app.id) previewShow(w.app.id);
    } catch (e) { w.snapNo = true; }
  }

  /**
   * A page drawn as a picture
   *
   * Its HTML and its own stylesheets go into an SVG image, which the browser lays out and paints by itself. Nothing
   * is worked out element by element; pictures the page shows are read once and kept for the next time as data: URLs
   * (an SVG image can't fetch anything), and canvases are copied small.
   */
  const snapImgs = new Map();
  const snapCss = new WeakMap();

  /**
   * A page's styles as text, skipping another site's stylesheet. Inside the image the page isn't the root, so :root
   * rules (the theme's colours) go to its <html>; a frozen picture shows things where they end up, not where an
   * animation starts.
   */
  function pageCss(doc) {
    const n = doc.styleSheets.length;
    const known = snapCss.get(doc);
    if (known && known.n === n) return known.text;
    const out = [];
    const walk = (sheet) => {
      let rules;
      try { rules = sheet.cssRules; } catch (e) { return; }
      for (const r of rules) { if (r.styleSheet) walk(r.styleSheet); else out.push(r.cssText); }
    };
    [...doc.styleSheets].forEach(walk);
    const text = out.join('\n').replace(/:root\b/g, 'html') +
      '\n*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }';
    snapCss.set(doc, { n, text });
    return text;
  }
  async function inlineImg(src) {
    if (!src || src.startsWith('data:')) return src;
    if (snapImgs.has(src)) return snapImgs.get(src);
    let url = '';
    try {
      const blob = await (await fetch(src, { credentials: 'same-origin' })).blob();
      if (blob.size < 512 * 1024) url = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = () => r(''); fr.readAsDataURL(blob); });
    } catch (e) { /* not ours, or gone */ }
    if (snapImgs.size > 400) snapImgs.clear();
    snapImgs.set(src, url);
    return url;
  }

  /**
   * Draw a page onto a small canvas through an SVG image. The clone doesn't carry over typed values, ticks and
   * canvas pictures, so those are copied into it first.
   */
  async function drawPage(doc) {
    const de = doc.documentElement;
    const width = de.clientWidth;
    const height = de.clientHeight;
    if (!width || !height) return null;
    const clone = de.cloneNode(true);
    clone.querySelectorAll('script, style, link, iframe, video, audio, noscript').forEach((n) => n.remove());
    const live = doc.querySelectorAll('input, textarea, select, canvas');
    const copy = clone.querySelectorAll('input, textarea, select, canvas');
    live.forEach((el, i) => {
      const c = copy[i];
      if (!c || c.tagName !== el.tagName) return;
      if (el.tagName === 'CANVAS') {
        const img = doc.createElement('img');
        img.setAttribute('style', c.getAttribute('style') || '');
        img.className = c.className;
        if (el.width && el.height) {
          const k = Math.min(1, 600 / el.width);
          const t = document.createElement('canvas');
          t.width = Math.max(1, Math.round(el.width * k)); t.height = Math.max(1, Math.round(el.height * k));
          try { t.getContext('2d').drawImage(el, 0, 0, t.width, t.height); img.src = t.toDataURL(); } catch (e) { /* tainted */ }
        }
        img.width = el.clientWidth; img.height = el.clientHeight;
        c.replaceWith(img);
      } else if (el.tagName === 'TEXTAREA') c.textContent = el.value;
      else if (el.tagName === 'SELECT') { if (c.options[el.selectedIndex]) c.options[el.selectedIndex].setAttribute('selected', ''); }
      else if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked) c.setAttribute('checked', ''); else c.removeAttribute('checked'); }
      else c.setAttribute('value', el.value);
    });
    await Promise.all([...clone.querySelectorAll('img')].map(async (im) => {
      const src = im.getAttribute('src');
      if (!src || src.startsWith('data:')) return;
      const url = await inlineImg(new URL(src, doc.baseURI).href);
      if (url) im.setAttribute('src', url); else im.removeAttribute('src');
      im.removeAttribute('srcset');
      im.removeAttribute('loading');
    }));
    const head = clone.querySelector('head') || clone.insertBefore(doc.createElement('head'), clone.firstChild);
    const st = doc.createElement('style');
    st.textContent = pageCss(doc);
    head.appendChild(st);
    clone.style.width = width + 'px';
    clone.style.height = height + 'px';
    const xml = new XMLSerializer().serializeToString(clone);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><foreignObject x="0" y="0" width="100%" height="100%">' + xml + '</foreignObject></svg>';
    {
      /** A data: address, not a blob: one: Chrome won't let a canvas be read after drawing a blob: SVG with HTML. */
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await img.decode();
      const c = document.createElement('canvas');
      c.width = SNAP_W;
      c.height = Math.round(SNAP_W * height / width);
      const x = c.getContext('2d');
      x.fillStyle = getComputedStyle(doc.body).backgroundColor || '#fff';
      x.fillRect(0, 0, c.width, c.height);
      x.drawImage(img, 0, 0, c.width, c.height);
      return c;
    }
  }
  function dropSnap(w) { if (w.snapUrl) URL.revokeObjectURL(w.snapUrl); w.snapUrl = null; }
  const pvList = (appId) => [...wins.values()].filter((w) => w.app.id === appId);

  /**
   * previewShow
   *
   * Show the cards for an app's windows, above its button and kept on screen. Each card has the window's shape. A
   * middle click closes the window, as on the Windows taskbar. A window never copied yet (the one in use) gets its
   * first snapshot now, in idle time.
   */
  function previewShow(appId) {
    clearTimeout(PV.showT);
    const btn = $('#bars [data-app="' + appId + '"]', root);
    const list = pvList(appId);
    if (!btn || !list.length || UI.pop || SW.open || root.classList.contains('dragging')) { previewHide(); return; }
    if (!PV.el) {
      PV.el = document.createElement('div');
      PV.el.className = 'win-previews glass';
      PV.el.setAttribute('role', 'listbox');
      PV.el.setAttribute('aria-label', 'Open windows');
      PV.el.addEventListener('mouseenter', () => clearTimeout(PV.hideT));
      PV.el.addEventListener('mouseleave', previewLeave);
      PV.el.addEventListener('mouseover', (e) => { const c = e.target.closest('[data-pv]'); peekWin(c ? wins.get(c.dataset.pv) : null); });
      PV.el.addEventListener('mousedown', (e) => e.preventDefault());
      PV.el.addEventListener('click', (e) => {
        const x = e.target.closest('[data-pvx]');
        const c = e.target.closest('[data-pv]');
        if (x) { previewClose(wins.get(x.dataset.pvx)); return; }
        const w = c && wins.get(c.dataset.pv);
        previewHide();
        if (w) { if (w.min) restore(w); else focus(w); }
      });
      PV.el.addEventListener('auxclick', (e) => { const c = e.button === 1 && e.target.closest('[data-pv]'); if (c) previewClose(wins.get(c.dataset.pv)); });
      root.appendChild(PV.el);
    }
    PV.app = appId;
    root.classList.add('pv-showing');
    PV.el.innerHTML = list.map((w) => {
      const r = w.el.getBoundingClientRect();
      const ratio = w.min || !r.width ? 1.6 : Math.max(1, Math.min(2.2, r.width / r.height));
      return '<div class="pv-card' + (w.id === focusedId && !w.min ? ' on' : '') + '" data-pv="' + w.id + '" role="option" aria-label="' + esc(w.title || w.app.name) + '">' +
        '<div class="pv-head"><img src="' + w.app.img + '" alt="" draggable="false"><span>' + esc(w.title || w.app.name) + '</span>' +
        '<button class="pv-x" data-pvx="' + w.id + '" aria-label="Close window" title="Close">' + ICON('window.close', 11) + '</button></div>' +
        '<div class="pv-body' + (w.snapUrl ? ' pic' : '') + '" data-pvb="' + w.id + '" style="aspect-ratio:' + ratio.toFixed(2) + '">' +
        (w.snapUrl ? '<img class="shot" src="' + w.snapUrl + '" alt="" draggable="false">' : '<img src="' + w.app.img + '" alt="" draggable="false">') +
        (w.min ? '<small>Minimised</small>' : w.dirty ? '<small>Unsaved changes</small>' : '') + '</div></div>';
    }).join('');
    list.forEach((w) => {
      const c = appPreview(w);
      const body = c && $('[data-pvb="' + w.id + '"]', PV.el);
      if (body) { body.classList.add('pic'); c.className = 'shot'; const old = $('img', body); if (old) old.replaceWith(c); else body.prepend(c); }
      else if (!c && !w.snapUrl && !w.min) snapLater(w);
    });
    const b = btn.getBoundingClientRect();
    const rr = root.getBoundingClientRect();
    const pw = PV.el.offsetWidth;
    PV.el.style.left = Math.max(8, Math.min(rr.width - pw - 8, b.left - rr.left + b.width / 2 - pw / 2)) + 'px';
    PV.el.style.bottom = (rr.bottom - b.top + 8) + 'px';
  }
  function previewLeave() { clearTimeout(PV.showT); clearTimeout(PV.hideT); PV.hideT = setTimeout(previewHide, 300); }
  function previewHide() {
    clearTimeout(PV.showT); clearTimeout(PV.hideT);
    peekWin(null);
    root.classList.remove('pv-showing');
    if (PV.el) { PV.el.remove(); PV.el = null; }
    PV.app = null;
  }

  /** Close a window from its card. One with unsaved changes puts the cards away: its question comes up over it. */
  async function previewClose(w) {
    if (!w) return;
    const appId = w.app.id;
    peekWin(null);
    if (w.dirty) previewHide();
    const closed = await closeWin(w);
    if (closed && PV.el && PV.app === appId) { if (pvList(appId).length) previewShow(appId); else previewHide(); }
  }
  function peekWin(w) {
    if (PV.peek === w) return;
    if (PV.peek) PV.peek.el.classList.remove('peeked');
    const was = !!PV.peek;
    PV.peek = w && wins.has(w.id) ? w : null;
    root.classList.toggle('win-peek', !!PV.peek);
    if (PV.peek) PV.peek.el.classList.add('peeked');

    /** The faded windows come back with the same fade, not all at once. */
    clearTimeout(PV.unpeekT);
    if (was && !PV.peek) { root.classList.add('win-unpeek'); PV.unpeekT = setTimeout(() => root.classList.remove('win-unpeek'), 400); }
    else root.classList.remove('win-unpeek');
  }

  /** A window settles once its fade-in is over (.win.settled in os.css). */
  root.addEventListener('animationend', (e) => { if (e.animationName === 'winIn' && e.target.classList.contains('win')) e.target.classList.add('settled'); });

  /**
   * The cards come up after a short rest on an app's button; moving along the bar while they show switches straight
   * away. Pressing the button itself (open, cycle, its menu) puts the cards away.
   */
  root.addEventListener('mouseover', (e) => {
    const b = e.target.closest && e.target.closest('#bars [data-app]');
    if (!b) return;
    clearTimeout(PV.hideT);
    if (PV.el && PV.app === b.dataset.app) return;
    clearTimeout(PV.showT);
    PV.showT = setTimeout(() => previewShow(b.dataset.app), PV.el ? 0 : 450);
  });
  root.addEventListener('mouseout', (e) => {
    const b = e.target.closest && e.target.closest('#bars [data-app]');
    if (!b || (e.relatedTarget && b.contains(e.relatedTarget))) return;
    clearTimeout(PV.showT);
    if (PV.el) previewLeave();
  });
  root.addEventListener('mousedown', (e) => { if (e.target.closest && e.target.closest('#bars [data-app]')) previewHide(); }, true);

  /**
   * Jump lists
   *
   * Jump list for a dock / taskbar app: quick places, recent items, tasks, then window controls.
   */
  let recentCache = { at: 0, list: [] };

  /** Recent files, kept for a few seconds; offline, the old list is kept. */
  async function recentFiles() {
    if (Date.now() - recentCache.at < 8000) return recentCache.list;
    try { recentCache = { at: Date.now(), list: await api('fs.recent') }; } catch (e) { /* offline: keep old */ }
    return recentCache.list;
  }

  const PLACE_ITEMS = [['Home', '/', 'place.home'], ['Desktop', '/Desktop', 'place.desktop'], ['Documents', '/Documents', 'place.documents'],
    ['Downloads', '/Downloads', 'place.downloads'], ['Pictures', '/Pictures', 'place.pictures'], ['Music', '/Music', 'place.music'], ['Videos', '/Videos', 'place.videos']];

  function fileItem(entry, appId, args) {
    return { label: entry.name, img: window.LOS_sysIcon(window.LOS_fileRole(entry)), title: entry.path, action: () => openApp(appId, args || { path: entry.path }) };
  }

  /** Show an app's jump list (see above). Archives keeps its own list of the archives opened (its state file), newest first. */
  async function appMenu(appId, anchor) {
    const app = window.LOS_app(appId);
    if (!app) return;
    const list = [...wins.values()].filter((w) => w.app.id === appId);
    const pinned = (set().pinned || []).includes(appId);
    const recent = await recentFiles();
    const mine = recent.filter((f) => { const a2 = window.LOS_appForFile(f.name); return a2 && a2.id === appId; }).slice(0, 6);
    const items = [];
    const section = (title, rows) => { if (rows.length) { items.push({ header: title }); rows.forEach((r) => items.push(r)); } };

    if (appId === 'files') {
      section('Pinned', PLACE_ITEMS.map(([n, path, role]) => ({ label: n, img: window.LOS_sysIcon(role), action: () => openApp('files', { path }) }))
        .concat([{ label: 'Trash', icon: 'trash', color: '#8C929C', action: () => openApp('files', { path: 'trash:' }) }]));
      const folders = [...new Set(recent.map((f) => parent(f.path)))].filter((d) => !PLACE_ITEMS.some((p) => p[1] === d)).slice(0, 6);
      section('Frequent', folders.map((d) => ({ label: baseName(d), icon: 'folder', color: '#DC8B16', title: d, action: () => openApp('files', { path: d }) })));
    } else if (appId === 'settings') {
      section('Settings', [['personalisation', 'Personalisation', 'palette'], ['taskbar', 'Taskbar', 'taskbar'], ['storage', 'Storage', 'storage'], ['account', 'Accounts', 'user']]
        .concat(S.user && (S.user.can ? S.user.can.admin : S.user.role === 'admin') ? [['system', 'System', 'server']] : [])
        .map(([id, n, ic]) => ({ label: n, icon: ic, action: () => openApp('settings', { section: id }) })));
    } else if (appId === 'notes') {
      const notes = recent.filter((f) => f.path.startsWith('/Notes/')).slice(0, 6);
      section('Recent notes', notes.map((f) => ({ label: f.name.replace(/\.(md|txt)$/i, ''), icon: 'note', color: '#C98F05', title: f.path, action: () => openApp('notes', { path: f.path }) })));
    } else if (appId === 'archives') {
      let opened = [];
      try { opened = (JSON.parse((await api('fs.read', undefined, { path: '/.apps/archives/state.json', track: '0' })).content).recent || []).slice(0, 6); } catch (e) { opened = []; }
      section('Recent', opened.map((p) => fileItem({ name: baseName(p), path: p, type: 'file' }, 'archives')));
      if (!opened.length) items.push({ note: 'Archives you open will show up here.' });
    } else if (appId === 'media') {
      section('Library', [['Pictures', '/Pictures', 'image', '#C9306B'], ['Music', '/Music', 'music', '#DD630A'], ['Videos', '/Videos', 'video', '#6B4CCB']]
        .map(([n, path, ic, col]) => ({ label: n, icon: ic, color: col, action: () => openApp('files', { path }) })));
      section('Recent', mine.map((f) => fileItem(f, 'media')));
    } else {
      section('Recent', mine.map((f) => fileItem(f, appId)));
    }

    const TASKS = {
      documents: [['New document', 'plus', () => openApp('documents')]],
      sheets: [['New spreadsheet', 'plus', () => openApp('sheets')]],
      slides: [['New presentation', 'plus', () => openApp('slides')]],
      board: [['New whiteboard', 'plus', () => openApp('board')]],
      notes: [['New note', 'plus', () => openApp('notes', { new: '1' })]],
      code: [['New file', 'plus', () => openApp('code')], ['Open folder…', 'open', async () => { const d = await fileDialog('folder', { title: 'Open folder' }); if (d) openApp('code', { folder: d }); }]],
      browser: [['New tab', 'plus', () => openApp('browser')]],
      archives: [['New archive', 'plus', () => openApp('archives', { new: '1' })]],
    };
    if (TASKS[appId]) section('Tasks', TASKS[appId].map(([n, ic, fn]) => ({ label: n, icon: ic, action: fn })));
    if (items.length && !mine.length && !['files', 'settings', 'media', 'notes', 'archives'].includes(appId) && app.exts.length) {
      items.push({ note: 'Files you open in ' + app.name + ' will show up here.' });
    }

    if (items.length) items.push('sep');
    items.push({ label: app.name, img: app.img, disabled: !!(app.single && list.length), title: app.single ? '' : 'Open a new window', action: () => openApp(appId) });
    items.push({ label: pinned ? 'Unpin from taskbar' : 'Pin to taskbar', icon: pinned ? 'unpin' : 'pin', action: () => {
      const p = (set().pinned || []).slice();
      saveSettings({ pinned: pinned ? p.filter((x) => x !== appId) : p.concat(appId) });
    } });
    if (list.length) items.push({ label: list.length > 1 ? 'Close all windows' : 'Close window', icon: 'x', action: () => list.forEach((w) => closeWin(w)) });

    const r = anchor.getBoundingClientRect();
    const floating = set().taskbar !== 'classic';
    showMenu(items, { x: floating ? r.left + r.width / 2 - 130 : r.left, y: r.top - 8, above: true }, null, 'jump');
  }


  /**
   * Menus, toasts, dialogs
   *
   * The menus themselves (submenus, keyboard, the current-choice dot) live in menu.js, shared with the apps.
   */
  function showMenu(items, at, onClose, cls) {
    window.LOS_menu.open(items, at, { onClose, cls, parent: root, onError: (e) => notify(e.message, { type: 'error', title: 'Action failed' }) });
  }
  function hideMenu() { window.LOS_menu.close(); }

  /** Short notification chime (Web Audio; no sound files needed). */
  let audioCtx = null;
  function chime(type) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const vol = (set().muted ? 0 : (set().volume == null ? 80 : set().volume)) / 100 * 0.25;
      if (!vol) return;
      const notes = type === 'error' ? [440, 330] : [660, 880];
      notes.forEach((f, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        const t = audioCtx.currentTime + i * 0.12;
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        o.connect(g); g.connect(audioCtx.destination); o.start(t); o.stop(t + 0.32);
      });
    } catch (e) { /* audio unavailable */ }
  }

  /**
   * Notification toast: header (app icon + name + close), optional image on the left,
   * optional bold title and the message. opts: { type, title, image, imageShape: 'round', preview (a large picture
   * above the text, e.g. a screenshot: a blob: or data: image URL), onPreview (clicking the picture; closes it),
   * win, app, actions: [{ label, action }] } (buttons along the bottom, like a native toast's; each closes it),
   * urgent: true (an alarm or a timer: shown even with Do not disturb on, and kept until a button closes it),
   * onClose (told once however it closes: a button, ×, timing out; e.g. to stop an alarm's sound).
   * Returns a function that closes it.
   *
   * An image may be a path on the user's drive; a broken one hides the image area. Every notification has a title and
   * a description, like a native toast. No status icons. A preview fills the top edge to edge, above the app's name,
   * as a native toast's hero image. One with buttons (or an error) stays longer, for time to reach a button. With more
   * than four, the oldest goes (never an alarm still ringing). Every notification is kept in the history (under the
   * clock, or the bell), shown or not.
   */
  function notify(message, opts) {
    opts = opts || {};
    const type = opts.type || 'info';
    const quiet = !!(S.settings && S.settings.dnd && type !== 'error' && !opts.urgent);
    const box = $('.toasts', root) || (() => { const t = document.createElement('div'); t.className = 'toasts'; root.appendChild(t); return t; })();
    const w = opts.win ? wins.get(opts.win) : null;
    const app = w ? w.app : (opts.app ? window.LOS_app(opts.app) : null);
    const srcName = app ? app.name : (S.system.instanceName || 'LiteOS');
    const srcIcon = app ? app.img : 'assets/img/kite-blue.svg';
    let img = opts.image ? String(opts.image) : '';
    if (img.startsWith('/')) img = rawUrl(img);
    if (img && !/^(https?:|data:image\/|blob:|assets\/)/i.test(img)) img = '';
    const title = opts.title || ({ success: 'Done', error: 'Something went wrong' })[type] || 'Notification';
    message = message == null ? '' : String(message);
    const firstAction = Array.isArray(opts.actions) ? opts.actions.find((a) => a && typeof a.action === 'function') : null;
    keepNote({
      app: app ? app.id : null, name: srcName, icon: srcIcon, title, message, type,
      open: typeof opts.onPreview === 'function' ? opts.onPreview : firstAction ? firstAction.action : app ? () => openApp(app.id) : null,
    });
    if (quiet) return () => {};
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    const preview = opts.preview && /^(blob:|data:image\/)/i.test(String(opts.preview)) ? String(opts.preview) : '';
    el.innerHTML = (preview ? '<button type="button" class="nt-preview"' + (typeof opts.onPreview === 'function' ? '' : ' disabled') + ' aria-label="Open"><img src="' + esc(preview) + '" alt=""></button>' : '') +
      '<div class="nt-head"><img src="' + esc(srcIcon) + '" alt=""><span>' + esc(srcName) + '</span>' +
      '<button class="nt-x nt-more" aria-label="More options" title="More options">' + ICON('more', 14) + '</button>' +
      '<button class="nt-x nt-close" aria-label="Dismiss" title="Dismiss">' + ICON('window.close', 13) + '</button></div>' +
      '<div class="nt-body">' + (img ? '<img class="nt-img' + (opts.imageShape === 'round' ? ' round' : '') + '" src="' + esc(img) + '" alt="">' : '') +
      '<div class="nt-text"><b>' + esc(title) + '</b>' + (message ? '<p>' + esc(message) + '</p>' : '') + '</div></div>';
    const actions = Array.isArray(opts.actions) ? opts.actions.filter((a) => a && a.label).slice(0, 3) : [];
    if (actions.length) {
      const row = document.createElement('div');
      row.className = 'nt-actions';
      actions.forEach((a) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn';
        b.textContent = a.label;
        b.addEventListener('click', () => { close(); if (typeof a.action === 'function') { try { a.action(); } catch (err) { console.error(err); } } });
        row.appendChild(b);
      });
      el.appendChild(row);
    }
    const pv = el.querySelector('.nt-preview');
    if (pv && typeof opts.onPreview === 'function') pv.addEventListener('click', () => { const f = opts.onPreview; close(); try { f(); } catch (err) { console.error(err); } });
    const imgEl = el.querySelector('.nt-img');
    if (imgEl) imgEl.addEventListener('error', () => imgEl.remove());
    box.appendChild(el);
    let timer = null;
    const close = () => {
      clearTimeout(timer); el.classList.add('out'); setTimeout(() => el.remove(), 220);
      if (typeof opts.onClose === 'function') { const f = opts.onClose; opts.onClose = null; try { f(); } catch (err) { console.error(err); } }
    };
    const secs = Math.max(5, +(set().notifyTimeout || 5));
    const arm = () => { if (opts.urgent) return; timer = setTimeout(close, (type === 'error' || actions.length ? Math.max(10, secs) : secs) * 1000); };
    if (set().notifySound && !opts.urgent) chime(type);
    if (set().flashOnNotify) { const f = document.createElement('div'); f.className = 'a11y-flash'; document.body.appendChild(f); setTimeout(() => f.remove(), 600); }
    el.addEventListener('mouseenter', () => clearTimeout(timer));
    el.addEventListener('mouseleave', arm);
    el.querySelector('.nt-close').addEventListener('click', close);
    el.querySelector('.nt-more').addEventListener('click', (e) => {
      e.stopPropagation();
      clearTimeout(timer);
      const r = e.currentTarget.getBoundingClientRect();
      showMenu([
        { label: 'Turn on Do not disturb', icon: 'bell', action: () => { saveSettings({ dnd: true }); close(); } },
        { label: 'Notification settings', icon: 'settings', action: () => { openApp('settings', { section: 'notifications' }); close(); } },
      ], { x: r.left - 180, y: r.bottom + 4 }, arm);
    });
    arm();
    if (opts.urgent) el.dataset.urgent = '';
    const all = box.querySelectorAll('.toast:not(.out):not([data-urgent])');
    if (all.length > 4) all[0].remove();
    return close;
  }


  /**
   * System dialog. A native <dialog> opened with showModal(): the browser traps focus and
   * makes the rest of the shell inert. Escape cancels (resolves null), focus returns to where it was afterwards.
   * `build(box, done)` fills it with .dlg-title / .dlg-body / .dlg-actions. Escape reaches only the topmost dialog
   * (it holds focus), so a confirm over the file picker closes just the confirm.
   */
  function modal(build, cls) {
    return new Promise((resolve) => {
      const box = document.createElement('dialog');
      box.className = 'dlg ' + (cls || '');
      root.appendChild(box);
      const prevFocus = document.activeElement;
      let closed = false;
      const done = (v) => {
        if (closed) return;
        closed = true;
        try { box.close(); } catch (e) { /* ignore */ }
        box.remove();
        if (prevFocus && prevFocus.focus) try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
        resolve(v);
      };
      box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); } });
      box.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
      build(box, done);
      const title = $('.dlg-title', box);
      if (title) { title.id = 'dlg-t-' + Math.random().toString(36).slice(2, 8); box.setAttribute('aria-labelledby', title.id); }
      const body = $('.dlg-body', box);
      if (body && body.textContent.trim() && !cls) { body.id = 'dlg-b-' + Math.random().toString(36).slice(2, 8); box.setAttribute('aria-describedby', body.id); }
      const want = $('[autofocus]', box) || $('.is-default', box);
      box.showModal();
      if (want) want.focus({ preventScroll: true });
    });
  }

  /** Buttons for a dialog's action row: secondary ones first, the default (main) one last. */
  function dlgButtons(list) {
    return '<div class="dlg-actions">' + list.map((b) => '<button class="btn' + (b.cls ? ' ' + b.cls : '') + '"' +
      (b.type ? ' type="' + b.type + '"' : ' type="button"') + (b.v != null ? ' data-v="' + b.v + '"' : '') + (b.focus ? ' autofocus' : '') + '>' + esc(b.label) + '</button>').join('') + '</div>';
  }

  /**
   * Message boxes
   *
   * Alert, confirm and prompt look and behave like a desktop's message box: a small window of its own with the
   * app's name in a title bar (drag it by that bar), led by an icon for the kind of message (error, warning…) or
   * the app's own, and the buttons in a footer. Asked for by an app, it belongs to that app's window: only that
   * window is blocked (no dimming of the screen; the rest of the desktop stays usable), it sits over it, and a click
   * on the blocked window brings it back with a flash and a sound. Asked for by the shell itself, it blocks the
   * whole desktop.
   */
  const MSG_ICON = { error: 'status.error', warning: 'status.warning', info: 'status.info', question: 'status.question' };
  let msgAudio = null;

  /**
   * A short system sound: a low tone for errors and warnings, a soft one otherwise (and when a blocked window is
   * clicked).
   */
  function msgSound(kind) {
    if (S.settings && S.settings.muted) return;
    try {
      msgAudio = msgAudio || new (window.AudioContext || window.webkitAudioContext)();
      if (msgAudio.state === 'suspended') msgAudio.resume();
      const t = msgAudio.currentTime + 0.01;
      const tone = (f, at, len, vol) => {
        const o = msgAudio.createOscillator();
        const g = msgAudio.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(vol, at + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, at + len);
        o.connect(g).connect(msgAudio.destination);
        o.start(at);
        o.stop(at + len + 0.05);
      };
      if (kind === 'error' || kind === 'warning') { tone(660, t, 0.35, 0.18); tone(440, t + 0.09, 0.45, 0.16); }
      else tone(880, t, 0.3, 0.12);
    } catch (e) { /* no sound here */ }
  }

  /**
   * A message box. o: { kind ('error'|'warning'|'info'|'question'), title, message, bodyHtml, buttons
   * ([{ label, v, cls, focus }]), cancel (the value Escape and the close button give) }; winId: the app window asking.
   * build(box, done) may wire more (a prompt's field). -> the value of the button pressed.
   *
   * If the window that asked was closed meanwhile, its message goes with it. The title bar has the kind of message's
   * icon (an error, a warning…) before the program's name, else the app's icon.
   */
  function msgBox(o, winId, build) {
    const owner = winId && wins.get(winId);
    if (winId && !owner) return Promise.resolve(o.cancel);
    const app = owner ? owner.app : null;
    const kind = MSG_ICON[o.kind] ? o.kind : null;
    const html =
      '<div class="msg-head">' + (kind ? '<img src="' + esc(window.LOS_sysIcon(MSG_ICON[kind])) + '" alt="" width="16" height="16">' : app ? '<img src="' + esc(app.img) + '" alt="" width="16" height="16">' : '') +
        '<span class="msg-cap">' + esc(app ? app.name : 'LiteOS') + '</span>' +
        '<button class="ibtn msg-close" type="button" data-msg-close aria-label="Close">' + ICON('window.close', 14) + '</button></div>' +
      '<div class="msg-main">' +
        '<div class="msg-text">' + (o.title ? '<h2 class="dlg-title">' + esc(o.title) + '</h2>' : '') +
        (o.bodyHtml != null ? '<div class="dlg-body">' + o.bodyHtml + '</div>' : o.message ? '<p class="dlg-body">' + esc(o.message) + '</p>' : '') + '</div></div>' +
      dlgButtons(o.buttons).replace('class="dlg-actions"', 'class="dlg-actions msg-foot"');
    const wire = (box, done) => {
      box.innerHTML = html;
      box.addEventListener('click', (e) => {
        if (e.target.closest('[data-msg-close]')) { done(o.cancel); return; }
        const b = e.target.closest('[data-v]');
        if (b && b.type !== 'submit') done(b.dataset.v);
      });
      if (build) build(box, done);
      if (kind === 'error' || kind === 'warning') msgSound(kind);
    };
    if (!owner) return modal(wire, 'msgbox').then((v) => (v === null ? o.cancel : v));
    return ownedBox(owner, wire, o.cancel);
  }

  /**
   * A message box that blocks one window: shown over the middle of it (kept on screen), its own z-order just above
   * it, draggable by its title bar. A sheet over the blocked window takes every click and points back to the box.
   * Keys stay in the box: Escape gives the cancel value, Tab goes round its controls.
   */
  function ownedBox(w, wire, cancelValue) {
    return new Promise((resolve) => {
      if (w.min) restore(w);
      focus(w);
      const box = document.createElement('dialog');
      box.className = 'dlg msgbox owned';
      const sheet = document.createElement('div');
      sheet.className = 'win-blocked';
      w.el.appendChild(sheet);
      w.el.parentNode.appendChild(box);
      const prevFocus = document.activeElement;
      let closed = false;
      const done = (v) => {
        if (closed) return;
        closed = true;
        try { box.close(); } catch (e) { /* ignore */ }
        box.remove();
        sheet.remove();
        if (w.blocker && w.blocker.box === box) w.blocker = null;
        if (wins.has(w.id)) { focus(w); try { w.iframe.contentWindow.focus(); } catch (e) { /* ignore */ } }
        else if (prevFocus && prevFocus.focus) try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
        resolve(v);
      };
      w.blocker = { box, cancel: () => done(cancelValue) };
      wire(box, done);
      const title = $('.dlg-title', box) || $('.msg-cap', box);
      title.id = 'dlg-t-' + Math.random().toString(36).slice(2, 8);
      box.setAttribute('aria-labelledby', title.id);
      box.setAttribute('role', 'alertdialog');
      box.setAttribute('aria-modal', 'true');
      box.show();
      const r = w.el.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      const left = Math.max(8, Math.min(window.innerWidth - b.width - 8, r.left + (r.width - b.width) / 2));
      const top = Math.max(8, Math.min(window.innerHeight - b.height - 8, r.top + Math.min(r.height * 0.3, (r.height - b.height) / 2)));
      Object.assign(box.style, { left: left + 'px', top: top + 'px', zIndex: String(++zTop) });
      const want = $('[autofocus]', box) || $('.is-default', box) || $('button', box);
      if (want) want.focus({ preventScroll: true });
      const flash = () => {
        focus(w);
        box.style.zIndex = String(++zTop);
        box.classList.remove('flash');
        void box.offsetWidth;
        box.classList.add('flash');
        msgSound('info');
        const f = $('[autofocus]', box) || $('.is-default', box) || $('button', box);
        if (f) f.focus({ preventScroll: true });
      };
      sheet.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); flash(); });
      w.blocker.flash = flash;
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(cancelValue); return; }
        if (e.key !== 'Tab') return;
        const list = [...box.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent);
        if (!list.length) return;
        const i = list.indexOf(document.activeElement);
        const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : (i === list.length - 1 ? 0 : i + 1);
        e.preventDefault();
        list[next].focus();
      });
      box.addEventListener('pointerdown', () => { box.style.zIndex = String(++zTop); });
      const head = $('.msg-head', box);
      head.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('button')) return;
        e.preventDefault();
        const sx = e.clientX, sy = e.clientY;
        const ox = box.offsetLeft, oy = box.offsetTop;
        const move = (ev) => {
          box.style.left = Math.max(-box.offsetWidth + 80, Math.min(window.innerWidth - 80, ox + ev.clientX - sx)) + 'px';
          box.style.top = Math.max(0, Math.min(window.innerHeight - 40, oy + ev.clientY - sy)) + 'px';
        };
        const up = () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); };
        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', up, true);
      });
    });
  }

  /**
   * Confirm. With `danger: true` the action is destructive: its button shows danger text and Cancel becomes the
   * default, so Enter never destroys anything by accident.
   */
  function confirmDialog(o, winId) {
    const danger = !!o.danger;
    return msgBox({
      kind: o.kind || (danger ? 'warning' : 'question'), title: o.title || 'Are you sure?', message: o.message, cancel: '0',
      buttons: danger
        ? [{ label: o.okLabel || 'OK', v: 1, cls: 'btn-danger-text' }, { label: o.cancelLabel || 'Cancel', v: 0, cls: 'is-default', focus: true }]
        : [{ label: o.cancelLabel || 'Cancel', v: 0 }, { label: o.okLabel || 'OK', v: 1, cls: 'is-default', focus: true }],
    }, winId).then((v) => v === '1');
  }

  function promptDialog(o, winId) {
    return msgBox({
      title: o.title || 'Enter a value', cancel: null,
      bodyHtml: '<form class="msg-form"><label class="field">' + (o.label ? '<span>' + esc(o.label) + '</span>' : '') +
        '<input class="input" autofocus type="' + esc(o.type || 'text') + '" value="' + esc(o.value || '') + '"></label><button type="submit" hidden></button></form>',
      buttons: [{ label: 'Cancel', v: 0 }, { label: o.okLabel || 'OK', v: 'ok', cls: 'is-default' }],
    }, winId, (box, done) => {
      const input = $('input', box);
      const submit = () => done({ value: input.value });
      $('form', box).addEventListener('submit', (e) => { e.preventDefault(); submit(); });
      $('[data-v="ok"]', box).addEventListener('click', (e) => { e.stopPropagation(); submit(); });
      setTimeout(() => {
        input.focus();
        const dot = input.value.lastIndexOf('.');
        try { input.setSelectionRange(0, o.selectStem && dot > 0 ? dot : input.value.length); } catch (e) { /* number inputs */ }
      });
    }).then((v) => (v && typeof v === 'object' ? v.value : null));
  }

  function alertDialog(o, winId) {
    return msgBox({
      kind: o.kind || 'info', title: o.title || '', message: o.message || '', cancel: true,
      buttons: [{ label: o.okLabel || 'OK', v: 1, cls: 'is-default', focus: true }],
    }, winId).then(() => true);
  }

  /**
   * Printing (LiteLink)
   *
   * On a LiteLink device that allows printing, apps print a PDF through LiteOS's own dialog (host.print, OS.print
   * in the SDK): the device's printers, the options each one has, then LiteLink sends it. The device's queue covers
   * the whole LiteLink session, which several LiteOS users can share one after another, so LiteOS remembers each
   * user's own documents by the job ids it got back, and a user only ever sees and cancels those. Without LiteLink
   * printing, print resolves to false and the app prints the way it always did (window.print()).
   */
  const canPrint = () => devHas('print');
  const jobsKey = () => 'los.print.' + (S.user ? S.user.username : '');

  /** For this session only (sessionStorage, cleared at sign-out): nothing of an account outlives it in the browser. */
  function myJobs() { try { const l = JSON.parse(sessionStorage.getItem(jobsKey()) || '[]'); return Array.isArray(l) ? l : []; } catch (e) { return []; } }
  function saveJobs(list) { try { sessionStorage.setItem(jobsKey(), JSON.stringify(list.slice(-50))); } catch (e) { /* storage blocked */ } }
  const forgetJob = (id) => saveJobs(myJobs().filter((x) => x.job !== id));

  /**
   * This user's documents still waiting or printing: [{ job, printer, title, state, message }], with the printer's
   * name as chosen. Those that finished while away are forgotten.
   */
  async function printJobs() {
    if (!canPrint()) return [];
    const open = await DEV.ll.print.jobs();
    const mine = myJobs();
    saveJobs(mine.filter((m) => open.some((o) => o.job === m.job)));
    return open.filter((o) => mine.some((m) => m.job === o.job)).map((o) => {
      const m = mine.find((x) => x.job === o.job) || {};
      return Object.assign({}, o, { title: m.title || o.title, printer: m.printer || o.printer });
    });
  }
  async function cancelPrintJob(job) {
    if (!canPrint() || !myJobs().some((m) => m.job === job)) throw new Error('That document isn’t one of yours.');
    await DEV.ll.print.cancelJob(job);
  }

  /**
   * What happens to this user's documents after they're sent (the bridge's print-job events, started in
   * startDevice). Another user's, or one not LiteOS's, is left alone.
   */
  function printJobEvent(ev) {
    const mine = ev && myJobs().find((m) => m.job === ev.job);
    if (!mine) return;
    if (ev.state === 'stopped') notify('“' + mine.title + '” is waiting: ' + (ev.message || 'the printer stopped') + '.', { type: 'error', title: mine.printer });
    if (ev.state === 'done') { forgetJob(ev.job); notify('“' + mine.title + '” has printed.', { type: 'success', title: mine.printer }); }
    if (ev.state === 'cancelled') forgetJob(ev.job);
  }

  const isBlob = (x) => Object.prototype.toString.call(x) === '[object Blob]' || Object.prototype.toString.call(x) === '[object File]';

  /**
   * printDialog
   *
   * LiteOS's print dialog. -> { job, printer } once the printer's queue has it, null if cancelled, false without
   * printing. Copies and pages can start as the app's own print page had them (o.copies, o.pages). In the printer
   * list, a printer that can take documents now gets a faint green dot after its name (only there: the box shows
   * just the chosen printer's name); nothing else is said about it. A combo box's list shows printers with the
   * printer icon, the current choice shown by its background (no dot). Escape while sending closes the dialog, and
   * the half-sent PDF goes.
   */
  async function printDialog(pdf, o, winId) {
    if (DEV.readyP) await DEV.readyP;
    if (!canPrint()) return false;
    o = o || {};
    const blob = isBlob(pdf) ? pdf : new Blob([pdf], { type: 'application/pdf' });
    const title = String(o.title || 'Document').slice(0, 120);
    const caller = winId && wins.get(winId) ? wins.get(winId).app : null;
    const SIDES = [['one', 'One-sided'], ['long', 'Two-sided, flip on long edge'], ['short', 'Two-sided, flip on short edge']];
    const ORIENT = [['', 'Automatic'], ['portrait', 'Portrait'], ['landscape', 'Landscape']];
    return modal((box, done) => {
      let printers = null;
      let err = '';
      let sending = null;
      const v = { p: null, copies: Math.min(99, Math.max(1, Math.round(+o.copies) || 1)), pages: typeof o.pages === 'string' ? o.pages : '', sides: 'one', color: true, media: '', orient: '' };
      const pick = (p) => { v.p = p; v.sides = 'one'; v.color = !!p.color; v.media = p.mediaDefault || (p.media || [])[0] || ''; };
      const row = (label, ctl) => '<label class="pdlg-row"><span>' + esc(label) + '</span>' + ctl + '</label>';
      const takes = (p) => p && p.state !== 'stopped';
      const dot = '<i class="pdlg-dot" aria-hidden="true"></i>';
      const combo = (key, text) => '<button class="input pdlg-combo" type="button" data-pick="' + key + '" aria-haspopup="menu">' +
        '<span>' + esc(text) + '</span>' + ICON('down', 14) + '</button>';
      function draw(status) {
        let body;
        if (!printers) body = '<p class="pdlg-note">' + esc(err || 'Finding printers…') + '</p>';
        else if (!printers.length) body = '<p class="pdlg-note">' + esc(err || 'No printers are set up on this device. Printers are added in LiteLink’s Settings.') + '</p>';
        else {
          const p = v.p;
          body = row('Printer', combo('printer', p.name)) +
            (p.state === 'stopped' && p.message ? '<p class="pdlg-note warn">' + esc(p.message) + '</p>' : '') +
            row('Copies', '<input class="input" type="number" data-k="copies" min="1" max="99" value="' + v.copies + '">') +
            row('Pages', '<input class="input" data-k="pages" placeholder="All" spellcheck="false" value="' + esc(v.pages) + '">') +
            (p.duplex ? row('Sides', combo('sides', SIDES.find((s) => s[0] === v.sides)[1])) : '') +
            (p.color ? row('Colour', combo('color', v.color ? 'Colour' : 'Black and white')) : '') +
            ((p.media || []).length ? row('Paper size', combo('media', v.media || 'Printer default')) : '') +
            row('Orientation', combo('orient', ORIENT.find((x) => x[0] === v.orient)[1]));
        }
        const ready = printers && printers.length;
        box.innerHTML = '<div class="pdlg-head">' + (caller ? '<img src="' + esc(caller.img) + '" alt="" width="16" height="16">' : '') +
          '<h2 class="dlg-title">Print “' + esc(title) + '”</h2></div><div class="dlg-body">' + body + '</div>' +
          '<div class="dlg-actions">' + (status ? '<span class="pdlg-status">' + esc(status) + '</span>' : '') +
          (ready ? '<button class="btn" type="button" data-b="cancel">Cancel</button><button class="btn is-default" type="button" data-b="print"' + (sending ? ' disabled' : '') + '>Print</button>'
            : '<button class="btn is-default" type="button" data-b="cancel">' + (printers ? 'Close' : 'Cancel') + '</button>') + '</div>';
        const d = $('.is-default', box);
        if (d && !sending) d.focus({ preventScroll: true });
      }
      function menu(btn) {
        const p = v.p;
        const lists = {
          printer: printers.map((x) => [x, x.name]),
          sides: SIDES, color: [[true, 'Colour'], [false, 'Black and white']],
          media: (p.media || []).map((m) => [m, m]), orient: ORIENT,
        };
        const key = btn.dataset.pick;
        const cur = { printer: p, sides: v.sides, color: v.color, media: v.media, orient: v.orient }[key];
        const r = btn.getBoundingClientRect();
        window.LOS_menu.open(lists[key].map(([val, label]) => Object.assign({ label, action: () => {
          if (key === 'printer') pick(val); else v[key] = val;
          draw();
        } }, key === 'printer' ? { icon: 'device.printer' } : {})), { x: r.left, y: r.bottom + 2 }, { parent: box, cls: 'pdlg-menu' });
        const m = $('.pdlg-menu', box);
        if (m) {
          m.style.minWidth = r.width + 'px';
          const at = lists[key].findIndex(([val]) => val === cur);
          const items = m.querySelectorAll('.menu-item');
          if (items[at]) items[at].classList.add('is-current');
          if (key === 'printer') printers.forEach((x, i) => { if (takes(x) && items[i]) items[i].insertAdjacentHTML('beforeend', dot); });
        }
      }
      function send() {
        const p = v.p;
        const pages = v.pages.replace(/\s+/g, '');
        if (pages && !/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(pages)) { draw('Pages must look like 1-3,5'); return; }
        const copies = Math.round(+v.copies);
        if (!(copies >= 1 && copies <= 99)) { draw('Copies must be from 1 to 99'); return; }
        const opts = { title, copies, onProgress: (x) => { if (sending) draw('Sending… ' + (x.total ? Math.round((x.sent / x.total) * 100) + '%' : '')); } };
        if (pages) opts.pages = pages;
        if (p.duplex) opts.duplex = v.sides;
        if (p.color) opts.color = v.color;
        if (v.media && (p.media || []).includes(v.media)) opts.media = v.media;
        if (v.orient) opts.orientation = v.orient;
        sending = DEV.ll.print.print(p.id, blob, opts);
        draw('Sending…');
        sending.done.then((r) => {
          const mine = myJobs().filter((x) => x.job !== r.job).concat({ job: r.job, printer: p.name, title, at: Date.now() });
          saveJobs(mine);
          sending = null;
          done({ job: r.job, printer: p.id });
          notify('“' + title + '” was sent to ' + p.name + '.', { title: 'Printing' });
        }, (e) => {
          sending = null;
          if (e && e.cancelled) return;
          draw(e.message);
        });
      }
      box.addEventListener('input', (e) => { const k = e.target.dataset && e.target.dataset.k; if (k) v[k] = e.target.value; });
      box.addEventListener('click', (e) => {
        const t = e.target.closest('button');
        if (!t || t.disabled) return;
        if (t.dataset.pick && !sending) menu(t);
        else if (t.dataset.b === 'print') send();
        else if (t.dataset.b === 'cancel') { if (sending) sending.cancel(); sending = null; done(null); }
      });
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && sending) { sending.cancel(); sending = null; }
        if (e.key === 'Enter' && e.target.matches('input') && printers && printers.length && !sending) { e.preventDefault(); send(); }
      }, true);
      draw();
      DEV.ll.print.printers().then((list) => { printers = list || []; if (printers.length) pick(printers.find((x) => x.default) || printers[0]); draw(); },
        (e) => { err = e.message; printers = []; draw(); });
    }, 'dlg-wide pdlg');
  }

  /**
   * File picker
   *
   * USB drives of a LiteLink thin client (usb.js), shown in the picker's Places below the folders: none off a
   * LiteLink device or with USB drives off for the connection, so the picker is then as it always was.
   */
  const USB = window.LOS_usb || null;
  const isUsbPath = (p) => !!(USB && USB.isUsb(p));

  /** Open pickers' redraws, called when a drive is plugged in, pulled out or ejected. */
  const pickerDrives = new Set();
  if (USB) USB.onChange(() => pickerDrives.forEach((fn) => fn()));

  const fmtWhen = (ts) => {
    if (!ts) return '';
    const d = new Date(ts * 1000);
    return d.toLocaleDateString([], { year: 'numeric', month: 'numeric', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  /** The Type column: "File folder", or the app that opens it ("Sheets file"), or the extension ("PNG file"). */
  const typeName = (e) => {
    if (e.type === 'dir') return 'File folder';
    const app = window.LOS_appForFile(e.name);
    const ext = (e.ext || String(e.name).split('.').pop() || '').toLowerCase();
    return app ? app.name + ' file' : (ext ? ext.toUpperCase() + ' file' : 'File');
  };

  /**
   * File picker, laid out like the Windows Open / Save As window: a title bar (the calling app's icon, the title, ×),
   * back / forward / up, the address with its crumbs, refresh and search, a "New folder" command, the places and a
   * details list, then "File name" and the file type, with the main button and Cancel.
   * mode: 'open' | 'save' | 'folder'. Resolves to a path or null; an open with o.multiple resolves to a list of paths
   * (Ctrl + click adds or removes a file, Shift + click takes a run of them, as in Explorer) or null.
   *
   * The kinds in the type box are a save's formats ({types: [{label, ext}]}, or the one ext), or the kinds an open
   * accepts. Home (the Quick access folders) and This PC (the drives) are pages of the pane, not folders: nothing is
   * saved there. The folder above a drive's top folder is This PC, as in Explorer.
   */
  function fileDialog(mode, o, winId) {
    o = o || {};
    const accept = (o.accept || []).map((x) => String(x).toLowerCase().replace(/^\./, ''));
    const caller = winId && wins.get(winId) ? wins.get(winId).app : null;
    const title = o.title || (mode === 'save' ? 'Save as' : mode === 'folder' ? 'Select folder' : 'Open');
    const okLabel = mode === 'save' ? 'Save' : mode === 'folder' ? 'Select folder' : 'Open';
    const extOf = (x) => String(x || '').toLowerCase().replace(/^\./, '');
    const types = mode === 'save'
      ? (Array.isArray(o.types) && o.types.length
        ? o.types.filter((t) => t && extOf(t.ext)).map((t) => ({ ext: extOf(t.ext), label: String(t.label || typeName({ type: 'file', name: 'x.' + extOf(t.ext) })) }))
        : o.ext ? [{ ext: extOf(o.ext), label: typeName({ type: 'file', name: 'x.' + extOf(o.ext) }) }] : [])
      : accept.length ? [{ ext: '', label: accept.length === 1 ? typeName({ type: 'file', name: 'x.' + accept[0] }) : 'Supported files' }] : [];
    const typeLabel = (t) => t.label + ' (' + (mode === 'save' ? '*.' + t.ext : accept.map((x) => '*.' + x).join(';')) + ')';
    let typeAt = Math.max(0, types.findIndex((t) => t.ext === extOf(o.ext)));
    let wantExt = types.length && mode === 'save' ? types[typeAt].ext : '';
    const multi = mode === 'open' && !!o.multiple;
    return modal((box, finish) => {
      const done = (p) => finish(multi && typeof p === 'string' ? [p] : p);
      let cwd = o.startIn || (o.defaultName && o.defaultName.startsWith('/') ? parent(o.defaultName) : '/Documents');
      let entries = [];
      let sel = null;
      let picked = [];
      let shown = [];
      let query = '';
      const back = [];
      const fwd = [];
      const nameValue = mode === 'save' ? (o.defaultName ? baseName(o.defaultName) : 'Untitled' + (wantExt ? '.' + wantExt : '')) : '';
      box.innerHTML =
        '<div class="fdlg-head">' + (caller ? '<img src="' + esc(caller.img) + '" alt="" width="16" height="16">' : ICON('folder', 16)) +
          '<h2 class="dlg-title">' + esc(title) + '</h2>' +
          '<button class="ibtn fdlg-close" type="button" data-b="cancel" aria-label="Close">' + ICON('window.close', 14) + '</button></div>' +
        '<div class="fdlg-nav">' +
          '<button class="ibtn" type="button" data-b="back" aria-label="Back" title="Back">' + ICON('action.back', 16) + '</button>' +
          '<button class="ibtn" type="button" data-b="fwd" aria-label="Forward" title="Forward">' + ICON('action.forward', 16) + '</button>' +
          '<button class="ibtn" type="button" data-b="up" aria-label="Up one level" title="Up one level">' + ICON('action.up', 16) + '</button>' +
          '<div class="fdlg-addr">' + ICON('folder', 16) + '<div class="crumbs"></div>' +
            '<button class="ibtn" type="button" data-b="refresh" aria-label="Refresh" title="Refresh">' + ICON('reload', 14) + '</button></div>' +
          '<label class="fdlg-search"><input type="search" aria-label="Search this folder" spellcheck="false">' + ICON('search', 14) + '</label>' +
        '</div>' +
        '<div class="fdlg-cmd"><button class="btn btn-ghost" type="button" data-b="mkdir">New folder</button><span class="fdlg-ro" hidden>Read only</span></div>' +
        '<div class="dlg-body"><nav class="side" aria-label="Navigation pane"></nav>' +
          '<div class="main"><div class="fdlg-cols" aria-hidden="true"><span>Name</span><span>Date modified</span><span>Type</span><span>Size</span></div>' +
          '<div class="list" role="listbox" aria-label="Files"></div></div></div>' +
        '<div class="fdlg-foot">' +
          '<label class="fdlg-row"><span>' + (mode === 'folder' ? 'Folder:' : 'File name:') + '</span>' +
            '<input class="input fdlg-name" spellcheck="false" autocomplete="off" value="' + esc(nameValue) + '"' + (mode === 'folder' ? ' readonly' : '') + '></label>' +
          (mode === 'folder' ? '' : '<label class="fdlg-row"><span>' + (mode === 'save' ? 'Save as type:' : 'Files of type:') + '</span>' +
            '<button class="input fdlg-type" type="button" data-b="type" aria-haspopup="menu" aria-expanded="false">' +
              '<span>' + esc(types.length ? typeLabel(types[typeAt]) : 'All files (*.*)') + '</span>' + ICON('down', 14) + '</button></label>') +
          '<div class="fdlg-btns"><button class="btn is-default" type="button" data-b="ok">' + okLabel + '</button>' +
            '<button class="btn" type="button" data-b="cancel">Cancel</button></div>' +
        '</div>';
      const list = $('.list', box);
      const nameInput = $('.fdlg-name', box);
      const search = $('.fdlg-search input', box);
      const accepts = (e) => e.type === 'dir' || !accept.length || accept.includes((e.ext || '').toLowerCase());
      /**
       * Whether a file is of the type picked in the type box, as Explorer's dialogs list only those: a save's one
       * format (.jpg and .jpeg alike), an open's accepted kinds; with no type every file shows.
       */
      const ofType = (e) => {
        const x = (e.ext || '').toLowerCase();
        if (mode === 'save') return !wantExt || x === wantExt || (wantExt === 'jpg' && x === 'jpeg');
        return accepts(e);
      };
      const isVirtual = (p) => p === 'home:' || p === 'device:';
      const folderName = (p) => (p === 'home:' ? 'Home' : p === 'device:' ? 'This PC'
        : isUsbPath(p) ? USB.parse(p).path === '/' ? USB.driveName(USB.parse(p).id) : baseName(USB.parse(p).path) : p === '/' ? 'My drive' : baseName(p));
      const upOf = (p) => (isVirtual(p) ? null : isUsbPath(p) ? USB.parent(p) || 'device:' : p === '/' ? 'device:' : parent(p));
      const joinHere = (dir, name) => (isUsbPath(dir) ? USB.join(dir, name) : join(dir, name));
      const stickReadOnly = () => isUsbPath(cwd) && !USB.writable;
      const readOnlyHere = () => isVirtual(cwd) || stickReadOnly();

      /**
       * The navigation pane, the same as Files': Home, the folders pinned to Quick access, then This PC as a tree (its
       * drives and their folders). Only This PC starts open: My drive stays collapsed until its arrow is clicked.
       */
      const SPECIAL = Object.fromEntries(PLACE_ITEMS.slice(1).map((p) => [p[1], p[2]]));
      const folderRole = (p) => SPECIAL[p] || 'place.folder';
      const pinList = () => (Array.isArray(set().quickAccess) ? set().quickAccess : PLACE_ITEMS.slice(1).map((p) => p[1]));
      const tree = { open: new Set(['device:']), kids: new Map() };
      let sticks = [];
      const driveEntries = () => [{ name: 'My drive', path: '/', type: 'dir', drive: 'place.drive' }]
        .concat(sticks.map((d) => ({ name: d.name, path: d.path, type: 'dir', drive: 'place.removable' })));
      const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      const subfolders = (list) => (list || []).filter((e) => e.type === 'dir' && !e.name.startsWith('.')).sort(byName);

      /** A folder's subfolders for the tree; one gone, or that can't be read, has nothing to open. */
      async function loadKids(p) {
        try { tree.kids.set(p, p === 'device:' ? driveEntries() : subfolders(isUsbPath(p) ? await USB.list(p) : await api('fs.list', undefined, { path: p }))); }
        catch (e) { tree.kids.set(p, []); }
      }
      function sideRow(path, label, role, o) {
        o = o || {};
        const inTree = o.depth != null;
        const kids = tree.kids.get(path);
        const leaf = !inTree || (kids && !kids.length);
        return '<button type="button" class="tv' + (path === cwd ? ' on' : '') + '" data-place="' + esc(path) + '"' + (inTree ? ' style="--d:' + o.depth + '"' : '') + ' title="' + esc(label) + '">' +
          '<span class="tw' + (leaf ? ' none' : tree.open.has(path) ? ' open' : '') + '"' + (leaf ? '' : ' data-tw="' + esc(path) + '"') + '>' + ICON('forward', 12) + '</span>' +
          window.LOS_sysIconImg(role, 16, { cls: 'ico' }) + '<span class="nm">' + esc(label) + '</span>' + (o.pin ? '<span class="pinmark">' + ICON('pin', 12) + '</span>' : '') + '</button>';
      }
      function treeRows(p, depth) {
        const kids = tree.open.has(p) && tree.kids.get(p);
        if (!kids) return '';
        return kids.map((k) => sideRow(k.path, k.name, k.drive || folderRole(k.path), { depth }) + treeRows(k.path, depth + 1)).join('');
      }
      function drawSide() {
        const side = $('.side', box);
        if (!side) return;
        const top = side.scrollTop;
        const pins = pinList();
        side.innerHTML = sideRow('home:', 'Home', 'place.home') + '<div class="side-sep"></div>' +
          pins.map((p) => sideRow(p, baseName(p), folderRole(p), { pin: true })).join('') + (pins.length ? '<div class="side-sep"></div>' : '') +
          sideRow('device:', 'This PC', 'device.computer', { depth: 0 }) + treeRows('device:', 1);
        side.scrollTop = top;
      }
      async function toggleTree(p) {
        if (tree.open.has(p)) tree.open.delete(p);
        else { tree.open.add(p); if (!tree.kids.has(p)) await loadKids(p); }
        drawSide();
      }

      /**
       * The USB drives under This PC, kept current while the picker is open (and no longer once it has closed). A
       * drive that went away while one of its folders is open goes back to Documents.
       */
      async function drawDrives() {
        if (USB) { try { sticks = await USB.drives(); } catch (e) { sticks = []; } }
        if (!box.isConnected) { pickerDrives.delete(drawDrives); return; }
        tree.kids.set('device:', driveEntries());
        if (cwd === 'device:') { entries = driveEntries(); draw(); }
        drawSide();
        if (isUsbPath(cwd) && !sticks.some((d) => d.id === USB.parse(cwd).id)) load('/Documents');
      }
      pickerDrives.add(drawDrives);
      drawDrives();

      let loadSeq = 0;
      let busyTimer = 0;

      /**
       * Open a folder. One that takes a moment to open: the pointer says it's working and a bar runs along the
       * address bar. If another folder was asked for meanwhile, this one is dropped; once loaded, its branch in the
       * tree is known.
       */
      async function load(path, how) {
        const seq = ++loadSeq;
        clearTimeout(busyTimer);
        busyTimer = setTimeout(() => box.classList.add('loading'), 150);
        const idle = () => { if (seq === loadSeq) { clearTimeout(busyTimer); box.classList.remove('loading'); } };
        try {
          const r = path === 'home:' ? pinList().map((p) => ({ name: baseName(p), path: p, type: 'dir' }))
            : path === 'device:' ? driveEntries()
              : isUsbPath(path) ? await USB.list(path) : await api('fs.list', undefined, { path });
          idle();
          if (seq !== loadSeq) return;
          if (how === 'push' && path !== cwd) { back.push(cwd); fwd.length = 0; }
          cwd = path; entries = (r || []).filter((e) => !e.name.startsWith('.')); sel = null; picked = [];
          query = ''; search.value = '';
          if (mode === 'folder') nameInput.value = isVirtual(cwd) ? '' : folderName(cwd);
          if (!isVirtual(cwd)) tree.kids.set(cwd, subfolders(entries));
          draw();
          drawSide();
        } catch (e) {
          idle();
          if (seq !== loadSeq) return;
          if (path !== '/') load('/', how); else list.innerHTML = '<div class="fdlg-empty">' + esc(e.message) + '</div>';
        }
      }

      /**
       * Draw the address crumbs (on a USB drive: "This PC › KINGSTON › Reports") and the list. A stick the connection
       * only lets LiteOS read gets no new folders, and nothing is saved there.
       */
      function draw() {
        const pc = '<button type="button" data-crumb="device:">This PC</button><span class="sepc">›</span>';
        if (isVirtual(cwd)) {
          $('.crumbs', box).innerHTML = '<button type="button" data-crumb="' + cwd + '">' + folderName(cwd) + '</button>';
        } else if (isUsbPath(cwd)) {
          const u = USB.parse(cwd);
          const parts = u.path.split('/').filter(Boolean);
          $('.crumbs', box).innerHTML = pc + '<button type="button" data-crumb="' + esc(USB.make(u.id, '/')) + '">' + esc(USB.driveName(u.id)) + '</button>' +
            parts.map((p, i) => '<span class="sepc">›</span><button type="button" data-crumb="' + esc(USB.make(u.id, '/' + parts.slice(0, i + 1).join('/'))) + '">' + esc(p) + '</button>').join('');
        } else {
          const parts = cwd.split('/').filter(Boolean);
          $('.crumbs', box).innerHTML = pc + '<button type="button" data-crumb="/">My drive</button>' +
            parts.map((p, i) => '<span class="sepc">›</span><button type="button" data-crumb="/' + esc(parts.slice(0, i + 1).join('/')) + '">' + esc(p) + '</button>').join('');
        }
        search.placeholder = 'Search ' + folderName(cwd);
        $$('.side button', box).forEach((b) => b.classList.toggle('on', b.dataset.place === cwd));
        $('[data-b=back]', box).disabled = !back.length;
        $('[data-b=fwd]', box).disabled = !fwd.length;
        $('[data-b=up]', box).disabled = !upOf(cwd);
        $('.fdlg-ro', box).hidden = !stickReadOnly();
        $('[data-b=mkdir]', box).disabled = readOnlyHere();
        const q = query.trim().toLowerCase();
        shown = entries
          .filter((e) => mode !== 'folder' || e.type === 'dir')
          .filter((e) => e.type === 'dir' || e.drive || ofType(e))
          .filter((e) => !q || e.name.toLowerCase().includes(q))
          .sort((a, b) => (a.type === b.type ? 0 : a.type === 'dir' ? -1 : 1) || a.name.localeCompare(b.name, undefined, { numeric: true }));
        list.innerHTML = shown.length ? shown.map((e) => '<button type="button" role="option" class="item' + (isSel(e) ? ' sel' : '') + (accepts(e) ? '' : ' dim') + '"' +
            ' aria-selected="' + isSel(e) + '" data-i="' + entries.indexOf(e) + '">' +
            '<span class="nm">' + (e.drive ? window.LOS_sysIconImg(e.drive, 20, { cls: 'tile filetile' }) : isVirtual(cwd) ? window.LOS_sysIconImg(folderRole(e.path), 20, { cls: 'tile filetile' }) : fileTile(e, 20, 5)) + '<span>' + esc(e.name) + '</span></span>' +
            '<span class="c">' + (e.mtime ? esc(fmtWhen(e.mtime)) : '') + '</span><span class="c">' + esc(e.drive ? 'Drive' : typeName(e)) + '</span>' +
            '<span class="c sz">' + (e.type === 'dir' ? '' : esc(fmtSize(e.size))) + '</span></button>').join('')
          : '<div class="fdlg-empty">' + (q ? 'No items match your search.' : 'This folder is empty.') + '</div>';
      }

      /** Whether a row is selected: the one item, or with several allowed, one of the files picked. */
      const isSel = (e) => (multi && picked.length ? picked.includes(e) : sel === e);

      /**
       * Select an item. It is marked in place, not redrawn: a redraw would swap the row under the pointer between
       * the clicks of a double-click. With several files allowed, Ctrl adds or removes a file and Shift takes the
       * files from the last one clicked to this one; the name box then lists them in quotes, as Explorer does.
       */
      function choose(en, how) {
        how = how || {};
        if (multi && en.type === 'file') {
          const from = shown.indexOf(sel);
          if (how.shiftKey && from >= 0) {
            const to = shown.indexOf(en);
            picked = shown.slice(Math.min(from, to), Math.max(from, to) + 1).filter((x) => x.type === 'file' && accepts(x));
          } else if (how.ctrlKey || how.metaKey) {
            picked = picked.includes(en) ? picked.filter((x) => x !== en) : picked.concat(en);
            sel = en;
          } else { picked = [en]; sel = en; }
          nameInput.value = picked.length > 1 ? picked.map((x) => '"' + x.name + '"').join(' ') : picked.length ? picked[0].name : '';
        } else {
          sel = en;
          picked = [];
          if (mode === 'folder') nameInput.value = en.type === 'dir' ? en.name : folderName(cwd);
          else if (en.type === 'file') nameInput.value = en.name;
        }
        $$('[data-i]', list).forEach((r) => { const on = isSel(entries[+r.dataset.i]); r.classList.toggle('sel', on); r.setAttribute('aria-selected', on); });
      }

      /**
       * A full path typed in the name box ("/Documents/x.png"): go to its folder and take the name from there. The
       * folder is checked first, so a wrong path leaves the dialog where it is (load() falls back to My drive).
       */
      async function goToTyped(name) {
        const dir = parent(name) || '/';
        if (dir !== cwd) {
          try { await api('fs.list', undefined, { path: dir }); } catch (e) { notify('“' + dir + '” couldn’t be found.', { type: 'error', title: 'Folder not found' }); return null; }
          await load(dir, 'push');
          if (cwd !== dir) return null;
        }
        const base = baseName(name);
        nameInput.value = base;
        return base;
      }

      /**
       * The main button. Home and This PC aren't folders: pick one of theirs. A name typed with one of the other
       * formats' extensions saves in that format.
       */
      async function ok() {
        if (mode === 'folder') {
          if (sel && sel.type === 'dir') return done(sel.path);
          if (isVirtual(cwd)) return;
          return done(cwd);
        }
        let name = nameInput.value.trim();
        if (name.startsWith('/') && name.length > 1) {
          name = await goToTyped(name.replace(/\/+$/, ''));
          if (name == null) return;
          sel = null;
        }
        if (mode === 'open') {
          const quoted = multi ? name.match(/"[^"]+"/g) : null;
          if (quoted && quoted.length > 1) {
            const hits = quoted.map((q) => entries.find((e) => e.type === 'file' && e.name.toLowerCase() === q.slice(1, -1).toLowerCase()));
            const missing = quoted.find((q, i) => !hits[i] || !accepts(hits[i]));
            if (!missing) return finish(hits.map((e) => e.path));
            notify(missing + ' isn’t in this folder, or can’t be opened here.', { type: 'error', title: 'Can’t open file' });
            return;
          }
          if (quoted && quoted.length === 1) name = quoted[0].slice(1, -1);
          if (sel && sel.type === 'dir' && (!name || name === sel.name)) return load(sel.path, 'push');
          if (!name) { nameInput.focus({ preventScroll: true }); return; }
          const hit = entries.find((e) => e.name.toLowerCase() === name.toLowerCase());
          if (hit && hit.type === 'dir') return load(hit.path, 'push');
          if (hit && accepts(hit)) return done(hit.path);
          notify('“' + name + '” isn’t in this folder' + (hit ? ', or can’t be opened here' : '') + '.', { type: 'error', title: 'Can’t open file' });
          return;
        }
        if (!name) { nameInput.focus({ preventScroll: true }); return; }
        if (isVirtual(cwd)) { notify('Choose a folder to save in.', { type: 'error', title: 'Can’t save here' }); return; }
        if (readOnlyHere()) { notify('This USB drive can only be read. Choose a folder in My drive.', { type: 'error', title: 'Can’t save here' }); return; }
        if (/[\\/<>:"|?*]/.test(name)) { notify('File names can’t contain \\ / < > : " | ? *', { type: 'error', title: 'Invalid file name' }); return; }
        const typed = types.findIndex((ty) => name.toLowerCase().endsWith('.' + ty.ext));
        if (typed >= 0) { typeAt = typed; wantExt = types[typed].ext; }
        if (wantExt && !name.toLowerCase().endsWith('.' + wantExt.toLowerCase())) name += '.' + wantExt;
        const existing = entries.find((e) => e.name.toLowerCase() === name.toLowerCase());
        if (existing && existing.type === 'dir') { load(existing.path, 'push'); return; }
        if (existing) {
          const yes = await confirmDialog({ title: 'Confirm Save As', message: '“' + name + '” already exists. Do you want to replace it?', okLabel: 'Replace', danger: true });
          if (!yes) return;
        }
        done(joinHere(cwd, name));
      }

      /** The dialog's buttons. A branch's arrow opens it, without going there. */
      box.addEventListener('click', async (e) => {
        const tw = e.target.closest('[data-tw]');
        if (tw) { toggleTree(tw.dataset.tw); return; }
        const t = e.target.closest('button');
        if (!t || t.disabled) return;
        if (t.dataset.place) load(t.dataset.place, 'push');
        else if (t.dataset.crumb) load(t.dataset.crumb, 'push');
        else if (t.dataset.i != null) { const en = entries[+t.dataset.i]; if (accepts(en)) choose(en, e); }
        else if (t.dataset.b === 'back') { if (back.length) { fwd.push(cwd); load(back.pop()); } }
        else if (t.dataset.b === 'fwd') { if (fwd.length) { back.push(cwd); load(fwd.pop()); } }
        else if (t.dataset.b === 'up') { if (upOf(cwd)) load(upOf(cwd), 'push'); }
        else if (t.dataset.b === 'refresh') load(cwd);
        else if (t.dataset.b === 'mkdir') mkdirHere();
        else if (t.dataset.b === 'cancel') done(null);
        else if (t.dataset.b === 'ok') ok();
        else if (t.dataset.b === 'type') typeMenu(t);
      });

      /**
       * The type box's list: the shell's own flyout, inside the dialog so it sits above it, at least as wide as the
       * box, the current type shown by its background (a combo box's list has no dot). Picking a save format changes
       * the name's extension to match, as Windows does: a name shown with one of the formats' extensions gets the new
       * one; a name without one stays as it is.
       */
      function typeMenu(btn) {
        if (!types.length) return;
        const r = btn.getBoundingClientRect();
        btn.setAttribute('aria-expanded', 'true');
        window.LOS_menu.open(types.map((ty, i) => ({ label: typeLabel(ty), action: () => {
          if (mode === 'save' && i !== typeAt) {
            const v = nameInput.value.trim(), m = /\.[^.]*$/.exec(v);
            if (m && types.some((x) => '.' + x.ext === m[0].toLowerCase())) nameInput.value = v.slice(0, m.index) + '.' + ty.ext;
          }
          typeAt = i; wantExt = mode === 'save' ? ty.ext : '';
          $('span', btn).textContent = typeLabel(ty);
          draw();
        } })), { x: r.left, y: r.bottom + 2 }, { parent: box, cls: 'fdlg-typemenu', onClose: () => { btn.setAttribute('aria-expanded', 'false'); btn.focus({ preventScroll: true }); } });
        const m = $('.fdlg-typemenu', box);
        if (m) { m.style.minWidth = r.width + 'px'; const cur = m.querySelectorAll('.menu-item')[typeAt]; if (cur) cur.classList.add('is-current'); }
      }

      /**
       * New folder, as in Explorer: made at once as "New folder" ("New folder (2)"…) with its name open for typing
       * over. A stick's folders can't be renamed (LiteLink has no rename yet): the new one is just selected. The name
       * box goes inside the dialog (a modal dialog makes everything outside it unreachable), over the row's name.
       */
      async function mkdirHere() {
        if (readOnlyHere()) return;
        const usb = isUsbPath(cwd);
        let path = '';
        for (let i = 1; i <= 50 && !path; i++) {
          const name = 'New folder' + (i > 1 ? ' (' + i + ')' : '');
          if (entries.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
          try { if (usb) await USB.mkdir(joinHere(cwd, name)); else await api('fs.mkdir', { path: join(cwd, name) }); path = joinHere(cwd, name); } catch (ex) {
            if (!/exists|already/i.test(ex.message)) { notify(ex.message, { type: 'error', title: 'Couldn’t create folder' }); return; }
          }
        }
        if (!path) return;
        await load(cwd);
        if (usb) { const made = entries.find((x) => x.path === path); if (made) choose(made); return; }
        const en = entries.find((x) => x.path === path);
        const row = en && $('[data-i="' + entries.indexOf(en) + '"]', list);
        if (!row) return;
        choose(en);
        const label = $('.nm > span', $('[data-i="' + entries.indexOf(en) + '"]', list));
        const r = label.getBoundingClientRect();
        const inp = document.createElement('input');
        inp.className = 'input fdlg-rename';
        inp.value = baseName(path);
        inp.spellcheck = false;
        inp.setAttribute('aria-label', 'Folder name');
        const br = box.getBoundingClientRect();
        Object.assign(inp.style, { left: r.left - br.left - 4 + 'px', top: r.top - br.top - 4 + 'px', width: Math.max(160, r.width + 40) + 'px' });
        box.appendChild(inp);
        inp.focus();
        inp.select();
        let fin = false;
        const finish = async (keep) => {
          if (fin) return;
          fin = true;
          const name = inp.value.trim();
          inp.remove();
          if (keep || !name || name === baseName(path)) return;
          try {
            const res = await api('fs.rename', { path, name });
            await load(cwd);
            const hit = entries.find((x) => x.path === ((res && res.path) || join(cwd, name)));
            if (hit) choose(hit);
          } catch (ex) { notify(ex.message, { type: 'error', title: 'Couldn’t rename' }); }
        };
        inp.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') { e.preventDefault(); finish(false); }
          if (e.key === 'Escape') { e.preventDefault(); finish(true); }
        });
        inp.addEventListener('blur', () => finish(false));
      }
      list.addEventListener('dblclick', (e) => {
        const t = e.target.closest('[data-i]');
        if (!t) return;
        const en = entries[+t.dataset.i];
        if (en.type === 'dir') load(en.path, 'push');
        else if (accepts(en)) { choose(en); ok(); }
      });
      search.addEventListener('input', () => { query = search.value; sel = null; picked = []; draw(); });
      search.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
      nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
      setTimeout(() => {
        if (mode === 'folder') { $('[data-b=ok]', box).focus({ preventScroll: true }); return; }
        nameInput.focus({ preventScroll: true });
        const d = nameInput.value.lastIndexOf('.');
        nameInput.setSelectionRange(0, d > 0 ? d : nameInput.value.length);
      }, 20);
      load(cwd);
    }, 'fdlg');
  }

  /**
   * Lock & sign out
   *
   * Locking: the server locks the session (the API refuses until unlocked, a reload lands on the lock page), and
   * the lock page itself is shown in a frame over the open windows, so nothing is closed. It posts
   * 'liteos-unlocked' once the password was right (resources/views/auth/unlocked.blade.php).
   *
   * Whether this account can lock (OS.user.can.lock): the guest has no password to unlock with, so it signs out
   * instead.
   */
  function canLock() { return !S.user || !S.user.can || !!S.user.can.lock; }

  /** Lock the screen (see above), or sign out for an account that can't lock. */
  async function lockScreen(alreadyLocked) {
    if (UI.lockShown) return;
    if (!canLock() && alreadyLocked !== true) { signOut(); return; }
    closePops();
    hideMenu();
    if (alreadyLocked !== true) await beforeLeaving();
    let url = window.LOS_BASE + 'lock?embed=1';
    if (alreadyLocked !== true) {
      try { url = (await api('auth.lock', {})).lock; } catch (e) { notify(e.message, { type: 'error', title: 'Couldn’t lock' }); return; }
      if (UI.lockShown) return;
    }
    UI.lockShown = true;
    const el = document.createElement('div');
    el.className = 'lock-frame';
    el.innerHTML = '<iframe title="Locked" src="' + esc(url) + '"></iframe>';
    root.appendChild(el);
    const frame = $('iframe', el);
    frame.addEventListener('load', () => { try { frame.contentWindow.focus(); } catch (e) { /* ignore */ } });
    const onMessage = (e) => {
      if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data || e.data.type !== 'liteos-unlocked') return;
      window.removeEventListener('message', onMessage);
      el.classList.add('leaving');
      setTimeout(() => { el.remove(); UI.lockShown = false; }, 220);
    };
    window.addEventListener('message', onMessage);
  }

  async function signOut() {
    const dirty = [...wins.values()].filter((w) => w.dirty);
    if (dirty.length) {
      const ok = await confirmDialog({ title: 'Sign out?', message: dirty.length + ' window(s) have unsaved changes. They will be lost.', okLabel: 'Sign out', danger: true });
      if (!ok) return;
    }
    forgetDesk();
    showBoot('Signing out…');
    await beforeLeaving();
    if (window.LOS_forgetBrowserData) await window.LOS_forgetBrowserData(S.user ? S.user.username : null);
    let next = window.LOS_BASE + 'login';
    try { next = (await api('auth.logout', {})).next || next; } catch (e) { /* ignore */ }
    setTimeout(() => location.assign(next), 600);
  }

  /**
   * Global events
   *
   * Clicks on the shell's own buttons. Desktop icons open on double-click. All apps keeps the height of the
   * launcher's first page; the list scrolls inside it.
   */
  root.addEventListener('click', (e) => {
    const t = e.target.closest('.qchev') || e.target.closest('[data-act],[data-app],[data-file],[data-menu]');
    if (!t || !root.contains(t)) return;
    if (t.closest('.dlg') || t.closest('.lock') || t.closest('.desk-icon')) return;
    if (t.dataset.app) {
      if (t.closest('.pop')) openApp(t.dataset.app); else appClicked(t.dataset.app);
      return;
    }
    if (t.dataset.file) { closePops(); openFile(t.dataset.file, t.dataset.type === 'dir'); return; }
    if (t.dataset.menu != null) { closePops(); openTopMenu(t); return; }
    switch (t.dataset.act) {
      case 'launcher': togglePop('launcher'); break;
      case 'ls-all': {
        const pop = $('#pops .pop.launcher', root);
        if (pop) pop.style.height = pop.offsetHeight + 'px';
        UI.lsView = 'all'; renderLauncherBody();
        const body = $('#pops .ls-body', root);
        if (body) body.scrollTop = 0;
        break;
      }
      case 'ls-back': { UI.lsView = 'home'; renderLauncherBody(); const pop = $('#pops .pop.launcher', root); if (pop) pop.style.height = ''; break; }
      case 'ls-recent': openApp('files', { path: 'recent:' }); break;
      case 'lc-docs': openApp('files', { path: '/Documents' }); break;
      case 'lc-pics': openApp('files', { path: '/Pictures' }); break;
      case 'lc-account': openApp('settings', { section: 'accounts' }); break;
      case 'launcher-search': if (UI.pop !== 'launcher') togglePop('launcher'); break;
      case 'qs': togglePop('qs'); break;
      case 'cal': togglePop('cal'); break;
      case 'notes': togglePop('notes'); break;
      case 'clock': togglePop('clock'); break;
      case 'alarm': openApp('clock', { view: 'alarms' }); break;
      case 'media': if (UI.pop !== 'media') togglePop('media'); break;
      case 'n-open': { const n = NOTES.find((x) => x.id === +t.dataset.id); closePops(); if (n && n.open) { try { n.open(); } catch (err) { console.error(err); } } break; }
      case 'n-x': { const k = NOTES.findIndex((x) => x.id === +t.dataset.id); if (k >= 0) NOTES.splice(k, 1); noteBadge(); renderPop(); break; }
      case 'n-clear': NOTES.length = 0; noteBadge(); renderPop(); break;
      case 'n-dnd': saveSettings({ dnd: !set().dnd }); setTimeout(() => { renderBars(); renderPop(); }, 0); break;
      case 'c-prev': case 'c-next': { const m = UI.calMonth || new Date(); UI.calMonth = new Date(m.getFullYear(), m.getMonth() + (t.dataset.act === 'c-next' ? 1 : -1), 1); renderPop(); break; }
      case 'c-day': { const [y, mo, d] = t.dataset.day.split('-').map(Number); UI.calSel = new Date(y, mo - 1, d); if (mo - 1 !== UI.calMonth.getMonth()) UI.calMonth = new Date(y, mo - 1, 1); renderPop(); break; }
      case 'c-ev': closePops(); openApp('calendar', { date: t.dataset.day }); break;
      case 'c-open': closePops(); openApp('calendar', { date: dayKey(UI.calSel || new Date()) }); break;
      case 'm-toggle': case 'm-next': case 'm-prev': { const m = MEDIA.get(t.dataset.win); if (m && m.ctl) { try { m.ctl[({ 'm-toggle': m.playing ? 'pause' : 'play', 'm-next': 'next', 'm-prev': 'prev' })[t.dataset.act]](); } catch (err) { console.error(err); } } break; }
      case 'm-page': { const n = mediaList().length; UI.mediaPage = ((UI.mediaPage || 0) + +t.dataset.d + n) % n; renderPop(); break; }
      case 'm-show': { const w = wins.get(t.dataset.win); closePops(); if (w) { if (w.min) restore(w); else focus(w); } break; }
      case 'trash': openApp('files', { path: 'trash:' }); break;
      case 'tb-prev': tbPage(-1); break;
      case 'tb-next': tbPage(1); break;
      case 'peek': { const anyVisible = [...wins.values()].some((w) => !w.min); wins.forEach((w) => (anyVisible ? minimize(w) : restore(w))); break; }
      case 'open-settings': openApp('settings'); break;
      case 'lock': lockScreen(); break;
      case 'signout': closePops(); signOut(); break;
      case 'q-theme': saveSettings({ theme: effectiveTheme() === 'dark' ? 'light' : 'dark' }); break;
      case 'q-night': saveSettings({ nightLight: !set().nightLight }); break;
      case 'q-dnd': saveSettings({ dnd: !set().dnd }); break;
      case 'q-full': toggleFullScreen(); break;
      case 'q-page': { const box = $('#pops .qpages', root); UI.qsPage = +t.dataset.page; if (box) box.scrollTo({ top: UI.qsPage * box.firstElementChild.offsetHeight, behavior: 'smooth' }); break; }
      case 'q-mute':
        if (devAudio()) {
          DEV.audio = Object.assign({}, DEV.audio, { muted: !DEV.audio.muted });
          setDeviceVolume({ muted: DEV.audio.muted });
          renderBars(); renderPop();
        } else saveSettings({ muted: !set().muted });
        break;
      case 'net': UI.anchor = t.getBoundingClientRect(); togglePop('net'); break;
      case 'net-settings': closePops(); openApp('settings', { page: DEV.net && DEV.net.kind === 'wifi' ? 'network/wifi' : 'network/ethernet' }); break;
      case 'q-bt':
        if (devHas('bluetooth') && DEV.bt) {
          const on = !DEV.bt.powered;
          DEV.bt = Object.assign({}, DEV.bt, { powered: on });
          renderPop();
          DEV.ll.bluetooth.setPower(on).then(() => DEV.ll.bluetooth.state()).then((b) => { DEV.bt = b; if (UI.pop === 'qs') renderPop(); })
            .catch((x) => { DEV.bt = Object.assign({}, DEV.bt, { powered: !on }); if (UI.pop === 'qs') renderPop(); notify(x.message, { type: 'error', title: 'Bluetooth' }); });
        }
        break;
      case 'q-bt-more': closePops(); openApp('settings', { page: 'bluetooth' }); break;
      case 'q-taskbar': saveSettings({ taskbar: set().taskbar === 'classic' ? 'floating' : 'classic' }); break;
      case 'q-glass': saveSettings({ transparency: set().transparency === false }); break;
      case 'q-a11y': saveSettings({ textSize: set().textSize && set().textSize !== 'default' ? 'default' : 'large' }); break;
      case 'q-a11y-more': closePops(); openApp('settings', { section: 'accessibility' }); break;
      case 'volume': UI.anchor = t.getBoundingClientRect(); togglePop('vol'); break;
      case 'power': powerMenu(t, true); break;
      case 'q-floating': saveSettings({ taskbar: 'floating' }); break;
      case 'q-classic': saveSettings({ taskbar: 'classic' }); break;
      default: break;
    }
  });

  root.addEventListener('mouseover', (e) => {
    const b = e.target.closest && e.target.closest('.topbar .mbtn');
    if (b && UI.topMenu != null && b.dataset.menu !== UI.topMenu) openTopMenu(b);
  });

  root.addEventListener('mousedown', (e) => {
    if (!UI.pop) return;
    if (e.target.closest('.pop') || e.target.closest('.menu') || e.target.closest('[data-act=launcher],[data-act=qs],[data-act=launcher-search],[data-act=volume],[data-act=net],[data-act=cal],[data-act=notes],[data-act=clock],[data-act=media]')) return;
    closePops();
  });

  /**
   * Right-clicks: a recent file, an app's jump list, the bar itself (empty space, the launcher button, the tray:
   * System Monitor and the taskbar settings), a desktop icon or the desktop.
   */
  root.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea')) return;
    const recent = e.target.closest('#pops .ls-file[data-recent]');
    if (recent) {
      e.preventDefault();
      const path = recent.dataset.file;
      showMenu([
        { label: 'Open file location', icon: 'open', action: () => openApp('files', { path: parent(path) || '/', select: path }) },
        { label: 'Remove from list', icon: 'x', action: async () => {
          try { UI.recent = await api('fs.forget', { path }); } catch (err) { notify(err.message, { type: 'error', title: 'Couldn’t remove it' }); return; }
          renderLauncherBody();
        } },
      ], { x: e.clientX, y: e.clientY });
      return;
    }
    const appBtn = e.target.closest('.dock [data-app], .taskbar [data-app]');
    if (appBtn) { e.preventDefault(); appMenu(appBtn.dataset.app, appBtn); return; }
    if (e.target.closest('.taskbar, .dock')) {
      e.preventDefault();
      showMenu([
        { label: 'System Monitor', icon: 'tb-taskmgr', key: 'Ctrl+Shift+`', disabled: !window.LOS_app('monitor'), action: openMonitor },
        'sep',
        { label: 'Taskbar settings', icon: 'tb-cog', action: () => openApp('settings', { section: 'taskbar' }) },
      ], { x: e.clientX, y: e.clientY });
      return;
    }
    const deskIcon = e.target.closest('.desk-icon');
    if (deskIcon) { e.preventDefault(); deskIconMenu(deskIcon, { x: e.clientX, y: e.clientY }); return; }
    if (e.target.classList.contains('wall') || e.target.classList.contains('desk-icons')) {
      e.preventDefault();
      desktopMenu({ x: e.clientX, y: e.clientY });
      return;
    }
    if (!e.target.closest('.win-body')) e.preventDefault();
  });

  /**
   * Volume slider: update live without re-rendering (so dragging isn't interrupted), save shortly after. On a
   * LiteLink device it is the device's volume: LiteOS's own app volume isn't touched.
   */
  root.addEventListener('input', (e) => {
    if (!e.target.classList || !e.target.classList.contains('qrange')) return;
    const v = +e.target.value;
    const k = e.target.dataset.k || 'volume';
    if (k === 'brightness') {
      S.settings = Object.assign({}, set(), { brightness: v });
      e.target.style.setProperty('--v', Math.round((v - 20) / 0.8) + '%');
      $$('.qpct[data-k=brightness]', root).forEach((x) => { x.textContent = v + '%'; });
      applyDim();
      saveBrightness(v);
      return;
    }
    $$('.qrange[data-k=volume]', root).forEach((r) => { if (r !== e.target) r.value = v; r.style.setProperty('--v', v + '%'); });
    $$('.qpct[data-k=volume]', root).forEach((x) => { x.textContent = v + '%'; });
    if (devAudio()) {
      DEV.audio = Object.assign({}, DEV.audio, { volume: v, muted: false });
      setDeviceVolume({ volume: v, muted: false });
      return;
    }
    S.settings = Object.assign({}, set(), { volume: v, muted: false });
    const st = hostState();
    subs.forEach((win, fn) => { try { fn(st); } catch (x) { subs.delete(fn); } });
    saveVolume(v);
  });
  root.addEventListener('change', (e) => { if (e.target.classList && e.target.classList.contains('qrange')) renderBars(); });

  /**
   * The shell's keys. System Monitor opens with Ctrl+Shift+Esc, and Ctrl+Shift+` where the system keeps Esc for its
   * own task manager (Windows).
   */
  document.addEventListener('keydown', (e) => {
    if (switcherKey(e)) return;
    if (e.key === 'Escape') { hideMenu(); previewHide(); if (UI.pop) closePops(); }
    if (S.user && !UI.lockShown && e.altKey && e.code === 'Space') { e.preventDefault(); togglePop('launcher'); }
    if (e.ctrlKey && e.shiftKey && (e.key === 'Escape' || e.code === 'Backquote' || e.key === '`' || e.key === '~')) { e.preventDefault(); openMonitor(); }
  });

  document.addEventListener('keyup', (e) => { if (e.key === 'Alt') switcherCommit(); });
  window.addEventListener('blur', () => { if (SW.open) switcherClose(); });
  let lastFramed = null;

  /**
   * A click anywhere in a window's page (a web page inside the Browser too, or an app without the SDK) moves focus
   * into that window's frame: bring it to the front. The browser only tells the frame that lost focus, so: the shell
   * checks on its own blur and focusin, apps (the SDK) ask it to check when they lose focus, and a light check
   * catches the rest (a web page losing focus to another). Only a change of focus raises a window.
   */
  const raiseFramed = () => {
    const f = document.activeElement;
    if (f === lastFramed) return;
    lastFramed = f;
    const el = f && f.tagName === 'IFRAME' && f.closest('.win');
    const w = el && wins.get(el.dataset.id);
    if (w && w.id !== focusedId && !w.min) { focus(w); closePops(); }
  };
  document.addEventListener('focusin', (e) => { if (e.target.tagName === 'IFRAME') raiseFramed(); });
  window.addEventListener('blur', () => setTimeout(raiseFramed, 0));
  setInterval(raiseFramed, 250);
  window.addEventListener('resize', debounce(relayout, 60));

  /**
   * Immersive maximised windows
   *
   * With the floating top bar and dock, a focused maximised window gets the whole screen: both bars slide away.
   * They come back when the window is restored, loses focus, or the pointer touches the top or bottom edge of the
   * screen.
   *
   * Turn immersive mode on or off. The edge zones are thin strips above the windows layer, so they catch the
   * pointer even over app content.
   */
  function updateImmersive() {
    const f = wins.get(focusedId);
    const on = !!(S.user && fullMax() && f && !f.min && (f.max || f.tile));
    root.classList.toggle('immersive', on);
    if (!on) root.classList.remove('peek-top', 'peek-bottom');
    if (!$('.edge-zone.top', root)) {
      root.insertAdjacentHTML('beforeend', '<div class="edge-zone top"></div><div class="edge-zone bottom"></div>');
      $('.edge-zone.top', root).addEventListener('mouseenter', () => { peekAt.top = Date.now(); root.classList.add('peek-top'); });
      $('.edge-zone.bottom', root).addEventListener('mouseenter', () => { peekAt.bottom = Date.now(); root.classList.add('peek-bottom'); });
    }
  }
  const peekAt = { top: 0, bottom: 0 };
  const PEEK_GRACE = 450;
  let peekTimer = 0;

  /**
   * A revealed bar hides again as soon as the pointer is on anything else, an app included: entering an app's frame
   * reaches the shell as one mouseover on the frame (after that the app keeps the events), so that single event has
   * to be enough. While a bar slides in, the pointer briefly crosses whatever is under it, so the first moments after
   * a reveal are ignored. It decides a moment later (lingering a second before hiding again), when a bar that was
   * sliding in has reached its place, and by position, so the gap under the floating dock (over the app) still
   * counts as the dock.
   */
  root.addEventListener('mouseover', (e) => {
    if (!root.classList.contains('immersive') || UI.pop) return;
    const t = e.target;
    if (t.closest && t.closest('.menu, #pops, .switcher')) return;
    const y = e.clientY;
    clearTimeout(peekTimer);
    const decide = () => {
      if (!root.classList.contains('immersive') || UI.pop) return;
      const now = Date.now();
      const tb = $('#bars .topbar', root);
      const dk = $('#bars .dock-wrap .dock', root);
      const inTop = !!(t.closest && t.closest('.topbar, .edge-zone.top')) || (tb && y < tb.getBoundingClientRect().bottom);
      const inDock = !!(t.closest && t.closest('.dock-wrap .dock, .edge-zone.bottom, .dock-hotzone')) || (dk && y >= dk.getBoundingClientRect().top);
      const waitTop = !inTop && now - peekAt.top < PEEK_GRACE;
      const waitDock = !inDock && now - peekAt.bottom < PEEK_GRACE;
      if (waitTop || waitDock) { peekTimer = setTimeout(decide, PEEK_GRACE); return; }
      if (!inTop) root.classList.remove('peek-top');
      if (!inDock) root.classList.remove('peek-bottom');
    };
    peekTimer = setTimeout(decide, 1000);
  });
  function blurWindows() {
    if (!focusedId) return;
    focusedId = null;
    wins.forEach((x) => x.el.classList.remove('focused'));
    renderBars();
  }

  /**
   * App switcher
   *
   * Alt+` (and Alt+Tab where the browser lets the page have it) shows the open windows, most recently used first.
   * Keep Alt held and press again to move on (Shift goes back); let go of Alt to switch. Esc cancels. Apps forward
   * these keys through the SDK.
   */
  const SW = { open: false, list: [], i: 0, el: null };
  function switcherKey(e) {
    if (!S.user || UI.lockShown) return false;
    if (SW.open && e.key === 'Escape') { e.preventDefault(); switcherClose(); return true; }
    if (!e.altKey || !(e.key === 'Tab' || e.code === 'Backquote')) return false;
    e.preventDefault();
    switcherStep(e.shiftKey ? -1 : 1);
    return true;
  }

  /** Open the switcher or move along it. When nothing visible is focused, it starts on the latest window. */
  function switcherStep(dir) {
    if (!SW.open) {
      SW.list = [...wins.values()].sort((a, b) => (b.lastFocus || 0) - (a.lastFocus || 0));
      if (!SW.list.length) return;
      SW.open = true;
      SW.i = SW.list.length > 1 ? (dir > 0 ? 1 : SW.list.length - 1) : 0;
      if (SW.list[0] && SW.list[0].min) SW.i = 0;
      closePops(); hideMenu();
      switcherRender();
      return;
    }
    SW.i = (SW.i + dir + SW.list.length) % SW.list.length;
    switcherRender();
  }
  function switcherRender() {
    if (!SW.el) {
      SW.el = document.createElement('div');
      SW.el.className = 'switcher';
      SW.el.setAttribute('role', 'listbox');
      SW.el.setAttribute('aria-label', 'Open windows');
      SW.el.addEventListener('mousedown', (e) => e.preventDefault());
      SW.el.addEventListener('click', (e) => { const b = e.target.closest('[data-sw]'); if (b) { SW.i = +b.dataset.sw; switcherCommit(); } });
      root.appendChild(SW.el);
    }
    SW.el.innerHTML = '<div class="sw-card glass">' + SW.list.map((w, i) => '<button class="sw-item' + (i === SW.i ? ' on' : '') + (w.min ? ' min' : '') + '" data-sw="' + i + '" role="option" aria-selected="' + (i === SW.i) + '">' +
      '<img src="' + w.app.img + '" alt=""><b>' + esc(w.title || w.app.name) + '</b><small>' + esc([w.title && w.title !== w.app.name ? w.app.name : '', w.min ? 'Minimised' : ''].filter(Boolean).join(' · ')) + '</small></button>').join('') + '</div>';
  }
  function switcherCommit() {
    if (!SW.open) return;
    const w = SW.list[SW.i];
    switcherClose();
    if (!w || !wins.has(w.id)) return;
    if (w.min) restore(w); else focus(w);
    const frame = $('iframe', w.el);
    try { if (frame && frame.contentWindow) frame.contentWindow.focus(); } catch (x) { /* ignore */ }
  }
  function switcherClose() { SW.open = false; if (SW.el) { SW.el.remove(); SW.el = null; } }
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (S.user && set().theme === 'auto') applySettings(); });
  window.addEventListener('beforeunload', (e) => {
    if ([...wins.values()].some((w) => w.dirty)) { e.preventDefault(); e.returnValue = ''; }
  });

  function debounce(fn, ms) { let t; return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms); }; }

  /**
   * Tasks (OS.tasks in the SDK: System Monitor)
   *
   * The open windows as apps see them, and whether each one's page still answers. While something watches (System
   * Monitor is open), every started window is asked every 2 seconds over postMessage and the SDK in it answers; a
   * window that hasn't answered for 5 seconds is not responding. Every window shares the desktop's page, so one busy
   * with a long piece of work holds the whole desktop up while it lasts; what this finds is a page that no longer
   * answers at all (it broke off while starting, or its page isn't a working app any more).
   *
   * A window as apps see it. Its item is the file it was opened with, unless the app said otherwise; Files is
   * opened with a folder, never a file. A higher z is nearer the front.
   */
  function taskInfo(w) {
    const r = w.el.getBoundingClientRect();
    return {
      id: w.id, app: { id: w.app.id, name: w.app.name, img: w.app.img }, title: w.title, dirty: !!w.dirty,
      min: !!w.min, max: !!w.max, focused: w.id === focusedId && !w.min, asleep: !!w.asleep, starting: !!w.covered && !w.asleep,
      responding: w.responding !== false, opened: w.opened || 0,
      item: w.item === false ? null : w.item || (w.app.id !== 'files' && w.args && typeof w.args.path === 'string' && w.args.path ? { kind: 'file', name: w.args.path } : null),
      rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      z: +w.el.style.zIndex || 0,
    };
  }
  const taskList = () => [...wins.values()].map(taskInfo);
  function taskServices() {
    const out = [];
    if (S.user) out.push({ id: 'reminders', name: 'Reminders', detail: 'Rings Clock’s alarms and timers, and Calendar’s reminders', since: TASKS.since });
    if (DEV.ll) out.push({ id: 'litelink', name: 'LiteLink device', detail: 'This computer’s drives, sound, network and printers', since: TASKS.since });
    if (window.LOS_CONFIG.guest) out.push({ id: 'guest-drive', name: 'Guest drive', detail: 'Keeps the guest’s files in this browser', since: TASKS.since });
    return out;
  }

  /** Tell the watchers the windows changed (a listener whose window has closed is dropped). */
  function tasksChanged() {
    if (!TASKS.subs.size || TASKS.queued) return;
    TASKS.queued = setTimeout(() => {
      TASKS.queued = 0;
      const list = taskList();
      TASKS.subs.forEach((winId, fn) => {
        if (winId && !wins.has(winId)) { TASKS.subs.delete(fn); return; }
        try { fn(list); } catch (e) { TASKS.subs.delete(fn); }
      });
      if (!TASKS.subs.size) stopPings();
    }, 60);
  }

  /** Ask each started window whether it still answers (one not started, or still starting, has nothing to ask yet). */
  function pingWindows() {
    const now = Date.now();
    let changed = false;
    wins.forEach((w) => {
      if (w.asleep || w.covered) return;
      if (!w.pingAt) {
        w.pingAt = now;
        if (w.app.sandbox) { if (window.LOS_broker) window.LOS_broker.ping(w.id); return; }
        try { w.iframe.contentWindow.postMessage({ los: 'ping' }, location.origin); } catch (e) { /* its page is elsewhere */ }
      } else if (now - w.pingAt > PING_LATE && w.responding !== false) { w.responding = false; changed = true; }
    });
    if (changed) tasksChanged();
  }
  function stopPings() {
    clearInterval(TASKS.timer);
    TASKS.timer = 0;
    wins.forEach((w) => { w.pingAt = 0; w.responding = true; });
  }
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data || e.data.los !== 'pong') return;
    for (const w of wins.values()) {
      if (w.iframe.contentWindow !== e.source) continue;
      w.pingAt = 0;
      if (w.responding === false) { w.responding = true; tasksChanged(); }
      break;
    }
  });

  /** Someone is using the desktop: any key, click, scroll or move on it, or in an app (the SDK passes those on). */
  const inputSeen = () => { TASKS.input = Date.now(); };
  ['pointerdown', 'keydown', 'wheel', 'pointermove'].forEach((t) => document.addEventListener(t, inputSeen, { capture: true, passive: true }));

  /**
   * Before the screen locks or the session ends (the server refuses then): the usage recorder hands in its last
   * minute.
   */
  async function beforeLeaving() {
    const all = [...TASKS.leave].map((fn) => Promise.resolve().then(fn).catch(() => {}));
    await Promise.race([Promise.all(all), new Promise((r) => setTimeout(r, 1500))]);
  }

  /** A window's page has gone (closed, or loading again): forget everything it handed the desktop. */
  function forgetPage(w) {
    subs.forEach((win, fn) => { if (win === w.id) subs.delete(fn); });
    TASKS.subs.forEach((win, fn) => { if (win === w.id) TASKS.subs.delete(fn); });
    if (TASKS.timer && !TASKS.subs.size) stopPings();
    if (window.LiteOSHost && window.LiteOSHost.perf && window.LiteOSHost.perf.forget) window.LiteOSHost.perf.forget(w.id);
    w.menus = [];
    w.item = null;
    w.onArgs = null;
    if (MEDIA.delete(w.id)) mediaChanged();
  }

  function openMonitor() {
    if (!S.user || UI.lockShown || !window.LOS_app('monitor')) return;
    closePops(); hideMenu();
    openApp('monitor');
  }

  /** Drags offered to web pages (LiteOSHost.drag): token -> { paths, at }. */
  const DRAGS = new Map();

  /**
   * Host API for apps
   *
   * window.LiteOSHost: windows, dialogs, media, tasks and print for apps.
   */
  window.LiteOSHost = {
    api,
    get state() { return hostState(); },
    subscribe(fn, winId) { subs.set(fn, winId || null); return () => subs.delete(fn); },
    openApp(id, args) { return !!openApp(id, args); },
    openFile(path, isDir) { openFile(path, isDir); },
    notify(msg, o) { return notify(msg, o); },
    saveSettings,
    focusWindow(id) { const w = wins.get(id); if (w) focus(w); closePops(); hideMenu(); },
    focusChanged() { setTimeout(raiseFramed, 0); },

    /**
     * Files dragged out of a LiteOS window onto a web page in the Browser. The paths stay here, under a random token
     * that travels in the drag data in their place: a web page sees the token only once the person drops there, and
     * the Browser trades it for the files, once, within a minute. offer(paths) -> token; take(token) -> paths | null.
     */
    drag: {
      offer(paths) {
        const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && p).slice(0, 500);
        if (!list.length) return '';
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        const now = Date.now();
        DRAGS.forEach((d, k) => { if (now - d.at > 60000) DRAGS.delete(k); });
        DRAGS.set(token, { paths: list, at: now });
        return token;
      },
      take(token) {
        const d = typeof token === 'string' ? DRAGS.get(token) : null;
        if (!d) return null;
        DRAGS.delete(token);
        return Date.now() - d.at > 60000 ? null : d.paths.slice();
      },
    },

    /** Apps forward the switcher keys here (their key events don't reach the shell). */
    switcher: { key: (e) => switcherKey(e), release: () => switcherCommit(), get open() { return SW.open; } },
    win: {
      setTitle(id, t) { const w = wins.get(id); if (w) setTitle(w, t); },
      close(id) { const w = wins.get(id); if (w) closeWin(w, true); },

      /** Apps set their top-bar menus: [{ label, items: [{ label, icon, key, disabled, action } | 'sep'] }] */
      setMenus(id, menus) { const w = wins.get(id); if (w) { w.menus = Array.isArray(menus) ? menus : []; if (focusedId === id) renderBars(); } },
      setDirty(id, d) { const w = wins.get(id); if (w && w.dirty !== d) { w.dirty = d; setTitle(w, w.title); } },

      /** While the window is covered: what the app is doing (a line of text) and how far it has got (0–1, or none). */
      loading(id, text, progress) {
        const w = wins.get(id);
        if (!w || !w.covered) return;
        w.heard = true;
        winLoadText(w, String(text || '').slice(0, 120), typeof progress === 'number' ? progress : null);
        clearTimeout(w.loadTimer);
        w.loadTimer = setTimeout(() => winLoaded(w), LOAD_WAIT);
      },

      /** The app is ready to be seen: the cover goes. */
      loaded(id) { const w = wins.get(id); if (w && w.covered) winLoaded(w); },

      /** What the app handed over before a reload (OS.win.keepState), given back once. */
      restored(id) { const w = wins.get(id); if (!w || !w.keep) return null; const k = w.keep; w.keep = null; return k; },

      /** F5 / Ctrl+R in an app: reload that app only, keeping its state. */
      async reload(id) {
        const w = wins.get(id);
        if (!w) return;
        if (w.dirty) {
          const ok = await confirmDialog({ title: 'Reload ' + w.app.name + '?', message: 'You have unsaved changes in “' + w.title.replace(/ — .*$/, '') + '”. They will be lost.', okLabel: 'Reload without saving', danger: true });
          if (!ok || !wins.has(id)) return;
          w.dirty = false;
          setTitle(w, w.title);
        }
        w.keep = keepOf(w);
        winLoading(w);
        w.iframe.src = w.app.entry + '?' + new URLSearchParams(Object.assign({}, w.args, { win: w.id }));
      },

      /**
       * Custom title bars: the app reports pointer positions in screen coordinates while the user drags its own
       * title area (its document keeps the pointer captured). They become shell positions from where the drag
       * started, then the drag is the same as on a shell title bar, edge snapping included.
       */
      dragStart(id, sx, sy, frac, fy) {
        const w = wins.get(id);
        if (!w) return;
        focus(w);
        const r = w.el.getBoundingClientRect();
        const px = r.left + r.width * (frac == null ? 0.5 : frac);
        const py = r.top + (fy == null ? 18 : fy);
        w.drag = { sx, sy, px, py, s: dragSession(w, px, py) };
      },
      dragMove(id, sx, sy) {
        const w = wins.get(id);
        if (!w || !w.drag) return;
        const d = w.drag;
        d.s.move(d.px + (sx - d.sx), d.py + (sy - d.sy));
      },
      dragEnd(id) {
        const w = wins.get(id);
        if (!w || !w.drag) return;
        const d = w.drag;
        w.drag = null;
        d.s.end();
      },
      toggleMax(id) { const w = wins.get(id); if (w) toggleMax(w); },

      /** Compact view: small and above the other windows (width and height of the compact window), or back. */
      compact(id, on, width, height) { const w = wins.get(id); if (w) compactWin(w, !!on, width, height); },
      isCompact(id) { const w = wins.get(id); return !!(w && w.compact); },

      /**
       * The app asks for another size (Screenshot's settings need more room): kept from its top left, inside the
       * screen, never below its smallest. A maximised or snapped window stays as it is.
       */
      resize(id, width, height) {
        const w = wins.get(id);
        if (!w || w.max || w.tile) return;
        const mn = minOf(w);
        const a = workArea();
        const r = Object.assign({}, w.rect, { w: Math.max(mn[0], Math.round(+width || w.rect.w)), h: Math.max(mn[1], Math.round(+height || w.rect.h)) });
        r.w = Math.min(r.w, a.w);
        r.h = Math.min(r.h, a.h);
        if (r.y + r.h > a.y + a.h) r.y = Math.max(a.y, a.y + a.h - r.h);
        if (r.x + r.w > a.x + a.w) r.x = Math.max(a.x, a.x + a.w - r.w);
        w.rect = clampRect(r);
        applyRect(w);
      },

      /** A single-window app opened again with arguments: fn(args) gets them instead of the page reloading. */
      onArgs(id, fn) { const w = wins.get(id); if (w) w.onArgs = typeof fn === 'function' ? fn : null; },

      /** Screenshot: its own window stays out of the picture while one is taken (it keeps its place). */
      hide(id, on) { const w = wins.get(id); if (w) w.el.style.visibility = on ? 'hidden' : ''; },
      isMax(id) { const w = wins.get(id); return !!(w && w.max); },

      /**
       * What the window has open, for usage: { kind: 'file', name: path } or { kind: 'site', name: domain }, or
       * null.
       */
      setItem(id, item) {
        const w = wins.get(id);
        if (!w) return;
        const ok = item && (item.kind === 'file' || item.kind === 'site') && typeof item.name === 'string' && item.name;
        w.item = ok ? { kind: item.kind, name: item.name.slice(0, 1024) } : (item === null ? false : null);
      },
    },
    dialog: {
      open: (o, winId) => fileDialog('open', o, winId),
      save: (o, winId) => fileDialog('save', o, winId),
      folder: (o, winId) => fileDialog('folder', o, winId),
      confirm: (o, winId) => confirmDialog(o || {}, winId),
      prompt: (o, winId) => promptDialog(o || {}, winId),
      alert: (o, winId) => alertDialog(o || {}, winId),
    },

    /** What a window plays (sdk.js reports it): info { playing, title, artist, artwork, canNext, canPrev } or null. */
    media: { report: (winId, info, ctl) => mediaReport(winId, info, ctl), list: () => mediaList().map((m) => ({ winId: m.winId, title: mediaTitle(m), playing: !!m.playing })) },

    /** OS.tasks: the open windows, and switching to, closing and ending them. */
    tasks: {
      list: () => taskList(),
      services: () => taskServices(),

      /** fn(list) on every change, from the window winId (dropped when it closes). Returns the way to stop. */
      subscribe(fn, winId) {
        TASKS.subs.set(fn, winId || null);
        if (!TASKS.timer) { TASKS.timer = setInterval(pingWindows, PING_EVERY); pingWindows(); }
        return () => { TASKS.subs.delete(fn); if (!TASKS.subs.size) stopPings(); };
      },
      focus(id) { const w = wins.get(id); if (!w) return false; closePops(); hideMenu(); if (w.min) restore(w); else focus(w); return true; },

      /** As its own close button: asks first about unsaved changes. -> whether it closed */
      close(id) { const w = wins.get(id); return w ? closeWin(w) : Promise.resolve(false); },

      /** Closes it without asking (the app has asked the person first). */
      end(id) { const w = wins.get(id); return w ? closeWin(w, true) : Promise.resolve(false); },
      openMonitor: () => openMonitor(),

      /** How long since anyone used the desktop (ms). */
      idle: () => Date.now() - TASKS.input,

      /** An app's page saw input: someone is using the desktop. */
      input: () => inputSeen(),
      locked: () => !!UI.lockShown,

      /** fn runs (and is waited for, briefly) before the screen locks or the session ends. */
      beforeLeaving(fn) { TASKS.leave.add(fn); return () => TASKS.leave.delete(fn); },
    },
    get csrf() { return S.csrf; },

    /** Printing on a LiteLink device (OS.print in the SDK): available() waits for the device to answer. */
    print: {
      available: async () => { if (DEV.readyP) await DEV.readyP; return canPrint(); },
      print: (pdf, o, winId) => printDialog(pdf, o, winId),
      jobs: () => printJobs(),
      cancel: (job) => cancelPrintJob(job),
    },

    /** Admin/user changes made in Settings (e.g. display name) refresh shell state. */
    refreshUser(user) { if (user) { S.user = Object.assign({}, S.user, user); renderBars(); } },
    refreshSystem(sys) { if (sys) { S.system = Object.assign({}, S.system, sys); renderBars(); } },

    /**
     * The account's apps asked of the server again, after the Store installs or uninstalls one: the launcher, the
     * taskbar, the desktop and "Open with" follow. Windows already open stay until they close.
     */
    async refreshApps() {
      const list = await api('store.launcher');
      if (!Array.isArray(list)) return;
      window.LOS_setApps(list);
      renderBars();
      renderDesktopIcons();
      if (UI.pop === 'launcher') renderLauncherBody();
    },

    /** Settings › System › Power: lock the screen, or sign out (asks first when windows have unsaved changes). */
    lock() { lockScreen(); },
    signOut() { signOut(); },

    /**
     * For the broker (broker.js), which serves store apps' sandboxed pages: the window whose frame a message came
     * from, whether a window is still open, its answer to a ping, and what its page asked to keep across a reload.
     */
    sandbox: {
      find(source) {
        for (const w of wins.values()) {
          if (w.app.sandbox && w.iframe.contentWindow === source) return { id: w.id, app: { id: w.app.id }, args: Object.assign({}, w.args) };
        }
        return null;
      },
      has: (id) => { const w = wins.get(id); return !!(w && w.app.sandbox); },
      responded(id) { const w = wins.get(id); if (!w) return; w.pingAt = 0; if (w.responding === false) { w.responding = true; tasksChanged(); } },
      kept(id, value) { const w = wins.get(id); if (w && w.app.sandbox) w.sandboxKeep = value; },
    },
  };

  boot();
})();
