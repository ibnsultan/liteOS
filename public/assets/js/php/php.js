/**
 * PHP runner
 *
 * Shared by Code and the Terminal app (window.LOS_php; the shell command is command.js beside it). Runs PHP's
 * command-line interpreter with the PHP component on this device (OS.components, "runtime.php") in a background
 * worker (php-worker.js), so a long script never freezes the window and Ctrl+C stops it. An app that uses it lists
 * "runtime.php" in "uses" in its manifest. Which PHP version everyone gets is the component an administrator approved
 * in the Store (PHP 8.3, 8.4 or 8.5).
 *
 * As for Python (python/python.js), the worker runs inside a hidden frame sandboxed like Code's live preview
 * (allow-scripts only, on /apps/code/preview), so a script has none of LiteOS's rights: no session or cookies, no
 * drive, no browser storage of LiteOS's origin, and no network. The app is the only side that touches LiteOS: it reads
 * the component's files from the cache and hands them to the worker when asked, copies the project in, and saves what
 * the script wrote back.
 *
 * The project is a folder (the script's own, or the open folder in Code) with its subfolders: up to 20,000 files and
 * 256 MB in all, each up to 16 MB, leaving out hidden items, .git and node_modules, so include and require work across
 * it, a framework's vendor/ folder included. In the drive's top or one of its own folders (Desktop, Documents...),
 * only that folder's files are copied, not subfolders. The folder is listed in one request (fs.tree) and its files
 * read many at a time (fs.bundle), and a copy is kept on the device (IndexedDB, liteos.projects.<account>, cleared at
 * sign-out by apps.js): the next run reads only the files whose time or size changed on the drive. Files the run
 * creates or changes, text or binary, are saved back afterwards, into folders that were copied in only. Input typed
 * while a script runs can't reach it (STDIN is empty): reading it would need the sandbox to block, which it can't.
 *
 * A run stops after the app's time limit (60 seconds when it gives none; PHP starting up doesn't count), and the
 * frame, with PHP in it, is closed after two minutes without a run, to give the memory back.
 */
