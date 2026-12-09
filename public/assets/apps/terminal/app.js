/**
 * Terminal
 *
 * A terminal for the files on the user's drive: the LiteOS shell (assets/js/shell/shell.js, shared with Code) in tabs
 * in the title bar, each starting in the home folder (the drive's top, shown as the user's name). Its commands go
 * through the SDK as Files does; nothing typed runs on the server or the device. The history is one list for every
 * tab (Up and Down, Ctrl+R to search it), kept with the text size and the scrollback in /.apps/terminal/. Opened from
 * Files' Open in Terminal it starts a tab in that folder. Each new tab first runs the start-up file,
 * /.apps/terminal/startup.sh, if there is one (aliases and variables, as a .bashrc); File › Edit start-up file makes
 * it and opens it.
 */
LiteOS.ready((OS) => {
  'use strict';

  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
  const esc = (s) => OS.util.escape(s == null ? '' : String(s));
  const ico = (n, s) => OS.icon(n, s || 16);

  const DIR = '/.apps/terminal';
  const HISTORY = DIR + '/history';
  const SETTINGS = DIR + '/settings.json';
  const STARTUP = DIR + '/startup.sh';
  const STARTUP_TEMPLATE = [
    '# Terminal start-up file: each new tab runs these lines first, as if typed.',
    '# Only what they print and their errors show. Lines starting with # are left out.',
    '#',
    '# For example:',
    "# alias ll='ls -1'",
    '# export REPORTS=~/Documents/Reports',
    '',
  ].join('\n');
  const SIZES = [11, 12, 13, 14, 15, 16, 18, 20];
  const SCROLLBACK = [1000, 5000, 10000, 20000];
  const set = { size: 13, scrollback: 5000 };
  const history = [];

  const tabsEl = $('#tabs');
  const body = $('#body');
  const tabs = [];
  let active = null;
  let seq = 0;

  /** The tabs live in the title bar: room for the window buttons, and the empty space drags the window. */
  if (OS.win.controlsWidth) {
    document.body.classList.add('in-shell');
    tabsEl.style.paddingRight = (OS.win.controlsWidth + 8) + 'px';
    OS.win.dragRegion(tabsEl, (t) => t === tabsEl);
  }

  /**
   * Kept on the drive: the history, the text size, the scrollback
   *
   * Read at start, and written back to files in the app's folder under /.apps.
   */
  async function ensureDir() {
    for (const d of ['/.apps', DIR]) { try { await OS.fs.mkdir(d); } catch (e) { /* there */ } }
  }
  async function writeFile(path, text) {
    try { await OS.fs.write(path, text); } catch (e) {
      await ensureDir();
      try { await OS.fs.write(path, text); } catch (e2) { console.warn('Terminal: could not keep', path, e2); }
    }
  }
  async function load() {
    try {
      const r = await OS.fs.read(HISTORY, { track: false });
      String(r.content || '').split('\n').filter(Boolean).slice(-1000).forEach((l) => history.push(l));
    } catch (e) { /* none yet */ }
    try {
      const s = JSON.parse(String((await OS.fs.read(SETTINGS, { track: false })).content || '{}'));
      if (SIZES.includes(s.size)) set.size = s.size;
      if (SCROLLBACK.includes(s.scrollback)) set.scrollback = s.scrollback;
    } catch (e) { /* defaults */ }
  }
  let histTimer = 0;
  const writeHistory = () => writeFile(HISTORY, history.slice(-1000).join('\n') + '\n');
  function saveHistory() { clearTimeout(histTimer); histTimer = setTimeout(() => { histTimer = 0; writeHistory(); }, 800); }

  /** A line not yet written when the window closes or reloads is written then. */
  window.addEventListener('pagehide', () => { if (histTimer) { clearTimeout(histTimer); histTimer = 0; writeHistory(); } });
  function saveSettings() { writeFile(SETTINGS, JSON.stringify(set)); }
  function applySize() { document.documentElement.style.setProperty('--tm-size', set.size + 'px'); }

  /**
   * Tabs: one shell each
   *
   * A tab is named after its folder; the drive's top goes by the user's name.
   */
  const userName = () => (OS.user && (OS.user.username || OS.user.name)) || 'My Drive';
  const nameOf = (cwd) => (!cwd || cwd === '/' ? userName() : cwd.split('/').pop().replace(/^~/, ''));

  /**
   * Other accounts' drives (administrators, when Settings allows it)
   *
   * Inside the shell another account's drive is the folder /~sam (cd ~sam, ls ~sam/Documents); at the SDK it is
   * "user:sam:/..." (OS.fs reads it with owner set and refuses every change). The prompt names whose drive it is, in
   * its own colour.
   */
  const OTHER_DIR = /^\/~([A-Za-z0-9._-]+)(\/.*)?$/;
  const toOs = (p) => {
    const m = OTHER_DIR.exec(String(p));
    if (!m) return p;
    return m[1] === userName() ? m[2] || '/' : 'user:' + m[1] + ':' + (m[2] || '/');
  };
  const fromOs = (e) => {
    const o = e && typeof e.path === 'string' ? OS.fs.otherOf(e.path) : null;
    return o ? Object.assign({}, e, { path: '/~' + o.owner + (o.path === '/' ? '' : o.path) }) : e;
  };
  const many = (r) => (Array.isArray(r) ? r.map(fromOs) : r);
  const FS = {
    /** Another drive's errors (refused, or not found there) are said as they are. */
    stat: (p) => OS.fs.stat(toOs(p)).then(fromOs, (e) => { if (OS.fs.otherOf(toOs(p))) e.keep = true; throw e; }),
    list: (p) => OS.fs.list(toOs(p)).then(many),
    read: (p, opts) => OS.fs.read(toOs(p), opts),
    write: (p, text, opts) => OS.fs.write(toOs(p), text, opts),
    writeBase64: (p, base64, opts) => OS.fs.writeBase64(toOs(p), base64, opts),
    mkdir: (p) => OS.fs.mkdir(toOs(p)),
    rename: (p, name) => OS.fs.rename(toOs(p), name),
    move: (paths, dest) => OS.fs.move([].concat(paths).map(toOs), toOs(dest)).then(many),
    copy: (paths, dest) => OS.fs.copy([].concat(paths).map(toOs), toOs(dest)).then(many),
    remove: (paths) => OS.fs.remove([].concat(paths).map(toOs)),
    readBlob: (p) => OS.fs.readBlob(toOs(p)),
    tree: (p, opts) => OS.fs.tree(toOs(p), opts),
    bundle: (p, files) => OS.fs.bundle(toOs(p), files),
    writeMany: (p, files) => OS.fs.writeMany(toOs(p), files),
    rawUrl: (p, download) => OS.fs.rawUrl(toOs(p), download),
    upload: (dir, files) => OS.fs.upload(toOs(dir), files).then(many),
    usage: () => OS.fs.usage(),
    trash: OS.fs.trash,

    /** A path in here as the SDK knows it (launch hands it to an app). */
    osPath: toOs,
  };
  const mayOpenOthers = () => !!(OS.user && OS.user.can && OS.user.can.otherDrives);
  let owners = null;
  async function ownerNames() {
    if (!mayOpenOthers()) return [];
    if (!owners) { try { owners = await OS.fs.owners(); } catch (e) { owners = []; } }
    return owners.map((u) => u.username);
  }

  /** ~ is your home (the drive's top), ~/x in it; ~sam is Sam's drive, ~sam/x in it. */
  function tilde(word) {
    const m = /^~([A-Za-z0-9._-]*)(\/.*)?$/.exec(word);
    if (!m) return word;
    if (!m[1] || m[1] === userName()) return m[2] || '/';
    return '/~' + m[1] + (m[2] || '');
  }
  function promptOf(cwd) {
    const m = OTHER_DIR.exec(cwd || '/');
    if (m) return m[1] + (m[2] || '');
    return userName() + (cwd && cwd !== '/' ? cwd : '');
  }
  async function usersCommand(args, shell) {
    if (!mayOpenOthers()) {
      shell.print(OS.user && OS.user.can && OS.user.can.admin ? 'Opening other accounts’ files is turned off. Turn it on in Settings › Accounts.' : 'Only an administrator can open other accounts’ files.', 'sys');
      return;
    }
    owners = null;
    let list = [];
    try { list = await OS.fs.owners(); owners = list; } catch (e) { shell.print(e.message, 'err'); return; }
    if (!list.length) { shell.print('There are no other accounts.', 'sys'); return; }
    const w = list.reduce((m, u) => Math.max(m, u.username.length), 0) + 3;
    list.forEach((u) => shell.print(('~' + u.username).padEnd(w) + (u.name || '') + (u.disabled ? ' (disabled)' : ''), 'dir'));
    shell.print('cd ~name opens a drive, read-only. Each opening is logged and the owner is told.', 'sys');
  }
  function newTab(dir) {
    /** A folder in another account's drive (from Files) is /~sam/... in here. */
    const o = dir && OS.fs.otherOf(dir);
    if (o) dir = '/~' + o.owner + (o.path === '/' ? '' : o.path);
    const t = { id: ++seq, cwd: '/' };
    const el = document.createElement('div');
    el.className = 'tm-view';
    el.hidden = true;
    el.innerHTML = '<div class="tm-scroll"><div class="term-log" role="log" aria-label="Output"></div>' +
      '<div class="prompt-row"><span class="prompt">$</span><input type="text" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Command"></div></div>';
    body.appendChild(el);
    t.el = el;
    t.input = $('input', el);

    /**
     * The tab's shell, over the drive and other accounts' drives (FS), with Terminal's own commands in extra.
     *
     * - extra.composer: Composer's downloads go through the server's package relay.
     */
    t.shell = window.LOS_shell.create({
      OS: Object.assign({}, OS, { fs: FS }),
      el,
      name: 'Tab ' + t.id,
      out: $('.term-log', el),
      input: t.input,
      prompt: $('.prompt', el),
      scroller: $('.tm-scroll', el),
      root: () => '/',

      /** The drive's top is shown as the user's name: sam $, sam/Documents $; another's as theirs, alex/Documents $. */
      rootLabel: () => userName(),
      promptLabel: promptOf,
      tilde,
      tildeNames: ownerNames,
      env: { USER: userName() },
      onExit: () => closeTab(t),
      extra: {
        users: { help: ['users', 'List the accounts whose files you may open (administrators)'], fn: usersCommand },
        python: window.LOS_pythonCommand({
          OS: Object.assign({}, OS, { fs: FS }),
          input: t.input,
          prompt: $('.prompt', el),
          out: $('.term-log', el),
          scroller: $('.tm-scroll', el),
          resolve: (arg, sh) => window.LOS_shell.normalize(arg.startsWith('/') ? arg : (sh.cwd === '/' ? '/' : sh.cwd + '/') + arg),
        }),
        php: window.LOS_phpCommand({
          OS: Object.assign({}, OS, { fs: FS }),
          resolve: (arg, sh) => window.LOS_shell.normalize(arg.startsWith('/') ? arg : (sh.cwd === '/' ? '/' : sh.cwd + '/') + arg),
        }),
        composer: window.LOS_composerCommand({
          OS: Object.assign({}, OS, { fs: FS }),
          resolve: (arg, sh) => window.LOS_shell.normalize(arg.startsWith('/') ? arg : (sh.cwd === '/' ? '/' : sh.cwd + '/') + arg),
        }),
      },
      outside: 'That’s outside your drive: ',
      noRoot: 'Your drive isn’t available.',
      history,
      remember: saveHistory,
      maxLog: () => set.scrollback,
      helpText: { 'open <file>': 'Open a file in its app' },
      open: (p) => OS.openFile(toOs(p)),
      confirm: (o) => OS.dialog.confirm(o),
      onCwd: (cwd) => {
        t.cwd = cwd;
        const ps = $('.prompt', el);
        if (OTHER_DIR.test(cwd)) ps.dataset.tone = 'other'; else delete ps.dataset.tone;
        paintTabs();
      },
      onSearch: () => openSearch(),
    });
    t.shell.refresh();

    /** The tab goes to its folder first, then runs the start-up file (read afresh, so changes reach the next tab). */
    const there = dir && dir !== '/' ? t.shell.chdir(dir).then((ok) => { if (!ok) t.shell.print('“' + dir + '” isn’t there any more; this tab starts in your home folder.', 'sys', true); }) : Promise.resolve();
    there.then(() => OS.fs.read(STARTUP, { track: false })).then((r) => t.shell.runQuiet(String(r.content || ''), 'startup.sh'), () => { /* no start-up file */ });
    el.addEventListener('mouseup', () => { if (!String(window.getSelection() || '')) t.input.focus({ preventScroll: true }); });
    tabs.push(t);
    show(t);
    return t;
  }
  function show(t) {
    active = t;
    tabs.forEach((x) => { x.el.hidden = x !== t; });
    paintTabs();
    closeSearch(false);
    t.input.focus({ preventScroll: true });
    const sc = $('.tm-scroll', t.el);
    sc.scrollTop = sc.scrollHeight;
  }
  function closeTab(t) {
    const i = tabs.indexOf(t);
    if (i < 0) return;
    t.shell.cancel();
    tabs.splice(i, 1);
    t.el.remove();
    if (!tabs.length) { OS.win.close(); return; }
    if (active === t) show(tabs[Math.min(i, tabs.length - 1)]); else paintTabs();
  }
  function paintTabs() {
    tabsEl.innerHTML = tabs.map((t) => '<div class="tm-tab' + (t === active ? ' on' : '') + '" role="tab" aria-selected="' + (t === active) + '" data-tab="' + t.id + '" title="' + esc(t.cwd) + '">' +
      '<span class="tm-tab-ico">' + ico('terminal', 14) + '</span><span class="tm-tab-t">' + esc(nameOf(t.cwd)) + '</span>' +
      (tabs.length > 1 ? '<button type="button" class="tm-tab-x" data-close="' + t.id + '" aria-label="Close tab" title="Close tab">' + ico('x', 12) + '</button>' : '') + '</div>').join('') +
      '<button type="button" class="icon-btn tm-new" id="newTab" aria-label="New tab" title="New tab (Ctrl+Shift+T)">' + ico('plus', 15) + '</button>';
    if (active) OS.win.setTitle(nameOf(active.cwd) + ' - Terminal');
  }
  tabsEl.addEventListener('click', (e) => {
    const x = e.target.closest('[data-close]');
    if (x) { closeTab(tabs.find((t) => t.id === +x.dataset.close)); return; }
    if (e.target.closest('#newTab')) { newTab(active ? active.cwd : '/'); return; }
    const tab = e.target.closest('[data-tab]');
    if (tab) show(tabs.find((t) => t.id === +tab.dataset.tab));
  });
  tabsEl.addEventListener('auxclick', (e) => { const tab = e.target.closest('[data-tab]'); if (tab && e.button === 1) closeTab(tabs.find((t) => t.id === +tab.dataset.tab)); });

  /**
   * Ctrl+R: the history searched from the latest back, in a strip at the bottom
   *
   * Ctrl+R again steps older; Enter runs the match, an arrow or Tab edits it.
   */
  const strip = $('#search');
  const sIn = $('#searchInput');
  const sHit = $('#searchHit');
  let sFrom = -1;
  let sMatch = -1;
  function openSearch() {
    strip.hidden = false;
    sIn.value = active ? active.input.value : '';
    sFrom = history.length;
    findHit(false);
    sIn.focus();
    sIn.select();
  }
  function closeSearch(focus) {
    if (strip.hidden) return;
    strip.hidden = true;
    sMatch = -1;
    if (focus !== false && active) active.input.focus();
  }

  /** The latest line before sFrom holding what's typed (older: the one before the match shown). */
  function findHit(older) {
    const q = sIn.value;
    let from = older && sMatch >= 0 ? sMatch : sFrom;
    sMatch = -1;
    for (let i = from - 1; i >= 0; i--) if (!q || history[i].toLowerCase().includes(q.toLowerCase())) { sMatch = i; break; }
    if (sMatch < 0) { sHit.innerHTML = '<span class="tm-none">' + (q ? 'Nothing in the history has “' + esc(q) + '”' : 'The history is empty') + '</span>'; return; }
    const line = history[sMatch];
    const at = q ? line.toLowerCase().indexOf(q.toLowerCase()) : -1;
    sHit.innerHTML = at < 0 ? esc(line) : esc(line.slice(0, at)) + '<mark>' + esc(line.slice(at, at + q.length)) + '</mark>' + esc(line.slice(at + q.length));
  }
  sIn.addEventListener('input', () => { sFrom = history.length; findHit(false); });
  sIn.addEventListener('keydown', (e) => {
    if (e.key === 'r' && e.ctrlKey) { e.preventDefault(); findHit(true); }
    else if (e.key === 'Escape' || (e.key === 'c' && e.ctrlKey) || (e.key === 'g' && e.ctrlKey)) { e.preventDefault(); closeSearch(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const line = sMatch >= 0 ? history[sMatch] : '';
      closeSearch();
      if (line && active) { active.shell.setInput(''); active.shell.run(line, true); }
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Tab') {
      e.preventDefault();
      const line = sMatch >= 0 ? history[sMatch] : sIn.value;
      closeSearch();
      if (active) active.shell.setInput(line);
    }
  });

  /**
   * Copy and paste, text size, scrollback, menus and keys
   *
   * One-line paste, the start-up file, the File, Edit and View menus, the keys.
   */
  function copySelection() {
    const s = String(window.getSelection() || '') || (active && active.input.value.slice(active.input.selectionStart, active.input.selectionEnd));
    if (s) navigator.clipboard.writeText(s).catch(() => OS.notify('The clipboard couldn’t be reached.', { type: 'error', title: 'Couldn’t copy' }));
  }
  async function paste() {
    if (!active) return;
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch (e) { OS.notify('The browser didn’t let Terminal read the clipboard. Use Ctrl+V in the line.', { title: 'Couldn’t paste' }); return; }
    const one = text.replace(/\r?\n+$/, '').split(/\r?\n/)[0];
    const inp = active.input;
    const a = inp.selectionStart, z = inp.selectionEnd;
    inp.value = inp.value.slice(0, a) + one + inp.value.slice(z);
    inp.setSelectionRange(a + one.length, a + one.length);
    inp.focus();
  }
  function textSize(d) {
    const i = SIZES.indexOf(set.size);
    set.size = d === 0 ? 13 : SIZES[Math.max(0, Math.min(SIZES.length - 1, i + d))];
    applySize();
    saveSettings();
    setMenus();
  }
  function scrollback(n) { set.scrollback = n; saveSettings(); setMenus(); }

  /** The start-up file, made with a few commented examples the first time, opened in its app. */
  async function editStartup() {
    try { await OS.fs.stat(STARTUP); } catch (e) {
      await ensureDir();
      try { await OS.fs.write(STARTUP, STARTUP_TEMPLATE, { overwrite: false }); } catch (e2) { OS.notify(e2.message, { type: 'error', title: 'Couldn’t make the start-up file' }); return; }
    }
    try { await OS.openFile(STARTUP); } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t open the start-up file' }); }
  }
  function setMenus() {
    if (!OS.win.setMenus) return;
    OS.win.setMenus([
      { label: 'File', items: [
        { label: 'New tab', key: 'Ctrl+Shift+T', icon: 'plus', action: () => newTab(active ? active.cwd : '/') },
        { label: 'Close tab', key: 'Ctrl+Shift+W', action: () => active && closeTab(active) },
        'sep',
        { label: 'Edit start-up file…', action: editStartup },
      ] },
      { label: 'Edit', items: [
        { label: 'Copy', key: 'Ctrl+Shift+C', icon: 'copy', action: copySelection },
        { label: 'Paste', key: 'Ctrl+Shift+V', icon: 'paste', action: paste },
        'sep',
        { label: 'Search the history…', key: 'Ctrl+R', icon: 'search', action: openSearch },
        { label: 'Stop the command', key: 'Ctrl+C', icon: 'stop', action: () => active && active.shell.cancel() },
        { label: 'Clear', key: 'Ctrl+L', action: () => active && active.shell.clear() },
      ] },
      { label: 'View', items: [
        { label: 'Bigger text', key: 'Ctrl+=', icon: 'plus', action: () => textSize(1) },
        { label: 'Smaller text', key: 'Ctrl+-', icon: 'minus', action: () => textSize(-1) },
        { label: 'Normal size', key: 'Ctrl+0', action: () => textSize(0) },
        'sep',
        { label: 'Scrollback', items: SCROLLBACK.map((n) => ({ label: n.toLocaleString() + ' lines', checked: set.scrollback === n, action: () => scrollback(n) })) },
      ] },
    ]);
  }

  /**
   * The window's keys: tabs, copy and paste, text size, and Ctrl+L, which clears the tab from anywhere in the window,
   * not only from its line (else the browser takes it for its address bar).
   */
  document.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (e.ctrlKey && e.shiftKey && k === 't') { e.preventDefault(); newTab(active ? active.cwd : '/'); }
    else if (e.ctrlKey && e.shiftKey && k === 'w') { e.preventDefault(); if (active) closeTab(active); }
    else if (e.ctrlKey && e.shiftKey && k === 'c') { e.preventDefault(); copySelection(); }
    else if (e.ctrlKey && e.shiftKey && k === 'v') { e.preventDefault(); paste(); }
    else if (e.ctrlKey && !e.shiftKey && (k === '=' || k === '+')) { e.preventDefault(); textSize(1); }
    else if (e.ctrlKey && !e.shiftKey && k === '-') { e.preventDefault(); textSize(-1); }
    else if (e.ctrlKey && !e.shiftKey && k === '0') { e.preventDefault(); textSize(0); }
    else if (e.ctrlKey && !e.shiftKey && !e.altKey && k === 'l' && !e.defaultPrevented && e.target !== sIn) { e.preventDefault(); if (active) active.shell.clear(); }
    else if (e.ctrlKey && k === 'tab' && tabs.length > 1) { e.preventDefault(); const i = tabs.indexOf(active); show(tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length]); }
  });

  /**
   * Starting: the tabs open before a restart, or one in the folder asked for
   *
   * Brings back up to 12 tabs by folder, else opens one where the app was sent.
   */
  OS.win.keepState(() => ({ tabs: tabs.map((t) => t.cwd), at: tabs.indexOf(active) }));
  const isDir = (a) => a && typeof a.path === 'string' && (a.path.startsWith('/') || !!OS.fs.otherOf(a.path));
  OS.win.onArgs((a) => { if (isDir(a)) newTab(a.path); });
  load().then(() => {
    applySize();
    setMenus();
    const back = OS.win.restored;
    if (back && Array.isArray(back.tabs) && back.tabs.length) {
      back.tabs.slice(0, 12).forEach((d) => newTab(typeof d === 'string' ? d : '/'));
      if (tabs[back.at]) show(tabs[back.at]);
    } else newTab(isDir(OS.args) ? OS.args.path : '/');
  });
  applySize();
});
