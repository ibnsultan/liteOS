/**
 * Components
 *
 * Runtimes, models and tools an administrator approved (App\Support\Components) are downloaded once per browser into
 * Cache Storage on LiteOS's own origin ("los-components"), keyed by their URL /components/<id>/<version>/<file>. The
 * cache belongs to the browser, not to an account, so every account on this device shares a download. A version
 * counts as on the device only once all its files are in: the last thing written is <base>.complete, a small JSON
 * record of the version ({ id, provides, name, version, files, size }).
 *
 * Several builds may provide one name (Python core and Python full) and each account uses its own (the server hands
 * each account its build, App\Support\Components::forClient). A device keeps one build per name: getting another
 * asks first, says it replaces the build here for every account on this device, and removes it once the new one is in.
 *
 * Loaded by the desktop page after os.js, it adds LiteOSHost.components, which the SDK in every app window calls
 * (OS.components in sdk.js). The download runs here, in the desktop, so it keeps going when the app that asked closes.
 * When the desktop closes mid-download, the next try starts that version again from the beginning.
 */
(function () {
  'use strict';

  const CACHE = 'los-components';
  const CFG = window.LOS_CONFIG || {};
  const host = window.LiteOSHost;
  if (!host) return;

  /**
   * The approved components the account may use, from the page's LOS_CONFIG. An app window loaded after the desktop
   * knows of components approved since, so the SDK passes its own record (rec) along, which wins when it names the
   * same thing.
   */
  const approved = () => CFG.components || [];
  const byName = (name, rec) => (rec && rec.provides === name && rec.base && Array.isArray(rec.files) ? rec : null)
    || approved().find((c) => c.provides === name) || null;
  const MARK = '.complete';
  const baseFor = (id, version) => new URL('components/' + id + '/' + encodeURIComponent(version) + '/', CFG.base).href;
  const fileUrl = (base, file) => base + file.split('/').map(encodeURIComponent).join('/');
  const open = () => caches.open(CACHE);
  const canCache = () => typeof caches !== 'undefined' && window.isSecureContext !== false;

  /**
   * The versions checked against the server since the desktop started ("id@version"), so a large model is read and
   * hashed once per session, not on every load.
   */
  const verified = new Map();
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

  /**
   * Checks this device's copy of a version against the server: every file the server lists for it must be in the
   * cache with the same SHA-256 (Components::hashes). The cache is the browser's, shared by every account here, so a
   * file changed in it (by a script on LiteOS's origin, or by hand) must never reach an app. The marker's own list of
   * files isn't trusted either: the server's is used. -> the file names, or null when the copy doesn't match.
   */
  async function check(copy) {
    const key = copy.id + '@' + copy.version;
    if (verified.has(key)) return verified.get(key);
    let hashes;
    try {
      hashes = await host.api('components.hashes', undefined, { id: copy.id, version: copy.version });
    } catch (e) {
      throw new Error('Couldn’t check ' + copy.name + ' with the server: ' + e.message);
    }
    const cache = await open();
    for (const file of Object.keys(hashes)) {
      const hit = await cache.match(fileUrl(copy.base, file));
      if (!hit) return null;
      if (hex(await crypto.subtle.digest('SHA-256', await hit.arrayBuffer())) !== String(hashes[file]).toLowerCase()) return null;
    }
    const files = Object.keys(hashes);
    verified.set(key, files);
    return files;
  }

  /** Downloads in progress, by component id: { loaded, total, promise }. */
  const running = new Map();

  /**
   * Every complete version on this device: [{ id, provides, name, version, files, size, base }], read from the
   * markers.
   */
  async function onDevice() {
    if (!canCache()) return [];
    const cache = await open();
    const out = [];
    for (const req of await cache.keys()) {
      if (!req.url.endsWith('/' + MARK)) continue;
      try {
        const rec = await (await cache.match(req)).json();
        out.push(Object.assign({}, rec, { base: req.url.slice(0, -MARK.length) }));
      } catch (e) { /* a broken marker: ignored, and the version counts as missing */ }
    }
    return out;
  }

  /** Another build of the same name on this device (one an account here uses instead), or null. */
  async function otherBuild(c) {
    return (await onDevice()).find((r) => r.provides === c.provides && r.id !== c.id) || null;
  }

  /** The version of a component on this device (the newest if somehow more than one), or null. */
  async function deviceCopy(id) {
    const all = (await onDevice()).filter((r) => r.id === id);
    all.sort((a, b) => (a.version < b.version ? 1 : -1));
    return all[0] || null;
  }

  /** Removes a component's versions from this device's cache, all but keepVersion when given. */
  async function forget(id, keepVersion) {
    if (!canCache()) return;
    const cache = await open();
    const prefix = new URL('components/' + id + '/', CFG.base).href;
    const keep = keepVersion ? baseFor(id, keepVersion) : null;
    for (const req of await cache.keys()) {
      if (req.url.startsWith(prefix) && !(keep && req.url.startsWith(keep))) await cache.delete(req);
    }
  }

  const fmt = (bytes) => (bytes >= 1048576 ? Math.round(bytes / 1048576) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB');

  /**
   * Downloads the approved version of a component into the cache, file by file, then writes its marker and removes
   * any older version, and any other build of the same name (a device keeps one). onProgress(loaded, total) as it goes.
   */
  async function download(c, onProgress) {
    const cache = await open();
    const base = c.base;
    let loaded = 0;
    const total = c.size || 0;
    for (const file of c.files) {
      const res = await fetch(fileUrl(base, file), { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error(res.status === 403 ? 'None of your apps may use ' + c.name + '.' : 'The server couldn’t send ' + file + ' (' + res.status + ').');
      const reader = res.body.getReader();
      const parts = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        loaded += value.byteLength;
        onProgress(loaded, total);
      }
      const headers = { 'Content-Type': res.headers.get('Content-Type') || 'application/octet-stream' };
      await cache.put(fileUrl(base, file), new Response(new Blob(parts, { type: headers['Content-Type'] }), { headers }));
    }
    const rec = { id: c.id, provides: c.provides, name: c.name, version: c.version, files: c.files, size: total };
    await cache.put(base + MARK, new Response(JSON.stringify(rec), { headers: { 'Content-Type': 'application/json' } }));
    await forget(c.id, c.version);
    for (const other of (await onDevice()).filter((r) => r.provides === c.provides && r.id !== c.id)) {
      await forget(other.id);
      verified.delete(other.id + '@' + other.version);
    }
  }

  /**
   * What the SDK reports about a component this account may use: the approved version and what this device has.
   *
   * - otherBuild: another build of the name that this device keeps instead (getting this one replaces it).
   */
  async function info(name, rec) {
    const c = byName(name, rec);
    if (!c) return null;
    const copy = await deviceCopy(c.id);
    const other = copy ? null : await otherBuild(c);
    const run = running.get(c.id);
    return {
      id: c.id, provides: c.provides, name: c.name, summary: c.summary, author: c.author || '', icon: c.icon || null, version: c.version, size: c.size, memory: c.memory,
      onDevice: copy ? copy.version : null, update: !!copy && copy.version !== c.version,
      otherBuild: other ? { id: other.id, name: other.name, size: other.size || 0 } : null,
      downloading: run ? { loaded: run.loaded, total: run.total } : null,
    };
  }

  /**
   * Asks, then downloads. Resolves true once the component is on the device, false when the person says no or it
   * fails (the error is shown as a notification). opts.onProgress(loaded, total) follows the download while the
   * app that asked is open.
   */
  async function get(name, winId, opts, rec) {
    opts = opts || {};
    const c = byName(name, rec);
    if (!c) {
      await host.dialog.alert({ kind: 'info', title: 'Not available', message: 'No ' + name + ' component is approved here. Ask an administrator to approve one in the Store.' }, winId);
      return false;
    }
    if (!canCache()) {
      await host.dialog.alert({ kind: 'error', title: c.name, message: 'This browser can’t keep components. Open LiteOS over https or from this server’s own address.' }, winId);
      return false;
    }
    const copy = await deviceCopy(c.id);
    if (copy && copy.version === c.version) return true;
    if (running.has(c.id)) return running.get(c.id).promise;
    const other = copy ? null : await otherBuild(c);

    let space = '';
    try {
      const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
      if (est && est.quota) {
        /** the other build stays until this one is in, so the whole size must fit beside it */
        const free = est.quota - (est.usage || 0);
        if (free < c.size * 1.1) {
          await host.dialog.alert({ kind: 'error', title: 'Not enough space', message: c.name + ' needs ' + fmt(c.size) + ', and this browser has ' + fmt(Math.max(0, free)) + ' free. Remove other components in the Store (Installed), or free up space on this device.' }, winId);
          return false;
        }
        space = ' This browser has ' + fmt(free) + ' free.';
      }
    } catch (e) { /* no estimate: go on */ }
    const mem = navigator.deviceMemory;
    const low = c.memory && mem && mem * 1024 < c.memory
      ? ' It works best with ' + (c.memory >= 1024 ? Math.round(c.memory / 1024) + ' GB' : c.memory + ' MB') + ' of memory, and this device reports about ' + mem + ' GB, so it may be slow.' : '';
    const guest = CFG.guest ? ' As a guest, clearing this browser’s data removes it.' : '';
    const verb = copy ? 'Update ' : other ? 'Switch to ' : 'Download ';
    const ok = await host.dialog.confirm({
      title: verb + c.name + '?',
      message: other
        ? 'This device keeps one build of each runtime and has ' + other.name + '. ' + c.name + ' (' + fmt(c.size) + ') replaces it for every account on this device; anyone who uses ' + other.name + ' downloads it again when they need it.' + space + low + guest
        : (c.summary ? c.summary + ' ' : '') + (copy ? 'Version ' + c.version + ' is available (' + fmt(c.size) + '). ' : 'It downloads ' + fmt(c.size) + ' once and stays on this device for every account.') + space + low + guest,
      okLabel: copy ? 'Update' : other ? 'Replace' : 'Download',
    }, winId);
    if (!ok) return false;

    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* asked */ }
    const run = { loaded: 0, total: c.size, promise: null };
    const tell = (l, t) => { run.loaded = l; run.total = t; if (opts.onProgress) try { opts.onProgress(l, t); } catch (e) { opts.onProgress = null; } };
    run.promise = download(c, tell).then(() => {
      host.notify(c.name + ' is on this device now.', { type: 'success', title: c.name + ' downloaded' });
      return true;
    }, (e) => {
      host.notify((e && e.message) || 'The download stopped.', { type: 'error', title: 'Couldn’t download ' + c.name });
      return false;
    }).finally(() => running.delete(c.id));
    running.set(c.id, run);
    return run.promise;
  }

  /**
   * What an app needs to load a component from the cache: its folder URL, its files and the cache's name. The app's
   * worker reads the files from Cache Storage itself.
   */
  async function load(name, rec) {
    const c = byName(name, rec);
    const copy = c ? await deviceCopy(c.id) : null;
    if (!copy) {
      const other = c ? await otherBuild(c) : null;
      throw new Error(other ? 'This device has ' + other.name + ', and you use ' + c.name + '. Get ' + c.name + ' to switch.' : (c ? c.name : name) + ' isn’t on this device yet.');
    }
    const files = await check(copy);
    if (!files) {
      await forget(copy.id);
      throw new Error(c.name + ' on this device didn’t match the server’s copy, so it was removed from this device. Get it again in the Store.');
    }
    return { id: copy.id, provides: copy.provides, name: copy.name, version: copy.version, base: copy.base, files: files.slice(), cache: CACHE };
  }

  host.components = {
    info,
    has: async (name, rec) => { const c = byName(name, rec); return !!(c && await deviceCopy(c.id)); },
    load,
    get,

    /** Every component on this device, for Settings: [{ id, provides, name, version, size }]. */
    device: async () => (await onDevice()).map((r) => ({ id: r.id, provides: r.provides, name: r.name, version: r.version, size: r.size || 0 })),
    remove: (id) => forget(String(id)),
  };
})();
