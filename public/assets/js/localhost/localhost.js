/**
 * Virtual localhost
 *
 * http://localhost:<port> inside LiteOS. Nothing listens on a real port: a server (php -S in Code's terminal or the
 * Terminal app) registers its port with this window, and LiteOS's windows on this device find it over a channel of
 * LiteOS's own origin, so the address can be opened from another window, such as the Browser, and from nowhere else.
 *
 *   LOS_localhost.isLocal(url)                         whether a URL is a virtual localhost address
 *   LOS_localhost.host(port, handler) -> stop()        serves a port from this window; handler(request) -> response
 *   LOS_localhost.request(url, request) -> response    from whichever window serves the port
 *   LOS_localhost.view(container, url, o) -> view      shows the server's pages in a sandboxed frame
 *
 * A request is { method, url (path and query), headers: { name: value }, body: ArrayBuffer | null }; a response is
 * { status, headers: { name: [values] }, body: ArrayBuffer, cookies (the jar as document.cookie shows it) }.
 *
 * The viewer's frame is sandboxed like Code's live preview (the /apps/code/preview page and its policy): no origin, so
 * the page has no session, cookies or storage of LiteOS's. The page's stylesheets, scripts and pictures are fetched
 * from the server and inlined before it's written in, and a small script at its top hands its links, forms, location
 * changes, fetch and XMLHttpRequest calls to the viewer, and keeps document.cookie, localStorage and sessionStorage in
 * memory, for the server's own cookies.
 */
