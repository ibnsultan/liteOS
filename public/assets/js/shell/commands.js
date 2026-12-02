/*
|--------------------------------------------------------------------------
| LiteOS shell: more commands
|--------------------------------------------------------------------------
|
| The commands beyond the file basics in shell.js: text tools (printf, wc, sort, uniq, cut, tr, sed, diff), file and
| system ones (du, df, stat, file, date, seq, sleep, base64, sha256sum, env, which, history), zip and unzip through
| Archives' ZIP engine (assets/apps/archives/zip.js, window.ArcZip, held to the admin's archive limits), trash, and
| LiteOS's own: ps and kill over the open windows (OS.tasks), apps and launch (the apps this account may open,
| LOS_APPS), notify.
|
| Loaded beside shell.js. LOS_shell.create hands each shell's helpers to LOS_shellMore.commands(h) and adds what it
| returns; its help comes from LOS_shellMore.HELP and LOS_shellMore.OPTIONS. Text tools read the files named, or the
| lines handed to them (a pipe or <) when none are.
|
*/
(function () {
  'use strict';

  const MB = 1024 * 1024;
  /** The largest file base64 and sha256sum read whole into the page (thin clients have little memory). */
  const MAX_READ = 100 * MB;
  /** diff compares at most this many line pairs (its table is that many numbers). */
  const MAX_DIFF = 2500000;

  const HELP = [
    ['printf <format> [value…]', 'Print values in a format (%s, %d, %.2f, \\n)'],
    ['wc [-lwc] [file…]', 'Count lines, words and characters'],
    ['sort [-rnuf] [file…]', 'Sort lines'],
    ['uniq [-cdui] [file]', 'Leave out a line that repeats the one before'],
    ['cut -f list [-d x] | -c list [file]', 'Pick fields or characters from each line'],
    ['tr [-ds] <set> [set]', 'Change or delete characters in the lines handed to it'],
    ['sed [-n] [-i] <script> [file…]', 'Edit lines: s/find/replace/g, /pattern/d, 3p'],
    ['diff <file> <file>', 'Show how two files differ'],
    ['du [-s] [path…]', 'Show how much space folders take'],
    ['df', 'Show how full your drive is'],
    ['stat <path…>', 'Show a file’s or folder’s details'],
    ['file <path…>', 'Say what kind of file it is'],
    ['date [-u] [+format]', 'Show the date and time'],
    ['seq [first [step]] <last>', 'Count numbers'],
    ['sleep <time>', 'Wait (5, 1.5, 2m)'],
    ['base64 [-d] [file]', 'Encode as base64, or decode it'],
    ['sha256sum [file…]', 'Show a file’s SHA-256 checksum'],
    ['env', 'List the variables'],
    ['which <name…>', 'Say what a name runs'],
    ['history [N]', 'List the commands typed before'],
    ['zip [-rq] <archive> <path…>', 'Make a ZIP archive'],
    ['unzip [-loq] [-d folder] <archive>', 'List or extract a ZIP archive'],
    ['trash [restore <n|name…>]', 'List the Trash, or put items back'],
    ['test <expression>', 'Check something, for if and while: -f file, -d folder, -z text, a = b, 3 -lt 5'],
    ['[ <expression> ]', 'The same as test'],
    ['ps [-a]', 'List the open windows (-a: and what runs in the background)'],
    ['kill [-f] <id|app…>', 'Close windows (-f: without asking about unsaved changes)'],
    ['apps', 'List the apps you can open'],
    ['launch <app> [path]', 'Open an app, with a file or folder'],
    ['notify [-t title] [-s|-e] <text…>', 'Show a notification'],
  ];

  const OPTIONS = {
    printf: { opts: [['%s', 'Text'], ['%d', 'A whole number'], ['%.2f', 'A number with 2 decimals'], ['%5s %-5s', 'Padded to 5, on the left or the right'], ['\\n \\t', 'A new line, a tab']], eg: 'printf "%-10s %5.1f\\n" toner 12.5' },
    wc: { opts: [['-l', 'Lines only'], ['-w', 'Words only'], ['-c', 'Characters only']], eg: 'grep -i toner notes.txt | wc -l' },
    sort: { opts: [['-r', 'Reverse'], ['-n', 'By number'], ['-u', 'Each line once'], ['-f', 'Ignore upper and lower case']], eg: 'sort -n scores.txt' },
    uniq: { opts: [['-c', 'Count how often each line came'], ['-d', 'Only lines that repeat'], ['-u', 'Only lines that don’t'], ['-i', 'Ignore upper and lower case']], eg: 'sort names.txt | uniq -c' },
    cut: { opts: [['-f list', 'Fields: 1,3 or 2-4 or 3-'], ['-d x', 'What separates the fields (a tab)'], ['-c list', 'Characters instead of fields']], eg: 'cut -d , -f 1,3 marks.csv' },
    tr: { opts: [['-d', 'Delete the characters in the set'], ['-s', 'Squeeze each run of a character into one'], ['a-z [:upper:]', 'A range, a class']], eg: 'cat notes.txt | tr a-z A-Z' },
    sed: { opts: [['s/a/b/', 'Replace the first a with b (g: every one, i: any case)'], ['-E', 'Patterns as in JavaScript: ( ) + ? | without backslashes'], ['/re/d  3d  2,5d', 'Delete lines'], ['-n … p', 'Print only the lines picked'], ['-i', 'Change the files themselves'], ['-e script', 'More than one script']], eg: 'sed -i s/colour/color/g report.txt' },
    diff: { opts: [], eg: 'diff draft.txt final.txt' },
    du: { opts: [['-s', 'Only the total']], eg: 'du Documents' },
    df: { opts: [], eg: 'df' },
    stat: { opts: [], eg: 'stat notes.txt' },
    file: { opts: [], eg: 'file *' },
    date: { opts: [['-u', 'In UTC'], ['+%Y-%m-%d', 'Year, month, day'], ['+%H:%M:%S', 'Hours, minutes, seconds'], ['+%A %B %e', 'Weekday, month, day'], ['+%s', 'Seconds since 1970']], eg: 'date +"%A %e %B"' },
    seq: { opts: [], eg: 'seq 1 2 10' },
    sleep: { opts: [['5 1.5', 'Seconds'], ['2m 1h', 'Minutes, hours (an hour at most)']], eg: 'sleep 2; echo done' },
    base64: { opts: [['-d', 'Decode']], eg: 'echo hello | base64' },
    sha256sum: { opts: [], eg: 'sha256sum report.pdf' },
    env: { opts: [], eg: 'env' },
    which: { opts: [], eg: 'which ll' },
    history: { opts: [['N', 'Only the last N']], eg: 'history 20' },
    zip: { opts: [['-r', 'Folders and everything in them'], ['-q', 'Quietly']], eg: 'zip -r reports.zip Reports' },
    unzip: { opts: [['-l', 'List what’s inside'], ['-d folder', 'Extract into this folder (made if needed)'], ['-o', 'Replace files already there (the old ones go to the Trash)'], ['-q', 'Quietly']], eg: 'unzip -d Photos photos.zip' },
    trash: { opts: [['restore 2', 'Put back the second item listed'], ['restore name', 'Put back the item with that name']], eg: 'trash restore notes.txt' },
    test: { opts: [['-e -f -d path', 'It is there; a file; a folder'], ['-s file', 'A file with something in it'], ['-z -n text', 'Empty text; text'], ['a = b  a != b', 'The same text; different'], ['-eq -ne -lt -le -gt -ge', 'Numbers compared'], ['!  -a  -o', 'Not; and; or']], eg: 'if [ -f notes.txt ]; then cat notes.txt; fi' },
    '[': { opts: [], eg: '[ "$1" = "" ] && echo "Give a folder"' },
    ps: { opts: [['-a', 'Also what LiteOS runs in the background']], eg: 'ps' },
    kill: { opts: [['w3', 'A window, by its ID from ps'], ['files', 'Every window of an app'], ['-f', 'Close without asking; unsaved changes are lost']], eg: 'kill w3' },
    apps: { opts: [], eg: 'apps | grep -i sheet' },
    launch: { opts: [['app', 'Its ID or name, from apps'], ['path', 'A file or folder to open it with']], eg: 'launch documents Documents/plan.ldoc' },
    notify: { opts: [['-t title', 'A title above the text'], ['-s', 'As a success'], ['-e', 'As an error']], eg: 'sleep 5m; notify -t Tea "The tea is ready"' },
  };

  const ESC = { n: '\n', t: '\t', r: '', '\\': '\\', a: '', e: '', '"': '"', "'": "'", 0: '' };
  /** \n, \t and \\ in a printf format or a tr set. */
  const unescape = (s) => String(s).replace(/\\(.)/g, (m, c) => (c in ESC ? ESC[c] : c));
  const hasOwn = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
  /** One-letter switches only (-rn, -c -u), for commands whose -n isn't a count: { f, rest }. */
  function switches(args, allowed) {
    const f = {};
    const rest = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--') { rest.push(...args.slice(i + 1)); break; }
      if (/^-[A-Za-z]+$/.test(a)) {
        for (const ch of a.slice(1)) { if (!allowed.includes(ch)) throw new Error('Unknown option -' + ch); f[ch] = true; }
      } else rest.push(a);
    }
    return { f, rest };
  }
  /**
   * sed's basic patterns as JavaScript's: \( \) \{ \} \+ \? \| are the groups and counts, and ( ) { } + ? | on their
   * own are plain characters. With -E the pattern is already like JavaScript's.
   */
  function breToJs(p) {
    let out = '';
    for (let i = 0; i < p.length; i++) {
      const c = p[i];
      if (c === '\\' && i + 1 < p.length) { const n = p[++i]; out += '(){}+?|'.includes(n) ? n : '\\' + n; continue; }
      out += '(){}+?|'.includes(c) ? '\\' + c : c;
    }
    return out;
  }
  /** A size as people read it: 512 B, 1.4 KB, 23 MB. */
  function human(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    const u = ['KB', 'MB', 'GB', 'TB'];
    let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
    return (n < 10 ? n.toFixed(1) : Math.round(n)) + ' ' + u[i];
  }
  /** A moment from the drive (seconds; milliseconds from the guest drive). */
  const when = (t) => new Date(t > 1e12 ? t : t * 1000);
  const dateText = (t) => when(t).toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  /** A list such as 1,3,5-7,-2,4- as a test of a position (from 1). */
  function positions(spec) {
    const ranges = String(spec).split(',').map((p) => {
      const m = /^(\d*)-(\d*)$/.exec(p);
      if (m && (m[1] || m[2])) return [m[1] ? +m[1] : 1, m[2] ? +m[2] : Infinity];
      if (/^\d+$/.test(p) && +p > 0) return [+p, +p];
      throw new Error('Not a valid list: ' + spec);
    });
    return (n) => ranges.some(([a, b]) => n >= a && n <= b);
  }
  /** tr's sets: ranges (a-z), classes ([:upper:]) and escapes. */
  const CLASSES = { upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', lower: 'abcdefghijklmnopqrstuvwxyz', digit: '0123456789', space: ' \t\r\n\v\f', blank: ' \t', punct: '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~' };
  CLASSES.alpha = CLASSES.upper + CLASSES.lower;
  CLASSES.alnum = CLASSES.alpha + CLASSES.digit;
  function charSet(spec) {
    const s = unescape(String(spec).replace(/\[:(\w+):\]/g, (m, k) => { if (!CLASSES[k]) throw new Error('Unknown class ' + m); return CLASSES[k].replace(/[\\-]/g, '\\$&'); }));
    const out = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && i + 1 < s.length) { out.push(s[++i]); continue; }
      if (s[i + 1] === '-' && i + 2 < s.length) {
        const a = s.charCodeAt(i), b = s.charCodeAt(i + 2);
        if (b < a) throw new Error('A range runs backwards: ' + s.slice(i, i + 3));
        for (let c = a; c <= b; c++) out.push(String.fromCharCode(c));
        i += 2;
        continue;
      }
      out.push(s[i]);
    }
    return out;
  }
  /** What kind of file a name says it is (file). */
  const KINDS = [
    [['txt', 'md', 'log', 'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'css', 'js', 'mjs', 'ts', 'php', 'py', 'sh', 'ini', 'yml', 'yaml', 'toml', 'sql', 'c', 'h', 'cpp', 'java', 'rb', 'go', 'rs'], 'text'],
    [['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif', 'heic', 'tif', 'tiff'], 'image'],
    [['mp3', 'wav', 'ogg', 'oga', 'm4a', 'flac', 'aac', 'opus'], 'audio'],
    [['mp4', 'webm', 'ogv', 'mov', 'm4v', 'mkv', 'avi'], 'video'],
    [['pdf'], 'PDF document'],
    [['zip', 'rar', '7z', 'gz', 'tgz', 'tar', 'bz2', 'xz'], 'archive'],
    [['ldoc'], 'LiteOS document'], [['lsheet'], 'LiteOS spreadsheet'], [['lslides'], 'LiteOS presentation'],
    [['docx', 'doc', 'odt', 'rtf'], 'document'], [['xlsx', 'xls', 'ods'], 'spreadsheet'], [['pptx', 'ppt', 'odp'], 'presentation'],
    [['ttf', 'otf', 'woff', 'woff2'], 'font'], [['ics'], 'calendar'], [['vcf'], 'contact card'], [['exe', 'msi'], 'Windows program'],
  ];

  /**
   * sed's script: commands of an optional address (N, $, /re/, or two of them with a comma) and s/find/replace/flags,
   * d or p, apart by ; or new lines.
   */
  function parseSed(src, ere) {
    const rx = (p, fl) => new RegExp(ere ? p : breToJs(p), fl);
    const cmds = [];
    let i = 0;
    const skip = (andSemi) => { while (i < src.length && (andSemi ? /[\s;]/ : /[ \t]/).test(src[i])) i++; };
    const upTo = (d) => {
      let out = '';
      while (i < src.length && src[i] !== d) {
        if (src[i] === '\\' && i + 1 < src.length) { out += src[i + 1] === d ? d : src[i] + src[i + 1]; i += 2; continue; }
        out += src[i++];
      }
      if (src[i] !== d) throw new Error('Unfinished: ' + src);
      i++;
      return out;
    };
    const addr = () => {
      if (src[i] === '$') { i++; return { last: true }; }
      const m = /^\d+/.exec(src.slice(i));
      if (m) { i += m[0].length; return { line: +m[0] }; }
      if (src[i] === '/') { i++; const re = upTo('/'); try { return { re: rx(re) }; } catch (e) { throw new Error('Not a valid pattern: ' + re); } }
      return null;
    };
    skip(true);
    while (i < src.length) {
      const a1 = addr();
      let a2 = null;
      if (a1 && src[i] === ',') { i++; a2 = addr(); if (!a2) throw new Error('An address is missing after the comma'); }
      skip(false);
      const c = src[i++];
      if (c === 's') {
        const d = src[i++];
        if (!d || /[\s\\]/.test(d)) throw new Error('s needs a separator: s/find/replace/');
        const pat = upTo(d);
        const rep = upTo(d);
        let fl = '';
        while (i < src.length && /[gip]/.test(src[i])) fl += src[i++];
        let re;
        try { re = rx(pat, (fl.includes('g') ? 'g' : '') + (fl.includes('i') ? 'i' : '')); } catch (e) { throw new Error('Not a valid pattern: ' + pat); }
        /** sed's & and \1 are JavaScript's $& and $1; a $ of its own stays a $. */
        const js = rep.replace(/\$/g, '$$$$').replace(/\\(\d)|\\n|\\t|\\&|\\\\|&/g, (m, n) => (n ? '$' + n : m === '\\n' ? '\n' : m === '\\t' ? '\t' : m === '\\&' ? '&' : m === '\\\\' ? '\\' : '$&'));
        cmds.push({ a1, a2, c, re, test: new RegExp(re.source, re.flags.replace('g', '')), rep: js, print: fl.includes('p') });
      } else if (c === 'd' || c === 'p') cmds.push({ a1, a2, c });
      else throw new Error('sed here knows s (replace), d (delete) and p (print), not “' + (c || '') + '”');
      skip(true);
    }
    return cmds;
  }
  function sedHit(a, n, line, last) { return a.last ? last : a.line != null ? n === a.line : a.re.test(line); }
  function sedPicks(cmd, n, line, last) {
    if (!cmd.a1) return true;
    if (!cmd.a2) return sedHit(cmd.a1, n, line, last);
    if (cmd.on) {
      if (cmd.a2.line != null ? n >= cmd.a2.line : sedHit(cmd.a2, n, line, last)) cmd.on = false;
      return true;
    }
    if (sedHit(cmd.a1, n, line, last)) { cmd.on = !(cmd.a2.line != null && cmd.a2.line <= n); return true; }
    return false;
  }

  /** diff: the lines of a and b as kept, taken out and put in, from their longest common run. */
  function diffOps(a, b) {
    const n = a.length, m = b.length, w = m + 1;
    const L = new Int32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    const ops = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { ops.push([' ', a[i], i++, j++]); } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) ops.push(['-', a[i], i++, j]); else ops.push(['+', b[j], i, j++]);
    }
    while (i < n) ops.push(['-', a[i], i++, j]);
    while (j < m) ops.push(['+', b[j], i, j++]);
    return ops;
  }

  /** How long ago a moment (ms) was: "now", "4 min", "2 h", "3 d". */
  function since(t) {
    const m = Math.floor((Date.now() - (t || Date.now())) / 60000);
    return m < 1 ? 'now' : m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + ' h' : Math.floor(m / 1440) + ' d';
  }
  /** A window's state as ps says it. */
  function stateOf(w) {
    if (w.responding === false) return 'not responding';
    if (w.starting) return 'starting';
    if (w.asleep) return 'asleep';
    if (w.min) return 'minimised';
    if (w.focused) return 'in front';
    return w.max ? 'maximised' : 'open';
  }
  /** The apps this account may open (the registry in every page), by ID or name, any case. */
  const appList = () => (Array.isArray(window.LOS_APPS) ? window.LOS_APPS : []);
  function findApp(word) {
    const w = String(word).toLowerCase();
    const list = appList();
    return list.find((a) => a.id.toLowerCase() === w) || list.find((a) => a.name.toLowerCase() === w) || null;
  }

  /** The commands for one shell; h is its helpers (print, resolve, readText, the lines handed to it as h.stdin…). */
  function commands(h) {
    const OS = h.OS;
    /** The files named (- for the lines handed over), or the lines handed over when none are: [{ name, lines }]. */
    async function sources(files, cmd) {
      if (!files.length) {
        if (h.stdin) return [{ name: '', lines: h.stdin }];
        throw new Error(cmd + ' needs a file, or lines handed to it (… | ' + cmd + ')');
      }
      const out = [];
      for (const f of files) {
        if (f === '-') { out.push({ name: '-', lines: h.stdin || [] }); continue; }
        out.push({ name: f, lines: h.lines(await h.readText(h.resolve(f))) });
      }
      return out;
    }
    /** Printed text split into lines (a last new line ends the last one, as in a file). */
    const printText = (s) => { const l = String(s).split('\n'); if (l.length > 1 && l[l.length - 1] === '') l.pop(); l.forEach((x) => h.print(x)); };
    async function bytesOf(p) {
      const s = await h.need(p, 'file');
      if ((s.size || 0) > MAX_READ) throw new Error('Too large to read here (over ' + human(MAX_READ) + '): ' + h.shown(p));
      return new Uint8Array(await (await OS.fs.readBlob(p)).arrayBuffer());
    }
    const join = (dir, name) => (dir === '/' ? '' : dir) + '/' + name;
    /** Folders made as needed (unzip), each checked once. */
    function folderMaker() {
      const made = new Set();
      return async function ensure(dir) {
        if (made.has(dir)) return;
        const s = await h.stat(dir);
        if (!s) { await ensure(h.dirname(dir)); await OS.fs.mkdir(dir); h.changed(h.dirname(dir)); } else if (s.type !== 'dir') throw new Error('Not a folder: ' + h.shown(dir));
        made.add(dir);
      };
    }

    /** test's expression: true or false (its exit status 0 or 1); a mistake in it throws. */
    async function check(a) {
      if (!a.length) return false;
      if (a[0] === '!') return !(await check(a.slice(1)));
      const or = a.indexOf('-o', 1);
      if (or > 0) return (await check(a.slice(0, or))) || check(a.slice(or + 1));
      const and = a.indexOf('-a', 1);
      if (and > 0 && a.length > 2) return (await check(a.slice(0, and))) && check(a.slice(and + 1));
      if (a.length === 1) return a[0] !== '';
      if (a.length === 2) {
        const [op, v] = a;
        if (op === '-z') return v === '';
        if (op === '-n') return v !== '';
        if (['-e', '-f', '-d', '-s'].includes(op)) {
          let s = null;
          try { s = await h.stat(h.resolve(v)); } catch (e) { s = null; }
          if (op === '-e') return !!s;
          if (op === '-d') return !!s && s.type === 'dir';
          if (op === '-f') return !!s && s.type !== 'dir';
          return !!s && s.type !== 'dir' && (s.size || 0) > 0;
        }
        throw new Error('Unknown test ' + op);
      }
      if (a.length === 3) {
        const [x, op, y] = a;
        if (op === '=' || op === '==') return x === y;
        if (op === '!=') return x !== y;
        const nums = { '-eq': (p, q) => p === q, '-ne': (p, q) => p !== q, '-lt': (p, q) => p < q, '-le': (p, q) => p <= q, '-gt': (p, q) => p > q, '-ge': (p, q) => p >= q };
        if (nums[op]) {
          const p = Number(x), q = Number(y);
          if (x === '' || y === '' || !Number.isFinite(p) || !Number.isFinite(q)) throw new Error('Not a number: ' + (Number.isFinite(p) && x !== '' ? y : x));
          return nums[op](p, q);
        }
        throw new Error('Unknown test ' + op);
      }
      throw new Error('Too many words to test; quote values with spaces ("$name")');
    }

    return {
      test: (args) => check(args),
      '[': (args) => { if (args[args.length - 1] !== ']') throw new Error('[ needs a closing ]'); return check(args.slice(0, -1)); },

      printf(args) {
        if (!args.length) throw new Error('printf needs a format');
        const fmt = args[0];
        const vals = args.slice(1);
        let k = 0;
        const once = () => {
          let s = '';
          for (let i = 0; i < fmt.length; i++) {
            const c = fmt[i];
            if (c === '\\' && i + 1 < fmt.length) { const e = fmt[++i]; s += e in ESC ? ESC[e] : e; continue; }
            if (c !== '%') { s += c; continue; }
            const m = /^%([-+ 0]*)(\d+)?(?:\.(\d+))?([sdifgxXoc%])/.exec(fmt.slice(i));
            if (!m) { s += c; continue; }
            i += m[0].length - 1;
            if (m[4] === '%') { s += '%'; continue; }
            const v = k < vals.length ? vals[k++] : '';
            const num = Number(v) || 0;
            let t;
            switch (m[4]) {
              case 's': t = m[3] != null ? String(v).slice(0, +m[3]) : String(v); break;
              case 'd': case 'i': t = String(Math.trunc(num)); break;
              case 'f': t = num.toFixed(m[3] != null ? Math.min(20, +m[3]) : 6); break;
              case 'g': t = String(num); break;
              case 'x': t = Math.trunc(num).toString(16); break;
              case 'X': t = Math.trunc(num).toString(16).toUpperCase(); break;
              case 'o': t = Math.trunc(num).toString(8); break;
              default: t = String(v).charAt(0);
            }
            if (m[1].includes('+') && /[difg]/.test(m[4]) && num >= 0) t = '+' + t;
            const width = m[2] ? Math.min(500, +m[2]) : 0;
            if (t.length < width) t = m[1].includes('-') ? t.padEnd(width) : m[1].includes('0') && /[difxXo]/.test(m[4]) ? t.padStart(width, '0') : t.padStart(width);
            s += t;
          }
          return s;
        };
        /** The format is used again while values are left, as printf does. */
        let out = once();
        while (k > 0 && k < vals.length) out += once();
        printText(out);
      },

      async wc(args) {
        const { f, rest } = switches(args, 'lwc');
        const all = !f.l && !f.w && !f.c;
        const total = [0, 0, 0];
        const row = (n, name) => {
          const cols = [];
          if (all || f.l) cols.push(n[0]);
          if (all || f.w) cols.push(n[1]);
          if (all || f.c) cols.push(n[2]);
          h.print(cols.map((x) => String(x).padStart(7)).join(' ') + (name ? ' ' + name : ''));
        };
        const srcs = await sources(rest, 'wc');
        srcs.forEach((s) => {
          const n = [s.lines.length, s.lines.reduce((a, x) => a + (x.match(/\S+/g) || []).length, 0), s.lines.reduce((a, x) => a + x.length + 1, 0)];
          n.forEach((x, i) => { total[i] += x; });
          row(n, s.name);
        });
        if (srcs.length > 1) row(total, 'total');
      },

      async sort(args) {
        const { f, rest } = switches(args, 'rnuf');
        let all = (await sources(rest, 'sort')).flatMap((s) => s.lines);
        const num = (x) => { const v = parseFloat(x); return Number.isNaN(v) ? 0 : v; };
        const cmp = f.n ? (a, b) => num(a) - num(b) || a.localeCompare(b) : f.f ? (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) : (a, b) => a.localeCompare(b);
        all.sort(cmp);
        if (f.r) all.reverse();
        if (f.u) all = all.filter((x, i) => i === 0 || cmp(x, all[i - 1]) !== 0);
        all.forEach((l) => h.print(l));
      },

      async uniq(args) {
        const { f, rest } = switches(args, 'cdui');
        if (rest.length > 1) throw new Error('uniq takes one file');
        const key = f.i ? (s) => s.toLowerCase() : (s) => s;
        const runs = [];
        (await sources(rest, 'uniq'))[0].lines.forEach((l) => {
          const last = runs[runs.length - 1];
          if (last && key(last.l) === key(l)) last.n++; else runs.push({ l, n: 1 });
        });
        runs.filter((r) => (!f.d || r.n > 1) && (!f.u || r.n === 1)).forEach((r) => h.print(f.c ? String(r.n).padStart(7) + ' ' + r.l : r.l));
      },

      async cut(args) {
        let delim = '\t';
        let fields = null;
        let chars = null;
        const files = [];
        const set = (k, v) => {
          if (k === 'd') { const d = unescape(v); if (d.length !== 1) throw new Error('-d takes one character'); delim = d; } else if (k === 'f') fields = positions(v); else chars = positions(v);
        };
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (a === '-d' || a === '-f' || a === '-c') { const v = args[++i]; if (v == null) throw new Error(a + ' needs a value'); set(a[1], v); } else if (/^-[dfc]./.test(a)) set(a[1], a.slice(2)); else files.push(a);
        }
        if (!fields && !chars) throw new Error('cut needs -f (fields) or -c (characters)');
        (await sources(files, 'cut')).forEach((s) => s.lines.forEach((l) => {
          if (chars) { h.print([...l].filter((c, i) => chars(i + 1)).join('')); return; }
          /** A line without the separator is printed as it is, as cut does. */
          if (!l.includes(delim)) { h.print(l); return; }
          h.print(l.split(delim).filter((x, i) => fields(i + 1)).join(delim));
        }));
      },

      tr(args) {
        const { f, rest } = switches(args, 'ds');
        /** -d: one set (and the set to squeeze with -s); -s alone: one set squeezed; otherwise from one set to another. */
        const want = f.d ? (f.s ? 2 : 1) : f.s ? [1, 2] : 2;
        if (!(Array.isArray(want) ? want.includes(rest.length) : rest.length === want)) throw new Error(f.d ? 'tr -d needs one set' : 'tr needs two sets');
        if (!h.stdin) throw new Error('tr changes the lines handed to it (… | tr a-z A-Z)');
        const from = charSet(rest[0]);
        const to = f.d ? [] : rest.length === 2 ? charSet(rest[1]) : from;
        const squeeze = new Set(f.s ? (f.d ? charSet(rest[1]) : to) : []);
        if (!f.d && !to.length) throw new Error('The second set is empty');
        h.stdin.forEach((l) => {
          let out = '';
          for (const c of l) {
            const i = from.indexOf(c);
            const r = i < 0 ? c : f.d ? '' : to[Math.min(i, to.length - 1)];
            if (r && squeeze.has(r) && out.endsWith(r)) continue;
            out += r;
          }
          h.print(out);
        });
      },

      async sed(args) {
        let quiet = false;
        let inPlace = false;
        const scripts = [];
        const files = [];
        let viaE = false;
        let ere = false;
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (a === '-n') quiet = true;
          else if (a === '-i') inPlace = true;
          else if (a === '-E' || a === '-r') ere = true;
          else if (a === '-e') { const v = args[++i]; if (v == null) throw new Error('-e needs a script'); scripts.push(v); viaE = true; } else if (!viaE && !scripts.length) scripts.push(a);
          else files.push(a);
        }
        if (!scripts.length) throw new Error('sed needs a script, such as s/old/new/');
        const cmds = parseSed(scripts.join('\n'), ere);
        const run = (lines) => {
          cmds.forEach((c) => { c.on = false; });
          const out = [];
          lines.forEach((line, idx) => {
            let pat = line;
            let gone = false;
            const last = idx === lines.length - 1;
            for (const c of cmds) {
              if (!sedPicks(c, idx + 1, pat, last)) continue;
              if (c.c === 'd') { gone = true; break; }
              if (c.c === 'p') { out.push(pat); continue; }
              const hit = c.test.test(pat);
              if (hit) { pat = pat.replace(c.re, c.rep); if (c.print) out.push(pat); }
            }
            if (!gone && !quiet) out.push(pat);
          });
          return out.flatMap((x) => x.split('\n'));
        };
        if (inPlace) {
          if (!files.length) throw new Error('sed -i needs the files to change');
          for (const f of files) {
            const p = h.resolve(f);
            const text = await h.readText(p);
            const res = run(h.lines(text));
            await OS.fs.write(p, res.length ? res.join('\n') + '\n' : '');
            h.changed(h.dirname(p));
          }
          return;
        }
        run((await sources(files, 'sed')).flatMap((s) => s.lines)).forEach((l) => h.print(l));
      },

      async diff(args) {
        if (args.length !== 2) throw new Error('diff needs two files');
        const [a, b] = await Promise.all(args.map(async (x) => h.lines(await h.readText(h.resolve(x)))));
        if ((a.length + 1) * (b.length + 1) > MAX_DIFF) throw new Error('Those files are too long to compare here');
        const ops = diffOps(a, b);
        const changedAt = ops.map((o, i) => (o[0] === ' ' ? -1 : i)).filter((i) => i >= 0);
        if (!changedAt.length) return true;
        h.print('--- ' + args[0], 'del');
        h.print('+++ ' + args[1], 'add');
        /** Hunks: each change with 3 lines either side, those that touch joined. */
        const hunks = [];
        changedAt.forEach((i) => {
          const s = Math.max(0, i - 3), e = Math.min(ops.length - 1, i + 3);
          const last = hunks[hunks.length - 1];
          if (last && s <= last[1] + 1) last[1] = Math.max(last[1], e); else hunks.push([s, e]);
        });
        hunks.forEach(([s, e]) => {
          const part = ops.slice(s, e + 1);
          const na = part.filter((o) => o[0] !== '+').length;
          const nb = part.filter((o) => o[0] !== '-').length;
          h.print('@@ -' + (ops[s][2] + (na ? 1 : 0)) + ',' + na + ' +' + (ops[s][3] + (nb ? 1 : 0)) + ',' + nb + ' @@', 'sys');
          part.forEach((o) => h.print(o[0] + o[1], o[0] === '-' ? 'del' : o[0] === '+' ? 'add' : ''));
        });
        return false;
      },

      async du(args) {
        const { f, rest } = switches(args, 'sh');
        for (const t of rest.length ? rest : ['.']) {
          const p = h.resolve(t);
          const s = await h.need(p);
          if (s.type !== 'dir') { h.print(human(s.size).padStart(9) + '  ' + h.shown(p)); continue; }
          let total = 0;
          for (const e of await OS.fs.list(p)) {
            if (h.cancelled) return;
            if (e.type !== 'dir') { total += e.size || 0; continue; }
            let sub = 0;
            await h.walk(e.path, (x) => { if (x.type !== 'dir') sub += x.size || 0; });
            total += sub;
            if (!f.s) h.print(human(sub).padStart(9) + '  ' + h.shown(e.path), 'dir');
          }
          h.print(human(total).padStart(9) + '  ' + h.shown(p));
        }
      },

      async df() {
        const u = await OS.fs.usage();
        const used = (u && u.used) || 0;
        const quota = (u && u.quota) || 0;
        h.print('Drive'.padEnd(12) + 'Size'.padStart(10) + 'Used'.padStart(10) + 'Free'.padStart(10) + 'Use%'.padStart(7));
        h.print('My drive'.padEnd(12) + (quota ? human(quota) : 'no limit').padStart(10) + human(used).padStart(10) +
          (quota ? human(Math.max(0, quota - used)) : '-').padStart(10) + (quota ? Math.round((100 * used) / quota) + '%' : '-').padStart(7));
      },

      async stat(args) {
        if (!args.length) throw new Error('stat needs a path');
        for (const a of args) {
          const p = h.resolve(a);
          const s = await h.need(p);
          h.print('    Name: ' + (p === '/' ? '/' : s.name));
          h.print('    Path: ' + h.rel(p));
          h.print('    Type: ' + (s.type === 'dir' ? 'folder' : 'file'));
          if (s.type !== 'dir') h.print('    Size: ' + (s.size || 0).toLocaleString() + ' bytes' + ((s.size || 0) >= 1024 ? ' (' + human(s.size) + ')' : ''));
          else if (s.count != null) h.print('   Items: ' + s.count.toLocaleString());
          if (s.mtime) h.print('Modified: ' + when(s.mtime).toLocaleString());
        }
      },

      async file(args) {
        if (!args.length) throw new Error('file needs a path');
        for (const a of args) {
          const p = h.resolve(a);
          const s = await h.need(p);
          const x = s.name.includes('.') ? s.name.split('.').pop().toLowerCase() : '';
          const kind = s.type === 'dir' ? 'folder' : !s.size ? 'empty' : ((KINDS.find(([list]) => list.includes(x)) || [0, x ? x.toUpperCase() + ' file' : 'data'])[1]);
          h.print(a + ': ' + kind);
        }
      },

      date(args) {
        const d = new Date();
        let utc = false;
        let fmt = null;
        args.forEach((a) => { if (a === '-u') utc = true; else if (a[0] === '+') fmt = a.slice(1); else throw new Error('date takes -u and +format'); });
        const tz = utc ? { timeZone: 'UTC' } : {};
        if (fmt == null) {
          h.print(d.toLocaleString(undefined, Object.assign({ weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' }, tz)));
          return;
        }
        const g = (k) => (utc ? d['getUTC' + k]() : d['get' + k]());
        const p2 = (n) => String(n).padStart(2, '0');
        const name = (o) => d.toLocaleDateString(undefined, Object.assign(o, tz));
        const start = utc ? Date.UTC(g('FullYear'), 0, 1) : new Date(g('FullYear'), 0, 1).getTime();
        const map = {
          Y: () => g('FullYear'), y: () => p2(g('FullYear') % 100), m: () => p2(g('Month') + 1), d: () => p2(g('Date')), e: () => String(g('Date')).padStart(2),
          H: () => p2(g('Hours')), I: () => p2(g('Hours') % 12 || 12), M: () => p2(g('Minutes')), S: () => p2(g('Seconds')), p: () => (g('Hours') < 12 ? 'AM' : 'PM'),
          A: () => name({ weekday: 'long' }), a: () => name({ weekday: 'short' }), B: () => name({ month: 'long' }), b: () => name({ month: 'short' }),
          j: () => String(Math.floor((d.getTime() - start) / 86400000) + 1).padStart(3, '0'), s: () => Math.floor(d.getTime() / 1000), u: () => g('Day') || 7, w: () => g('Day'),
          Z: () => (utc ? 'UTC' : (d.toLocaleTimeString(undefined, { timeZoneName: 'short' }).split(' ').pop())),
          F: () => g('FullYear') + '-' + p2(g('Month') + 1) + '-' + p2(g('Date')), T: () => p2(g('Hours')) + ':' + p2(g('Minutes')) + ':' + p2(g('Seconds')),
          D: () => p2(g('Month') + 1) + '/' + p2(g('Date')) + '/' + p2(g('FullYear') % 100), n: () => '\n', t: () => '\t', '%': () => '%',
        };
        printText(fmt.replace(/%(.)/g, (m, c) => (map[c] ? String(map[c]()) : m)));
      },

      seq(args) {
        const n = args.map(Number);
        if (!args.length || args.length > 3 || n.some((x) => Number.isNaN(x))) throw new Error('seq takes [first [step]] last');
        const [a, step, b] = args.length === 1 ? [1, 1, n[0]] : args.length === 2 ? [n[0], 1, n[1]] : n;
        if (!step) throw new Error('The step can’t be 0');
        const count = Math.floor((b - a) / step) + 1;
        if (count > 100000) throw new Error('That’s more than 100,000 numbers');
        const dec = Math.max(...args.map((x) => (String(x).split('.')[1] || '').length));
        for (let i = 0; i < count; i++) h.print((a + i * step).toFixed(dec));
      },

      async sleep(args) {
        const m = /^(\d+(?:\.\d+)?)([smh]?)$/.exec(args[0] || '');
        if (args.length !== 1 || !m) throw new Error('sleep needs a time: 5, 1.5, 2m');
        const ms = +m[1] * ({ '': 1, s: 1, m: 60, h: 3600 })[m[2]] * 1000;
        if (ms > 3600000) throw new Error('sleep waits an hour at most here');
        await new Promise((r) => setTimeout(r, ms));
      },

      async base64(args) {
        const { f, rest } = switches(args, 'd');
        if (rest.length > 1) throw new Error('base64 takes one file');
        if (f.d) {
          const text = (rest.length ? h.lines(await h.readText(h.resolve(rest[0]))) : (await sources([], 'base64'))[0].lines).join('').replace(/\s+/g, '');
          let bin;
          try { bin = atob(text); } catch (e) { throw new Error('That isn’t base64'); }
          printText(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
          return;
        }
        const bytes = rest.length ? await bytesOf(h.resolve(rest[0])) : new TextEncoder().encode((await sources([], 'base64'))[0].lines.map((l) => l + '\n').join(''));
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        const enc = btoa(bin);
        for (let i = 0; i < enc.length; i += 76) h.print(enc.slice(i, i + 76));
      },

      async sha256sum(args) {
        if (!(window.crypto && crypto.subtle)) throw new Error('This browser can’t work out checksums here');
        for (const a of args.length ? args : ['-']) {
          let buf;
          if (a === '-') {
            if (!h.stdin) throw new Error('sha256sum needs a file, or lines handed to it');
            buf = new TextEncoder().encode(h.stdin.map((l) => l + '\n').join(''));
          } else buf = await bytesOf(h.resolve(a));
          const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
          h.print(hex + '  ' + a);
        }
      },

      env() {
        h.varsNow();
        Object.keys(h.vars).filter((k) => k !== '?').sort().forEach((k) => h.print(k + '=' + h.vars[k]));
      },

      which(args) {
        if (!args.length) throw new Error('which needs a name');
        let all = true;
        args.forEach((n) => {
          if (hasOwn(h.aliases, n)) h.print(n + ': an alias for ' + h.aliases[n]);
          else if (hasOwn(h.commands, n) || hasOwn(h.extra, n)) h.print(n + ': a LiteOS shell command');
          else { h.print(n + ': not found', 'err'); all = false; }
        });
        return all;
      },

      history(args) {
        const n = args.length ? parseInt(args[0], 10) : h.history.length;
        if (args.length > 1 || !(n > 0 || (!args.length && n === 0))) throw new Error('history takes how many to show');
        const from = Math.max(0, h.history.length - n);
        h.history.slice(from).forEach((l, i) => h.print(String(from + i + 1).padStart(5) + '  ' + l));
      },

      async zip(args) {
        const Z = window.ArcZip;
        if (!Z) throw new Error('isn’t available here');
        const { f, rest } = switches(args, 'rq');
        if (rest.length < 2) throw new Error('zip needs the archive’s name and what to put in it');
        const dest = h.resolve(/\.zip$/i.test(rest[0]) ? rest[0] : rest[0] + '.zip');
        if (await h.stat(dest)) throw new Error('Already exists: ' + h.shown(dest) + '. Pick another name.');
        await h.need(h.dirname(dest), 'dir');
        const items = [];
        const addDir = async (path, name, s) => {
          items.push({ name: name + '/', mtime: s.mtime || 0 });
          for (const e of await OS.fs.list(path)) {
            if (h.cancelled) throw new Error('Stopped');
            if (e.type === 'dir') await addDir(e.path, name + '/' + e.name, e);
            else items.push({ name: name + '/' + e.name, read: () => OS.fs.readBlob(e.path), mtime: e.mtime });
          }
        };
        for (const a of rest.slice(1)) {
          const p = h.resolve(a);
          const s = await h.need(p);
          if (s.type === 'dir') { if (!f.r) throw new Error('Is a folder (use zip -r): ' + h.shown(p)); await addDir(p, s.name, s); } else items.push({ name: s.name, read: () => OS.fs.readBlob(p), mtime: s.mtime });
        }
        const blob = await Z.build(null, items, { onItem: (i, n, name) => { if (!f.q) h.print('  adding: ' + name.replace(/\/$/, ''), 'sys'); } });
        await OS.fs.upload(h.dirname(dest), [new File([blob], h.basename(dest))]);
        h.changed(h.dirname(dest));
        const files = items.filter((x) => !x.name.endsWith('/')).length;
        h.print('Made ' + h.shown(dest) + ': ' + files + (files === 1 ? ' file, ' : ' files, ') + human(blob.size) + '.', 'sys');
      },

      async unzip(args) {
        const Z = window.ArcZip;
        if (!Z) throw new Error('isn’t available here');
        let list = false, over = false, quiet = false, into = null;
        const names = [];
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (a === '-d') { into = args[++i]; if (into == null) throw new Error('-d needs a folder'); } else if (/^-[loq]+$/.test(a)) { list = list || a.includes('l'); over = over || a.includes('o'); quiet = quiet || a.includes('q'); } else names.push(a);
        }
        if (names.length !== 1) throw new Error('unzip needs one archive');
        const p = h.resolve(names[0]);
        const s = await h.need(p, 'file');
        if (!/\.zip$/i.test(s.name)) throw new Error('unzip reads .zip archives; open others in Archives');
        const src = OS.fs.rawUrl ? await Z.urlSource(OS.fs.rawUrl(p), s.size) : Z.blobSource(await OS.fs.readBlob(p));
        let z;
        try { z = await Z.open(src); } catch (e) { throw new Error(h.shown(p) + ': ' + e.message); }
        const entries = z.entries;
        if (list) {
          h.print('     Size  Modified              Name');
          entries.forEach((e) => h.print(human(e.size).padStart(9) + '  ' + dateText(e.mtime).padEnd(20) + '  ' + e.name, e.dir ? 'dir' : ''));
          h.print(entries.filter((e) => !e.dir).length + ' files, ' + human(entries.reduce((a, e) => a + (e.size || 0), 0)) + ' when extracted', 'sys');
          return;
        }
        /** The admin's limits (Settings › System › Archives), and never more than a third of the free space. */
        const L = (window.LOS_CONFIG && window.LOS_CONFIG.archiveLimits) || { totalMB: 4096, fileMB: 1024, ratio: 100, entries: 20000 };
        if (entries.length > L.entries) throw new Error('The archive holds ' + entries.length.toLocaleString() + ' items. The limit is ' + L.entries.toLocaleString() + '.');
        const files = entries.filter((e) => !e.dir && e.path && !e.link);
        const dirs = entries.filter((e) => e.dir && e.path);
        const unsafe = entries.length - files.length - dirs.length;
        const blocked = files.filter((e) => Z.unsupported(e));
        const todo = files.filter((e) => !Z.unsupported(e));
        let total = L.totalMB * MB;
        let fileMax = L.fileMB * MB;
        try { const u = await OS.fs.usage(); if (u && u.quota) total = Math.min(total, Math.floor(Math.max(0, u.quota - u.used) / 3)); } catch (e) { /* the server checks its quota on each upload */ }
        fileMax = Math.min(fileMax, total);
        const size = todo.reduce((a, e) => a + e.size, 0);
        if (size > total) throw new Error('These files take ' + human(size) + ' when extracted. The limit is ' + human(total) + '.');
        const big = todo.find((e) => e.size > fileMax);
        if (big) throw new Error('“' + big.path + '” is ' + human(big.size) + '. The limit is ' + human(fileMax) + '.');
        const bomb = todo.find((e) => e.size > MB && e.size / Math.max(1, e.packed) > L.ratio);
        if (bomb) throw new Error('“' + bomb.path + '” would grow ' + Math.round(bomb.size / Math.max(1, bomb.packed)).toLocaleString() + ' times (a zip bomb?). The limit is ' + L.ratio + '. Nothing was extracted.');
        const dest = into ? h.resolve(into) : h.resolve('.');
        /** Files already there stop it before anything is written, unless -o. */
        if (!over) {
          const there = [];
          for (const e of todo) { if (await h.stat(join(dest, e.path))) there.push(e.path); if (there.length > 3) break; }
          if (there.length) throw new Error((there.length === 1 ? '“' + there[0] + '” is' : there.length + (there.length > 3 ? ' or more files are' : ' files are')) + ' already there. Use unzip -o to replace them (the old ones go to the Trash).');
        }
        const ensure = folderMaker();
        await ensure(dest);
        let written = 0;
        let done = 0;
        for (const e of todo) {
          if (h.cancelled) return;
          const blob = await Z.extract(src, e, { maxBytes: Math.min(fileMax, total - written), maxRatio: L.ratio });
          written += blob.size;
          const target = join(dest, e.path);
          const dir = h.dirname(target);
          await ensure(dir);
          if (over && await h.stat(target)) await OS.fs.remove([target]);
          await OS.fs.upload(dir, [new File([blob], h.basename(target), { lastModified: (e.mtime || Date.now() / 1000) * 1000 })]);
          done++;
          if (!quiet) h.print('  extracted: ' + e.path, 'sys');
        }
        for (const d of dirs) await ensure(join(dest, d.path.replace(/\/$/, '')));
        h.changed(dest);
        h.print(done + (done === 1 ? ' file' : ' files') + ' extracted to ' + h.shown(dest) + '.' +
          (blocked.length ? ' ' + blocked.length + ' left out (password-protected or a format not supported yet).' : '') +
          (unsafe ? ' ' + unsafe + ' unsafe ' + (unsafe === 1 ? 'item' : 'items') + ' left out.' : ''), 'sys');
      },

      ps(args) {
        const { f, rest } = switches(args, 'a');
        if (rest.length) throw new Error('ps takes only -a');
        if (!OS.tasks || !OS.inShell) throw new Error('works inside the LiteOS desktop');
        const me = OS.win && OS.win.id;
        const list = OS.tasks.list().slice().sort((a, b) => (a.opened || 0) - (b.opened || 0));
        const wa = Math.max(4, ...list.map((w) => w.app.name.length)) + 2;
        h.print('ID'.padEnd(6) + 'APP'.padEnd(wa) + 'STATE'.padEnd(16) + 'OPENED'.padEnd(9) + 'TITLE');
        list.forEach((w) => h.print(w.id.padEnd(6) + w.app.name.padEnd(wa) + stateOf(w).padEnd(16) + since(w.opened).padEnd(9) +
          (w.title || '') + (w.dirty ? ' (unsaved changes)' : '') + (w.id === me ? ' (this window)' : '')));
        if (f.a) {
          const svc = OS.tasks.services();
          if (svc.length) { h.print(''); h.print('IN THE BACKGROUND'); svc.forEach((s) => h.print('  ' + s.name.padEnd(wa + 14) + since(s.since).padEnd(9) + (s.detail || ''))); }
        }
      },

      async kill(args) {
        const { f, rest } = switches(args, 'f');
        if (!rest.length) throw new Error('kill needs a window ID (from ps) or an app');
        if (!OS.tasks || !OS.inShell) throw new Error('works inside the LiteOS desktop');
        const list = OS.tasks.list();
        const picked = [];
        for (const r of rest) {
          const byId = list.find((w) => w.id === r);
          const app = byId ? null : findApp(r);
          const wins = byId ? [byId] : app ? list.filter((w) => w.app.id === app.id) : null;
          if (!wins) throw new Error('No window or app called “' + r + '”. ps lists the windows.');
          if (!wins.length) throw new Error(app.name + ' has no window open');
          wins.forEach((w) => { if (!picked.includes(w)) picked.push(w); });
        }
        const me = OS.win && OS.win.id;
        /** -f loses unsaved changes: asked first, naming the windows that have them. */
        const dirty = picked.filter((w) => w.dirty);
        if (f.f && dirty.length) {
          const ok = await (h.confirm ? h.confirm({
            title: 'Close without saving?',
            message: (dirty.length === 1 ? '“' + (dirty[0].title || dirty[0].app.name) + '” has' : dirty.length + ' windows have') + ' unsaved changes. They will be lost.',
            okLabel: 'Close without saving', danger: true,
          }) : false);
          if (!ok) { h.print('Cancelled.', 'sys'); return false; }
        }
        let closed = 0;
        /** This window last, so the others are closed before it goes. */
        for (const w of picked.filter((x) => x.id !== me).concat(picked.filter((x) => x.id === me))) {
          const done = await (f.f ? OS.tasks.end(w.id) : OS.tasks.close(w.id));
          if (done) closed++; else h.print(w.id + ' (' + w.app.name + ') stayed open.', 'sys');
        }
        if (closed) h.print('Closed ' + (closed === 1 ? '1 window' : closed + ' windows') + '.', 'sys');
        return closed === picked.length;
      },

      apps(args) {
        if (args.length) throw new Error('apps takes no arguments; use apps | grep word');
        const list = appList().slice().sort((a, b) => a.name.localeCompare(b.name));
        const running = new Set(OS.tasks && OS.inShell ? OS.tasks.list().map((w) => w.app.id) : []);
        const wi = Math.max(2, ...list.map((a) => a.id.length)) + 2;
        const wn = Math.max(4, ...list.map((a) => a.name.length)) + 2;
        h.print('ID'.padEnd(wi) + 'NAME'.padEnd(wn) + 'OPENS');
        list.forEach((a) => h.print(a.id.padEnd(wi) + a.name.padEnd(wn) + (a.exts && a.exts.length ? a.exts.slice(0, 8).join(' ') + (a.exts.length > 8 ? ' …' : '') : '-') + (running.has(a.id) ? '   (open)' : ''), running.has(a.id) ? 'dir' : ''));
      },

      async launch(args) {
        if (!args.length || args.length > 2) throw new Error('launch needs an app, and optionally a file or folder');
        const app = findApp(args[0]);
        if (!app) throw new Error('No app called “' + args[0] + '”. apps lists them.');
        const opts = {};
        if (args[1]) {
          const p = h.resolve(args[1]);
          await h.need(p);
          opts.path = OS.fs.osPath ? OS.fs.osPath(p) : p;
        }
        OS.open(app.id, opts);
        h.print('Opened ' + app.name + (args[1] ? ' with ' + h.shown(h.resolve(args[1])) : '') + '.', 'sys');
      },

      notify(args) {
        let title = '';
        let type = 'info';
        const words = [];
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (a === '-t') { title = args[++i]; if (title == null) throw new Error('-t needs a title'); } else if (a === '-s') type = 'success';
          else if (a === '-e') type = 'error';
          else words.push(a);
        }
        const text = words.length ? words.join(' ') : h.stdin ? h.stdin.join('\n') : '';
        if (!text.trim()) throw new Error('notify needs some text');
        OS.notify(text.slice(0, 500), { type, title: (title || '').slice(0, 100) });
      },

      async trash(args) {
        const T = OS.fs.trash;
        if (!T) throw new Error('The Trash isn’t available here');
        const [sub, ...rest] = args;
        const items = await T.list();
        if (!sub || sub === 'list') {
          if (!items.length) { h.print('The Trash is empty.', 'sys'); return; }
          items.forEach((it, i) => {
            const from = String(it.original || '').replace(/\/[^/]*$/, '') || '/';
            h.print(String(i + 1).padStart(3) + '  ' + dateText(it.deletedAt) + '  ' + it.name + (it.type === 'dir' ? '/' : '') + '   from ' + from, it.type === 'dir' ? 'dir' : 'file');
          });
          h.print('trash restore and a number or a name puts an item back.', 'sys');
          return;
        }
        if (sub !== 'restore') throw new Error('trash lists the Trash; trash restore puts items back');
        if (!rest.length) throw new Error('trash restore needs a number or a name');
        const pick = rest.map((r) => {
          const it = /^\d+$/.test(r) ? items[+r - 1] : items.find((x) => x.name === r);
          if (!it) throw new Error('Not in the Trash: ' + r);
          return it;
        });
        await T.restore(pick.map((x) => x.id));
        pick.forEach((x) => { try { h.changed(h.dirname(x.original)); } catch (e) { /* outside this shell's root */ } });
        h.print('Put back ' + (pick.length === 1 ? pick[0].name + ' in ' + (String(pick[0].original).replace(/\/[^/]*$/, '') || '/') : pick.length + ' items') + '.', 'sys');
      },
    };
  }

  window.LOS_shellMore = { HELP, OPTIONS, commands };
})();