(function () {
  'use strict';

  const NAME = 'runtime.php';
  const WORKER = new URL('php-worker.js', document.currentScript.src).href;
  const SKIP_DIRS = ['.git', 'node_modules', '.idea', '.vscode'];
  const MAX_FILE = 1048576;
  const MAX_BINARY = 16 * 1048576;

  /**
   * Files up to this size are copied in to read (a large SQLite database); over MAX_BINARY they can't be saved back
   * yet, so what PHP changes in one stays in the sandbox (and it says so), never replacing the file on the drive.
   */
  const MAX_READ = 128 * 1048576;
  const MAX_FILES = 20000;
  const MAX_TOTAL = 256 * 1048576;
  const MAX_DIRS = 5000;

  /** Files read one at a time are read this many at once (only when the drive can't send many in one request). */
  const READ_AT_ONCE = 8;
  const IDLE_MS = 120000;

  /** The drive's top and its own folders (yours, or another account's /~name): their subfolders aren't copied in. */
  const TOP_LEVEL = /^\/(~[^/]+\/?)?$|^\/(~[^/]+\/)?(Desktop|Documents|Downloads|Pictures|Music|Videos)\/?$/;

  /** One part of a path the script may hand back. */
  const PLAIN = /^(?!\.{1,2}$)[^\\/<>:"|?*\u0000-\u001f]{1,200}$/;

  /** The document written into the preview page: it only starts the worker and gives it the private channel. */
  const FRAME_BOOT = 'var started=false;addEventListener("message",function(e){var d=e.data;if(started||e.source!==parent||!d||!d.losPhp||!e.ports[0])return;started=true;' +
    'var w=new Worker(URL.createObjectURL(new Blob([d.src],{type:"text/javascript"})));' +
    'w.onerror=function(x){parent.postMessage({losPhp:d.losPhp,crashed:(x&&x.message)||"PHP stopped."},"*")};' +
    'w.postMessage({type:"init",comp:d.comp},[e.ports[0]])});';

  let workerSrc = null;
  let seq = 0;

  function newToken() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * A sandbox: a hidden, inert frame on the sandbox page Code's live preview uses, with PHP's worker in it. Scripts
   * share one box per window; each server gets its own, so stopping a script (Ctrl+C closes its box) never stops a
   * server. A frame the browser or a blocker refuses still fires load, with a page that never says it's ready.
   * -> { start(c), stop(why), post(m, transfer), pending, key, alive, why }
   */
  function makeBox(onStop) {
    const box = { frame: null, port: null, token: '', key: null, comp: null, why: '', pending: new Map(), handshake: null };
    box.stop = (why) => {
      if (box.port) box.port.close();
      if (box.frame) box.frame.remove();
      box.frame = null;
      box.port = null;
      box.token = '';
      box.key = null;
      box.why = why || '';
      for (const p of box.pending.values()) p.resolve(why ? { ok: false, error: why } : { ok: false, stopped: true });
      box.pending.clear();
      if (onStop) onStop(why);
    };
    box.post = (m, transfer) => { if (box.port) box.port.postMessage(m, transfer || []); };

    /** A component file for the worker, from the device cache; only the component's own files. */
    async function componentFile(name) {
      const comp = box.comp;
      if (typeof name !== 'string' || (Array.isArray(comp.files) && !comp.files.includes(name))) throw new Error(name + ' isn’t part of ' + comp.name + '.');
      const url = comp.base + name.split('/').map(encodeURIComponent).join('/');
      const res = await (await caches.open(comp.cache)).match(url);
      if (!res) throw new Error(name + ' of ' + comp.name + ' isn’t on this device. Download PHP again.');
      return res.arrayBuffer();
    }
    function onPort(e) {
      const m = e.data || {};
      const port = box.port;
      if (m.type === 'file') {
        componentFile(m.name).then(
          (buf) => port && port.postMessage({ type: 'file', req: m.req, buf }, [buf]),
          (err) => port && port.postMessage({ type: 'file', req: m.req, error: err.message }),
        );
        return;
      }
      if (m.type === 'net') {
        /** Only while a Composer run is going on in this box: other runs have no network. */
        const answer = box.net ? relayFetch(m.url, m.headers || {}) : Promise.resolve({ error: 'This program has no network in LiteOS.' });

        /** While Composer resolves it prints nothing for a while: each package list it reads gets a line, once. */
        const list = box.net && box.netSay ? /packagist\.org\/p2\/([^/]+\/[^/~]+)(~dev)?\.json$/.exec(m.url) : null;
        if (list && !list[2] && !box.netSeen.has(list[1])) { box.netSeen.add(list[1]); box.netSay('Reading ' + list[1], 'sys'); }
        answer.then((r) => port && port.postMessage(Object.assign({ type: 'net', req: m.req }, r), r.body ? [r.body] : []));
        return;
      }
      const p = box.pending.get(m.id);
      if (!p) return;
      if (m.type === 'out') p.out(m.stream === 'err' ? 'err' : 'out', String(m.text == null ? '' : m.text));
      else if (m.type === 'status') p.status(String(m.text || ''));
      else if (m.type === 'running') p.running();
      else if (m.type === 'serve-ready' && p.ready) p.ready(m);
      else if (m.type === 'serve-res' && p.res) p.res(m);
      else if (m.type === 'done') { box.pending.delete(m.id); p.resolve(m); }
    }
    window.addEventListener('message', (e) => {
      const d = e.data;
      if (!box.frame || e.source !== box.frame.contentWindow || !d || !box.token) return;
      if (d.__losPreview && d.token === box.token && box.handshake) {
        if (d.__losPreview === 'ready') box.frame.contentWindow.postMessage({ __losPreview: 'doc', token: box.token, doc: box.handshake.doc }, '*');
        else if (d.__losPreview === 'written') { const h = box.handshake; box.handshake = null; h.onWritten(); }
        return;
      }
      if (d.losPhp === box.token && d.crashed) box.stop('PHP stopped: ' + String(d.crashed).slice(0, 300) + ' It may have run out of memory.');
    });
    box.start = async (c) => {
      if (!workerSrc) workerSrc = await (await fetch(WORKER, { credentials: 'same-origin', cache: 'no-cache' })).text();
      box.comp = c;
      box.token = newToken();
      box.key = c.id + '@' + c.version;
      const ch = new MessageChannel();
      box.port = ch.port1;
      box.port.onmessage = onPort;
      const f = document.createElement('iframe');
      box.frame = f;
      f.setAttribute('sandbox', 'allow-scripts');
      f.setAttribute('aria-hidden', 'true');
      f.setAttribute('title', 'PHP');
      f.tabIndex = -1;
      f.style.display = 'none';
      f.inert = true;
      const hadFocus = document.activeElement;
      const page = new URL('apps/code/preview', (window.LOS_CONFIG && window.LOS_CONFIG.base) || location.origin + '/').href;
      const written = new Promise((ok) => { box.handshake = { doc: '<!doctype html><html><head><meta charset="utf-8"><script>' + FRAME_BOOT + '</script></head></html>', onWritten: ok }; });
      const refused = new Promise((ok) => f.addEventListener('load', () => setTimeout(ok, 3000), { once: true }));
      f.src = page + (page.includes('?') ? '&' : '?') + 't=' + box.token;
      document.body.appendChild(f);
      await Promise.race([written, refused, new Promise((ok) => setTimeout(ok, 15000))]);
      if (hadFocus && hadFocus !== document.body && document.activeElement !== hadFocus && (document.activeElement === document.body || document.activeElement === f)) hadFocus.focus({ preventScroll: true });
      if (box.frame !== f || box.handshake) {
        box.stop('PHP couldn’t start: this browser didn’t load its sandboxed frame. A browser extension such as an ad blocker, or an embedded browser, can block it. Try another browser, or allow liteos pages in the blocker.');
        return;
      }
      const meta = { id: c.id, name: c.name, version: c.version, base: c.base, files: Array.isArray(c.files) ? c.files.slice() : null };
      f.contentWindow.postMessage({ losPhp: box.token, src: workerSrc, comp: meta }, '*', [ch.port2]);
    };

    /** Starts the box for c unless it already runs c. -> whether it's running */
    box.ready = async (c) => {
      if (!box.frame || box.key !== c.id + '@' + c.version) {
        box.stop();
        try { await box.start(c); } catch (e) { box.stop(e.message); }
      }
      return !!box.port;
    };
    return box;
  }

  /** The box scripts run in; it closes after two minutes without a run, to give the memory back. */
  let idleTimer = 0;
  const cli = makeBox(() => clearTimeout(idleTimer));
  const stop = (why) => cli.stop(why);

  const mb = (n) => (n >= 1048576 ? Math.round(n / 1048576) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

  /** The PHP component, downloading it first if the person agrees. -> what OS.components.load gives, or null. */
  async function ensure(OS, say) {
    const info = await OS.components.info(NAME);
    if (!info) {
      say('PHP isn’t available here. An administrator can approve it in the Store.', 'err');
      return null;
    }
    if (!info.onDevice) {
      say(info.otherBuild
        ? info.name + ' isn’t on this device: it has ' + info.otherBuild.name + '. Getting ' + info.name + ' (' + mb(info.size) + ') replaces it for every account here.'
        : info.name + ' isn’t on this device yet. It downloads ' + mb(info.size) + ' once, for every account here.', 'sys');
      let shown = -1;
      const ok = await OS.components.get(NAME, {
        onProgress: (loaded, total) => {
          const pct = total ? Math.floor((loaded / total) * 10) * 10 : 0;
          if (pct !== shown) { shown = pct; say('Downloading PHP… ' + pct + '%', 'sys'); }
        },
      });
      if (!ok) { say('PHP wasn’t downloaded, so nothing ran.', 'sys'); return null; }
    } else if (info.update) {
      say(info.name + ' ' + info.version + ' is available. Update it in the Store (or Code’s Extensions), or keep using ' + info.onDevice + '.', 'sys');
    }
    return OS.components.load(NAME);
  }

  /**
   * The project copy kept on the device
   *
   * One IndexedDB database per account (liteos.projects.<account>), one record per file: { key: drive path, stamp:
   * 'mtime:size', buf }. A file whose time is within two seconds of the server's clock when it was listed isn't kept
   * (it could change again in the same second without its time changing). Without IndexedDB (blocked, a private
   * window), every run reads every file.
   */
  const STORE = 'files';
  let dbOpen = null;

  /** What the last copy of each folder kept, in this window: root -> Map(drive path -> { stamp, buf }). */
  const memo = new Map();

  function projectsDb() {
    if (!dbOpen) {
      dbOpen = new Promise((ok) => {
        const who = (window.LOS_CONFIG && window.LOS_CONFIG.account) || '';
        if (!who || !window.indexedDB) { ok(null); return; }
        let r;
        try { r = indexedDB.open('liteos.projects.' + who, 1); } catch (e) { ok(null); return; }
        r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'key' });
        r.onsuccess = () => ok(r.result);
        r.onerror = r.onblocked = () => ok(null);
      });
    }
    return dbOpen;
  }

  /** The kept files under a folder: Map(drive path -> { stamp, buf }). */
  async function keptUnder(root) {
    if (memo.has(root)) return memo.get(root);
    const db = await projectsDb();
    if (!db) return new Map();
    const top = root.endsWith('/') ? root : root + '/';
    return new Promise((ok) => {
      const out = new Map();
      try {
        const r = db.transaction(STORE).objectStore(STORE).getAll(IDBKeyRange.bound(top, top + '￿'));
        r.onsuccess = () => { r.result.forEach((x) => out.set(x.key, x)); ok(out); };
        r.onerror = () => ok(out);
      } catch (e) { ok(out); }
    });
  }

  /** Keeps records ({ key, stamp, buf }) and forgets keys, in one go. */
  async function keep(records, forget) {
    const db = await projectsDb();
    if (!db || (!records.length && !forget.length)) return;
    await new Promise((ok) => {
      try {
        const tx = db.transaction(STORE, 'readwrite');
        const st = tx.objectStore(STORE);
        records.forEach((x) => st.put(x));
        forget.forEach((k) => st.delete(k));
        tx.oncomplete = tx.onerror = tx.onabort = () => ok();
      } catch (e) { ok(); }
    });
  }

  /**
   * The folder's items, by path from root: [{ path, type, size, mtime }], from one fs.tree call, or folder by folder
   * where that isn't available (a guest's drive, another account's). -> { items, now, more } or null when root can't
   * be read.
   */
  async function listTree(OS, root, shallow) {
    if (OS.fs.tree) {
      try {
        const t = await OS.fs.tree(root, { skip: SKIP_DIRS, limit: MAX_FILES + MAX_DIRS });
        const items = shallow ? t.items.filter((x) => !x.path.includes('/')) : t.items;
        return { items, now: t.now || 0, more: !!t.more };
      } catch (e) { /* listed below, folder by folder */ }
    }
    const items = [];
    const queue = [''];
    let more = false;
    while (queue.length) {
      const rel = queue.shift();
      let entries;
      try { entries = await OS.fs.list(rel ? OS.util.join(root, rel) : root); } catch (e) {
        if (!rel) return null;
        continue;
      }
      for (const e of entries) {
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.type === 'dir') {
          if (SKIP_DIRS.includes(e.name) || shallow) continue;
          queue.push(r);
        }
        if (items.length >= MAX_FILES + MAX_DIRS) { more = true; queue.length = 0; break; }
        items.push({ path: r, type: e.type === 'dir' ? 'dir' : 'file', size: e.size || 0, mtime: e.mtime || 0 });
      }
    }
    return { items, now: 0, more };
  }

  /** The bytes of files (paths from root): many per request where the drive allows it. -> Map(path -> ArrayBuffer) */
  async function readMany(OS, root, paths, progress, big) {
    const out = new Map();

    /** Files over the bulk read's 16 MB are read one by one; the rest many at a time. */
    let left = big ? paths.filter((p) => !big.has(p)) : paths.slice();
    const single = big ? paths.filter((p) => big.has(p)) : [];
    for (const p of single) {
      try { out.set(p, await (await OS.fs.readBlob(OS.util.join(root, p))).arrayBuffer()); } catch (e) { /* left out */ }
    }
    if (OS.fs.bundle) {
      try {
        while (left.length) {
          const got = await OS.fs.bundle(root, left.slice(0, 5000));
          if (!got.size) break;
          got.forEach((buf, path) => out.set(path, buf));
          left = left.filter((p) => !got.has(p));
          progress(out.size);
        }

        /** What the drive didn't send (gone since it was listed) is left out. */
        return out;
      } catch (e) { left = paths.filter((p) => !out.has(p)); }
    }
    for (let i = 0; i < left.length; i += READ_AT_ONCE) {
      await Promise.all(left.slice(i, i + READ_AT_ONCE).map((p) => OS.fs.readBlob(OS.util.join(root, p)).then((b) => b.arrayBuffer()).then((buf) => out.set(p, buf), () => { /* left out */ })));
      progress(out.size);
    }
    return out;
  }

  /**
   * The project's files, by path from root, as bytes, and its folders. Files unchanged since the last run come from the
   * copy kept on the device. -> { files: { path: ArrayBuffer }, dirs: [path], note } or null when root can't be read.
   */
  async function readProject(OS, root, say) {
    const shallow = TOP_LEVEL.test(root);
    const tree = await listTree(OS, root, shallow);
    if (!tree) { say('Couldn’t read the folder ' + root + '.', 'err'); return null; }
    const files = {};
    const dirs = [];
    const want = [];

    /**
     * Files on the drive that aren't copied in (too large, past the limits, in a folder left out): PHP doesn't see
     * them, and nothing it writes under their names is ever saved over them.
     */
    const skipped = new Map();
    let total = 0;
    let note = tree.more ? 'The folder has more than ' + MAX_FILES.toLocaleString('en') + ' files; only the first were copied in.' : '';
    for (const x of tree.items) {
      if (x.type === 'dir') {
        if (dirs.length >= MAX_DIRS) { note = 'The folder has more than ' + MAX_DIRS.toLocaleString('en') + ' subfolders; only the first were copied in.'; continue; }
        dirs.push(x.path);
        continue;
      }
      if ((x.size || 0) > MAX_READ) { skipped.set(x.path, x.size || 0); continue; }
      if (want.length >= MAX_FILES || total + (x.size || 0) > MAX_TOTAL) { skipped.set(x.path, x.size || 0); note = 'The folder has more than ' + MAX_FILES.toLocaleString('en') + ' files or 256 MB; only the first were copied in.'; continue; }
      total += x.size || 0;
      want.push(x);
    }

    /** A folder's subfolders were dropped when it was over the limit: its files go too, as before. */
    const dirSet = new Set([''].concat(dirs));
    const top = root.endsWith('/') ? root : root + '/';
    const kept = await keptUnder(root);
    const need = [];
    for (const x of want) {
      const dir = x.path.includes('/') ? x.path.slice(0, x.path.lastIndexOf('/')) : '';
      if (!dirSet.has(dir)) { skipped.set(x.path, x.size || 0); continue; }
      const k = kept.get(top + x.path);
      if (k && k.stamp === x.mtime + ':' + x.size && k.buf) files[x.path] = k.buf;
      else need.push(x);
    }
    if (need.length) {
      const big = need.length > 200;
      if (big) say('Copying ' + need.length.toLocaleString('en') + ' files in…', 'sys');
      let shown = 0;
      const bigFiles = new Set(need.filter((x) => (x.size || 0) > MAX_BINARY).map((x) => x.path));
      const got = await readMany(OS, root, need.map((x) => x.path), (n) => {
        if (big && n - shown >= 2000) { shown = n; say('Copied ' + n.toLocaleString('en') + ' of ' + need.length.toLocaleString('en') + ' files…', 'sys'); }
      }, bigFiles);
      const records = [];
      for (const x of need) {
        const buf = got.get(x.path);
        if (!buf) continue;
        files[x.path] = buf;
        if (!tree.now || x.mtime < tree.now - 2) records.push({ key: top + x.path, stamp: x.mtime + ':' + x.size, buf });
      }
      const forget = [...kept.keys()].filter((k) => !(k.slice(top.length) in files));
      await keep(records, forget);
      forget.forEach((k) => kept.delete(k));
      records.forEach((x) => kept.set(x.key, x));
    }
    memo.set(root, kept);

    /** Large files are named, so a script that can't find one says why. */
    const named = (list) => list.slice(0, 5).map(([p, size]) => p + ' (' + mb(size) + ')').join(', ') + (list.length > 5 ? ' and ' + (list.length - 5) + ' more' : '');
    const large = [...skipped].filter(([, size]) => size > MAX_READ);
    if (large.length) {
      note = (note ? note + ' ' : '') + (large.length === 1 ? 'This file is' : 'These files are') + ' larger than 128 MB, so PHP can’t see ' + (large.length === 1 ? 'it' : 'them') + ' and nothing replaces ' + (large.length === 1 ? 'it' : 'them') + ' on your drive: ' + named(large) + '.';
    }
    const readOnly = want.filter((x) => (x.size || 0) > MAX_BINARY && x.path in files).map((x) => [x.path, x.size]);
    if (readOnly.length) {
      note = (note ? note + ' ' : '') + 'PHP can read ' + named(readOnly) + ', but changes it makes to ' + (readOnly.length === 1 ? 'it aren’t' : 'them aren’t') + ' saved: files over 16 MB can’t be saved back yet.';
    }

    /** When the folder couldn't all be listed, a file PHP creates may already be on the drive: saveBack checks first. */
    return { files, dirs, note, skipped, partial: !!tree.more };
  }

  /**
   * Composer
   *
   * One download for Composer through the LiteOS server's package relay (/os/net/package), which reaches package hosts
   * only. -> { status, headers, body: ArrayBuffer } or { error }
   */
  async function relayFetch(url, headers) {
    if (typeof url !== 'string' || !/^https:\/\//i.test(url) || !window.LOS_endpoint) return { error: 'Only https addresses can be fetched.' };
    const send = {};
    for (const k of ['accept', 'if-modified-since', 'if-none-match', 'user-agent']) if (headers[k]) send['X-Los-' + k] = String(headers[k]).slice(0, 500);

    /**
     * A passing failure of the relay itself (no answer, or a server error before the host was asked) is tried again,
     * twice.
     */
    for (let attempt = 0; ; attempt++) {
      let result;
      let again = false;
      try {
        const res = await fetch(window.LOS_endpoint('net.package') + '?url=' + encodeURIComponent(url), { credentials: 'same-origin', headers: send });
        let kept = {};
        try { kept = JSON.parse(res.headers.get('X-Los-Headers') || '{}'); } catch (e) { kept = {}; }
        const body = await res.arrayBuffer();
        if (!res.headers.get('X-Los-Headers') && !res.ok) {
          let message = 'The package relay refused ' + url + ' (' + res.status + ').';
          try { message = JSON.parse(new TextDecoder().decode(body)).message || message; } catch (e) { /* not JSON */ }
          result = { error: message };
          again = res.status >= 500;
        } else result = { status: res.status, headers: kept, body };
      } catch (e) { result = { error: 'Couldn’t reach the package relay: ' + e.message }; again = true; }
      if (!again || attempt >= 2) return result;
      await new Promise((ok) => setTimeout(ok, 600 * (attempt + 1)));
    }
  }

  /** Set once Composer's curl downloader failed in this window: later runs download one at a time. */
  let curlFailed = false;
  const COMPOSER_URL = 'https://getcomposer.org/download/latest-stable/composer.phar';
  const TOOLS_CACHE = 'liteos-tools';
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

  /**
   * composer.phar, downloaded once through the relay from getcomposer.org, checked against the checksum published
   * beside it, and kept in this browser's Cache Storage for every account (it holds nobody's data). update: true
   * fetches the latest again. -> ArrayBuffer or null.
   */
  async function composerPhar(say, update) {
    let cache = null;
    try { cache = await caches.open(TOOLS_CACHE); } catch (e) { cache = null; }
    if (cache && !update) {
      const hit = await cache.match(COMPOSER_URL);
      if (hit) return hit.arrayBuffer();
    }
    say('Downloading Composer from getcomposer.org…', 'sys');
    const [phar, sum] = await Promise.all([relayFetch(COMPOSER_URL, {}), relayFetch(COMPOSER_URL + '.sha256sum', {})]);
    if (phar.error || phar.status !== 200) { say('Couldn’t download Composer: ' + (phar.error || 'status ' + phar.status) + '.', 'err'); return null; }
    const want = sum.body ? new TextDecoder().decode(sum.body).trim().split(/\s+/)[0].toLowerCase() : '';
    const got = hex(await crypto.subtle.digest('SHA-256', phar.body));
    if (!/^[0-9a-f]{64}$/.test(want) || want !== got) { say('The Composer download didn’t match its published checksum, so it wasn’t used.', 'err'); return null; }
    if (cache) { try { await cache.put(COMPOSER_URL, new Response(phar.body.slice(0))); } catch (e) { /* kept for this run only */ } }
    return phar.body;
  }

  /**
   * Composer's home in the sandbox: its settings, and a global plugin installed by hand (its files, installed.json and
   * the global composer.json Composer reads them from). The plugin listens to Composer's pre-download event and asks
   * for every https address over plain http: the request then reaches the worker's socket as plain HTTP, and the
   * package relay fetches the same address over https on the server. disable-tls and secure-http let Composer use
   * plain http at all. -> { absolute path: text }
   */
  function composerHome(home) {
    const plugin = [
      '<?php',
      'namespace LiteOS\\ComposerRelay;',
      'use Composer\\Composer;',
      'use Composer\\EventDispatcher\\EventSubscriberInterface;',
      'use Composer\\IO\\IOInterface;',
      'use Composer\\Plugin\\PluginEvents;',
      'use Composer\\Plugin\\PluginInterface;',
      'use Composer\\Plugin\\PreFileDownloadEvent;',
      '/** Every download over plain http inside the sandbox; LiteOS fetches it over https outside it. */',
      'class Plugin implements PluginInterface, EventSubscriberInterface {',
      '    public function activate(Composer $composer, IOInterface $io): void {}',
      '    public function deactivate(Composer $composer, IOInterface $io): void {}',
      '    public function uninstall(Composer $composer, IOInterface $io): void {}',
      '    public static function getSubscribedEvents(): array { return [PluginEvents::PRE_FILE_DOWNLOAD => [\'toPlainHttp\', 10000]]; }',
      '    public function toPlainHttp(PreFileDownloadEvent $event): void {',
      '        $url = $event->getProcessedUrl();',
      '        if (strncasecmp($url, \'https://\', 8) === 0) { $event->setProcessedUrl(\'http://\' . substr($url, 8)); }',
      '    }',
      '}',
    ].join('\n') + '\n';
    const name = 'liteos/composer-relay';
    const pkg = {
      name, version: '1.0.0', version_normalized: '1.0.0.0', type: 'composer-plugin',
      require: { 'composer-plugin-api': '^2.0' },
      extra: { class: 'LiteOS\\ComposerRelay\\Plugin' },
      autoload: { 'psr-4': { 'LiteOS\\ComposerRelay\\': 'src/' } },
      'install-path': '../liteos/composer-relay',
    };
    return {
      [home + '/config.json']: JSON.stringify({ config: { 'disable-tls': true, 'secure-http': false, 'process-timeout': 0, 'allow-plugins': { [name]: true } } }),
      [home + '/composer.json']: JSON.stringify({ require: { [name]: '1.0.0' }, config: { 'allow-plugins': { [name]: true } } }),
      [home + '/vendor/composer/installed.json']: JSON.stringify({ packages: [pkg], dev: false, 'dev-package-names': [] }),
      [home + '/vendor/liteos/composer-relay/src/Plugin.php']: plugin,
      [home + '/vendor/liteos/composer-relay/composer.json']: JSON.stringify({ name, type: 'composer-plugin', require: pkg.require, extra: pkg.extra, autoload: pkg.autoload }),
    };
  }

  /**
   * composer <args>: Composer itself (composer.phar) run by PHP in the sandbox, in the project folder, with the package
   * relay as its network. It runs with disable-tls (the relay fetches every address over https) and no interaction,
   * and has no time limit of its own beyond a long one. o: { root, cwd, args, say, alive, changed }. -> exit status.
   */
  async function composer(OS, o) {
    if (o.args[0] === 'self-update' || o.args[0] === 'selfupdate') {
      const phar = await composerPhar(o.say, true);
      if (phar) o.say('Composer is up to date (' + Math.round(phar.byteLength / 1024) + ' KB).', 'sys');
      return phar ? 0 : 1;
    }
    const phar = await composerPhar(o.say, false);
    if (!phar) return 1;
    const home = '/internal/composer/home';

    /**
     * Composer's curl downloader fetches several package lists and archives at once over the worker's sockets. Should
     * it fail here (a curl error), the same command runs again with PHP's own streams, one download at a time, and this
     * window keeps to those from then on.
     *
     * - plainErrors: Composer writes its progress to stderr, as most tools do: shown as ordinary output, not as errors.
     * - hide: Composer's warnings about running without TLS: it does so only inside the sandbox, where its plain
     *   requests reach the worker; the relay fetches every address over https with certificates checked, so they'd
     *   mislead.
     */
    const once = (parallel, say) => run(OS, {
      root: o.root, cwd: o.cwd,
      argv: (parallel ? [] : ['-d', 'disable_functions=curl_multi_init,curl_multi_exec']).concat(['/internal/composer/composer.phar'], o.args),
      extra: Object.assign({ '/internal/composer/composer.phar': phar }, composerHome(home)),
      env: {
        COMPOSER_HOME: home, COMPOSER_CACHE_DIR: '/internal/composer/cache', COMPOSER_NO_INTERACTION: '1',
        COMPOSER_DISABLE_XDEBUG_WARN: '1', COMPOSER_ALLOW_SUPERUSER: '1', COMPOSER_NO_AUDIT: '1',
      },
      net: true,
      plainErrors: true,
      hide: /^(Warning: )?(You are running Composer with SSL\/TLS protection disabled\.|Accessing \S+ over http which is an insecure protocol\.)\s*$/,
      say, alive: o.alive, changed: o.changed, limit: 1800, where: '',
    });
    if (!curlFailed) {
      let sawCurl = false;
      const code = await once(true, (text, cls) => { if (/curl error \d+/i.test(text)) sawCurl = true; o.say(text, cls); });
      if (code === 0 || code === 130 || !sawCurl || (o.alive && !o.alive())) return code;
      curlFailed = true;
      o.say('Parallel downloads didn’t work here, so Composer runs again, one download at a time.', 'sys');
    }
    return once(false, o.say);
  }

  /**
   * Runs PHP's command-line interpreter. o: {
   *   root: the project folder copied in (a drive path),
   *   cwd: the folder PHP starts in, a drive path inside root (root when not given),
   *   argv: the arguments after "php", with paths already made relative to cwd,
   *   script: the script's drive path, copied in even when it isn't a known text type,
   *   bare: true copies nothing in (php -m, php -i),
   *   say(text, cls) prints ('err' for errors, 'sys' for notes), alive() is false once the person pressed Ctrl+C,
   *   changed(dir) after files were saved, limit: seconds a run may take (0 for no limit), where: the limit's setting,
   * } -> exit status.
   */
  async function run(OS, o) {
    const say = o.say;
    const c = await ensure(OS, say);
    if (!c) return 1;
    const root = o.root;
    const top = root.endsWith('/') ? root : root + '/';
    const cwd = o.cwd && o.cwd !== root && o.cwd.startsWith(top) ? o.cwd.slice(top.length) : '';
    const project = o.bare ? { files: {}, dirs: [], note: '' } : await readProject(OS, root, say);
    if (!project) return 1;
    if (project.note) say(project.note, 'sys');
    if (o.script && o.script.startsWith(top) && !(o.script.slice(top.length) in project.files)) {
      try {
        const f = await OS.fs.read(o.script, { track: false });
        if ((f.size || String(f.content || '').length) > MAX_FILE) { say(OS.util.basename(o.script) + ' is larger than 1 MB.', 'err'); return 1; }
        project.files[o.script.slice(top.length)] = String(f.content || '');
      } catch (e) { say(OS.util.basename(o.script) + ': no such file.', 'err'); return 1; }
    }

    clearTimeout(idleTimer);
    if (!(await cli.ready(c))) { say(cli.why || 'PHP couldn’t start.', 'err'); return 1; }
    const id = ++seq;
    const limit = Math.max(0, +o.limit || 0);
    let limitTimer = 0;
    let line = { out: '', err: '' };

    /** Output comes in pieces; whole lines are printed as they're done, the rest when the run ends. */
    const out = (stream, text) => {
      const parts = (line[stream] + text).split('\n');
      line[stream] = parts.pop();

      /**
       * A carriage return redraws the line, as progress bars do: what a terminal would end up showing is the text after
       * the last one. A line that is only a redrawn bar is left out.
       */
      parts.forEach((l) => {
        const cr = l.lastIndexOf(String.fromCharCode(13));
        const shown = cr >= 0 ? l.slice(cr + 1) : l;
        if (cr >= 0 && !shown.trim()) return;

        /** A tool's progress bar printed as text, its states side by side ("0 [>---]  0 [->--]"): only noise here. */
        if (o.plainErrors && /^(\s*\d+(\/\d+)?\s*\[[-=>.\s]*\]\s*(\d+%)?)+\s*$/.test(shown)) return;
        if (o.hide && o.hide.test(shown)) return;
        say(shown.replace(new RegExp(String.fromCharCode(27) + '\\[[0-9;]*[A-Za-z]', 'g'), ''), stream === 'err' && !o.plainErrors ? 'err' : '');
      });
    };
    const done = new Promise((resolve) => {
      cli.pending.set(id, {
        resolve,
        out,
        status: (text) => say(text, 'sys'),
        running: () => { clearTimeout(limitTimer); if (limit) limitTimer = setTimeout(() => stop('Stopped: the script ran for more than ' + limit + ' seconds.' + (o.where ? ' Change the limit in ' + o.where + '.' : '')), limit * 1000); },
      });
    });
    cli.net = !!o.net;
    cli.netSay = o.net ? say : null;
    cli.netSeen = new Set();
    cli.post({ type: 'run', id, argv: o.argv, cwd, files: project.files, dirs: project.dirs, extra: o.extra || null, env: o.env || null, net: !!o.net });
    const watch = setInterval(() => { if (o.alive && !o.alive()) { clearInterval(watch); stop(); } }, 200);
    const r = await done;
    cli.net = false;
    cli.netSay = null;
    clearInterval(watch);
    clearTimeout(limitTimer);
    if (line.out) say(line.out, '');
    if (line.err) say(line.err, o.plainErrors ? '' : 'err');
    if (cli.frame) idleTimer = setTimeout(() => stop(), IDLE_MS);
    if (r.stopped) return 130;
    if (r.error) String(r.error).split('\n').forEach((l) => say(l, 'err'));
    await saveBack(OS, root, project, r.files, o, r.removed);
    return r.ok ? 0 : (Number.isInteger(r.code) && r.code > 0 ? r.code : 1);
  }

  const bytes = (v) => (typeof v === 'string' ? new TextEncoder().encode(v) : new Uint8Array(v));
  const sizeOf = (v) => (typeof v === 'string' ? v.length : v.byteLength);

  function same(a, b) {
    if (a === b) return true;
    if (a === undefined || b === undefined) return false;
    if (typeof a === 'string' && typeof b === 'string') return false;
    const x = bytes(a);
    const y = bytes(b);
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  }

  function base64(buf) {
    const u = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }

  /**
   * What the run changed, written back under root: the files it created or changed (text as a string, others as an
   * ArrayBuffer) and the files and folders it removed, each part of every path a plain name. Folders are made as
   * needed, so a new vendor/ folder from Composer is saved too. Many files go in a few requests (fs.writeMany) where
   * the drive allows it; removed items go to the Trash in one. A few files are listed by name; many are summed up by
   * folder.
   */
  async function saveBack(OS, root, project, after, o, removed) {
    const writes = [];
    let total = 0;
    for (const [path, value] of Object.entries(after && typeof after === 'object' ? after : {})) {
      const parts = String(path).split('/');
      const text = typeof value === 'string';
      if (!parts.every((p) => PLAIN.test(p))) continue;
      if (value && value.tooLarge) { o.say('Didn’t save ' + path + ': it’s larger than 16 MB.', 'sys'); continue; }
      if (!(text || value instanceof ArrayBuffer) || same(project.files[path], value)) continue;
      if (project.skipped && project.skipped.has(path)) {
        o.say('Didn’t save ' + path + ': the file on your drive wasn’t copied in (it’s ' + mb(project.skipped.get(path)) + '), so this would have replaced it.', 'err');
        continue;
      }
      if (sizeOf(value) > MAX_BINARY) { o.say('Didn’t save ' + path + ': it’s larger than 16 MB.', 'sys'); continue; }
      if (writes.length >= MAX_FILES) { o.say('More than ' + MAX_FILES.toLocaleString('en') + ' files changed; the rest weren’t saved.', 'err'); break; }
      if ((total += sizeOf(value)) > MAX_TOTAL) { o.say('More than 256 MB of files changed; the rest weren’t saved.', 'err'); break; }
      writes.push({ path, data: value, isNew: !(path in project.files) });
    }

    /**
     * A folder too large to list whole: a "new" file may be one that was never listed. Each is looked up first, and
     * one that is there is left alone.
     */
    if (project.partial) {
      for (const w of writes.filter((x) => x.isNew)) {
        let there = false;
        try { await OS.fs.stat(OS.util.join(root, w.path)); there = true; } catch (e) { /* not there: saved */ }
        if (there) { o.say('Didn’t save ' + w.path + ': a file with that name is already on your drive and wasn’t copied in.', 'err'); writes.splice(writes.indexOf(w), 1); }
      }
    }
    const dirsOf = (path) => { const out = []; const parts = path.split('/'); for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/')); return out; };
    const saved = [];
    if (writes.length > 1 && OS.fs.writeMany) {
      if (writes.length > 200) o.say('Saving ' + writes.length.toLocaleString('en') + ' files…', 'sys');
      try {
        await OS.fs.writeMany(root, writes.map((w) => ({ path: w.path, data: w.data })));
        saved.push(...writes);
      } catch (e) { o.say('Couldn’t save the files: ' + e.message, 'err'); }
    } else {
      const known = new Set([''].concat(project.dirs));
      for (const w of writes) {
        try {
          for (const d of dirsOf(w.path)) if (!known.has(d)) { try { await OS.fs.mkdir(OS.util.join(root, d)); } catch (e) { /* there already */ } known.add(d); }
          const to = OS.util.join(root, w.path);
          await (typeof w.data === 'string' ? OS.fs.write(to, w.data) : OS.fs.writeBase64(to, base64(w.data)));
          saved.push(w);
        } catch (e) { o.say('Couldn’t save ' + w.path + ': ' + e.message, 'err'); }
      }
    }
    for (const w of saved) {
      project.files[w.path] = w.data;
      for (const d of dirsOf(w.path)) if (!project.dirs.includes(d)) project.dirs.push(d);
    }

    /** Removed: only what the project had (files copied in, or saved since), to the Trash. */
    const dirSet = new Set(project.dirs);
    const gone = (removed || []).filter((p) => String(p).split('/').every((x) => PLAIN.test(x)) && (p in project.files || dirSet.has(p)));
    if (gone.length) {
      try {
        await OS.fs.remove(gone.map((p) => OS.util.join(root, p)));
        for (const p of gone) {
          delete project.files[p];
          for (const f of Object.keys(project.files)) if (f.startsWith(p + '/')) delete project.files[f];
          project.dirs = project.dirs.filter((d) => d !== p && !d.startsWith(p + '/'));
        }
      } catch (e) { o.say('Couldn’t remove ' + gone.join(', ') + ': ' + e.message, 'err'); }
    }

    /** What happened, as a desktop's file list would show it: by name when few, by top folder when many. */
    const report = (list, verb) => {
      if (!list.length) return;
      if (list.length <= 12) { list.forEach((x) => o.say(verb(x) + ' ' + x.path, 'sys')); return; }
      const byTop = new Map();
      list.forEach((x) => { const top = x.path.includes('/') ? x.path.slice(0, x.path.indexOf('/')) + '/' : x.path; byTop.set(top, (byTop.get(top) || 0) + 1); });
      byTop.forEach((n, top) => o.say(verb(list.find((x) => x.path === top || x.path.startsWith(top))) + ' ' + (n > 1 ? n.toLocaleString('en') + ' files in ' + top : top), 'sys'));
    };
    report(saved, (w) => (w && w.isNew ? 'Created' : 'Saved'));
    report(gone.map((p) => ({ path: p })), () => 'Removed');
    if (o.changed && (saved.length || gone.length)) {
      const tops = new Set(saved.map((w) => w.path).concat(gone).map((p) => (p.includes('/') ? OS.util.join(root, p.slice(0, p.lastIndexOf('/'))) : root)));
      if (tops.size > 20) o.changed(root); else tops.forEach((d) => o.changed(d));
    }
  }

  /**
   * php -S
   *
   * A Set-Cookie header into the jar (name -> { value, http }); an expired or emptied cookie leaves it.
   */
  function setCookieInto(jar, line, fromPage) {
    const parts = String(line).split(';');
    const eq = parts[0].indexOf('=');
    if (eq < 1) return;
    const name = parts[0].slice(0, eq).trim();
    const value = parts[0].slice(eq + 1).trim();
    let gone = false;
    let http = false;
    for (const p of parts.slice(1)) {
      const [k, v] = p.split('=').map((x) => (x || '').trim());
      const key = k.toLowerCase();
      if (key === 'httponly') http = true;
      else if (key === 'max-age' && +v <= 0) gone = true;
      else if (key === 'expires' && Date.parse(v) <= Date.now()) gone = true;
    }
    if (fromPage && jar.has(name) && jar.get(name).http) return;
    if (gone || value === '' || value === 'deleted') jar.delete(name);
    else jar.set(name, { value, http });
  }

  const pad = (n) => String(n).padStart(2, '0');

  /** The time as PHP's built-in server prints it: Sat Dec  5 14:30:01 2026. */
  function logTime(d) {
    const day = d.toLocaleDateString('en-US', { weekday: 'short' });
    const mon = d.toLocaleDateString('en-US', { month: 'short' });
    return day + ' ' + mon + ' ' + String(d.getDate()).padStart(2, ' ') + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + ' ' + d.getFullYear();
  }

  /**
   * php -S: a development server on http://localhost:<port> (localhost/localhost.js), in a box of its own
   * so a script stopped elsewhere never stops it. It serves until the person presses Ctrl+C or the window closes.
   * o: {
   *   root: the project folder copied in; docroot: the folder it serves (inside root); router: a router script or '';
   *   port; say(text, cls); alive() false after Ctrl+C; changed(dir); limit: seconds one request may take (0: none);
   *   where: the limit's setting,
   * } -> exit status once it stops.
   */
  async function serve(OS, o) {
    const say = o.say;
    const L = window.LOS_localhost;
    if (!L) { say('This app can’t run servers.', 'err'); return 1; }
    if (await L.taken(o.port)) { say('[' + logTime(new Date()) + '] Failed to listen on localhost:' + o.port + ' (reason: Address already in use)', 'err'); return 1; }
    const c = await ensure(OS, say);
    if (!c) return 1;
    const root = o.root;
    const top = root.endsWith('/') ? root : root + '/';
    const rel = (p) => (p && p !== root && p.startsWith(top) ? p.slice(top.length) : '');
    const project = await readProject(OS, root, say);
    if (!project) return 1;
    if (project.note) say(project.note, 'sys');
    if (o.router && !(rel(o.router) in project.files)) {
      try { project.files[rel(o.router)] = String((await OS.fs.read(o.router, { track: false })).content || ''); } catch (e) { say('Could not open input file: ' + OS.util.basename(o.router), 'err'); return 1; }
    }

    const box = makeBox();
    if (!(await box.ready(c))) { say(box.why || 'PHP couldn’t start.', 'err'); return 1; }
    const id = ++seq;
    const limit = Math.max(0, +o.limit || 0);
    const jar = new Map();
    const waits = new Map();
    let rq = 0;
    let onReady = null;
    let ended = null;
    const done = new Promise((ok) => { ended = ok; });
    box.pending.set(id, {
      resolve: (m) => { for (const w of waits.values()) w({ status: 502, headers: {}, body: new ArrayBuffer(0), errors: '' }); waits.clear(); ended(m); },
      out: () => {}, running: () => {},
      status: (text) => say(text, 'sys'),
      ready: (m) => { if (onReady) onReady(m); },
      res: (m) => { const w = waits.get(m.req); if (w) { waits.delete(m.req); w(m); } },
    });
    const ready = await Promise.race([
      new Promise((ok) => { onReady = ok; box.post({ type: 'serve-start', id, files: project.files, dirs: project.dirs, docroot: rel(o.docroot), router: o.router ? rel(o.router) : '', port: o.port }); }),
      done.then((m) => ({ error: (m && m.error) || 'PHP stopped.' })),
    ]);
    if (ready.error) { say(ready.error, 'err'); box.stop(); return 1; }

    const cookieLine = (all) => [...jar].filter(([, v]) => all || !v.http).map(([k, v]) => k + '=' + v.value).join('; ');
    say('[' + logTime(new Date()) + '] PHP ' + ready.version + ' Development Server (http://localhost:' + o.port + ') started');
    say('Ctrl+click http://localhost:' + o.port + ' to open it in the Browser. Only LiteOS windows on this device can reach it; press Ctrl+C to stop.', 'sys');

    /**
     * As php -S reads the files on each request, the server picks up what changed on the drive (edited in Code,
     * added, deleted) before a request: one listing and only the changed files, at most every 300 ms (a page's own
     * files, asked for together, share one look). The worker applies it before the requests that follow it.
     */
    let lastSync = Date.now();
    let syncing = null;
    function sync() {
      if (syncing) return syncing;
      if (Date.now() - lastSync < 300) return Promise.resolve();
      syncing = (async () => {
        const now = await readProject(OS, root, () => {});
        if (!now || !box.port) return;
        project.skipped = now.skipped;
        project.partial = now.partial;
        const files = {};
        for (const [path, buf] of Object.entries(now.files)) if (!same(project.files[path], buf)) files[path] = buf;
        const removed = Object.keys(project.files).filter((path) => !(path in now.files));
        const dirs = now.dirs.filter((d) => !project.dirs.includes(d));
        if (!Object.keys(files).length && !removed.length && !dirs.length) return;
        box.post({ type: 'serve-sync', id, files, removed, dirs });
        Object.assign(project.files, files);
        removed.forEach((path) => delete project.files[path]);
        project.dirs = project.dirs.concat(dirs);
      })().catch(() => { /* the drive can't be reached: serve what's there */ }).finally(() => { lastSync = Date.now(); syncing = null; });
      return syncing;
    }

    /** One request from a viewer: the jar's cookies go with it, and its Set-Cookie headers come back into the jar. */
    async function handle(req) {
      if (!box.port) return { status: 502, headers: {}, body: new ArrayBuffer(0), cookies: '' };
      await sync();
      if (!box.port) return { status: 502, headers: {}, body: new ArrayBuffer(0), cookies: '' };
      const headers = Object.assign({}, req.headers || {});
      const cookie = cookieLine(true);
      if (cookie) headers.cookie = cookie;
      const r = ++rq;
      let timer = 0;
      const m = await new Promise((ok) => {
        waits.set(r, ok);
        const body = req.body instanceof ArrayBuffer ? req.body : null;
        box.post({ type: 'serve-req', id, req: r, request: { method: req.method || 'GET', url: req.url || '/', headers, body } }, body ? [body] : []);
        if (limit) timer = setTimeout(() => box.stop('Stopped: a request ran for more than ' + limit + ' seconds, so the server stopped.' + (o.where ? ' Change the limit in ' + o.where + '.' : '')), limit * 1000);
      });
      clearTimeout(timer);
      (m.headers && m.headers['set-cookie'] || []).forEach((line) => setCookieInto(jar, line, false));
      say('[' + logTime(new Date()) + '] 127.0.0.1:' + (49152 + (r % 16000)) + ' [' + m.status + ']: ' + (req.method || 'GET') + ' ' + (req.url || '/'), m.status >= 400 ? 'err' : '');
      if (m.errors) String(m.errors).replace(/\n$/, '').split('\n').forEach((l) => l && say(l, 'err'));
      if ((m.files && Object.keys(m.files).length) || (m.removed && m.removed.length)) await saveBack(OS, root, project, m.files, o, m.removed);
      const out = Object.assign({}, m.headers || {});
      delete out['set-cookie'];
      delete out['x-los-static'];
      return { status: m.status, headers: out, body: m.body, cookies: cookieLine(false) };
    }

    const unhost = L.host(o.port, { handle, setCookie: (text) => setCookieInto(jar, text, true) });
    const watch = setInterval(() => { if (o.alive && !o.alive()) { clearInterval(watch); box.stop(); } }, 200);
    const end = await done;
    clearInterval(watch);
    unhost();
    if (end && end.stopped) return 130;
    if (end && end.error) say(String(end.error), 'err');
    return 1;
  }

  /**
   * php --version without starting PHP: the version of the approved component, from its catalog entry.
   * -> { text, note } or null when no PHP is approved for this account.
   */
  async function version(OS) {
    const info = await OS.components.info(NAME);
    if (!info) return null;
    return {
      text: 'PHP ' + info.version + ' (cli) for WebAssembly, ' + info.name,
      note: info.onDevice ? '' : 'Not on this device yet: it downloads ' + mb(info.size) + ' the first time PHP runs.',
    };
  }

  window.LOS_php = { run, serve, composer, version, stop: () => stop() };
})();
