/*
 * LiteOS popup menus, shared by the desktop (os.js) and apps (sdk.js): context menus, the taskbar's jump lists and
 * the toolbar menus. A menu is a list of items:
 *
 *   { label, icon, img, color, key, danger, disabled, title, action }   a command (key: the shortcut shown at the right)
 *   { label, svg, ... }                                               the same with an app's own icon (an <svg> string)
 *   { label, icon | svg, controls: [...] }                            a row of small buttons at the right, e.g. Zoom
 *       control: { svg | icon, title, action, disabled, close } a button (close: the menu closes when it runs),
 *                { text } a value (a string or a function giving one), or 'sep'. A button that doesn't close the menu
 *                redraws the row, so values and disabled states (functions too) follow what it changed.
 *   { label, icon, items: [...] }                                     a submenu, opened on hover, click or →
 *   { ..., checked: true | false }                                    the current choice in a group gets a dot
 *   'sep'                                                             a line between groups
 *   { header } / { note }                                             a small heading / a line of text
 *
 * Keyboard: ↑ ↓ move, → opens a submenu, ← closes it, Enter runs, Esc closes.
 */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  /** A glyph name the system icon set has an icon for is drawn from the set (LOS_sysGlyph), any other as the glyph. */
  const icon = (n, s) => (window.LOS_sysGlyph ? window.LOS_sysGlyph(n, s) : window.LOS_icon ? window.LOS_icon(n, s) : '');
  let current = null;
  /** { el, at }: the button an outside press closed the menu on. */
  let lastOutside = null;

  /** The icon at the start of a row: a picture, the app's own svg, a glyph, or a blank of the same width. */
  function lead(it) {
    return it.img ? '<img class="mi-img" src="' + esc(it.img) + '" alt="">'
      : it.svg ? String(it.svg)
        : it.icon ? (it.color ? '<span class="mi-ico" style="color:' + esc(it.color) + '">' + icon(it.icon, 16) + '</span>' : icon(it.icon, 15))
          : '<span class="mi-blank"></span>';
  }

  /**
   * Opens a menu at {x, y} (or a MouseEvent); {above: true} puts it above y. Returns a function that closes it.
   * opts: { onClose, cls, parent (element to add it to; default document.body) }
   *
   * The same button pressed again while its menu was open: that press closed it (outside, below), so the click it ends
   * with doesn't open it again. A drop-down toggles.
   *
   * Clicks inside a frame (a web page, an app window) never reach this document, and a document that doesn't have focus
   * gets no blur when the user clicks elsewhere. So the menu takes focus here: then a click anywhere outside it, in a
   * frame, in another window or in the shell, blurs this window and closes the menu. Focus moving into a frame (the
   * window keeps focus in some browsers) also counts as leaving the menu.
   */
  function open(items, at, opts) {
    opts = opts || {};
    const ev = window.event;
    if (lastOutside && ev && ev.type === 'click' && Date.now() - lastOutside.at < 800 && ev.target && lastOutside.el.contains(ev.target)) {
      lastOutside = null;
      if (opts.onClose) opts.onClose();
      return () => {};
    }
    lastOutside = null;
    close();
    const host = opts.parent || document.body;
    /** Open menus, the root first. */
    const levels = [];
    const x = at.clientX != null ? at.clientX : at.x;
    const y = at.clientY != null ? at.clientY : at.y;
    let hoverTimer = null;

    /**
     * One menu's element. Hovering opens a submenu after a short pause, so crossing other rows on the way to an open
     * submenu doesn't close it; pressing keeps focus where it was.
     */
    function build(list, level) {
      const el = document.createElement('div');
      el.className = 'menu' + (level ? ' menu-sub' : '') + (opts.cls && !level ? ' ' + opts.cls : '');
      el.setAttribute('role', 'menu');
      const marks = list.some((it) => it && typeof it === 'object' && it.checked !== undefined);
      if (marks) el.classList.add('has-marks');
      list.forEach((it) => {
        if (it && it.controls) { el.appendChild(row(it)); return; }
        if (it === 'sep' || it === '-') {
          if (el.lastChild && !el.lastChild.classList.contains('menu-sep')) el.insertAdjacentHTML('beforeend', '<div class="menu-sep"></div>');
          return;
        }
        if (!it) return;
        if (it.header || it.note) { el.insertAdjacentHTML('beforeend', '<div class="' + (it.header ? 'menu-head' : 'menu-note') + '">' + esc(it.header || it.note) + '</div>'); return; }
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'menu-item' + (it.danger ? ' danger' : '') + (it.items ? ' has-sub' : '');
        b.setAttribute('role', 'menuitem');
        if (it.items) b.setAttribute('aria-haspopup', 'menu');
        b.disabled = !!it.disabled;
        if (it.title) b.title = it.title;
        b.innerHTML = (marks ? '<span class="mi-mark">' + (it.checked ? '<i></i>' : '') + '</span>' : '') + lead(it) +
          '<span class="mi-label">' + esc(it.label) + '</span>' +
          (it.items ? '<span class="mi-more">' + icon('forward', 14) + '</span>' : it.key ? '<span class="key">' + esc(it.key) + '</span>' : '');
        b._item = it;
        el.appendChild(b);
      });
      if (el.lastChild && el.lastChild.classList.contains('menu-sep')) el.lastChild.remove();

      el.addEventListener('click', (e) => {
        const ctl = e.target.closest('.mi-ctl');
        if (ctl) { e.stopPropagation(); press(ctl); return; }
        const b = e.target.closest('.menu-item');
        if (!b || b.disabled || b._item.controls) return;
        e.stopPropagation();
        if (b._item.items) { openSub(b, level); return; }
        run(b._item);
      });
      el.addEventListener('mouseover', (e) => {
        const b = e.target.closest('.menu-item');
        if (!b || b === el._hover) return;
        el._hover = b;
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => { if (b._item.items && !b.disabled) openSub(b, level); else closeFrom(level + 1); }, 160);
      });
      el.addEventListener('mousedown', (e) => e.preventDefault());
      return el;
    }

    /** A row with buttons at the right (controls); it is focused through its buttons. */
    function row(it) {
      const r = document.createElement('div');
      r.className = 'menu-item menu-row';
      r.setAttribute('role', 'group');
      r.setAttribute('aria-label', it.label || '');
      r.tabIndex = -1;
      r.innerHTML = lead(it) + '<span class="mi-label">' + esc(it.label) + '</span><span class="mi-ctls"></span>';
      r._item = it;
      fillRow(r);
      return r;
    }
    function fillRow(r) {
      const value = (v) => (typeof v === 'function' ? v() : v);
      const box = r.querySelector('.mi-ctls');
      box.innerHTML = '';
      r._item.controls.forEach((c) => {
        if (c === 'sep') { box.insertAdjacentHTML('beforeend', '<span class="mi-ctl-sep"></span>'); return; }
        if (!c) return;
        if (c.text != null) {
          const t = document.createElement('span');
          t.className = 'mi-ctl-text';
          t.setAttribute('aria-live', 'polite');
          t.textContent = String(value(c.text));
          box.appendChild(t);
          return;
        }
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mi-ctl';
        b.title = c.title || '';
        b.setAttribute('aria-label', c.title || '');
        b.disabled = !!value(c.disabled);
        b.innerHTML = c.svg ? String(c.svg) : c.icon ? icon(c.icon, 15) : esc(c.label || '');
        b._ctl = c;
        box.appendChild(b);
      });
    }
    /** Runs a row's button: one that closes the menu like any command, else the row is redrawn and keeps focus. */
    function press(btn) {
      if (btn.disabled) return;
      const c = btn._ctl;
      if (c.close) { run(c); return; }
      const r = btn.closest('.menu-row');
      const i = ctls(r).indexOf(btn);
      const focused = document.activeElement === btn;
      if (c.action) c.action();
      fillRow(r);
      const again = r.querySelectorAll('.mi-ctl')[i];
      if (focused) (again && !again.disabled ? again : ctls(r).find((x) => !x.disabled) || r).focus();
    }
    const ctls = (r) => [...r.querySelectorAll('.mi-ctl')];
    /** Focuses a row's first button that can be pressed, or a command itself. */
    function focusItem(el) {
      if (el.classList.contains('menu-row')) { (ctls(el).find((x) => !x.disabled) || el).focus(); return; }
      el.focus();
    }

    /** Puts the menu on screen; it grows from the side it opens on. */
    function place(el, px, py, above) {
      host.appendChild(el);
      const r = el.getBoundingClientRect();
      el.style.left = Math.max(4, Math.min(px, window.innerWidth - r.width - 4)) + 'px';
      el.style.top = Math.max(4, Math.min(above ? py - r.height : py, window.innerHeight - r.height - 4)) + 'px';
      if (above) el.classList.add('up');
    }

    /** Opens a submenu beside its row, flipped to the left near the screen's edge. */
    function openSub(btn, level) {
      if (levels[level + 1] && levels[level + 1]._from === btn) return;
      closeFrom(level + 1);
      const sub = build(btn._item.items, level + 1);
      sub._from = btn;
      btn.classList.add('open');
      host.appendChild(sub);
      const br = btn.getBoundingClientRect();
      const r = sub.getBoundingClientRect();
      const right = br.right + 2;
      const px = right + r.width <= window.innerWidth - 4 ? right : Math.max(4, br.left - r.width - 2);
      sub.style.left = px + 'px';
      sub.style.top = Math.max(4, Math.min(br.top - 6, window.innerHeight - r.height - 4)) + 'px';
      levels[level + 1] = sub;
    }

    /**
     * Closes the menus from level on. Each fades away (menu.css) and is gone once that ends, or soon after if motion is
     * reduced and nothing plays.
     */
    function closeFrom(level) {
      while (levels.length > level) {
        const m = levels.pop();
        if (m._from) m._from.classList.remove('open');
        m.classList.add('closing');
        let gone = false;
        const drop = () => { if (!gone) { gone = true; m.remove(); } };
        m.addEventListener('animationend', drop, { once: true });
        setTimeout(drop, 180);
      }
    }

    function run(item) {
      close();
      if (item.action) {
        try { item.action(); } catch (e) { if (opts.onError) opts.onError(e); else throw e; }
      }
    }

    function enabled(level) { return [...levels[level].querySelectorAll(':scope > .menu-item:not(:disabled)')]; }

    function onKey(e) {
      const level = levels.length - 1;
      const list = enabled(level);
      const focused = document.activeElement && document.activeElement.closest ? document.activeElement.closest('.menu-item') : null;
      const at = list.indexOf(focused);
      if (focused && focused.classList.contains('menu-row') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault(); e.stopImmediatePropagation();
        const own = ctls(focused).filter((x) => !x.disabled);
        const i = own.indexOf(document.activeElement);
        if (e.key === 'Enter' || e.key === ' ') { if (i >= 0) press(own[i]); return; }
        if (own.length) own[(i + (e.key === 'ArrowRight' ? 1 : -1) + own.length) % own.length].focus();
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (level > 0) { const from = levels[level]._from; closeFrom(level); from.focus(); } else close(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopImmediatePropagation();
        if (!list.length) return;
        const next = at < 0 ? (e.key === 'ArrowDown' ? 0 : list.length - 1) : (at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
        focusItem(list[next]);
        return;
      }
      if (e.key === 'ArrowRight' && at >= 0 && list[at]._item.items) {
        e.preventDefault(); e.stopImmediatePropagation();
        openSub(list[at], level);
        const first = enabled(level + 1)[0];
        if (first) first.focus();
        return;
      }
      if (e.key === 'ArrowLeft' && level > 0) { e.preventDefault(); e.stopImmediatePropagation(); const from = levels[level]._from; closeFrom(level); from.focus(); return; }
      if ((e.key === 'Enter' || e.key === ' ') && at >= 0) {
        e.preventDefault(); e.stopImmediatePropagation();
        const it = list[at]._item;
        if (it.items) { openSub(list[at], level); const first = enabled(level + 1)[0]; if (first) first.focus(); } else run(it);
      }
    }
    /** A press outside the menu closes it; a press on the button that opened it, and its click, don't reopen it. */
    function outside(e) {
      if (levels.some((m) => m.contains(e.target))) return;
      const t = e.target && e.target.closest ? e.target.closest('button, [role="button"], [data-act], [aria-haspopup]') : null;
      lastOutside = t ? { el: t, at: Date.now() } : null;
      close();
    }

    const root = build(items, 0);
    levels.push(root);
    place(root, x, y, at.above);

    const ae = document.activeElement;
    if (ae && ae.tagName === 'IFRAME') { try { ae.blur(); } catch (e) { /* ignore */ } }
    if (!document.hasFocus()) { try { window.focus(); } catch (e) { /* ignore */ } }

    /** Closed before the listeners below were added (opened and closed in one go). */
    let closed = false;
    setTimeout(() => {
      if (closed) return;
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('mousedown', outside, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('blur', close);
      document.addEventListener('focusin', onFocus, true);
    });
    function onFocus(e) { if (e.target && e.target.tagName === 'IFRAME') close(); }
    current = () => {
      closed = true;
      clearTimeout(hoverTimer);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', close);
      closeFrom(0);
      if (opts.onClose) opts.onClose();
    };
    return close;
  }

  function close() {
    if (current) { const c = current; current = null; c(); }
  }

  window.LOS_menu = { open, close, isOpen: () => !!current };
})();
