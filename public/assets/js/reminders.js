/**
 * Reminders service
 *
 * LiteOS reminders service, loaded by the desktop after os.js: rings Clock's alarms and timers while LiteOS is open,
 * whether or not the Clock window is. It reads what Clock keeps on the drive:
 *
 *   /.apps/clock/alarms.json  [{ id, time: "07:30", name, days: [0-6] (0 = Sunday; none: once), at (once: the time it
 *                                rings, ms), sound, snooze (minutes), on }]
 *   /.apps/clock/timers.json  [{ id, name, ms, state: 'idle' | 'running' | 'paused', endsAt (running), left (paused) }]
 *
 * Clock tells it about changes over the BroadcastChannel "liteos.clock"; it also reads the files again every few
 * minutes (changes made on another computer). It never writes them: a once alarm that has rung, or a timer that has
 * finished, is worked out from the time by Clock itself. Snoozes and what has rung are kept on the drive beside them
 * (/.apps/clock/reminders.json, its own file), with the last time it looked, so alarms and timers that came due while
 * LiteOS was closed are reported as missed when it opens again (up to a day back), on any computer. Nothing is kept
 * in the browser's storage, which the next person on a shared computer, or a script run in Code, could read. The
 * file is written when a snooze or what has rung changes, and otherwise every five minutes and when the page goes.
 *
 * Ringing is an urgent notification (shown through Do not disturb, kept until Snooze or Dismiss) with the alarm's
 * sound from sounds.js at the system volume, giving up after a minute.
 *
 * Calendar's reminders ring here too: the events of every calendar in /Calendar (read with LOS_ics, ics.js), each
 * reminder at its minutes before the event (repeats included). Once a minute it works out the reminders due in the
 * next quarter hour, and the tick rings those whose time has come (urgent, a short chime, Snooze for five minutes and
 * Open, which shows the day in Calendar). Calendar tells it about changes over "liteos.calendar". Reminders that came
 * due while LiteOS was closed (up to a day back) are told as one notification.
 *
 * The next alarm within a day (a snoozed one included) is shown beside the clock in the top bar: it is kept in
 * window.LOS_nextAlarm ({ at, name } or null) and the event "los-next-alarm" tells the desktop when it changes.
 */
