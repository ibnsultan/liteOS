/**
 * PHP worker
 *
 * Runs PHP for LiteOS apps (php.js beside it) in a background thread, with the PHP component on this device
 * (OS.components, "runtime.php": a PHP build for WebAssembly from the WordPress Playground project). Like the Python
 * worker, it runs inside a sandboxed frame with an opaque origin (Code's preview page and its policy), so it has no
 * LiteOS session and no browser storage of LiteOS's: every file of the component comes from the app over the private
 * channel (MessagePort) it is given. The network is switched off (fetch fails, no XMLHttpRequest, no importScripts),
 * and PHP's own sockets go nowhere.
 *
 * The component has two builds: jspi/ for browsers with JavaScript Promise Integration and asyncify/ for the others.
 * php.mjs (the runtime's JavaScript side) and the build's loader are imported from blobs; the loader's
 * import.meta.url is pointed at the component's address first, since a blob has no folder. The WebAssembly is
 * compiled once; each run gets a fresh PHP from it, because PHP's command-line interpreter can't be used again after
 * it exits.
 *
 * Messages in (on the port): { type: 'run', id, argv, cwd, files: { path: text | ArrayBuffer } },
 * { type: 'file', req, buf | error }.
 * Messages out: { type: 'file', req, name } (asks for a component file), { type: 'status', id, text },
 * { type: 'running', id } (PHP itself starts), { type: 'out', id, stream: 'out' | 'err', text },
 * { type: 'done', id, ok, code, error, files: { path: text | ArrayBuffer } } (files the run created or changed: text
 * when it is UTF-8 without NUL bytes, the bytes otherwise).
 */
const HOME = '/project';

/** Files larger than this aren't sent back (php.js says so and doesn't save them). */
const MAX_BACK_SIZE = 16 * 1048576;
const MAX_BACK = 25000;

/**
 * Errors and warnings go to STDERR once (the build also logs them, which would print each twice). They come first,
 * so a person's own -d settings win.
 */
const ERRORS = ['-d', 'display_errors=stderr', '-d', 'log_errors=0'];

let comp = null;
let port = null;
let booting = null;
let uni = null;
let loader = null;
let wasm = null;
let mode = '';
let req = 0;
const asked = new Map();

const post = (m) => port.postMessage(m);

/** A component file from the app. -> ArrayBuffer */
function file(name) {
  return new Promise((resolve, reject) => {
    const r = ++req;
    asked.set(r, { resolve, reject, name });
    post({ type: 'file', req: r, name });
  });
}

/** The component's file in folder dir whose name matches re, from its list of files. */
function pick(dir, re) {
  const name = (comp.files || []).find((n) => n.startsWith(dir + '/') && re.test(n.slice(dir.length + 1)));
  if (!name) throw new Error(comp.name + ' has no ' + dir + ' build.');
  return name;
}

/** Loads the runtime's JavaScript and compiles the WebAssembly, once. */
async function boot() {
  const noNet = () => Promise.reject(new TypeError('PHP scripts in LiteOS can’t use the network.'));
  self.fetch = noNet;
  self.XMLHttpRequest = undefined;
  self.importScripts = () => { throw new TypeError('importScripts isn’t available to PHP scripts in LiteOS.'); };
  if (!('setImmediate' in self)) self.setImmediate = (fn) => setTimeout(fn, 0);
  mode = typeof WebAssembly.Suspending === 'function' ? 'jspi' : 'asyncify';
  const loaderName = pick(mode, /^php_\d+_\d+\.js$/);
  const wasmName = pick(mode, /^[\d_]+\/php_\d+_\d+\.wasm$/);
  const blob = (text) => URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
  const text = async (name) => new TextDecoder().decode(await file(name));
  uni = await import(blob(await text('php.mjs')));
  const src = (await text(loaderName)).replace(/import\.meta\.url/g, JSON.stringify(comp.base + mode + '/'));
  loader = await import(blob(src));
  wasm = await WebAssembly.compile(await file(wasmName));
}

