/**
 * LiteOS app SDK v1
 *
 * Loaded in every bundled app's window by resources/views/layouts/window.blade.php, after LOS_CONFIG, icons.js and
 * apps.js. Apps that are packages of static files load the same code from /sdk/v1/liteos.js, which bundles this file
 * with what it needs (App\Http\Controllers\SdkController), so the two can't drift.
 *
 * Apps run in an iframe inside a shell window. When the shell is present the SDK forwards calls to it
 * (window.parent.LiteOSHost); opened on its own, it falls back to plain fetch + browser dialogs so apps can still be
 * developed directly.
 *
 * An app page framed by anything but the desktop (the Browser app pointed at LiteOS, a page inside a page) would be
 * LiteOS inside itself: it shows a line instead and starts nothing. A guest uses apps only in the desktop's windows:
 * an app page opened on its own goes back to the desktop (the server refuses it too, AppsController).
 */
(function () {
  'use strict';

  /**
   * A store app's sandboxed page (App\Support\Packages) can't reach into the desktop: its SDK starts with the bridge
   * (bridge.js), which talks to the desktop's broker and stands in for LiteOSHost. Opened on its own, it starts nothing.
   */
  const bridged = !!(window.LOS_CONFIG && window.LOS_CONFIG.bridge);
  let host = null;
  if (bridged) host = window.LOS_bridgeHost || null;
  else {
    try {
      if (window.parent && window.parent !== window && window.parent.LiteOSHost) host = window.parent.LiteOSHost;
    } catch (e) { host = null; }
  }
  if (!host && (window.parent !== window || bridged)) {
    const stop = () => { document.body.innerHTML = '<p style="margin:0;padding:16px;font:13px/1.5 system-ui,sans-serif;color:#5a606b;text-align:center">LiteOS apps open only in LiteOS’s own windows.</p>'; };
    if (document.body) stop(); else document.addEventListener('DOMContentLoaded', stop);
    return;
  }
  if (!host && window.LOS_CONFIG && window.LOS_CONFIG.guest) {
    location.replace(window.LOS_BASE);
    return;
  }

  const SDK_VERSION = '1.0.0';
  const params = new URLSearchParams(location.search);
  const winId = params.get('win') || null;
  const BASE = window.LOS_BASE;
  const endpoint = (action) => window.LOS_endpoint(action);

  /**
   * API
   *
   * Opened on its own (no desktop around it), the app calls LiteOS directly: same routes and reply shape as the
   * shell's api() in os.js, with the CSRF token printed into the page.
   */
  async function standaloneApi(action, data, query) {
    const isRead = data === undefined;
    let url = endpoint(action);
    if (query && Object.keys(query).length) url += '?' + new URLSearchParams(query).toString();
    const opts = { credentials: 'same-origin', headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } };
    if (!isRead) {
      opts.method = 'POST';
      opts.headers['X-CSRF-TOKEN'] = window.LOS_CONFIG.csrf;
      if (Object.prototype.toString.call(data) === '[object FormData]') opts.body = data;
      else { opts.body = JSON.stringify(data || {}); opts.headers['Content-Type'] = 'application/json'; }
    }
    const res = await fetch(url, opts);
    const json = await res.json().catch(() => ({ success: false, message: 'Unexpected response from the server.' }));
    if (!res.ok || !json.success) throw new Error(json.message || 'Request failed');
    return json.result;
  }

  /**
   * Call the LiteOS API. Pass `data` for actions that change things (POST);
   * omit it for read actions and put parameters in `query`.
   */
  function api(action, data, query) {
    if (host) return host.api(action, data, query);
    return standaloneApi(action, data, query);
  }

  const q = (action, query) => api(action, undefined, query);

  /**
   * Utils
   *
   * Path parts, size and date text, escaping, debounce and base64.
   */
  const util = {
    basename: (p) => String(p).replace(/\/+$/, '').split('/').pop() || '/',
    dirname: (p) => { const s = String(p).replace(/\/+$/, ''); const i = s.lastIndexOf('/'); return i <= 0 ? '/' : s.slice(0, i); },
    join: (...parts) => ('/' + parts.join('/')).replace(/\/+/g, '/').replace(/(.)\/$/, '$1'),
    ext: (name) => (String(name).includes('.') ? String(name).split('.').pop().toLowerCase() : ''),
    stem: (name) => { const b = util.basename(name); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(0, i) : b; },

    /** 1023.99 MB would round to "1024 MB": it moves up a unit instead. */
    formatSize(bytes) {
      if (bytes == null) return '';
      const u = ['B', 'KB', 'MB', 'GB', 'TB'];
      let i = 0; let n = bytes;
      while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
      if (i > 0 && Math.round(n) >= 1024 && i < u.length - 1) { n /= 1024; i++; }
      return (i === 0 ? n : n.toFixed(n < 10 ? 1 : 0)) + ' ' + u[i];
    },
    formatDate(ts) {
      if (!ts) return '';
      const d = new Date(ts * 1000);
      const now = new Date();
      const sameDay = d.toDateString() === now.toDateString();
      const y = new Date(now); y.setDate(now.getDate() - 1);
      const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (sameDay) return 'Today, ' + time;
      if (d.toDateString() === y.toDateString()) return 'Yesterday, ' + time;
      return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
    },
    escape(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },
    debounce(fn, ms) {
      let t; return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms); };
    },

    /** Read a File/Blob as base64 (without the data: prefix). */
    toBase64(blob) {
      return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] || '');
        r.onerror = reject;
        r.readAsDataURL(blob);
      });
    },
  };

  /**
   * Files
   *
   * A path on a USB stick of a LiteLink thin client ("usb:<drive>:/folder/name", from the Open / Save picker) is read
   * and written on the stick itself through LiteLink (usb.js); everything else goes to the server as always. Rename,
   * move, copy and delete have no USB version yet. Off a LiteLink device there are no usb: paths.
   *
   * Apps that read a file's bytes with fetch(fs.rawUrl(path)) (the office apps, Code) get a USB stick's file the same
   * way: on a LiteLink device only, a fetch of the raw URL of a usb: path is answered from the stick. Every other
   * request goes on untouched. <img> / <video> can't be answered like this: they use fs.objectUrl().
   */
  const USB = window.LOS_usb || null;
  const onUsb = (p) => !!(USB && USB.isUsb(p));

  /**
   * Another account's file, for an administrator allowed to open it (App\Support\OtherDrives):
   * "user:<username>:/Documents/a.ldoc". Read through the same routes with owner set; every change is refused.
   */
  const OTHER = /^user:([A-Za-z0-9._-]+):(\/.*)?$/;
  const other = (p) => { const m = OTHER.exec(String(p == null ? '' : p)); return m ? { owner: m[1], path: m[2] || '/' } : null; };

  /**
   * Refused here, before any request, for an account that may not open other drives (a guest's file calls are answered
   * in its browser, which knows nothing of other accounts).
   */
  const mayOpenOthers = () => !!(current.user && current.user.can && current.user.can.otherDrives);
  const NOT_ALLOWED = () => Promise.reject(new Error(current.user && current.user.can && current.user.can.admin
    ? 'Opening other accounts’ files is turned off. Turn it on in Settings › Accounts.'
    : 'Only an administrator can open other accounts’ files.'));
  const anyOther = (paths) => [].concat(paths).some((p) => !!other(p));
  const READ_ONLY = () => Promise.reject(new Error('Other accounts’ files are read-only.'));

  /** Entries from another drive keep its prefix, so they open there again. */
  const tagged = (owner, e) => (e && typeof e === 'object' && typeof e.path === 'string' ? Object.assign({}, e, { path: 'user:' + owner + ':' + e.path }) : e);
  const NO_USB_OP = () => Promise.reject(new Error('USB drives can’t do that yet.'));
  const bytesOf = (b64) => { const s = atob(b64); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; };
  const sizeOf = (d) => (typeof d === 'string' ? d.length : (d && d.byteLength) || 0);
  const objectUrls = new Set();
  window.addEventListener('pagehide', () => { objectUrls.forEach((u) => URL.revokeObjectURL(u)); objectUrls.clear(); });
  const copyOwn = (paths, dest) => ([].concat(paths, dest).some(onUsb) ? NO_USB_OP() : api('fs.copy', { paths, dest }));

  /**
   * The server's media tools (App\Services\MediaJobs): sound turned into another format, or parts of it kept, with
   * ffmpeg on the server so a thin client never encodes it.
   *   media.status() -> { available, formats, maxMb }
   *   media.audio(blob, { to: 'mp3' | 'm4a' | 'wav' | ..., quality: 'low' | 'medium' | 'high' | 'same', keep: [[fromMs, toMs]] })
   *     -> { blob, ms, ext, mime }
   * Very large pictures (App\Services\PictureJobs, GD), for Photos: decoded on the server and read a part at a time.
   *   media.picture(blob) -> { id, w, h, alpha }          the picture kept on the server for an hour at most
   *   media.region(id, { x, y, w, h, s, preview }) -> Blob a part of it (its pixels as it shows), scaled by s (up to 1)
   *   media.band(id, index, pngBlob)                     one band of the edited picture, from the top
   *   media.join(id, { w, h, count, format, quality }) -> { blob, ext, mime }   the bands saved as one picture
   *   media.close(id)                                    the picture let go
   */
  const media = {
    status: () => q('media.status'),
    async audio(blob, opts) {
      const o = opts || {};
      const fd = new FormData();
      fd.append('file', blob, 'sound.' + (String(blob.type).includes('wav') ? 'wav' : 'bin'));
      fd.append('to', o.to || 'mp3');
      fd.append('quality', o.quality || 'medium');
      if (o.keep) fd.append('keep', JSON.stringify(o.keep));
      const r = await api('media.audio', fd);
      const res = await fetch(endpoint('media.result') + '?id=' + encodeURIComponent(r.id), { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error('The converted sound couldn’t be fetched from the server.');
      return { blob: new Blob([await res.blob()], { type: r.mime }), ms: r.ms, ext: r.ext, mime: r.mime };
    },
    picture(blob) {
      const fd = new FormData();
      fd.append('file', blob, 'picture');
      return api('media.picture', fd);
    },
    async region(id, o) {
      const p = new URLSearchParams({ id, x: Math.round(o.x), y: Math.round(o.y), w: Math.round(o.w), h: Math.round(o.h), s: String(o.s || 1), preview: o.preview ? '1' : '0' });
      const res = await fetch(endpoint('media.region') + '?' + p.toString(), { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error((j && j.message) || 'A part of the picture couldn’t be fetched from the server.');
      }
      return res.blob();
    },
    band(id, index, blob) {
      const fd = new FormData();
      fd.append('id', id);
      fd.append('index', String(index));
      fd.append('file', blob, 'band.png');
      return api('media.band', fd);
    },
    async join(id, o) {
      const r = await api('media.join', { id, w: o.w, h: o.h, count: o.count, format: o.format, quality: o.quality });
      const res = await fetch(endpoint('media.result') + '?id=' + encodeURIComponent(r.id), { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error('The saved picture couldn’t be fetched from the server.');
      return { blob: new Blob([await res.blob()], { type: r.mime }), ext: r.ext, mime: r.mime };
    },
    close: (id) => api('media.close', { id }).catch(() => {}),
  };

  const fs = {
    list: (path) => {
      const o = other(path);
      if (o && !mayOpenOthers()) return NOT_ALLOWED();
      if (o) return q('fs.list', { path: o.path, owner: o.owner }).then((l) => (Array.isArray(l) ? l.map((e) => tagged(o.owner, e)) : l));
      return onUsb(path) ? USB.list(path) : q('fs.list', { path: path || '/' });
    },
    stat: (path) => {
      const o = other(path);
      if (o && !mayOpenOthers()) return NOT_ALLOWED();
      if (o) return q('fs.stat', { path: o.path, owner: o.owner }).then((e) => tagged(o.owner, e));
      return onUsb(path) ? USB.stat(path) : q('fs.stat', { path });
    },

    /** -> { content: string, entry }. opts.track=false keeps it out of Recent files (a stick's files never go in). */
    read: async (path, opts) => {
      const o = other(path);
      if (o && !mayOpenOthers()) return NOT_ALLOWED();
      if (o) { const r = await q('fs.read', { path: o.path, owner: o.owner, track: '0' }); return Object.assign({}, r, { entry: tagged(o.owner, r && r.entry) }); }
      if (!onUsb(path)) return q('fs.read', opts && opts.track === false ? { path, track: '0' } : { path });
      const [blob, entry] = await Promise.all([USB.readBlob(path), USB.stat(path)]);
      return { content: await blob.text(), entry };
    },

    /** Save text. opts.overwrite=false fails if the file exists. -> entry */
    write: (path, content, opts) => (other(path) ? READ_ONLY() : onUsb(path) ? USB.write(path, String(content == null ? '' : content), opts)
      : api('fs.write', { path, content, overwrite: !(opts && opts.overwrite === false) })),

    /** Save binary data given as base64. -> entry */
    writeBase64: (path, base64, opts) => (other(path) ? READ_ONLY() : onUsb(path) ? USB.write(path, bytesOf(base64), opts)
      : api('fs.write', { path, content: base64, encoding: 'base64', overwrite: !(opts && opts.overwrite === false) })),
    mkdir: (path) => (other(path) ? READ_ONLY() : onUsb(path) ? USB.mkdir(path) : api('fs.mkdir', { path })),
    rename: (path, name) => (other(path) ? READ_ONLY() : onUsb(path) ? NO_USB_OP() : api('fs.rename', { path, name })),
    move: (paths, dest) => (anyOther([].concat(paths, dest)) ? READ_ONLY() : [].concat(paths, dest).some(onUsb) ? NO_USB_OP() : api('fs.move', { paths, dest })),

    /** Copying out of another account's drive (all from one) into your own works; into another's never does. */
    copy: (paths, dest) => {
      const list = [].concat(paths);
      if (other(dest)) return READ_ONLY();
      if (anyOther(list)) {
        if (!mayOpenOthers()) return NOT_ALLOWED();
        const owners = [...new Set(list.map((x) => (other(x) || {}).owner))];
        if (owners.length !== 1 || !owners[0]) return Promise.reject(new Error('Copy from one account’s files at a time.'));
        return api('fs.copy', { paths: list.map((x) => other(x).path), dest, from: owners[0] });
      }
      return copyOwn(paths, dest);
    },

    /** Moves to Trash. */
    remove: (paths) => (anyOther(paths) ? READ_ONLY() : [].concat(paths).some(onUsb) ? NO_USB_OP() : api('fs.delete', { paths: [].concat(paths) })),

    /** Upload a FileList / File[] into a folder. -> entries */
    upload(dir, files) {
      if (other(dir)) return READ_ONLY();
      if (onUsb(dir)) return Promise.all(Array.from(files).map((f) => USB.write(USB.join(dir, f.name), f)));
      const fd = new FormData();
      fd.append('path', dir);
      Array.from(files).forEach((f) => fd.append('files[]', f, f.name));
      return api('fs.upload', fd);
    },

    /**
     * Every file and folder under a folder in one call, for apps that copy a whole project in (PHP, Python).
     * opts: { skip: [folder names to leave out], limit }. -> { now, more, items: [{ path (relative), type, size, mtime }] }.
     * Only your own drive's folders; elsewhere it fails, and the app lists folder by folder instead.
     */
    tree: (path, opts) => (other(path) || onUsb(path) ? Promise.reject(new Error('Not available here.'))
      : q('fs.tree', { path, skip: ((opts && opts.skip) || []).join(','), limit: (opts && opts.limit) || 20000 })),

    /**
     * Many files of a folder in one request: files are paths relative to it. -> Map(relative path -> ArrayBuffer) of
     * the files sent, which may be fewer than asked (up to 5,000 files and 64 MB a call; ask again for the rest).
     * Only your own drive; elsewhere it fails, and the app reads file by file instead.
     */
    async bundle(path, files) {
      if (other(path) || onUsb(path)) throw new Error('Not available here.');
      const res = await fetch(endpoint('fs.bundle'), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/octet-stream', 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-TOKEN': (window.LOS_CONFIG && window.LOS_CONFIG.csrf) || '' },
        body: JSON.stringify({ path, files }),
      });
      if (!res.ok || !String(res.headers.get('content-type') || '').includes('octet-stream')) throw new Error('The files couldn’t be read together.');
      const buf = await res.arrayBuffer();
      const view = new DataView(buf);
      const len = view.getUint32(0);
      const names = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len)));
      const out = new Map();
      let at = 4 + len;
      for (const name of names) {
        const size = view.getUint32(at);
        out.set(name, buf.slice(at + 4, at + 4 + size));
        at += 4 + size;
      }
      return out;
    },

    /**
     * Many files saved under a folder, in a few requests: files is [{ path (relative), data: text or ArrayBuffer }];
     * missing folders are made. They don't go into Recent. Only your own drive; elsewhere it fails, and the app saves
     * file by file instead. -> how many were saved.
     */
    async writeMany(path, files) {
      if (other(path) || onUsb(path)) throw new Error('Not available here.');
      const BATCH_BYTES = 6 * 1048576;
      const enc = new TextEncoder();
      let saved = 0;
      let at = 0;
      while (at < files.length) {
        /** One batch as bytes: a 4-byte length, a JSON list of [path, size], then the files' bytes in that order. */
        const parts = [];
        const index = [];
        let bytes = 0;
        while (at < files.length && index.length < 2000 && (index.length === 0 || bytes + sizeOf(files[at].data) <= BATCH_BYTES)) {
          const f = files[at++];
          const data = typeof f.data === 'string' ? enc.encode(f.data) : new Uint8Array(f.data);
          index.push([f.path, data.byteLength]);
          parts.push(data);
          bytes += data.byteLength;
        }
        const head = enc.encode(JSON.stringify(index));
        const len = new Uint8Array(4);
        new DataView(len.buffer).setUint32(0, head.byteLength);
        const body = new Blob([len, head].concat(parts));

        /** A batch the server didn't take (a passing error) is sent again, twice at most: saving it twice is harmless. */
        let r = null;
        for (let attempt = 0; ; attempt++) {
          let error = null;
          try {
            const res = await fetch(endpoint('fs.writemany') + '?path=' + encodeURIComponent(path), {
              method: 'POST',
              credentials: 'same-origin',
              headers: { Accept: 'application/json', 'Content-Type': 'application/octet-stream', 'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-TOKEN': (window.LOS_CONFIG && window.LOS_CONFIG.csrf) || '' },
              body,
            });
            const json = await res.json().catch(() => ({ success: false, message: 'Unexpected response from the server.' }));
            if (res.ok && json.success) { r = json.result; break; }
            error = new Error(json.message || 'The files couldn’t be saved.');

            /** The server's own answer to this batch (quota, a bad list): sending it again won't help. */
            if (res.status < 500) { error.final = true; throw error; }
          } catch (e) { error = e; if (e.final) throw e; }
          if (attempt >= 2) throw error;
          await new Promise((ok) => setTimeout(ok, 600 * (attempt + 1)));
        }
        saved += (r && r.saved) || 0;
      }
      return saved;
    },

    /** Whether a path is on a USB stick of a LiteLink device. */
    isUsb: (path) => onUsb(path),

    /** Whether a path is in another account's drive (read-only): { owner, path } or null. */
    otherOf: (path) => other(path),

    /** The accounts whose drives this administrator may open: [{ username, name, role, disabled, used, quota }]. */
    owners: () => q('fs.owners'),

    /** A file's contents as a Blob, wherever it is. */
    readBlob: async (path) => {
      if (host && host.fs) return host.fs.readBlob(path);
      if (other(path) && !mayOpenOthers()) return NOT_ALLOWED();
      if (onUsb(path)) return USB.readBlob(path);
      const res = await fetch(fs.rawUrl(path), { credentials: 'same-origin' });
      if (!res.ok) throw new Error('“' + String(path).split('/').pop() + '” couldn’t be read.');
      return res.blob();
    },

    /**
     * A URL for <img>, <video>, <audio>: rawUrl() for a file on the drive, or a blob: URL of a file on a USB stick
     * (read whole, up to 64 MB). Freed when the window closes, or with revokeUrl().
     *
     * A guest's files are in this browser: without the guest drive's service worker only fetch() reaches them. Such a
     * blob: URL runs as LiteOS itself (the server's copy is sandboxed; this one can't be), so only pictures, video and
     * audio keep their type; a page, script or anything else is handed over as plain text.
     */
    objectUrl: async (path) => {
      if (host && host.fs) {
        const url = URL.createObjectURL(await host.fs.readBlob(path));
        objectUrls.add(url);
        return url;
      }
      if (window.LOS_CONFIG && window.LOS_CONFIG.guest && !onUsb(path) && !(navigator.serviceWorker && navigator.serviceWorker.controller)) {
        const res = await fetch(fs.rawUrl(path));
        if (!res.ok) throw new Error('“' + String(path).split('/').pop() + '” couldn’t be read.');
        const blob = await res.blob();
        const media = /^(image\/(?!svg)|video\/|audio\/)/.test(blob.type);
        const url = URL.createObjectURL(media ? blob : new Blob([blob], { type: 'text/plain' }));
        objectUrls.add(url);
        return url;
      }
      if (!onUsb(path)) return fs.rawUrl(path);
      const url = URL.createObjectURL(await USB.readBlob(path));
      objectUrls.add(url);
      return url;
    },
    revokeUrl: (url) => { if (objectUrls.delete(url)) URL.revokeObjectURL(url); },

    /**
     * Search your drive, or another account's with within: 'user:<name>:/' (its results keep that prefix).
     * kind: '' | 'image' | 'video' | 'audio'.
     */
    search: (query, kind, limit, within) => {
      const o = other(within);
      if (o && !mayOpenOthers()) return NOT_ALLOWED();
      if (o) return q('fs.search', { q: query || '', kind: kind || '', limit: limit || 200, owner: o.owner }).then((l) => (Array.isArray(l) ? l.map((e) => tagged(o.owner, e)) : l));
      return q('fs.search', { q: query || '', kind: kind || '', limit: limit || 200 });
    },
    recent: () => q('fs.recent'),
    usage: () => q('fs.usage'),

    /** The storage this device has: [{ id, name, path, kind, used, quota, icon (drive path of an .ico, or null) }]. */
    drives: () => q('fs.drives'),

    /** URL to use in <img>, <video>, <audio> or for downloading. */
    rawUrl: (path, download) => {
      const o = other(path);
      return endpoint('fs.raw') + '?path=' + encodeURIComponent(o ? o.path : path) + (o ? '&owner=' + encodeURIComponent(o.owner) : '') + (download ? '&download=1' : '');
    },
    trash: {
      list: () => q('trash.list'),
      restore: (ids) => api('trash.restore', { ids }),
      purge: (ids) => api('trash.purge', { ids: ids || [] }),
    },
  };

  if (USB && typeof window.LiteLink === 'object' && window.LiteLink) {
    const nativeFetch = window.fetch.bind(window);
    const RAW = new URL(endpoint('fs.raw'), location.href);
    window.fetch = function (input, init) {
      try {
        const href = typeof input === 'string' || input instanceof URL ? String(input) : input && input.url;
        const u = new URL(href, location.href);
        const p = u.origin === RAW.origin && u.pathname === RAW.pathname ? u.searchParams.get('path') : null;
        if (p && USB.isUsb(p)) {
          return USB.readBlob(p).then((b) => new Response(b, { status: 200, headers: { 'Content-Type': b.type || 'application/octet-stream', 'Content-Length': String(b.size) } }));
        }
      } catch (e) { /* not a URL this answers */ }
      return nativeFetch(input, init);
    };
  }

  /**
   * Window
   *
   * Title, unsaved state, loading cover, size, menus, preview and drag areas.
   */
  const win = {
    id: winId,
    setTitle(title) { if (host && winId) host.win.setTitle(winId, title); else document.title = title; },
    close() { if (host && winId) host.win.close(winId); else window.close(); },

    /** Mark unsaved changes; the shell asks before closing a dirty window. */
    setDirty(dirty) { if (host && winId) host.win.setDirty(winId, !!dirty); },

    /**
     * What the window has open, for usage tracking (System Monitor's Usage): a file (its drive path) or a website (its
     * domain only, such as 'github.com'; never the page's address), or null when nothing is open. Without it, the
     * file the window was opened with counts.
     *   OS.win.setItem({ kind: 'file', name: path })  OS.win.setItem({ kind: 'site', name: 'github.com' })
     */
    setItem(item) { if (host && winId && host.win.setItem) host.win.setItem(winId, item || null); },

    /**
     * For apps whose manifest sets window.reportsReady: the window stays covered by the opening screen after the page
     * loads, until loaded() is called. Until then, loading(text, progress) shows what the app is doing under its icon
     * ("Reading the workbook", 0.45). Each call keeps the cover up another 15 seconds.
     */
    loading(text, progress) { if (host && winId && host.win.loading) host.win.loading(winId, text, progress); },
    loaded() { if (host && winId && host.win.loaded) host.win.loaded(winId); },

    /**
     * Compact view: the window becomes small and stays above the other windows (a timer kept in sight), at the top
     * right of the screen; it can be moved and resized but not maximised. compact(false) puts it back as it was.
     *   OS.win.compact(true, { width: 320, height: 200 })   OS.win.compact(false)
     */
    compact(on, size) { if (host && winId && host.win.compact) host.win.compact(winId, !!on, size && size.width, size && size.height); },

    /** Whether the window is in compact view. */
    get isCompact() { return !!(host && winId && host.win.isCompact && host.win.isCompact(winId)); },

    /** Ask for another window size in pixels (kept from its top left; a maximised or snapped window stays). */
    resize(width, height) { if (host && winId && host.win.resize) host.win.resize(winId, width, height); },

    /** A single-window app opened again with arguments (a file): fn(args) gets them instead of the page reloading. */
    onArgs(fn) { if (host && winId && host.win.onArgs) host.win.onArgs(winId, fn); },

    /**
     * Menus shown in the top bar while this window is focused, merged with the
     * standard File / View / Window / Help menus:
     *   setMenus([{ label: 'File', items: [{ label: 'Save', key: 'Ctrl+S', icon: 'save', action }, 'sep', …] }])
     */
    setMenus(menus) { if (host && winId && host.win.setMenus) host.win.setMenus(winId, menus); },

    /**
     * The picture on this window's card in the taskbar previews, for apps that draw on a canvas: fn is called when
     * the cards open and returns a canvas, video or image (or a list of them, drawn one over the other, all the size
     * of the first), or null to let the shell show its own snapshot of the window. Keep it cheap: no drawing, just
     * hand over what is already on screen.
     *   LiteOS.win.preview(() => [bgCanvas, inkCanvas])
     */
    preview(fn) { win._preview = typeof fn === 'function' ? fn : null; },
    _preview: null,

    /**
     * Keep a little of the app's state across a reload of the desktop (or F5 in the app): fn returns something
     * JSON-able, at most 32 KB (the folder shown, a scroll position, the selected tab), which the next start of this
     * window reads from OS.win.restored. Called as the page goes, so keep it quick. Never put file contents in it:
     * save those to the drive.
     *   OS.win.keepState(() => ({ path: current, scroll: list.scrollTop }));
     */
    keepState(fn) { win._keep = typeof fn === 'function' ? fn : null; },
    _keep: null,

    /** What keepState handed over before this window was reloaded, or null (a fresh window). */
    get restored() {
      if (!('_restored' in win)) win._restored = host && winId && host.win.restored ? host.win.restored(winId) : null;
      return win._restored;
    },

    /** Width (px) of the shell's window buttons in a custom title bar (apps with chrome: 'custom'). */
    controlsWidth: host && winId ? 132 : 0,

    /**
     * Make `el` drag the window (custom title bars). `isHandle(target)` can restrict which
     * targets start a drag, e.g. only empty space. Double-click maximises / restores. A finger drags the window,
     * rather than the browser scrolling the page.
     */
    dragRegion(el, isHandle) {
      if (!host || !winId || !host.win.dragStart) return;
      const ok = (t) => !isHandle || isHandle(t);
      el.style.touchAction = 'none';
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !ok(e.target)) return;
        e.preventDefault();
        const move = (ev) => host.win.dragMove(winId, ev.screenX, ev.screenY);

        /** The drag ends however the pointer goes: released, cancelled, or its capture lost (then the shell ends it too). */
        const up = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          el.removeEventListener('pointercancel', up);
          el.removeEventListener('lostpointercapture', up);
          host.win.dragEnd(winId);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
        host.win.dragStart(winId, e.screenX, e.screenY, e.clientX / Math.max(1, window.innerWidth), e.clientY);
        try { el.setPointerCapture(e.pointerId); el.addEventListener('lostpointercapture', up); } catch (err) { /* no capture: pointerup still ends it */ }
      });
      el.addEventListener('dblclick', (e) => { if (ok(e.target)) host.win.toggleMax(winId); });
    },
  };

  /**
   * System volume
   *
   * The master volume (top bar / Quick settings) scales every <audio>/<video> in the app. An element can carry
   * data-app-volume="0..1" for its own level within that.
   */
  function masterVolume(s) { return !s || s.muted ? 0 : (s.volume == null ? 80 : s.volume) / 100; }
  function applyVolume(el) {
    const v = masterVolume(current.settings);
    const own = el.dataset && el.dataset.appVolume != null ? Math.max(0, Math.min(1, +el.dataset.appVolume)) : 1;
    try { el.volume = Math.max(0, Math.min(1, v * own)); } catch (e) { /* ignore */ }
  }
  document.addEventListener('play', (e) => { if (e.target && 'volume' in e.target) applyVolume(e.target); }, true);
  const applyAllVolumes = () => document.querySelectorAll('audio, video').forEach(applyVolume);

  /**
   * What is playing
   *
   * The desktop shows what each window plays (the top bar's chip, Quick settings) and can play, pause and skip it.
   * Nothing is asked of the app: its <audio> and <video> are watched (a muted one, such as a preview, isn't media),
   * and what it gives the browser's media session is used as is: the title, artist and artwork, and its handlers for
   * play, pause, previous and next. The desktop pauses the others when one starts (one plays at a time).
   */
  if (host && winId && host.media) {
    const handlers = {};
    const ms = navigator.mediaSession;
    if (ms && ms.setActionHandler) {
      const set = ms.setActionHandler.bind(ms);
      ms.setActionHandler = (action, fn) => { handlers[action] = typeof fn === 'function' ? fn : null; try { set(action, fn); } catch (e) { /* not supported */ } setTimeout(tell, 0); };
    }
    let last = null;
    const isMedia = (el) => el && (el.tagName === 'VIDEO' || el.tagName === 'AUDIO') && !el.muted;
    const ctl = {
      play() { if (handlers.play) handlers.play(); else if (last) last.play().catch(() => {}); },
      pause() { if (handlers.pause) handlers.pause(); else if (last) last.pause(); },
      next() { if (handlers.nexttrack) handlers.nexttrack(); },
      prev() { if (handlers.previoustrack) handlers.previoustrack(); },
    };
    function tell() {
      if (!last || !last.isConnected || (last.ended && !handlers.nexttrack) || !last.currentSrc) { host.media.report(winId, null); return; }
      const md = ms && ms.metadata;
      const art = md && md.artwork && md.artwork.length ? md.artwork[md.artwork.length - 1].src : '';
      host.media.report(winId, {
        playing: !last.paused && !last.ended,
        title: (md && md.title) || last.dataset.title || '',
        artist: (md && md.artist) || '',
        artwork: art,
        position: last.currentTime || 0,
        duration: isFinite(last.duration) ? last.duration : 0,
        canNext: !!handlers.nexttrack, canPrev: !!handlers.previoustrack,
      }, ctl);
    }
    ['play', 'playing', 'pause', 'ended', 'emptied', 'loadedmetadata'].forEach((t) => document.addEventListener(t, (e) => {
      if (!isMedia(e.target)) return;
      if (t === 'play' || t === 'playing' || !last) last = e.target;
      if (e.target === last) tell();
    }, true));
    window.addEventListener('pagehide', () => host.media.report(winId, null));
  }

  /**
   * Reload keys
   *
   * F5 and Ctrl+R inside an app reload that app (keeping what it hands to keepState), not the whole desktop. An app that
   * uses the keys itself (Files refreshes the folder) cancels the event and keeps them. Ctrl+F5 and Ctrl+Shift+R still
   * reload everything.
   */
  if (host && winId && host.win.reload) {
    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.shiftKey || e.altKey) return;
      const f5 = e.key === 'F5' && !e.ctrlKey && !e.metaKey;
      const ctrlR = (e.ctrlKey || e.metaKey) && (e.key === 'r' || e.key === 'R');
      if (!f5 && !ctrlR) return;
      e.preventDefault();
      host.win.reload(winId);
    });
  }

  /**
   * App switcher keys
   *
   * Alt+` / Alt+Tab pressed inside an app go to the shell's window switcher.
   */
  if (host && host.switcher) {
    document.addEventListener('keydown', (e) => {
      if ((e.altKey && (e.key === 'Tab' || e.code === 'Backquote')) || (e.key === 'Escape' && host.switcher.open)) {
        if (host.switcher.key({ key: e.key, code: e.code, altKey: e.altKey, shiftKey: e.shiftKey, preventDefault: () => {} })) { e.preventDefault(); e.stopImmediatePropagation(); }
      }
    }, true);
    document.addEventListener('keyup', (e) => { if (e.key === 'Alt' && host.switcher.open) host.switcher.release(); }, true);
  }

  /**
   * Tasks
   *
   * The desktop asks every window now and then whether its page still answers (System Monitor's Not responding): the
   * answer goes back from here. Ctrl+Shift+` or Ctrl+Shift+Esc in an app opens System Monitor, as on the desktop.
   *
   * Input in the app counts as someone using the desktop (usage tracking stops after 5 minutes without any). The bytes
   * this window's page received (System Monitor › Performance › Network) are handed over every 2 seconds. Ctrl+Alt+S,
   * PrtSc, Alt+PrtSc and Shift+PrtSc in an app take a screenshot, as on the desktop.
   */
  if (host) {
    window.addEventListener('message', (e) => {
      if (e.source === window.parent && e.data && e.data.los === 'ping') window.parent.postMessage({ los: 'pong' }, location.origin);
    });
    if (host.tasks && host.tasks.input) {
      let told = 0;
      const seen = () => { const now = Date.now(); if (now - told > 5000) { told = now; host.tasks.input(); } };
      ['pointerdown', 'keydown', 'wheel', 'pointermove'].forEach((t) => document.addEventListener(t, seen, { capture: true, passive: true }));
    }
    if (host.perf && typeof PerformanceObserver === 'function') {
      let got = 0;
      try {
        new PerformanceObserver((list) => { list.getEntries().forEach((e) => { got += e.transferSize || 0; }); }).observe({ type: 'resource', buffered: true });
        setInterval(() => { if (got) { host.perf.received(got); got = 0; } }, 2000);
      } catch (e) { /* not in this browser */ }
    }
    if (host.capture) {
      const prt = (e) => {
        const snip = e.ctrlKey && e.altKey && !e.shiftKey && (e.code === 'KeyS' || e.code === 'KeyR' || /^[sr]$/i.test(String(e.key)));
        if ((snip || e.key === 'PrintScreen' || e.code === 'PrintScreen') && host.capture.key({ type: e.type, key: e.key, code: e.code, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey })) { e.preventDefault(); e.stopPropagation(); }
      };
      document.addEventListener('keydown', prt, true);
      document.addEventListener('keyup', prt, true);
    }
    if (host.tasks && host.tasks.openMonitor) {
      document.addEventListener('keydown', (e) => {
        if (e.ctrlKey && e.shiftKey && (e.key === 'Escape' || e.code === 'Backquote' || e.key === '`' || e.key === '~')) { e.preventDefault(); host.tasks.openMonitor(); }
      }, true);
    }
  }
  const tasks = {
    /** The open windows: [{ id, app: { id, name, img }, title, dirty, min, max, focused, asleep, starting, responding, opened, rect }] */
    list: () => (host && host.tasks ? host.tasks.list() : []),

    /** What LiteOS keeps running in the background: [{ id, name, detail, since }] */
    services: () => (host && host.tasks ? host.tasks.services() : []),

    /** fn(list) whenever a window opens, closes, changes or stops answering. Returns a function that stops it. */
    watch: (fn) => (host && host.tasks ? host.tasks.subscribe(fn, winId) : () => {}),

    /** Bring a window to the front (restoring it when minimised). */
    focus: (id) => !!(host && host.tasks && host.tasks.focus(id)),

    /** Close a window as its close button does, asking about unsaved changes. -> Promise<boolean> */
    close: (id) => (host && host.tasks ? host.tasks.close(id) : Promise.resolve(false)),

    /** Close a window without asking. Ask the person first: unsaved changes are lost. -> Promise<boolean> */
    end: (id) => (host && host.tasks ? host.tasks.end(id) : Promise.resolve(false)),
  };

  /** Screenshots of the LiteOS screen (the desktop does the capturing: capture.js). */
  const capture = {
    /** Whether this browser, on this address, can capture the screen (it needs HTTPS). */
    supported: () => !!(host && host.capture && host.capture.supported()),

    /**
     * Take one. opts: { mode: 'region' | 'window' | 'screen' | 'active', delay: seconds }. This window is hidden
     * while it is taken; it is saved in /Pictures/Screenshots and copied. -> { path, width, height, copied } | null
     */
    take: (opts) => (host && host.capture ? host.capture.take(opts || {}, winId) : Promise.resolve(null)),

    /**
     * Record the screen. opts: { mode: 'region' | 'window' | 'screen' }. The area and the sound are chosen on the
     * desktop; this window is hidden until it stops. Asked again while one is under way, it stops it.
     */
    record: (opts) => (host && host.capture && host.capture.record ? host.capture.record(opts || {}, winId) : Promise.resolve(null)),

    /** Whether a recording is under way. */
    get recording() { return !!(host && host.capture && host.capture.recording); },
  };

  /** How the desktop's page is doing (System Monitor › Performance): the whole desktop, never one app. */
  const perf = {
    /** The last 5 minutes, every 2 seconds, oldest first: [{ t, mem, busy, lag, longest, tasks, rx, tx, fps }] */
    history: () => (host && host.perf ? host.perf.history() : []),

    /** { since, received, sent, memHigh } since the desktop started. */
    totals: () => (host && host.perf ? host.perf.totals() : null),

    /** fn(sample) every 2 seconds; the frame rate is counted only while something watches. Returns a function that stops it. */
    watch: (fn) => (host && host.perf ? host.perf.watch(fn, winId) : () => {}),
  };

  /**
   * Dialogs
   *
   * File, folder, confirm, prompt and alert dialogs, with browser fallbacks.
   */
  const dialog = {
    /**
     * Pick a file. opts: { title, accept: ['ldoc'], startIn: '/Documents', multiple } -> path | null; with multiple:
     * true, a list of paths | null.
     */
    open(opts) {
      if (host) return host.dialog.open(opts || {}, winId);
      return Promise.resolve(window.prompt('Path to open', (opts && opts.startIn) || '/Documents/'));
    },

    /** Pick a save location. opts: { title, defaultName, ext, startIn } -> path | null */
    save(opts) {
      if (host) return host.dialog.save(opts || {}, winId);
      return Promise.resolve(window.prompt('Save as', '/Documents/' + ((opts && opts.defaultName) || 'Untitled')));
    },

    /** Pick a folder. opts: { title, startIn } -> path | null */
    folder(opts) {
      if (host) return host.dialog.folder(opts || {}, winId);
      return Promise.resolve(window.prompt('Folder', '/'));
    },

    /** opts: { title, message, okLabel, danger } -> boolean */
    confirm(opts) {
      if (typeof opts === 'string') opts = { message: opts };
      if (host) return host.dialog.confirm(opts, winId);
      return Promise.resolve(window.confirm(opts.message || opts.title));
    },

    /** opts: { title, label, value, okLabel } -> string | null */
    prompt(opts) {
      if (typeof opts === 'string') opts = { label: opts };
      if (host) return host.dialog.prompt(opts, winId);
      return Promise.resolve(window.prompt(opts.label || opts.title, opts.value || ''));
    },
    alert(opts) {
      if (typeof opts === 'string') opts = { message: opts };
      if (host) return host.dialog.alert(opts, winId);
      window.alert(opts.message); return Promise.resolve();
    },
  };

  /**
   * The running app and its storage
   *
   * The app is read from the page's address: every app page lives at /apps/<id> (a bundled app) or /apps/<id>/<file>
   * (an app that is a package of static files), so OS.app is known before anything is asked of the server.
   *
   * OS.storage is the app's private data, kept per user in the drive under /.apps/<id>/ (hidden from Files, counted
   * in the user's storage). A guest's lives in its browser drive with its files, since the guest's drive calls never
   * reach the server. Keys and values are kept in one JSON file; file(name) is for data too large for that.
   */
  const appInfo = host && host.sandboxed ? host.app : (function () {
    const rel = location.pathname.slice(new URL(BASE, location.href).pathname.length);
    const m = /^apps\/([a-z0-9][a-z0-9.-]*)(?:\/|$)/.exec(rel);
    const a = m && window.LOS_app && window.LOS_app(m[1]);
    return a ? Object.freeze({ id: a.id, name: a.name, version: a.version || '' }) : null;
  })();

  const storage = appInfo && (function () {
    const dir = '/.apps/' + appInfo.id;
    const DATA = dir + '/storage.json';
    const made = new Set();
    let chain = Promise.resolve();
    async function ensure(path) {
      for (const d of ['/.apps', dir, path]) {
        if (!d || made.has(d)) continue;
        try { await fs.mkdir(d); } catch (e) { /* already there */ }
        made.add(d);
      }
    }
    async function load() {
      try {
        const v = JSON.parse((await fs.read(DATA, { track: false })).content || '{}');
        return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
      } catch (e) { return {}; }
    }

    /** Changes run one after another, each on what is saved now, so two calls in a row both land. */
    function change(fn) {
      const next = chain.then(async () => { const d = await load(); fn(d); await ensure(); await fs.write(DATA, JSON.stringify(d)); });
      chain = next.catch(() => {});
      return next;
    }
    const key = (k) => { if (typeof k !== 'string' || !k) throw new Error('OS.storage: a key is a non-empty string.'); return k; };
    return Object.freeze({
      /** The value stored under key, or null. */
      get: async (k) => { key(k); await chain; const d = await load(); return Object.prototype.hasOwnProperty.call(d, k) ? d[k] : null; },

      /** Stores any value JSON can hold. */
      set: (k, value) => change((d) => { d[key(k)] = value === undefined ? null : value; }),
      remove: (k) => change((d) => { delete d[key(k)]; }),

      /** Every key. */
      keys: async () => { await chain; return Object.keys(await load()); },

      /**
       * A file of the app's own, for larger data: { path, read() -> text or null, write(text) }. The name is a plain file
       * name (no folders). There is no remove: deleting from a drive goes to the Trash, where app data doesn't belong.
       */
      file(name) {
        if (typeof name !== 'string' || !/^[^/\\.][^/\\]{0,120}$/.test(name)) throw new Error('OS.storage.file: use a plain file name, such as "cache.json".');
        const files = dir + '/files';
        const path = files + '/' + name;
        return Object.freeze({
          path,
          read: async () => { try { return (await fs.read(path, { track: false })).content; } catch (e) { return null; } },
          write: async (text) => { await ensure(files); return fs.write(path, text); },
        });
      },
    });
  })();

  /**
   * Components
   *
   * Runtimes, models and tools from the store, kept in this browser by the desktop (assets/js/components.js). An app
   * names what it may load in its manifest ("uses": ["runtime.python"]) and loads only those. It never downloads on its
   * own: when has() is false, the feature says what's missing and offers get(), which asks the person first.
   */
  const components = (function () {
    const hc = () => (host && host.components) || null;

    /** This page's record of the component (it may be newer than the desktop's, which loaded first). */
    const rec = (name) => ((window.LOS_CONFIG && window.LOS_CONFIG.components) || []).find((c) => c.provides === name) || null;

    /**
     * The page's list brought up to date from the server (at most every 15 seconds), so a component approved or
     * replaced after this window opened is known without reloading it.
     */
    let freshAt = 0;
    async function fresh() {
      if (Date.now() - freshAt < 15000 || !window.LOS_CONFIG) return;
      freshAt = Date.now();
      try {
        const list = await api('components.mine', undefined, {});
        if (Array.isArray(list)) window.LOS_CONFIG.components = list;
      } catch (e) { /* keep what the page came with */ }
    }
    const uses = () => (appInfo && window.LOS_app(appInfo.id) && window.LOS_app(appInfo.id).uses) || [];

    /** A system app (the Store, Settings) manages every component; any other app only those in its "uses". */
    const mustUse = (name) => {
      const self = appInfo && window.LOS_app(appInfo.id);
      if (self && self.system) return;
      if (!uses().includes(name)) throw new Error('This app doesn’t list "' + name + '" in "uses" in its manifest.json.');
    };
    return Object.freeze({
      /** { id, provides, name, summary, version, size, memory, onDevice, update, downloading } or null when none is approved for this account. */
      info: async (name) => { await fresh(); return hc() ? hc().info(name, rec(name)) : null; },

      /** Whether the component is on this device. */
      has: async (name) => { await fresh(); return !!(hc() && await hc().has(name, rec(name))); },

      /**
       * Where to load it from: { id, provides, name, version, base, files, cache }. The app's worker reads the files
       * from Cache Storage (caches.open(cache), keys base + file). Fails when it isn't on the device.
       */
      load: async (name) => { mustUse(name); if (!hc()) throw new Error('Components work only inside LiteOS.'); await fresh(); return hc().load(name, rec(name)); },

      /** Asks the person, then downloads it. -> true once it's on the device. opts.onProgress(loaded, total). */
      get: async (name, opts) => { mustUse(name); await fresh(); return hc() ? hc().get(name, winId, opts || {}, rec(name)) : false; },

      /** Every component on this device: [{ id, provides, name, version, size }] (Settings). */
      device: async () => (hc() ? hc().device() : []),

      /** Frees the space a component takes on this device (Settings). */
      remove: async (id) => (hc() ? hc().remove(id) : undefined),
    });
  })();

  /**
   * Settings / theme
   *
   * Theme, accent, accessibility modes and text size, applied on change.
   */
  let current = host ? host.state : { user: null, settings: {}, system: {} };
  const listeners = [];

  /** Accessibility modes shared by the shell and every app (see assets/css/a11y.css). */
  function applyA11y(r, s) {
    s = s || {};
    const contrast = s.contrast === 'dark' || s.contrast === 'light' ? s.contrast : 'off';
    r.dataset.contrast = contrast;
    if (contrast !== 'off') r.style.setProperty('--accent', contrast === 'dark' ? '#FFE600' : '#0000C8');
    r.dataset.motion = s.reduceMotion ? 'reduce' : 'normal';
    r.dataset.focus = s.focusRing ? 'strong' : 'normal';
    r.dataset.cursor = s.cursorSize || 'default';
    r.dataset.captions = s.captionSize || 'medium';
    const carets = { accent: 'var(--accent)', red: '#E5484D', green: '#1F9D61', purple: '#8E4EC6' };
    if (carets[s.caretColor]) { r.dataset.caret = s.caretColor; r.style.setProperty('--caret', carets[s.caretColor]); }
    else { delete r.dataset.caret; r.style.removeProperty('--caret'); }
  }

  function effectiveTheme(s) {
    if (s.theme === 'auto') return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    return s.theme === 'dark' ? 'dark' : 'light';
  }
  function applyTheme(s) {
    if (!s) return;
    const root = document.documentElement;
    root.dataset.theme = effectiveTheme(s);
    root.dataset.glass = s.transparency === false ? 'off' : 'on';
    if (s.accent) root.style.setProperty('--accent', s.accent);
    applyA11y(root, s);
    const zoom = { default: 1, large: 1.1, larger: 1.22 }[s.textSize] || 1;
    document.body && (document.body.style.zoom = zoom === 1 ? '' : String(zoom));
  }

  if (host) {
    host.subscribe(function onState(state) {
      current = state;
      applyTheme(state.settings);
      applyAllVolumes();
      listeners.forEach((fn) => { try { fn(state.settings, state); } catch (e) { console.error(e); } });
    }, winId);
  }

  /**
   * Popup menu helper
   *
   * Show a context menu at a MouseEvent or {x, y}. items: [{ label, icon, key, danger, disabled, checked, action }],
   * { label, icon, items: [...] } for a submenu, or 'sep' (see menu.js). opts: { onClose } (told once the menu goes,
   * e.g. to drop the pressed look of the button that opened it). Returns a function that closes it.
   */
  function menu(items, at, opts) { return window.LOS_menu.open(items, at, opts && typeof opts.onClose === 'function' ? { onClose: opts.onClose } : undefined); }
  function closeMenu() { window.LOS_menu.close(); }

  /**
   * Clicking anywhere inside an app brings its window to the front and closes shell menus (launcher etc.). pointerdown
   * too: an app that cancels pointerdown (a canvas editor) suppresses mousedown. A click in a frame inside the app (a
   * web page in the Browser) never reaches this document, but it moves focus into that frame: this window blurs while
   * its document still holds the focus. When focus leaves for another window, the shell isn't told: ask it to look.
   */
  const raise = () => { if (host && host.focusWindow && winId) host.focusWindow(winId); };
  document.addEventListener('pointerdown', raise, true);
  document.addEventListener('mousedown', raise, true);
  window.addEventListener('blur', () => setTimeout(() => {
    if (document.hasFocus()) raise();
    else if (host && host.focusChanged) host.focusChanged();
  }, 0));

  /**
   * The device (LiteLink)
   *
   * On a LiteLink thin client, LiteLink gives every LiteOS frame its own window.LiteLink: the device's USB drives,
   * sound, network, power, Bluetooth, printers… (see docs/apps/development/litelink.md). OS.device wraps this frame's
   * one. Everywhere else api is null, ready gives null and has() is false, so device features stay off on an ordinary
   * PC.
   */
  const LL = typeof window.LiteLink === 'object' && window.LiteLink && window.LiteLink.version >= 1 ? window.LiteLink : null;
  let devCaps = null;
  const devReady = LL ? Promise.resolve(LL.ready).then((c) => { devCaps = c || null; return devCaps; }, () => null) : Promise.resolve(null);
  const device = Object.freeze({
    /** window.LiteLink, or null off a LiteLink device. Check has() (after ready) before using an area. */
    get api() { return LL; },

    /** Resolves to the capabilities ({ storage, audio, network, power, print, … }), or null; never rejects. */
    ready: devReady,

    /** True once the device answered. */
    get available() { return !!devCaps; },

    /** What the device and this connection allow ({} until ready). */
    get capabilities() { return devCaps || {}; },

    /** Whether an area ('storage', 'audio', 'network', 'power', 'session', 'bluetooth', 'print', …) can be used. */
    has(area) { return !!(devCaps && devCaps[area]); },
  });

  /**
   * The user's fonts
   *
   * Fonts installed from Character Map are in /.apps/fonts/, listed in fonts.json ([{ family, style, weight, italic,
   * file }]). Every LiteOS frame registers them as web fonts as it starts, so text set in one draws in any app; each is
   * fetched only when something on the page uses it (a guest's, from the browser's drive, are read at once). The list
   * is kept for the tab in sessionStorage and read again when Character Map installs or removes one (fonts.changed(),
   * heard by every frame on the BroadcastChannel liteos.fonts).
   */
  const FONT_DIR = '/.apps/fonts';
  const fontFaces = [];
  function readFontList(fresh) {
    if (!fresh) {
      try { const c = sessionStorage.getItem('los.fonts'); if (c) return Promise.resolve(JSON.parse(c)); } catch (e) { /* storage off */ }
    }
    return fs.read(FONT_DIR + '/fonts.json', { track: false })
      .then((r) => JSON.parse(String(r.content || '[]')), () => [])
      .then((l) => {
        const ok = Array.isArray(l) ? l.filter((f) => f && typeof f.family === 'string' && f.family && typeof f.file === 'string' && /^[^\\/]+$/.test(f.file)) : [];
        try { sessionStorage.setItem('los.fonts', JSON.stringify(ok)); } catch (e) { /* storage off */ }
        return ok;
      }, () => []);
  }
  function registerFonts(list) {
    if (typeof FontFace !== 'function' || !document.fonts) return list;
    fontFaces.splice(0).forEach((f) => { try { document.fonts.delete(f); } catch (e) { /* gone */ } });
    const guest = !!(window.LOS_CONFIG && window.LOS_CONFIG.guest && !(navigator.serviceWorker && navigator.serviceWorker.controller));
    list.forEach(async (f) => {
      try {
        const path = FONT_DIR + '/' + f.file;
        const source = guest ? await (await fs.readBlob(path)).arrayBuffer() : 'url("' + fs.rawUrl(path) + '")';
        const face = new FontFace(f.family, source, { weight: String(f.weight || 400), style: f.italic ? 'italic' : 'normal' });
        document.fonts.add(face);
        fontFaces.push(face);
      } catch (e) { /* a damaged or missing font: left out */ }
    });
    return list;
  }

  /** A store app gets no fonts from the drive (it may not read /.apps/fonts). */
  let fontsReady = host && host.sandboxed ? Promise.resolve([]) : readFontList(false).then(registerFonts);
  try {
    new BroadcastChannel('liteos.fonts').onmessage = () => { fontsReady = readFontList(true).then(registerFonts); };
  } catch (e) { /* no BroadcastChannel */ }
  const fonts = Object.freeze({
    /** The installed fonts: [{ family, style, weight, italic, file }] (registered in this frame already). */
    list: () => fontsReady,

    /** After installing or removing one: every frame reads the list again. */
    changed() {
      fontsReady = readFontList(true).then(registerFonts);
      try { const ch = new BroadcastChannel('liteos.fonts'); ch.postMessage('changed'); ch.close(); } catch (e) { /* no BroadcastChannel */ }
      return fontsReady;
    },
  });

  /**
   * Public API
   *
   * window.LiteOS: the app, user, settings, open, notify, print and ready.
   */
  const LiteOS = {
    /** The SDK's version (semver). An app's manifest "sdk" range is checked against it (App\Support\Sdk). */
    version: SDK_VERSION,

    /** The running app: { id, name, version }, or null on a page that isn't an app's. */
    app: appInfo,

    /** File-type groups by extension: { image, video, audio, text } (config liteos.kinds). */
    kinds: Object.freeze(Object.assign({}, window.LOS_KINDS || {})),

    /** The app's private data, per user (see above), or null on a page that isn't an app's. */
    storage,

    /** Runtimes, models and tools from the store (see above). */
    components,
    device,
    inShell: !!host,
    args: Object.fromEntries(params.entries()),
    get user() { return current.user; },
    get settings() { return current.settings || {}; },
    get system() { return current.system || {}; },
    api,
    fs,
    media,
    win,
    tasks,
    perf,
    capture,
    dialog,

    /**
     * Files dragged onto a web page in the Browser (LiteOSHost.drag): offer(paths) -> token, for the drag data;
     * take(token) -> paths | null, once. null where the shell doesn't offer it.
     */
    drag: host && host.drag ? Object.freeze({ offer: (paths) => host.drag.offer(paths), take: (token) => host.drag.take(token) }) : null,
    menu,
    closeMenu,
    util,
    fonts,

    /** An in-app toolbar glyph (LiteOS's own line icons). */
    icon: (name, size, cls) => window.LOS_icon(name, size, cls),

    /** A system icon's URL from the icon set, by role: LiteOS.sysIcon('place.downloads'). */
    sysIcon: (role, opts) => window.LOS_sysIcon(role, opts),

    /** A system icon for a glyph name or role, as markup (the set's file, or the glyph when the set has none). */
    sysGlyph: (name, size, cls) => window.LOS_sysGlyph(name, size, cls),

    /** A file or folder's icon from the icon set, as an <img>, size × size. */
    fileTile: (entry, size, cls) => window.LOS_fileTile(entry, size, cls),

    /** Open an app: LiteOS.open('documents', { path: '/Documents/a.ldoc' }) */
    open(appId, args) { if (host) host.openApp(appId, args || {}); else location.href = BASE + 'apps/' + appId + '?' + new URLSearchParams(args || {}); },

    /** Open a file with its default app. */
    openFile(path) { if (host) host.openFile(path); },

    /**
     * Notification. Second argument is a type ('info' | 'success' | 'error') or options:
     *   { type, title, image (URL or a drive path like '/Pictures/a.jpg'), imageShape: 'round',
     *     actions: [{ label: 'Open', action }] }  (text buttons along the bottom; each closes the notification)
     * The app's icon and name are added automatically.
     */
    notify(message, opts) {
      const o = typeof opts === 'string' ? { type: opts } : Object.assign({}, opts || {});
      o.type = o.type || 'info';
      o.win = winId;
      if (host) host.notify(message, o); else console.log('[notify]', o.title || '', message);
    },

    /** The signed-in session: lock the screen, or sign out (the shell asks first about unsaved changes). */
    session: {
      lock() { if (host && host.lock) host.lock(); },
      signOut() { if (host && host.signOut) host.signOut(); },
    },

    /** Save user settings (partial). */
    saveSettings(changes) { return host ? host.saveSettings(changes) : api('settings.save', { settings: changes }); },
    onSettings(fn) { listeners.push(fn); },

    /**
     * Print a PDF (Blob, ArrayBuffer or bytes) with LiteOS's print dialog: on a LiteLink device that allows printing,
     * it lists the device's printers and sends it. opts: { title, copies, pages ('1-3,5') } (copies and pages are where
     * the dialog starts; the person can change them).
     * -> { job, printer } once sent, null if the person cancelled, or false when LiteOS can't print here: then print
     * the app's own way (window.print()), as before.
     */
    print(pdf, opts) { return host && host.print ? host.print.print(pdf, opts || {}, winId) : Promise.resolve(false); },

    /** Whether print() will show LiteOS's print dialog (a LiteLink device that allows printing). */
    canPrint() { return host && host.print ? host.print.available() : Promise.resolve(false); },

    /** The signed-in user's documents still waiting or printing: [{ job, printer, title, state, message }]. */
    printJobs() { return host && host.print ? host.print.jobs() : Promise.resolve([]); },

    /** Cancel one of them. */
    cancelPrintJob(job) { return host && host.print ? host.print.cancel(job) : Promise.reject(new Error('Printing isn’t available here.')); },

    /** Run fn once the DOM is ready and the theme is applied. */
    ready(fn) {
      const run = async () => {
        if (host && host.ready) await host.ready;
        if (!host) {
          try {
            const s = await q('auth.status');
            current = { user: s.user, settings: s.settings || {}, system: s.system || {} };
          } catch (e) { /* not signed in */ }
        }
        applyTheme(current.settings);
        fn(LiteOS);
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
    },
  };

  window.LiteOS = LiteOS;
})();
