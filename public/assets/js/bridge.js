/**
 * Bridge
 *
 * The SDK's way out of a store app's sandbox. A store app runs in a sandboxed frame with an opaque origin: it can't
 * reach into the desktop as LiteOS's own apps do (window.parent.LiteOSHost), its requests carry no cookies, and it has
 * no storage of LiteOS's. Its /sdk/v1/liteos.js (App\Support\Sdk::bridge) starts with this file, then the same SDK as
 * every app (sdk.js), which finds window.LOS_bridgeHost here and uses it as its host.
 *
 * The page says hello to the desktop; the desktop's broker (broker.js) answers with a MessageChannel port and what the
 * app needs to start. Every call goes over that port and the broker decides: it knows the app's permissions from its
 * manifest, never from anything the page says. Calls made before the port arrives wait for it.
 *
 * Functions can't cross the port (menu actions, notification buttons, progress callbacks): each is kept here under a
 * number, and the broker sends the number back when it should run.
 */
(function () {
  'use strict';
  if (!window.LOS_CONFIG || !window.LOS_CONFIG.bridge || window.parent === window) return;

  /** The app's id is in its address (/apps/<id>/~<token>/...); the broker checks it against the window anyway. */
  const m = /\/apps\/([a-z0-9]+(?:\.[a-z0-9-]+)+)\/~/.exec(location.pathname);
  const app = { id: m ? m[1] : '', name: '', version: '' };
  const KEEP_MAX = 32 * 1024;

  let port = null;
  let seq = 0;
  const waiting = new Map();
  const queue = [];
  let cbSeq = 0;
  const cbs = new Map();

  /** The callbacks of the menus set last: replaced, with their numbers, by the next setMenus. */
  let menuCbs = [];
  let argsFn = null;
  let state = { user: null, settings: {}, system: {} };
  const subs = new Set();
  let restored = null;
  let compact = false;
  let lastKeep = '';
  let started;
  const ready = new Promise((resolve) => { started = resolve; });

  function send(msg, transfer) {
    if (port) port.postMessage(msg, transfer || []);
    else queue.push([msg, transfer]);
  }

  /** A call the broker answers. -> Promise of its result */
  function call(method, args) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve, reject });
      send({ id, m: method, a: args || [] });
    });
  }

  const fire = (method, args) => send({ m: method, a: args || [] });

  /** Keeps a function under a number the broker can send back. keep: it may run more than once. */
  function remember(fn, keep) {
    const id = ++cbSeq;
    cbs.set(id, { fn, keep: !!keep });
    return id;
  }

  function plain(o) {
    try { return o == null ? o : JSON.parse(JSON.stringify(o)); } catch (e) { return null; }
  }

  /** FormData can't cross the port: its entries do (strings and File objects), and the broker builds it again. */
  function packData(data) {
    if (data && Object.prototype.toString.call(data) === '[object FormData]') return { __form: Array.from(data.entries()) };
    return data;
  }

  /** Menu items with their actions swapped for numbers (submenus too). */
  function packItems(items, into) {
    return (Array.isArray(items) ? items : []).map((it) => {
      if (!it || typeof it !== 'object') return it;
      const out = {};
      ['label', 'icon', 'key', 'danger', 'disabled', 'checked'].forEach((k) => { if (it[k] != null) out[k] = typeof it[k] === 'object' ? null : it[k]; });
      if (typeof it.action === 'function') { const id = remember(it.action, true); into.push(id); out.cb = id; }
      if (it.items) out.items = packItems(it.items, into);
      return out;
    });
  }

  function onMessage(e) {
    const d = e.data || {};
    if (d.id && waiting.has(d.id)) {
      const w = waiting.get(d.id);
      waiting.delete(d.id);
      if (d.ok) w.resolve(d.r); else w.reject(new Error(d.e || 'LiteOS refused that.'));
      return;
    }
    if (d.ev === 'state' && d.state) {
      state = d.state;
      subs.forEach((fn) => { try { fn(state); } catch (x) { console.error(x); } });
    } else if (d.ev === 'cb') {
      const c = cbs.get(d.cb);
      if (!c) return;
      if (!c.keep) cbs.delete(d.cb);
      try { c.fn.apply(null, Array.isArray(d.args) ? d.args : []); } catch (x) { console.error(x); }
    } else if (d.ev === 'forget') {
      cbs.delete(d.cb);
    } else if (d.ev === 'ping') {
      fire('pong');
    } else if (d.ev === 'args' && argsFn) {
      try { argsFn(d.args || {}); } catch (x) { console.error(x); }
    }
  }

  /** What the app hands to OS.win.keepState, passed to the desktop when it changes (the desktop can't ask for it). */
  function pushKeep() {
    const fn = window.LiteOS && window.LiteOS.win && window.LiteOS.win._keep;
    if (!fn || !port) return;
    let json;
    try { json = JSON.stringify(fn()); } catch (e) { return; }
    if (json && json.length <= KEEP_MAX && json !== lastKeep) { lastKeep = json; fire('win.keep', [json]); }
  }

  window.addEventListener('message', (e) => {
    if (port || e.source !== window.parent || !e.data || e.data.los !== 'bridge' || !e.ports || !e.ports[0]) return;
    const d = e.data;
    port = e.ports[0];
    port.onmessage = onMessage;
    const rec = d.app || {};
    app.name = String(rec.name || '');
    app.version = String(rec.version || '');
    Object.freeze(app);
    if (Array.isArray(window.LOS_APPS) && rec.id) window.LOS_APPS.push(rec);
    if (d.state) state = d.state;
    restored = d.restored == null ? null : d.restored;
    queue.splice(0).forEach(([msg, transfer]) => port.postMessage(msg, transfer || []));
    subs.forEach((fn) => { try { fn(state); } catch (x) { console.error(x); } });
    setInterval(pushKeep, 3000);
    document.addEventListener('visibilitychange', pushKeep);
    window.addEventListener('pagehide', pushKeep);
    started();
  });
  window.parent.postMessage({ los: 'bridge-hello', v: 1 }, '*');

  const refuse = (what) => () => Promise.reject(new Error('Store apps can’t ' + what + '.'));
  let inputAt = 0;

  /** The host the SDK talks to (sdk.js), shaped like the desktop's window.LiteOSHost, over the port. */
  window.LOS_bridgeHost = {
    sandboxed: true,
    ready,
    app,
    get state() { return state; },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    api: (action, data, query) => call('api', [String(action), packData(data), query || null]),
    fs: { readBlob: (path) => call('fs.readBlob', [path]) },
    openApp(id, args) { fire('openApp', [String(id), plain(args) || {}]); return true; },
    openFile: (path) => fire('openFile', [path]),
    notify(msg, o) {
      const opts = plain(Object.assign({}, o, { actions: undefined })) || {};
      if (o && Array.isArray(o.actions)) {
        opts.actions = o.actions.filter((a) => a && a.label).map((a) => ({ label: String(a.label), cb: typeof a.action === 'function' ? remember(a.action) : 0 }));
      }
      fire('notify', [String(msg), opts]);
    },
    saveSettings: refuse('change settings'),
    focusWindow: () => fire('focus'),
    focusChanged: () => fire('focusChanged'),
    win: {
      setTitle: (id, t) => fire('win.setTitle', [String(t)]),
      close: () => fire('win.close'),
      setMenus(id, menus) {
        menuCbs.forEach((n) => cbs.delete(n));
        menuCbs = [];
        const out = (Array.isArray(menus) ? menus : []).map((mn) => ({ label: String((mn && mn.label) || ''), items: packItems(mn && mn.items, menuCbs) }));
        fire('win.setMenus', [out]);
      },
      setDirty: (id, d) => fire('win.setDirty', [!!d]),
      loading: (id, text, progress) => fire('win.loading', [String(text || ''), typeof progress === 'number' ? progress : null]),
      loaded: () => fire('win.loaded'),
      restored() { const r = restored; restored = null; return r; },
      reload() { pushKeep(); fire('win.reload'); },
      dragStart: (id, sx, sy, frac, fy) => fire('win.dragStart', [sx, sy, frac, fy]),
      dragMove: (id, sx, sy) => fire('win.dragMove', [sx, sy]),
      dragEnd: () => fire('win.dragEnd'),
      toggleMax: () => fire('win.toggleMax'),
      compact(id, on, width, height) { compact = !!on; fire('win.compact', [!!on, width, height]); },
      isCompact: () => compact,
      resize: (id, width, height) => fire('win.resize', [width, height]),
      onArgs(id, fn) { argsFn = typeof fn === 'function' ? fn : null; fire('win.onArgs', [!!argsFn]); },
      setItem: (id, item) => fire('win.setItem', [plain(item)]),
    },
    dialog: {
      open: (o) => call('dialog.open', [plain(o) || {}]),
      save: (o) => call('dialog.save', [plain(o) || {}]),
      folder: (o) => call('dialog.folder', [plain(o) || {}]),
      confirm: (o) => call('dialog.confirm', [plain(o) || {}]),
      prompt: (o) => call('dialog.prompt', [plain(o) || {}]),
      alert: (o) => call('dialog.alert', [plain(o) || {}]),
    },

    /** A store app sees no other windows; it only tells the desktop someone is using it. */
    tasks: {
      list: () => [],
      services: () => [],
      subscribe: () => () => {},
      focus: () => false,
      close: () => Promise.resolve(false),
      end: () => Promise.resolve(false),
      input() { const now = Date.now(); if (now - inputAt > 5000) { inputAt = now; fire('input'); } },
    },
    components: {
      info: (name) => call('components.info', [String(name)]),
      has: (name) => call('components.has', [String(name)]),

      /** The files come over as Blobs (the sandbox has no Cache Storage of LiteOS's): urls maps each to a blob: URL. */
      async load(name) {
        const r = await call('components.load', [String(name)]);
        r.urls = {};
        Object.keys(r.blobs || {}).forEach((f) => { r.urls[f] = URL.createObjectURL(r.blobs[f]); });
        return r;
      },
      async get(name, winId, opts) {
        const cb = opts && typeof opts.onProgress === 'function' ? remember(opts.onProgress, true) : 0;
        try { return await call('components.get', [String(name), cb]); } finally { if (cb) cbs.delete(cb); }
      },
      device: () => Promise.resolve([]),
      remove: refuse('remove components'),
    },
    print: {
      available: () => call('print.available'),
      print: (pdf, o) => call('print.print', [pdf, plain(o) || {}]),
      jobs: () => call('print.jobs'),
      cancel: (job) => call('print.cancel', [job]),
    },
  };
})();
