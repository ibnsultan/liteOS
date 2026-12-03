/*
|--------------------------------------------------------------------------
| Sliders: the fill
|--------------------------------------------------------------------------
|
| Keeps the accent fill of every <input type="range"> (range.css) in step with its value: from the start to the thumb,
| or from 0 to the thumb on a slider running from below 0 to above it. It follows typing and dragging, values set from
| code (the value setter is wrapped), and sliders added later or given a new min, max or value. LOS_rangeFill(el) does
| one by hand.
|
*/
(function () {
  if (window.LOS_rangeFill) return;

  /** Sets --lo and --hi on a slider: where its fill starts and ends, as parts of the track. */
  function fill(el) {
    if (!el || el.type !== 'range') return;
    const min = el.min === '' ? 0 : +el.min;
    const max = el.max === '' ? 100 : +el.max;
    const span = max - min || 1;
    const p = Math.max(0, Math.min(100, ((+el.value - min) / span) * 100));
    const z = min < 0 && max > 0 ? (-min / span) * 100 : 0;
    el.style.setProperty('--lo', Math.min(p, z) + '%');
    el.style.setProperty('--hi', Math.max(p, z) + '%');
  }
  window.LOS_rangeFill = fill;

  /** A value set from code moves the fill too. */
  const proto = HTMLInputElement.prototype;
  ['value', 'valueAsNumber'].forEach((name) => {
    const d = Object.getOwnPropertyDescriptor(proto, name);
    if (!d || !d.set) return;
    Object.defineProperty(proto, name, {
      configurable: true,
      enumerable: d.enumerable,
      get() { return d.get.call(this); },
      set(v) { d.set.call(this, v); if (this.type === 'range') fill(this); },
    });
  });

  document.addEventListener('input', (e) => fill(e.target), true);
  document.addEventListener('change', (e) => fill(e.target), true);
  const scan = (root) => { if (root.querySelectorAll) root.querySelectorAll('input[type="range"]').forEach(fill); };
  new MutationObserver((list) => {
    list.forEach((m) => {
      if (m.type === 'attributes') { fill(m.target); return; }
      m.addedNodes.forEach((n) => {
        if (n.nodeType !== 1) return;
        if (n.matches('input[type="range"]')) fill(n);
        scan(n);
      });
    });
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['value', 'min', 'max'] });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => scan(document)); else scan(document);
})();