/**
 * Composer's network
 *
 * PHP's sockets go through the runtime's WebSocket class, swapped here for HttpSocket: no real socket is ever opened.
 * For a Composer run only (m.net), a connection to port 80 reads the plain HTTP request PHP writes (Composer runs with
 * disable-tls, so its requests are plain HTTP), and asks the app for the same address over https (a 'net' message);
 * the app fetches it through the LiteOS server's package relay, which reaches package hosts only. The answer comes
 * back as an HTTP response with Connection: close. Anything else (another port, TLS, any other run) is refused at
 * once, as on a machine with no network.
 */
let netAllowed = false;
let netSeq = 0;
const netWaits = new Map();

/** Asks the app to fetch a URL through the package relay. -> { status, headers, body } or { error } */
function netFetch(request) {
  return new Promise((resolve) => {
    const req = ++netSeq;
    netWaits.set(req, resolve);
    post(Object.assign({ type: 'net', req }, request));
  });
}
const REASONS = { 200: 'OK', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found', 304: 'Not Modified', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 413: 'Payload Too Large', 429: 'Too Many Requests', 500: 'Internal Server Error', 502: 'Bad Gateway' };

class HttpSocket {
  constructor(url) {
    this.CONNECTING = 0;
    this.OPEN = 1;
    this.CLOSING = 2;
    this.CLOSED = 3;

    /** Listeners, both ways the runtime listens: addEventListener and on/once. type -> [{ fn, once }] */
    this.listeners = {};
    this.url = String(url);
    this.readyState = 0;
    this.binaryType = 'arraybuffer';
    this.protocol = '';
    this.extensions = '';
    this.bufferedAmount = 0;
    this.buf = new Uint8Array(0);
    this.started = false;
    const port = +((/:(\d+)\/?/.exec(this.url.replace(/^wss?:\/\//, '')) || [])[1] || 0);
    setTimeout(() => {
      if (!netAllowed || port !== 80) { this.fail(); return; }
      this.readyState = 1;
      this.emit('open', {});
    }, 0);
  }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push({ fn, once: false }); }
  on(type, fn) { this.addEventListener(type, fn); return this; }
  once(type, fn) { (this.listeners[type] = this.listeners[type] || []).push({ fn, once: true }); return this; }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((l) => l.fn !== fn); }
  removeListener(type, fn) { this.removeEventListener(type, fn); return this; }
  off(type, fn) { return this.removeListener(type, fn); }

  /** An event to the on<type> handler and the listeners; once-listeners go after their first call. */
  emit(type, ev) {
    const own = this['on' + type];
    if (typeof own === 'function') own.call(this, ev);
    const list = (this.listeners[type] || []).slice();
    this.listeners[type] = (this.listeners[type] || []).filter((l) => !l.once);
    for (const l of list) l.fn.call(this, ev);
  }
  fail() {
    this.readyState = 3;
    this.emit('error', {});
    this.emit('close', { code: 1006 });
  }
  send(data) {
    if (this.readyState !== 1 || this.started) return;
    const chunk = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (!this.buf.length && chunk[0] === 0x16) { this.fail(); return; }
    const all = new Uint8Array(this.buf.length + chunk.length);
    all.set(this.buf);
    all.set(chunk, this.buf.length);
    this.buf = all;
    const text = new TextDecoder('latin1').decode(this.buf);
    const end = text.indexOf('\r\n\r\n');
    if (end < 0) return;
    const lines = text.slice(0, end).split('\r\n');
    const [method, target] = lines[0].split(' ');
    const headers = {};
    for (const l of lines.slice(1)) { const i = l.indexOf(':'); if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); }
    const length = +(headers['content-length'] || 0);
    if (this.buf.length < end + 4 + length) return;
    this.started = true;
    const host = String(headers.host || '').replace(/:80$/, '');
    const path = /^https?:\/\//i.test(target) ? target.replace(/^https?:\/\/[^/]+/i, '') : target;
    this.answer(method, 'https://' + host + (path || '/'), headers);
  }
  async answer(method, url, headers) {
    const r = method === 'GET' || method === 'HEAD' ? await netFetch({ url, headers }) : { error: 'Only downloads are possible: ' + method + ' isn’t.' };
    const enc = new TextEncoder();
    const body = r.error ? enc.encode(String(r.error) + '\n') : new Uint8Array(r.body || new ArrayBuffer(0));
    const status = r.error ? 502 : r.status;
    let head = 'HTTP/1.1 ' + status + ' ' + (REASONS[status] || 'Status') + '\r\n';
    for (const [k, v] of Object.entries(r.error ? { 'content-type': 'text/plain' } : r.headers || {})) head += k + ': ' + String(v).replace(/[\r\n]/g, ' ') + '\r\n';
    head += 'Content-Length: ' + (method === 'HEAD' ? 0 : body.length) + '\r\nConnection: close\r\n\r\n';
    const h = enc.encode(head);
    const out = new Uint8Array(h.length + (method === 'HEAD' ? 0 : body.length));
    out.set(h);
    if (method !== 'HEAD') out.set(body, h.length);
    if (this.readyState !== 1) return;
    this.emit('message', { data: out.buffer });
    setTimeout(() => { this.readyState = 3; this.emit('close', { code: 1000 }); }, 0);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    setTimeout(() => this.emit('close', { code: 1000 }), 0);
  }
}

async function fresh() {
  const id = await uni.loadPHPRuntime(loader, {
    phpWasmAsyncMode: mode,
    websocket: { decorator: () => HttpSocket },
    instantiateWasm(imports, done) {
      WebAssembly.instantiate(wasm, imports).then((inst) => done(inst, wasm));
      return {};
    },
  });
  const php = new uni.PHP(id);
  await php.setSpawnHandler(SPAWN);
  return php;
}

/**
 * What proc_open, exec and the like start: there are no other programs in the sandbox, so each one ends at once with
 * status 127 (command not found), which Composer and other PHP tools take as "not installed" and carry on without
 * (git, unzip, hg...). The terminal's size is answered, as tools ask for it to lay out their output. The runtime takes
 * the handler as source (its own helper wraps it), so it is written as a string.
 */
const SPAWN = `(async function (argv, api) {
  api.notifySpawn();
  let words = Array.isArray(argv) ? argv.slice() : String(argv || '').trim().split(/\\s+/);
  if (words[0] === '/bin/sh' && words[1] === '-c') words = String(words[2] || '').trim().split(/\\s+/);
  if (words[0] === '/usr/bin/env' || words[0] === 'exec') words.shift();
  const name = String(words[0] || '').split('/').pop();
  if (name === 'stty' && words.includes('size')) { api.stdout('40 120'); api.exit(0); return; }
  if (name === 'tput' && words[1] === 'cols') { api.stdout('120'); api.exit(0); return; }
  api.exit(127);
})`;

/**
 * Sends PHP's output to the app the moment PHP writes it. The runtime's own streams are read only once this thread is
 * free again, which a busy script (a long loop) never gives it; its output hooks (on its Emscripten module, kept under
 * the runtime's __private__dont__use symbol) run inside the write itself, and a port delivers messages from a busy
 * worker. The runtime's handler still runs, with nothing in it, so its streams end as usual. -> flush(), which sends
 * what's left of a character split between writes.
 */
function live(php, id) {
  const key = Object.getOwnPropertySymbols(php).find((s) => s.description === '__private__dont__use');
  const mod = key && php[key];
  if (!mod) throw new Error('this PHP build is laid out differently than expected.');
  const flushers = [];
  for (const [key, stream] of [['onStdout', 'out'], ['onStderr', 'err']]) {
    const dec = new TextDecoder();
    let own = null;
    Object.defineProperty(mod, key, {
      configurable: true,
      get: () => (chunk) => {
        const text = dec.decode(chunk, { stream: true });
        if (text) post({ type: 'out', id, stream, text });
        if (own) own(new Uint8Array(0));
      },
      set: (fn) => { own = fn; },
    });
    flushers.push(() => { const rest = dec.decode(); if (rest) post({ type: 'out', id, stream, text: rest }); });
  }
  return () => flushers.forEach((f) => f());
}

/** Copies the project into HOME: text files as text, the others as bytes. */
function writeProject(php, files, dirs) {
  php.mkdirTree(HOME);
  for (const [path, value] of Object.entries(files || {})) {
    const full = HOME + '/' + path;
    php.mkdirTree(full.slice(0, full.lastIndexOf('/')));
    php.writeFile(full, typeof value === 'string' ? value : new Uint8Array(value));
  }
  for (const dir of dirs || []) php.mkdirTree(HOME + '/' + dir);
}

async function run(m) {
  const id = m.id;
  try {
    if (!wasm) {
      post({ type: 'status', id, text: 'Starting PHP…' });
      if (!booting) booting = boot();
      await booting;
    }
    const php = await fresh();
    writeProject(php, m.files, m.dirs);

    /** Files outside the project the run needs (composer.phar, Composer's settings), by absolute path. */
    for (const [path, value] of Object.entries(m.extra || {})) {
      php.mkdirTree(path.slice(0, path.lastIndexOf('/')) || '/');
      php.writeFile(path, typeof value === 'string' ? value : new Uint8Array(value));
    }
    const stamps = snapshot(php);
    php.chdir(m.cwd ? HOME + '/' + m.cwd : HOME);
    const flush = live(php, id);
    post({ type: 'running', id });
    netAllowed = !!m.net;

    /** cli() returns once PHP has started; the run ends with its exit code, and only then does the network go off. */
    let code;
    try {
      const r = await php.cli(['php'].concat(ERRORS, m.argv || []), { env: Object.assign({ HOME: '/internal/home' }, m.env || {}) });
      code = await r.exitCode;
    } finally { netAllowed = false; }
    flush();
    const { files, removed } = changes(php, stamps);
    port.postMessage({ type: 'done', id, ok: code === 0, code, files, removed }, buffersOf(files));
  } catch (e) {
    booting = wasm ? booting : null;
    post({ type: 'done', id, ok: false, code: 1, error: 'PHP couldn’t run: ' + (e && e.message ? e.message : String(e)) });
  }
}

/**
 * php -S: the development server
 *
 * A server keeps one PHP in its web mode (PHP.run, which unlike the command line can serve request after request) with
 * the project in HOME, and answers requests the way PHP's built-in server does: a .php file runs, any other file is
 * sent as it is, a folder gives its index.php or index.html, and a path that isn't a file falls back to the nearest
 * index.php or index.html above it. With a router script, every request runs it first, and `return false` from it
 * serves the request as above. After each request, the files it created or changed (text or bytes, such as a SQLite
 * database) go back to the app.
 *
 * Messages in: { type: 'serve-start', id, files, dirs, docroot, router, port }, { type: 'serve-req', id, req,
 * request: { method, url, headers, body } }, { type: 'serve-sync', id, files, removed, dirs } (files changed on the
 * drive), { type: 'serve-stop', id }. Out: { type: 'serve-ready', id, version | error },
 * { type: 'serve-res', id, req, status, headers, body, errors, script, files }.
 */
const servers = new Map();
const ROUTER = '/internal/los-router.php';
const ROUTER_CODE = '<?php\n$__los_routed = include $_SERVER[\'LOS_ROUTER\'];\nif ($__los_routed === false && !headers_sent()) { header(\'X-Los-Static: 1\'); }\n';
const MIME = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8', json: 'application/json', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
  xml: 'application/xml', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp', woff: 'font/woff', woff2: 'font/woff2',
  ttf: 'font/ttf', otf: 'font/otf', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm',
  pdf: 'application/pdf', csv: 'text/csv; charset=utf-8', wasm: 'application/wasm',
};

/** PHP's Emscripten file system, for the timestamps of files (PHP's own helpers don't give them). */
function fsOf(php) {
  const key = Object.getOwnPropertySymbols(php).find((s) => s.description === '__private__dont__use');
  return key && php[key] && php[key].FS;
}

/** Every file under HOME, by path from HOME, with its timestamp and size: what a request is compared against. */
function snapshot(php) {
  const FS = fsOf(php);
  const out = new Map();
  const walk = (dir, rel, depth) => {
    if (depth > 32 || out.size > 25000) return;
    let names = [];
    try { names = php.listFiles(dir); } catch (e) { return; }
    for (const name of names) {
      const path = dir + '/' + name;
      const r = rel ? rel + '/' + name : name;
      if (php.isDir(path)) { out.set(r, 'dir'); walk(path, r, depth + 1); continue; }
      try { const s = FS.stat(path); out.set(r, +s.mtime + ':' + s.size); } catch (e) { /* gone */ }
    }
  };
  walk(HOME, '', 0);
  return out;
}

/**
 * The files that changed since a snapshot, by path from HOME: text when it reads as UTF-8 without NUL bytes, an
 * ArrayBuffer otherwise (a SQLite database, a picture). -> { files, stamps } with the new snapshot.
 */
function changes(php, stamps) {
  const now = snapshot(php);
  const files = {};
  const dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let n = 0;

  /** What was there and isn't now (composer remove, unlink): only the topmost of each removed folder. */
  const gone = [...stamps.keys()].filter((r) => !now.has(r));
  const goneSet = new Set(gone);
  const removed = gone.filter((r) => !r.includes('/') || !goneSet.has(r.slice(0, r.lastIndexOf('/'))));
  for (const [r, stamp] of now) {
    if (stamp === 'dir' || stamps.get(r) === stamp) continue;
    if (++n > MAX_BACK) break;
    try {
      const buf = php.readFileAsBuffer(HOME + '/' + r);
      if (buf.byteLength > MAX_BACK_SIZE) { files[r] = { tooLarge: buf.byteLength }; continue; }
      let text = null;
      if (!buf.includes(0)) { try { text = dec.decode(buf); } catch (e) { /* bytes */ } }
      files[r] = text !== null ? text : buf.slice().buffer;
    } catch (e) { /* gone */ }
  }
  return { files, removed, stamps: now };
}

/** The ArrayBuffers among a run's files, to hand over rather than copy. */
const buffersOf = (files) => Object.values(files).filter((v) => v instanceof ArrayBuffer);

/** The files that changed, and those removed, since the server's last snapshot, which then becomes the new one. */
function serverChanges(srv) {
  const r = changes(srv.php, srv.stamps);
  srv.stamps = r.stamps;
  return { files: r.files, removed: r.removed };
}

/** A path from the request, inside the document root: its parts, without . and .., or null when it climbs out. */
function cleanPath(pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch (e) { return null; }
  const out = [];
  for (const s of p.split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') { if (!out.length) return null; out.pop(); } else out.push(s);
  }
  return out;
}

/** What answers a path, as php -S finds it: { file, scriptName } or null (404). */
function lookup(srv, parts) {
  const php = srv.php;
  const root = srv.docroot;
  const full = parts.length ? root + '/' + parts.join('/') : root;
  const index = (dir, rel) => {
    for (const n of ['index.php', 'index.html']) if (php.fileExists(dir + '/' + n) && !php.isDir(dir + '/' + n)) return { file: dir + '/' + n, scriptName: rel + '/' + n };
    return null;
  };
  if (php.fileExists(full)) {
    if (!php.isDir(full)) return { file: full, scriptName: '/' + parts.join('/') };
    const hit = index(full, parts.length ? '/' + parts.join('/') : '');
    if (hit) return hit;
  }
  if (parts.length && /\.[^/]+$/.test(parts[parts.length - 1]) && !php.fileExists(full)) return null;
  for (let i = parts.length - 1; i >= 0; i--) {
    const dir = i ? root + '/' + parts.slice(0, i).join('/') : root;
    if (!php.fileExists(dir) || !php.isDir(dir)) continue;
    const hit = index(dir, i ? '/' + parts.slice(0, i).join('/') : '');
    if (hit) return hit;
  }
  return null;
}

/** Runs one PHP script for a request. -> { status, headers, body, errors } */
async function runScript(srv, file, scriptName, request, u) {
  const headers = Object.assign({}, request.headers || {});
  headers.host = 'localhost:' + srv.port;

  /**
   * A fatal error (or exit with a status other than 0) makes the runtime throw, with the page PHP wrote so far on the
   * error. As with php -S, that page goes back (PHP's own error message in it, when display_errors is on) with status
   * 500, and the error itself goes to the terminal.
   */
  let r;
  try {
    r = await srv.php.run(runOptions(srv, file, scriptName, request, u, headers));
  } catch (e) {
    if (!e || !e.response) throw e;
    r = e.response;
    const status = r.httpStatusCode && r.httpStatusCode !== 200 ? r.httpStatusCode : 500;
    return { status, headers: r.headers || {}, body: r.bytes.slice().buffer, errors: r.errors || '' };
  }
  return { status: r.httpStatusCode, headers: r.headers, body: r.bytes.slice().buffer, errors: r.errors || '' };
}

/** What PHP's web mode is given for one request. */
function runOptions(srv, file, scriptName, request, u, headers) {
  return {
    scriptPath: file,
    relativeUri: u.pathname + u.search,
    method: request.method || 'GET',
    headers,
    body: request.body ? new Uint8Array(request.body) : undefined,
    $_SERVER: {
      DOCUMENT_ROOT: srv.docroot, SERVER_NAME: 'localhost', SERVER_PORT: String(srv.port), SERVER_ADDR: '127.0.0.1',
      REMOTE_ADDR: '127.0.0.1', SERVER_SOFTWARE: 'PHP ' + srv.version + ' Development Server', SCRIPT_NAME: scriptName,
      PHP_SELF: scriptName, SCRIPT_FILENAME: file, LOS_ROUTER: srv.router || '',
    },
  };
}

/** A file sent as it is. */
function staticFile(srv, file) {
  const ext = (file.split('/').pop().split('.').pop() || '').toLowerCase();
  const buf = srv.php.readFileAsBuffer(file);
  return { status: 200, headers: { 'content-type': [MIME[ext] || 'application/octet-stream'] }, body: buf.slice().buffer, errors: '' };
}

function notFound(path) {
  const html = '<!doctype html><html><head><title>404 Not Found</title></head><body><h1>Not Found</h1><p>The requested resource <code>' +
    path.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]) + '</code> was not found on this server.</p></body></html>';
  return { status: 404, headers: { 'content-type': ['text/html; charset=UTF-8'] }, body: new TextEncoder().encode(html).buffer, errors: '' };
}