(function () {
  'use strict';

  const CHANNEL = 'los-localhost';
  const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:(\d{1,5}))?(\/|$)/i;
  const hosted = new Map();
  const waiting = new Map();
  let seq = 0;
  const me = Math.random().toString(36).slice(2);
  const ch = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;

  const portOf = (url) => { const m = LOCAL.exec(String(url)); return m ? +(m[3] || 80) : 0; };
  const isLocal = (url) => LOCAL.test(String(url));
  const canonical = (url) => { const u = new URL(url); return 'http://localhost' + (u.port && u.port !== '80' ? ':' + u.port : '') + u.pathname + u.search + u.hash; };

  if (ch) {
    ch.onmessage = async (e) => {
      const m = e.data || {};
      if (m.to && m.to !== me) return;
      if (m.t === 'ask' && hosted.has(m.port)) ch.postMessage({ t: 'here', id: m.id, to: m.from, port: m.port });
      else if (m.t === 'here' || m.t === 'res') { const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } }
      else if (m.t === 'req' && hosted.has(m.port)) {
        let res;
        try { res = await hosted.get(m.port).handle(m.request); } catch (err) { res = { error: err && err.message ? err.message : String(err) }; }
        ch.postMessage({ t: 'res', id: m.id, to: m.from, res });
      } else if (m.t === 'cookie' && hosted.has(m.port)) { const h = hosted.get(m.port); if (h.setCookie) h.setCookie(m.cookie); }
    };
  }

  /** Asks the other windows whether one serves port. -> true or false */
  function taken(port) {
    if (hosted.has(port)) return Promise.resolve(true);
    if (!ch) return Promise.resolve(false);
    return new Promise((ok) => {
      const id = me + ':' + (++seq);
      const timer = setTimeout(() => { waiting.delete(id); ok(false); }, 250);
      waiting.set(id, () => { clearTimeout(timer); ok(true); });
      ch.postMessage({ t: 'ask', id, from: me, port });
    });
  }

  /** Serves port from this window. o: { handle(request) -> response, setCookie(text) }. -> stop() */
  function host(port, o) {
    hosted.set(port, o);
    return () => { if (hosted.get(port) === o) hosted.delete(port); };
  }

  /** A request to the server on url's port, here or in another window. -> response, or { refused: true } */
  async function request(url, req) {
    const port = portOf(url);
    if (hosted.has(port)) return hosted.get(port).handle(req);
    if (!ch) return { refused: true };
    return new Promise((ok) => {
      const id = me + ':' + (++seq);
      let answered = false;
      const done = (m) => { answered = true; ok(m.res && !m.res.error ? m.res : { refused: !m.res, error: m.res && m.res.error }); };

      /** Whether anyone serves the port is known quickly; a slow script then gets as long as its server allows. */
      const probe = setTimeout(async () => { if (!answered && !(await taken(port))) { waiting.delete(id); ok({ refused: true }); } }, 300);
      waiting.set(id, (m) => { clearTimeout(probe); done(m); });
      ch.postMessage({ t: 'req', id, from: me, port, request: req });
    });
  }

  function setCookie(url, text) {
    const port = portOf(url);
    if (hosted.has(port)) { const h = hosted.get(port); if (h.setCookie) h.setCookie(text); return; }
    if (ch) ch.postMessage({ t: 'cookie', port, cookie: text });
  }

  const MAX_INLINE = 8 * 1048576;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const header = (res, name) => { const v = res && res.headers && res.headers[name.toLowerCase()]; return Array.isArray(v) ? v[0] : v || ''; };
  const text = (buf) => new TextDecoder().decode(buf || new ArrayBuffer(0));
  function newToken() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  function dataUrl(buf, type) {
    let s = '';
    const b = new Uint8Array(buf);
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return 'data:' + (type || 'application/octet-stream').split(';')[0] + ';base64,' + btoa(s);
  }

  /**
   * The script at the top of every page: it hands the page's own traffic to the viewer (links, forms, location
   * changes, fetch, XMLHttpRequest), and keeps document.cookie and the page's storage. T: this page's token; B: the
   * page's address; O: the server's (http://localhost:<port>); C: the cookies the page may see.
   */
  function shim(T, B, O, C) {
    return '<script>(function(){var T=' + JSON.stringify(T) + ',B=' + JSON.stringify(B) + ',O=' + JSON.stringify(O) + ',C=' + JSON.stringify(C) + ',P=location.pathname.replace(/[^/]*$/,"");' +
      'function abs(h){try{return new URL(h,B).href}catch(e){return null}}' +
      'function loc(u){return!!u&&(u===O||u.indexOf(O+"/")===0)}' +
      'function own(u){try{var x=new URL(u);if(x.origin!==location.origin)return u;var p=x.pathname;return p.indexOf(P)===0?abs(p.slice(P.length)+x.search+x.hash):O+p+x.search+x.hash}catch(e){return u}}' +
      'function send(m){m.__losLocal=1;m.token=T;parent.postMessage(m,"*")}' +
      'var n=0,W={};function call(r){return new Promise(function(ok,no){var id=++n;W[id]={ok:ok,no:no};send({kind:"fetch",id:id,req:r})})}' +
      'addEventListener("message",function(e){var d=e.data;if(e.source!==parent||!d||d.__losLocal!==1||d.token!==T)return;' +
      'if(d.kind==="fetched"){var w=W[d.id];delete W[d.id];if(w)d.error?w.no(new TypeError(d.error)):w.ok(d.res)}else if(d.kind==="cookies")C=d.cookies});' +
      'function go(u,m,b){send({kind:"nav",url:u,method:m||"GET",body:b||null})}' +
      'addEventListener("click",function(e){if(e.defaultPrevented||e.button!==0)return;var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a||a.hasAttribute("download"))return;' +
      'var h=a.getAttribute("href");if(!h||h.charAt(0)==="#"||/^javascript:/i.test(h))return;e.preventDefault();var u=abs(h);if(u)go(u)},false);' +
      'addEventListener("submit",function(e){if(e.defaultPrevented)return;e.preventDefault();var f=e.target,s=e.submitter;' +
      'var m=((s&&s.getAttribute("formmethod"))||f.getAttribute("method")||"get").toUpperCase(),u=abs((s&&s.getAttribute("formaction"))||f.getAttribute("action")||B)||B;' +
      'var fd;try{fd=new FormData(f,s)}catch(x){fd=new FormData(f)}' +
      'if(m!=="POST"){var q=new URLSearchParams();fd.forEach(function(v,k){if(typeof v==="string")q.append(k,v)});var x=new URL(u);x.search=q.toString();go(x.href,"GET");return}' +
      'var en=((s&&s.getAttribute("formenctype"))||f.getAttribute("enctype")||"application/x-www-form-urlencoded").toLowerCase(),list=[];fd.forEach(function(v,k){list.push([k,v])});' +
      'go(u,"POST",{enctype:en,entries:list})},false);' +
      'if(window.navigation)navigation.addEventListener("navigate",function(e){if(e.hashChange||e.downloadRequest!==null||!e.cancelable)return;var u=own(e.destination.url);if(!loc(u))return;e.preventDefault();go(u)});' +
      'var nf=window.fetch;window.fetch=function(i,o){var raw=typeof i==="string"?i:i instanceof URL?i.href:i&&i.url,u=typeof i==="string"||i instanceof URL?abs(String(i)):own(raw);' +
      'if(!loc(u))return nf.apply(this,arguments);var r=new Request("https://localhost.invalid/",Object.assign({},o||{},{method:(o&&o.method)||(i&&i.method)||"GET"}));' +
      'var hs={};r.headers.forEach(function(v,k){hs[k]=v});var p=/^(GET|HEAD)$/.test(r.method)?Promise.resolve(null):r.arrayBuffer();' +
      'return p.then(function(b){return call({method:r.method,url:u,headers:hs,body:b})}).then(function(x){var h=new Headers();Object.keys(x.headers||{}).forEach(function(k){[].concat(x.headers[k]).forEach(function(v){try{h.append(k,v)}catch(e){}})});' +
      'var res=new Response(x.status===204||x.status===304?null:x.body,{status:x.status||200,headers:h});try{Object.defineProperty(res,"url",{value:x.url||u})}catch(e){}return res})};' +
      'var NX=window.XMLHttpRequest;function X(){this._h={};this._l={};this.readyState=0;this.status=0;this.responseText="";this.response="";this.responseType=""}' +
      'X.prototype.open=function(m,u){this._m=String(m||"GET").toUpperCase();this._u=abs(u);this.readyState=1;this._ev("readystatechange")};' +
      'X.prototype.setRequestHeader=function(k,v){this._h[k.toLowerCase()]=v};X.prototype.getResponseHeader=function(k){var v=this._rh&&this._rh[k.toLowerCase()];return v==null?null:[].concat(v).join(", ")};' +
      'X.prototype.getAllResponseHeaders=function(){var r=this._rh||{};return Object.keys(r).map(function(k){return k+": "+[].concat(r[k]).join(", ")}).join("\\r\\n")};' +
      'X.prototype.addEventListener=function(k,f){(this._l[k]=this._l[k]||[]).push(f)};X.prototype.removeEventListener=function(k,f){this._l[k]=(this._l[k]||[]).filter(function(g){return g!==f})};' +
      'X.prototype._ev=function(k){var e={type:k,target:this};if(typeof this["on"+k]==="function")this["on"+k](e);(this._l[k]||[]).forEach(function(f){f.call(this,e)},this)};X.prototype.abort=function(){this._x=1};' +
      'X.prototype.overrideMimeType=function(){};X.prototype.send=function(b){var s=this,o={method:s._m,headers:s._h};if(b!=null&&!/^(GET|HEAD)$/.test(s._m))o.body=b;' +
      'window.fetch(s._u,o).then(function(r){s._rh={};r.headers.forEach(function(v,k){s._rh[k]=v});s.status=r.status;s.statusText="";return s.responseType==="arraybuffer"?r.arrayBuffer():s.responseType==="blob"?r.blob():r.text()}).then(function(v){if(s._x)return;' +
      'if(typeof v==="string"){s.responseText=v;s.response=s.responseType==="json"?(function(){try{return JSON.parse(v)}catch(e){return null}})():v}else s.response=v;s.readyState=4;s._ev("readystatechange");s._ev("load");s._ev("loadend")},function(){if(s._x)return;s.readyState=4;s._ev("readystatechange");s._ev("error");s._ev("loadend")})};' +
      'window.XMLHttpRequest=function(){var x=new NX(),y=new X(),real=null;return new Proxy(y,{get:function(t,k){if(k==="open")return function(m,u){var a=abs(u);if(loc(a))return y.open(m,u);real=x;return x.open.apply(x,arguments)};' +
      'var o=real||t,v=o[k];return typeof v==="function"?v.bind(o):v},set:function(t,k,v){(real||t)[k]=v;if(!real)x[k]=v;return true}})};' +
      'try{Object.defineProperty(document,"cookie",{configurable:true,get:function(){return C},set:function(v){send({kind:"cookie",cookie:String(v)});var kv=String(v).split(";")[0],k=kv.split("=")[0].trim();' +
      'C=C.split("; ").filter(function(p){return p&&p.split("=")[0]!==k}).concat(/=\\s*$/.test(kv)||/expires=Thu, 01 Jan 1970/i.test(v)?[]:[kv.trim()]).join("; ")}})}catch(e){}' +
      'function mem(){var d={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}' +
      '["localStorage","sessionStorage"].forEach(function(k){try{window[k].length}catch(e){try{Object.defineProperty(window,k,{configurable:true,value:mem()})}catch(x){}}});' +
      'var wo=window.open;window.open=function(u){var a=u&&abs(u);if(loc(a)){go(a);return null}return wo.apply(this,arguments)};' +
      'function title(){send({kind:"title",title:document.title||""})}addEventListener("DOMContentLoaded",function(){title();try{new MutationObserver(title).observe(document.querySelector("title")||document.head,{childList:true,subtree:true,characterData:true})}catch(e){}});' +
      '})();<\/script>';
  }

  /**
   * Shows the server's pages. o: { onNavigate(url) when the page moves to another address, onTitle(title),
   * onLoading(on), onExternal(url) for a link to the web, onDocument(response, url, type) answering true when the
   * caller shows that response itself (the Browser's JSON viewer), preview: the sandbox page's address }.
   * -> { go(url), reload(), destroy(), get url() }
   */
  function view(container, startUrl, o) {
    o = o || {};
    const page = o.preview || new URL('apps/code/preview', (window.LOS_CONFIG && window.LOS_CONFIG.base) || location.origin + '/').href;
    const frame = document.createElement('iframe');
    frame.className = 'los-localhost-frame';
    frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals');
    frame.setAttribute('title', 'Web page');
    frame.style.cssText = 'border:0;width:100%;height:100%;display:block;background:#fff';
    container.appendChild(frame);
    let current = canonical(startUrl);
    let token = '';
    let doc = '';
    let gen = 0;
    let gone = false;

    function onMessage(e) {
      const d = e.data;
      if (gone || e.source !== frame.contentWindow || !d || !token) return;
      if (d.__losPreview && d.token === token) {
        if (d.__losPreview === 'ready') frame.contentWindow.postMessage({ __losPreview: 'doc', token, doc }, '*');
        else if (d.__losPreview === 'written' && o.onLoading) o.onLoading(false);
        return;
      }
      if (d.__losLocal !== 1 || d.token !== token) return;
      if (d.kind === 'nav') navigate(d.url, d.method, d.body, true);
      else if (d.kind === 'title' && o.onTitle) o.onTitle(String(d.title || '').slice(0, 300));
      else if (d.kind === 'cookie') setCookie(current, d.cookie);
      else if (d.kind === 'fetch') {
        const r = d.req || {};
        const tok = token;
        if (!isLocal(r.url) || portOf(r.url) !== portOf(current)) { reply(tok, d.id, null, 'Only this server can be reached this way.'); return; }
        request(r.url, { method: r.method, url: pathOf(r.url), headers: r.headers || {}, body: r.body || null }).then((res) => {
          if (res.refused) reply(tok, d.id, null, 'localhost refused to connect.');
          else reply(tok, d.id, { status: res.status, headers: res.headers, body: res.body, url: r.url }, null, res.cookies);
        });
      }
    }
    function reply(tok, id, res, error, cookies) {
      if (gone || tok !== token || !frame.contentWindow) return;
      frame.contentWindow.postMessage({ __losLocal: 1, token: tok, kind: 'fetched', id, res, error }, '*', res && res.body ? [res.body] : []);
      if (cookies != null) frame.contentWindow.postMessage({ __losLocal: 1, token: tok, kind: 'cookies', cookies }, '*');
    }
    window.addEventListener('message', onMessage);

    const pathOf = (url) => { const u = new URL(url); return u.pathname + u.search; };

    /** A form's body as the browser would send it. -> { body, type } */
    async function formBody(b) {
      const fd = new FormData();
      (b.entries || []).forEach(([k, v]) => fd.append(k, v));
      if (b.enctype === 'multipart/form-data') {
        const r = new Response(fd);
        return { body: await r.arrayBuffer(), type: r.headers.get('content-type') };
      }
      const q = new URLSearchParams();
      (b.entries || []).forEach(([k, v]) => q.append(k, typeof v === 'string' ? v : (v && v.name) || ''));
      return { body: new TextEncoder().encode(q.toString()).buffer, type: 'application/x-www-form-urlencoded' };
    }

    /** Loads url (following redirects) and shows it. A POST that redirects is followed with GET, as browsers do. */
    async function navigate(url, method, body, push) {
      if (!isLocal(url)) { if (o.onExternal) o.onExternal(url); return; }
      if (portOf(url) !== portOf(current) && !push) current = canonical(url);
      const my = ++gen;
      if (o.onLoading) o.onLoading(true);
      let target = canonical(url);
      let req = { method: method || 'GET', url: pathOf(target), headers: { accept: 'text/html,*/*' }, body: null };
      if (body && req.method === 'POST') { const f = await formBody(body); req.body = f.body; req.headers['content-type'] = f.type; }
      let res;
      for (let hops = 0; hops < 10; hops++) {
        res = await request(target, req);
        if (my !== gen || gone) return;
        if (res.refused) break;
        const loc = header(res, 'location');
        if (!(res.status >= 300 && res.status < 400) || !loc) break;
        target = canonical(new URL(loc, target).href);
        if (!isLocal(target)) { if (o.onExternal) o.onExternal(target); if (o.onLoading) o.onLoading(false); return; }
        req = { method: res.status === 307 || res.status === 308 ? req.method : 'GET', url: pathOf(target), headers: { accept: 'text/html,*/*' }, body: res.status === 307 || res.status === 308 ? req.body : null };
      }
      current = target;
      if (o.onNavigate) o.onNavigate(current, req.method, !!push);
      await show(res, target, my);
    }

    /** The browser's own page for an address that gave no page, as any browser words it. */
    function errorPage(url, title, line, code) {
      const u = new URL(url);
      return '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(u.host) + '</title><style>body{font:15px system-ui,sans-serif;color:#333;background:#fff;margin:0;display:grid;place-items:center;min-height:100vh}' +
        'main{max-width:520px;padding:24px}h1{font-size:22px;font-weight:600;margin:0 0 10px}p{line-height:1.5;margin:0 0 8px;color:#555}.code{font-size:12px;color:#888;margin-top:16px}</style></head><body><main>' +
        '<h1>' + title + '</h1><p><b>' + esc(u.hostname) + '</b> ' + line + '</p><p class="code">' + code + '</p></main></body></html>';
    }

    /** Writes a response into the frame: HTML with its files inlined, a picture, or text. */
    async function show(res, url, my) {
      let html;
      let cookies = '';
      if (!res || res.refused) html = errorPage(url, 'This site can’t be reached', 'refused to connect.', 'ERR_CONNECTION_REFUSED');
      else if (res.error || !res.body || (!res.body.byteLength && res.status >= 500)) html = errorPage(url, 'This page isn’t working', 'didn’t send any data.', 'ERR_EMPTY_RESPONSE');
      else {
        cookies = res.cookies || '';
        const type = header(res, 'content-type').toLowerCase();
        if (o.onDocument && o.onDocument(res, url, type)) {
          if (my !== gen || gone) return;
          token = '';
          frame.src = 'about:blank';
          if (o.onLoading) o.onLoading(false);
          return;
        }
        if (!type || type.includes('text/html') || type.includes('xhtml')) html = await inline(text(res.body), url, my);
        else if (type.startsWith('image/')) html = '<!doctype html><html><head><title>' + esc(url.split('/').pop()) + '</title></head><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#0e0e0e"><img style="max-width:100%" src="' + dataUrl(res.body, type) + '"></body></html>';
        else html = '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(url.split('/').pop() || url) + '</title></head><body style="margin:0"><pre style="white-space:pre-wrap;word-break:break-word;margin:8px;font:13px ui-monospace,monospace">' + esc(text(res.body)) + '</pre></body></html>';
      }
      if (my !== gen || gone) return;
      token = newToken();
      const top = shim(token, url, new URL(url).origin, cookies) + '<meta charset="utf-8">';
      doc = /<head\b[^>]*>/i.test(html) ? html.replace(/<head\b[^>]*>/i, (m) => m + top) : top + html;
      if (o.onTitle) { const m = /<title[^>]*>([^<]*)<\/title>/i.exec(html); o.onTitle(m ? m[1].trim() : url.replace(/^http:\/\//, '')); }
      frame.src = page + (page.includes('?') ? '&' : '?') + 't=' + token;
    }

    /** The page's stylesheets, scripts and pictures from the server, inlined (the frame can't reach the server). */
    async function inline(html, url, my) {
      const d = new DOMParser().parseFromString(html, 'text/html');
      const get = async (ref, base) => {
        let u;
        try { u = new URL(ref, base).href; } catch (e) { return null; }
        if (!isLocal(u) || portOf(u) !== portOf(url)) return null;
        const r = await request(u, { method: 'GET', url: pathOf(u), headers: {}, body: null });
        if (r.refused || r.status !== 200 || !r.body || r.body.byteLength > MAX_INLINE) return null;
        return { url: u, res: r };
      };
      const cssUrls = async (css, base) => {
        const jobs = [];
        css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, ref) => { jobs.push(get(ref.trim(), base).then((x) => [m, x])); return m; });
        for (const [m, x] of await Promise.all(jobs)) if (x) css = css.split(m).join('url("' + dataUrl(x.res.body, header(x.res, 'content-type')) + '")');
        return css;
      };
      const jobs = [];
      d.querySelectorAll('link[href]').forEach((el) => {
        const rel = (el.getAttribute('rel') || '').toLowerCase();
        if (rel.includes('stylesheet')) {
          jobs.push(get(el.getAttribute('href'), url).then(async (x) => {
            if (!x) return;
            const st = d.createElement('style');
            if (el.media) st.media = el.media;
            st.textContent = await cssUrls(text(x.res.body), x.url);
            el.replaceWith(st);
          }));
        } else if (rel.includes('icon')) jobs.push(get(el.getAttribute('href'), url).then((x) => { if (x) el.setAttribute('href', dataUrl(x.res.body, header(x.res, 'content-type'))); }));
      });
      d.querySelectorAll('script[src]').forEach((el) => {
        jobs.push(get(el.getAttribute('src'), url).then((x) => {
          if (!x) return;
          el.removeAttribute('src');
          el.textContent = text(x.res.body).replace(/<\/script/gi, '<\\/script');
        }));
      });
      d.querySelectorAll('img[src], source[src], video[src], audio[src], input[type=image][src], video[poster]').forEach((el) => {
        ['src', 'poster'].forEach((a) => {
          if (!el.hasAttribute(a)) return;
          jobs.push(get(el.getAttribute(a), url).then((x) => { if (x) el.setAttribute(a, dataUrl(x.res.body, header(x.res, 'content-type'))); }));
        });
        if (el.hasAttribute('srcset')) el.removeAttribute('srcset');
      });
      d.querySelectorAll('style').forEach((el) => jobs.push(cssUrls(el.textContent, url).then((css) => { el.textContent = css; })));
      d.querySelectorAll('[style]').forEach((el) => jobs.push(cssUrls(el.getAttribute('style'), url).then((css) => el.setAttribute('style', css))));
      d.querySelectorAll('base').forEach((el) => el.remove());
      await Promise.all(jobs);
      if (my !== gen) return '';
      return '<!doctype html>' + d.documentElement.outerHTML;
    }

    navigate(current, 'GET', null, false);

    return {
      get url() { return current; },
      go(url) { navigate(url, 'GET', null, false); },
      reload() { navigate(current, 'GET', null, false); },
      destroy() { gone = true; window.removeEventListener('message', onMessage); frame.remove(); },
    };
  }

  window.LOS_localhost = { isLocal, portOf, canonical, taken, host, request, setCookie, view };
})();
