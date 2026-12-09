/**
 * Python worker
 *
 * Runs Python for LiteOS apps (python.js beside it) in a background thread, with the Python component on this device
 * (OS.components, "runtime.python": Pyodide). It runs inside a sandboxed frame with an opaque origin (Code's preview
 * page and its policy, shared by every app), so it has no LiteOS session and no browser storage of LiteOS's: every
 * file of the component comes from Code over the private channel (MessagePort) it is given, when Pyodide asks for it.
 * Pyodide's two modules are imported from blobs of those files, and its own fetches (the WebAssembly, the standard
 * library, packages) are answered the same way. Other fetches made through Pyodide fail; the frame's policy is what
 * limits the rest.
 *
 * Messages in (on the port): { type: 'run', id, file, files: { name: text } }, { type: 'file', req, buf | error },
 * and for the prompt { type: 'repl-start', id, files }, { type: 'repl-line', id, req, line }, { type: 'repl-end', id }.
 * Messages out: { type: 'file', req, name } (asks for a component file), { type: 'status', id, text },
 * { type: 'running', id } (the script itself starts), { type: 'out', id, stream: 'out' | 'err', text },
 * { type: 'done', id, ok, error, files: { name: text | ArrayBuffer } } (the folder's files the run created or changed:
 * text when it is UTF-8 without NUL bytes, the bytes otherwise), and for the prompt
 * { type: 'repl-ready', id, version | error },
 * { type: 'repl-result', id, req, status: 'ok' | 'more' | 'error' | 'exit', text, files }.
 */
const HOME = '/home/pyodide/project';

/** Files larger than this aren't sent back (python.js says so and doesn't save them). */
const MAX_BACK_SIZE = 16 * 1048576;

/** The folder's files as they were after they were copied in or last sent back: name -> 'mtime:size'. */
let stamps = new Map();
const TYPES = { wasm: 'application/wasm', json: 'application/json', mjs: 'text/javascript', js: 'text/javascript', zip: 'application/zip', whl: 'application/zip', tar: 'application/x-tar' };

let comp = null;
let port = null;
let booting = null;
let py = null;
let current = 0;
let req = 0;
const asked = new Map();

const post = (m) => port.postMessage(m);

/** A component file from Code. -> ArrayBuffer */
function file(name) {
  return new Promise((resolve, reject) => {
    const r = ++req;
    asked.set(r, { resolve, reject, name });
    post({ type: 'file', req: r, name });
  });
}

/**
 * Starts Pyodide from the component's files.
 *
 * A module worker can't start from a blob in the sandbox (its origin is opaque), so this is a classic worker that
 * imports Pyodide's modules from blobs. Pyodide refuses classic workers by testing whether importScripts works;
 * switched off, it runs as in a module worker, which is how it loads here anyway.
 *
 * input(): Python pauses (run_sync, through the browser's JavaScript Promise Integration) while the terminal asks the
 * person for a line; the answer comes back over the channel. None is the end of input (Ctrl+D).
 */