async function serveStart(m) {
  const id = m.id;
  try {
    if (!wasm) {
      post({ type: 'status', id, text: 'Starting PHP…' });
      if (!booting) booting = boot();
      await booting;
    }
    const php = await fresh();
    writeProject(php, m.files, m.dirs);
    php.mkdirTree('/internal');
    php.writeFile(ROUTER, ROUTER_CODE);
    const docroot = m.docroot ? HOME + '/' + m.docroot : HOME;
    php.chdir(docroot);
    const version = (await php.run({ code: '<?php echo PHP_VERSION;' })).text;
    servers.set(id, { php, docroot, port: m.port, router: m.router ? HOME + '/' + m.router : '', version, stamps: snapshot(php), queue: Promise.resolve() });
    post({ type: 'serve-ready', id, version });
  } catch (e) {
    booting = wasm ? booting : null;
    post({ type: 'serve-ready', id, error: 'PHP couldn’t start the server: ' + (e && e.message ? e.message : String(e)) });
  }
}

/** One request, after the ones before it on the same server (PHP runs one script at a time). */
function serveRequest(m) {
  const srv = servers.get(m.id);
  if (!srv) { post({ type: 'serve-res', id: m.id, req: m.req, status: 502, headers: {}, body: new ArrayBuffer(0), errors: 'The server stopped.' }); return; }
  srv.queue = srv.queue.then(async () => {
    const request = m.request || {};
    let u;
    try { u = new URL(request.url || '/', 'http://localhost:' + srv.port); } catch (e) { u = new URL('http://localhost/'); }
    let res;
    let script = '';
    try {
      const parts = cleanPath(u.pathname);
      if (!parts) res = notFound(u.pathname);
      else {
        if (srv.router) {
          script = srv.router.slice(srv.docroot.length) || srv.router;
          res = await runScript(srv, ROUTER, script, request, u);
          if (!(res.headers['x-los-static'])) { Object.assign(res, serverChanges(srv)); port.postMessage(Object.assign({ type: 'serve-res', id: m.id, req: m.req, script }, res), [res.body].concat(buffersOf(res.files))); return; }
        }
        const hit = lookup(srv, parts);
        if (!hit) res = notFound(u.pathname);
        else if (/\.php$/i.test(hit.file)) { script = hit.scriptName; res = await runScript(srv, hit.file, hit.scriptName, request, u); }
        else res = staticFile(srv, hit.file);
      }
    } catch (e) {
      res = { status: 500, headers: { 'content-type': ['text/plain; charset=UTF-8'] }, body: new TextEncoder().encode('PHP failed: ' + (e && e.message ? e.message : String(e))).buffer, errors: e && e.message ? e.message : String(e) };
    }
    Object.assign(res, serverChanges(srv));
    port.postMessage(Object.assign({ type: 'serve-res', id: m.id, req: m.req, script }, res), [res.body].concat(buffersOf(res.files)));
  });
}

