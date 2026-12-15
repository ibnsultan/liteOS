/**
 * Browser
 *
 * Tabs, the new tab page, history, bookmarks, downloads (saved to your drive), find in page, printing, private
 * windows and settings. The Browser's data lives in the user's drive at /.browser/data.json (hidden from Files).
 */
LiteOS.ready((OS) => {
  'use strict';

  const U = OS.util;
  const esc = U.escape;
  const ic = (n, s) => LOS_icon(n, s || 16);

  /**
   * The Browser's own menu icons: one set of outline strokes in the text colour, as browsers draw their menus, rather
   * than the system set's coloured pictures. Menu items take them as svg (menu.js).
   */
  const MENU_ICONS = {
    plus: 'M6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-11A2.5 2.5 0 0 1 6.5 4z M12 8.5v7 M8.5 12h7',
    external: 'M6 4.5h12A2.5 2.5 0 0 1 20.5 7v10a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17V7A2.5 2.5 0 0 1 6 4.5z M3.5 9h17',
    clock: 'M4.6 15A8 8 0 1 0 6.3 6.3L4 8.6 M4 4.5v4.1h4.1 M12 8v4.3l2.8 1.7',
    download: 'M12 4v10.5 M7.5 10l4.5 4.5 4.5-4.5 M5 19.5h14',
    star: 'M12 3.8l2.5 5.1 5.6.8-4 4 .9 5.6-5-2.6-5 2.6.9-5.6-4-4 5.6-.8z',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1.3 1.3 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.3-1.3',
    save: 'M6 4h9.5L20 8.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M8 4v4.5h6.5V4 M8 20v-5.5h8V20',
    settings: 'M19.3 12.2L21.2 14l-1.3 3.1-2.6-.1-.3.3.1 2.6-3.1 1.3-1.8-1.9h-.4L10 21.2l-3.1-1.3.1-2.6-.3-.3-2.6.1L2.8 14l1.9-1.8v-.4L2.8 10l1.3-3.1 2.6.1.3-.3-.1-2.6L10 2.8l1.8 1.9h.4L14 2.8l3.1 1.3-.1 2.6.3.3 2.6-.1 1.3 3.1-1.9 1.8z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    x: 'M6.5 6.5l11 11 M17.5 6.5l-11 11',
    open: 'M5 12h14 M13 6l6 6-6 6',
    back: 'M19 12H5 M11 6l-6 6 6 6',
    forward: 'M5 12h14 M13 6l6 6-6 6',
    reload: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3l2.2 2.1 M19.5 4v4.8h-4.8',
    copy: 'M10 8h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2',
    rename: 'M4 20h4L18.6 9.4a2.1 2.1 0 0 0-3-3L5 17v3z M14 8l2 2',
    image: 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M4 16l4.5-4.5 4 4 2-2L20 19 M15 8.5h.01',
    search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z M15.3 15.3L20 20',
    zoom: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z M15.3 15.3L20 20 M10.5 8v5 M8 10.5h5',
    minus: 'M6 12h12',
    add: 'M12 6v12 M6 12h12',
    fullscreen: 'M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9 M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9 M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15 M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15',
    selectAll: 'M4 7V5a1 1 0 0 1 1-1h2 M11 4h2 M17 4h2a1 1 0 0 1 1 1v2 M20 11v2 M20 17v2a1 1 0 0 1-1 1h-2 M13 20h-2 M7 20H5a1 1 0 0 1-1-1v-2 M4 13v-2 M8.5 8.5h7v7h-7z',
    print: 'M7 9V4h10v5 M7 17H5.5A1.5 1.5 0 0 1 4 15.5v-5A1.5 1.5 0 0 1 5.5 9h13a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H17 M7 14h10v6H7z',
    bookmark: 'M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z',
    power: 'M12 3.5v8 M7.2 6.3a7.5 7.5 0 1 0 9.6 0',
    palette: 'M12 3.5a8.5 8.5 0 0 0 0 17c1.1 0 1.7-.8 1.7-1.7 0-1.2-1-1.6-1-2.6 0-.9.7-1.6 1.7-1.6h2.1a4 4 0 0 0 4-4c0-4-3.8-7.1-8.5-7.1z M7.8 12.2h.01 M9.6 8h.01 M14.4 8h.01',
    shield: 'M12 3.5l7 2.8v5.3c0 4.4-3 7.7-7 8.9-4-1.2-7-4.5-7-8.9V6.3z',
    privateWin: 'M3 11h18 M6.5 11l1.6-5.5h7.8l1.6 5.5 M7.5 19.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M16.5 19.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M10.5 16.2a2.2 2.2 0 0 1 3 0',
    reopen: 'M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 8.8 M4.5 4v4.8h4.8',
    folder: 'M3.5 7.5a2 2 0 0 1 2-2h3.8l2 2h7.2a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z',
    up: 'M6 14.5l6-6 6 6',
    down: 'M6 9.5l6 6 6-6',
    more: 'M7 7l5 5-5 5 M13 7l5 5-5 5',
  };
  const mi = (n) => '<svg class="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + MENU_ICONS[n] + '"></path></svg>';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  /**
   * Constants
   *
   * Internal page addresses, search engines, the data file, badge colours.
   */
  const NEWTAB = 'liteos://newtab';
  const PAGES = { [NEWTAB]: 'New tab', 'liteos://history': 'History', 'liteos://bookmarks': 'Bookmarks', 'liteos://downloads': 'Downloads', 'liteos://settings': 'Browser settings' };
  const ENGINES = {
    google: { name: 'Google', url: 'https://www.google.com/search?igu=1&q=', host: 'google.com' },
    bing: { name: 'Bing', url: 'https://www.bing.com/search?q=', host: 'bing.com' },
    brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=', host: 'search.brave.com' },
    wikipedia: { name: 'Wikipedia', url: 'https://en.wikipedia.org/w/index.php?search=', host: 'wikipedia.org' },
  };
  const DATA_DIR = '/.browser';
  const DATA_FILE = DATA_DIR + '/data.json';
  const LETTER_COLORS = ['#2F6FD6', '#0F7A6E', '#1A8A54', '#B7791F', '#DD630A', '#D63B41', '#C9306B', '#6B4CCB'];

  /**
   * A private window (opened with private=1) keeps no history, no tabs for next time and no list of its downloads,
   * and its zoom changes last only while it is open. Bookmarks, shortcuts and settings changed in it are kept.
   */
  const PRIVATE = OS.args.private === '1';

  /**
   * Data
   *
   * History, shortcuts, bookmarks, the last session's tabs, downloads and settings.
   */
  let data = { v: 1, history: [], shortcuts: [], hidden: [], bookmarks: [], session: [], downloads: [], zoom: {}, settings: { engine: 'google', startup: 'newtab', homepage: '', saveHistory: true, bookmarksBar: true } };
  let dataLoaded = false;

  /** Reads the Browser's data. Downloads that were in progress when the window closed can't still be running. */
  async function loadData() {
    try {
      const r = await OS.fs.read(DATA_FILE, { track: false });
      const j = JSON.parse(r.content || '{}');
      data = Object.assign(data, j, { settings: Object.assign({}, data.settings, j.settings || {}) });
    } catch (e) { /* first run: defaults */ }
    data.downloads.forEach((d) => { if (d.status === 'busy') { d.status = 'error'; d.error = 'Interrupted'; } });
    if (!Array.isArray(data.bookmarks)) data.bookmarks = [];
    lastSession = Array.isArray(data.session) ? data.session.filter((x) => x && typeof x.url === 'string') : [];
    if (PRIVATE) { data.history = []; data.downloads = []; }
    dataLoaded = true;
  }
  let dirReady = false;
  const saveData = U.debounce(async () => {
    if (!dataLoaded) return;
    try {
      if (!dirReady) { try { await OS.fs.mkdir(DATA_DIR); } catch (e) { /* exists */ } dirReady = true; }
      let out = data;
      if (PRIVATE) {
        /** A private window writes back only what it keeps, over what is on the drive. */
        let disk = {};
        try { disk = JSON.parse((await OS.fs.read(DATA_FILE, { track: false })).content || '{}'); } catch (e) { /* none yet */ }
        out = Object.assign({}, disk, { shortcuts: data.shortcuts, hidden: data.hidden, bookmarks: data.bookmarks, settings: data.settings });
      }
      await OS.fs.write(DATA_FILE, JSON.stringify(out));
    } catch (e) { console.warn('Browser data not saved:', e.message); }
  }, 700);

  /**
   * Addresses
   *
   * Address bar text to a URL or a search, and favicons or letter badges.
   */
  const isInternal = (u) => Object.prototype.hasOwnProperty.call(PAGES, u);
  const engine = () => ENGINES[data.settings.engine] || ENGINES.google;
  function safeUrl(u) {
    try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : null; } catch (e) { return null; }
  }

  /** Address-bar text → URL, internal page or search. */
  function toUrl(text) {
    const s = String(text || '').trim();
    if (!s) return NEWTAB;
    if (isInternal(s)) return s;
    if (/^https?:\/\//i.test(s)) return safeUrl(s) || engine().url + encodeURIComponent(s);
    if (!/\s/.test(s)) {
      const hostLike = /^(localhost|[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d{1,5})?([/?#].*)?$/i;
      if (hostLike.test(s)) {
        const local = /^(localhost|127\.|\d{1,3}(\.\d{1,3}){3}|\[)/i.test(s);
        const u = safeUrl((local ? 'http://' : 'https://') + s);
        if (u) return u;
      }
    }
    return engine().url + encodeURIComponent(s);
  }
  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return u; } };
  const favUrl = (u) => 'https://www.google.com/s2/favicons?sz=64&domain=' + encodeURIComponent(hostOf(u));
  const colorFor = (s) => LETTER_COLORS[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % LETTER_COLORS.length];

  function favicon(u, cls) {
    const h = hostOf(u);
    return '<img class="' + (cls || 'br-fav') + '" src="' + esc(favUrl(u)) + '" alt="" referrerpolicy="no-referrer" data-letter="' + esc((h[0] || '?').toUpperCase()) + '" data-color="' + colorFor(h) + '">';
  }

  /** Broken favicons become letter badges. */
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.letter) return;
    const span = document.createElement('span');
    span.className = img.classList.contains('br-fav') ? 'br-fav letter' : 'letter';
    span.textContent = img.dataset.letter;
    if (!img.classList.contains('br-fav')) span.style.background = img.dataset.color;
    img.replaceWith(span);
  }, true);

  /**
   * Chrome
   *
   * Toolbar icons, the private badge, and room for the window's buttons.
   */
  const tabsEl = $('#tabs');
  const content = $('#content');
  const addr = $('#addr');
  const progress = $('#progress');
  $('#back').innerHTML = ic('back');
  $('#forward').innerHTML = ic('forward');
  $('#reload').innerHTML = ic('reload');
  $('#home').innerHTML = ic('home2');
  $('#downloads').innerHTML = ic('download');
  $('#menu').innerHTML = ic('moreV');
  $('#star').innerHTML = ic('star', 15);
  $('#zoomBadge').innerHTML = mi('zoom');
  const bookbar = $('#bookbar');
  const bookList = $('#bookList');
  $('#bookMore').innerHTML = mi('more');
  if (PRIVATE) {
    document.body.classList.add('br-private-win');
    const badge = $('#privateBadge');
    badge.hidden = false;
    badge.innerHTML = mi('privateWin') + '<span>Private</span>';
  }

  /** Tabs live in the window's title bar: leave room for the window buttons and drag from empty space. */
  if (OS.win.controlsWidth) {
    document.body.classList.add('in-shell');
    tabsEl.style.paddingRight = (OS.win.controlsWidth + 8) + 'px';
    OS.win.dragRegion(tabsEl, (t) => t === tabsEl);
  }

  /**
   * Tabs
   *
   * Opening, closing and switching tabs, the tab strip, toolbar and loading.
   */
  let tabs = [];
  let active = null;
  let seq = 0;

  function makeTab(url, background) {
    const pane = document.createElement('div');
    pane.className = 'br-pane';
    pane.hidden = true;
    content.appendChild(pane);
    const t = { id: ++seq, stack: [], idx: -1, pane, frame: null, title: 'New tab', loading: false, url: NEWTAB, entering: tabs.length > 0 };
    tabs.push(t);
    if (!background || !active) activate(t);
    navigate(t, url || NEWTAB, true);
    return t;
  }

  function closeTab(t) {
    const i = tabs.indexOf(t);
    if (i < 0 || t.closing) return;
    const el = tabsEl.querySelector('[data-tab="' + t.id + '"]');
    if (el && tabs.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      t.closing = true;
      el.classList.add('leave');
      setTimeout(() => { t.closing = false; finishClose(t); }, 170);
      return;
    }
    finishClose(t);
  }

  function finishClose(t) {
    const i = tabs.indexOf(t);
    if (i < 0) return;
    if (t.url !== NEWTAB || t.stack.length > 1) {
      closedTabs.push({ url: t.url, stack: t.stack.slice(), idx: t.idx, at: i });
      if (closedTabs.length > 25) closedTabs.shift();
    }
    if (findTab === t) closeFind();
    dropLocal(t);
    t.pane.remove();
    tabs.splice(i, 1);
    if (!tabs.length) { OS.win.close(); return; }
    if (active === t) activate(tabs[Math.min(i, tabs.length - 1)]);
    renderTabs();
  }

  function activate(t) {
    if (active !== t) closeFind();
    active = t;
    tabs.forEach((x) => { x.pane.hidden = x !== t; });
    renderTabs();
    updateChrome();
  }

  function renderTabs() {
    tabsEl.innerHTML = tabs.map((t) => '<div class="br-tab' + (t === active ? ' active' : '') + (t.entering ? ' enter' : '') + (t.closing ? ' leave' : '') + '" role="tab" draggable="true" aria-selected="' + (t === active) + '" data-tab="' + t.id + '" title="' + esc(t.title) + '">' +
      (t.loading ? '<span class="br-spin"></span>' : isInternal(t.url) ? '<span class="br-fav">' + ic(t.url === 'liteos://history' ? 'clock' : t.url === 'liteos://bookmarks' ? 'star' : t.url === 'liteos://downloads' ? 'download' : t.url === 'liteos://settings' ? 'settings' : 'globe', 14) + '</span>' : favicon(t.url)) +
      '<span class="br-tab-title">' + esc(t.title) + '</span><span class="br-tab-x" data-close="' + t.id + '" title="Close tab (Ctrl+W)" aria-label="Close tab">' + ic('x', 12) + '</span></div>').join('') +
      '<button class="icon-btn br-newtab" id="newTab" title="New tab (Ctrl+T)" aria-label="New tab">' + ic('plus') + '</button>';
    tabs.forEach((t) => { t.entering = false; });
    saveSession();
  }

  /** The toolbar for the active tab. Usage tracking gets the site's name only, never the page's address. */
  function updateChrome() {
    if (!active) return;
    const t = active;
    if (document.activeElement !== addr) addr.value = isInternal(t.url) ? (t.url === NEWTAB ? '' : t.url) : t.url;
    $('#addrIco').innerHTML = ic(isInternal(t.url) ? 'search' : (t.url.startsWith('https:') ? 'lock' : 'globe'), 14);
    $('#back').disabled = t.idx <= 0;
    $('#forward').disabled = t.idx >= t.stack.length - 1;
    $('#reload').innerHTML = ic(t.loading ? 'x' : 'reload');
    $('#reload').title = t.loading ? 'Stop' : 'Reload (F5)';
    const star = $('#star');
    star.hidden = isInternal(t.url);
    const marked = !!findBookmark(t.url);
    star.classList.toggle('on', marked);
    star.title = marked ? 'Edit bookmark for this tab (Ctrl+D)' : 'Bookmark this tab (Ctrl+D)';
    star.setAttribute('aria-label', star.title);
    const badge = $('#zoomBadge');
    const pct = zoomOf(t.url);
    badge.hidden = pct === 100;
    badge.title = 'Zoom: ' + pct + '%';
    badge.setAttribute('aria-label', 'Zoom: ' + pct + '%');
    badge.style.right = star.hidden ? '5px' : '35px';
    const inBar = (star.hidden ? 0 : 1) + (badge.hidden ? 0 : 1);
    addr.style.paddingRight = inBar > 1 ? '68px' : '';
    progress.hidden = !t.loading;
    $('#downloads').classList.toggle('busy', data.downloads.some((d) => d.status === 'busy'));
    OS.win.setTitle(t.title + (PRIVATE ? ' — Private browsing' : ' — Browser'));
    let host = '';
    try { host = isInternal(t.url) ? '' : new URL(t.url).hostname.replace(/^www\./, ''); } catch (e) { host = ''; }
    if (OS.win.setItem) OS.win.setItem(host ? { kind: 'site', name: host } : null);
  }

  /**
   * Shows or hides the tab's loading state; it never spins longer than 15 seconds. When the tab stops waiting, so does
   * a page still loading behind the shown one.
   */
  function setLoading(t, on) {
    t.loading = on;
    clearTimeout(t.loadTimer);
    if (on) t.loadTimer = setTimeout(() => setLoading(t, false), 15000);
    else if (t.frame && t.frame.classList.contains('pending')) showPage(t, t.frame);
    renderTabs();
    updateChrome();
  }

  /**
   * A new page loads hidden (the previous page, or a spinner, stays in front) and is swapped in: when its frame has
   * loaded, when the tab stops waiting (a page that never finishes loading, or a link that turned out to be a file),
   * or, in place of the spinner, as soon as the page reports itself. So the spinner never outlasts the tab's own.
   */
  function showPage(t, f) {
    if (t.frame !== f || !f.classList.contains('pending')) return;
    f.classList.remove('pending');
    $$('.br-frame', t.pane).forEach((x) => { if (x !== f) x.remove(); });
    const blank = $('.br-blank', t.pane);
    if (blank) blank.remove();
  }

  /**
   * Navigation
   *
   * Opens url in the tab. LiteOS's own address would put LiteOS inside itself, so it gets a card instead. A web page
   * keeps whatever is showing (the previous page) until the new page has loaded, then swaps.
   */
  function navigate(t, url, push) {
    if (!url) return;
    t.file = null;
    if (push) { t.stack = t.stack.slice(0, t.idx + 1); t.stack.push(url); t.idx = t.stack.length - 1; }
    t.url = url;
    applyZoom(t);
    if (window.LOS_localhost && window.LOS_localhost.isLocal(url)) { showLocal(t, url); return; }
    dropLocal(t);
    if (isInternal(url)) {
      if (t.frame) { t.frame.remove(); t.frame = null; }
      t.title = PAGES[url];
      setLoading(t, false);
      renderPage(t);
      return;
    }
    if (isLiteOS(url)) { showSelf(t, url); return; }
    const hadPage = !!t.pane.querySelector('.br-frame:not(.pending)');
    if (!hadPage) { t.pane.innerHTML = '<div class="br-blank"><span class="br-spin big"></span></div>'; }
    $$('.br-frame.pending', t.pane).forEach((f) => f.remove());
    const f = makeFrame(t);
    f.classList.add('pending');
    t.pane.appendChild(f);
    t.frame = f;
    t.title = hostOf(url);
    f.src = url;
    t.expectReport = true;
    setLoading(t, true);
    recordVisit(url);
    checkFrame(t, url, f);
  }

  /**
   * This device's virtual localhost
   *
   * http://localhost:<port> is a server started in LiteOS (php -S in the Terminal or Code), reachable only from
   * LiteOS's windows on this device (assets/js/localhost/localhost.js). Its pages show in a frame sandboxed like Code's
   * preview; links and forms inside them come back here as navigations, so back, forward, reload, the address bar and
   * the title work as for any site. A JSON answer shows in the Browser's JSON viewer instead.
   */
  function showLocal(t, url) {
    const L = window.LOS_localhost;
    $$('.br-frame', t.pane).forEach((x) => x.remove());
    t.frame = null;
    recordVisit(url);
    if (t.local && t.localPort === L.portOf(url)) { t.local.go(url); return; }
    dropLocal(t);
    t.pane.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'br-local';
    t.pane.appendChild(box);
    t.title = hostOf(url);
    t.localPort = L.portOf(url);
    setLoading(t, true);
    t.local = L.view(box, url, {
      onNavigate: (u, method, fromPage) => {
        dropJson(t);
        if (fromPage) { t.stack = t.stack.slice(0, t.idx + 1); t.stack.push(u); t.idx = t.stack.length - 1; recordVisit(u); }
        else if (t.stack[t.idx] !== u) t.stack[t.idx] = u;
        t.url = u;
        applyZoom(t);
        if (t === active) updateChrome();
      },
      onTitle: (title) => { t.title = title || hostOf(t.url); if (title) noteTitle(t.url, title); renderTabs(); if (t === active) updateChrome(); },
      onLoading: (on) => setLoading(t, on),
      onExternal: (u) => navigate(t, u, true),
      onDocument: (res, u, type) => {
        if (!isJsonType(type) || !res.body || res.body.byteLength > JSON_VIEW_MAX) return false;
        showJson(t, u, new TextDecoder().decode(res.body).replace(/^\uFEFF/, ''));
        return true;
      },
    });
  }
  function dropLocal(t) {
    if (!t.local) return;
    t.local.destroy();
    t.local = null;
    t.localPort = 0;
    const box = $('.br-local', t.pane);
    if (box) box.remove();
  }

  /**
   * Links clicked inside pages
   *
   * LiteOS can't see where another site's frame navigates. The LiteOS Frame Helper extension reports each framed page's
   * address and title; a report is trusted only from the tab's own frame, and only for an address on the origin that
   * actually sent it (no address-bar spoofing).
   *
   * The page reports itself as it starts, again once its HTML has been read, and at full load. It shows as soon as it
   * has something to show, not after every script and picture has loaded: right away in place of the spinner, and over
   * a previous page once it has its title (its head has been read and it's drawing) or shortly after it started. A page
   * without a title (a video or picture on its own) shows the site, not the previous page's title. A report of the page
   * asked for, after redirects, replaces it in the history; another is a link followed. A link to a file is saved to
   * the drive rather than shown in the browser's viewer (checkFrame).
   */
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.type !== 'liteos-frame-location' || typeof m.url !== 'string') return;
    const t = tabs.find((x) => x.frame && x.frame.contentWindow === e.source);
    if (!t) return;
    
    /** On a LiteLink device, files dropped from the device itself are refused in the page (see Drag and drop). */
    if (OS.device.api) { try { e.source.postMessage({ type: 'liteos-frame-policy', hostFiles: false }, e.origin); } catch (err) { /* frame gone */ } }
    const url = safeUrl(m.url);
    if (!url) return;
    try { if (new URL(url).origin !== e.origin) return; } catch (err) { return; }
    if (t.frame && t.frame.classList.contains('pending')) {
      const f = t.frame;
      if ($('.br-blank', t.pane) || (typeof m.title === 'string' && m.title.trim())) showPage(t, f);
      else { clearTimeout(t.showTimer); t.showTimer = setTimeout(() => showPage(t, f), 600); }
    }
    const title = typeof m.title === 'string' ? m.title.trim().slice(0, 200) : '';
    t.title = title || hostOf(url);
    if (url !== t.url) {
      if (t.expectReport) {
        t.stack[t.idx] = url;
        renameVisit(t.url, url);
      } else {
        t.stack = t.stack.slice(0, t.idx + 1); t.stack.push(url); t.idx = t.stack.length - 1;
        recordVisit(url);
      }
      t.url = url;
      applyZoom(t);
      checkFrame(t, url, t.frame);
    }
    if (title) noteTitle(url, title);
    t.expectReport = false;
    renderTabs();
    if (t === active) updateChrome();
  });

  /**
   * Sites that refuse frames, files and JSON
   *
   * With the LiteOS Frame Helper extension such sites load normally. Without it, the server is asked whether the site
   * refuses frames, and a card shows instead of a blank page.
   *
   * The same check says whether the address is a file rather than a page (a video, a PDF, a download link). Frames
   * can't start downloads (no allow-downloads), so files never go to the computer's own Downloads: a file sent as a
   * download is saved to the drive's Downloads folder, and other files get a page with a preview and Save buttons. A
   * JSON document comes with its text, for the JSON viewer.
   */
  const hasFrameHelper = () => document.documentElement.hasAttribute('data-liteos-frame-helper');
  const frameChecks = new Map();
  function checkFrame(t, url, f) {
    if (!frameChecks.has(url)) {
      frameChecks.set(url, OS.api('net.framecheck', undefined, { url }).catch(() => ({ blocked: false })));
      if (frameChecks.size > 300) frameChecks.delete(frameChecks.keys().next().value);
    }
    frameChecks.get(url).then((r) => {
      if (!r || t.frame !== f || t.url !== url) return;
      if (typeof r.json === 'string') { frameChecks.delete(url); showJson(t, url, r.json); return; }
      if (r.file) { frameChecks.delete(url); openFile(t, url, r.file); return; }
      if (r.blocked && !hasFrameHelper()) showBlocked(t, url);
    });
  }

  /** The address is a file. A download link: save it to Downloads and stay on the page. Else show the file page. */
  function openFile(t, url, file) {
    const shown = $('.br-frame:not(.pending)', t.pane);
    if (file.attachment && t.frame && t.frame.classList.contains('pending') && shown && t.idx > 0) {
      t.frame.remove();
      t.frame = shown;
      t.stack.splice(t.idx, 1);
      t.idx--;
      t.url = t.stack[t.idx];
      t.title = hostOf(t.url);
      setLoading(t, false);
      download(url, null, { name: file.name, tab: t });
      return;
    }
    showFile(t, url, file);
    if (file.attachment) download(url, null, { name: file.name });
  }

  const KINDS = { video: 'Video', audio: 'Audio', image: 'Picture', 'application/pdf': 'PDF document', 'application/zip': 'ZIP archive', text: 'Text' };
  function kindOf(type) { return KINDS[type] || KINDS[String(type).split('/')[0]] || 'File'; }

  /**
   * The page for a file: its name, kind and size, with Save buttons. Previews are our own elements: no download button
   * in the video controls, and right-clicks get our menu.
   */
  function showFile(t, url, file) {
    $$('.br-frame', t.pane).forEach((x) => x.remove());
    t.frame = null;
    t.file = file;
    t.title = file.name;
    setLoading(t, false);
    const major = String(file.type).split('/')[0];
    const preview = major === 'video' ? '<video class="br-file-media" controls controlslist="nodownload" preload="metadata" src="' + esc(url) + '"></video>'
      : major === 'audio' ? '<audio class="br-file-audio" controls controlslist="nodownload" preload="metadata" src="' + esc(url) + '"></audio>'
        : major === 'image' ? '<img class="br-file-media" src="' + esc(url) + '" alt="" referrerpolicy="no-referrer">' : '';
    const meta = [kindOf(file.type), file.size >= 0 ? U.formatSize(file.size) : '', hostOf(url)].filter(Boolean).join(' · ');
    t.pane.innerHTML = '<div class="br-file">' + (preview ? '<div class="br-file-preview">' + preview + '</div>' : '<span class="br-file-ico">' + ic(major === 'video' ? 'video' : major === 'audio' ? 'music' : 'file', 40) + '</span>') +
      '<div class="br-file-info"><h1>' + esc(file.name) + '</h1><p>' + esc(meta) + '</p></div>' +
      '<div class="br-file-actions"><button class="btn" data-act="file-save-as">Save as…</button><button class="btn btn-primary" data-act="file-save">Save to Downloads</button></div></div>';
    renderTabs();
    if (t === active) updateChrome();
  }

  /**
   * JSON viewer
   *
   * A JSON document (a web API's answer, from the web or a local server) shows as text in the OS's own colours, with a
   * Pretty-print switch as other browsers have; the choice is kept in Browser settings. The text is the server's as it
   * came, and pretty-printing only re-spaces it, so long numbers keep every digit.
   */
  const JSON_VIEW_MAX = 4 * 1048576;
  const isJsonType = (type) => /^application\/([\w.+-]+\+)?json\s*(;|$)/i.test(String(type || '').trim());

  /** The text indented three spaces a level, empty objects and arrays kept on one line. Only for valid JSON. */
  function prettyJson(src) {
    const out = [];
    let depth = 0;
    const line = () => '\n' + '   '.repeat(depth);
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (c === '"') {
        let j = i + 1;
        while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
        out.push(src.slice(i, j + 1));
        i = j;
      } else if (c === '{' || c === '[') {
        let j = i + 1;
        while (j < src.length && /\s/.test(src[j])) j++;
        if (src[j] === (c === '{' ? '}' : ']')) { out.push(c + src[j]); i = j; continue; }
        depth++;
        out.push(c + line());
      } else if (c === '}' || c === ']') { depth--; out.push(line() + c); }
      else if (c === ',') out.push(',' + line());
      else if (c === ':') out.push(': ');
      else if (!/\s/.test(c)) out.push(c);
    }
    return out.join('');
  }

  /** Shows the document in the tab, in place of the page (a local server's view stays underneath for the next page). */
  function showJson(t, url, text) {
    $$('.br-frame, .br-blank, .br-blocked, .br-file, .br-json', t.pane).forEach((x) => x.remove());
    t.frame = null;
    let valid = true;
    try { JSON.parse(text); } catch (e) { valid = false; }
    const view = document.createElement('div');
    view.className = 'br-json';
    view.innerHTML = '<label class="br-json-bar"><input type="checkbox" data-json-pretty' + (valid ? '' : ' disabled') + '> Pretty-print</label>' +
      '<pre class="br-json-text selectable" tabindex="0" aria-label="JSON document"></pre>';
    view.jsonText = text;
    view.jsonValid = valid;
    t.pane.appendChild(view);
    fillJson(view);
    t.title = url.replace(/^https?:\/\//, '');
    setLoading(t, false);
    renderTabs();
    if (t === active) updateChrome();
  }
  function fillJson(view) {
    const pretty = !!data.settings.jsonPretty && view.jsonValid;
    $('[data-json-pretty]', view).checked = pretty;
    $('.br-json-text', view).textContent = pretty ? prettyJson(view.jsonText) : view.jsonText;
  }
  function dropJson(t) {
    const view = $('.br-json', t.pane);
    if (view) view.remove();
  }

  function isLiteOS(url) {
    try { return new URL(url, location.href).origin === location.origin; } catch (e) { return false; }
  }
  function showSelf(t, url) {
    $$('.br-frame', t.pane).forEach((x) => x.remove());
    t.frame = null;
    t.title = hostOf(url);
    setLoading(t, false);
    t.pane.innerHTML = '<div class="br-blocked"><div class="br-blocked-card">' + favicon(url, 'br-blocked-ico') +
      '<h1>This is LiteOS</h1>' +
      '<p>You’re already in LiteOS, so it can’t open inside itself. Open its apps from the launcher.</p>' +
      '</div></div>';
    renderTabs();
    if (t === active) updateChrome();
  }

  function showBlocked(t, url) {
    $$('.br-frame', t.pane).forEach((x) => x.remove());
    t.frame = null;
    setLoading(t, false);
    t.pane.innerHTML = '<div class="br-blocked"><div class="br-blocked-card">' + favicon(url, 'br-blocked-ico') +
      '<h1>' + esc(hostOf(url)) + ' can’t be shown here</h1>' +
      '<p>This site doesn’t allow other pages to display it, so it can’t open inside LiteOS.</p>' +
      '<div class="br-blocked-actions">' +
      '<button class="btn" data-act="copy-link">Copy link</button></div>' +
      '<p class="br-blocked-tip">The LiteOS Frame Helper browser extension lets sites like this open here.</p>' +
      '</div></div>';
  }

  /**
   * A tab's frame. Sites get what a normal tab gives them, except taking over LiteOS itself (no allow-top-navigation)
   * and starting downloads to the computer (no allow-downloads): files are saved to the drive instead (see checkFrame).
   * Video sites need presentation (Cast), encrypted-media (licensed music and films) and picture-in-picture.
   *
   * New tabs and windows never open outside LiteOS. With the Frame Helper, pages may open them: the helper turns each
   * one into a tab here (see 'liteos-open-tab'). Without it nothing could stop them, so pages can't open any.
   *
   * Once loaded, a page from LiteOS's own origin gives its title (other sites hide theirs), and focus comes back here
   * so the next click inside the page can be noticed (see the blur handler).
   */
  function makeFrame(t) {
    const f = document.createElement('iframe');
    f.className = 'br-frame';
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-modals allow-presentation allow-pointer-lock allow-orientation-lock' +
      (hasFrameHelper() ? ' allow-popups allow-popups-to-escape-sandbox' : ''));
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    f.setAttribute('allow', 'fullscreen; clipboard-write; autoplay; encrypted-media; picture-in-picture; web-share; accelerometer; gyroscope');
    f.title = 'Web page';
    f.addEventListener('load', () => {
      sendVolume(f);
      if (t.frame !== f) return;
      showPage(t, f);
      setLoading(t, false);
      try { const doc = f.contentDocument; if (doc && doc.title) { t.title = doc.title; renderTabs(); updateChrome(); } } catch (e) { /* cross-origin */ }
      if (active === t && document.activeElement === f) setTimeout(() => { try { window.focus(); } catch (e) { /* ignore */ } }, 50);
    });
    return f;
  }

  /**
   * A click inside a web page moves focus into its frame. Links inside other sites can't be observed directly, so that
   * counts as "maybe navigating": the loading bar shows until the frame finishes loading, or briefly if nothing loads.
   */
  window.addEventListener('blur', () => {
    const t = active;
    if (!t || !t.frame || document.activeElement !== t.frame) return;
    setTimeout(() => {
      if (document.activeElement !== t.frame || t.loading) return;
      setLoading(t, true);
      clearTimeout(t.loadTimer);
      t.loadTimer = setTimeout(() => setLoading(t, false), 2500);
    }, 0);
  });

  function go(text) { if (active) navigate(active, toUrl(text), true); addr.blur(); }
  function back() { const t = active; if (t && t.idx > 0) { t.idx--; navigate(t, t.stack[t.idx], false); } }
  function forward() { const t = active; if (t && t.idx < t.stack.length - 1) { t.idx++; navigate(t, t.stack[t.idx], false); } }
  function reload() {
    const t = active;
    if (!t) return;
    if (t.loading && t.frame) {
      const pending = $('.br-frame.pending', t.pane);
      const shown = $('.br-frame:not(.pending)', t.pane);
      if (pending && shown) { pending.remove(); t.frame = shown; } else t.frame.src = 'about:blank';
      setLoading(t, false);
      return;
    }
    navigate(t, t.url, false);
  }

  /** A visit starts with the site's name as its title; the page's own title replaces it once known (noteTitle). */
  function recordVisit(url) {
    if (PRIVATE || !data.settings.saveHistory) return;
    const last = data.history[0];
    if (last && last.url === url && Date.now() - last.t < 60000) return;
    data.history.unshift({ url, title: hostOf(url), t: Date.now() });
    if (data.history.length > 1500) data.history.length = 1500;
    saveData();
  }

  function noteTitle(url, title) {
    if (PRIVATE || !title) return;
    const h = data.history.slice(0, 50).find((x) => x.url === url);
    if (!h || h.title === title) return;
    h.title = title;
    saveData();
  }

  /** The address asked for redirected (a site sends http to https, or / to its home page): the visit is the result. */
  function renameVisit(from, to) {
    if (PRIVATE) return;
    const h = data.history.slice(0, 10).find((x) => x.url === from);
    if (!h) return;
    h.url = to;
    h.title = hostOf(to);
    saveData();
  }

  /**
   * Zoom
   *
   * Each site keeps its own zoom, as in other browsers: the tab's content is drawn larger or smaller and the page lays
   * itself out for the space that leaves, and the level is kept in the Browser's data for that site (LiteOS's own pages
   * each keep theirs). Ctrl+plus, Ctrl+minus and Ctrl+0 change it while the Browser has the keyboard, and Ctrl+wheel
   * over LiteOS's own pages; inside another site's page those keys and the wheel belong to that page.
   */
  const ZOOM_LEVELS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];
  function zoomKey(url) {
    if (isInternal(url)) return url;
    try { return new URL(url).host.toLowerCase(); } catch (e) { return ''; }
  }
  function zoomOf(url) {
    const z = data.zoom && typeof data.zoom === 'object' ? +data.zoom[zoomKey(url)] : 100;
    return ZOOM_LEVELS.includes(z) ? z : 100;
  }

  /** Draws the tab at its site's zoom: a pane as much larger or smaller as the zoom, scaled back to the tab's size. */
  function applyZoom(t) {
    const z = zoomOf(t.url) / 100;
    const st = t.pane.style;
    if (z === 1) { st.width = st.height = st.transform = st.transformOrigin = ''; return; }
    st.width = st.height = (100 / z) + '%';
    st.transform = 'scale(' + z + ')';
    st.transformOrigin = '0 0';
  }
  function setZoom(pct) {
    const t = active;
    const key = t ? zoomKey(t.url) : '';
    if (!key) return;
    if (!data.zoom || typeof data.zoom !== 'object') data.zoom = {};
    if (pct === 100) delete data.zoom[key]; else data.zoom[key] = pct;
    saveData();
    tabs.forEach(applyZoom);
    updateChrome();
    fillBubble();
    if (isInternal(t.url) && t.url === 'liteos://settings') renderPage(t);
  }
  function zoomStep(dir) {
    if (!active) return;
    const now = zoomOf(active.url);
    const next = dir > 0 ? ZOOM_LEVELS.find((z) => z > now) : [...ZOOM_LEVELS].reverse().find((z) => z < now);
    if (next) setZoom(next);
  }

  function zoomRow() {
    const pct = () => (active ? zoomOf(active.url) : 100);
    return { label: 'Zoom', svg: mi('zoom'), controls: [
      { svg: mi('minus'), title: 'Make text smaller (Ctrl+minus)', disabled: () => pct() <= ZOOM_LEVELS[0], action: () => zoomStep(-1) },
      { text: () => pct() + '%' },
      { svg: mi('add'), title: 'Make text larger (Ctrl+plus)', disabled: () => pct() >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1], action: () => zoomStep(1) },
      'sep',
      { svg: mi('fullscreen'), title: 'Full screen', close: true, action: toggleFullScreen },
    ] };
  }

  /** Full screen shows only the tab's page; Esc leaves it. */
  function toggleFullScreen() {
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
    if (!content.requestFullscreen) return;
    content.requestFullscreen({ navigationUI: 'hide' }).catch(() => OS.notify('This window can’t go full screen here.', { type: 'error', title: 'Full screen' }));
  }
  let wheelAt = 0;
  content.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (Date.now() - wheelAt < 120) return;
    wheelAt = Date.now();
    zoomStep(e.deltaY < 0 ? 1 : -1);
    openBubble(true);
  }, { passive: false });

  /**
   * The address bar's zoom bubble, as other browsers have: the level, smaller, larger and Reset. The badge opens it;
   * zooming with the keys or the wheel shows it for a moment (brief), and it stays while the pointer is over it.
   */
  let bubble = null;
  let bubbleTimer = 0;
  function closeBubble() {
    if (!bubble) return;
    clearTimeout(bubbleTimer);
    bubble.remove();
    bubble = null;
    document.removeEventListener('pointerdown', bubbleOutside, true);
    document.removeEventListener('keydown', bubbleKey, true);
    window.removeEventListener('blur', closeBubble);
  }
  function bubbleOutside(e) { if (bubble && !bubble.contains(e.target) && !e.target.closest('#zoomBadge')) closeBubble(); }
  function bubbleKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeBubble(); } }
  function fillBubble() {
    if (!bubble) return;
    const pct = active ? zoomOf(active.url) : 100;
    $('.zb-pct', bubble).textContent = pct + '%';
    $('[data-zb=out]', bubble).disabled = pct <= ZOOM_LEVELS[0];
    $('[data-zb=in]', bubble).disabled = pct >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
    const badge = $('#zoomBadge');
    const r = (badge.hidden ? $('#addr') : badge).getBoundingClientRect();
    bubble.style.top = (r.bottom + 8) + 'px';
    bubble.style.left = Math.max(8, Math.min(r.right - bubble.offsetWidth + (badge.hidden ? -6 : 6), window.innerWidth - bubble.offsetWidth - 8)) + 'px';
  }
  function openBubble(brief) {
    clearTimeout(bubbleTimer);
    if (!bubble) {
      bubble = document.createElement('div');
      bubble.className = 'br-zoom-bubble';
      bubble.setAttribute('role', 'dialog');
      bubble.setAttribute('aria-label', 'Zoom');
      bubble.innerHTML = '<span class="zb-pct" aria-live="polite"></span>' +
        '<button type="button" class="icon-btn" data-zb="out" title="Make text smaller (Ctrl+minus)" aria-label="Make text smaller">' + mi('minus') + '</button>' +
        '<button type="button" class="icon-btn" data-zb="in" title="Make text larger (Ctrl+plus)" aria-label="Make text larger">' + mi('add') + '</button>' +
        '<button type="button" class="zb-reset" data-zb="reset">Reset</button>';
      bubble.addEventListener('mousedown', (e) => e.preventDefault());
      bubble.addEventListener('click', (e) => {
        const b = e.target.closest('[data-zb]');
        if (!b || b.disabled) return;
        if (b.dataset.zb === 'reset') { setZoom(100); closeBubble(); return; }
        zoomStep(b.dataset.zb === 'in' ? 1 : -1);
      });
      bubble.addEventListener('pointerenter', () => clearTimeout(bubbleTimer));
      bubble.addEventListener('pointerleave', () => { if (bubble && bubble.brief) bubbleTimer = setTimeout(closeBubble, 1500); });
      document.body.appendChild(bubble);
      document.addEventListener('pointerdown', bubbleOutside, true);
      document.addEventListener('keydown', bubbleKey, true);
      window.addEventListener('blur', closeBubble);
      bubble.brief = !!brief;
    } else if (!brief) bubble.brief = false;
    fillBubble();
    if (bubble.brief) bubbleTimer = setTimeout(closeBubble, 2500);
  }
  $('#zoomBadge').addEventListener('click', () => { if (bubble && !bubble.brief) closeBubble(); else openBubble(false); });

  /**
   * Shortcuts and top sites
   *
   * The new tab page's tiles: the user's shortcuts, then the most visited sites (search result pages left out).
   */
  function tiles() {
    const out = [];
    const seen = new Set();
    data.shortcuts.forEach((s) => { const h = hostOf(s.url); if (!seen.has(h)) { seen.add(h); out.push(Object.assign({ custom: true }, s)); } });
    const counts = new Map();
    data.history.forEach((h) => {
      const host = hostOf(h.url);
      if (Object.values(ENGINES).some((e) => host.endsWith(e.host)) && /[?&](q|search)=/.test(h.url)) return;
      const c = counts.get(host) || { n: 0, url: 'https://' + host + '/' };
      c.n++;
      counts.set(host, c);
    });
    [...counts.entries()].sort((a, b) => b[1].n - a[1].n).forEach(([host, c]) => {
      if (out.length >= 8 || seen.has(host) || data.hidden.includes(host)) return;
      seen.add(host);
      out.push({ title: host, url: c.url, custom: false });
    });
    return out.slice(0, 8);
  }

  async function addShortcut(url, title) {
    if (!url) {
      const u = await OS.dialog.prompt({ title: 'Add shortcut', label: 'Web address', value: 'https://' });
      if (!u) return;
      url = toUrl(u);
      if (!safeUrl(url)) { OS.notify('Enter a web address.', { type: 'error', title: 'Invalid web address' }); return; }
      const n = await OS.dialog.prompt({ title: 'Add shortcut', label: 'Name', value: hostOf(url) });
      if (n === null) return;
      title = n.trim() || hostOf(url);
    }
    data.shortcuts = data.shortcuts.filter((s) => s.url !== url);
    data.shortcuts.push({ url, title: title || hostOf(url) });
    data.hidden = data.hidden.filter((h) => h !== hostOf(url));
    saveData();
    refreshPages();
  }

  function removeTile(tile) {
    if (tile.custom) data.shortcuts = data.shortcuts.filter((s) => s.url !== tile.url);
    else data.hidden.push(hostOf(tile.url));
    saveData();
    refreshPages();
  }

  /**
   * Bookmarks
   *
   * Pages kept for later, as many as you like, beside the new tab page's eight shortcuts. The star in the address bar
   * (Ctrl+D) bookmarks the tab's page and opens a bubble to rename it or put it in a folder. Bookmarks show on the
   * bookmarks bar under the toolbar (Ctrl+B shows or hides it), with folders one level deep; the Bookmarks page
   * (Ctrl+Shift+O) lists, searches, edits and removes them.
   */
  let bmSeq = 0;
  const bmId = () => 'b' + Date.now().toString(36) + (++bmSeq);
  const folders = () => data.bookmarks.filter((b) => Array.isArray(b.items));

  /** Every bookmark with the folder it is in (null: on the bar itself). */
  function allBookmarks() {
    const out = [];
    data.bookmarks.forEach((b) => {
      if (Array.isArray(b.items)) b.items.forEach((x) => out.push({ b: x, folder: b }));
      else out.push({ b, folder: null });
    });
    return out;
  }
  function findBookmark(url) { return allBookmarks().find((x) => x.b.url === url) || null; }
  function bookmarkCount() {
    const n = allBookmarks().length;
    return n ? n + (n === 1 ? ' bookmark' : ' bookmarks') : 'No bookmarks yet';
  }
  function removeBookmark(id) {
    data.bookmarks = data.bookmarks.filter((b) => b.id !== id);
    folders().forEach((f) => { f.items = f.items.filter((x) => x.id !== id); });
  }

  /** Moves a bookmark to the end of a folder, or of the bar itself (null). */
  function moveBookmark(b, folder) {
    removeBookmark(b.id);
    (folder ? folder.items : data.bookmarks).push(b);
  }
  function bookmarksChanged() { saveData(); refreshPages(); }

  /** Typed text as a bookmark's address: a web address or one of the Browser's own pages, never a search. */
  function addressOf(text) {
    const v = String(text || '').trim();
    if (isInternal(v)) return v;
    if (!/^https?:\/\//i.test(v) && /\s/.test(v)) return null;
    const u = toUrl(v);
    return safeUrl(u) && !(u.startsWith(engine().url) && !/^https?:\/\//i.test(v)) ? u : null;
  }

  async function addFolder() {
    const n = await OS.dialog.prompt({ title: 'New folder', label: 'Name', value: 'New folder' });
    if (!n || !n.trim()) return null;
    const f = { id: bmId(), title: n.trim().slice(0, 200), items: [] };
    data.bookmarks.push(f);
    bookmarksChanged();
    return f;
  }
  async function addBookmark() {
    const u = await OS.dialog.prompt({ title: 'Add bookmark', label: 'Web address', value: 'https://' });
    if (u === null) return;
    const url = addressOf(u);
    if (!url) { OS.notify('Enter a web address.', { type: 'error', title: 'Invalid web address' }); return; }
    const n = await OS.dialog.prompt({ title: 'Add bookmark', label: 'Name', value: hostOf(url) });
    if (n === null) return;
    data.bookmarks.push({ id: bmId(), title: (n.trim() || hostOf(url)).slice(0, 200), url });
    bookmarksChanged();
  }
  async function editBookmark(b) {
    const n = await OS.dialog.prompt({ title: 'Edit bookmark', label: 'Name', value: b.title });
    if (n === null) return;
    const u = await OS.dialog.prompt({ title: 'Edit bookmark', label: 'Web address', value: b.url });
    if (u === null) return;
    const url = addressOf(u);
    if (!url) { OS.notify('Enter a web address.', { type: 'error', title: 'Invalid web address' }); return; }
    b.title = (n.trim() || hostOf(url)).slice(0, 200);
    b.url = url;
    bookmarksChanged();
  }
  async function renameFolder(f) {
    const n = await OS.dialog.prompt({ title: 'Rename folder', label: 'Name', value: f.title });
    if (!n || !n.trim()) return;
    f.title = n.trim().slice(0, 200);
    bookmarksChanged();
  }
  async function deleteFolder(f) {
    if (f.items.length && !(await OS.dialog.confirm({ title: 'Delete “' + f.title + '”?', message: 'The folder and its ' + f.items.length + (f.items.length === 1 ? ' bookmark' : ' bookmarks') + ' will be deleted.', okLabel: 'Delete', danger: true }))) return;
    removeBookmark(f.id);
    bookmarksChanged();
  }
  function deleteBookmark(b) {
    removeBookmark(b.id);
    bookmarksChanged();
    OS.notify('“' + b.title + '” was removed from your bookmarks.', { title: 'Bookmark deleted' });
  }

  /** Opens a bookmark: here, in a new tab (in the background), a new window or a private window. */
  function openBookmark(url, where) {
    if (where === 'tab') makeTab(url, true);
    else if (where === 'window') OS.open('browser', { url });
    else if (where === 'private') OS.open('browser', { url, private: '1' });
    else if (active) navigate(active, url, true);
  }

  function bookmarkItems(b) {
    if (Array.isArray(b.items)) {
      return [
        { label: 'Open all (' + b.items.length + ')', svg: mi('plus'), disabled: !b.items.length, action: () => b.items.forEach((x) => makeTab(x.url, true)) },
        'sep',
        { label: 'Rename…', svg: mi('rename'), action: () => renameFolder(b) },
        { label: 'Delete', svg: mi('x'), danger: true, action: () => deleteFolder(b) },
      ];
    }
    const here = allBookmarks().find((x) => x.b === b);
    return [
      { label: 'Open in new tab', svg: mi('plus'), action: () => openBookmark(b.url, 'tab') },
      { label: 'Open in new window', svg: mi('external'), action: () => openBookmark(b.url, 'window') },
      { label: 'Open in private window', svg: mi('privateWin'), action: () => openBookmark(b.url, 'private') },
      'sep',
      { label: 'Edit…', svg: mi('rename'), action: () => editBookmark(b) },
      { label: 'Move to', svg: mi('folder'), items: moveItems(b, here ? here.folder : null) },
      { label: 'Copy link', svg: mi('link'), action: () => copyLink(b.url) },
      'sep',
      { label: 'Delete', svg: mi('x'), danger: true, action: () => deleteBookmark(b) },
    ];
  }

  /** Where a bookmark can go: the bar itself, each folder, or a new folder. */
  function moveItems(b, current) {
    return [
      { label: 'Bookmarks bar', checked: !current, action: () => { moveBookmark(b, null); bookmarksChanged(); } },
      ...folders().map((f) => ({ label: f.title, checked: current === f, action: () => { moveBookmark(b, f); bookmarksChanged(); } })),
      'sep',
      { label: 'New folder…', action: async () => { const f = await addFolder(); if (f) { moveBookmark(b, f); bookmarksChanged(); } } },
    ];
  }
  function folderMenu(f) {
    if (!f.items.length) return [{ note: 'This folder is empty' }];
    return [
      ...f.items.map((x) => ({ label: x.title, svg: favicon(x.url, 'br-fav mi-fav'), title: x.url, action: () => openBookmark(x.url) })),
      'sep',
      { label: 'Open all (' + f.items.length + ')', svg: mi('plus'), action: () => f.items.forEach((x) => makeTab(x.url, true)) },
    ];
  }

  /** Bookmarks as menu rows (the Bookmarks menu, the bar's » button); folders open as submenus. */
  function bookmarkRows(list) {
    return list.map((b) => (Array.isArray(b.items)
      ? { label: b.title, svg: mi('folder'), items: folderMenu(b) }
      : { label: b.title, svg: favicon(b.url, 'br-fav mi-fav'), title: b.url, action: () => openBookmark(b.url) }));
  }

  /** The bookmarks bar: shown when it's turned on and there are bookmarks; what doesn't fit goes under ». */
  function renderBar() {
    const show = !!data.settings.bookmarksBar && data.bookmarks.length > 0;
    bookbar.hidden = !show;
    if (!show) { bookList.innerHTML = ''; return; }
    bookList.innerHTML = data.bookmarks.map((b, i) => '<button type="button" class="br-bm" data-bm="' + i + '" title="' + esc(Array.isArray(b.items) ? b.title : b.title + '\n' + b.url) + '">' +
      (Array.isArray(b.items) ? mi('folder') : favicon(b.url)) + '<span>' + esc(b.title) + '</span></button>').join('');
    fitBar();
  }
  function fitBar() {
    if (bookbar.hidden) return;
    const items = $$('.br-bm', bookList);
    const top = items.length ? items[0].offsetTop : 0;
    const over = items.filter((el) => el.offsetTop > top);
    $('#bookMore').hidden = !over.length;
    bookbar.overflow = over.map((el) => data.bookmarks[+el.dataset.bm]);
  }
  new ResizeObserver(() => fitBar()).observe(bookbar);

  bookList.addEventListener('click', (e) => {
    const el = e.target.closest('[data-bm]');
    const b = el && data.bookmarks[+el.dataset.bm];
    if (!b) return;
    if (Array.isArray(b.items)) { const r = el.getBoundingClientRect(); OS.menu(folderMenu(b), { x: r.left, y: r.bottom + 2 }); return; }
    openBookmark(b.url, e.ctrlKey || e.metaKey || e.shiftKey ? 'tab' : '');
  });
  bookList.addEventListener('auxclick', (e) => {
    const el = e.target.closest('[data-bm]');
    const b = el && data.bookmarks[+el.dataset.bm];
    if (e.button === 1 && b && !Array.isArray(b.items)) { e.preventDefault(); openBookmark(b.url, 'tab'); }
  });
  $('#bookMore').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    OS.menu(bookmarkRows(bookbar.overflow || []), { x: r.right - 220, y: r.bottom + 2 });
  });
  bookbar.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const el = e.target.closest('[data-bm]');
    const b = el && data.bookmarks[+el.dataset.bm];
    const general = [
      { label: 'Add page…', svg: mi('bookmark'), action: addBookmark },
      { label: 'Add folder…', svg: mi('folder'), action: addFolder },
      'sep',
      { label: 'Show bookmarks bar', key: 'Ctrl+B', checked: true, action: toggleBar },
      { label: 'Bookmarks', svg: mi('star'), key: 'Ctrl+Shift+O', action: () => openInternal('liteos://bookmarks') },
    ];
    OS.menu(b ? [...bookmarkItems(b), 'sep', ...general] : general, e);
  });
  function toggleBar() {
    data.settings.bookmarksBar = !data.settings.bookmarksBar;
    saveData();
    refreshPages();
    if (data.settings.bookmarksBar && !data.bookmarks.length) OS.notify('Bookmark a page with the star in the address bar to see it here.', { title: 'The bookmarks bar is on' });
  }

  /**
   * The star's bubble, as other browsers have: the bookmark's name, its folder (a flyout), Remove and Done. The star
   * adds the bookmark straight away; the bubble only changes it.
   */
  let bmBubble = null;
  function closeBmBubble() {
    if (!bmBubble) return;
    const b = bmBubble.bookmark;
    const name = $('[data-bb=name]', bmBubble).value.trim();
    if (name && name !== b.title && bmBubble.kept) { b.title = name.slice(0, 200); bookmarksChanged(); }
    bmBubble.remove();
    bmBubble = null;
    document.removeEventListener('pointerdown', bmOutside, true);
    window.removeEventListener('blur', closeBmBubble);
  }
  function bmOutside(e) { if (bmBubble && !bmBubble.contains(e.target) && !e.target.closest('#star, .menu')) closeBmBubble(); }

  function bookmarkTab(t) {
    if (!t || isInternal(t.url) || !safeUrl(t.url)) return;
    let found = findBookmark(t.url);
    const added = !found;
    if (!found) {
      const b = { id: bmId(), title: (t.title || hostOf(t.url)).slice(0, 200), url: t.url };
      data.bookmarks.push(b);
      bookmarksChanged();
      found = { b, folder: null };
    }
    openBmBubble(found.b, added);
  }
  function openBmBubble(b, added) {
    closeBmBubble();
    closeBubble();
    const el = document.createElement('div');
    el.className = 'br-bm-bubble';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', added ? 'Bookmark added' : 'Edit bookmark');
    el.innerHTML = '<h2>' + (added ? 'Bookmark added' : 'Edit bookmark') + '</h2>' +
      '<label class="bb-row"><span>Name</span><input class="input" data-bb="name" spellcheck="false"></label>' +
      '<div class="bb-row"><span>Folder</span><button type="button" class="bb-combo" data-bb="folder" aria-haspopup="menu"></button></div>' +
      '<div class="bb-actions"><button type="button" class="btn" data-bb="remove">Remove</button><button type="button" class="btn btn-primary" data-bb="done">Done</button></div>';
    el.bookmark = b;
    el.kept = true;
    const r = $('#star').getBoundingClientRect();
    el.style.top = (r.bottom + 8) + 'px';
    el.style.right = Math.max(8, window.innerWidth - r.right - 6) + 'px';
    document.body.appendChild(el);
    bmBubble = el;
    const name = $('[data-bb=name]', el);
    name.value = b.title;
    const fillFolder = () => {
      const here = allBookmarks().find((x) => x.b === b);
      $('[data-bb=folder]', el).innerHTML = '<span>' + esc(here && here.folder ? here.folder.title : 'Bookmarks bar') + '</span>' + mi('down');
    };
    fillFolder();
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-bb]');
      if (!btn) return;
      if (btn.dataset.bb === 'done') closeBmBubble();
      else if (btn.dataset.bb === 'remove') { el.kept = false; removeBookmark(b.id); bookmarksChanged(); closeBmBubble(); }
      else if (btn.dataset.bb === 'folder') {
        const br = btn.getBoundingClientRect();
        const here = allBookmarks().find((x) => x.b === b);
        const after = (fn) => () => Promise.resolve(fn()).then(() => { if (bmBubble === el) fillFolder(); });
        OS.menu(moveItems(b, here ? here.folder : null).map((it) => (it === 'sep' ? it : Object.assign({}, it, { action: after(it.action) }))), { x: br.left, y: br.bottom + 2 });
      }
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target === name) { e.preventDefault(); closeBmBubble(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeBmBubble(); addr.focus(); addr.blur(); }
    });
    setTimeout(() => {
      document.addEventListener('pointerdown', bmOutside, true);
      window.addEventListener('blur', closeBmBubble);
      name.focus();
      name.select();
    }, 0);
  }
  $('#star').addEventListener('click', () => { if (bmBubble) closeBmBubble(); else bookmarkTab(active); });

  /**
   * Internal pages
   *
   * The new tab, History, Bookmarks and Downloads pages, drawn in the tab.
   */
  function refreshPages() { tabs.forEach((t) => { if (isInternal(t.url)) renderPage(t); }); renderBar(); updateChrome(); }

  function renderPage(t) {
    const u = t.url;
    if (u === NEWTAB) return renderNewTab(t);
    if (u === 'liteos://history') return renderHistory(t);
    if (u === 'liteos://bookmarks') return renderBookmarks(t);
    if (u === 'liteos://downloads') return renderDownloads(t);
    if (u === 'liteos://settings') return renderSettings(t);
  }

  function renderNewTab(t) {
    if (PRIVATE) {
      t.pane.innerHTML = '<div class="nt nt-private"><div class="nt-brand">' + mi('privateWin') + 'Private window</div>' +
        '<form class="nt-search" data-form="search">' + ic('search', 18) + '<input class="input" name="q" placeholder="Search ' + esc(engine().name) + ' or type a web address" aria-label="Search or type a web address" autocomplete="off"></form>' +
        '<div class="nt-note"><p>Pages you visit in this window aren’t kept in your history, its tabs aren’t opened again next time, and its downloads aren’t listed after it closes. Files you download and bookmarks you add are kept.</p>' +
        '<p>Sites can still see your visits. Sites you’re signed in to in other Browser windows know you here too, and signing in here signs you in there; signing out of LiteOS signs you out of them all.</p></div></div>';
      t.tileList = [];
      if (t === active) setTimeout(() => { const q = $('input[name=q]', t.pane); if (q) q.focus(); }, 30);
      return;
    }
    const list = tiles();
    t.pane.innerHTML = '<div class="nt"><div class="nt-brand"><img src="../../assets/img/kite-blue.svg" alt="">LiteOS</div>' +
      '<form class="nt-search" data-form="search">' + ic('search', 18) + '<input class="input" name="q" placeholder="Search ' + esc(engine().name) + ' or type a web address" aria-label="Search or type a web address" autocomplete="off"></form>' +
      '<div class="nt-tiles">' + list.map((s, i) => '<button class="nt-tile" data-tile="' + i + '" title="' + esc(s.url) + '"><span class="nt-ring">' + favicon(s.url, '') + '</span>' +
        '<span class="nm">' + esc(s.title) + '</span><span class="nt-more" data-tilemenu="' + i + '" aria-label="Edit shortcut">' + ic('more', 13) + '</span></button>').join('') +
      (data.shortcuts.length < 8 ? '<button class="nt-tile" data-act="add-shortcut"><span class="nt-ring">' + ic('plus', 20) + '</span><span class="nm">Add shortcut</span></button>' : '') + '</div></div>';
    t.tileList = list;
    if (t === active) setTimeout(() => { const q = $('input[name=q]', t.pane); if (q) q.focus(); }, 30);
  }

  function dayLabel(ts) {
    const d = new Date(ts);
    const today = new Date();
    const y = new Date(); y.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  }

  function renderHistory(t, query) {
    const q = (query != null ? query : (t.histQuery || '')).toLowerCase();
    t.histQuery = q;
    const items = data.history.filter((h) => !q || h.url.toLowerCase().includes(q) || (h.title || '').toLowerCase().includes(q)).slice(0, 400);
    let html = '<div class="bp"><div class="bp-head"><h1>History</h1>' +
      '<label class="search" style="width:260px">' + ic('search', 14) + '<input class="input" data-input="hist" placeholder="Search history" value="' + esc(q) + '"></label>' +
      '<button class="btn" data-act="clear-history"' + (data.history.length ? '' : ' disabled') + '>Clear history</button></div>';
    if (PRIVATE) html += '<div class="hint">Pages visited in this private window aren’t kept in your history.</div>';
    else if (!data.settings.saveHistory) html += '<div class="hint">History is turned off in Browser settings.</div>';
    if (!items.length) html += '<div class="bp-list"><div class="bp-empty">' + (q ? 'Nothing in your history matches “' + esc(q) + '”.' : 'Pages you visit will show up here.') + '</div></div>';
    let day = '';
    let open = false;
    items.forEach((h) => {
      const label = dayLabel(h.t);
      if (label !== day) { if (open) html += '</div>'; html += '<div class="bp-day">' + esc(label) + '</div><div class="bp-list">'; day = label; open = true; }
      const idx = data.history.indexOf(h);
      html += '<div class="bp-item"><span class="time">' + esc(new Date(h.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) + '</span>' + favicon(h.url) +
        '<button class="main" data-open="' + esc(h.url) + '"><b>' + esc(h.title || hostOf(h.url)) + '</b><small>' + esc(h.url) + '</small></button>' +
        '<span class="actions"><button class="icon-btn" data-newtab="' + esc(h.url) + '" title="Open in new tab" aria-label="Open in new tab">' + ic('plus', 14) + '</button>' +
        '<button class="icon-btn" data-delhist="' + idx + '" title="Remove from history" aria-label="Remove from history">' + ic('x', 14) + '</button></span></div>';
    });
    if (open) html += '</div>';
    t.pane.innerHTML = html + '</div>';
  }

  /** The Bookmarks page: the bar's own bookmarks, then each folder; a search lists every match. */
  function renderBookmarks(t) {
    const q = (t.bmQuery || '').toLowerCase();
    const row = (b) => '<div class="bp-item">' + favicon(b.url) +
      '<button class="main" data-open="' + esc(b.url) + '"><b>' + esc(b.title) + '</b><small>' + esc(b.url) + '</small></button>' +
      '<span class="actions"><button class="icon-btn" data-bmedit="' + esc(b.id) + '" title="Edit" aria-label="Edit bookmark">' + ic('rename', 14) + '</button>' +
      '<button class="icon-btn" data-bmmove="' + esc(b.id) + '" title="Move to folder" aria-label="Move to folder">' + ic('folder', 14) + '</button>' +
      '<button class="icon-btn danger" data-bmdel="' + esc(b.id) + '" title="Delete" aria-label="Delete bookmark">' + ic('trash', 14) + '</button></span></div>';
    let html = '<div class="bp"><div class="bp-head"><h1>Bookmarks</h1>' +
      '<label class="search" style="width:260px">' + ic('search', 14) + '<input class="input" data-input="bm" placeholder="Search bookmarks" value="' + esc(t.bmQuery || '') + '" aria-label="Search bookmarks"></label>' +
      '<button class="btn" data-act="bm-add">Add bookmark</button><button class="btn" data-act="bm-folder">Add folder</button></div>';
    const all = allBookmarks();
    if (q) {
      const hits = all.filter((x) => x.b.title.toLowerCase().includes(q) || x.b.url.toLowerCase().includes(q));
      html += hits.length ? '<div class="bp-list">' + hits.map((x) => row(x.b)).join('') + '</div>' : '<div class="bp-empty">No bookmarks match “' + esc(t.bmQuery) + '”.</div>';
    } else if (!data.bookmarks.length) {
      html += '<div class="bp-empty">Pages you bookmark will show up here. Bookmark a page with the star in the address bar, or press Ctrl+D.</div>';
    } else {
      const loose = data.bookmarks.filter((b) => !Array.isArray(b.items));
      if (loose.length) html += '<div class="bp-day">Bookmarks bar</div><div class="bp-list">' + loose.map(row).join('') + '</div>';
      folders().forEach((f) => {
        html += '<div class="bp-folder">' + mi('folder') + '<span>' + esc(f.title) + '</span>' +
          '<button class="icon-btn" data-bmrename="' + esc(f.id) + '" title="Rename folder" aria-label="Rename folder">' + ic('rename', 14) + '</button>' +
          '<button class="icon-btn danger" data-bmdelfolder="' + esc(f.id) + '" title="Delete folder" aria-label="Delete folder">' + ic('trash', 14) + '</button></div>' +
          '<div class="bp-list">' + (f.items.length ? f.items.map(row).join('') : '<div class="bp-none">Empty</div>') + '</div>';
      });
    }
    t.pane.innerHTML = html + '</div>';
  }

  /** Like a browser's download history: a search and Clear all on the title line, files grouped by day. */
  function renderDownloads(t) {
    const q = (t.dlQuery || '').toLowerCase();
    const all = data.downloads;
    const items = all.filter((d) => !q || (d.name || '').toLowerCase().includes(q) || (d.url || '').toLowerCase().includes(q));
    let html = '<div class="bp dl"><div class="bp-head"><h1>Downloads</h1>' +
      '<label class="search dl-search">' + ic('search', 14) + '<input class="input" data-input="dl" placeholder="Search downloads" value="' + esc(t.dlQuery || '') + '" aria-label="Search downloads"></label>' +
      '<button class="btn" data-act="clear-downloads"' + (all.some((d) => d.status !== 'busy') ? '' : ' disabled') + '>Clear all</button></div>';
    if (!items.length) html += '<div class="bp-empty">' + (q ? 'No downloads match “' + esc(t.dlQuery) + '”.' : 'Files you download will show up here.') + '</div>';
    let day = '';
    items.forEach((d) => {
      const i = all.indexOf(d);
      const label = dayLabel(d.t || Date.now());
      if (label !== day) { html += '<div class="bp-day">' + esc(label) + '</div>'; day = label; }
      const name = d.name || hostOf(d.url);
      const look = window.LOS_fileLook ? window.LOS_fileLook({ name, type: 'file' }) : { icon: 'file', c: ['', 'currentColor'] };
      const title = d.status === 'done' ? '<button class="dl-name" data-dlopen="' + i + '" title="Open">' + esc(name) + '</button>' : '<span class="dl-name' + (d.status === 'error' ? ' failed' : '') + '">' + esc(name) + '</span>';
      const sub = d.status === 'busy' ? esc(progressText(d)) : d.status === 'done' ? esc(U.formatSize(d.size)) + ' · ' + esc(hostOf(d.url)) : d.error === 'Cancelled' ? 'Cancelled' : 'Failed · ' + esc(d.error || 'unknown error');
      html += '<div class="dl-item" data-dlid="' + esc(d.id || '') + '"><span class="dl-file" style="color:' + esc(look.c[1]) + '">' + ic(look.icon, 28) + '</span>' +
        '<div class="dl-main">' + title + '<small>' + sub + '</small>' +
        (d.status === 'busy' ? '<span class="dl-bar' + (d.total > 0 && d.phase !== 'save' ? ' known' : '') + '" style="--p:' + (d.total > 0 ? Math.min(100, (d.received / d.total) * 100).toFixed(1) : 0) + '%"></span>' : '') +
        (d.status === 'error' ? '<span><button class="btn btn-sm" data-dlretry="' + i + '">Retry</button></span>' : '') + '</div>' +
        '<span class="dl-actions"><button class="icon-btn" data-dlcopy="' + i + '" title="Copy download link" aria-label="Copy download link">' + ic('link', 16) + '</button>' +
        (d.status === 'done' ? '<button class="icon-btn" data-dlshow="' + i + '" title="Show in folder" aria-label="Show in folder">' + ic('folder', 16) + '</button>' : '') +
        (d.status !== 'busy' ? '<button class="icon-btn" data-dldel="' + i + '" title="Remove from list" aria-label="Remove from list">' + ic('x', 16) + '</button>'
          : d.phase !== 'save' ? '<button class="icon-btn" data-dlcancel="' + i + '" title="Cancel" aria-label="Cancel download">' + ic('x', 16) + '</button>' : '') + '</span></div>';
    });
    t.pane.innerHTML = html + '</div>';
  }

  function zoomCount() {
    const n = Object.keys(data.zoom || {}).length;
    return n ? n + (n === 1 ? ' site has its own zoom' : ' sites have their own zoom') : 'Every site is at 100%';
  }

  /**
   * Browser settings, laid out like other browsers' settings: the sections listed at the left (a click scrolls to
   * one, and the one in view is marked), a search at the top that keeps only matching settings, and each section's
   * settings as rows of one filled group. Redrawing keeps the scroll position, so a switch doesn't jump the page.
   */
  function settingsSections() {
    const s = data.settings;
    const sw = (k, label) => '<button class="switch" role="switch" aria-checked="' + (!!s[k]) + '" data-setting="' + k + '" aria-label="' + esc(label) + '"></button>';
    const startup = s.startup === 'home' || s.startup === 'restore' ? s.startup : 'newtab';
    const radio = (v, label) => '<input type="radio" name="startup" value="' + v + '"' + (startup === v ? ' checked' : '') + ' aria-label="' + esc(label) + '">';
    const go = '<span class="st-go">' + mi('open') + '</span>';
    return [
      { id: 'search', icon: 'search', title: 'Search engine', rows: [
        { title: 'Search engine used in the address bar', sub: 'Also used by the new tab page’s search box',
          control: '<button type="button" class="st-combo" data-act="pick-engine" aria-haspopup="menu">' + favicon('https://' + engine().host) + '<span>' + esc(engine().name) + '</span>' + mi('down') + '</button>' },
      ] },
      { id: 'startup', icon: 'power', title: 'On start-up', rows: [
        { title: 'Open the new tab page', sub: 'The search box and your shortcuts', control: radio('newtab', 'Open the new tab page'), label: true },
        { title: 'Continue where you left off', sub: 'Open the tabs you had open last time', control: radio('restore', 'Continue where you left off'), label: true },
        { title: 'Open a specific page', sub: '', control: radio('home', 'Open a specific page'),
          extra: '<input class="input st-input" data-input="homepage" placeholder="https://example.com" value="' + esc(s.homepage || '') + '" aria-label="Page to open">' },
      ] },
      { id: 'appearance', icon: 'palette', title: 'Appearance', rows: [
        { title: 'Show bookmarks bar', sub: 'Under the address bar (Ctrl+B)', control: sw('bookmarksBar', 'Show bookmarks bar') },
        { title: 'Pretty-print JSON', sub: 'Indent JSON documents when they open', control: sw('jsonPretty', 'Pretty-print JSON') },
        { title: 'Page zoom', sub: zoomCount(), control: '<button class="btn" data-act="reset-zoom"' + (Object.keys(data.zoom || {}).length ? '' : ' disabled') + '>Reset</button>' },
      ] },
      { id: 'privacy', icon: 'shield', title: 'Privacy and security', rows: [
        { title: 'Save browsing history', sub: 'Used for History and your most visited sites', control: sw('saveHistory', 'Save browsing history') },
        { title: 'Clear browsing history', sub: data.history.length + (data.history.length === 1 ? ' page' : ' pages'), control: '<button class="btn" data-act="clear-history"' + (data.history.length ? '' : ' disabled') + '>Clear</button>' },
        { title: 'New private window', sub: 'Browse without keeping history (Ctrl+Shift+N)', act: 'private-window', control: go },
      ] },
      { id: 'bookmarks', icon: 'bookmark', title: 'Bookmarks and shortcuts', rows: [
        { title: 'Bookmarks', sub: bookmarkCount(), act: 'open-bookmarks', control: go },
        { title: 'Reset shortcuts', sub: 'Remove your shortcuts and show hidden sites again on the new tab page', control: '<button class="btn" data-act="reset-shortcuts">Reset</button>' },
      ] },
      { id: 'downloads', icon: 'download', title: 'Downloads', rows: [
        { title: 'Location', sub: 'Downloads, in your drive', control: '<button class="btn" data-act="open-downloads">Open folder</button>' },
        { title: 'Download history', sub: data.downloads.length + (data.downloads.length === 1 ? ' file' : ' files'), act: 'open-download-list', control: go },
      ] },
      { id: 'system', icon: 'settings', title: 'System', rows: [
        { title: 'LiteOS Frame Helper', sub: hasFrameHelper() ? 'Installed: sites that refuse frames open, and find in page, printing and sign-ins work in websites'
          : 'Not installed: some websites can’t be shown here, searched or printed', control: '<span class="st-state' + (hasFrameHelper() ? ' on' : '') + '">' + (hasFrameHelper() ? 'Installed' : 'Not installed') + '</span>' },
      ] },
    ];
  }

  function renderSettings(t) {
    const old = $('.st-main', t.pane);
    const top = old ? old.scrollTop : 0;
    const q = (t.setQuery || '').trim().toLowerCase();
    const all = settingsSections();
    const shown = all.map((sec) => {
      if (!q || sec.title.toLowerCase().includes(q)) return sec;
      return Object.assign({}, sec, { rows: sec.rows.filter((r) => (r.title + ' ' + r.sub).toLowerCase().includes(q)) });
    }).filter((sec) => sec.rows.length);
    const row = (r) => {
      const text = '<span class="txt"><b>' + esc(r.title) + '</b>' + (r.sub ? '<small>' + esc(r.sub) + '</small>' : '') + (r.extra || '') + '</span>';
      if (r.act) return '<button type="button" class="st-row st-link" data-act="' + r.act + '">' + text + r.control + '</button>';
      if (r.label) return '<label class="st-row">' + text + r.control + '</label>';
      return '<div class="st-row">' + text + r.control + '</div>';
    };
    const current = t.setSection && shown.some((x) => x.id === t.setSection) ? t.setSection : (shown[0] && shown[0].id);
    t.pane.innerHTML = '<div class="st">' +
      '<nav class="st-nav" aria-label="Settings sections"><div class="st-brand">' + mi('settings') + 'Settings</div>' +
      all.map((sec) => '<button type="button" class="st-nav-item' + (sec.id === current ? ' on' : '') + '" data-stnav="' + sec.id + '"' + (shown.includes(sec) || shown.some((x) => x.id === sec.id) ? '' : ' disabled') + '>' + mi(sec.icon) + '<span>' + esc(sec.title) + '</span></button>').join('') +
      '</nav><div class="st-main"><div class="st-search"><label class="st-find">' + mi('search') +
      '<input class="input" data-input="set" placeholder="Search settings" value="' + esc(t.setQuery || '') + '" aria-label="Search settings"></label></div><div class="st-body">' +
      (shown.length ? shown.map((sec) => '<section class="st-sec" data-stsec="' + sec.id + '"><h2>' + esc(sec.title) + '</h2><div class="st-group">' + sec.rows.map(row).join('') + '</div></section>').join('')
        : '<div class="bp-empty">No settings match “' + esc(t.setQuery) + '”.</div>') +
      '</div></div></div>';
    const main = $('.st-main', t.pane);
    main.scrollTop = top;

    /**
     * The section at the top is marked; at the very end, the last one. A click on a section holds its mark while the
     * page scrolls there.
     */
    main.addEventListener('scroll', () => {
      if (t.navHold > Date.now()) return;
      const secs = $$('.st-sec', main);
      const edge = main.getBoundingClientRect().top + 80;
      let at = null;
      secs.forEach((sec) => { if (sec.getBoundingClientRect().top <= edge) at = sec.dataset.stsec; });
      if (secs.length && main.scrollTop + main.clientHeight >= main.scrollHeight - 2) at = secs[secs.length - 1].dataset.stsec;
      at = at || (secs[0] && secs[0].dataset.stsec);
      if (!at || at === t.setSection) return;
      t.setSection = at;
      $$('.st-nav-item', t.pane).forEach((b) => b.classList.toggle('on', b.dataset.stnav === at));
    }, { passive: true });
  }

  /**
   * Downloads
   *
   * Saves a web file into the drive: to /Downloads, or where the user picks with opts.saveAs. The user's own browser
   * downloads it (through the Frame Helper, else directly when the site allows it), never the LiteOS server, and
   * never to the computer's own Downloads.
   */
  async function download(url, existing, opts) {
    opts = opts || {};
    url = toUrl(url);
    if (!safeUrl(url)) { OS.notify('Enter a link that starts with http:// or https://', { type: 'error', title: 'Invalid link' }); return; }
    let guess = opts.name || (existing && existing.name) || '';
    if (!guess) { const last = url.split(/[?#]/)[0].split('/').pop(); try { guess = decodeURIComponent(last); } catch (e) { guess = last; } }
    guess = guess || hostOf(url);
    let dir = '/Downloads';
    let chosen = '';
    if (opts.saveAs) {
      const path = await OS.dialog.save({ title: 'Save as', defaultName: '/Downloads/' + guess.replace(/[\\/<>:"|?*]+/g, '_') });
      if (!path) return;
      dir = U.dirname(path);
      chosen = path.split('/').pop();
      guess = chosen;
    }
    const d = existing || { url, name: guess, t: Date.now() };
    Object.assign(d, { id: 'dl' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), status: 'busy', error: '', received: 0, total: -1, phase: 'download' });
    if (!existing) data.downloads.unshift(d);
    refreshPages();
    try {
      const got = await fetchInBrowser(d, opts.tab);
      const name = chosen || fileName(got.url || url, got.disposition, got.mime);
      d.name = name;
      d.phase = 'save';
      showProgress(d);
      if (chosen) { try { await OS.fs.remove(U.join(dir, name)); } catch (e) { /* nothing to replace (the save dialog asked before replacing) */ } }
      const [e] = await OS.fs.upload(dir, [new File(got.parts, name, { type: (got.mime || '').split(';')[0].trim() })]);
      Object.assign(d, { status: 'done', name: e.name, path: e.path, size: e.size });
      const folder = U.dirname(e.path);
      OS.notify(e.name + ' was saved to ' + (folder === '/' ? 'your drive' : folder.split('/').pop()) + '.', {
        type: 'success', title: 'Download complete',
        actions: [{ label: 'Open', action: () => openSaved(e.path) }, { label: 'Show in folder', action: () => OS.open('files', { path: folder, select: e.path }) }],
      });
    } catch (ex) {
      if (ex.cancelled) Object.assign(d, { status: 'error', error: 'Cancelled' });
      else {
        Object.assign(d, { status: 'error', error: ex.message });
        OS.notify(ex.message, { type: 'error', title: 'Download failed' });
      }
    }
    delete d.received; delete d.total; delete d.phase;
    saveData();
    refreshPages();
  }

  /**
   * Opens a saved file in LiteOS. A file no LiteOS app opens would otherwise go to the computer's browser as a
   * download: show it in its folder instead.
   */
  function openSaved(path) {
    if (window.LOS_appForFile && !window.LOS_appForFile(path)) OS.open('files', { path: U.dirname(path), select: path });
    else OS.openFile(path);
  }

  const hasDownloadHelper = () => document.documentElement.hasAttribute('data-liteos-downloads');
  const NEED_HELPER = 'This site only lets your browser download its files through the LiteOS Frame Helper. Install the helper to save it to your drive.';

  /** download id → cancel() */
  const cancels = new Map();

  /**
   * Downloads in this browser, reporting progress on d (received / total bytes). → { parts, mime, disposition, url }
   *
   * A file from the site the tab is showing (or, on Retry, a tab showing its site) is downloaded by that page: a site
   * framed in LiteOS keeps its cookies (a bot check it passed, a sign-in) under LiteOS, where only its own pages can
   * use them, not the helper's background.
   */
  async function fetchInBrowser(d, tab) {
    if (!hasDownloadHelper()) return fetchDirect(d);
    const host = (u) => { try { return new URL(u).hostname; } catch (e) { return ''; } };
    if (!tab || host(tab.url) !== host(d.url)) tab = tabs.find((x) => x.frame && host(x.url) === host(d.url)) || tab;
    const frame = tab && tab.frame && !tab.frame.classList.contains('pending') ? tab.frame : null;
    let sameSite = false;
    try { sameSite = !!frame && new URL(d.url).hostname === new URL(tab.url).hostname; } catch (e) { /* not a web page */ }
    if (sameSite) {
      try { return await fetchWithPage(d, frame); } catch (ex) {
        if (ex.cancelled) throw ex;
        if (!ex.noAnswer) console.warn('[Browser] The page couldn’t download the file, trying the helper:', ex.message);
        d.received = 0; d.total = -1;
      }
    }
    return fetchWithHelper(d);
  }

  /**
   * Through the Frame Helper's script in the tab's page (reporter.js): streamed chunks, trusted only from that frame.
   * An older helper, or a page it doesn't run in, never answers: then it hands over to the helper's background quickly.
   */
  function fetchWithPage(d, frame) {
    return new Promise((resolve, reject) => {
      const parts = [];
      let meta = {};
      let timer = null;
      const send = (msg) => { try { frame.contentWindow.postMessage(Object.assign({ id: d.id }, msg), '*'); } catch (e) { /* frame gone */ } };
      const finish = (fn, v) => { clearTimeout(timer); window.removeEventListener('message', onMsg); cancels.delete(d.id); fn(v); };
      const wait = (ms, error) => { clearTimeout(timer); timer = setTimeout(() => { send({ type: 'liteos-frame-download-cancel' }); finish(reject, error); }, ms); };
      function onMsg(e) {
        const m = e.data;
        if (e.source !== frame.contentWindow || !m || m.id !== d.id || typeof m.type !== 'string') return;
        if (m.type === 'liteos-frame-download-ack') wait(60000, new Error('The download stopped responding.'));
        else if (m.type === 'liteos-frame-download-start') { meta = m; d.total = typeof m.total === 'number' ? m.total : -1; wait(60000, new Error('The download stopped responding.')); showProgress(d); }
        else if (m.type === 'liteos-frame-download-chunk' && m.buffer instanceof ArrayBuffer) { parts.push(m.buffer); d.received += m.buffer.byteLength; wait(60000, new Error('The download stopped responding.')); showProgress(d); }
        else if (m.type === 'liteos-frame-download-done') finish(resolve, { parts, mime: meta.mime || '', disposition: meta.disposition || '', url: meta.url || d.url });
        else if (m.type === 'liteos-frame-download-error') finish(reject, new Error(typeof m.error === 'string' ? m.error : 'The page couldn’t download the file.'));
      }
      window.addEventListener('message', onMsg);
      cancels.set(d.id, () => { send({ type: 'liteos-frame-download-cancel' }); finish(reject, Object.assign(new Error('Cancelled'), { cancelled: true })); });
      wait(2500, Object.assign(new Error('No answer from the page.'), { noAnswer: true }));
      send({ type: 'liteos-frame-download', url: d.url });
    });
  }

  /**
   * Through the Frame Helper (marker.js in this frame, the download itself in its background): the browser's own
   * session, cookies and any bot check it passed, and no cross-site limits.
   */
  function fetchWithHelper(d) {
    return new Promise((resolve, reject) => {
      const parts = [];
      let meta = {};
      let idle = null;
      const finish = (fn, v) => { clearTimeout(idle); window.removeEventListener('message', onMsg); cancels.delete(d.id); fn(v); };
      const watchdog = () => { clearTimeout(idle); idle = setTimeout(() => { window.postMessage({ type: 'liteos-download-cancel', id: d.id }, location.origin); finish(reject, new Error('The download stopped responding.')); }, 60000); };
      function onMsg(e) {
        const m = e.data;
        if (e.source !== window || e.origin !== location.origin || !m || m.id !== d.id) return;
        if (m.type === 'liteos-download-start') { meta = m; d.total = typeof m.total === 'number' ? m.total : -1; watchdog(); showProgress(d); }
        else if (m.type === 'liteos-download-chunk' && m.buffer instanceof ArrayBuffer) { parts.push(m.buffer); d.received += m.buffer.byteLength; watchdog(); showProgress(d); }
        else if (m.type === 'liteos-download-done') finish(resolve, { parts, mime: meta.mime || '', disposition: meta.disposition || '', url: meta.url || d.url });
        else if (m.type === 'liteos-download-error') finish(reject, new Error(typeof m.error === 'string' ? m.error : 'The download couldn’t be completed.'));
      }
      window.addEventListener('message', onMsg);
      cancels.set(d.id, () => { window.postMessage({ type: 'liteos-download-cancel', id: d.id }, location.origin); finish(reject, Object.assign(new Error('Cancelled'), { cancelled: true })); });
      watchdog();
      window.postMessage({ type: 'liteos-download', id: d.id, url: d.url }, location.origin);
    });
  }

  /**
   * Without the helper: a plain fetch from this page. Works only for sites that allow other sites to read their files
   * (CORS); the rest need the helper.
   */
  async function fetchDirect(d) {
    const ctrl = new AbortController();
    let cancelled = false;
    cancels.set(d.id, () => { cancelled = true; ctrl.abort(); });
    try {
      let r;
      try { r = await fetch(d.url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctrl.signal }); } catch (e) {
        if (cancelled) throw Object.assign(new Error('Cancelled'), { cancelled: true });
        throw new Error(NEED_HELPER);
      }
      if (!r.ok) throw new Error('The website answered with an error (' + r.status + ').');
      const length = r.headers.get('content-length');
      d.total = length && /^\d+$/.test(length) ? +length : -1;
      showProgress(d);
      const parts = [];
      const reader = r.body.getReader();
      for (;;) {
        let step;
        try { step = await reader.read(); } catch (e) { throw cancelled ? Object.assign(new Error('Cancelled'), { cancelled: true }) : new Error('The download couldn’t be completed.'); }
        if (step.done) break;
        parts.push(step.value);
        d.received += step.value.length;
        showProgress(d);
      }
      return { parts, mime: r.headers.get('content-type') || '', disposition: r.headers.get('content-disposition') || '', url: r.url };
    } finally { cancels.delete(d.id); }
  }

  /**
   * "3.2 MB of 9.8 MB" and the bar, updated in place on open Downloads pages (no full redraw: keeps the search box). A
   * download that finished in the meantime is left alone: its row was redrawn.
   */
  function progressText(d) {
    if (d.phase === 'save') return 'Saving to your drive…';
    if (d.total > 0) return U.formatSize(d.received) + ' of ' + U.formatSize(d.total);
    if (d.received > 0) return U.formatSize(d.received);
    return 'Starting…';
  }
  const progressFrames = new Map();
  function showProgress(d) {
    if (progressFrames.has(d.id)) return;
    progressFrames.set(d.id, requestAnimationFrame(() => {
      progressFrames.delete(d.id);
      if (d.status !== 'busy') return;
      $$('.dl-item[data-dlid="' + d.id + '"]').forEach((row) => {
        const small = $('.dl-main small', row);
        if (small) small.textContent = progressText(d);
        const bar = $('.dl-bar', row);
        if (bar) {
          const known = d.total > 0 && d.phase !== 'save';
          bar.classList.toggle('known', known);
          bar.style.setProperty('--p', known ? Math.min(100, (d.received / d.total) * 100).toFixed(1) + '%' : '0%');
        }
      });
    }));
  }

  const TYPE_EXT = { 'text/html': 'html', 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
    'image/svg+xml': 'svg', 'text/plain': 'txt', 'application/zip': 'zip', 'application/json': 'json', 'audio/mpeg': 'mp3', 'video/mp4': 'mp4',
    'video/webm': 'webm', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'text/csv': 'csv' };

  /** The name to save under, like the server's (WebFetcher::filename): the site's suggestion, else the address. */
  function fileName(url, disposition, type) {
    let name = '';
    const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition || '');
    const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition || '');
    try { name = star ? decodeURIComponent(star[1].trim().replace(/^["']|["']$/g, '')) : plain ? plain[1].trim() : decodeURIComponent(new URL(url).pathname.split('/').pop()); } catch (e) { name = ''; }
    name = name.replace(/[<>:"/\\|?*\u0000-\u001F]+/g, '_').replace(/^[\s.]+|[\s.]+$/g, '');
    if (!name || name === '_') name = 'download';
    if (!name.includes('.')) { const ext = TYPE_EXT[String(type || '').split(';')[0].trim().toLowerCase()]; if (ext) name += '.' + ext; }
    return name.slice(0, 150);
  }

  /**
   * Volume
   *
   * The LiteOS volume (top bar / Quick settings) for the sites in our tabs. LiteOS can't reach media in other sites'
   * pages; the Frame Helper (volume.js) applies the level we send to every <audio>/<video> in them. Without the helper,
   * sites play at their own volume.
   */
  const masterLevel = () => { const s = OS.settings || {}; return s.muted ? 0 : (s.volume == null ? 80 : +s.volume) / 100; };
  function sendVolume(frame) {
    try { frame.contentWindow.postMessage({ type: 'liteos-volume', level: masterLevel() }, '*'); } catch (e) { /* not loaded */ }
  }
  let lastLevel = masterLevel();
  OS.onSettings(() => {
    const level = masterLevel();
    if (level === lastLevel) return;
    lastLevel = level;
    tabs.forEach((t) => $$('.br-frame', t.pane).forEach(sendVolume));
  });
  window.addEventListener('message', (e) => {
    if (!e.data || e.data.type !== 'liteos-volume-request') return;
    const t = tabs.find((x) => x.frame && x.frame.contentWindow === e.source);
    if (t) sendVolume(t.frame);
  });

  /**
   * New tabs and windows from web pages open here, never as tabs of the computer's browser. The Frame Helper sends
   * links meant for a new tab (target=_blank, middle-click, Ctrl/Shift + click) from the page itself, trusted only from
   * one of our tabs' frames, and anything else a page opened (window.open…) after closing that tab, from its script in
   * this frame (e.source is this window; pages can't send that).
   */
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || typeof m.url !== 'string') return;
    let background = false;
    if (m.type === 'liteos-frame-open') {
      if (!tabs.some((x) => x.frame && x.frame.contentWindow === e.source)) return;
      background = !!m.background;
    } else if (m.type === 'liteos-open-tab') {
      if (e.source !== window || e.origin !== location.origin) return;
    } else return;
    const url = safeUrl(m.url);
    if (url) makeTab(url, background);
  });

  /** Ctrl+F, Ctrl+P, Ctrl+D, Ctrl+B, F3 and Esc inside a web page, passed on by the Frame Helper like Ctrl+S below. */
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.type !== 'liteos-frame-key' || !active || !active.frame || active.frame.contentWindow !== e.source) return;
    if (m.key === 'find') openFind();
    else if (m.key === 'find-next') { if (findBar.hidden) openFind(); else runFind(1); }
    else if (m.key === 'find-previous') { if (findBar.hidden) openFind(); else runFind(-1); }
    else if (m.key === 'print') printTab(active);
    else if (m.key === 'bookmark') bookmarkTab(active);
    else if (m.key === 'bookmarks-bar') toggleBar();
    else if (m.key === 'escape') { closeFind(); closeBmBubble(); }
  });

  /** Ctrl+S inside a web page (the Frame Helper passes it on): LiteOS's Save as, not the computer's. */
  window.addEventListener('message', (e) => {
    if (!e.data || e.data.type !== 'liteos-frame-save') return;
    const t = tabs.find((x) => x.frame && x.frame.contentWindow === e.source);
    if (t && t === active) saveCurrent(t, true);
  });

  /**
   * Uploads
   *
   * A web page's file chooser (an <input type=file>, a label or button that clicks one, or showOpenFilePicker) opens
   * LiteOS's Open dialog on the user's drive instead of the computer's: the Frame Helper stops the browser's own and asks
   * here with what the page accepts. The files picked go back to the page as File objects, as if picked in the
   * browser's chooser; a cancelled dialog sends nothing. Trusted only from the frame of the tab in front, one dialog at
   * a time; every request is answered at once (ack), so the helper knows this Browser handles it.
   *
   * A folder chooser (webkitdirectory) has no LiteOS version yet. Off a LiteLink device the page gets the computer's
   * own; on one, where the device's own files mustn't be browsed, it is refused.
   */
  const MEDIA_MORE = { image: ['avif', 'ico', 'tif', 'tiff', 'jfif', 'heic', 'heif'], video: ['mkv', 'avi', '3gp'], audio: ['opus', 'weba', 'mid', 'midi'] };
  const ACCEPT_MIME = {
    'application/pdf': ['pdf'], 'application/json': ['json'], 'application/xml': ['xml'], 'text/xml': ['xml'],
    'application/zip': ['zip'], 'application/x-zip-compressed': ['zip'], 'application/gzip': ['gz'], 'application/x-7z-compressed': ['7z'],
    'text/plain': ['txt'], 'text/csv': ['csv'], 'text/html': ['html', 'htm'], 'text/css': ['css'], 'text/markdown': ['md'],
    'text/javascript': ['js', 'mjs'], 'application/javascript': ['js', 'mjs'], 'application/rtf': ['rtf'],
    'application/msword': ['doc'], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
    'application/vnd.ms-excel': ['xls'], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
    'application/vnd.ms-powerpoint': ['ppt'], 'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
    'application/vnd.oasis.opendocument.text': ['odt'], 'application/vnd.oasis.opendocument.spreadsheet': ['ods'],
    'application/vnd.oasis.opendocument.presentation': ['odp'], 'image/jpeg': ['jpg', 'jpeg', 'jfif'], 'image/png': ['png'],
    'image/gif': ['gif'], 'image/webp': ['webp'], 'image/svg+xml': ['svg'], 'image/bmp': ['bmp'], 'image/avif': ['avif'],
    'image/tiff': ['tif', 'tiff'], 'image/x-icon': ['ico'], 'image/heic': ['heic'], 'video/mp4': ['mp4', 'm4v'],
    'video/webm': ['webm'], 'video/quicktime': ['mov'], 'audio/mpeg': ['mp3'], 'audio/wav': ['wav'], 'audio/ogg': ['ogg', 'oga', 'opus'],
    'audio/flac': ['flac'], 'audio/aac': ['aac'], 'audio/mp4': ['m4a'],
  };
  const MIME_OF = {};
  Object.keys(ACCEPT_MIME).forEach((mime) => ACCEPT_MIME[mime].forEach((x) => { if (!MIME_OF[x]) MIME_OF[x] = mime; }));

  /**
   * The extensions the Open dialog lists for an accept attribute (".png,image/*,application/pdf"). A type it doesn't
   * know makes it list every file: the page checks what it was given, and hiding a file it takes would be worse.
   */
  function acceptExts(accept) {
    const kinds = OS.kinds || {};
    const out = new Set();
    for (const raw of String(accept || '').split(',')) {
      const a = raw.trim().toLowerCase();
      if (!a) continue;
      const group = /^(image|video|audio|text)\/\*$/.exec(a);
      const list = a.startsWith('.') ? [a.slice(1)]
        : group ? (kinds[group[1]] || []).concat(group[1] === 'text' ? ['csv', 'tsv', 'rtf'] : MEDIA_MORE[group[1]])
          : ACCEPT_MIME[a];
      if (!list || !list.length) return [];
      list.forEach((x) => out.add(x));
    }
    return [...out];
  }

  /** Files on the drive (or a USB drive) as File objects for a web page, typed by extension. */
  function filesOf(paths) {
    return Promise.all(paths.map(async (p) => {
      const blob = await OS.fs.readBlob(p);
      const name = p.split('/').pop();
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
      return new File([blob], name, { type: MIME_OF[ext] || blob.type || '' });
    }));
  }

  let picking = false;
  let uploadDir = '/Documents';
  window.addEventListener('message', async (e) => {
    const m = e.data;
    if (!m || m.type !== 'liteos-frame-pick' || typeof m.id !== 'string') return;
    const t = tabs.find((x) => x.frame && x.frame.contentWindow === e.source);
    if (!t) return;
    const to = e.origin && e.origin !== 'null' ? e.origin : '*';
    const reply = (data) => { try { e.source.postMessage(Object.assign({ type: 'liteos-frame-picked', id: m.id }, data), to); } catch (err) { /* frame gone */ } };
    try { e.source.postMessage({ type: 'liteos-frame-pick-ack', id: m.id }, to); } catch (err) { return; }
    if (t !== active || picking) { reply({ files: null }); return; }
    /** The click that asked was no link (see the blur handler): no loading bar. */
    if (t.loadTimer) { clearTimeout(t.loadTimer); t.loadTimer = 0; setLoading(t, false); }
    if (m.folder) {
      if (!OS.device.api) { reply({ native: true }); return; }
      OS.notify('This site asks for a whole folder, and folders can’t be uploaded from LiteOS yet.', { title: 'Can’t upload a folder' });
      reply({ files: null });
      return;
    }
    picking = true;
    try {
      const got = await OS.dialog.open({ title: 'Open', accept: acceptExts(m.accept), startIn: uploadDir, multiple: !!m.multiple });
      const paths = got == null ? [] : [].concat(got).filter((p) => typeof p === 'string');
      if (!paths.length) { reply({ files: null }); return; }
      const dir = paths[0].slice(0, paths[0].lastIndexOf('/'));
      if (paths[0].startsWith('/')) uploadDir = dir || '/';
      reply({ files: await filesOf(paths) });
    } catch (err) {
      OS.notify(err.message, { title: 'Couldn’t upload the file' });
      reply({ files: null });
    } finally { picking = false; }
  });

  /**
   * Drag and drop
   *
   * Files dragged from LiteOS onto a web page drop there as files, as if dragged from the computer, through the Frame
   * Helper. Two kinds of drag:
   * - rows dragged out of Files (the browser's drag and drop): their paths stay with the shell under a token that
   *   travels in the drag data (OS.drag). The page shows the drag as files; when the person drops, the helper sends the
   *   token here ('liteos-frame-drop') and gets the files back. A token is good once, so a page can't ask for more.
   * - desktop icons, dragged by the shell (its pointer, not the browser's drag and drop): the shell asks this window
   *   what is under the pointer (__losDropAt, as it asks Files). Over a web page with the helper the answer is 'take:',
   *   and the drag is played to the page ('liteos-frame-drag'); on the drop the shell hands over the paths and the
   *   files go to the page ('liteos-frame-drop-files').
   * Folders aren't dropped (pages get files only). On a LiteLink device a page refuses files dropped from the device
   * itself ('liteos-frame-policy'), and says so here.
   */
  const dropAll = (paths) => paths.filter((p) => typeof p === 'string' && p);
  async function plainFiles(paths) {
    const kept = [];
    for (const p of dropAll(paths)) {
      try { const st = await OS.fs.stat(p); if (!st || st.type !== 'dir') kept.push(p); } catch (err) { /* gone */ }
    }
    if (!kept.length && paths.length) OS.notify('Only files can be dropped onto a website, not folders.', { title: 'Can’t drop a folder' });
    return kept;
  }

  window.addEventListener('message', async (e) => {
    const m = e.data;
    if (!m || typeof m.type !== 'string' || !m.type.startsWith('liteos-frame-')) return;
    const t = tabs.find((x) => x.frame && x.frame.contentWindow === e.source);
    if (!t) return;
    const to = e.origin && e.origin !== 'null' ? e.origin : '*';
    if (m.type === 'liteos-frame-host-drop') {
      OS.notify('Files from this device can’t be dropped here. Drag them from Files or the desktop instead.', { title: 'Can’t drop these files' });
      return;
    }
    if (m.type !== 'liteos-frame-drop' || typeof m.id !== 'string') return;
    const reply = (files) => { try { e.source.postMessage({ type: 'liteos-frame-dropped', id: m.id, files }, to); } catch (err) { /* frame gone */ } };
    const paths = OS.drag && typeof m.token === 'string' ? OS.drag.take(m.token) : null;
    if (!paths || t !== active) { reply(null); return; }
    try {
      const kept = await plainFiles(paths);
      reply(kept.length ? await filesOf(kept) : null);
    } catch (err) {
      OS.notify(err.message, { title: 'Couldn’t drop the files' });
      reply(null);
    }
  });

  /** The web page of the tab in front under a point of this window, and the point in the page's own pixels. */
  function pageAt(x, y) {
    const t = active;
    if (!t || !t.frame || t.frame.hidden || !hasFrameHelper() || !frameOrigin(t)) return null;
    const r = t.frame.getBoundingClientRect();
    if (x < r.left || y < r.top || x >= r.right || y >= r.bottom) return null;
    const z = t.frame.offsetWidth ? r.width / t.frame.offsetWidth : 1;
    return { t, x: (x - r.left) / z, y: (y - r.top) / z };
  }
  let shellDrag = null;
  const tellPage = (t, msg) => { try { t.frame.contentWindow.postMessage(msg, frameOrigin(t)); } catch (err) { /* frame gone */ } };
  const dragEnded = () => { if (shellDrag) { tellPage(shellDrag, { type: 'liteos-frame-drag', phase: 'leave' }); shellDrag = null; } };
  window.__losDropAt = (x, y, phase, paths) => {
    const at = phase === 'leave' ? null : pageAt(x, y);
    if (!at || (shellDrag && shellDrag !== at.t)) dragEnded();
    if (!at) return null;
    if (phase === 'take') {
      shellDrag = null;
      const t = at.t;
      plainFiles(paths || []).then((kept) => (kept.length ? filesOf(kept) : null)).then((files) => {
        if (files) tellPage(t, { type: 'liteos-frame-drop-files', x: at.x, y: at.y, files });
        else tellPage(t, { type: 'liteos-frame-drag', phase: 'leave' });
      }, (err) => { OS.notify(err.message, { title: 'Couldn’t drop the files' }); tellPage(t, { type: 'liteos-frame-drag', phase: 'leave' }); });
      return null;
    }
    shellDrag = at.t;
    tellPage(at.t, { type: 'liteos-frame-drag', phase: 'over', x: at.x, y: at.y });
    return 'take:';
  };

  /**
   * Saving from web pages
   *
   * What a page saves goes to the user's drive through LiteOS's Save as dialog, never the computer's (the Frame
   * Helper's picker.js asks):
   * - showSaveFilePicker() ('liteos-frame-save-pick'): the place picked becomes a grant, a random key the page writes
   *   with ('liteos-frame-save-write') and reads back ('liteos-frame-save-read'). A grant writes only that one file and
   *   only for the frame (and site) it was given to; each save replaces the file in place.
   * - a download the page makes itself ('liteos-frame-save-file' with the file, 'liteos-frame-save-link' with a web
   *   address): a page can start these without the person, so they always ask where to save.
   * Ordinary downloads (a link to a file the Browser opens itself) still go straight to Downloads (see Downloads).
   * Dialogs open only for the tab in front, one at a time; the answer is 'liteos-frame-saved'.
   */
  const grants = new Map();
  let saving = false;
  let saveDir = '/Documents';
  const newKey = () => { const b = new Uint8Array(16); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''); };
  const cleanName = (n) => String(n || '').replace(/[\\/<>:"|?*]+/g, '_').trim().slice(0, 255);

  /** A file's bytes written at a path, replacing what was there. */
  async function writeAt(path, blob) {
    return OS.fs.writeBase64(path, await OS.util.toBase64(blob));
  }

  /** LiteOS's Save as dialog for a page. -> path | null */
  async function askSave(name, types, startIn) {
    if (saving) return null;
    saving = true;
    try {
      const seen = new Set();
      const list = (Array.isArray(types) ? types : []).filter((t) => t && typeof t.ext === 'string' && /^[a-z0-9]{1,10}$/.test(t.ext) && !seen.has(t.ext) && seen.add(t.ext))
        .map((t) => (t.label ? { label: String(t.label).slice(0, 100), ext: t.ext } : { ext: t.ext }));
      const file = cleanName(name) || 'Untitled' + (list.length ? '.' + list[0].ext : '');
      const ext = file.includes('.') ? file.split('.').pop().toLowerCase() : '';
      return await OS.dialog.save({ title: 'Save as', defaultName: startIn + '/' + file, types: list.length ? list : undefined, ext: list.some((t) => t.ext === ext) ? ext : undefined });
    } finally { saving = false; }
  }

  window.addEventListener('message', async (e) => {
    const m = e.data;
    if (!m || typeof m.type !== 'string' || !m.type.startsWith('liteos-frame-save-')) return;
    const t = tabs.find((x) => x.frame && x.frame.contentWindow === e.source);
    if (!t) return;
    const to = e.origin && e.origin !== 'null' ? e.origin : '*';
    const reply = (data) => { if (typeof m.id === 'string') { try { e.source.postMessage(Object.assign({ type: 'liteos-frame-saved', id: m.id }, data), to); } catch (err) { /* frame gone */ } } };
    const grant = typeof m.grant === 'string' ? grants.get(m.grant) : null;
    const granted = grant && grant.win === e.source && grant.origin === e.origin;
    /** The click that asked for a save was no link (see the blur handler): no loading bar. */
    if (t === active && /-(pick|file|link)$/.test(m.type) && t.loadTimer) { clearTimeout(t.loadTimer); t.loadTimer = 0; setLoading(t, false); }

    if (m.type === 'liteos-frame-save-pick') {
      if (t !== active) { reply({ grant: null }); return; }
      const path = await askSave(m.name, m.types, saveDir);
      if (!path) { reply({ grant: null }); return; }
      if (path.startsWith('/')) saveDir = U.dirname(path) || '/';
      const key = newKey();
      grants.set(key, { path, win: e.source, origin: e.origin });
      reply({ grant: key, name: path.split('/').pop() });
    } else if (m.type === 'liteos-frame-save-write') {
      if (!granted || !(m.blob instanceof Blob)) { reply({ ok: false, error: 'This page may not save there.' }); return; }
      try { await writeAt(grant.path, m.blob); reply({ ok: true }); }
      catch (err) { reply({ ok: false, error: err.message }); OS.notify(err.message, { type: 'error', title: 'Couldn’t save the file' }); }
    } else if (m.type === 'liteos-frame-save-read') {
      if (!granted) { reply({ blob: null }); return; }
      try { reply({ blob: await OS.fs.readBlob(grant.path) }); } catch (err) { reply({ blob: null }); }
    } else if (m.type === 'liteos-frame-save-file') {
      if (t !== active || !(m.blob instanceof Blob)) return;
      const path = await askSave(m.name, [], '/Downloads');
      if (!path) return;
      try {
        const entry = await writeAt(path, m.blob);
        const where = (entry && entry.path) || path;
        const folder = U.dirname(where);
        OS.notify(where.split('/').pop() + ' was saved to ' + (folder === '/' ? 'your drive' : folder.split('/').pop()) + '.', {
          type: 'success', title: 'File saved',
          actions: [{ label: 'Open', action: () => openSaved(where) }, { label: 'Show in folder', action: () => OS.open('files', { path: folder, select: where }) }],
        });
      } catch (err) { OS.notify(err.message, { type: 'error', title: 'Couldn’t save the file' }); }
    } else if (m.type === 'liteos-frame-save-link') {
      const url = typeof m.url === 'string' ? safeUrl(m.url) : null;
      if (t !== active || !url || saving) return;
      download(url, null, { saveAs: true, name: cleanName(m.name), tab: t });
    }
  });

  /**
   * Find in page
   *
   * Ctrl+F opens the find bar at the top right of the page. Matches are marked as you type (the CSS Custom Highlight
   * API, so pages aren't changed), Enter and Shift+Enter move between them, Esc closes it. LiteOS's own pages (the new
   * tab page, History, a JSON document) are searched here; a website searches itself through the Frame Helper, which
   * answers with the count. Without the helper, and for this device's local servers, the page can't be reached.
   */
  const findBar = $('#findBar');
  const findInput = $('#findInput');
  const findCount = $('#findCount');
  $('#findPrev').innerHTML = mi('up');
  $('#findNext').innerHTML = mi('down');
  $('#findClose').innerHTML = mi('x');
  let findTab = null;
  let findSeq = 0;
  const canHighlight = typeof Highlight === 'function' && window.CSS && CSS.highlights;
  let localFound = { query: '', index: -1 };

  function frameOrigin(t) { try { return new URL(t.url).origin; } catch (e) { return null; } }

  /** Where the tab's page can be searched: here, in its frame (Frame Helper) or nowhere. */
  function findWhere(t) {
    if (t.frame) return hasFrameHelper() && frameOrigin(t) ? 'frame' : 'none';
    if (t.local) return 'none';
    return 'page';
  }

  function openFind() {
    if (!active) return;
    findBar.hidden = false;
    findTab = active;
    findInput.focus();
    findInput.select();
    if (findInput.value) runFind(0);
  }
  function closeFind() {
    if (findBar.hidden) return;
    findBar.hidden = true;
    stopFind(findTab);
    findTab = null;
    findCount.textContent = '';
    findCount.classList.remove('miss');
  }
  function stopFind(t) {
    clearLocalFind();
    if (t && t.frame && findWhere(t) === 'frame') t.frame.contentWindow.postMessage({ type: 'liteos-find-stop' }, frameOrigin(t));
  }
  function showFindCount(count, index) {
    const q = findInput.value;
    findCount.textContent = q ? (count ? (index + 1) + '/' + count : '0/0') : '';
    findCount.classList.toggle('miss', !!q && !count);
  }

  /** Searches the active tab: step 0 starts from the first match, 1 and -1 move to the next or previous one. */
  function runFind(step) {
    const t = active;
    if (!t || findBar.hidden) return;
    if (findTab !== t) { stopFind(findTab); findTab = t; }
    const where = findWhere(t);
    if (where === 'frame') {
      findSeq++;
      t.frame.contentWindow.postMessage({ type: 'liteos-find', query: findInput.value, step, seq: findSeq }, frameOrigin(t));
      return;
    }
    if (where === 'page') { const r = localFind(t.pane, findInput.value, step); showFindCount(r.count, r.index); return; }
    findCount.textContent = findInput.value ? 'Can’t search this page' : '';
    findCount.classList.toggle('miss', !!findInput.value);
  }
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.type !== 'liteos-frame-find' || m.seq !== findSeq || !findTab || !findTab.frame || findTab.frame.contentWindow !== e.source) return;
    showFindCount(+m.count || 0, +m.index);
  });

  function clearLocalFind() {
    if (canHighlight) { CSS.highlights.delete('liteos-find'); CSS.highlights.delete('liteos-find-current'); }
    localFound = { query: '', index: -1 };
  }

  /** The same search the Frame Helper runs in websites, over one of our own panes. */
  function localFind(root, query, step) {
    const needle = query.toLowerCase();
    const ranges = [];
    if (needle) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n && ranges.length < 1000; n = walker.nextNode()) {
        const el = n.parentElement;
        if (!el || el.closest('script, style') || !(el.checkVisibility ? el.checkVisibility() : el.getClientRects().length)) continue;
        const text = n.data.toLowerCase();
        for (let i = text.indexOf(needle); i >= 0 && ranges.length < 1000; i = text.indexOf(needle, i + needle.length)) {
          const r = new Range();
          r.setStart(n, i);
          r.setEnd(n, i + needle.length);
          ranges.push(r);
        }
      }
    }
    let index = -1;
    if (ranges.length) {
      index = query !== localFound.query || localFound.index < 0 ? 0
        : ((Math.min(localFound.index, ranges.length - 1) + step) % ranges.length + ranges.length) % ranges.length;
    }
    localFound = { query, index };
    if (canHighlight) {
      CSS.highlights.set('liteos-find', new Highlight(...ranges));
      if (index >= 0) CSS.highlights.set('liteos-find-current', new Highlight(ranges[index]));
      else CSS.highlights.delete('liteos-find-current');
    }
    if (index >= 0) {
      const box = ranges[index].getBoundingClientRect();
      const view = root.getBoundingClientRect();
      if (box.top < view.top || box.bottom > view.bottom) ranges[index].startContainer.parentElement.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
    return { count: ranges.length, index };
  }

  const findTyped = U.debounce(() => runFind(0), 120);
  findInput.addEventListener('input', findTyped);
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runFind(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
  });
  $('#findPrev').addEventListener('click', () => runFind(-1));
  $('#findNext').addEventListener('click', () => runFind(1));
  $('#findClose').addEventListener('click', closeFind);

  /**
   * Print
   *
   * A website prints itself in its frame (the Frame Helper asks it to), so the computer's print preview shows the page
   * as other browsers print it. LiteOS's own pages (the new tab page, History, a JSON document, a file's page) print
   * the tab without the Browser around it. Pages from this device's local servers can't be reached to print.
   */
  function canPrintTab(t) { return !!t && !t.local && (!t.frame || hasFrameHelper()); }
  function printTab(t) {
    if (!t) return;
    if (t.local) { OS.notify('Pages from this device’s local servers can’t be printed from the Browser.', { title: 'Can’t print this page' }); return; }
    if (t.frame) {
      if (!hasFrameHelper() || !frameOrigin(t)) { OS.notify('Printing websites needs the LiteOS Frame Helper browser extension.', { title: 'Can’t print this page' }); return; }
      t.frame.contentWindow.postMessage({ type: 'liteos-print' }, frameOrigin(t));
      return;
    }
    closeFind();
    window.print();
  }

  /**
   * Tabs from the last session, closed tabs
   *
   * Each normal window keeps the addresses of its open tabs in the Browser's data as they change (the window changed
   * last wins), so a later window can open them again: at start-up when Browser settings say "Continue where you left
   * off", or from the menu (History, Restore tabs from last session). A window with only new tab pages keeps what was
   * there. Tabs closed in this window can be reopened one at a time (Ctrl+Shift+T). Private windows keep neither.
   */
  let lastSession = [];
  let restoredLast = false;
  let sessionKey = '';
  const closedTabs = [];

  function saveSession() {
    if (PRIVATE || !dataLoaded) return;
    const list = tabs.filter((t) => t.url !== NEWTAB).map((t) => ({ url: t.url, title: String(t.title || '').slice(0, 200) }));
    const key = JSON.stringify(list);
    if (!list.length || key === sessionKey) return;
    sessionKey = key;
    data.session = list;
    saveData();
  }
  const canRestore = () => !PRIVATE && !restoredLast && lastSession.length > 0;
  function restoreLastSession() {
    if (!canRestore()) return;
    restoredLast = true;
    const lone = tabs.length === 1 && tabs[0].url === NEWTAB && tabs[0].stack.length <= 1 ? tabs[0] : null;
    lastSession.forEach((x, i) => {
      if (i === 0 && lone) navigate(lone, x.url, true);
      else makeTab(x.url, true);
    });
  }
  function reopenClosed() {
    const c = closedTabs.pop();
    if (!c) return;
    const t = makeTab(c.url);
    t.stack = c.stack;
    t.idx = c.idx;
    const i = tabs.indexOf(t);
    tabs.splice(i, 1);
    tabs.splice(Math.min(c.at, tabs.length), 0, t);
    renderTabs();
    updateChrome();
  }

  /**
   * Menu
   *
   * The Browser menu, its History and Bookmarks lists, and shortcut toggling.
   */
  function openMenu(btn) {
    const t = active;
    const r = btn.getBoundingClientRect();
    const web = t && !isInternal(t.url);
    OS.menu([
      { label: 'New tab', svg: mi('plus'), key: 'Ctrl+T', action: () => makeTab(NEWTAB) },
      { label: 'New window', svg: mi('external'), key: 'Ctrl+N', action: () => OS.open('browser') },
      { label: 'New private window', svg: mi('privateWin'), key: 'Ctrl+Shift+N', action: () => OS.open('browser', { private: '1' }) },
      'sep',
      { label: 'History', svg: mi('clock'), items: historyItems() },
      { label: 'Bookmarks', svg: mi('star'), items: bookmarksMenu() },
      { label: 'Downloads', svg: mi('download'), key: 'Ctrl+J', action: () => openInternal('liteos://downloads') },
      'sep',
      zoomRow(),
      'sep',
      { label: 'Print…', svg: mi('print'), key: 'Ctrl+P', disabled: !canPrintTab(t), action: () => printTab(t) },
      { label: 'Find…', svg: mi('search'), key: 'Ctrl+F', action: openFind },
      'sep',
      { label: data.shortcuts.some((s) => s.url === (t && t.url)) ? 'Remove from shortcuts' : 'Add to shortcuts', svg: mi('add'), disabled: !web, action: () => toggleShortcut() },
      { label: 'Copy link', svg: mi('link'), disabled: !web, action: () => { navigator.clipboard && navigator.clipboard.writeText(t.url).then(() => OS.notify('The page link is on your clipboard.', { type: 'success', title: 'Link copied' }), () => {}); } },
      { label: 'Save to Downloads', svg: mi('download'), disabled: !web, action: () => saveCurrent(t) },
      { label: 'Save as…', svg: mi('save'), key: 'Ctrl+S', disabled: !web, action: () => saveCurrent(t, true) },
      'sep',
      { label: 'Settings', svg: mi('settings'), action: () => openInternal('liteos://settings') },
      'sep',
      { label: 'Close tab', svg: mi('x'), key: 'Ctrl+W', action: () => closeTab(t) },
    ], { x: r.right - 230, y: r.bottom + 4 });
  }

  function historyItems() {
    return [
      { label: 'History', svg: mi('clock'), key: 'Ctrl+H', action: () => openInternal('liteos://history') },
      'sep',
      { label: 'Reopen closed tab', svg: mi('reopen'), key: 'Ctrl+Shift+T', disabled: !closedTabs.length, action: reopenClosed },
      { label: 'Restore tabs from last session' + (canRestore() ? ' (' + lastSession.length + ')' : ''), svg: mi('reload'), disabled: !canRestore(), action: restoreLastSession },
    ];
  }
  function bookmarksMenu() {
    const t = active;
    const marked = t && findBookmark(t.url);
    return [
      { label: marked ? 'Edit bookmark…' : 'Bookmark this tab…', svg: mi('bookmark'), key: 'Ctrl+D', disabled: !t || isInternal(t.url), action: () => bookmarkTab(t) },
      { label: 'Show bookmarks bar', key: 'Ctrl+B', checked: !!data.settings.bookmarksBar, action: toggleBar },
      { label: 'Bookmarks', svg: mi('star'), key: 'Ctrl+Shift+O', action: () => openInternal('liteos://bookmarks') },
      ...(data.bookmarks.length ? ['sep', ...bookmarkRows(data.bookmarks)] : []),
    ];
  }

  function saveCurrent(t, saveAs) {
    if (!t || isInternal(t.url)) return;
    download(t.url, null, { saveAs, name: t.file ? t.file.name : '', tab: t });
  }

  /** Reuse an open tab showing that page, else open it in a new tab. */
  function openInternal(page) {
    const t = tabs.find((x) => x.url === page);
    if (t) { activate(t); renderPage(t); } else makeTab(page);
  }

  function toggleShortcut() {
    const t = active;
    if (!t || isInternal(t.url)) return;
    if (data.shortcuts.some((s) => s.url === t.url)) {
      data.shortcuts = data.shortcuts.filter((s) => s.url !== t.url);
      saveData(); refreshPages();
      OS.notify('This page no longer appears on the new tab page.', { title: 'Shortcut removed' });
    } else {
      addShortcut(t.url, hostOf(t.url));
      OS.notify('Added to shortcuts on the new tab page.', { type: 'success', title: 'Shortcut added' });
    }
  }

  /**
   * Events
   *
   * Toolbar buttons, the address bar, tab clicks, dragging tabs and forms.
   */
  $('#addrForm').addEventListener('submit', (e) => { e.preventDefault(); go(addr.value); });
  addr.addEventListener('focus', () => addr.select());
  $('#back').addEventListener('click', back);
  $('#forward').addEventListener('click', forward);
  $('#reload').addEventListener('click', reload);
  $('#home').addEventListener('click', () => { if (active) navigate(active, NEWTAB, true); });
  $('#menu').addEventListener('click', (e) => openMenu(e.currentTarget));
  $('#downloads').addEventListener('click', () => openInternal('liteos://downloads'));

  tabsEl.addEventListener('click', (e) => {
    const x = e.target.closest('[data-close]');
    if (x) { const t = tabs.find((y) => y.id === +x.dataset.close); if (t) closeTab(t); return; }
    if (e.target.closest('#newTab')) { makeTab(NEWTAB); return; }
    const tab = e.target.closest('[data-tab]');
    if (tab) { const t = tabs.find((y) => y.id === +tab.dataset.tab); if (t) activate(t); }
  });

  let draggingTab = null;
  tabsEl.addEventListener('dragstart', (e) => {
    const el = e.target.closest('[data-tab]');
    if (!el) return;
    draggingTab = tabs.find((y) => y.id === +el.dataset.tab) || null;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-liteos-tab', String(el.dataset.tab));
    setTimeout(() => el.classList.add('dragging'), 0);
  });
  tabsEl.addEventListener('dragover', (e) => {
    if (!draggingTab) return;
    e.preventDefault();
    const over = e.target.closest('[data-tab]');
    if (!over || +over.dataset.tab === draggingTab.id) return;
    const r = over.getBoundingClientRect();
    const target = tabs.find((y) => y.id === +over.dataset.tab);
    const from = tabs.indexOf(draggingTab);
    let to = tabs.indexOf(target) + (e.clientX > r.left + r.width / 2 ? 1 : 0);
    if (to > from) to--;
    if (to === from) return;
    tabs.splice(from, 1);
    tabs.splice(to, 0, draggingTab);
    renderTabs();
    const el = tabsEl.querySelector('[data-tab="' + draggingTab.id + '"]');
    if (el) el.classList.add('dragging');
  });
  tabsEl.addEventListener('drop', (e) => { if (draggingTab) e.preventDefault(); });
  tabsEl.addEventListener('dragend', () => { draggingTab = null; renderTabs(); });

  tabsEl.addEventListener('auxclick', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (e.button === 1 && tab) { const t = tabs.find((y) => y.id === +tab.dataset.tab); if (t) closeTab(t); }
  });

  content.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-form]');
    if (!f) return;
    e.preventDefault();
    if (f.dataset.form === 'search') go(f.q.value);
    if (f.dataset.form === 'download') { const u = f.url.value.trim(); if (u) { f.url.value = ''; download(u); } }
  });

  /**
   * Right-click menus
   *
   * A web page's own right-click menu belongs to the page (it is another site, out of reach); everything around it, the
   * tabs and LiteOS's own pages (new tab, history, downloads, a page that can't be shown) get these.
   */
  const copyLink = (url) => { if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => OS.notify('The link is on your clipboard.', { type: 'success', title: 'Link copied' }), () => {}); };
  const isShortcut = (url) => data.shortcuts.some((s) => s.url === url);
  const copyText = (text) => { if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => OS.notify('The text is on your clipboard.', { type: 'success', title: 'Copied' }), () => {}); };

  function tileItems(tile) {
    return [
      { label: 'Open', svg: mi('open'), action: () => navigate(active, tile.url, true) },
      { label: 'Open in new tab', svg: mi('plus'), action: () => makeTab(tile.url, true) },
      'sep',
      { label: 'Copy link', svg: mi('link'), action: () => copyLink(tile.url) },
      { label: 'Rename', svg: mi('rename'), action: async () => {
        const n = await OS.dialog.prompt({ title: 'Rename shortcut', label: 'Name', value: tile.title });
        if (n && n.trim()) { data.shortcuts = data.shortcuts.filter((s) => s.url !== tile.url); data.shortcuts.push({ url: tile.url, title: n.trim() }); saveData(); refreshPages(); }
      } },
      { label: 'Remove', svg: mi('x'), danger: true, action: () => removeTile(tile) },
    ];
  }

  function tabItems(t) {
    const web = !isInternal(t.url);
    const i = tabs.indexOf(t);
    return [
      { label: 'New tab', svg: mi('plus'), key: 'Ctrl+T', action: () => makeTab(NEWTAB) },
      { label: 'Reload', svg: mi('reload'), key: 'F5', action: () => { activate(t); reload(); } },
      { label: 'Duplicate', svg: mi('copy'), action: () => makeTab(t.url, true) },
      'sep',
      { label: 'Copy link', svg: mi('link'), disabled: !web, action: () => copyLink(t.url) },
      { label: findBookmark(t.url) ? 'Edit bookmark…' : 'Bookmark this tab…', svg: mi('bookmark'), disabled: !web, action: () => { activate(t); bookmarkTab(t); } },
      { label: isShortcut(t.url) ? 'Remove from shortcuts' : 'Add to shortcuts', svg: mi('add'), disabled: !web, action: () => { activate(t); toggleShortcut(); } },
      'sep',
      { label: 'Close tab', svg: mi('x'), key: 'Ctrl+W', action: () => closeTab(t) },
      { label: 'Close other tabs', disabled: tabs.length < 2, action: () => tabs.filter((x) => x !== t).forEach(finishClose) },
      { label: 'Close tabs to the right', disabled: i === tabs.length - 1, action: () => tabs.slice(i + 1).forEach(finishClose) },
    ];
  }

  function pageItems(t) {
    const web = !isInternal(t.url);
    return [
      { label: 'Back', svg: mi('back'), key: 'Alt+Left', disabled: t.idx <= 0, action: back },
      { label: 'Forward', svg: mi('forward'), key: 'Alt+Right', disabled: t.idx >= t.stack.length - 1, action: forward },
      { label: 'Reload', svg: mi('reload'), key: 'F5', action: reload },
      'sep',
      { label: 'Save to Downloads', svg: mi('download'), disabled: !web, action: () => saveCurrent(t) },
      { label: 'Save as…', svg: mi('save'), key: 'Ctrl+S', disabled: !web, action: () => saveCurrent(t, true) },
      { label: 'Print…', svg: mi('print'), key: 'Ctrl+P', disabled: !canPrintTab(t), action: () => printTab(t) },
      { label: 'Copy link', svg: mi('link'), disabled: !web, action: () => copyLink(t.url) },
      { label: findBookmark(t.url) ? 'Edit bookmark…' : 'Bookmark this tab…', svg: mi('bookmark'), key: 'Ctrl+D', disabled: !web, action: () => bookmarkTab(t) },
      { label: isShortcut(t.url) ? 'Remove from shortcuts' : 'Add to shortcuts', svg: mi('add'), disabled: !web, action: toggleShortcut },
    ];
  }

  tabsEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const el = e.target.closest('[data-tab]');
    const t = el && tabs.find((x) => x.id === +el.dataset.tab);
    OS.menu(t ? tabItems(t) : [
      { label: 'New tab', svg: mi('plus'), key: 'Ctrl+T', action: () => makeTab(NEWTAB) },
      { label: 'Reopen closed tab', svg: mi('reopen'), key: 'Ctrl+Shift+T', disabled: !closedTabs.length, action: reopenClosed },
    ], e);
  });

  content.addEventListener('contextmenu', (e) => {
    if (!active || e.target.closest('input, textarea')) return;
    e.preventDefault();
    const tile = e.target.closest('[data-tile]');
    if (tile) { OS.menu(tileItems(active.tileList[+tile.dataset.tile]), e); return; }
    const json = e.target.closest('.br-json-text');
    if (json) {
      const picked = String(getSelection() || '');
      OS.menu([
        { label: 'Copy', svg: mi('copy'), key: 'Ctrl+C', disabled: !picked, action: () => copyText(picked) },
        { label: 'Select all', svg: mi('selectAll'), key: 'Ctrl+A', action: () => getSelection().selectAllChildren(json) },
        'sep',
        ...pageItems(active),
      ], e);
      return;
    }
    const link = e.target.closest('[data-open]');
    if (link) {
      OS.menu([
        { label: 'Open', svg: mi('open'), action: () => navigate(active, link.dataset.open, true) },
        { label: 'Open in new tab', svg: mi('plus'), action: () => makeTab(link.dataset.open, true) },
        { label: 'Open in private window', svg: mi('privateWin'), action: () => OS.open('browser', { url: link.dataset.open, private: '1' }) },
        'sep',
        { label: 'Copy link', svg: mi('link'), action: () => copyLink(link.dataset.open) },
      ], e);
      return;
    }
    OS.menu(pageItems(active), e);
  });

  /**
   * Right-clicks inside a web page arrive from the LiteOS Frame Helper (its reporter.js), with what was under the
   * pointer. Trusted only from the tab's own frame; every address is checked again here before it is used. With
   * something under the pointer, only Back, Forward and Reload follow its items.
   */
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.type !== 'liteos-frame-contextmenu') return;
    const t = tabs.find((x) => x.frame && x.frame.contentWindow === e.source);
    if (!t || t !== active) return;
    const r = t.frame.getBoundingClientRect();
    const x = r.left + Math.max(0, Math.min(+m.x || 0, r.width));
    const y = r.top + Math.max(0, Math.min(+m.y || 0, r.height));
    const link = typeof m.link === 'string' ? safeUrl(m.link) : null;
    const image = typeof m.image === 'string' ? safeUrl(m.image) : null;
    const media = typeof m.media === 'string' ? safeUrl(m.media) : null;
    const text = typeof m.selection === 'string' ? m.selection.trim().slice(0, 2000) : '';
    const short = text.length > 28 ? text.slice(0, 26).trim() + '…' : text;
    const copy = (value, what) => { if (navigator.clipboard) navigator.clipboard.writeText(value).then(() => OS.notify(what + ' is on your clipboard.', { type: 'success', title: 'Copied' }), () => {}); };

    const items = [];
    if (link) {
      items.push(
        { label: 'Open link in new tab', svg: mi('plus'), action: () => makeTab(link, true) },
        { label: 'Open link in new window', svg: mi('external'), action: () => OS.open('browser', { url: link }) },
        { label: 'Open link in private window', svg: mi('privateWin'), action: () => OS.open('browser', { url: link, private: '1' }) },
        'sep',
        { label: 'Save link to Downloads', svg: mi('download'), action: () => download(link, null, { tab: t }) },
        { label: 'Save link as…', svg: mi('save'), action: () => download(link, null, { saveAs: true, tab: t }) },
        { label: 'Copy link address', svg: mi('link'), action: () => copy(link, 'The link') },
        'sep',
      );
    }
    if (image) {
      items.push(
        { label: 'Open image in new tab', svg: mi('image'), action: () => makeTab(image, true) },
        { label: 'Save image to Downloads', svg: mi('download'), action: () => download(image, null, { tab: t }) },
        { label: 'Save image as…', svg: mi('save'), action: () => download(image, null, { saveAs: true, tab: t }) },
        { label: 'Copy image address', svg: mi('link'), action: () => copy(image, 'The image address') },
        'sep',
      );
    }
    if (media && !image) {
      items.push(
        { label: 'Save video or audio to Downloads', svg: mi('download'), action: () => download(media, null, { tab: t }) },
        { label: 'Save video or audio as…', svg: mi('save'), action: () => download(media, null, { saveAs: true, tab: t }) },
        { label: 'Copy media address', svg: mi('link'), action: () => copy(media, 'The address') },
        'sep',
      );
    }
    if (text) {
      items.push(
        { label: 'Copy', svg: mi('copy'), key: 'Ctrl+C', action: () => copy(text, 'The text') },
        { label: 'Search ' + engine().name + ' for “' + short + '”', svg: mi('search'), action: () => makeTab(engine().url + encodeURIComponent(text)) },
        'sep',
      );
    }
    if (!link && !image && !media && !text) items.push(...pageItems(t));
    else items.push(...pageItems(t).slice(0, 3));
    OS.menu(items, { x, y });
  });

  content.addEventListener('click', async (e) => {
    const b = e.target.closest('button, [data-tilemenu]');
    if (!b || !active) return;
    if (b.dataset.tilemenu != null) {
      e.stopPropagation();
      const r = b.getBoundingClientRect();
      OS.menu(tileItems(active.tileList[+b.dataset.tilemenu]), { x: r.left, y: r.bottom + 4 });
      return;
    }
    if (b.dataset.stnav) {
      const sec = $('[data-stsec="' + b.dataset.stnav + '"]', active.pane);
      if (sec) sec.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      active.setSection = b.dataset.stnav;
      active.navHold = Date.now() + 900;
      $$('.st-nav-item', active.pane).forEach((x) => x.classList.toggle('on', x === b));
      return;
    }
    if (b.dataset.tile != null) { navigate(active, active.tileList[+b.dataset.tile].url, true); return; }
    if (b.dataset.open) { navigate(active, b.dataset.open, true); return; }
    if (b.dataset.newtab) { makeTab(b.dataset.newtab, true); return; }
    const bmOf = (id) => { const x = allBookmarks().find((y) => y.b.id === id); return x ? x.b : null; };
    if (b.dataset.bmedit) { const x = bmOf(b.dataset.bmedit); if (x) editBookmark(x); return; }
    if (b.dataset.bmdel) { const x = bmOf(b.dataset.bmdel); if (x) deleteBookmark(x); return; }
    if (b.dataset.bmmove) {
      const x = allBookmarks().find((y) => y.b.id === b.dataset.bmmove);
      const r = b.getBoundingClientRect();
      if (x) OS.menu(moveItems(x.b, x.folder), { x: r.left, y: r.bottom + 2 });
      return;
    }
    if (b.dataset.bmrename) { const f = folders().find((y) => y.id === b.dataset.bmrename); if (f) renameFolder(f); return; }
    if (b.dataset.bmdelfolder) { const f = folders().find((y) => y.id === b.dataset.bmdelfolder); if (f) deleteFolder(f); return; }
    if (b.dataset.delhist != null) { data.history.splice(+b.dataset.delhist, 1); saveData(); renderHistory(active); return; }
    if (b.dataset.setting) { data.settings[b.dataset.setting] = !data.settings[b.dataset.setting]; saveData(); refreshPages(); return; }
    if (b.dataset.dlopen != null) {
      const d = data.downloads[+b.dataset.dlopen];
      if (d && d.path) openSaved(d.path);
      return;
    }
    if (b.dataset.dlshow != null) { const d = data.downloads[+b.dataset.dlshow]; if (d && d.path) OS.open('files', { path: U.dirname(d.path), select: d.path }); return; }
    if (b.dataset.dlretry != null) { const d = data.downloads[+b.dataset.dlretry]; if (d) download(d.url, d); return; }
    if (b.dataset.dlcancel != null) { const d = data.downloads[+b.dataset.dlcancel]; const c = d && cancels.get(d.id); if (c) c(); return; }
    if (b.dataset.dlcopy != null) { const d = data.downloads[+b.dataset.dlcopy]; if (d) copyLink(d.url); return; }
    if (b.dataset.dldel != null) { data.downloads.splice(+b.dataset.dldel, 1); saveData(); refreshPages(); return; }
    switch (b.dataset.act) {
      case 'add-shortcut': addShortcut(); break;
      case 'bm-add': addBookmark(); break;
      case 'bm-folder': addFolder(); break;
      case 'open-bookmarks': openInternal('liteos://bookmarks'); break;
      case 'open-download-list': openInternal('liteos://downloads'); break;
      case 'private-window': OS.open('browser', { private: '1' }); break;
      case 'pick-engine': {
        const r = b.getBoundingClientRect();
        OS.menu(Object.entries(ENGINES).map(([id, en]) => ({ label: en.name, svg: favicon('https://' + en.host, 'br-fav mi-fav'), checked: data.settings.engine === id, action: () => { data.settings.engine = id; saveData(); refreshPages(); } })), { x: r.left, y: r.bottom + 4 });
        break;
      }
      case 'file-save': saveCurrent(active); break;
      case 'file-save-as': saveCurrent(active, true); break;
      case 'copy-link': if (navigator.clipboard) navigator.clipboard.writeText(active.url).then(() => OS.notify('The page link is on your clipboard.', { type: 'success', title: 'Link copied' }), () => {}); break;
      case 'open-downloads': OS.open('files', { path: '/Downloads' }); break;
      case 'clear-downloads': data.downloads = data.downloads.filter((d) => d.status === 'busy'); saveData(); refreshPages(); break;
      case 'clear-history':
        if (await OS.dialog.confirm({ title: 'Clear browsing history?', message: 'All ' + data.history.length + ' pages will be removed from your history.', okLabel: 'Clear history', danger: true })) {
          data.history = []; saveData(); refreshPages();
        }
        break;
      case 'reset-zoom': data.zoom = {}; saveData(); tabs.forEach(applyZoom); refreshPages(); break;
      case 'reset-shortcuts': data.shortcuts = []; data.hidden = []; saveData(); refreshPages(); OS.notify('Your shortcut changes on the new tab page were cleared.', { title: 'Shortcuts reset' }); break;
      default: break;
    }
  });

  content.addEventListener('input', (e) => {
    if (e.target.dataset.input === 'dl') { const pos = e.target.selectionStart; active.dlQuery = e.target.value; renderDownloads(active); const i = $('[data-input=dl]', active.pane); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }
    if (e.target.dataset.input === 'set') { const pos = e.target.selectionStart; active.setQuery = e.target.value; renderSettings(active); const i = $('[data-input=set]', active.pane); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }
    if (e.target.dataset.input === 'bm') { const pos = e.target.selectionStart; active.bmQuery = e.target.value; renderBookmarks(active); const i = $('[data-input=bm]', active.pane); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }
    if (e.target.dataset.input === 'hist') { const pos = e.target.selectionStart; renderHistory(active, e.target.value); const i = $('[data-input=hist]', active.pane); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }
  });
  content.addEventListener('change', (e) => {
    if (e.target.matches('[data-json-pretty]')) {
      data.settings.jsonPretty = e.target.checked;
      saveData();
      $$('.br-json').forEach(fillJson);
      return;
    }
    if (e.target.name === 'startup') { data.settings.startup = e.target.value; saveData(); }
    if (e.target.dataset.input === 'homepage') {
      const u = toUrl(e.target.value);
      data.settings.homepage = safeUrl(u) ? u : '';
      if (data.settings.homepage) data.settings.startup = 'home';
      saveData(); refreshPages();
    }
  });

  document.addEventListener('keydown', (e) => {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (ctrl && e.shiftKey && k === 't') { e.preventDefault(); reopenClosed(); }
    else if (ctrl && e.shiftKey && k === 'n') { e.preventDefault(); OS.open('browser', { private: '1' }); }
    else if (ctrl && k === 'b') { e.preventDefault(); toggleBar(); }
    else if (ctrl && e.shiftKey && k === 'o') { e.preventDefault(); openInternal('liteos://bookmarks'); }
    else if (ctrl && !e.shiftKey && k === 'n') { e.preventDefault(); OS.open('browser'); }
    else if (ctrl && k === 'd') { e.preventDefault(); bookmarkTab(active); }
    else if (ctrl && k === 'f') { e.preventDefault(); openFind(); }
    else if (ctrl && k === 'p') { e.preventDefault(); printTab(active); }
    else if (e.key === 'F3' || (ctrl && k === 'g')) { e.preventDefault(); if (findBar.hidden) openFind(); else runFind(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape' && !findBar.hidden) { e.preventDefault(); closeFind(); }
    else if (ctrl && k === 't') { e.preventDefault(); makeTab(NEWTAB); }
    else if (ctrl && k === 'w') { e.preventDefault(); if (active) closeTab(active); }
    else if (ctrl && k === 'l') { e.preventDefault(); addr.focus(); }
    else if (ctrl && k === 'h') { e.preventDefault(); openInternal('liteos://history'); }
    else if (ctrl && k === 'j') { e.preventDefault(); openInternal('liteos://downloads'); }
    else if (ctrl && k === 's') { e.preventDefault(); saveCurrent(active, true); }
    else if (ctrl && (e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd')) { e.preventDefault(); zoomStep(1); openBubble(true); }
    else if (ctrl && (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract')) { e.preventDefault(); zoomStep(-1); openBubble(true); }
    else if (ctrl && (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) { e.preventDefault(); setZoom(100); openBubble(true); }
    else if (ctrl && k === 'a' && active && !e.target.closest('input, textarea') && $('.br-json-text', active.pane)) { e.preventDefault(); getSelection().selectAllChildren($('.br-json-text', active.pane)); }
    else if (e.key === 'F5' || (ctrl && k === 'r')) { e.preventDefault(); reload(); }
    else if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); back(); }
    else if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); forward(); }
    else if (ctrl && e.key === 'Tab' && tabs.length > 1) { e.preventDefault(); const i = tabs.indexOf(active); activate(tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length]); }
  });

  /**
   * Start
   *
   * The window's File, History and Bookmarks menus.
   */
  OS.win.setMenus && OS.win.setMenus([
    { label: 'File', items: [
      { label: 'New tab', svg: mi('plus'), key: 'Ctrl+T', action: () => makeTab(NEWTAB) },
      { label: 'New window', svg: mi('external'), key: 'Ctrl+N', action: () => OS.open('browser') },
      { label: 'New private window', svg: mi('privateWin'), key: 'Ctrl+Shift+N', action: () => OS.open('browser', { private: '1' }) },
      'sep',
      { label: 'Save as…', svg: mi('save'), key: 'Ctrl+S', action: () => saveCurrent(active, true) },
      { label: 'Print…', svg: mi('print'), key: 'Ctrl+P', action: () => printTab(active) },
      { label: 'Find…', svg: mi('search'), key: 'Ctrl+F', action: openFind },
      'sep',
      { label: 'Close tab', svg: mi('x'), key: 'Ctrl+W', action: () => active && closeTab(active) },
    ] },
    { label: 'History', items: [
      { label: 'Back', svg: mi('back'), key: 'Alt+Left', action: back },
      { label: 'Forward', svg: mi('forward'), key: 'Alt+Right', action: forward },
      'sep',
      { label: 'Reopen closed tab', svg: mi('reopen'), key: 'Ctrl+Shift+T', action: reopenClosed },
      { label: 'Restore tabs from last session', svg: mi('reload'), action: restoreLastSession },
      'sep',
      { label: 'Show all history', svg: mi('clock'), key: 'Ctrl+H', action: () => openInternal('liteos://history') },
    ] },
    { label: 'Bookmarks', items: [
      { label: 'Bookmark this tab…', svg: mi('bookmark'), key: 'Ctrl+D', action: () => bookmarkTab(active) },
      { label: 'Show bookmarks bar', key: 'Ctrl+B', action: toggleBar },
      'sep',
      { label: 'Bookmarks', svg: mi('star'), key: 'Ctrl+Shift+O', action: () => openInternal('liteos://bookmarks') },
    ] },
  ]);

  /**
   * The first tab: the address the window was opened with, else the start-up choice in Browser settings (a private
   * window always starts at its new tab page). A link another app opens with newTab (Ctrl+click in a terminal, Code's
   * web app) comes here as a new tab, but never into a private window.
   */
  loadData().then(() => {
    renderBar();
    if (!OS.args.url && !PRIVATE && data.settings.startup === 'restore' && lastSession.length) {
      restoredLast = true;
      lastSession.forEach((x, i) => makeTab(x.url, i > 0));
    } else {
      const first = OS.args.url ? toUrl(OS.args.url) : (!PRIVATE && data.settings.startup === 'home' && data.settings.homepage ? data.settings.homepage : NEWTAB);
      makeTab(first);
    }
    if (!PRIVATE) OS.win.onArgs((a) => { if (a && typeof a.url === 'string' && a.url) makeTab(toUrl(a.url)); });
  });
});