async function boot() {
  const noNet = () => Promise.reject(new TypeError('Python scripts in Code can’t use the network.'));
  self.fetch = async (input) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url, comp.base).href;
    if (!url.startsWith(comp.base)) return noNet();
    const name = decodeURIComponent(url.slice(comp.base.length).split(/[?#]/)[0]);
    const buf = await file(name);
    const ext = name.split('.').pop().toLowerCase();
    return new Response(buf, { status: 200, headers: { 'Content-Type': TYPES[ext] || 'application/octet-stream' } });
  };
  self.XMLHttpRequest = undefined;
  self.importScripts = () => { throw new TypeError('importScripts isn’t available to Python scripts in Code.'); };
  const blobUrl = async (name) => URL.createObjectURL(new Blob([await file(name)], { type: 'text/javascript' }));
  const { loadPyodide } = await import(await blobUrl('pyodide.mjs'));
  const { default: createPyodideModule } = await import(await blobUrl('pyodide.asm.mjs'));
  const lockFileContents = JSON.parse(new TextDecoder().decode(await file('pyodide-lock.json')));
  py = await loadPyodide({ indexURL: comp.base, packageBaseUrl: comp.base, createPyodideModule, lockFileContents });
  py.setStdin({ stdin: () => null });
  py.setStdout({ batched: (text) => post({ type: 'out', id: current, stream: 'out', text }) });
  py.setStderr({ batched: (text) => post({ type: 'out', id: current, stream: 'err', text }) });
  py.FS.mkdirTree(HOME);
  py.globals.set('__code_ask', (prompt) => new Promise((resolve) => {
    const r = ++inputSeq;
    inputs.set(r, resolve);
    post({ type: 'input', id: current, req: r, prompt: String(prompt) });
  }));
  py.runPython(INPUT_HELPER);
  py.globals.set('__code_figure', (data, num) => {
    const bytes = data && data.toJs ? data.toJs() : new Uint8Array(0);
    if (data && data.destroy) data.destroy();
    port.postMessage({ type: 'figure', id: current, num: Number(num) || 0, png: bytes.buffer }, [bytes.buffer]);
  });
}

/**
 * Plots
 *
 * matplotlib's browser backend draws into the page's document, which a worker doesn't have. When the code mentions
 * matplotlib, it's switched to drawing off-screen (Agg) before the code runs, and plt.show() sends each open figure to
 * the app as a PNG, which shows it in the terminal.
 */
let plotsReady = false;
const PLOT_HELPER = [
  'import os',
  'os.environ["MPLBACKEND"] = "Agg"',
  'import matplotlib',
  'matplotlib.use("Agg")',
  'import io as __code_io',
  'import warnings as __code_warnings',
  'import matplotlib.pyplot as __code_plt',
  'def __code_show(*args, **kwargs):',
  '    for num in __code_plt.get_fignums():',
  '        fig = __code_plt.figure(num)',
  '        buf = __code_io.BytesIO()',
  '        with __code_warnings.catch_warnings():',
  '            __code_warnings.simplefilter("ignore", matplotlib.MatplotlibDeprecationWarning)',
  '            fig.savefig(buf, format="png", dpi=100, facecolor=fig.get_facecolor())',
  '        __code_figure(buf.getvalue(), num)',
  '    __code_plt.close("all")',
  '__code_plt.show = __code_show',
].join('\n');

async function plots(code) {
  if (plotsReady || !/\bmatplotlib\b/.test(code)) return;
  try {
    await py.loadPackage('matplotlib', { messageCallback: () => {}, errorCallback: () => {} });
    py.runPython(PLOT_HELPER);
    plotsReady = true;
  } catch (e) { /* not part of this build: the import itself says so */ }
}

let inputSeq = 0;
const inputs = new Map();
const INPUT_HELPER = [
  'import builtins, sys',
  'from pyodide.ffi import run_sync, can_run_sync',
  'def __code_input(prompt=""):',
  '    if not can_run_sync():',
  '        raise EOFError("input() needs a browser that can pause Python while it waits for typing, such as Chrome or Edge 137 or newer")',
  '    sys.stdout.flush()',
  '    sys.stderr.flush()',
  '    text = run_sync(__code_ask(str(prompt)))',
  '    if text is None:',
  '        raise EOFError("EOF when reading a line")',
  '    return str(text)',
  'builtins.input = __code_input',
].join('\n');

/**
 * A traceback without Pyodide's own frames (its files under /lib/python…), so it starts at the person's code.
 */
function tidy(message) {
  const lines = String(message || '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*File "\/lib\/python/.test(lines[i])) {
      while (i + 1 < lines.length && /^\s{4,}/.test(lines[i + 1]) && !/^\s*File "/.test(lines[i + 1])) i++;
      continue;
    }
    out.push(lines[i]);
  }
  return out.join('\n').trim();
}

/** The project folder emptied, and modules imported from it before forgotten, so every run starts fresh. */
function reset() {
  for (const name of py.FS.readdir(HOME)) {
    if (name === '.' || name === '..') continue;
    const p = HOME + '/' + name;
    if (py.FS.isDir(py.FS.stat(p).mode)) py.runPython('import shutil; shutil.rmtree(' + JSON.stringify(p) + ', ignore_errors=True)');
    else py.FS.unlink(p);
  }
  py.runPython([
    'import sys, os',
    'for _k, _m in list(sys.modules.items()):',
    '    if (getattr(_m, "__file__", None) or "").startswith(' + JSON.stringify(HOME) + '): del sys.modules[_k]',
    'if ' + JSON.stringify(HOME) + ' not in sys.path: sys.path.insert(0, ' + JSON.stringify(HOME) + ')',
    'os.chdir(' + JSON.stringify(HOME) + ')',
  ].join('\n'));
}

/** The folder's files now: name -> 'mtime:size'. */
function look() {
  const now = new Map();
  for (const name of py.FS.readdir(HOME)) {
    if (name === '.' || name === '..' || name === '__pycache__') continue;
    const st = py.FS.stat(HOME + '/' + name);
    if (py.FS.isFile(st.mode)) now.set(name, +st.mtime + ':' + st.size);
  }
  return now;
}

/** Copies the folder in (text as text, other files as bytes) and remembers how each file was. */
function writeFolder(files) {
  for (const [name, value] of Object.entries(files || {})) py.FS.writeFile(HOME + '/' + name, typeof value === 'string' ? value : new Uint8Array(value));
  stamps = look();
}

/** The folder's files that are new or changed since the last look, by name. */
function collect() {
  const out = {};
  const dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const now = look();
  for (const [name, stamp] of now) {
    if (stamps.get(name) === stamp) continue;
    const p = HOME + '/' + name;
    const size = py.FS.stat(p).size;
    if (size > MAX_BACK_SIZE) { out[name] = { tooLarge: size }; continue; }
    const bytes = py.FS.readFile(p);
    let text = null;
    if (!bytes.includes(0)) { try { text = dec.decode(bytes); } catch (e) { /* bytes */ } }
    out[name] = text !== null ? text : bytes.slice().buffer;
  }
  stamps = now;
  return out;
}

/** Sends a message with the files in it, handing their bytes over rather than copying them. */
function postFiles(m) {
  port.postMessage(m, m.files ? Object.values(m.files).filter((v) => v instanceof ArrayBuffer) : []);
}

async function run(m) {
  current = m.id;
  if (!py) {
    post({ type: 'status', id: m.id, text: 'Starting Python…' });
    await booting;
  }
  reset();
  writeFolder(m.files);
  const code = m.files[m.file];
  try {
    await py.loadPackagesFromImports(code, { messageCallback: () => {}, errorCallback: () => {} });
  } catch (e) {
    post({ type: 'out', id: m.id, stream: 'err', text: 'Some packages this file imports aren’t part of ' + comp.name + '. ' + (comp.id.endsWith('-core') ? 'An administrator can approve the full Python build for packages.' : '') });
  }
  await plots(code);
  const globals = py.toPy({ __name__: '__main__', __file__: HOME + '/' + m.file });
  post({ type: 'running', id: m.id });
  try {
    await py.runPythonAsync(code, { globals, filename: m.file });
    postFiles({ type: 'done', id: m.id, ok: true, files: collect() });
  } catch (e) {
    postFiles({ type: 'done', id: m.id, ok: false, error: tidy(e && e.message), files: collect() });
  } finally {
    globals.destroy();
  }
}

/**
 * The interactive prompt
 *
 * python with no file, in Code's terminal or the Terminal app: one Pyodide console per session, whose globals live
 * until the session ends. Each line goes through push(); a block waits for its end ("more"), and the result is shown
 * with repr, as in Python's own prompt. Files in the folder are written back after each statement, like after a run.
 */
let repl = null;
let replPush = null;
const REPL_HELPER = [
  'from pyodide.console import PyodideConsole, repr_shorten',
  '__code_repl = PyodideConsole(globals={"__name__": "__main__", "__builtins__": __builtins__}, filename="<stdin>")',
  'async def __code_repl_push(line):',
  '    fut = __code_repl.push(line)',
  '    if fut.syntax_check == "incomplete":',
  '        return ["more", None]',
  '    try:',
  '        r = await fut',
  '    except SystemExit:',
  '        return ["exit", None]',
  '    except BaseException as e:',
  '        return ["error", __code_repl.formattraceback(e)]',
  '    return ["ok", None if r is None else repr_shorten(r, limit=4000)]',
].join('\n');

async function replStart(m) {
  current = m.id;
  if (!py) {
    post({ type: 'status', id: m.id, text: 'Starting Python…' });
    await booting;
  }
  reset();
  writeFolder(m.files);
  if (replPush) { replPush.destroy(); replPush = null; }
  py.runPython(REPL_HELPER);
  replPush = py.globals.get('__code_repl_push');
  repl = m.id;
  post({ type: 'repl-ready', id: m.id, version: py.runPython('import sys; sys.version.split()[0]') });
}

async function replLine(m) {
  if (repl !== m.id || !replPush) { post({ type: 'repl-result', id: m.id, req: m.req, status: 'error', text: 'The Python prompt has ended.' }); return; }
  current = m.id;
  try { await py.loadPackagesFromImports(m.line, { messageCallback: () => {}, errorCallback: () => {} }); } catch (e) { /* not part of this build; the import itself says so */ }
  await plots(m.line);
  post({ type: 'running', id: m.id });
  const res = await replPush(m.line);
  const [status, text] = res.toJs();
  res.destroy();
  postFiles({ type: 'repl-result', id: m.id, req: m.req, status, text: text == null ? null : String(text), files: status === 'more' ? null : collect() });
}

function onPort(e) {
  const m = e.data || {};
  if (m.type === 'file') {
    const a = asked.get(m.req);
    if (!a) return;
    asked.delete(m.req);
    if (m.error) a.reject(new Error(m.error)); else a.resolve(m.buf);
    return;
  }
  if (m.type === 'input-reply') {
    const resolve = inputs.get(m.req);
    if (!resolve) return;
    inputs.delete(m.req);
    resolve(m.text == null ? null : String(m.text));
    return;
  }
  if (m.type === 'run') {
    run(m).catch((err) => post({ type: 'done', id: m.id, ok: false, error: (err && err.message) || String(err), files: null }));
  } else if (m.type === 'repl-start') {
    replStart(m).catch((err) => post({ type: 'repl-ready', id: m.id, error: (err && err.message) || String(err) }));
  } else if (m.type === 'repl-line') {
    replLine(m).catch((err) => post({ type: 'repl-result', id: m.id, req: m.req, status: 'error', text: tidy((err && err.message) || String(err)) }));
  } else if (m.type === 'repl-reset') {
    if (repl === m.id && py) { try { py.runPython('__code_repl.buffer.clear()'); } catch (err) { /* nothing to drop */ } }
  } else if (m.type === 'repl-end') {
    if (repl === m.id) { repl = null; if (replPush) { replPush.destroy(); replPush = null; } }
  }
}

/** The frame's page starts this worker and hands over the channel to Code with the first message. */
self.onmessage = (e) => {
  const m = e.data || {};
  if (port || m.type !== 'init' || !e.ports[0]) return;
  port = e.ports[0];
  comp = m.comp;
  port.onmessage = onPort;
  booting = boot();
  booting.catch(() => {});
};
