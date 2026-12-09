/**
 * Store
 *
 * Where store apps, and the runtimes, models and tools apps use (components), come from. An administrator approves an
 * app onto this server (App\Support\Packages); administrators and standard accounts then install it for themselves,
 * and Local accounts and the guest see the ones chosen for them. Everyone sees the components their apps use
 * (App\Support\Components) and downloads them onto this device with OS.components; the download runs in the desktop,
 * so it carries on when this window closes. Administrators also see everything the store offers, approve, update or
 * remove it, set the store's address, and under Installed › System apps switch LiteOS's built-in apps off or on for
 * every account (system setting disabledApps).
 *
 * A component's job (runtime.python) shows as one item with its builds (Python core, Python full) on its page: several
 * may be approved, one is the default, and each account uses the build it chose (components.choose). A device keeps one
 * build per job.
 *
 * Opened with { page: 'home' | 'apps' | 'components' | 'device' (Installed, also 'installed') | 'settings' },
 * { component: <name, for its job's page, or a build's id> } or { app: <store app id> }.
 */
LiteOS.ready(async (OS) => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = OS.util.escape;
  const ico = (n, s) => OS.icon(n, s || 18);
  const size = (n) => OS.util.formatSize(n || 0);
  const admin = !!(OS.user && OS.user.role === 'admin');
  const JOBS = { 'runtime.python': 'Python', 'runtime.php': 'PHP', 'model.background-removal': 'Background removal' };
  const job = (p) => JOBS[p] || p;

  const SECTIONS = [
    { id: 'home', label: 'Home', icon: 'home' },
    { id: 'apps', label: 'Apps', icon: 'apps' },
    { id: 'components', label: 'Components', icon: 'package' },
    { id: 'device', label: 'Installed', icon: 'download' },
  ];
  if (admin) SECTIONS.push({ id: 'settings', label: 'Settings', icon: 'settings', bottom: true });

  const st = { dl: {}, approving: null, section: 'home', detail: null, query: '', catalog: null, catalogError: null, store: null, device: [], infos: {}, busy: null, system: null,
    storeApps: [], mayInstall: false, adminApps: null, builds: [], from: null };

  /**
   * Title bar (chrome: custom)
   *
   * The icon, the search box and the drag area; going back by key or mouse.
   */
  (function titleBar() {
    const img = OS.sysIcon ? OS.sysIcon('app.store') : null;
    if (img) $('#tbIcon').innerHTML = '<img src="' + esc(img) + '" alt="" width="16" height="16" draggable="false">';
    $('#tbControls').style.width = (OS.win.controlsWidth || 0) + 'px';
    $('#searchIco').outerHTML = ico('search', 14);
    OS.win.dragRegion($('#titlebar'), (t) => !t.closest('button, input, label'));
  })();
  $('#search').addEventListener('input', (e) => { st.query = e.target.value.trim().toLowerCase(); st.detail = null; render(); });
  $('#search').addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.target.value = ''; st.query = ''; render(); } });

  /** A page has no Back button: the rail goes back, and so do Alt+Left, Escape and the mouse's back button. */
  const leave = () => { if (!st.detail) return false; st.detail = st.from && st.from !== st.detail ? st.from : null; st.from = null; render(); return true; };
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.target.closest('input, textarea')) return;
    if (((e.altKey && e.key === 'ArrowLeft') || (e.key === 'Escape' && !document.querySelector('.menu'))) && leave()) e.preventDefault();
  });
  document.addEventListener('mouseup', (e) => { if (e.button === 3 && leave()) e.preventDefault(); });

  /**
   * Data
   *
   * Approved components this account's apps use (the page's LOS_CONFIG).
   */
  const mine = () => (window.LOS_CONFIG && window.LOS_CONFIG.components) || [];

  /**
   * Every build to show, one per id: the store's catalog (administrators) merged with the approved builds the account
   * may use (components.builds). Each: { id, provides, name, summary, description, author, icon, version (approved),
   * latest (in the store), size, memory, licence, apps, approved, usable, inUse (the account's build for its job),
   * default }.
   */
  function items() {
    const out = new Map();
    (st.catalog || []).forEach((c) => out.set(c.id, {
      id: c.id, provides: c.provides, name: c.name, summary: c.summary, description: c.description, author: c.author, icon: c.icon,
      version: c.approved, latest: c.latest, size: c.size, unpacked: c.unpacked, memory: c.memory, licence: c.licence, apps: [], approved: !!c.approved,
      previous: c.previous || null, sdkOk: c.sdkOk !== false, default: !!c.default,
    }));
    st.builds.forEach((c) => out.set(c.id, Object.assign(out.get(c.id) || {}, {
      id: c.id, provides: c.provides, name: c.name, summary: c.summary, description: (out.get(c.id) || {}).description || c.description, author: c.author, icon: c.icon || (out.get(c.id) || {}).icon,
      version: c.version, size: c.size, unpacked: c.size, memory: c.memory, licence: c.licence, apps: c.apps || [], approved: true, usable: true,
      inUse: !!c.inUse, default: !!c.default, previous: c.previous || (out.get(c.id) || {}).previous || null,
    })));
    return [...out.values()];
  }

  /**
   * The jobs, one item per name: { provides, name, builds, use } with use the build this account uses (or, for an
   * administrator with none approved yet, the first the store offers).
   */
  function jobs() {
    const by = new Map();
    items().forEach((it) => { if (!by.has(it.provides)) by.set(it.provides, []); by.get(it.provides).push(it); });
    return [...by.entries()].map(([provides, builds]) => ({
      provides, name: job(provides), builds,
      use: builds.find((b) => b.inUse) || builds.find((b) => b.default) || builds.find((b) => b.approved) || builds[0],
    })).sort((a, b) => a.name.localeCompare(b.name));
  }
  const jobOf = (provides) => jobs().find((j) => j.provides === provides) || null;

  /**
   * What this device has of an item: { onDevice, update, downloading } (only for approved components the account may
   * use). An install started here reports its bytes as they come (st.dl), sooner than the desktop is asked again.
   */
  const dev = (it) => {
    const info = it.usable && st.infos[it.provides];
    const d = (info && info.id === it.id && info) || {};
    const live = it.inUse && st.dl[it.provides];
    return live ? Object.assign({}, d, { downloading: live }) : d;
  };
  const mbOf = (n) => (n >= 1048576 ? (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  function progressLine(p, verb) {
    const v = p.total ? Math.floor((p.loaded / p.total) * 100) : 0;
    return '<span class="so-progress-box"><span class="so-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + v + '"><span style="width:' + v + '%"></span></span>' +
      '<span class="so-note">' + esc(verb) + ' ' + v + '%' + (p.total ? ' (' + mbOf(p.loaded) + ' of ' + mbOf(p.total) + ')' : '') + '</span></span>';
  }
  const onDevice = (it) => st.device.find((d) => d.id === it.id) || null;

  /**
   * The components this account's apps may use, asked of the server, so one approved after this window opened shows
   * here (with Install) without reloading. The page's LOS_CONFIG is brought up to date too, since the SDK hands the
   * desktop its record from there.
   */
  async function loadMine() {
    try {
      const list = await OS.api('components.mine', undefined, {});
      if (Array.isArray(list) && window.LOS_CONFIG) window.LOS_CONFIG.components = list;
    } catch (e) { /* keep what the page came with */ }
  }

  /** Every approved build this account may use, with the one it uses for each job. */
  async function loadBuilds() {
    try { st.builds = await OS.api('components.builds', undefined, {}) || []; } catch (e) { /* keep what was shown */ }
  }
  async function loadDevice() {
    st.device = await OS.components.device().catch(() => []);
    const infos = {};
    await Promise.all(mine().map(async (c) => { infos[c.provides] = await OS.components.info(c.provides).catch(() => null) || {}; }));
    st.infos = infos;
  }

  /** The built-in apps and which are switched off (administrators: system.get). */
  async function loadSystem() {
    if (!admin) return;
    try { st.system = await OS.api('system.get', undefined, {}); } catch (e) { st.system = null; }
  }

  /** The store apps on this server, with whether this account has each and whether it installs apps itself. */
  async function loadStoreApps() {
    try {
      const r = await OS.api('store.apps', undefined, {});
      st.storeApps = r.apps || []; st.mayInstall = !!r.mayInstall;
    } catch (e) { /* keep what was shown */ }
  }

  /** The store's apps with what is approved of each (administrators). */
  async function loadAdminApps(fresh) {
    if (!admin) return;
    try { st.adminApps = (await OS.api('store.catalog', undefined, fresh ? { fresh: '1' } : {})).apps || []; } catch (e) { /* the components' catalog says why */ }
  }

  /** Tells the desktop the account's apps changed, so its launcher, taskbar and Open with follow without a reload. */
  async function refreshDesktop() {
    try { if (window.parent !== window && window.parent.LiteOSHost) await window.parent.LiteOSHost.refreshApps(); } catch (e) { /* not in the desktop */ }
  }
  async function loadCatalog(fresh) {
    if (!admin) return;
    try {
      const r = await OS.api('components.catalog', undefined, fresh ? { fresh: '1' } : {});
      st.catalog = r.components; st.catalogError = r.error; st.store = r.store;
    } catch (e) { st.catalogError = e.message; }
  }

  /**
   * Pieces
   *
   * The store apps to show, one per id: the store's catalog (administrators) merged with the ones on this server.
   * Each: { id, name, summary, description, author, category, icon, version (approved), latest (in the store), size,
   * permissions, folders, approved, onServer, installed (in this account's apps), off, installs }. A Local account or
   * the guest sees only the ones chosen for it, and only an administrator sees one switched off.
   */
  function storeApps() {
    const out = new Map();
    (st.adminApps || []).forEach((a) => out.set(a.id, {
      id: a.id, name: a.name, summary: a.summary, description: a.description, author: a.author, category: a.category, icon: a.icon, version: a.approved,
      latest: a.latest, size: a.size, permissions: a.permissions || [], folders: a.folders || [], approved: !!a.approved, installs: a.installs || 0,
      previous: a.previous || null, sdkOk: a.sdkOk !== false, changes: a.changes || null,
    }));
    st.storeApps.forEach((a) => {
      const c = out.get(a.id) || {};
      out.set(a.id, Object.assign(c, {
        id: a.id, name: a.name, summary: a.summary, description: a.description || c.description, author: a.author, category: a.category, icon: a.icon || c.icon,
        version: a.version, permissions: a.permissions || [], folders: a.folders || [], approved: true, onServer: true, installed: a.installed, off: a.off,
      }));
    });
    return [...out.values()].filter((a) => admin || (!a.off && (st.mayInstall || a.installed)));
  }
  const storeMatches = (a) => !st.query || [a.name, a.summary, a.author, a.category].some((t) => t && String(t).toLowerCase().includes(st.query));

  /** What a store app may use, in words ([icon, words]); the whole drive is flagged. */
  const PERMS = {
    'files.pick': ['file', 'Files you choose to open or save'], 'files.folder': ['folder', 'Its own folders in your drive'],
    'files.drive': ['storage', 'Everything in your drive'], 'net.fetch': ['globe', 'The internet'], 'media.stream': ['camera', 'Your camera and microphone'],
    clipboard: ['paste', 'Your clipboard'],
  };

  /** A store app's pill: where it stands for this account, or what an administrator still has to do. */
  function storePill(a) {
    if (st.busy === 'app:' + a.id) return [st.approving && st.approving.stage === 'download' ? 'Approving ' + pct(st.approving) + '%' : 'Approving…', ''];
    if (a.off) return ['Switched off', ''];
    if (admin && newer(a)) return ['Update', 'get'];
    if (a.installed) return ['Installed', 'ok'];
    if (a.onServer && st.mayInstall) return ['Install', 'get'];
    if (admin && !a.approved) return ['Not approved', ''];
    return ['', ''];
  }
  const storeSub = (a) => [a.category || 'App', a.author].filter(Boolean).join(' · ');
  const storeTile = (a) => { const [pill, pillCls] = storePill(a); return tile({ name: a.name, sub: storeSub(a), img: a.icon, pill, pillCls, attrs: ' role="button" tabindex="0" data-open="app:' + esc(a.id) + '"' }); };
  const storeCard = (a) => { const [pill, pillCls] = storePill(a); return wide({ name: a.name, sub: a.summary || a.category || 'App', meta: a.size ? size(a.size) : a.version || '', by: a.author || a.category || '', img: a.icon, pill, pillCls, attrs: ' role="button" tabindex="0" data-open="app:' + esc(a.id) + '"' }); };

  /** Installed › System apps (administrators): LiteOS's own apps, each switched on or off for every account. */
  function systemApps() {
    const x = st.system;
    const own = x && x.apps ? x.apps.filter((a) => !a.sandbox) : null;
    let html = sec('System apps', 'LiteOS’s own apps. A switched-off app is gone for every account: the launcher, the taskbar, Open with and the files it opens. Windows already open stay until they close, and files made with it are kept.',
      own ? own.length + ' apps' : '');
    if (!own) return html + '<div class="so-empty">Loading…</div>';
    const off = x.disabledApps || [];
    return html + '<div class="so-rows">' + own.map((a) => {
      const on = a.system || !off.includes(a.id);
      return '<div class="so-row"><span class="so-ic"><img src="' + esc(a.img) + '" alt="" draggable="false"></span><span class="so-row-tx"><b>' + esc(a.name) + '</b>' +
        '<small>' + (a.system ? 'Part of LiteOS, always on' : on ? 'On for everyone' : 'Switched off for everyone') + '</small></span>' +
        '<span class="so-acts"><span class="so-tog">' + (on ? 'On' : 'Off') + '</span><button type="button" class="switch" role="switch" aria-checked="' + on + '" data-app-off="' + esc(a.id) + '" aria-label="' + esc(a.name) + '"' + (a.system ? ' disabled' : '') + '></button></span></div>';
    }).join('') + '</div>';
  }
  function icon(it, px) {
    return '<span class="so-ic">' + (it.icon ? '<img src="' + esc(it.icon) + '" alt="" draggable="false">' : ico('apps', px || 40)) + '</span>';
  }
  const pct = (d) => (d.total ? Math.floor((d.loaded / d.total) * 100) : 0);

  /** The size of a component: what this device downloads, or the store's package size before it is approved. */
  const compSize = (it) => (it.unpacked || it.size ? size(it.unpacked || it.size) : '');

  /**
   * A tile, as in the Windows Store: the icon large on a backdrop tinted from the icon's own colours (tint()), the name
   * under it, a line about it, and a small pill at the bottom right with its state or action. o: { name, sub, img,
   * pill, pillCls, attrs, off }.
   */
  function tile(o) {
    return '<div class="so-tile' + (o.off ? ' off' : '') + '"' + (o.attrs || '') + ' aria-label="' + esc(o.name) + '">' +
      '<span class="so-tile-art"' + (o.img ? ' data-tint="' + esc(o.img) + '"' : '') + '>' +
      (o.img ? '<img src="' + esc(o.img) + '" alt="" draggable="false">' : ico('apps', 56)) + '</span>' +
      '<span class="so-tile-tx"><b>' + esc(o.name) + '</b>' + (o.sub ? '<small>' + esc(o.sub) + '</small>' : '') + '</span>' +
      (o.pill ? '<span class="so-pill' + (o.pillCls ? ' ' + o.pillCls : '') + '">' + esc(o.pill) + '</span>' : '') + '</div>';
  }
  const newer = (it) => !!(it.approved && it.latest && it.version && it.latest !== it.version);
  function compPill(it) {
    const d = dev(it);
    if (st.busy === it.id) return [st.approving && st.approving.stage === 'download' ? 'Approving ' + pct(st.approving) + '%' : 'Approving…', ''];
    if (d.downloading) return ['Installing ' + pct(d.downloading) + '%', 'get'];
    if (d.onDevice && d.update) return ['Update', 'get'];
    if (d.onDevice) return ['Installed', 'ok'];
    if (it.usable && it.inUse) return ['Install', 'get'];
    if (it.usable && !admin) return ['Available', ''];
    if (admin && !it.approved) return ['Not approved', ''];
    if (admin && newer(it)) return ['Update', 'get'];
    if (admin && it.approved) return ['Approved', 'ok'];
    return ['', ''];
  }

  /** A job's tile and card: its name (Python), the build this account uses and how many there are, and its pill. */
  const jobSub = (j) => [j.use && j.use.approved ? j.use.name : '', count(j.builds.length, 'build')].filter(Boolean).join(' · ');
  function jobTile(j) {
    const [pill, pillCls] = j.use ? compPill(j.use) : ['', ''];
    return tile({ name: j.name, sub: jobSub(j), img: j.use && j.use.icon, pill, pillCls, attrs: ' role="button" tabindex="0" data-open="job:' + esc(j.provides) + '"' });
  }
  function jobCard(j) {
    const [pill, pillCls] = j.use ? compPill(j.use) : ['', ''];
    return wide({ name: j.name, sub: (j.use && j.use.summary) || '', meta: count(j.builds.length, 'build'), by: j.use && j.use.approved ? j.use.name : '', img: j.use && j.use.icon, pill, pillCls,
      attrs: ' role="button" tabindex="0" data-open="job:' + esc(j.provides) + '"' });
  }
  function appTile(a, off) {
    return tile({ name: a.name, sub: appLine(a), img: a.img,
      pill: off ? 'Switched off' : 'Open', off, attrs: off ? '' : ' role="button" tabindex="0" data-launch="' + esc(a.id) + '"' });
  }
  const tiles = (html) => '<div class="so-tiles">' + html + '</div>';

  /**
   * A shelf: a row of tiles that scrolls sideways, its title leading to its section (go) and arrows at the right when
   * it holds more than fits.
   */
  function shelf(title, inner, go, sub) {
    return '<section class="so-shelf"><div class="so-shelf-hd">' +
      (go ? '<button type="button" class="so-shelf-title" data-sec="' + go + '">' + esc(title) + ico('forward', 16) + '</button>' : '<h2 class="so-shelf-title">' + esc(title) + '</h2>') +
      '<span class="spacer"></span><button type="button" class="icon-btn so-shelf-nav" data-shelf="-1" title="Back" aria-label="Scroll ' + esc(title) + ' back">' + ico('back', 14) + '</button>' +
      '<button type="button" class="icon-btn so-shelf-nav" data-shelf="1" title="More" aria-label="Scroll ' + esc(title) + ' on">' + ico('forward', 14) + '</button></div>' +
      (sub ? '<p class="so-shelf-sub">' + esc(sub) + '</p>' : '') + '<div class="so-shelf-row">' + inner + '</div></section>';
  }

  /**
   * A row, as in Code's Extensions list: the icon at the left; the name with a fact at the right (meta: its size or
   * version); a line about it; and under that who made it, with the pill at the right. In columns (.so-wides), for
   * groups with many items (Utilities). o as for tile(), plus meta and by.
   */
  function wide(o) {
    return '<div class="so-wide' + (o.off ? ' off' : '') + '"' + (o.attrs || '') + ' aria-label="' + esc(o.name) + '">' +
      '<span class="so-wide-ic">' + (o.img ? '<img src="' + esc(o.img) + '" alt="" draggable="false">' : ico('apps', 32)) + '</span>' +
      '<span class="so-wide-tx"><span class="so-wide-top"><b>' + esc(o.name) + '</b>' + (o.meta ? '<span class="so-wide-meta">' + esc(o.meta) + '</span>' : '') + '</span>' +
      '<small class="so-wide-desc">' + esc(o.sub || '') + '</small>' +
      '<span class="so-wide-foot"><span class="so-wide-by">' + esc(o.by || '') + '</span>' +
      (o.pill ? '<span class="so-pill' + (o.pillCls ? ' ' + o.pillCls : '') + '">' + esc(o.pill) + '</span>' : '') + '</span></span></div>';
  }
  const appCardOf = (a, off) => wide({ name: a.name, sub: a.summary || appLine(a), by: a.author || 'LiteOS', img: a.img, pill: off ? 'Switched off' : 'Open', off,
    attrs: off ? '' : ' role="button" tabindex="0" data-launch="' + esc(a.id) + '"' });
  const compCardOf = (it) => { const [pill, pillCls] = compPill(it); return wide({ name: it.name, sub: it.summary || job(it.provides), meta: compSize(it), by: it.author || job(it.provides), img: it.icon, pill, pillCls, attrs: ' role="button" tabindex="0" data-open="' + esc(it.id) + '"' }); };
  function wides(title, cards, go, sub, meta) {
    return '<section class="so-group">' + head(title, go, sub, meta) + '<div class="so-wides">' + cards + '</div></section>';
  }

  /**
   * A spotlight: a panel on the colours of its first item, with its title, a line and See all at the left, and its
   * tiles in one row at the right that scrolls sideways (Office apps, a job's builds). While the tiles don't all fit,
   * the row goes round without end (loop()), both arrows show and its edges fade (edges()).
   */
  function spotlight(title, sub, tilesHtml, go, tintFrom, more) {
    return '<section class="so-spot"' + (tintFrom ? ' data-tint="' + esc(tintFrom) + '"' : '') + '><div class="so-spot-tx"><h2>' + esc(title) + '</h2>' +
      (sub ? '<p>' + esc(sub) + '</p>' : '') + (go ? '<button type="button" class="btn" data-sec="' + go + '">' + esc(more || 'See all') + '</button>' : '') + '</div>' +
      '<div class="so-spot-box"><div class="so-spot-row">' + tilesHtml + '</div>' +
      '<button type="button" class="icon-btn so-spot-nav" data-shelf="-1" title="Back" aria-label="Scroll ' + esc(title) + ' back">' + ico('back', 16) + '</button>' +
      '<button type="button" class="icon-btn so-spot-nav" data-shelf="1" title="More" aria-label="Scroll ' + esc(title) + ' on">' + ico('forward', 16) + '</button></div></section>';
  }

  /** Marks whether a spotlight's row scrolls (its arrows show) and which edges have more tiles past them (they fade). */
  function edges(box) {
    const row = box.querySelector('.so-spot-row');
    box.classList.toggle('scrolls', row.scrollWidth > row.clientWidth + 2);
    box.classList.toggle('more-before', row.scrollLeft > 2);
    box.classList.toggle('more-after', row.scrollLeft + row.clientWidth < row.scrollWidth - 2);
  }

  /** A group's heading: its title (leading to its section when go is set), a line under it, a count at the right. */
  function head(title, go, sub, meta) {
    return '<div class="so-shelf-hd">' + (go ? '<button type="button" class="so-shelf-title" data-sec="' + go + '">' + esc(title) + ico('forward', 16) + '</button>' : '<h2 class="so-shelf-title">' + esc(title) + '</h2>') +
      '<span class="spacer"></span>' + (meta ? '<span class="so-sec-meta">' + esc(meta) + '</span>' : '') + '</div>' + (sub ? '<p class="so-shelf-sub">' + esc(sub) + '</p>' : '');
  }

  const appLine = (a) => (a.system ? 'Part of LiteOS' : a.category || (a.exts && a.exts.length ? 'Opens ' + a.exts.length + ' kinds of file' : 'Built in'));

  /**
   * The apps grouped by their manifest's category, for Home and Apps.
   *
   * - office: the office apps only, for Home's spotlight (the rest of Productivity shows under Apps).
   */
  function appGroups() {
    const list = (window.LOS_APPS || []).filter((a) => a.id !== 'store' && !a.sandbox);
    const by = (cats) => list.filter((a) => cats.includes(a.category));
    const known = ['Productivity', 'Media', 'Creativity', 'Internet', 'Developer', 'Utilities', 'System'];
    const office = ['documents', 'sheets', 'slides', 'database', 'pdf'];
    return {
      work: by(['Productivity']),
      office: list.filter((a) => office.includes(a.id)),
      create: by(['Media', 'Creativity', 'Internet', 'Developer']),
      tools: by(['Utilities']).concat(list.filter((a) => !known.includes(a.category))),
      system: by(['System']),
    };
  }

  /**
   * The colour of an icon, for its tile's backdrop: the average of its strong pixels, drawn small on a canvas. Kept per
   * address. Falls back to grey when the picture can't be read.
   */
  const TINTS = new Map();
  function tint(url) {
    if (TINTS.has(url)) return TINTS.get(url);
    const p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = c.height = 24;
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(img, 0, 0, 24, 24);
          const px = g.getImageData(0, 0, 24, 24).data;

          /** pixels sorted into 12 hues, weighted by how strong they are; the strongest hue's average wins */
          const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
          for (let i = 0; i < px.length; i += 4) {
            const [R, G, B, A] = [px[i], px[i + 1], px[i + 2], px[i + 3]];
            if (A < 160) continue;
            const max = Math.max(R, G, B); const min = Math.min(R, G, B);
            const chroma = max - min;
            if (chroma < 40 || max < 50) continue;
            let h = max === R ? ((G - B) / chroma) % 6 : max === G ? (B - R) / chroma + 2 : (R - G) / chroma + 4;
            h = ((h * 60) + 360) % 360;
            const bin = bins[Math.floor(h / 30) % 12];
            bin.w += chroma; bin.r += R * chroma; bin.g += G * chroma; bin.b += B * chroma;
          }
          const top = bins.reduce((m, x) => (x.w > m.w ? x : m), bins[0]);
          resolve(top.w ? [Math.round(top.r / top.w), Math.round(top.g / top.w), Math.round(top.b / top.w)] : null);
        } catch (e) { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
    TINTS.set(url, p);
    return p;
  }

  /** Gives every element with data-tint its icon's colour (--tint: r g b). */
  function paintTints(root) {
    root.querySelectorAll('[data-tint]').forEach((el) => {
      tint(el.dataset.tint).then((rgb) => { if (rgb) el.style.setProperty('--tint', rgb.join(' ')); });
    });
  }

  /** A section's heading: sub is a line under the title, meta a count at the far right. */
  const sec = (title, sub, meta) => '<div class="so-sec"><span class="so-sec-tx"><h2>' + title + '</h2>' + (sub ? '<span class="so-sec-sub">' + sub + '</span>' : '') + '</span>' +
    (meta ? '<span class="so-sec-meta">' + meta + '</span>' : '') + '</div>';
  const matches = (it) => !st.query || [it.name, it.summary, it.author, job(it.provides), it.provides].some((t) => t && String(t).toLowerCase().includes(st.query));

  /**
   * Sections
   *
   * Home, Apps, Components,Installed and Settings, and an item's own page.
   */
  const VIEWS = {
    /**
     * Home, laid out like a store front: the office apps in a spotlight at the top, the creative apps on a shelf of tall
     * tiles, the utilities as wide cards, and for administrators what the store offers.
     */
    home() {
      const pending = admin ? jobs().filter((j) => j.builds.some((b) => !b.approved)) : [];
      const g = appGroups();
      let html = '';
      if (g.office.length) html += spotlight('Get work done', 'Documents, spreadsheets, slides, databases and PDFs, saved in your drive.', g.office.map((a) => appTile(a, false)).join(''), 'apps', g.office[0].img);
      if (g.create.length) html += shelf('Create, watch and browse', g.create.map((a) => appTile(a, false)).join(''), 'apps');
      if (g.tools.length) html += wides('Handy tools', g.tools.slice(0, 6).map((a) => appCardOf(a, false)).join(''), 'apps', '', g.tools.length > 6 ? g.tools.length + ' tools' : '');
      const sa = storeApps().filter((a) => !a.off);
      const here = sa.filter((a) => a.onServer);
      if (here.length) html += shelf('From the store', here.map(storeTile).join(''), 'apps');
      const offered = sa.filter((a) => !a.approved);
      if (offered.length) html += wides('Apps offered by the store', offered.map(storeCard).join(''), 'apps', 'Approve one and your accounts can install it.');
      if (pending.length) html += wides('Components', pending.map(jobCard).join(''), 'components');
      return html;
    },
    components() {
      const all = jobs().filter((j) => !st.query || j.builds.some(matches));
      let html = '<h1>Components</h1><p class="so-lead">Runtimes, models and tools that apps load. Some come in several builds (Python core and Python full): choose the one you use. A device keeps one build of each, for every account on it.' +
        (admin ? ' Approve as many builds as you like; one of each is the default for anyone who hasn’t chosen.' : '') + '</p>';
      if (admin && st.catalogError) html += '<div class="so-warn">' + ico('info', 16) + '<span>' + esc(st.catalogError) + '</span></div>';
      if (!all.length) return html + '<div class="so-empty">' + (admin && !st.store ? 'No store is set. Enter its address in Settings.' : 'Nothing to show.') + '</div>';
      return html + tiles(all.map(jobTile).join(''));
    },

    /**
     * Apps: the apps this account can use, grouped as on Home but in full. Administrators also see the ones switched
     * off for everyone (switched on again under Installed › System apps). Apps from the store join once there are any.
     */
    apps() {
      const g = appGroups();
      const off = admin && st.system ? (st.system.apps || []).filter((a) => (st.system.disabledApps || []).includes(a.id)) : [];
      const q = (list) => list.filter((a) => !st.query || a.name.toLowerCase().includes(st.query));
      let html = '<h1>Apps</h1><p class="so-lead">The apps you can use here.' + (st.mayInstall ? ' An app from the store is added for you alone when you install it.' : '') +
        (admin ? ' Switch LiteOS’s own apps off or on for everyone under Installed › System apps.' : '') + '</p>';
      if (admin && st.catalogError) html += '<div class="so-warn">' + ico('info', 16) + '<span>' + esc(st.catalogError) + '</span></div>';
      const sa = storeApps().filter(storeMatches);
      const here = sa.filter((a) => a.onServer);
      const offered = sa.filter((a) => !a.onServer);
      if (here.length) html += wides('From the store', here.map(storeCard).join(''), '', st.mayInstall ? 'Approved by your administrator.' : 'Chosen for you by your administrator.', here.length + '');
      if (offered.length) html += wides('Available from the store', offered.map(storeCard).join(''), '', 'Not on this server yet. Open one to see what it can use, and approve it.', offered.length + '');
      if (g.work.length) html += wides('Productivity', q(g.work).map((a) => appCardOf(a, false)).join(''), '', '', g.work.length + ' apps');
      if (g.create.length) html += shelf('Create, watch and browse', g.create.map((a) => appTile(a, false)).join(''));
      if (g.tools.length) html += wides('Utilities', q(g.tools).map((a) => appCardOf(a, false)).join(''), '', '', g.tools.length + ' apps');
      if (g.system.length) html += wides('System', g.system.map((a) => appCardOf(a, false)).join(''), '', 'Part of LiteOS, always on.');
      if (off.length) html += wides('Switched off', off.map((a) => appCardOf(a, true)).join(''), '', 'Nobody can open these until they are switched back on.');
      return html;
    },

    /**
     * Installed: what is already here, by kind. Components on this device (every account shares them); apps added from
     * the store (shown once there are any); and, for administrators, LiteOS's own apps with their switches.
     */
    device() {
      const all = items();
      let html = '<h1>Installed</h1>';
      const used = st.device.reduce((a, d) => a + (d.size || 0), 0);
      html += sec('Components', 'Kept by this browser for every account on this device. Removing one frees its space; apps offer to download it again when they need it.', st.device.length ? size(used) : '');
      if (!st.device.length) html += '<div class="so-empty">No components on this device yet.</div>';
      else {
        html += '<div class="so-rows">';
        st.device.forEach((d) => {
          const it = all.find((i) => i.id === d.id) || { id: d.id, name: d.name, provides: d.provides };
          const info = dev(it);
          html += '<div class="so-row">' + icon(it, 32) + '<span class="so-row-tx"><b>' + esc(d.name) + '</b><small>' + esc(job(d.provides)) + ' · version ' + esc(d.version) + ' · ' + size(d.size) +
            (info.update ? ' · version ' + esc(it.version) + ' available' : '') + '</small></span><span class="so-acts">' +
            (info.update ? '<button class="btn btn-primary" data-get="' + esc(it.provides) + '">Update</button>' : '') +
            '<button class="btn" data-open="' + esc(d.id) + '">Details</button>' +
            '<button type="button" class="icon-btn danger" data-forget="' + esc(d.id) + '" title="Remove from this device" aria-label="Remove ' + esc(d.name) + ' from this device">' + ico('trash', 16) + '</button></span></div>';
        });
        html += '</div>';
      }
      const mineApps = storeApps().filter((a) => a.installed);
      if (mineApps.length || st.mayInstall) {
        html += sec('Apps from the store', st.mayInstall ? 'Added for you alone. Uninstalling one keeps what it saved, in case you install it again.' : 'Chosen for you by your administrator.', mineApps.length ? mineApps.length + '' : '');
        if (!mineApps.length) html += '<div class="so-empty">You haven’t installed any apps from the store.</div>';
        else {
          html += '<div class="so-rows">' + mineApps.map((a) => '<div class="so-row">' + icon(a, 32) + '<span class="so-row-tx"><b>' + esc(a.name) + '</b><small>' + esc([a.category, 'version ' + a.version].filter(Boolean).join(' · ')) + '</small></span>' +
            '<span class="so-acts"><button class="btn" data-launch="' + esc(a.id) + '">Open</button><button class="btn" data-open="app:' + esc(a.id) + '">Details</button>' +
            (st.mayInstall ? '<button type="button" class="icon-btn danger" data-uninstall="' + esc(a.id) + '" title="Uninstall" aria-label="Uninstall ' + esc(a.name) + '">' + ico('trash', 16) + '</button>' : '') + '</span></div>').join('') + '</div>';
        }
      }
      if (admin) html += systemApps();
      return html;
    },
    settings() {
      return '<h1>Settings</h1><p class="so-lead">The store LiteOS reads its apps and components from. Requests to it come from this server, so it can be on your own network.</p>' +
        sec('Store address') + '<form class="so-field" id="storeForm"><input class="input" name="storeUrl" type="url" placeholder="https://store.example.com/catalog.json" value="' + esc(st.store || '') + '" aria-label="Store address"><button class="btn btn-primary">Save</button></form>' +
        (st.catalogError ? '<p class="so-note">' + esc(st.catalogError) + '</p>' : (st.store ? '<p class="so-note">The store offers ' + count((st.adminApps || []).filter((a) => a.latest).length, 'app') + ' and ' + count((st.catalog || []).length, 'component') + '.</p>' : ''));
    },
  };

  /** A component's page: what it is, its state here, and what can be done with it. */
  function detail(it) {
    const d = dev(it);
    const here = onDevice(it);
    const acts = [];
    if (it.usable && it.inUse) {
      if (d.downloading) acts.push(progressLine(d.downloading, 'Installing on this device…'));
      else if (!d.onDevice) acts.push('<button class="btn btn-primary" data-get="' + esc(it.provides) + '">' + (d.otherBuild ? 'Switch this device' : 'Install') + '</button>');
      else if (d.update) acts.push('<button class="btn btn-primary" data-get="' + esc(it.provides) + '">Update</button>');
    } else if (it.usable) acts.push('<button class="btn btn-primary" data-choose="' + esc(it.id) + '">Use this build</button>');

    /** [Uninstall | v]: uninstall from this device; the arrow holds what goes further (administrators: off the server) */
    const serverMenu = admin && it.approved && st.busy !== it.id;
    if (here && !d.downloading) {
      acts.push('<span class="so-split"><button class="btn" data-forget="' + esc(it.id) + '">Uninstall</button>' +
        (serverMenu ? '<button class="btn so-split-more" data-more="' + esc(it.id) + '" title="More options" aria-label="More options for ' + esc(it.name) + '">' + ico('down', 14) + '</button>' : '') + '</span>');
    }

    /** the arrow on its own (nothing to uninstall here) goes after the other buttons */
    const lone = serverMenu && !(here && !d.downloading)
      ? '<button class="btn so-split-more" data-more="' + esc(it.id) + '" title="More options" aria-label="More options for ' + esc(it.name) + '">' + ico('down', 14) + '</button>' : '';
    if (admin) {
      if (st.busy === it.id) acts.push(approvingLine(st.approving, it.size));
      else if (!it.approved && it.latest) acts.push('<button class="btn' + (it.usable ? '' : ' btn-primary') + '" data-approve="' + esc(it.id) + '">Approve</button>');
      else if (newer(it) && it.sdkOk) acts.push('<button class="btn' + (it.usable ? '' : ' btn-primary') + '" data-approve="' + esc(it.id) + '">Update to ' + esc(it.latest) + '</button>');
    }
    if (lone) acts.push(lone);
    const later = (admin && newer(it) && !it.sdkOk ? '<p class="so-note">Version ' + esc(it.latest) + ' is in the store, but it needs a newer LiteOS.</p>' : '') +
      (it.usable ? '<p class="so-note">' + esc(buildLine(it, d)) + '</p>' : '');
    const appNames = (it.apps || []).map((a) => (window.LOS_app(a) || { name: a }).name);
    const facts = [
      ['What it does', job(it.provides)],
      ['Version', it.version || it.latest || ''],
      ['Download', it.usable ? size(it.unpacked || it.size) : it.size ? size(it.size) + ' from the store' : ''],
      ['Works best with', it.memory ? (it.memory >= 1024 ? Math.round(it.memory / 102.4) / 10 + ' GB' : it.memory + ' MB') + ' of memory' : ''],
      ['Licence', it.licence || ''],
      ['Used by', appNames.join(', ')],
      ['Installed', here ? 'Version ' + here.version + ', ' + size(here.size) : ''],
    ].filter((f) => f[1]);
    const mem = navigator.deviceMemory;
    const low = it.memory && mem && mem * 1024 < it.memory ? '<p class="so-note">This device reports about ' + mem + ' GB of memory, so this may run slowly here.</p>' : '';
    const notes = later + low + (OS.user && OS.user.role === 'guest' && it.usable ? '<p class="so-note">As a guest, clearing this browser’s data removes it.</p>' : '');
    return { band: bandOf(it, acts, notes), body: factsOf(facts) + aboutOf(it) };
  }

  /** Where a build stands for this account and this device, in a line. */
  function buildLine(it, d) {
    const j = jobOf(it.provides);
    const others = j ? j.builds.filter((b) => b.approved && b.id !== it.id) : [];
    return (it.inUse ? 'You use this build for ' + job(it.provides) + '.' : 'You use ' + ((j && j.use && j.use.name) || 'another build') + ' for ' + job(it.provides) + '.') +
      (it.default && others.length ? ' It is the default for anyone who hasn’t chosen.' : '') +
      (d && d.otherBuild ? ' This device has ' + d.otherBuild.name + '; switching replaces it for every account here.' : '');
  }

  /**
   * A job's page: the build this account uses at the top, with what this device can do with it, and every build below,
   * each with Use this build, and for an administrator Approve, Update and the arrow (Make default, Roll back, Remove).
   */
  function jobDetail(j) {
    const use = j.use;
    const acts = [];
    const d = use ? dev(use) : {};
    if (use && use.usable && use.inUse) {
      if (d.downloading) acts.push(progressLine(d.downloading, 'Installing on this device…'));
      else if (!d.onDevice) acts.push('<button class="btn btn-primary" data-get="' + esc(j.provides) + '">' + (d.otherBuild ? 'Switch this device to ' + esc(use.name) : 'Install ' + esc(use.name)) + '</button>');
      else if (d.update) acts.push('<button class="btn btn-primary" data-get="' + esc(j.provides) + '">Update</button>');
      if (onDevice(use) && !d.downloading) acts.push('<button class="btn" data-forget="' + esc(use.id) + '">Uninstall</button>');
    }
    const approved = j.builds.filter((b) => b.approved);
    const lead = approved.length
      ? (approved.length > 1 ? count(approved.length, 'build') + ' to choose from. ' : '') + (use && use.inUse ? 'You use ' + use.name + '.' : '')
      : 'None of its builds is approved yet.';
    const notes = d.otherBuild ? '<p class="so-note">This device has ' + esc(d.otherBuild.name) + '. Switching replaces it for every account on this device.</p>' : '';
    const band = '<div class="so-band"' + (use && use.icon ? ' data-tint="' + esc(use.icon) + '"' : '') + '><div class="so-band-in"><div class="so-hero">' + icon(use || {}, 72) +
      '<div><h1>' + esc(j.name) + '</h1><p class="so-lead">' + esc(lead) + '</p><div class="so-acts">' + acts.join('') + '</div>' + notes + '</div></div></div></div>';
    const row = (b) => {
      const facts = [b.version || b.latest ? 'version ' + (b.version || b.latest) : '', compSize(b), b.memory ? (b.memory >= 1024 ? Math.round(b.memory / 102.4) / 10 + ' GB' : b.memory + ' MB') + ' of memory' : '', b.licence,
        b.default && approved.length > 1 ? 'default' : '', !b.approved ? 'not approved' : '', onDevice(b) ? 'on this device' : ''].filter(Boolean).join(' · ');
      const a = [];
      if (b.inUse) a.push('<span class="so-tog">In use</span>');
      else if (b.usable) a.push('<button class="btn" data-choose="' + esc(b.id) + '">Use this build</button>');
      if (admin && st.busy === b.id) a.push('<span class="so-note">Approving…</span>');
      else if (admin && !b.approved && b.latest) a.push('<button class="btn" data-approve="' + esc(b.id) + '">Approve</button>');
      else if (admin && newer(b) && b.sdkOk) a.push('<button class="btn" data-approve="' + esc(b.id) + '">Update to ' + esc(b.latest) + '</button>');
      a.push('<button class="btn" data-open="' + esc(b.id) + '" data-from="job:' + esc(j.provides) + '">Details</button>');
      if (admin && b.approved) a.push('<button type="button" class="icon-btn" data-more="' + esc(b.id) + '" title="More options" aria-label="More options for ' + esc(b.name) + '">' + ico('more', 16) + '</button>');
      return '<div class="so-row">' + icon(b, 32) + '<span class="so-row-tx"><b>' + esc(b.name) + '</b><small>' + esc(facts) + '</small>' +
        (b.summary ? '<small>' + esc(b.summary) + '</small>' : '') + '</span><span class="so-acts">' + a.join('') + '</span></div>';
    };
    const list = admin ? j.builds : approved;
    return { band, body: sec('Builds', 'A device keeps one build of ' + j.name + ' at a time, for every account on it.', count(list.length, 'build')) + '<div class="so-rows">' + list.map(row).join('') + '</div>' };
  }

  /** An approval on its way to the server: the download's bar, then a sliding band while it is checked and unpacked. */
  function approvingLine(a, total) {
    return !a || a.stage === 'download' ? progressLine(a || { loaded: 0, total: total || 0 }, 'Downloading to the server…')
      : '<span class="so-progress-box"><span class="so-progress busy"><span></span></span><span class="so-note">' + (a.stage === 'check' ? 'Checking it against the store…' : 'Unpacking it on the server…') + '</span></span>';
  }

  /** The top of an item's page: it runs the width of the window in the icon's colour, as Windows' Store does. */
  function bandOf(it, acts, notes) {
    return '<div class="so-band"' + (it.icon ? ' data-tint="' + esc(it.icon) + '"' : '') + '><div class="so-band-in">' +
      '<div class="so-hero">' + icon(it, 72) + '<div><h1>' + esc(it.name) + '</h1>' + (it.author ? '<div class="so-by">' + esc(it.author) + '</div>' : '') +
      '<p class="so-lead">' + esc(it.summary || '') + '</p><div class="so-acts">' + acts.join('') + '</div>' + (notes || '') + '</div></div></div></div>';
  }
  const factsOf = (facts) => sec('Details') + '<dl class="so-facts">' + facts.map((f) => '<div><dt>' + esc(f[0]) + '</dt><dd class="selectable">' + esc(f[1]) + '</dd></div>').join('') + '</dl>';

  /** An item's description as paragraphs, and the links taken out of it. */
  function aboutOf(it) {
    const { text, links } = splitLinks(it.description || it.summary || '');
    const about = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
      .map((p) => '<p>' + esc(p).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>') + '</p>').join('');
    return (about ? sec('About') + '<div class="so-about selectable">' + about + '</div>' : '') +
      (links.length ? sec('Links') + '<div class="so-links">' + links.map((l) => '<button type="button" class="so-link" data-link="' + esc(l.url) + '" title="' + esc(l.url) + '">' +
        ico('external', 16) + '<span><b>' + esc(l.label) + '</b><small>' + esc(l.short) + '</small></span></button>').join('') + '</div>' : '');
  }
  const count = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

  /**
   * A store app's page: what it is, what it can use, and what this account can do with it: Open, Install and
   * Uninstall; an administrator also approves it (or its newer version), switches it off and removes it from the
   * server, under the arrow.
   */
  function appDetail(a) {
    const acts = [];
    const notes = [];
    if (st.busy === 'app:' + a.id) acts.push(approvingLine(st.approving, a.size));
    else {
      if (a.installed && !a.off) acts.push('<button class="btn btn-primary" data-launch="' + esc(a.id) + '">Open</button>');
      else if (a.onServer && !a.off && st.mayInstall) acts.push('<button class="btn btn-primary" data-install="' + esc(a.id) + '">Install</button>');
      if (admin && !a.approved && a.latest) acts.push('<button class="btn btn-primary" data-approve-app="' + esc(a.id) + '">Approve</button>');
      else if (admin && newer(a) && a.sdkOk) acts.push('<button class="btn' + (a.installed ? '' : ' btn-primary') + '" data-approve-app="' + esc(a.id) + '">Update to ' + esc(a.latest) + '</button>');
      const more = admin && a.onServer ? '<button class="btn so-split-more" data-app-more="' + esc(a.id) + '" title="More options" aria-label="More options for ' + esc(a.name) + '">' + ico('down', 14) + '</button>' : '';
      if (a.installed && st.mayInstall && !a.off) acts.push('<span class="so-split"><button class="btn" data-uninstall="' + esc(a.id) + '">Uninstall</button>' + more + '</span>');
      else if (more) acts.push(more);
    }
    if (admin && newer(a) && !a.sdkOk) notes.push('Version ' + a.latest + ' is in the store, but it needs a newer LiteOS.');
    else if (admin && newer(a) && asksMore(a)) notes.push('Version ' + a.latest + ' asks for more than the version in use, so updating needs your approval again.');
    if (a.off) notes.push('Switched off for everyone. Nobody can open it until it is switched back on.');
    else if (admin && !a.approved) notes.push('Once approved, it is on this server for administrators and standard accounts to install for themselves. Local accounts and the guest get it when it is added to their apps.');
    else if (a.installed && !st.mayInstall) notes.push('Your administrator chose this app for you.');
    const perms = (a.permissions || []).filter((p) => PERMS[p]);
    const can = sec('What it can use', 'Apps from the store run apart from LiteOS and reach only what is listed here.') + (perms.length
      ? '<div class="so-perms">' + perms.map((p) => '<div class="so-perm' + (p === 'files.drive' ? ' warn' : '') + '">' + ico(PERMS[p][0], 18) + '<span><b>' + esc(PERMS[p][1]) + '</b>' +
        (p === 'files.folder' && a.folders.length ? '<small class="selectable">' + esc(a.folders.join(', ')) + '</small>' : '') +
        (p === 'files.drive' ? '<small>It can read, change and delete any of your files.</small>' : '') + '</span></div>').join('') + '</div>'
      : '<p class="so-note">Nothing beyond what it saves for itself.</p>');
    const facts = [
      ['Category', a.category || ''],
      ['Version', a.version || a.latest || ''],
      ['Download', a.size ? size(a.size) : ''],
      ['Installed by', admin && a.approved ? count(a.installs || 0, 'account') : ''],
    ].filter((f) => f[1]);
    return { band: bandOf(a, acts, notes.map((n) => '<p class="so-note">' + esc(n) + '</p>').join('')), body: can + factsOf(facts) + aboutOf(a) };
  }

  /**
   * A description's links, taken out of its text: a line "Label: https://..." becomes a link with that label (Project,
   * Source); any other address in the text becomes a link named after its site, and leaves the sentence.
   */
  function splitLinks(raw) {
    const links = [];
    const add = (label, url) => {
      if (links.some((l) => l.url === url)) return;
      let short = url;
      try { const u = new URL(url); short = u.host + (u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '')); } catch (e) { /* as written */ }
      links.push({ label: label || short.split('/')[0], url, short });
    };
    let text = String(raw).split('\n').filter((line) => {
      const m = /^\s*([A-Za-z][\w ]{0,30}):\s*(https?:\/\/\S+)\s*$/.exec(line);
      if (m) { add(m[1].trim(), m[2]); return false; }
      return true;
    }).join('\n');
    text = text.replace(/,?\s*(?:from\s+)?(https?:\/\/[^\s)]+?)([.,;]?)(?=\s|$)/g, (m, url, end) => { add('', url); return end; });
    return { text, links };
  }

  /**
   * Drawing
   *
   * The rail's icon for a section, filled while it is open. The OS's line icons fill well enough (home, the four squares
   * of apps); the package for Components is drawn here, since filling it would hide its edges: they are cut out of the
   * filled box instead.
   */
  const PACKAGE = 'M12 3l8 4.5v9L12 21l-8-4.5v-9z';
  const PACKAGE_EDGES = 'M4 7.5l8 4.5 8-4.5 M12 12v9';
  function railIcon(name, on) {
    if (name !== 'package') return ico(name, 24);
    const svg = (inner) => '<svg class="ico" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
    return on
      ? svg('<path d="' + PACKAGE + '" fill="currentColor"></path><path d="' + PACKAGE_EDGES + '" style="stroke: var(--surface); stroke-width: 2; fill: none"></path>')
      : svg('<path d="' + PACKAGE + '"></path><path d="' + PACKAGE_EDGES + '"></path>');
  }
  function renderNav() {
    const row = (x) => '<button type="button" class="so-nav-row' + (x.id === st.section && !st.query ? ' on' : '') + '" data-sec="' + x.id + '"' +
      (x.id === st.section ? ' aria-current="page"' : '') + ' title="' + esc(x.label) + '">' + railIcon(x.icon, x.id === st.section && !st.query) + '<span>' + esc(x.label) + '</span></button>';
    $('#nav').innerHTML = SECTIONS.filter((x) => !x.bottom).map(row).join('') + '<span class="grow"></span>' + SECTIONS.filter((x) => x.bottom).map(row).join('');
  }
  let poll = 0;
  function render() {
    renderNav();
    const main = $('#main');
    const top = main.scrollTop;
    let html;
    let band = '';
    const sa = st.detail && st.detail.startsWith('app:') && storeApps().find((a) => 'app:' + a.id === st.detail);
    const jb = !sa && st.detail && st.detail.startsWith('job:') && jobOf(st.detail.slice(4));
    const it = !sa && !jb && st.detail && items().find((i) => i.id === st.detail);
    if (sa) ({ band, body: html } = appDetail(sa));
    else if (jb) ({ band, body: html } = jobDetail(jb));
    else if (it) ({ band, body: html } = detail(it));
    else if (st.query) {
      const found = jobs().filter((j) => j.builds.some(matches) || j.name.toLowerCase().includes(st.query));
      const apps = (window.LOS_APPS || []).filter((a) => a.id !== 'store' && !a.sandbox && a.name.toLowerCase().includes(st.query));
      const fromStore = storeApps().filter(storeMatches);
      html = '<h1>Results for “' + esc(st.query) + '”</h1>' +
        (apps.length ? wides('Apps', apps.map((a) => appCardOf(a, false)).join(''), '', '', apps.length + '') : '') +
        (fromStore.length ? wides('From the store', fromStore.map(storeCard).join(''), '', '', fromStore.length + '') : '') +
        (found.length ? wides('Components', found.map(jobCard).join(''), '', '', found.length + '') : '') +
        (!apps.length && !fromStore.length && !found.length ? '<div class="so-empty">Nothing matches.</div>' : '');
    } else html = VIEWS[st.section]();
    main.innerHTML = band + '<div class="so-page">' + html + '</div>';
    main.scrollTop = it || sa || jb ? 0 : top;
    main.querySelectorAll('.so-ic img, .so-tile-art img, .so-wide-ic img').forEach((img) => img.addEventListener('error', () => { img.parentNode.innerHTML = ico('apps', img.closest('.so-wide-ic') ? 32 : 48); }, { once: true }));
    main.querySelectorAll('.so-shelf-row, .so-spot-row').forEach(loop);
    paintTints(main);
    main.querySelectorAll('.so-spot-box').forEach((box) => {
      edges(box);
      box.querySelector('.so-spot-row').addEventListener('scroll', () => edges(box), { passive: true });
    });
    clearTimeout(poll);
    if (Object.values(st.infos).some((d) => d && d.downloading)) poll = setTimeout(async () => { await loadDevice(); render(); }, 600);
  }

  /**
   * Actions
   *
   * Get, approve, choose, install, roll back and remove, and the clicks.
   */
  let drawSoon = 0;
  const renderSoon = () => { if (!drawSoon) drawSoon = requestAnimationFrame(() => { drawSoon = 0; render(); }); };
  async function get(name) {
    const p = OS.components.get(name, { onProgress: (loaded, total) => { st.dl[name] = { loaded, total }; renderSoon(); } });
    await p;
    delete st.dl[name];
    await loadDevice();
    render();
  }
  async function forget(id) {
    const d = st.device.find((x) => x.id === id);
    if (!d) return;
    const ok = await OS.dialog.confirm({ title: 'Remove ' + d.name + ' from this device?', message: 'This frees ' + size(d.size) + ' for every account on this device. Apps that use it offer to download it again.', okLabel: 'Remove', danger: true });
    if (!ok) return;
    await OS.components.remove(id);
    OS.notify(d.name + ' was removed from this device.', { type: 'success', title: 'Space freed' });
    await loadDevice();
    render();
  }
  async function approve(id) {
    const it = items().find((i) => i.id === id);

    /** the job's default build, which stays the default when another is approved */
    const other = items().find((x) => x.provides === it.provides && x.approved && x.default && x.id !== id) || items().find((x) => x.provides === it.provides && x.approved && x.id !== id);
    const update = newer(it);
    const ok = await OS.dialog.confirm({
      title: update ? 'Update ' + it.name + ' to version ' + it.latest + '?' : 'Approve ' + it.name + '?',
      message: update
        ? 'LiteOS downloads ' + size(it.size) + ' from the store and checks it. Devices keep version ' + it.version + ' until someone updates it there, and it stays on the server, so you can roll back.'
        : 'LiteOS downloads ' + size(it.size) + ' from the store and checks it. ' +
          (other ? 'It joins ' + other.name + ' as a build of ' + job(it.provides) + ': people choose theirs, and ' + other.name + ' stays the default.' : 'Then anyone whose apps use it can get it here.'),
      okLabel: update ? 'Update' : 'Approve',
    });
    if (!ok) return;
    st.busy = id; st.approving = null; render();
    const watch = setInterval(async () => {
      try { const pr = await OS.api('components.progress', undefined, { id }); if (st.busy === id && pr) { st.approving = pr; render(); } } catch (e) { /* asked again shortly */ }
    }, 500);
    try {
      await OS.api('components.approve', { id });
      OS.notify(update ? 'Devices get version ' + it.latest + ' when someone updates it there.' : other ? 'People can choose it on the ' + job(it.provides) + ' page; ' + other.name + ' stays the default.' : it.name + ' is approved. Install it here, or from the apps that use it.',
        { type: 'success', title: update ? it.name + ' updated' : it.name + ' approved' });
    } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t approve ' + it.name }); }
    clearInterval(watch);
    st.busy = null; st.approving = null;
    await Promise.all([loadCatalog(false), loadMine(), loadBuilds()]);
    await loadDevice();
    render();
  }

  /** This account uses the build for its job from now on; the device switches when it next gets it. */
  async function choose(id) {
    const it = items().find((i) => i.id === id);
    if (!it) return;
    try {
      await OS.api('components.choose', { id });
      await Promise.all([loadBuilds(), loadMine()]);
      await loadDevice();
      const d = dev(Object.assign({}, it, { inUse: true }));
      OS.notify('You use ' + it.name + ' for ' + job(it.provides) + ' now.' + (d.onDevice ? '' : d.otherBuild ? ' This device still has ' + d.otherBuild.name + ': switch it on the ' + job(it.provides) + ' page, or when an app asks.' : ' Install it here, or when an app asks.'),
        { type: 'success', title: job(it.provides) + ': ' + it.name });
    } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t choose ' + it.name }); }
    render();
  }

  /** Makes a build the one everyone who hasn't chosen uses (administrators). */
  async function makeDefault(id) {
    const it = items().find((i) => i.id === id);
    if (!it) return;
    try {
      await OS.api('components.default', { id });
      OS.notify(it.name + ' is the default ' + job(it.provides) + ' for anyone who hasn’t chosen. Devices switch when someone next gets it.', { type: 'success', title: 'Default changed' });
    } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t change the default' }); }
    await Promise.all([loadCatalog(false), loadMine(), loadBuilds()]);
    await loadDevice();
    render();
  }

  /**
   * Switches a built-in app off or back on for everyone; asks before switching it off. The desktop and app windows
   * opened from now on leave it out.
   */
  async function setAppOff(id, wasOn) {
    const a = st.system.apps.find((x) => x.id === id);
    if (!a || a.system) return;
    if (wasOn) {
      const ok = await OS.dialog.confirm({ title: 'Switch ' + a.name + ' off for everyone?', message: 'Nobody will be able to open it, and its files open in another app or not at all. Windows already open stay until they close. You can switch it back on here.', okLabel: 'Switch off' });
      if (!ok) return;
    }
    const off = (st.system.disabledApps || []).filter((x) => x !== id).concat(wasOn ? [id] : []);
    try {
      st.system = Object.assign(st.system, await OS.api('system.save', { system: { disabledApps: off } }));
      await loadStoreApps();
      refreshDesktop();
      OS.notify(wasOn ? a.name + ' leaves the launcher, the taskbar and Open with the next time a page opens or someone signs in.' : a.name + ' is back for everyone it was chosen for, the next time a page opens or someone signs in.', { type: 'success', title: wasOn ? a.name + ' switched off' : a.name + ' switched on' });
    } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t change ' + a.name }); }
    render();
  }
  async function removeServer(id) {
    const it = items().find((i) => i.id === id);
    const j = jobOf(it.provides);
    const rest = j ? j.builds.filter((b) => b.approved && b.id !== id) : [];
    const ok = await OS.dialog.confirm({ title: 'Remove ' + it.name + ' from the server?',
      message: 'Devices that have it keep it until it is removed there, but nobody can download it again until it is approved again.' +
        (rest.length ? ' Anyone who chose it goes back to the default' + (it.default ? ', which becomes ' + rest[0].name : '') + '.' : ''), okLabel: 'Remove', danger: true });
    if (!ok) return;
    try { await OS.api('components.remove', { id }); OS.notify(it.name + ' was removed from the server.', { type: 'success', title: 'Component removed' }); } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t remove ' + it.name }); }
    await Promise.all([loadCatalog(false), loadMine(), loadBuilds()]);
    await loadDevice();
    render();
  }

  /** Adds a store app to this account's apps; asks first only when it would reach the whole drive. */
  async function installApp(id) {
    const a = storeApps().find((x) => x.id === id);
    if (!a) return;
    if ((a.permissions || []).includes('files.drive')) {
      const ok = await OS.dialog.confirm({ title: 'Install ' + a.name + '?', message: a.name + ' can read, change and delete any of the files in your drive.', okLabel: 'Install' });
      if (!ok) return;
    }
    try {
      await OS.api('store.install', { id });
      await refreshDesktop();
      OS.notify(a.name + ' is in your apps.', { type: 'success', title: a.name + ' installed' });
    } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t install ' + a.name }); }
    await Promise.all([loadStoreApps(), loadAdminApps(false)]);
    render();
  }
  async function uninstallApp(id) {
    const a = storeApps().find((x) => x.id === id);
    if (!a) return;
    const ok = await OS.dialog.confirm({ title: 'Uninstall ' + a.name + '?', message: 'It leaves your apps. What it saved is kept, in case you install it again.', okLabel: 'Uninstall', danger: true });
    if (!ok) return;
    try {
      await OS.api('store.uninstall', { id });
      await refreshDesktop();
      OS.notify(a.name + ' was uninstalled.', { type: 'success', title: 'App uninstalled' });
    } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t uninstall ' + a.name }); }
    await Promise.all([loadStoreApps(), loadAdminApps(false)]);
    render();
  }

  /** Approves the store's latest version of an app onto this server (administrators), showing how it gets on. */
  async function approveApp(id) {
    const a = storeApps().find((x) => x.id === id);
    if (!a) return;
    const can = (a.permissions || []).filter((p) => PERMS[p]).map((p) => PERMS[p][1].toLowerCase());
    const update = newer(a);
    const more = update && asksMore(a);
    const added = more ? a.changes.permissions.filter((p) => PERMS[p]).map((p) => PERMS[p][1].toLowerCase())
      .concat(a.changes.folders.length ? ['the folder' + (a.changes.folders.length > 1 ? 's ' : ' ') + a.changes.folders.join(', ')] : []) : [];
    const ok = await OS.dialog.confirm({
      title: more ? a.name + ' ' + a.latest + ' asks for more' : update ? 'Update ' + a.name + ' to version ' + a.latest + '?' : 'Approve ' + a.name + '?',
      message: more
        ? 'Besides what it uses now, version ' + a.latest + ' can use ' + added.join(', ') + '. Everyone who has it moves to it; version ' + a.version + ' stays on the server, so you can roll back.'
        : update
          ? 'LiteOS downloads ' + size(a.size) + ' from the store and checks it. Everyone who has it moves to the new version; windows already open keep theirs until they close. Version ' + a.version + ' stays on the server, so you can roll back.'
          : 'LiteOS downloads ' + size(a.size) + ' from the store and checks it. ' + (can.length ? 'It can use ' + can.join(', ') + '. ' : 'It asks for nothing beyond what it saves for itself. ') +
            'Then administrators and standard accounts can install it for themselves.',
      okLabel: more ? 'Approve and update' : update ? 'Update' : 'Approve',
      danger: more && a.changes.permissions.includes('files.drive'),
    });
    if (!ok) return;
    const key = 'app:' + id;
    st.busy = key; st.approving = null; render();
    const watch = setInterval(async () => {
      try { const pr = await OS.api('store.progress', undefined, { id }); if (st.busy === key && pr) { st.approving = pr; render(); } } catch (e) { /* asked again shortly */ }
    }, 500);
    try {
      await OS.api('store.approve', { id, accept: more });
      OS.notify(update ? a.name + ' is on version ' + a.latest + ' for everyone who has it.' : 'Administrators and standard accounts can install ' + a.name + ' from the Store.', { type: 'success', title: update ? a.name + ' updated' : a.name + ' approved' });
    } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t approve ' + a.name }); }
    clearInterval(watch);
    st.busy = null; st.approving = null;
    await Promise.all([loadStoreApps(), loadAdminApps(false), loadSystem()]);
    render();
  }
  const asksMore = (a) => !!(a.changes && (a.changes.permissions.length || a.changes.folders.length));

  /**
   * Goes back to the version before the one in use, for an app (everyone who has it) or a component (devices keep
   * their copy until someone updates it there). The version left stays on the server, to go forward to again.
   */
  async function rollback(kind, id) {
    const it = kind === 'app' ? storeApps().find((x) => x.id === id) : items().find((x) => x.id === id);
    if (!it || !it.previous) return;
    const ok = await OS.dialog.confirm({
      title: 'Go back to version ' + it.previous + ' of ' + it.name + '?',
      message: (kind === 'app' ? 'Everyone who has it moves back; windows already open keep theirs until they close.' : 'Devices keep the copy they have until someone updates it there.') +
        ' Version ' + it.version + ' stays on the server, so you can go forward to it again.',
      okLabel: 'Roll back',
    });
    if (!ok) return;
    try {
      await OS.api(kind === 'app' ? 'store.rollback' : 'components.rollback', { id });
      OS.notify(it.name + ' is back on version ' + it.previous + '.', { type: 'success', title: 'Rolled back' });
    } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t roll back ' + it.name }); }
    await Promise.all([loadStoreApps(), loadAdminApps(false), loadCatalog(false), loadMine(), loadBuilds()]);
    await loadDevice();
    render();
  }
  async function removeApp(id) {
    const a = storeApps().find((x) => x.id === id);
    if (!a) return;
    const ok = await OS.dialog.confirm({ title: 'Remove ' + a.name + ' from the server?', message: 'It leaves every account that has it' + (a.installs ? ' (' + count(a.installs, 'account') + ')' : '') + '. What they saved with it is kept. It can be approved again later.', okLabel: 'Remove', danger: true });
    if (!ok) return;
    try {
      await OS.api('store.remove', { id });
      await refreshDesktop();
      OS.notify(a.name + ' was removed from the server.', { type: 'success', title: 'App removed' });
    } catch (e) { OS.notify(e.message, { type: 'error', title: 'Couldn’t remove ' + a.name }); }
    await Promise.all([loadStoreApps(), loadAdminApps(false), loadSystem()]);
    render();
  }

  /**
   * Makes a row of tiles go round without end when they don't all fit: a copy of the tiles goes before them and one
   * after (still clickable, but hidden from screen readers and the Tab key), and whenever scrolling stops inside a
   * copy, the row moves by one set's width to the same place among the real tiles, which looks the same.
   */
  function loop(row) {
    const tiles = [...row.children];
    if (row.dataset.loop || tiles.length < 2 || row.scrollWidth <= row.clientWidth + 2) return;
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    const last = tiles[tiles.length - 1];
    const set = last.offsetLeft + last.offsetWidth + gap - tiles[0].offsetLeft;
    const copy = () => tiles.map((t) => {
      const c = t.cloneNode(true);
      c.setAttribute('aria-hidden', 'true');
      c.removeAttribute('tabindex');
      c.querySelectorAll('[tabindex], button').forEach((x) => x.setAttribute('tabindex', '-1'));
      return c;
    });
    row.prepend(...copy());
    row.append(...copy());
    row.dataset.loop = String(set);
    row.scrollLeft = set;
    row.addEventListener('scrollend', () => {
      if (row.scrollLeft < set * 0.5) row.scrollLeft += set;
      else if (row.scrollLeft >= set * 1.5) row.scrollLeft -= set;
    });
  }

  /**
   * Scrolls a shelf or spotlight row by most of its width. A row that goes round (loop()) just keeps going; any
   * other goes back to its first tile past its last, and back.
   */
  function scrollRow(row, dir) {
    if (row.dataset.loop) { row.scrollBy({ left: dir * Math.max(200, row.clientWidth * 0.8), behavior: 'smooth' }); return; }
    const max = row.scrollWidth - row.clientWidth;
    let to = row.scrollLeft + dir * Math.max(200, row.clientWidth * 0.8);
    if (dir > 0 && row.scrollLeft >= max - 2) to = 0;
    else if (dir < 0 && row.scrollLeft <= 2) to = max;
    row.scrollTo({ left: to, behavior: 'smooth' });
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    const launchEl = !b && e.target.closest('[role="button"][data-launch]');
    const launch = (b && b.dataset.launch) || (launchEl && launchEl.dataset.launch);
    if (launch) { OS.open(launch); return; }
    if (!b) {
      const c = e.target.closest('[role="button"][data-open]');
      if (c) { st.detail = c.dataset.open; render(); }
      return;
    }
    if (b.dataset.shelf) { scrollRow(b.closest('.so-shelf, .so-spot').querySelector('.so-shelf-row, .so-spot-row'), +b.dataset.shelf); return; }
    if (b.disabled) return;
    if (b.dataset.sec) { st.section = b.dataset.sec; st.detail = null; st.query = ''; $('#search').value = ''; render(); return; }
    if (b.dataset.open) { st.from = b.dataset.from || null; st.detail = b.dataset.open; render(); return; }
    if (b.dataset.choose) { choose(b.dataset.choose); return; }
    if (b.dataset.get) { get(b.dataset.get); return; }
    if (b.dataset.forget) { forget(b.dataset.forget); return; }
    if (b.dataset.approve) { approve(b.dataset.approve); return; }
    if (b.dataset.remove) { removeServer(b.dataset.remove); return; }
    if (b.dataset.install) { b.disabled = true; installApp(b.dataset.install); return; }
    if (b.dataset.uninstall) { uninstallApp(b.dataset.uninstall); return; }
    if (b.dataset.approveApp) { approveApp(b.dataset.approveApp); return; }
    if (b.dataset.appMore) {
      const id = b.dataset.appMore;
      const r = b.getBoundingClientRect();
      const isOff = !!(st.system && (st.system.disabledApps || []).includes(id));
      const a = storeApps().find((x) => x.id === id);
      OS.menu([
        ...(a && a.previous ? [{ label: 'Roll back to version ' + a.previous, action: () => rollback('app', id) }] : []),
        { label: isOff ? 'Switch on for everyone' : 'Switch off for everyone', action: () => setAppOff(id, !isOff) },
        'sep',
        { label: 'Remove from the server', danger: true, action: () => removeApp(id) },
      ], { x: r.left, y: r.bottom + 4 });
      return;
    }
    if (b.dataset.link) { OS.open('browser', { url: b.dataset.link }); return; }
    if (b.dataset.appOff) { setAppOff(b.dataset.appOff, b.getAttribute('aria-checked') === 'true'); return; }
    if (b.dataset.more) {
      const r = b.getBoundingClientRect();
      const it = items().find((i) => i.id === b.dataset.more);
      OS.menu([
        ...(it && !it.default ? [{ label: 'Make default for everyone', action: () => makeDefault(it.id) }] : []),
        ...(it && it.previous ? [{ label: 'Roll back to version ' + it.previous, action: () => rollback('component', it.id) }] : []),
        ...(it && (!it.default || it.previous) ? ['sep'] : []),
        { label: 'Remove from the server', danger: true, action: () => removeServer(b.dataset.more) },
      ], { x: r.left, y: r.bottom + 4 });
    }
  });
  document.addEventListener('keydown', (e) => {
    const l = e.target.closest && e.target.closest('[role="button"][data-launch]');
    if (l && e.target === l && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); OS.open(l.dataset.launch); return; }
    const c = e.target.closest && e.target.closest('[role="button"][data-open]');
    if (c && e.target === c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); st.detail = c.dataset.open; render(); }
  });
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'storeForm') return;
    e.preventDefault();
    try {
      await OS.api('system.save', { system: { storeUrl: e.target.storeUrl.value } });
      await Promise.all([loadCatalog(true), loadAdminApps(true)]);
      OS.notify(st.store ? 'LiteOS reads its apps and components from this store.' : 'No store is set.', { type: 'success', title: 'Store saved' });
    } catch (ex) { OS.notify(ex.message, { type: 'error', title: 'Couldn’t save the store' }); }
    render();
  });

  /**
   * Start
   *
   * Picks the section asked for, loads the lists, then opens an item asked for.
   */
  if (OS.args.page === 'installed') st.section = 'device';
  else if (SECTIONS.some((x) => x.id === OS.args.page)) st.section = OS.args.page;
  await loadMine();
  await Promise.all([loadCatalog(false), loadDevice(), loadSystem(), loadStoreApps(), loadAdminApps(false), loadBuilds()]);

  /** a component or a store app asked for when the window opens, or later */
  const show = (a) => {
    if (a.component) {
      if (jobOf(a.component)) st.detail = 'job:' + a.component;
      else { const it = items().find((i) => i.id === a.component); if (it) st.detail = it.id; }
    }
    if (a.app && storeApps().some((x) => x.id === a.app)) st.detail = 'app:' + a.app;
  };
  show(OS.args);
  render();
  window.addEventListener('resize', () => document.querySelectorAll('.so-spot-box').forEach(edges));
  if (OS.win.onArgs) OS.win.onArgs((a) => { if (a.page && SECTIONS.some((x) => x.id === a.page)) { st.section = a.page; st.detail = null; } show(a); render(); });
});