/**
 * Files changed on the drive since the server started (php.js sync): written into HOME, or removed, between requests.
 * They are part of the new snapshot, so they aren't sent back as the server's own changes.
 */
function serveSync(m) {
  const srv = servers.get(m.id);
  if (!srv) return;
  srv.queue = srv.queue.then(() => {
    for (const dir of m.dirs || []) srv.php.mkdirTree(HOME + '/' + dir);
    for (const [path, value] of Object.entries(m.files || {})) {
      const full = HOME + '/' + path;
      try {
        srv.php.mkdirTree(full.slice(0, full.lastIndexOf('/')));
        srv.php.writeFile(full, typeof value === 'string' ? value : new Uint8Array(value));
      } catch (e) { /* left as it was */ }
    }
    for (const path of m.removed || []) { try { srv.php.unlink(HOME + '/' + path); } catch (e) { /* already gone */ } }
    srv.stamps = snapshot(srv.php);
  });
}

self.onmessage = (e) => {
  const d = e.data || {};
  if (d.type !== 'init' || port || !e.ports[0]) return;
  comp = d.comp;
  port = e.ports[0];
  port.onmessage = (ev) => {
    const m = ev.data || {};
    if (m.type === 'file') {
      const a = asked.get(m.req);
      if (!a) return;
      asked.delete(m.req);
      if (m.error) a.reject(new Error(m.error)); else a.resolve(m.buf);
    } else if (m.type === 'run') run(m);
    else if (m.type === 'serve-start') serveStart(m);
    else if (m.type === 'serve-req') serveRequest(m);
    else if (m.type === 'serve-sync') serveSync(m);
    else if (m.type === 'serve-stop') servers.delete(m.id);
    else if (m.type === 'net') {
      const w = netWaits.get(m.req);
      if (w) { netWaits.delete(m.req); w(m); }
    }
  };
};