(function () {
  'use strict';

  const H = window.LiteOSHost;
  if (!H) return;

  const ALARMS = '/.apps/clock/alarms.json';
  const TIMERS = '/.apps/clock/timers.json';
  const RELOAD = 5 * 60 * 1000;

  /** Past this, a reminder is "missed" rather than rung. */
  const LATE = 90 * 1000;
  const DAY = 86400000;

  let alarms = [];
  let timers = [];
  let user = null;
  let last = 0;
  let started = false;
  const ringing = new Map();

  /** Calendar: every calendar's events, the reminders due soon, and the time that list reaches. */
  let calEvents = [];
  let calQueue = [];
  let calUntil = 0;
  const CAL_AHEAD = 15 * 60000;

  /** Snoozes, what has rung and the last time it looked ({ snoozes, calSnoozes, rung, last }), read at start. */
  const STATE = '/.apps/clock/reminders.json';
  let kept = {};
  let keptAt = 0;
  const store = {
    get(k, d) { return kept[k] == null ? d : kept[k]; },
    set(k, v) { kept[k] = v; if (k !== 'last') saveSoon(); },
  };
  async function loadKept() {
    try {
      const r = await H.api('fs.read', undefined, { path: STATE, track: '0' });
      const v = JSON.parse(String(r.content || '{}'));
      kept = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) { kept = {}; }
  }
  async function saveKept() {
    keptAt = Date.now();
    const content = JSON.stringify(kept);
    try { await H.api('fs.write', { path: STATE, content }); } catch (e) {
      try { await H.api('fs.mkdir', { path: '/.apps/clock' }); await H.api('fs.write', { path: STATE, content }); } catch (x) { /* tried again in five minutes */ }
    }
  }
  let saveTimer = 0;
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveKept, 1500); }

  async function read(path) {
    try {
      const r = await H.api('fs.read', undefined, { path, track: '0' });
      const v = JSON.parse(String(r.content || '[]'));
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  async function load() {
    [alarms, timers] = await Promise.all([read(ALARMS), read(TIMERS)]);
    await loadCalendars();
  }

  /** Reads every calendar's events; the reminders due soon are worked out again on the next tick. */
  async function loadCalendars() {
    if (!window.LOS_ics) return;
    const all = [];
    try {
      const list = await H.api('fs.list', undefined, { path: '/Calendar' });
      for (const f of (list || []).filter((x) => x.type === 'file' && /\.ics$/i.test(x.name))) {
        try {
          const r = await H.api('fs.read', undefined, { path: f.path, track: '0' });
          window.LOS_ics.parse(r.content).events.forEach((e) => all.push(e));
        } catch (e) { /* a file that can't be read is left out */ }
      }
    } catch (e) { /* no /Calendar */ }
    calEvents = all;
    calUntil = 0;
  }

  /**
   * When things ring
   *
   * The times an alarm rings between two moments (ms), for repeating and once alarms.
   */
  function occurrences(a, from, to) {
    if (!a || !a.on) return [];
    if (!a.days || !a.days.length) return a.at && a.at > from && a.at <= to ? [a.at] : [];
    const [h, m] = String(a.time || '0:0').split(':').map(Number);
    const out = [];
    const d = new Date(from);
    d.setHours(0, 0, 0, 0);
    for (let i = 0; i < 9 && d.getTime() <= to; i++) {
      const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0).getTime();
      if (a.days.includes(d.getDay()) && t > from && t <= to) out.push(t);
      d.setDate(d.getDate() + 1);
    }
    return out;
  }

  const volume = () => { const s = (H.state && H.state.settings) || {}; return s.muted ? 0 : (s.volume == null ? 80 : s.volume) / 100; };

  /** A time as the clock shows it (Settings' 24-hour time). */
  const timeText = (t) => { const s = (H.state && H.state.settings) || {}; return new Date(t).toLocaleTimeString([], { hour: s.clock24 === false ? 'numeric' : '2-digit', minute: '2-digit', hour12: s.clock24 === false }); };
  const lengthText = (ms) => {
    const s = Math.round(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const parts = [];
    if (h) parts.push(h + (h === 1 ? ' hour' : ' hours'));
    if (m) parts.push(m + (m === 1 ? ' minute' : ' minutes'));
    if (!h && !m) parts.push((s % 60) + ' seconds');
    return parts.join(' ');
  };

  function ring(id, title, message, sound, actions, opts) {
    if (ringing.has(id)) return;
    const o = opts || {};
    const stop = window.LOS_sounds ? window.LOS_sounds.play(sound || 'chimes', { volume: volume(), loop: o.loop !== false, maxSeconds: o.loop === false ? 6 : 60 }) : () => {};
    const close = H.notify(message, {
      app: o.app || 'clock', title, urgent: true, actions,
      onClose: () => { stop(); ringing.delete(id); },
    });
    ringing.set(id, close || (() => {}));
  }
  function missed(title, message) {
    H.notify(message, { app: 'clock', title });
  }

  function ringAlarm(a, at, snoozed) {
    const name = a.name || 'Alarm';
    ring('alarm:' + a.id, name, timeText(at) + (snoozed ? ' (snoozed)' : ''), a.sound, [
      { label: 'Snooze', action: () => snooze(a) },
      { label: 'Dismiss' },
    ]);
  }
  function snooze(a) {
    const mins = Math.max(1, +a.snooze || 10);
    const list = store.get('snoozes', []).filter((s) => s.id !== a.id);
    list.push({ id: a.id, at: Date.now() + mins * 60000 });
    store.set('snoozes', list);
  }

  function timerKey(t) { return t.id + '@' + t.endsAt; }

  /**
   * Calendar reminders
   *
   * Rings calendar events as they come due, with snooze; gathers missed ones.
   */
  const dayKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

  /** "In 15 minutes, 09:00 to 10:00, Room 4" (or Now, Tomorrow, or a date for one days away). */
  function eventText(o, now) {
    const st = o.start.getTime();
    const mins = Math.round((st - now) / 60000);
    const when = o.allDay ? (dayKey(o.start) === dayKey(new Date(now)) ? 'Today' : o.start.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }))
      : mins <= 0 ? 'Now' : mins < 60 ? 'In ' + mins + (mins === 1 ? ' minute' : ' minutes')
        : mins < 1440 && dayKey(o.start) === dayKey(new Date(now)) ? 'Today' : o.start.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
    const span = o.allDay ? 'all day' : timeText(st) + ' to ' + timeText(o.end.getTime());
    return when + ', ' + span + (o.location ? ', ' + o.location : '');
  }
  function ringEvent(o, snoozed) {
    const id = 'cal:' + o.uid + '|' + o.occ.getTime();
    const now = Date.now();
    ring(id, o.title || 'Event', eventText(o, now) + (snoozed ? ' (snoozed)' : ''), 'chimes', [
      { label: 'Snooze 5 min', action: () => snoozeEvent(o) },
      { label: 'Open', action: () => H.openApp('calendar', { date: dayKey(o.start) }) },
    ], { app: 'calendar', loop: false });
  }
  function snoozeEvent(o) {
    const list = store.get('calSnoozes', []).filter((x) => !(x.uid === o.uid && x.occ === o.occ.getTime()));
    list.push({ uid: o.uid, occ: o.occ.getTime(), at: Date.now() + 5 * 60000, title: o.title, start: o.start.getTime(), end: o.end.getTime(), allDay: !!o.allDay, location: o.location || '' });
    store.set('calSnoozes', list);
  }
  const snoozedEvent = (x) => ({ uid: x.uid, occ: new Date(x.occ), title: x.title, start: new Date(x.start), end: new Date(x.end), allDay: x.allDay, location: x.location });

  /** The reminders due between two moments: rung, or (long past) gathered into one missed notification. */
  function calTick(from, now) {
    if (!window.LOS_ics) return;
    if (now + 60000 > calUntil) {
      calUntil = now + CAL_AHEAD;
      calQueue = calEvents.length ? window.LOS_ics.dueAlarms(calEvents, from, calUntil) : [];
    }
    const missedOnes = [];
    calQueue = calQueue.filter((d) => {
      if (d.at > now) return true;
      if (d.at <= from) return false;
      if (now - d.at > LATE) missedOnes.push(d.occ); else ringEvent(d.occ, false);
      return false;
    });
    const sn = store.get('calSnoozes', []);
    const keep = sn.filter((x) => {
      if (x.at > now) return true;
      if (now - x.at > LATE) missedOnes.push(snoozedEvent(x)); else ringEvent(snoozedEvent(x), true);
      return false;
    });
    if (keep.length !== sn.length) store.set('calSnoozes', keep);
    if (missedOnes.length) {
      const seen = new Set();
      const list = missedOnes.filter((o) => { const k = o.uid + '|' + o.occ.getTime(); if (seen.has(k)) return false; seen.add(k); return true; });
      H.notify(list.slice(0, 4).map((o) => (o.title || 'Event') + (o.allDay ? '' : ' (' + timeText(o.start.getTime()) + ')')).join(', ') + (list.length > 4 ? ' and ' + (list.length - 4) + ' more' : ''), {
        app: 'calendar', title: list.length === 1 ? '1 missed reminder' : list.length + ' missed reminders',
        actions: [{ label: 'Open Calendar', action: () => H.openApp('calendar', { date: dayKey(list[0].start) }) }],
      });
    }
  }

  /** The next alarm in the coming day, snoozes included, for the top bar's clock; the desktop is told on a change. */
  function publishNext(now, snoozes) {
    let best = null;
    const consider = (at, name) => { if (!best || at < best.at) best = { at, name }; };
    alarms.forEach((a) => occurrences(a, now, now + DAY).forEach((t) => consider(t, a.name || 'Alarm')));
    snoozes.forEach((s) => { const a = alarms.find((x) => x.id === s.id); if (a && s.at > now && s.at <= now + DAY) consider(s.at, (a.name || 'Alarm') + ' (snoozed)'); });
    const was = window.LOS_nextAlarm || null;
    if ((was && was.at) === (best && best.at) && (was && was.name) === (best && best.name)) return;
    window.LOS_nextAlarm = best;
    window.dispatchEvent(new CustomEvent('los-next-alarm'));
  }

  /**
   * The tick
   *
   * Rings, in turn, the alarms, the snoozed alarms and the timers that came due since the last moment checked, then
   * the calendar's reminders.
   */
  function tick() {
    const now = Date.now();
    const from = last || now;
    alarms.forEach((a) => {
      occurrences(a, from, now).forEach((t) => {
        if (now - t > LATE) missed('Missed alarm', (a.name || 'Alarm') + ' at ' + timeText(t));
        else ringAlarm(a, t, false);
      });
    });
    const snoozes = store.get('snoozes', []);
    const keep = [];
    snoozes.forEach((s) => {
      if (s.at > now) { keep.push(s); return; }
      const a = alarms.find((x) => x.id === s.id);
      if (!a) return;
      if (now - s.at > LATE) missed('Missed alarm', (a.name || 'Alarm') + ' (snoozed) at ' + timeText(s.at));
      else ringAlarm(a, s.at, true);
    });
    if (keep.length !== snoozes.length) store.set('snoozes', keep);
    const rung = store.get('rung', []);
    let changed = false;
    timers.forEach((t) => {
      if (t.state !== 'running' || !t.endsAt || t.endsAt > now) return;
      const k = timerKey(t);
      if (rung.includes(k)) return;
      rung.push(k);
      changed = true;
      const name = t.name || 'Timer';
      if (now - t.endsAt > LATE) missed('Timer finished', name + ' finished at ' + timeText(t.endsAt) + ', while LiteOS was closed');
      else ring('timer:' + t.id, name, lengthText(t.ms) + ' are up', 'beeps', [{ label: 'Dismiss' }]);
    });
    if (changed) store.set('rung', rung.slice(-100));
    calTick(from, now);
    publishNext(now, store.get('snoozes', []));
    last = now;
    store.set('last', now);
    if (now - keptAt > 300000) saveKept();
  }

  /**
   * Start
   *
   * The first tick catches up on what came due while LiteOS was closed, up to a day back. Clock can also dismiss a
   * timer or alarm that is ringing (its own Stop button).
   */
  async function start() {
    if (started) return;
    started = true;
    user = H.state.user;
    await Promise.all([load(), loadKept()]);
    keptAt = Date.now();
    window.addEventListener('pagehide', () => { if (started) saveKept(); });
    const before = store.get('last', 0);
    last = before && Date.now() - before < DAY ? before : Date.now();
    tick();
    setInterval(tick, 1000);
    setInterval(load, RELOAD);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
    try {
      const ch = new BroadcastChannel('liteos.clock');
      ch.onmessage = (e) => {
        const m = e.data || {};
        if (m.type === 'changed') load();
        if (m.type === 'stop' && ringing.has(m.id)) ringing.get(m.id)();
      };
      const cal = new BroadcastChannel('liteos.calendar');
      cal.onmessage = (e) => { if ((e.data || {}).type === 'changed') loadCalendars(); };
    } catch (e) { /* no BroadcastChannel: the five-minute reload still picks changes up */ }
  }

  /** The desktop signs in first: wait for a user. */
  (function wait() {
    if (H.state && H.state.user) start();
    else setTimeout(wait, 1000);
  })();
})();
