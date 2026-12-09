/**
 * Broker
 *
 * What store apps may ask of the desktop. Loaded by the desktop page after os.js. A store app runs in a sandboxed
 * frame and reaches LiteOS only through its bridge (bridge.js), which says hello when its page starts. The broker
 * answers a hello only from the frame of a window the desktop opened for a store app (LiteOSHost.sandbox.find), gives
 * it a MessageChannel port, and from then on runs each call it sends, if the app may make it.
 *
 * What an app may do comes from its manifest, as the server printed it into the desktop (LOS_CONFIG.apps:
 * permissions, folders, uses), never from the page:
 *   always            its own data in /.apps/<id>/ (OS.storage), the window, dialogs, notifications, menus, printing
 *   a file the person chose for it (an open or save dialog, or a file it was opened with): that file, while the
 *                     desktop stays open; a folder chosen in the folder dialog: everything in it
 *   files.folder      the folders its manifest names ("folders": ["/Notes"])
 *   files.drive       the whole drive (never other apps' data in /.apps)
 *   "uses"            the components it lists, which it gets as Blobs
 * Nothing else: no other accounts' drives, no settings, no other windows, no server calls but these.
 */
(function () {
  'use strict';
  const host = window.LiteOSHost;
  if (!host || !host.sandbox) return;

  const KEEP_MAX = 32 * 1024;

  /** The settings a store app sees, to look like the rest of LiteOS. */
  const LOOK = ['theme', 'accent', 'transparency', 'contrast', 'reduceMotion', 'focusRing', 'cursorSize', 'captionSize', 'caretColor', 'textSize', 'volume', 'muted'];

  /** What each app was given, for as long as the desktop is open: { files: Set, folders: Set }, by app id. */
  const grants = new Map();
  const links = new Map();

  const grantsOf = (id) => {
    if (!grants.has(id)) grants.set(id, { files: new Set(), folders: new Set() });
    return grants.get(id);
  };

  /** A drive path made plain ("/a/b"), or null when it isn't one (relative, "..", another drive, too long). */
  function norm(p) {
    if (typeof p !== 'string' || p[0] !== '/' || p.length > 4096 || /[\x00-\x1f]/.test(p)) return null;
    const out = [];
    for (const s of p.split('/')) {
      if (!s || s === '.') continue;
      if (s === '..') return null;
      out.push(s);
    }
    return '/' + out.join('/');
  }
  const inside = (p, dir) => p === dir || p.startsWith(dir === '/' ? '/' : dir + '/');

  /**
   * Whether the app may use a path. mode: 'read', 'write', 'list' or 'mkdir'. A file given to it can be read and
   * written but not listed (it is no folder); /.apps itself may only be made (OS.storage makes its folders on the way).
   */
  function may(l, path, mode) {
    const p = norm(path);
    if (!p) return false;
    const own = '/.apps/' + l.app.id;
    if (inside(p, own)) return true;
    if (p === '/.apps') return mode === 'mkdir';
    if (inside(p, '/.apps')) return false;
    const perms = l.app.permissions || [];
    if (perms.includes('files.drive')) return true;
    if (perms.includes('files.folder') && (l.app.folders || []).some((f) => { const d = norm(f); return d && d !== '/' && inside(p, d); })) return true;
    const g = grantsOf(l.app.id);
    if (g.files.has(p) && mode !== 'list' && mode !== 'mkdir') return true;
    for (const d of g.folders) if (inside(p, d)) return true;
    return false;
  }
  const grantFile = (l, path) => { const p = norm(path); if (p) grantsOf(l.app.id).files.add(p); };
  const grantFolder = (l, path) => { const p = norm(path); if (p) grantsOf(l.app.id).folders.add(p); };
  const deny = (what) => { throw new Error('This app isn’t allowed ' + what + '.'); };
  const need = (ok, what) => { if (!ok) deny(what); };
  const list = (v) => [].concat(v == null ? [] : v);
  const base = (p) => String(p).replace(/\/+$/, '').split('/').pop();

  /** No call may name another account's drive or copy from it. */
  const noOwner = (o) => !o || typeof o !== 'object' || (!('owner' in o) && !('from' in o));

  /**
   * The server calls a store app may make (OS.api, behind OS.fs and OS.storage), each with its check. The rest are
   * refused: settings, accounts, trash, media, the web connection.
   */
  const API = {
    'fs.list': (l, d, q) => need(may(l, (q && q.path) || '/', 'list'), 'to look in that folder'),
    'fs.stat': (l, d, q) => need(may(l, q && q.path, 'read'), 'to open that file'),
    'fs.read': (l, d, q) => need(may(l, q && q.path, 'read'), 'to open that file'),
    'fs.write': (l, d) => need(may(l, d && d.path, 'write'), 'to save there'),
    'fs.mkdir': (l, d) => need(may(l, d && d.path, 'mkdir'), 'to make a folder there'),
    'fs.rename': (l, d) => need(may(l, d && d.path, 'write') && typeof d.name === 'string' && !/[\\/]/.test(d.name), 'to rename that'),
    'fs.move': (l, d) => need(d && list(d.paths).every((p) => may(l, p, 'write')) && may(l, d.dest, 'list'), 'to move that'),
    'fs.copy': (l, d) => need(d && list(d.paths).every((p) => may(l, p, 'read')) && may(l, d.dest, 'list'), 'to copy that'),
    'fs.delete': (l, d) => need(d && list(d.paths).length && list(d.paths).every((p) => may(l, p, 'write')), 'to delete that'),
    'fs.upload': (l, d) => need(d && may(l, d.path, 'list'), 'to put files there'),
    'fs.search': (l) => need((l.app.permissions || []).includes('files.drive'), 'to search the drive'),
    'fs.recent': (l) => need((l.app.permissions || []).includes('files.drive'), 'to see recent files'),
    'fs.usage': () => {},
    'components.mine': () => {},
  };

  /** After a call: a renamed file stays given; the list of components is cut to the app's "uses". */
  function after(l, action, d, result) {
    if (action === 'fs.rename' && grantsOf(l.app.id).files.has(norm(d.path))) {
      const p = norm(d.path);
      grantFile(l, p.slice(0, p.lastIndexOf('/') + 1) + d.name);
    }
    if (action === 'components.mine') return list(result).filter((c) => c && (l.app.uses || []).includes(c.provides));
    return result;
  }

  async function api(l, action, data, query) {
    const check = API[action];
    if (!check) deny('to use ' + action);
    need(noOwner(data) && noOwner(query), 'to open other accounts’ files');
    let body = data;
    if (data && Array.isArray(data.__form)) {
      const form = {};
      body = new FormData();
      data.__form.forEach((e) => { if (Array.isArray(e) && typeof e[0] === 'string') { body.append(e[0], e[1]); if (typeof e[1] === 'string') form[e[0]] = e[1]; } });
      need(noOwner(form), 'to open other accounts’ files');
      check(l, form, query);
    } else {
      check(l, data, query);
    }
    return after(l, action, data, await host.api(action, body === null ? undefined : body, query || undefined));
  }

  const uses = (l, name) => need((l.app.uses || []).includes(name), 'to use ' + name + ' (it isn’t in "uses" in its manifest)');

  /** A notification's picture: only one the app drew itself (a data: URL), never an address to load. */
  const picture = (v) => (typeof v === 'string' && /^data:image\/(png|jpeg|gif|webp);/.test(v) ? v : undefined);

  /** Menu items as the desktop wants them, with each action sending its number back to the page. */
  function unpackItems(l, items) {
    return list(items).slice(0, 200).map((it) => {
      if (!it || typeof it !== 'object') return it === 'sep' ? 'sep' : null;
      const out = { label: String(it.label || '') };
      ['icon', 'key'].forEach((k) => { if (typeof it[k] === 'string') out[k] = it[k]; });
      ['danger', 'disabled', 'checked'].forEach((k) => { if (it[k] != null) out[k] = !!it[k]; });
      if (it.cb) out.action = () => post(l, { ev: 'cb', cb: it.cb });
      if (it.items) out.items = unpackItems(l, it.items);
      return out;
    }).filter(Boolean);
  }

  /** The dialog options a store app may set. */
  const dialogOpts = (o) => {
    const out = {};
    ['title', 'message', 'label', 'value', 'okLabel', 'cancelLabel', 'defaultName', 'ext', 'startIn', 'kind'].forEach((k) => { if (typeof o[k] === 'string') out[k] = o[k].slice(0, 2000); });
    if (Array.isArray(o.accept)) out.accept = o.accept.filter((x) => typeof x === 'string').slice(0, 50);
    if (o.danger) out.danger = true;
    return out;
  };

  /** Everything a store app may ask, by name. Each gets the link (its window and app) first. */
  const METHODS = {
    api: (l, action, data, query) => api(l, String(action), data, query),
    async 'fs.readBlob'(l, path) {
      need(may(l, path, 'read'), 'to open that file');
      const res = await fetch(window.LOS_endpoint('fs.raw') + '?path=' + encodeURIComponent(norm(path)), { credentials: 'same-origin' });
      if (!res.ok) throw new Error('“' + base(path) + '” couldn’t be read.');
      return res.blob();
    },
    openApp(l, id, args) {
      const a = args && typeof args === 'object' ? args : {};
      if (a.path != null) need(may(l, a.path, 'read'), 'to open that file');
      host.openApp(String(id), Object.fromEntries(Object.entries(a).filter(([, v]) => typeof v === 'string' || typeof v === 'number')));
    },
    openFile(l, path) { need(may(l, path, 'read'), 'to open that file'); host.openFile(norm(path)); },
    notify(l, msg, o) {
      const opts = o && typeof o === 'object' ? o : {};
      const n = { type: ['info', 'success', 'error'].includes(opts.type) ? opts.type : 'info', title: typeof opts.title === 'string' ? opts.title.slice(0, 200) : undefined, win: l.id };
      const img = picture(opts.image);
      if (img) { n.image = img; n.imageShape = opts.imageShape === 'round' ? 'round' : undefined; }
      if (Array.isArray(opts.actions)) n.actions = opts.actions.slice(0, 3).map((a) => ({ label: String(a.label || '').slice(0, 40), action: () => { if (a.cb) post(l, { ev: 'cb', cb: a.cb }); } }));
      host.notify(String(msg).slice(0, 2000), n);
    },
    focus(l) { host.focusWindow(l.id); },
    focusChanged() { host.focusChanged(); },
    'win.setTitle': (l, t) => host.win.setTitle(l.id, String(t).slice(0, 300)),
    'win.close': (l) => host.win.close(l.id),
    'win.setMenus': (l, menus) => host.win.setMenus(l.id, list(menus).slice(0, 12).map((mn) => ({ label: String((mn && mn.label) || ''), items: unpackItems(l, mn && mn.items) }))),
    'win.setDirty': (l, d) => host.win.setDirty(l.id, !!d),
    'win.loading': (l, t, p) => host.win.loading(l.id, t, p),
    'win.loaded': (l) => host.win.loaded(l.id),
    'win.reload': (l) => host.win.reload(l.id),
    'win.dragStart': (l, sx, sy, frac, fy) => host.win.dragStart(l.id, +sx, +sy, frac == null ? null : +frac, fy == null ? null : +fy),
    'win.dragMove': (l, sx, sy) => host.win.dragMove(l.id, +sx, +sy),
    'win.dragEnd': (l) => host.win.dragEnd(l.id),
    'win.toggleMax': (l) => host.win.toggleMax(l.id),
    'win.compact': (l, on, w, h) => host.win.compact(l.id, !!on, w, h),
    'win.resize': (l, w, h) => host.win.resize(l.id, w, h),
    'win.onArgs': (l, on) => host.win.onArgs(l.id, on ? (args) => { if (args && args.path) grantFile(l, args.path); post(l, { ev: 'args', args: Object.assign({}, args) }); } : null),
    'win.setItem': (l, item) => host.win.setItem(l.id, item && item.kind === 'file' && may(l, item.name, 'read') ? { kind: 'file', name: norm(item.name) } : null),
    'win.keep': (l, json) => { if (typeof json === 'string' && json.length <= KEEP_MAX) { try { host.sandbox.kept(l.id, JSON.parse(json)); } catch (e) { /* not JSON */ } } },
    async 'dialog.open'(l, o) { const p = await host.dialog.open(dialogOpts(o || {}), l.id); if (p) grantFile(l, p); return p; },
    async 'dialog.save'(l, o) { const p = await host.dialog.save(dialogOpts(o || {}), l.id); if (p) grantFile(l, p); return p; },
    async 'dialog.folder'(l, o) { const p = await host.dialog.folder(dialogOpts(o || {}), l.id); if (p) grantFolder(l, p); return p; },
    'dialog.confirm': (l, o) => host.dialog.confirm(dialogOpts(o || {}), l.id),
    'dialog.prompt': (l, o) => host.dialog.prompt(dialogOpts(o || {}), l.id),
    'dialog.alert': (l, o) => host.dialog.alert(dialogOpts(o || {}), l.id),
    async 'components.info'(l, name) { uses(l, name); return host.components ? host.components.info(name) : null; },
    async 'components.has'(l, name) { uses(l, name); return !!(host.components && await host.components.has(name)); },

    /** The component's files read from this browser's cache and handed over as Blobs. */
    async 'components.load'(l, name) {
      uses(l, name);
      need(host.components, 'to use components here');
      const r = await host.components.load(name);
      const cache = await caches.open(r.cache);
      const blobs = {};
      for (const f of r.files) {
        const hit = await cache.match(r.base + f);
        if (!hit) throw new Error(r.name + ' isn’t complete on this device. Get it again.');
        blobs[f] = await hit.blob();
      }
      return { id: r.id, provides: r.provides, name: r.name, version: r.version, files: r.files.slice(), blobs };
    },
    async 'components.get'(l, name, cb) {
      uses(l, name);
      if (!host.components) return false;
      return host.components.get(name, l.id, { onProgress: cb ? (a, b) => post(l, { ev: 'cb', cb, args: [a, b] }) : null });
    },
    'print.available': () => (host.print ? host.print.available() : false),
    'print.print': (l, pdf, o) => (host.print ? host.print.print(pdf, { title: o && typeof o.title === 'string' ? o.title : undefined, copies: o && o.copies, pages: o && typeof o.pages === 'string' ? o.pages : undefined }, l.id) : false),
    'print.jobs': () => (host.print ? host.print.jobs() : []),
    'print.cancel': (l, job) => (host.print ? host.print.cancel(job) : undefined),
    pong: (l) => host.sandbox.responded(l.id),
    input: () => host.tasks.input(),
  };

  function post(l, msg) {
    if (links.get(l.id) !== l) return;
    try { l.port.postMessage(msg); } catch (e) { /* the page is gone */ }
  }

  /** What a store app sees of the desktop's state: the person's display name and the look, nothing else. */
  const shape = (st) => ({
    user: st && st.user ? { name: st.user.name || '' } : null,
    settings: Object.fromEntries(LOOK.filter((k) => st && st.settings && k in st.settings).map((k) => [k, st.settings[k]])),
    system: {},
  });

  function drop(l) {
    if (links.get(l.id) === l) links.delete(l.id);
    try { l.unsub && l.unsub(); } catch (e) { /* gone */ }
    try { l.port.close(); } catch (e) { /* gone */ }
  }

  /** A store app's page said hello: a new port for its window (a reloaded page gets a new one). */
  function attach(w, source) {
    const old = links.get(w.id);
    if (old) drop(old);
    const rec = window.LOS_app && window.LOS_app(w.app.id);
    if (!rec || !rec.sandbox) return;
    const app = JSON.parse(JSON.stringify(rec));
    const ch = new MessageChannel();
    const l = { id: w.id, app, port: ch.port1, unsub: null };
    links.set(w.id, l);
    if (w.args && typeof w.args.path === 'string') grantFile(l, w.args.path);
    l.unsub = host.subscribe((st) => post(l, { ev: 'state', state: shape(st) }), w.id);
    ch.port1.onmessage = (e) => {
      const d = e.data || {};
      if (!host.sandbox.has(l.id)) { drop(l); return; }
      const fn = Object.prototype.hasOwnProperty.call(METHODS, d.m) ? METHODS[d.m] : null;
      const reply = (ok, v) => {
        if (!d.id) return;
        try { l.port.postMessage(ok ? { id: d.id, ok: true, r: v } : { id: d.id, ok: false, e: v }); } catch (x) { l.port.postMessage({ id: d.id, ok: false, e: 'The answer couldn’t be handed to the app.' }); }
      };
      if (!fn) { reply(false, 'Store apps can’t do that (' + String(d.m).slice(0, 60) + ').'); return; }
      Promise.resolve().then(() => fn(l, ...(Array.isArray(d.a) ? d.a : []))).then((r) => reply(true, r), (err) => reply(false, (err && err.message) || 'That failed.'));
    };
    source.postMessage({ los: 'bridge', app, winId: w.id, state: shape(host.state), restored: host.win.restored(w.id) }, '*', [ch.port2]);
  }

  window.addEventListener('message', (e) => {
    if (!e.data || e.data.los !== 'bridge-hello' || !e.source) return;
    const w = host.sandbox.find(e.source);
    if (w) attach(w, e.source);
  });

  /** For the desktop (os.js): ask a store app's page whether it still answers. */
  window.LOS_broker = {
    ping(id) { const l = links.get(id); if (l) post(l, { ev: 'ping' }); },
  };
})();
