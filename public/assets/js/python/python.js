/**
 * Python runner
 *
 * Shared by Code and the Terminal app (window.LOS_python; the shell command is command.js beside it). Runs a .py file,
 * or an interactive prompt, with the Python component on this device (OS.components, "runtime.python") in a
 * background worker (python-worker.js), so a long script never freezes the window and Ctrl+C stops it. An app that
 * uses it lists "runtime.python" in "uses" in its manifest.
 *
 * The worker runs inside a hidden frame sandboxed like Code's live preview (allow-scripts only), on the same page
 * (/apps/code/preview, which carries its own policy; a srcdoc frame would inherit the app window's, which blocks
 * inline scripts). Its origin is opaque, so a script has none of LiteOS's rights: no session or cookies, no drive, no
 * browser storage of LiteOS's origin (and so none of the shared component cache). Like the preview it may reach the
 * web over https, never LiteOS as the person. The app is the only side that touches LiteOS: it reads the component's
 * files from the cache and hands them to the worker over a private channel when the worker asks, copies the script's
 * folder in, and saves what the script wrote back into that folder, by plain file name only.
 *
 * When Python isn't on the device, the terminal says so and offers to download it (the desktop asks first); nothing
 * downloads on its own. Before a run, the files in the script's folder (not its subfolders, up to 200 files and 64 MB:
 * text files up to 1 MB, others such as pictures and SQLite databases up to 16 MB) are copied into Python's own
 * folder, so the script can open and import them. Files the script creates or changes there, text or binary, are
 * saved back into that folder afterwards. input() asks the person in the terminal (o.ask): Python pauses until the
 * answer comes, and the time limit doesn't run while it waits.
 *
 * A run, or a statement at the prompt, stops after the app's time limit (60 seconds when it gives none; Python
 * starting up doesn't count), and the frame, with Python in it, is closed after two minutes without a run, to give
 * the memory back.
 */
(function () {
  'use strict';

  const NAME = 'runtime.python';
  const WORKER = new URL('python-worker.js', document.currentScript.src).href;
  const TEXT = /\.(py|txt|csv|tsv|json|md|ini|cfg|toml|ya?ml|xml|html?|log|dat)$/i;
  const MAX_FILE = 1048576;
  const MAX_BINARY = 16 * 1048576;
  const MAX_FILES = 200;
  const MAX_TOTAL = 64 * 1048576;
  const IDLE_MS = 120000;

  /** A file the script may hand back: a plain name in its own folder. */
  const PLAIN = /^(?!\.{1,2}$)[^\\/<>:"|?*\u0000-\u001f]{1,200}$/;

  /**
   * The document written into the preview page: it only starts the worker, from the code Code passes in, and gives it
   * the private channel. The worker it starts keeps the preview page's policy.
   */
  const FRAME_BOOT = 'var started=false;addEventListener("message",function(e){var d=e.data;if(started||e.source!==parent||!d||!d.losPy||!e.ports[0])return;started=true;' +
    'var w=new Worker(URL.createObjectURL(new Blob([d.src],{type:"text/javascript"})));' +
    'w.onerror=function(x){parent.postMessage({losPy:d.losPy,crashed:(x&&x.message)||"Python stopped."},"*")};' +
    'w.postMessage({type:"init",comp:d.comp},[e.ports[0]])});';

  let frame = null;
  let port = null;
  let token = '';
  let frameKey = null;
  let comp = null;
  let workerSrc = null;
  let idleTimer = 0;

  /** Why the frame last closed with an error, for a run that was starting it. */
  let lastWhy = '';
  let seq = 0;
  const pending = new Map();

  function newToken() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** Closes the frame (and with it the worker and Python). Runs still waiting end as stopped, or with why. */
  function stop(why) {
    clearTimeout(idleTimer);
    if (port) port.close();
    if (frame) frame.remove();
    frame = null;
    port = null;
    token = '';
    frameKey = null;
    lastWhy = why || '';
    for (const p of pending.values()) p.resolve(why ? { ok: false, error: why } : { ok: false, stopped: true });
    pending.clear();
  }

  /** A component file for the worker, from the device cache; only the component's own files. */
  async function componentFile(name) {
    if (typeof name !== 'string' || (Array.isArray(comp.files) && !comp.files.includes(name))) throw new Error(name + ' isn’t part of ' + comp.name + '.');
    const url = comp.base + name.split('/').map(encodeURIComponent).join('/');
    const res = await (await caches.open(comp.cache)).match(url);
    if (!res) throw new Error(name + ' of ' + comp.name + ' isn’t on this device. Download Python again.');
    return res.arrayBuffer();
  }

  function onPort(e) {
    const m = e.data || {};
    if (m.type === 'file') {
      componentFile(m.name).then(
        (buf) => port && port.postMessage({ type: 'file', req: m.req, buf }, [buf]),
        (err) => port && port.postMessage({ type: 'file', req: m.req, error: err.message }),
      );
      return;
    }
    const p = pending.get(m.id);
    if (!p) return;
    if (m.type === 'out') p.out(m.stream === 'err' ? 'err' : 'out', String(m.text == null ? '' : m.text));
    else if (m.type === 'status') p.status(String(m.text || ''));
    else if (m.type === 'running') p.running();
    else if (m.type === 'input' && p.input) p.input(m);
    else if (m.type === 'figure' && p.figure) p.figure(m);
    else if (m.type === 'repl-ready' && p.ready) p.ready(m);
    else if (m.type === 'repl-result' && p.result) p.result(m);
    else if (m.type === 'done') { pending.delete(m.id); p.resolve(m); }
  }

  /** { doc, onWritten } while the preview page is being prepared. */
  let handshake = null;
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!frame || e.source !== frame.contentWindow || !d || !token) return;
    if (d.__losPreview && d.token === token && handshake) {
      if (d.__losPreview === 'ready') frame.contentWindow.postMessage({ __losPreview: 'doc', token, doc: handshake.doc }, '*');
      else if (d.__losPreview === 'written') { const h = handshake; handshake = null; h.onWritten(); }
      return;
    }
    if (d.losPy === token && d.crashed) stop('Python stopped: ' + String(d.crashed).slice(0, 300) + ' It may have run out of memory.');
  });

  /**
   * Opens the hidden frame and starts the worker in it for component c.
   *
   * The frame is inert, since a frame added to the page can take the keyboard focus from the terminal's line as it
   * loads. It loads the sandbox page Code's live preview also uses; it needs no session, so any app's window can
   * frame it. A frame the browser or a blocker refuses still fires load, with an error page that never says it's
   * ready.
   */
  async function start(c) {
    if (!workerSrc) workerSrc = await (await fetch(WORKER, { credentials: 'same-origin', cache: 'no-cache' })).text();
    comp = c;
    token = newToken();
    frameKey = c.id + '@' + c.version;
    const ch = new MessageChannel();
    port = ch.port1;
    port.onmessage = onPort;
    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('title', 'Python');
    frame.tabIndex = -1;
    frame.style.display = 'none';
    frame.inert = true;
    const hadFocus = document.activeElement;
    const page = new URL('apps/code/preview', (window.LOS_CONFIG && window.LOS_CONFIG.base) || location.origin + '/').href;
    const f = frame;
    const written = new Promise((ok) => { handshake = { doc: '<!doctype html><html><head><meta charset="utf-8"><script>' + FRAME_BOOT + '</script></head></html>', onWritten: ok }; });
    const refused = new Promise((ok) => f.addEventListener('load', () => setTimeout(ok, 3000), { once: true }));
    frame.src = page + (page.includes('?') ? '&' : '?') + 't=' + token;
    document.body.appendChild(f);
    await Promise.race([written, refused, new Promise((ok) => setTimeout(ok, 15000))]);
    if (hadFocus && hadFocus !== document.body && document.activeElement !== hadFocus && (document.activeElement === document.body || document.activeElement === f)) hadFocus.focus({ preventScroll: true });
    if (frame !== f || handshake) {
      stop('Python couldn’t start: this browser didn’t load its sandboxed frame. A browser extension such as an ad blocker, or an embedded browser, can block it. Try another browser, or allow liteos pages in the blocker.');
      return;
    }
    const meta = { id: c.id, name: c.name, version: c.version, base: c.base, files: Array.isArray(c.files) ? c.files.slice() : null };
    f.contentWindow.postMessage({ losPy: token, src: workerSrc, comp: meta }, '*', [ch.port2]);
  }

  /**
   * input() in the script: the time limit pauses, the app asks the person (o.ask(prompt) -> text, or null for the end
   * of input), and the answer goes back to Python; then the limit starts over.
   */
  function answer(m, o, pause, resume) {
    pause();
    const p = port;
    Promise.resolve(o.ask ? o.ask(String(m.prompt || '')) : null).then((text) => {
      if (port !== p || !port) return;
      port.postMessage({ type: 'input-reply', req: m.req, text: text == null ? null : String(text) });
      resume();
    }, () => { if (port === p && port) port.postMessage({ type: 'input-reply', req: m.req, text: null }); });
  }

  const mb = (n) => (n >= 1048576 ? Math.round(n / 1048576) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

  /** The Python component, downloading it first if the person agrees. -> what OS.components.load gives, or null. */
  async function ensure(OS, say) {
    const info = await OS.components.info(NAME);
    if (!info) {
      say('Python isn’t available here. An administrator can approve it in the Store.', 'err');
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
          if (pct !== shown) { shown = pct; say('Downloading Python… ' + pct + '%', 'sys'); }
        },
      });
      if (!ok) { say('Python wasn’t downloaded, so the file didn’t run.', 'sys'); return null; }
    } else if (info.update) {
      say('Python ' + info.version + ' is available. Update it in the Store (or Code’s Extensions), or keep using ' + info.onDevice + '.', 'sys');
    }
    return OS.components.load(NAME);
  }

  /**
   * Runs the Python file at path. o: { say(text, cls) prints a line ('err' for errors, 'sys' for notes),
   * alive() is false once the person pressed Ctrl+C, changed(dir) after files were saved, limit: seconds a run may
   * take (0 for no limit) }. -> exit status (0 when it ran without an error). The limit counts from when the script
   * itself starts, not while Python starts up or loads packages.
   */
  async function run(OS, path, o) {
    const say = o.say;
    const c = await ensure(OS, say);
    if (!c) return 1;

    const dir = OS.util.dirname(path);
    const file = OS.util.basename(path);
    const files = await readFolder(OS, dir, say, file);
    if (!files) return 1;
    if (typeof files[file] !== 'string') { say('Couldn’t read ' + file + '.', 'err'); return 1; }
    if (!files[file].trim()) { say(file + ' is empty, so there was nothing to run.', 'sys'); return 0; }

    clearTimeout(idleTimer);
    if (!frame || frameKey !== c.id + '@' + c.version) {
      stop();
      try { await start(c); } catch (e) { stop(e.message); }
    }
    if (!port) { say(lastWhy || 'Python couldn’t start.', 'err'); return 1; }
    const id = ++seq;
    const limit = Math.max(0, +o.limit || 0);
    let limitTimer = 0;
    const done = new Promise((resolve) => {
      pending.set(id, {
        resolve,
        out: (stream, text) => say(text, stream === 'err' ? 'err' : ''),
        status: (text) => say(text, 'sys'),
        running: () => { clearTimeout(limitTimer); if (limit) limitTimer = setTimeout(() => stop('Stopped: the script ran for more than ' + limit + ' seconds.' + (o.where ? ' Change the limit in ' + o.where + '.' : '')), limit * 1000); },
        input: (m) => answer(m, o, () => clearTimeout(limitTimer), () => pending.get(id) && pending.get(id).running()),
        figure: (m) => { if (o.figure) o.figure(m.png, m.num); },
      });
    });
    port.postMessage({ type: 'run', id, file, files });
    const watch = setInterval(() => { if (!o.alive()) { clearInterval(watch); stop(); } }, 200);
    const r = await done;
    clearInterval(watch);
    clearTimeout(limitTimer);
    if (frame) idleTimer = setTimeout(() => stop(), IDLE_MS);
    if (r.stopped) return 130;
    if (r.error) String(r.error).split('\n').forEach((l) => say(l, 'err'));

    await saveBack(OS, dir, files, r.files, o);
    return r.ok ? 0 : 1;
  }

  const bytes = (v) => (typeof v === 'string' ? new TextEncoder().encode(v) : new Uint8Array(v));
  const sizeOf = (v) => (typeof v === 'string' ? v.length : v.byteLength);

  function same(a, b) {
    if (a === undefined || b === undefined) return false;
    if (typeof a === 'string' && typeof b === 'string') return a === b;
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
   * The files the script left in its folder that differ from before (text as a string, others as an ArrayBuffer),
   * written back into dir: plain names only, capped in size and number. files (name -> text or bytes) is brought up to
   * date with what was saved.
   */
  async function saveBack(OS, dir, files, after, o) {
    if (!after || typeof after !== 'object') return;
    let n = 0;
    let total = 0;
    for (const [name, value] of Object.entries(after)) {
      const text = typeof value === 'string';
      if (!PLAIN.test(name)) continue;
      if (value && value.tooLarge) { o.say('Didn’t save ' + name + ': it’s larger than 16 MB.', 'sys'); continue; }
      if (!(text || value instanceof ArrayBuffer) || same(files[name], value)) continue;
      if (sizeOf(value) > MAX_BINARY) { o.say('Didn’t save ' + name + ': it’s larger than 16 MB.', 'sys'); continue; }
      if (++n > MAX_FILES) { o.say('More than ' + MAX_FILES + ' files changed; the rest weren’t saved.', 'err'); break; }
      if ((total += sizeOf(value)) > MAX_TOTAL) { o.say('More than 64 MB of files changed; the rest weren’t saved.', 'err'); break; }
      try {
        const to = OS.util.join(dir, name);
        await (text ? OS.fs.write(to, value) : OS.fs.writeBase64(to, base64(value)));
        o.say((name in files ? 'Saved ' : 'Created ') + name, 'sys');
        files[name] = value;
        if (o.changed) o.changed(dir);
      } catch (e) { o.say('Couldn’t save ' + name + ': ' + e.message, 'err'); }
    }
  }

  /**
   * The files of a folder Python may see, by name: text files as text, others (pictures, SQLite databases...) as an
   * ArrayBuffer; not subfolders, capped in number and size. first, when given, is copied whatever its type and comes
   * first. -> { name: text | ArrayBuffer } or null when the folder can't be read or first isn't in it.
   */
  async function readFolder(OS, dir, say, first) {
    let entries = [];
    try { entries = await OS.fs.list(dir); } catch (e) { say('Couldn’t read the folder ' + dir + '.', 'err'); return null; }
    const files = {};
    const reads = [];
    let total = 0;
    let note = '';
    if (first) {
      const own = entries.find((e) => e.name === first && e.type !== 'dir');
      if (!own) { say(first + ': no such file.', 'err'); return null; }
      if (own.size > MAX_FILE) { say(first + ' is larger than 1 MB.', 'err'); return null; }
      entries = [own].concat(entries.filter((e) => e !== own));
    }
    for (const e of entries) {
      if (e.type === 'dir') continue;
      const text = e.name === first || TEXT.test(e.name);
      if ((e.size || 0) > (text ? MAX_FILE : MAX_BINARY)) continue;
      if (reads.length >= MAX_FILES || total + (e.size || 0) > MAX_TOTAL) { note = 'The folder has more than ' + MAX_FILES + ' files or 64 MB; only the first were copied in.'; break; }
      total += e.size || 0;
      const path = OS.util.join(dir, e.name);
      reads.push((text ? OS.fs.read(path, { track: false }).then((f) => String(f.content || '')) : OS.fs.readBlob(path).then((b) => b.arrayBuffer()))
        .then((v) => { files[e.name] = v; }, () => { /* left out */ }));
    }
    await Promise.all(reads);
    if (note) say(note, 'sys');
    return files;
  }

  /**
   * The interactive prompt: python with no file. Starts a session in dir (its files are copied in, like a run) and
   * hands back { version, push(line) -> { status: 'ok' | 'more' | 'error' | 'exit' | 'ended', text }, end() }, or null.
   * o: { say(text, cls), changed(dir), limit: seconds a statement may take, onEnd(why) when Python stops under it }.
   */
  async function repl(OS, dir, o) {
    const c = await ensure(OS, o.say);
    if (!c) return null;
    const files = await readFolder(OS, dir, o.say);
    if (!files) return null;
    clearTimeout(idleTimer);
    if (!frame || frameKey !== c.id + '@' + c.version) {
      stop();
      try { await start(c); } catch (e) { stop(e.message); }
    }
    if (!port) { o.say(lastWhy || 'Python couldn’t start.', 'err'); return null; }
    const id = ++seq;
    const limit = Math.max(0, +o.limit || 0);
    let limitTimer = 0;
    let ended = false;
    let ready = null;
    const waiting = new Map();
    const finish = (why) => {
      if (ended) return;
      ended = true;
      clearTimeout(limitTimer);
      for (const w of waiting.values()) w({ status: 'ended', text: why });
      waiting.clear();
      if (ready) ready({ error: why || 'Python stopped.' });
      if (o.onEnd) o.onEnd(why);
    };
    pending.set(id, {
      resolve: (r) => finish(r && r.error ? r.error : ''),
      out: (stream, text) => o.say(text, stream === 'err' ? 'err' : ''),
      status: (text) => o.say(text, 'sys'),
      running: () => { clearTimeout(limitTimer); if (limit) limitTimer = setTimeout(() => stop('Stopped: the statement ran for more than ' + limit + ' seconds, so the Python prompt closed.' + (o.where ? ' Change the limit in ' + o.where + '.' : '')), limit * 1000); },
      input: (m) => answer(m, o, () => clearTimeout(limitTimer), () => pending.get(id) && pending.get(id).running()),
      figure: (m) => { if (o.figure) o.figure(m.png, m.num); },
      ready: (m) => { if (ready) ready(m); },
      result: (m) => { clearTimeout(limitTimer); const w = waiting.get(m.req); if (w) { waiting.delete(m.req); w(m); } },
    });
    const r = await new Promise((ok) => { ready = ok; port.postMessage({ type: 'repl-start', id, files }); });
    ready = null;
    if (r.error) { pending.delete(id); o.say(String(r.error), 'err'); return null; }
    return {
      version: r.version,
      async push(line) {
        if (ended || !port) return { status: 'ended', text: '' };
        const req = ++seq;
        const m = await new Promise((ok) => { waiting.set(req, ok); port.postMessage({ type: 'repl-line', id, req, line }); });
        if (m.files) await saveBack(OS, dir, files, m.files, o);
        return m;
      },

      /** Drops a block that was being typed (Ctrl+C at ...). */
      reset() { if (!ended && port) port.postMessage({ type: 'repl-reset', id }); },
      end() {
        if (!ended && port) port.postMessage({ type: 'repl-end', id });
        ended = true;
        clearTimeout(limitTimer);
        pending.delete(id);
        if (frame) idleTimer = setTimeout(() => stop(), IDLE_MS);
      },
    };
  }

  /**
   * python --version: the Python version of the approved component, from its catalog entry, without starting Python.
   * -> { text, note } or null when no Python is approved for this account.
   */
  async function version(OS) {
    const info = await OS.components.info(NAME);
    if (!info) return null;
    const m = /Python\s+(\d+(?:\.\d+){1,2})/.exec((info.summary || '') + ' ' + (info.name || ''));
    return {
      text: 'Python ' + (m ? m[1] : '3') + ' (' + ((/\(([^)]+)\)/.exec(info.name || '') || [])[1] || info.name) + ' ' + info.version + ')',
      note: info.onDevice ? '' : 'Not on this device yet: it downloads ' + mb(info.size) + ' the first time a file runs.',
    };
  }

  window.LOS_python = { run, repl, version, stop: () => stop() };
})();
