/**
 * LiteOS shell
 *
 * The shell Code's terminal and the Terminal app share: a fixed set of file commands written in JavaScript, each going
 * through the same SDK calls as Files and staying inside a root folder (Code: the project; Terminal: the whole drive).
 * There is no server shell: nothing typed runs on the host or the device, and there are no network commands.
 *
 * The language is a small part of a Unix shell's: pipes (ls | grep txt), redirection (> file, >> file, < file,
 * 2> file, 2>&1, /dev/null), chaining (;, && and || by the exit status), quoting ('…' as typed, "…" with $NAME
 * expanded, \ escapes), * ? [...] patterns, ~, variables ($HOME, $PWD, $USER, $?, NAME=value, export, unset), aliases
 * (alias ll='ls -1') and # comments. A pipe hands on the lines a command prints, once it has finished; errors and
 * notes (the dimmed lines) still show on the screen. Not here: running in the background (&), $(…) and `…`.
 *
 * Scripts (sh file, source file, the start-up file, and one-liners typed at the prompt) add if/elif/else/fi, for … in
 * … do … done, while and until, break and continue, $1 … $9, $#, $@ and $0, and exit N; a loop gives the page back every
 * few rounds, so Ctrl+C can stop it. Commands end with an exit status (0 for success) that if, while, && and || test.
 * $(( … )) works out whole-number arithmetic: + - * / %, comparisons, && ||, brackets and variables by name.
 *
 * LOS_shell.create(o) wires one shell to its page: o.out (the log), o.input (the line), o.prompt (its label), o.root()
 * (the root folder, or null), and these, all optional:
 *   o.home()        where cd with no folder goes (default: the root)
 *   o.rootLabel(r)  the root's name in the prompt (default: "My Drive" for /, else its folder name)
 *   o.promptLabel(cwd)  the prompt before its $ (default: the root's name and the path under it)
 *   o.outside       the start of the message for a path outside the root
 *   o.noRoot        what is said when there is no root
 *   o.open(path)    the open command (left out of help without it)
 *   o.helpText      help's text for a command, by its usage: { 'cd [path]': '...' }
 *   o.extra         more commands: { name: { help: [usage, text], fn(args, shell) } }
 *   o.history       an array of past lines to use (and fill); o.remember(line) after each line is kept
 *   o.maxLog()      the lines kept in the log (default 3,000)
 *   o.scroller      the element that scrolls (default o.out)
 *   o.onCwd(path)   after the folder changes; o.onSearch() on Ctrl+R
 *   o.tilde(word)   a word starting with ~ as a path (~, ~/x, ~sam/x); o.tildeNames() the names Tab offers after ~
 *   o.confirm(opts) a confirm dialog; o.changed(dir), o.removed(paths), o.moved(srcs, intoDir, toPath) after changes
 *   o.env           variables to start with ({ USER: 'sam' }); HOME and PWD are always the shell's own
 *   o.onExit()      exit typed at the prompt (Terminal closes the tab)
 *
 * shell.runQuiet(text, label) runs a script (a start-up file) in this shell, without echoing its lines.
 *
 * More commands (text tools, du, df, date, zip, trash…) are in shell/commands.js, loaded beside this file when the page
 * wants them: create() adds what LOS_shellMore.commands(helpers) gives.
 */
(function () {
  'use strict';

  /** Lines one command may print; entries find, grep and tree visit; the largest file grep reads. */
  const MAX_LINES = 1000;
  const MAX_LOG = 3000;
  const MAX_GREP_FILE = 2 * 1024 * 1024;
  const MAX_WALK = 5000;

  /** Lines a pipe or a redirection carries from one command. */
  const MAX_PIPE = 100000;
  const BINARY = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'mp4', 'webm', 'ogv', 'mov', 'm4v', 'mp3', 'wav', 'ogg', 'oga', 'm4a', 'flac', 'aac',
    'pdf', 'zip', 'rar', '7z', 'gz', 'ldoc', 'lsheet', 'lslides', 'exe', 'woff', 'woff2', 'ttf', 'otf'];

  const HELP = [
    ['help', 'List the commands'],
    ['pwd', 'Show the current folder'],
    ['ls [-a] [-1] [path]', 'List a folder (-a: with hidden names; -1: one a line)'],
    ['cd [path]', 'Change folder (no path: the home folder)'],
    ['tree [path]', 'Show a folder and everything in it'],
    ['cat <file>', 'Show a file'],
    ['head [-n N] <file>', 'Show the first lines of a file (10)'],
    ['tail [-n N] <file>', 'Show the last lines of a file (10)'],
    ['find [path] [-name pattern]', 'Find files by name (* and ? wildcards)'],
    ['grep [-ivq] <pattern> [path]', 'Search file contents or the lines handed to it (a regular expression)'],
    ['mkdir [-p] <folder>', 'Create a folder (-p: and its parents)'],
    ['touch <file>', 'Create an empty file'],
    ['cp [-r] <from> <to>', 'Copy (-r for folders)'],
    ['mv <from> <to>', 'Move or rename'],
    ['rm [-r] <path…>', 'Move to the Trash (-r for folders)'],
    ['open <file>', 'Open a file'],
    ['echo [text…]', 'Print text ($NAME expanded)'],
    ['export [NAME=value…]', 'Set variables, or list them'],
    ['unset <NAME…>', 'Remove variables'],
    ['alias [name=command…]', 'Give a command a short name, or list them'],
    ['unalias <name…>', 'Remove aliases'],
    ['sh <file> [value…]', 'Run a script ($1… are the values; if, for and while work in it)'],
    ['source <file>', 'Run a script in this shell (its variables and aliases stay)'],
    ['exit [N]', 'End a script with exit status N (at the prompt: close the tab)'],
    ['break', 'Leave a for or while loop'],
    ['continue', 'Go on to a loop’s next round'],
    ['shift [N]', 'Drop the first value ($2 becomes $1)'],
    ['true', 'Do nothing, successfully (exit status 0)'],
    ['false', 'Do nothing, unsuccessfully (exit status 1)'],
    ['clear', 'Clear the terminal'],
  ];

  /** What each command's --help adds under its usage: its options, and an example. */
  const OPTIONS = {
    ls: { opts: [['-a', 'Show hidden names too (those starting with a dot)'], ['-1', 'One name a line instead of columns']], eg: 'ls -a Documents' },
    cd: { opts: [['..', 'The folder above'], ['/', 'The top of the drive'], ['-', 'The folder you were in before']], eg: 'cd Documents/Reports' },
    tree: { opts: [], eg: 'tree Pictures' },
    cat: { opts: [], eg: 'cat notes.txt' },
    head: { opts: [['-n N', 'How many lines (10)']], eg: 'head -n 20 notes.txt' },
    tail: { opts: [['-n N', 'How many lines (10)']], eg: 'tail -n 5 log.txt' },
    find: { opts: [['-name pattern', 'Names to find: * any run, ? one character']], eg: 'find Documents -name "*.ldoc"' },
    grep: { opts: [['-i', 'Ignore upper and lower case'], ['-v', 'The lines that don’t match'], ['-q', 'Print nothing: only the exit status (0 when something matches)'], ['-r', 'Search a folder (the default for a folder)']], eg: 'grep -i toner Documents' },
    mkdir: { opts: [['-p', 'Make the folders above it too']], eg: 'mkdir -p Reports/2026' },
    touch: { opts: [], eg: 'touch todo.txt' },
    cp: { opts: [['-r', 'Copy a folder and everything in it']], eg: 'cp -r Reports Reports-old' },
    mv: { opts: [], eg: 'mv draft.txt Documents' },
    rm: { opts: [['-r', 'Move a folder and everything in it to the Trash']], eg: 'rm -r old-stuff' },
    open: { opts: [], eg: 'open plan.ldoc' },
    help: { opts: [], eg: 'help grep' },
    echo: { opts: [], eg: 'echo "I am in $PWD"' },
    export: { opts: [], eg: 'export REPORTS=~/Documents/Reports' },
    unset: { opts: [], eg: 'unset REPORTS' },
    alias: { opts: [], eg: 'alias ll=\'ls -1\'' },
    unalias: { opts: [], eg: 'unalias ll' },
    sh: { opts: [['$1 $2 …', 'The values given after the file'], ['$# $@ $0', 'How many, all of them, the script’s name'], ['if … then … fi', 'Run when a command succeeds'], ['for x in … do … done', 'Once for each word'], ['while … do … done', 'While a command succeeds']], eg: 'sh tidy.sh Downloads' },
    source: { opts: [], eg: 'source ~/aliases.sh' },
    exit: { opts: [['N', 'The exit status (0: success)']], eg: 'exit 1' },
    shift: { opts: [['N', 'How many to drop (1)']], eg: 'shift 2' },
  };

  function normalize(path) {
    const out = [];
    String(path).split('/').forEach((s) => {
      if (!s || s === '.') return;
      if (s === '..') out.pop(); else out.push(s);
    });
    return '/' + out.join('/');
  }
  const under = (p, base) => p === base || p.startsWith(base === '/' ? '/' : base + '/');
  const dirname = (p) => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
  const basename = (p) => p.split('/').pop() || '/';
  const ext = (n) => (n.includes('.') ? n.split('.').pop().toLowerCase() : '');
  const noop = () => {};

  /**
   * Split a command line into words; quotes group, backslash escapes. Returns null for unsupported shell syntax. The
   * words with *, ? or [ outside quotes are marked in words.globs (by index), to be matched against file names.
   */
  function parse(line) {
    const words = [];
    const globs = [];
    const tildes = [];
    let cur = '';
    let has = false;
    let glob = false;
    let tilde = false;
    let quote = null;
    const end = () => { words.push(cur); globs.push(glob); tildes.push(tilde); cur = ''; has = false; glob = false; tilde = false; };
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote) {
        if (c === quote) quote = null;
        else if (c === '\\' && quote === '"' && i + 1 < line.length) cur += line[++i];
        else cur += c;
        continue;
      }
      if (c === '"' || c === "'") { quote = c; has = true; continue; }
      if (c === '\\' && i + 1 < line.length) { cur += line[++i]; has = true; continue; }
      if (/\s/.test(c)) { if (has) end(); continue; }
      if ('|<>;&`'.includes(c) || (c === '$' && /[({A-Za-z_]/.test(line[i + 1] || ''))) return null;
      if (c === '*' || c === '?' || c === '[') glob = true;
      if (c === '~' && !has) tilde = true;
      cur += c; has = true;
    }
    if (quote) throw new Error('Missing closing quote.');
    if (has) end();
    words.globs = globs;
    words.tildes = tildes;
    return words;
  }

  /**
   * A line as the shell language's tokens: words, each a list of parts with how they were quoted (q: null, '"' or
   * "'"; an escaped character is a part quoted "'", so nothing expands it), and operators: | > >> < ; && || 2> 2>>
   * 2>&1. An unquoted # at the start of a word starts a comment.
   */
  function tokenize(line) {
    const toks = [];
    let word = null;
    let quote = null;
    const add = (t, q) => {
      if (!word) word = [];
      const last = word[word.length - 1];
      if (last && last.q === q) last.t += t; else word.push({ t, q });
    };
    const end = () => { if (word) toks.push({ word }); word = null; };
    const op = (o) => { end(); toks.push({ op: o }); };
    const noSubst = () => new Error('Command substitution ($(…) and `…`) isn’t supported.');

    /** $(( … )): the expression is a part of its own (q 'a'), worked out when the word is. -> the index after )) */
    const arith = (i) => {
      let depth = 0;
      for (let j = i + 3; j < line.length; j++) {
        if (line[j] === '(') depth++;
        else if (line[j] === ')') {
          if (!depth && line[j + 1] === ')') { if (!word) word = []; word.push({ t: line.slice(i + 3, j), q: 'a' }); return j + 1; }
          depth--;
        }
      }
      throw new Error('Missing )) after $((');
    };
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote === "'") { if (c === "'") quote = null; else add(c, "'"); continue; }
      if (quote === '"') {
        if (c === '"') quote = null;
        else if (c === '\\' && i + 1 < line.length && '"\\$`'.includes(line[i + 1])) add(line[++i], "'");
        else if (c === '$' && line[i + 1] === '(' && line[i + 2] === '(') i = arith(i);
        else if (c === '`' || (c === '$' && line[i + 1] === '(')) throw noSubst();
        else add(c, '"');
        continue;
      }
      if (c === "'" || c === '"') { quote = c; add('', c); continue; }
      if (c === '\\') { if (i + 1 < line.length) add(line[++i], "'"); continue; }
      if (/\s/.test(c)) { end(); continue; }
      if (c === '#' && !word) break;
      if (c === '|') { if (line[i + 1] === '|') { i++; op('||'); } else op('|'); continue; }
      if (c === '&') { if (line[i + 1] === '&') { i++; op('&&'); continue; } throw new Error('Running in the background (&) isn’t supported.'); }
      if (c === ';') { op(';'); continue; }
      if (c === '>') {
        /** 2> and 2>> send the errors to a file, 2>&1 to where the output goes. */
        const two = word && word.length === 1 && word[0].q === null && word[0].t === '2';
        if (two) word = null;
        if (two && line[i + 1] === '&' && line[i + 2] === '1') { i += 2; op('2>&1'); continue; }
        if (line[i + 1] === '>') { i++; op(two ? '2>>' : '>>'); } else op(two ? '2>' : '>');
        continue;
      }
      if (c === '<') { op('<'); continue; }
      if (c === '$' && line[i + 1] === '(' && line[i + 2] === '(') { i = arith(i); continue; }
      if (c === '`' || (c === '$' && line[i + 1] === '(')) throw noSubst();
      add(c, null);
    }
    if (quote) throw new Error('Missing closing quote.');
    end();
    return toks;
  }
  const REDIRECT = ['<', '>', '>>', '2>', '2>>'];
  const isAssign = (w) => w[0] && w[0].q === null && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0].t);

  /**
   * The tokens as what runs: a list of { op, stages } (op: how it joins the one before, ';', '&&' or '||'), each
   * stage a command of a pipe: { words, redirs: [{ op, word }] }.
   */
  function structure(toks) {
    const list = [];
    let item = { op: null, stages: [] };
    let stage = null;
    let open = false;
    const newStage = () => { stage = { words: [], redirs: [] }; item.stages.push(stage); open = false; };
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.word) { if (!stage) newStage(); stage.words.push(t.word); continue; }
      if (REDIRECT.includes(t.op)) {
        const next = toks[i + 1];
        if (!next || !next.word) throw new Error('Missing a file name after ' + t.op);
        if (!stage) newStage();
        stage.redirs.push({ op: t.op, word: next.word });
        i++;
        continue;
      }
      if (t.op === '2>&1') { if (!stage) newStage(); stage.redirs.push({ op: t.op }); continue; }
      if (t.op === '|') {
        if (!stage || !stage.words.length) throw new Error('Missing a command before |');
        stage = null;
        open = true;
        continue;
      }
      if (open) throw new Error('Missing a command after |');
      if (!item.stages.length) throw new Error('Missing a command before ' + t.op);
      list.push(item);
      item = { op: t.op, stages: [] };
      stage = null;
    }
    if (open) throw new Error('Missing a command after |');
    if (item.stages.length) list.push(item);
    else if (item.op === '&&' || item.op === '||') throw new Error('Missing a command after ' + item.op);
    return list;
  }

  const KEYWORDS = ['if', 'then', 'elif', 'else', 'fi', 'for', 'in', 'do', 'done', 'while', 'until'];
  const kwOf = (t) => (t && t.word && t.word.length === 1 && t.word[0].q === null && KEYWORDS.includes(t.word[0].t) ? t.word[0].t : null);

  /** A script's tokens, line by line, each line ending in a ; (a line ending in \ goes on to the next). */
  function scriptTokens(text) {
    const toks = [];
    String(text).replace(/\\\r?\n/g, ' ').split(/\r?\n/).forEach((l, n) => {
      let line;
      try { line = tokenize(l); } catch (e) { throw new Error('line ' + (n + 1) + ': ' + e.message); }
      line.forEach((t) => { t.line = n + 1; toks.push(t); });
      toks.push({ op: ';', line: n + 1, nl: true });
    });
    return toks;
  }

  /**
   * A script as blocks: { t: 'cmd', toks } (a command line: pipes, && and || in it), { t: 'if', branches: [{ cond,
   * body }], els }, { t: 'for', name, words (null: $@), body }, { t: 'while', until, cond, body }. Each command line
   * is checked here, so a mistake anywhere stops the script before it starts.
   */
  function parseScript(toks) {
    const err = (i, msg) => { const t = toks[Math.min(i, toks.length - 1)]; return new Error((t && t.line ? 'line ' + t.line + ': ' : '') + msg); };
    const after = (pos, kw) => { if (toks[pos] && toks[pos].op !== ';') throw err(pos, 'Put ; or a new line after ' + kw); return pos; };
    function list(pos, stops) {
      const nodes = [];
      let cur = [];
      const flush = () => {
        if (!cur.length) return;
        try { structure(cur); } catch (e) { throw err(pos - 1, e.message); }
        nodes.push({ t: 'cmd', toks: cur });
        cur = [];
      };
      while (pos < toks.length) {
        const t = toks[pos];
        if (t.op === ';') {
          /** A line ending in &&, || or | goes on to the next. */
          const last = cur[cur.length - 1];
          if (t.nl && last && (last.op === '&&' || last.op === '||' || last.op === '|')) { pos++; continue; }
          flush();
          pos++;
          continue;
        }
        const kw = cur.length ? null : kwOf(t);
        if (kw && stops.includes(kw)) return { nodes, pos, stop: kw };
        if (kw === 'if') { const r = parseIf(pos + 1); nodes.push(r.node); pos = r.pos; continue; }
        if (kw === 'for') { const r = parseFor(pos + 1); nodes.push(r.node); pos = r.pos; continue; }
        if (kw === 'while' || kw === 'until') { const r = parseWhile(pos + 1, kw); nodes.push(r.node); pos = r.pos; continue; }
        if (kw && kw !== 'in') throw err(pos, '“' + kw + '” without what it belongs to');
        cur.push(t);
        pos++;
      }
      flush();
      return { nodes, pos, stop: null };
    }
    function parseIf(pos) {
      const branches = [];
      let els = null;
      for (;;) {
        const c = list(pos, ['then']);
        if (c.stop !== 'then') throw err(c.pos, 'if needs then');
        if (!c.nodes.length) throw err(c.pos, 'if needs a command to test');
        const b = list(c.pos + 1, ['elif', 'else', 'fi']);
        if (!b.stop) throw err(b.pos, 'if needs fi at its end');
        branches.push({ cond: c.nodes, body: b.nodes });
        pos = b.pos + 1;
        if (b.stop === 'elif') continue;
        if (b.stop === 'else') {
          const e = list(pos, ['fi']);
          if (e.stop !== 'fi') throw err(e.pos, 'if needs fi at its end');
          els = e.nodes;
          pos = e.pos + 1;
        }
        break;
      }
      return { node: { t: 'if', branches, els }, pos: after(pos, 'fi') };
    }
    function parseFor(pos) {
      const n = toks[pos];
      const name = n && n.word && n.word.length === 1 && n.word[0].q === null && /^[A-Za-z_][A-Za-z0-9_]*$/.test(n.word[0].t) ? n.word[0].t : null;
      if (!name) throw err(pos, 'for needs a variable name: for f in *.txt; do … done');
      pos++;
      let words = null;
      if (kwOf(toks[pos]) === 'in') { pos++; words = []; while (pos < toks.length && toks[pos].word) words.push(toks[pos++].word); }
      while (toks[pos] && toks[pos].op === ';') pos++;
      if (kwOf(toks[pos]) !== 'do') throw err(pos, 'for needs do');
      const b = list(pos + 1, ['done']);
      if (b.stop !== 'done') throw err(b.pos, 'for needs done at its end');
      return { node: { t: 'for', name, words, body: b.nodes }, pos: after(b.pos + 1, 'done') };
    }
    function parseWhile(pos, kw) {
      const c = list(pos, ['do']);
      if (c.stop !== 'do') throw err(c.pos, kw + ' needs do');
      if (!c.nodes.length) throw err(c.pos, kw + ' needs a command to test');
      const b = list(c.pos + 1, ['done']);
      if (b.stop !== 'done') throw err(b.pos, kw + ' needs done at its end');
      return { node: { t: 'while', until: kw === 'until', cond: c.nodes, body: b.nodes }, pos: after(b.pos + 1, 'done') };
    }
    return list(0, []).nodes;
  }

  /** break, continue and exit leave the blocks they are in. */
  class Flow { constructor(kind, code) { this.kind = kind; this.code = code; } }

  /** A file name pattern: * any run, ? one character, [abc] or [a-z] one of them, [!abc] none of them. */
  function nameRe(pattern) {
    let re = '';
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i];
      if (c === '*') re += '.*';
      else if (c === '?') re += '.';
      else if (c === '[' && pattern.indexOf(']', i + 2) > i) {
        const j = pattern.indexOf(']', i + 2);
        let set = pattern.slice(i + 1, j);
        const neg = set[0] === '!' || set[0] === '^';
        if (neg) set = set.slice(1);
        re += '[' + (neg ? '^' : '') + set.replace(/[\\\]^]/g, '\\$&') + ']';
        i = j;
      } else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp('^' + re + '$', 'i');
  }
  function flags(args, allowed) {
    const f = {};
    const rest = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--') { rest.push(...args.slice(i + 1)); break; }
      if (a === '-name' && allowed.includes('name')) {
        f.name = args[++i];
        if (f.name == null) throw new Error('-name needs a pattern');
        continue;
      }
      if (/^-[A-Za-z]+$/.test(a)) {
        for (const ch of a.slice(1)) {
          if (!allowed.includes(ch)) throw new Error('Unknown option -' + ch);
          if (ch === 'n') { const v = args[++i]; if (!/^\d+$/.test(v || '')) throw new Error('-n needs a number'); f.n = +v; } else f[ch] = true;
        }
      } else if (a === '-name' && allowed.includes('name')) {
        f.name = args[++i];
        if (f.name == null) throw new Error('-name needs a pattern');
      } else rest.push(a);
    }
    return { f, rest };
  }
  function globRe(pattern) {
    return new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
  }

  /** Web addresses in a line of output: http(s) up to a space, without a closing bracket or full stop after it. */
  const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');

  /** A line's text, with each web address in it a link (span.term-link) that Ctrl+click (Cmd+click on a Mac) opens. */
  function linkify(d, text) {
    let at = 0;
    let m;
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(text))) {
      let url = m[0].replace(/[.,;:!?]+$/, '');
      while (/[)\]}]$/.test(url) && (url.split(/[([{]/).length < url.split(/[)\]}]/).length)) url = url.slice(0, -1);
      if (m.index > at) d.appendChild(document.createTextNode(text.slice(at, m.index)));
      const a = document.createElement('span');
      a.className = 'term-link';
      a.dataset.url = url;
      a.title = 'Follow link (' + (MAC ? 'Cmd' : 'Ctrl') + ' + click)';
      a.textContent = url;
      d.appendChild(a);
      at = m.index + url.length;
      URL_RE.lastIndex = at;
    }
    if (at < text.length) d.appendChild(document.createTextNode(text.slice(at)));
  }

  function create(o) {
    const OS = o.OS;
    const out = o.out;

    /** Ctrl+click (Cmd+click on a Mac) on a web address opens it in the LiteOS Browser, as in a desktop terminal. */
    out.addEventListener('click', (e) => {
      const link = e.target.closest && e.target.closest('.term-link');
      if (!link || !(MAC ? e.metaKey : e.ctrlKey)) return;
      e.preventDefault();
      const open = (OS && OS.open) || (window.LiteOS && window.LiteOS.open);
      if (open) open('browser', { url: link.dataset.url, newTab: '1' });
    });
    const input = o.input;
    const scroller = o.scroller || out;
    const extra = o.extra || {};
    const changed = o.changed || noop;
    const removed = o.removed || noop;
    const moved = o.moved || noop;
    const maxLog = () => (o.maxLog ? o.maxLog() : MAX_LOG);
    let cwd = null;
    let lastRoot = null;
    let busy = false;
    let cancelled = false;
    let stopNow = null;
    let printed = 0;
    const history = o.history || [];
    let histAt = history.length;

    /**
     * The language's state: variables and aliases (this shell's own, not shared between tabs), the last exit
     * status, and, while a command of a pipe or a redirection runs, where its lines go (sink, errSink: arrays) and
     * what it reads (stdin: lines, or null when nothing was handed to it).
     */
    const vars = Object.assign({}, o.env || {});
    const aliases = {};
    let status = 0;
    let sink = null;
    let errSink = null;
    let stdin = null;

    /** Scripts: their values ($1…, $0), how deep in scripts and loops this is. */
    let posArgs = [];
    let arg0 = 'liteos';
    let scriptDepth = 0;
    let loopDepth = 0;

    function root() {
      const r = o.root();
      if (r !== lastRoot) { lastRoot = r; cwd = r; renderPrompt(); }
      return r;
    }
    function renderPrompt() {
      const r = lastRoot;
      if (!r) { o.prompt.textContent = '$'; return; }
      const rel = cwd === r ? '' : cwd.slice(r === '/' ? 1 : r.length + 1);
      const label = o.rootLabel ? o.rootLabel(r) : r === '/' ? 'My Drive' : basename(r);
      o.prompt.textContent = (o.promptLabel ? o.promptLabel(cwd) : label + (rel ? '/' + rel : '')) + ' $';
      if (o.onCwd) o.onCwd(cwd);
    }

    /** A line in the log; once a command is stopped (Ctrl+C) what it still prints is dropped, unless forced. */
    function print(text, cls, force) {
      if (cancelled && !force) return;

      /** Inside a pipe or a redirection: errors to errSink when there is one; output (not the dimmed notes) to sink. */
      const to = force ? null : cls === 'err' ? errSink : cls === 'sys' ? null : sink;
      if (to) { if (to.length < MAX_PIPE) to.push(String(text)); else to.over = true; return; }
      if (printed === MAX_LINES && !force) {
        printed++;
        const d = document.createElement('div');
        d.className = 'term-line sys';
        d.textContent = '… output cut at ' + MAX_LINES.toLocaleString() + ' lines';
        out.appendChild(d);
        return;
      }
      if (printed > MAX_LINES && !force) return;
      printed++;
      const d = document.createElement('div');
      d.className = 'term-line' + (cls ? ' ' + cls : '');
      linkify(d, String(text));
      out.appendChild(d);
      const keep = maxLog();
      while (out.childNodes.length > keep) out.firstChild.remove();
      scroll();
      return d;
    }

    /** A line as it was typed: the prompt in its own colour (span.term-ps), then the command. */
    function echo(rest) {
      const ps = o.prompt.textContent || '$';
      const d = print(ps + ' ' + rest, 'cmd', true);
      if (!d || typeof document.createTextNode !== 'function') return;
      d.textContent = '';
      const s = document.createElement('span');
      s.className = 'term-ps' + (o.prompt.dataset && o.prompt.dataset.tone ? ' ' + o.prompt.dataset.tone : '');
      s.textContent = ps;
      d.appendChild(s);
      d.appendChild(document.createTextNode(' ' + rest));
    }

    /** How many characters fit across the log (80 where it can't be measured). */
    function columns() {
      try {
        const w = out.clientWidth;
        const c = document.createElement('canvas').getContext('2d');
        c.font = getComputedStyle(out).font;
        const cw = c.measureText('0000000000').width / 10;
        return w > 0 && cw > 0 ? Math.max(20, Math.floor(w / cw)) : 80;
      } catch (e) { return 80; }
    }

    /**
     * A listing as ls lays it out: names in columns across the width, filled top to bottom, two spaces apart, folders
     * and files each in their colour; one a line with -1 (or when a name is wider than the window).
     */
    function grid(entries, oneEach) {
      const cls = (e) => (e.type === 'dir' ? 'dir' : 'file');
      const widest = entries.reduce((m, e) => Math.max(m, e.name.length), 0) + 2;
      const across = oneEach || sink ? 1 : Math.max(1, Math.floor((columns() + 2) / widest));
      if (across === 1) { entries.forEach((e) => print(e.name, cls(e))); return; }
      const rows = Math.ceil(entries.length / across);
      const cols = Math.ceil(entries.length / rows);
      for (let r = 0; r < rows; r++) {
        const line = [];
        for (let c = 0; c < cols; c++) { const e = entries[c * rows + r]; if (e) line.push(e); }
        const d = print(line.map((e, i) => (i < line.length - 1 ? e.name.padEnd(widest) : e.name)).join(''), '');
        if (!d || typeof document.createTextNode !== 'function') continue;
        d.textContent = '';
        line.forEach((e, i) => {
          const s = document.createElement('span');
          s.className = cls(e);
          s.textContent = e.name;
          d.appendChild(s);
          if (i < line.length - 1) d.appendChild(document.createTextNode(' '.repeat(widest - e.name.length)));
        });
      }
    }
    function names(entries) {
      const d = print(entries.map((e) => e.name).join('   '), '', true);
      if (!d || typeof document.createTextNode !== 'function') return;
      d.textContent = '';
      entries.forEach((e, i) => {
        if (i) d.appendChild(document.createTextNode('   '));
        const s = document.createElement('span');
        s.className = e.type === 'dir' ? 'dir' : 'file';
        s.textContent = e.name;
        d.appendChild(s);
      });
    }

    /**
     * Output follows the end of the log while the reader is at the end. Scrolled up to read, nothing moves until they
     * scroll back down or press Enter.
     */
    let following = true;
    scroller.addEventListener('scroll', () => { following = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 32; }, { passive: true });
    function scroll() { if (following) scroller.scrollTop = scroller.scrollHeight; }
    function follow() { following = true; scroller.scrollTop = scroller.scrollHeight; }

    function resolve(arg) {
      const r = root();
      const p = normalize(String(arg).startsWith('/') ? r + '/' + arg : cwd + '/' + arg);
      if (!under(p, r)) throw new Error((o.outside || 'That’s outside the project folder: ') + arg);
      return p;
    }
    function shown(p) {
      const r = lastRoot;
      if (p === cwd) return '.';
      if (under(p, cwd) && cwd !== '/') return p.slice(cwd.length + 1);
      if (cwd === '/') return p.slice(1);
      return p === r ? '/' : p.slice(r === '/' ? 0 : r.length);
    }

    /** A path's entry, or null when it isn't there; an error marked keep (refused, not missing) is said as it is. */
    async function stat(p) { try { return await OS.fs.stat(p); } catch (e) { if (e && e.keep) throw e; return null; } }
    async function need(p, type) {
      const s = await stat(p);
      if (!s) throw new Error('No such file or folder: ' + shown(p));
      if (type && s.type !== type) throw new Error(type === 'dir' ? 'Not a folder: ' + shown(p) : 'Is a folder: ' + shown(p));
      return s;
    }
    async function readText(p) {
      const e = await need(p, 'file');
      if (BINARY.includes(ext(e.name))) throw new Error('Not a text file: ' + shown(p));
      const r = await OS.fs.read(p, { track: false });
      return String(r.content == null ? '' : r.content);
    }
    async function walk(dir, fn) {
      let seen = 0;
      async function go(d, depth) {
        let list;
        try { list = await OS.fs.list(d); } catch (e) { return; }
        for (const e of list) {
          if (cancelled || ++seen > MAX_WALK) return;
          if ((await fn(e, depth)) === false) return;
          if (e.type === 'dir') await go(e.path, depth + 1);
        }
      }
      await go(dir, 0);
      if (seen > MAX_WALK) print('… stopped after ' + MAX_WALK.toLocaleString() + ' items', 'sys');
    }
    function lines(text) { const l = text.split(/\r?\n/); if (l.length && l[l.length - 1] === '') l.pop(); return l; }

    const commands = {
      help(args) {
        if (args && args.length) { args.forEach((a, i) => { if (i) print(''); usage(a); }); return; }
        helpList().forEach(([c, d]) => print(c.padEnd(30) + d));
        print('Pipes (|), redirection (> >> < 2>), ; && ||, quotes, $VARIABLES and aliases work as in a Unix shell.', 'sys');
        print('Type a command with --help (or help and its name) to see its options.', 'sys');
      },
      pwd() { print(cwd); },
      clear() { if (sink) return; out.innerHTML = ''; printed = 0; },
      async ls(args) {
        const one = args.includes('-1');
        const { f, rest } = flags(args.filter((a) => a !== '-1'), 'la');
        const targets = rest.length ? rest : ['.'];
        const files = [];
        for (const t of targets) {
          const p = resolve(t);
          const s = await need(p);
          if (s.type !== 'dir') files.push({ name: shown(p), type: 'file' });
        }
        if (files.length) grid(files, one);
        for (const t of targets) {
          const p = resolve(t);
          if ((await need(p)).type !== 'dir') continue;
          if (targets.length > 1) print(shown(p) + ':', 'sys');

          /** Names starting with a dot (LiteOS's own .apps) only with -a, as ls does. */
          const list = (await OS.fs.list(p)).filter((e) => f.a || e.name[0] !== '.');
          if (!list.length) print('(empty)', 'sys');
          grid(list, one);
        }
      },
      async cd(args) {
        if (args.length > 1) throw new Error('cd takes one folder');
        const back = args[0] === '-';
        if (back && !vars.OLDPWD) throw new Error('There’s no folder before this one yet');
        const p = back ? resolve(vars.OLDPWD) : args.length ? resolve(args[0]) : (o.home ? o.home() : root());
        await need(p, 'dir');
        if (p !== cwd) vars.OLDPWD = rel(cwd);
        cwd = p;
        renderPrompt();
        if (back) print(rel(cwd));
      },
      async tree(args) {
        const p = resolve(args[0] || '.');
        await need(p, 'dir');
        print(shown(p), 'dir');
        await walk(p, (e, depth) => { print('  '.repeat(depth + 1) + e.name, e.type === 'dir' ? 'dir' : 'file'); });
      },
      async cat(args) {
        if (!args.length && stdin) { stdin.forEach((l) => print(l)); return; }
        if (!args.length) throw new Error('cat needs a file');
        for (const a of args) lines(await readText(resolve(a))).forEach((l) => print(l));
      },
      async head(args) {
        const { f, rest } = flags(args, 'n');
        if (!rest.length && stdin) { stdin.slice(0, f.n || 10).forEach((l) => print(l)); return; }
        if (rest.length !== 1) throw new Error('head needs one file');
        lines(await readText(resolve(rest[0]))).slice(0, f.n || 10).forEach((l) => print(l));
      },
      async tail(args) {
        const { f, rest } = flags(args, 'n');
        if (!rest.length && stdin) { stdin.slice(-(f.n || 10)).forEach((l) => print(l)); return; }
        if (rest.length !== 1) throw new Error('tail needs one file');
        lines(await readText(resolve(rest[0]))).slice(-(f.n || 10)).forEach((l) => print(l));
      },
      async find(args) {
        const { f, rest } = flags(args, ['name']);
        let start = '.';
        let pattern = f.name;
        if (rest.length > 2) throw new Error('find takes a folder and a name pattern');
        if (rest.length === 2) { start = rest[0]; pattern = rest[1]; } else if (rest.length === 1) {
          if (pattern || /[*?]/.test(rest[0])) { if (pattern) start = rest[0]; else pattern = rest[0]; } else start = rest[0];
        }
        const p = resolve(start);
        await need(p, 'dir');
        const re = pattern ? globRe(pattern) : null;
        let n = 0;
        await walk(p, (e) => { if (!re || re.test(e.name)) { n++; print(shown(e.path), e.type === 'dir' ? 'dir' : 'file'); } });
        if (!n) print('Nothing found.', 'sys');
        return n > 0;
      },
      async grep(args) {
        const { f, rest } = flags(args, 'inrvq');
        if (!rest.length || rest.length > 2) throw new Error('grep needs a pattern and, optionally, a path');
        let re;
        try { re = new RegExp(rest[0], f.i ? 'i' : ''); } catch (e) { throw new Error('Not a valid pattern: ' + e.message); }

        /** With only a pattern, the lines handed to it (ls | grep txt); exit status 1 when none match, as grep. */
        if (rest.length === 1 && stdin) { const hit = stdin.filter((l) => re.test(l) !== !!f.v); if (!f.q) hit.forEach((l) => print(l)); return hit.length > 0; }
        const p = resolve(rest[1] || '.');
        const s = await need(p);
        let hits = 0;
        const scan = async (entry) => {
          if (entry.type !== 'file' || BINARY.includes(ext(entry.name)) || (entry.size || 0) > MAX_GREP_FILE) return;
          let text;
          try { text = String((await OS.fs.read(entry.path, { track: false })).content || ''); } catch (e) { return; }
          lines(text).forEach((l, i) => {
            if (re.test(l) !== !!f.v) { hits++; if (!f.q) print(shown(entry.path) + ':' + (i + 1) + ': ' + (l.length > 400 ? l.slice(0, 400) + '…' : l)); }
          });
        };
        if (s.type === 'dir') await walk(p, scan); else await scan(s);
        if (!hits && !f.q) print('No matches.', 'sys');
        return hits > 0;
      },
      async mkdir(args) {
        const { f, rest } = flags(args, 'p');
        if (!rest.length) throw new Error('mkdir needs a folder name');
        for (const a of rest) {
          const p = resolve(a);
          if (f.p) {
            const r = root();
            const parts = p.slice(r === '/' ? 1 : r.length + 1).split('/').filter(Boolean);
            let cur = r;
            for (const part of parts) {
              cur = cur === '/' ? '/' + part : cur + '/' + part;
              const s = await stat(cur);
              if (!s) { await OS.fs.mkdir(cur); changed(dirname(cur)); }
              else if (s.type !== 'dir') throw new Error('Not a folder: ' + shown(cur));
            }
          } else {
            if (await stat(p)) throw new Error('Already exists: ' + shown(p));
            await need(dirname(p), 'dir');
            await OS.fs.mkdir(p);
          }
          changed(dirname(p));
        }
      },
      async touch(args) {
        if (!args.length) throw new Error('touch needs a file name');
        for (const a of args) {
          const p = resolve(a);
          if (await stat(p)) continue;
          await need(dirname(p), 'dir');
          await OS.fs.write(p, '', { overwrite: false });
          changed(dirname(p));
        }
      },
      cp(args) { return transfer(true, args); },
      mv(args) { return transfer(false, args); },
      async rm(args) {
        const { f, rest } = flags(args, 'rf');
        if (!rest.length) throw new Error('rm needs a path');
        const paths = rest.map(resolve);
        const r = root();
        let hasDir = false;
        for (const p of paths) {
          if (p === r) throw new Error(r === '/' ? 'You can’t remove your whole drive.' : 'You can’t remove the project folder.');
          const s = await need(p);
          if (s.type === 'dir') { if (!f.r) throw new Error('Is a folder (use rm -r): ' + shown(p)); hasDir = true; }
        }
        if (hasDir || paths.length > 1) {
          const ok = await (o.confirm ? o.confirm({
            title: 'Move to Trash?',
            message: (paths.length === 1 ? '“' + basename(paths[0]) + '” and everything in it' : paths.length + ' items') + ' will be moved to the Trash.',
            okLabel: 'Move to Trash', danger: true,
          }) : true);
          if (!ok) { print('Cancelled.', 'sys'); return; }
        }
        await OS.fs.remove(paths);
        removed(paths);
        [...new Set(paths.map(dirname))].forEach(changed);
        print('Moved ' + (paths.length === 1 ? shown(paths[0]) : paths.length + ' items') + ' to the Trash.', 'sys');
      },

      /** -n is accepted and changes nothing: the log holds whole lines. */
      echo(args) { print((args[0] === '-n' ? args.slice(1) : args).join(' ')); },
      export(args) {
        if (!args.length) { varsNow(); Object.keys(vars).filter((k) => k !== '?').sort().forEach((k) => print(k + '=' + vars[k])); return; }
        args.forEach((a) => {
          const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:=([\s\S]*))?$/.exec(a);
          if (!m) throw new Error('Not a valid name: ' + a);
          if (m[2] != null) vars[m[1]] = m[2]; else if (!hasOwn(vars, m[1])) vars[m[1]] = '';
        });
      },
      unset(args) {
        if (!args.length) throw new Error('unset needs a name');
        args.forEach((a) => { if (a === 'HOME' || a === 'PWD') throw new Error(a + ' is the shell’s own'); delete vars[a]; });
      },
      alias(args) {
        const show = (n) => print('alias ' + n + "='" + aliases[n] + "'");
        if (!args.length) { Object.keys(aliases).sort().forEach(show); return; }
        for (const a of args) {
          const eq = a.indexOf('=');
          if (eq < 0) { if (!hasOwn(aliases, a)) throw new Error('No such alias: ' + a); show(a); continue; }
          const n = a.slice(0, eq);
          if (!/^[A-Za-z0-9_.-]+$/.test(n)) throw new Error('Not a valid alias name: ' + n);
          aliases[n] = a.slice(eq + 1);
        }
      },
      unalias(args) {
        if (!args.length) throw new Error('unalias needs a name');
        args.forEach((a) => { if (!hasOwn(aliases, a)) throw new Error('No such alias: ' + a); delete aliases[a]; });
      },
      async open(args) {
        if (!o.open) throw new Error('can’t open files here');
        if (args.length !== 1) throw new Error('open needs one file');
        const p = resolve(args[0]);
        await need(p, 'file');
        await o.open(p);
      },
    };

    if (window.LOS_shellMore) {
      Object.assign(commands, window.LOS_shellMore.commands({
        OS, print, resolve, shown, rel, need, stat, readText, walk, lines, flags, changed, removed, basename, dirname,
        commands, extra, vars, aliases, history, varsNow, confirm: o.confirm,
        get stdin() { return stdin; },
        get cancelled() { return cancelled; },
      }));
    }

    async function transfer(copy, args) {
      const { f, rest } = flags(args, copy ? 'r' : '');
      if (rest.length < 2) throw new Error((copy ? 'cp' : 'mv') + ' needs a source and a destination');
      const r = root();
      const srcs = rest.slice(0, -1).map(resolve);
      const dest = resolve(rest[rest.length - 1]);
      for (const s of srcs) {
        if (s === r) throw new Error('You can’t ' + (copy ? 'copy' : 'move') + (r === '/' ? ' your whole drive.' : ' the project folder.'));
        const st = await need(s);
        if (copy && st.type === 'dir' && !f.r) throw new Error('Is a folder (use cp -r): ' + shown(s));
      }
      const ds = await stat(dest);
      const act = copy ? OS.fs.copy : OS.fs.move;
      if (ds && ds.type === 'dir') {
        await act(srcs, dest);
      } else if (ds) {
        throw new Error('Already exists: ' + shown(dest));
      } else {
        if (srcs.length > 1) throw new Error('Not a folder: ' + shown(dest));
        const src = srcs[0];
        const parent = dirname(dest);
        await need(parent, 'dir');
        const name = basename(dest);
        if (!copy && dirname(src) === parent) await OS.fs.rename(src, name);
        else {
          const res = await act([src], parent);
          const entry = Array.isArray(res) ? res[0] : null;
          const landed = entry && entry.path ? entry.path : parent === '/' ? '/' + basename(src) : parent + '/' + basename(src);
          if (basename(landed) !== name) await OS.fs.rename(landed, name);
        }
      }
      if (!copy) moved(srcs, ds && ds.type === 'dir' ? dest : null, ds ? null : dest);
      [...new Set(srcs.map(dirname).concat(ds && ds.type === 'dir' ? dest : dirname(dest)))].forEach(changed);
    }

    /**
     * Patterns in the words: the last part of a path matched against that folder's names (Desk* -> Desktop), sorted;
     * one that matches nothing stays as typed. Left alone: find's -name pattern and grep's regular expression, which
     * those commands match themselves.
     */
    async function expand(words) {
      const out = [words[0]];
      const skip = new Set();
      words.forEach((w, i) => { if (w === '-name') skip.add(i + 1); });
      if (words[0] === 'grep') { const k = words.findIndex((w, i) => i > 0 && !w.startsWith('-')); if (k > 0) skip.add(k); }
      for (let i = 1; i < words.length; i++) {
        let w = words[i];
        if (words.tildes && words.tildes[i] && o.tilde) w = o.tilde(w);
        if (!words.globs || !words.globs[i] || skip.has(i)) { out.push(w); continue; }
        const slash = w.lastIndexOf('/');
        const dirPart = slash >= 0 ? w.slice(0, slash + 1) : '';
        const pat = slash >= 0 ? w.slice(slash + 1) : w;
        if (/[*?[]/.test(dirPart) || !pat) { out.push(w); continue; }
        let list = [];
        try { list = await OS.fs.list(resolve(dirPart || '.')); } catch (e) { list = []; }
        const re = nameRe(pat);
        const hits = list.filter((e) => re.test(e.name) && (pat[0] === '.' || e.name[0] !== '.')).map((e) => dirPart + e.name).sort((a, b) => a.localeCompare(b));
        if (hits.length) out.push(...hits); else out.push(w);
      }
      return out;
    }
    const hasOwn = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
    function helpList() {
      const more = window.LOS_shellMore ? window.LOS_shellMore.HELP : [];
      const list = HELP.slice(0, -1).concat(more, HELP.slice(-1)).map(([c, d]) => [c, (o.helpText && o.helpText[c]) || d]).filter((h) => h[0] !== 'open <file>' || o.open);
      Object.keys(extra).forEach((k) => { if (extra[k].help) list.push(extra[k].help); });
      return list;
    }
    function usage(name) {
      const h = helpList().find(([c]) => c.split(' ')[0] === name);
      if (!h) { print(name + ': no such command. Type help for the list.', 'err'); return; }
      print('Usage: ' + h[0]);
      print(h[1] + '.', 'sys');
      const more = OPTIONS[name] || (window.LOS_shellMore && window.LOS_shellMore.OPTIONS[name]);
      if (more && more.opts.length) { print('Options:'); more.opts.forEach(([f, d]) => print('  ' + f.padEnd(16) + d)); }
      if (more && more.eg) print('Example: ' + more.eg, 'sys');
    }
    const shell = {};

    /** A path as the user sees it, from the root (in Code, the project folder is /). */
    function rel(p) {
      const r = lastRoot;
      if (!p) return '/';
      return !r || r === '/' ? p : p === r ? '/' : p.slice(r.length);
    }

    /** HOME and PWD are always the shell's own. */
    function varsNow() {
      vars.HOME = rel(o.home ? o.home() : lastRoot);
      vars.PWD = rel(cwd);
    }

    /** $NAME, ${NAME}, $?, a script's $1 … $9 (${10}), $#, $@, $* and $0 in a word's text; an unknown name is empty. */
    const subst = (t) => t.replace(/\$(\?|#|@|\*|[0-9]|[A-Za-z_][A-Za-z0-9_]*|\{(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+|#)\})/g, (m, n) => {
      const k = n.replace(/^\{|\}$/g, '');
      if (k === '?') return String(status);
      if (k === '#') return String(posArgs.length);
      if (k === '@' || k === '*') return posArgs.join(' ');
      if (/^[0-9]+$/.test(k)) return k === '0' ? arg0 : posArgs[+k - 1] || '';
      return hasOwn(vars, k) ? String(vars[k]) : '';
    });

    /**
     * $(( … )): whole numbers with + - * / % (division rounds toward 0), < <= > >= == != (1 or 0), && || !, brackets,
     * $NAME or a bare name (an unset or empty one is 0).
     */
    function arithmetic(expr) {
      const src = subst(expr);
      const T = [];
      const re = /\s*(?:(\d+)|([A-Za-z_][A-Za-z0-9_]*)|(<=|>=|==|!=|&&|\|\||[-+*\/%()<>!]))/y;
      const bad = () => new Error('Not arithmetic: $((' + expr + '))');
      let at = 0;
      while (at < src.length && !/^\s*$/.test(src.slice(at))) {
        re.lastIndex = at;
        const m = re.exec(src);
        if (!m) throw bad();
        at = re.lastIndex;
        if (m[1]) T.push({ n: +m[1] });
        else if (m[2]) {
          const raw = hasOwn(vars, m[2]) ? String(vars[m[2]]).trim() : '';
          const v = raw === '' ? 0 : Number(raw);
          if (!Number.isFinite(v)) throw new Error(m[2] + ' isn’t a number: ' + raw);
          T.push({ n: Math.trunc(v) });
        } else T.push({ o: m[3] });
      }
      let k = 0;
      const peek = () => T[k] && T[k].o;
      const level = (next, ops, fn) => () => {
        let v = next();
        while (ops.includes(peek())) { const o = T[k++].o; v = fn(o, v, next()); }
        return v;
      };
      let or = null;
      const prim = () => {
        const t = T[k++];
        if (!t) throw bad();
        if (t.n != null) return t.n;
        if (t.o === '(') { const v = or(); if (peek() !== ')') throw bad(); k++; return v; }
        if (t.o === '-') return -prim();
        if (t.o === '+') return prim();
        if (t.o === '!') return prim() ? 0 : 1;
        throw bad();
      };
      const mul = level(prim, ['*', '/', '%'], (o, a, b) => {
        if (o !== '*' && b === 0) throw new Error('Division by 0 in $((' + expr + '))');
        return o === '*' ? a * b : o === '/' ? Math.trunc(a / b) : a % b;
      });
      const sum = level(mul, ['+', '-'], (o, a, b) => (o === '+' ? a + b : a - b));
      const cmp = level(sum, ['<', '<=', '>', '>='], (o, a, b) => +(o === '<' ? a < b : o === '<=' ? a <= b : o === '>' ? a > b : a >= b));
      const eq = level(cmp, ['==', '!='], (o, a, b) => +(o === '==' ? a === b : a !== b));
      const and = level(eq, ['&&'], (o, a, b) => +(!!a && !!b));
      or = level(and, ['||'], (o, a, b) => +(!!a || !!b));
      const v = or();
      if (k < T.length) throw bad();
      return v;
    }

    /** A word's words: "$@" (or $@, $*) alone is each of the script's values; any other word is one. */
    function wordsOf(parts) {
      if (parts.length === 1 && parts[0].q !== "'" && /^\$[@*]$/.test(parts[0].t)) return posArgs.map((a) => ({ text: a, glob: false, tilde: false }));
      return [wordOf(parts)];
    }

    /** A word's text with its variables in, and whether it is a pattern (*, ? or [ unquoted) or starts with ~. */
    function wordOf(parts) {
      let text = '';
      let glob = false;
      parts.forEach((p) => {
        if (p.q === "'") { text += p.t; return; }
        if (p.q === 'a') { text += String(arithmetic(p.t)); return; }
        if (!p.q && /[*?[]/.test(p.t)) glob = true;
        text += subst(p.t);
      });
      return { text, glob, tilde: !!parts[0] && parts[0].q === null && parts[0].t[0] === '~' };
    }

    /** Aliases: a command's first word, plain as typed, becomes the alias's own words (an alias inside itself stays). */
    function applyAliases(toks, seen) {
      const res = [];
      let start = true;
      toks.forEach((t) => {
        const n = t.word && t.word.length === 1 && t.word[0].q === null ? t.word[0].t : null;
        if (start && n && hasOwn(aliases, n) && !(seen && seen.has(n))) {
          res.push(...applyAliases(tokenize(aliases[n]), new Set([...(seen || []), n])));
          start = false;
          return;
        }
        res.push(t);
        start = !!t.op && !REDIRECT.includes(t.op) && t.op !== '2>&1';
      });
      return res;
    }

    /** One command with the lines handed to it (input) and where its output (outBuf) and errors (errBuf) go. */
    async function runWords(words0, input, outBuf, errBuf) {
      const before = [sink, errSink, stdin];
      before.busy = busy;
      before.stopNow = stopNow;
      sink = outBuf;
      errSink = errBuf;
      stdin = input;
      try {
        let words;
        try { words = await expand(words0); } catch (e) { print(e.message, 'err'); return 1; }
        const [name, ...args] = words;
        const fn = hasOwn(extra, name) ? (a) => extra[name].fn(a, shell) : hasOwn(commands, name) ? commands[name] : null;
        if (fn && (args.includes('--help') || (args.length === 1 && args[0] === '-h'))) { usage(name); return 0; }
        if (!fn) { print(name + ': command not found. Type help for the list.', 'err'); return 127; }
        busy = true;

        /** Ctrl+C ends the wait at once; what the command still does in the background prints nothing. */
        const stop = new Promise((res) => { stopNow = res; });
        try {
          const r = await Promise.race([Promise.resolve().then(() => fn(args)), stop]);

          /** A command's exit status: a number it gives back, 1 for false, else 0. */
          return cancelled ? 130 : typeof r === 'number' ? r : r === false ? 1 : 0;
        } catch (e) {
          if (e instanceof Flow) throw e;
          print(name + ': ' + (e && e.message ? e.message : String(e)), 'err');
          return 1;
        }
      } finally {
        /** A script runs commands inside a command (sh): the outer one is still running when an inner one ends. */
        busy = before.busy;
        stopNow = before.stopNow;
        [sink, errSink, stdin] = before;
      }
    }

    /** What a redirection collected, written to its file (> replaces, >> adds to the end; /dev/null keeps nothing). */
    async function writeOut(t, buf) {
      if (t.path === '/dev/null') return;
      const p = resolve(t.path);
      const s = await stat(p);
      if (s && s.type === 'dir') throw new Error('Is a folder: ' + shown(p));
      if (!s) await need(dirname(p), 'dir');
      let text = buf.length ? buf.join('\n') + '\n' : '';
      if (t.append && s) { const had = await readText(p); text = (had && !had.endsWith('\n') ? had + '\n' : had) + text; }
      await OS.fs.write(p, text);
      changed(dirname(p));
      if (buf.over) print('… only the first ' + MAX_PIPE.toLocaleString() + ' lines went to ' + shown(p), 'sys');
    }

    /** One command of a pipe: its NAME=value words, its redirections, then the command. -> { code, out } */
    async function runStage(stage, input, piped) {
      const capture = piped ? [] : null;
      try {
        varsNow();
        let k = 0;
        for (; k < stage.words.length && isAssign(stage.words[k]); k++) {
          const t = wordOf(stage.words[k]).text;
          const eq = t.indexOf('=');
          const n = t.slice(0, eq);
          if (n === 'HOME' || n === 'PWD') throw new Error(n + ' is the shell’s own');
          vars[n] = t.slice(eq + 1);
        }
        const w = stage.words.slice(k).flatMap(wordsOf);
        let from = input;
        let outFile = null;
        let errFile = null;
        let errToOut = false;
        for (const rd of stage.redirs) {
          if (rd.op === '2>&1') { errToOut = true; continue; }
          const tw = wordOf(rd.word);
          const target = tw.tilde && o.tilde ? o.tilde(tw.text) : tw.text;
          if (rd.op === '<') from = target === '/dev/null' ? [] : lines(await readText(resolve(target)));
          else if (rd.op === '>' || rd.op === '>>') outFile = { path: target, append: rd.op === '>>' };
          else errFile = { path: target, append: rd.op === '2>>' };
        }
        const outBuf = outFile ? [] : capture;
        const errBuf = errFile ? [] : errToOut ? outBuf : null;
        let code = 0;
        if (w.length) {
          const words = w.map((x) => x.text);
          words.globs = w.map((x) => x.glob);
          words.tildes = w.map((x) => x.tilde);
          code = await runWords(words, from, outBuf, errBuf);
        }
        if (outFile) await writeOut(outFile, outBuf);
        if (errFile) await writeOut(errFile, errBuf);
        if (capture && capture.over) print('… only the first ' + MAX_PIPE.toLocaleString() + ' lines went through the pipe', 'sys');
        return { code, out: capture };
      } catch (e) {
        if (e instanceof Flow) throw e;
        print(e && e.message ? e.message : String(e), 'err');
        return { code: 1, out: capture };
      }
    }

    /** A pipe: each command in turn, handed the lines the one before printed. -> the last one's exit status */
    async function runPipeline(stages) {
      let input = null;
      let code = 0;
      for (let i = 0; i < stages.length; i++) {
        if (cancelled) return 130;
        const r = await runStage(stages[i], input, i < stages.length - 1);
        code = r.code;
        input = r.out;
      }
      return code;
    }

    /** A line or script is running: Ctrl+C stops it, between commands too. */
    let running = false;

    /**
     * While a line runs, its prompt is hidden and Enter doesn't start another (what's typed waits in the line), as in
     * a terminal on a desktop. A command that reads the line itself (python's prompt) shows its own prompt.
     */
    let hint = null;

    /**
     * Marks a line as running or not. While it runs the prompt is taken out of the line altogether, so the caret of
     * what's typed meanwhile sits at the start, not after an empty gap.
     */
    function setRunning(on) {
      running = on;
      if (o.prompt) o.prompt.style.display = on ? 'none' : '';
      if (on) { if (hint === null) hint = input.placeholder; input.placeholder = ''; } else if (hint !== null) { input.placeholder = hint; hint = null; }
      spinner(on);
    }

    /**
     * While a line runs, a spinner takes the prompt's place: a square of braille dots with one missing, the gap going
     * round like a snake chasing its tail. It shows only after a moment, so a quick command doesn't flicker, hides
     * while a command shows its own prompt (python's >>>), and stands still for reduced motion.
     */
    const SPIN = ['⣷', '⣯', '⣟', '⡿', '⢿', '⣻', '⣽', '⣾'];
    let spinEl = null;
    let spinTimer = 0;
    let spinDelay = 0;
    function spinner(on) {
      clearTimeout(spinDelay);
      clearInterval(spinTimer);
      if (spinEl) spinEl.hidden = true;
      if (!on || !o.prompt || !o.prompt.parentNode) return;
      spinDelay = setTimeout(() => {
        if (!running) return;
        if (!spinEl) {
          spinEl = document.createElement('span');
          spinEl.className = 'term-spin';
          spinEl.setAttribute('aria-hidden', 'true');
          spinEl.style.cssText = 'color: var(--muted); user-select: none; flex: none;';
          o.prompt.parentNode.insertBefore(spinEl, o.prompt);
        }
        const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        let i = 0;
        const tick = () => {
          spinEl.hidden = !running || o.prompt.style.display !== 'none';
          spinEl.textContent = SPIN[still ? 0 : i++ % SPIN.length];
        };
        tick();
        if (!still) spinTimer = setInterval(tick, 90);
      }, 250);
    }
    async function exec(line, quiet) {
      setRunning(true);
      try { await execLine(line, quiet); } finally { setRunning(false); }
    }
    async function execLine(line, quiet) {
      const r = root();
      if (!quiet) echo(line);
      printed = 0;
      cancelled = false;
      if (!r) { print(o.noRoot || 'Open a folder or a saved file to use the terminal.', 'err'); return; }
      let nodes;
      try { nodes = parseScript(tokenize(line)); } catch (e) { print(e.message.replace(/^line 1: /, ''), 'err'); status = 2; return; }
      try { await runNodes(nodes); } catch (e) { if (!(e instanceof Flow)) print(e && e.message ? e.message : String(e), 'err'); }
    }

    /**
     * A command line in parts at ; && and ||. Each part takes its aliases just before it runs, so one made earlier on
     * the line already works (alias ll='ls -1'; ll). ; runs the next anyway, && only after success (exit status 0),
     * || only after a failure.
     */
    async function runTokens(toks) {
      const parts = [];
      let cur = { op: null, toks: [] };
      toks.forEach((t) => {
        if (t.op === ';' || t.op === '&&' || t.op === '||') { parts.push(cur); cur = { op: t.op, toks: [] }; } else cur.toks.push(t);
      });
      if (cur.toks.length) parts.push(cur);
      const skip = (op) => (op === '&&' && status !== 0) || (op === '||' && status === 0);
      for (const part of parts) {
        if (cancelled) break;
        if (skip(part.op)) continue;
        let list;
        try { list = structure(applyAliases(part.toks)); } catch (e) { print(e.message, 'err'); status = 2; continue; }
        for (const item of list) {
          if (cancelled) break;
          if (item.op && skip(item.op)) continue;
          status = await runPipeline(item.stages);
        }
      }
    }

    /** A loop's body once; true when break leaves the loop. Every few rounds the page gets a moment (Ctrl+C, drawing). */
    async function loopRound(body, i) {
      if (i % 25 === 24) await new Promise((r) => setTimeout(r, 0));
      if (cancelled) return true;
      try { await runNodes(body); } catch (e) {
        if (e instanceof Flow && e.kind === 'break') return true;
        if (e instanceof Flow && e.kind === 'continue') return false;
        throw e;
      }
      return false;
    }
    async function runNodes(nodes) {
      for (const n of nodes) {
        if (cancelled) { status = 130; return; }
        if (n.t === 'cmd') { await runTokens(n.toks); continue; }
        if (n.t === 'if') {
          let ran = false;
          for (const b of n.branches) {
            await runNodes(b.cond);
            if (cancelled) return;
            if (status === 0) { await runNodes(b.body); ran = true; break; }
          }
          if (!ran) { if (n.els) await runNodes(n.els); else status = 0; }
          continue;
        }
        loopDepth++;
        try {
          if (n.t === 'for') {
            let items = posArgs.slice();
            if (n.words) {
              varsNow();
              const w = n.words.flatMap(wordsOf);
              const words = ['for'].concat(w.map((x) => x.text));
              words.globs = [false].concat(w.map((x) => x.glob));
              words.tildes = [false].concat(w.map((x) => x.tilde));
              items = (await expand(words)).slice(1);
            }
            status = 0;
            for (let i = 0; i < items.length; i++) {
              vars[n.name] = items[i];
              if (await loopRound(n.body, i)) break;
            }
          } else {
            let last = 0;
            for (let i = 0; ; i++) {
              if (i && i % 25 === 0) await new Promise((r) => setTimeout(r, 0));
              if (cancelled) break;
              await runNodes(n.cond);
              if ((status === 0) === n.until) break;
              if (await loopRound(n.body, i)) break;
              last = status;
            }
            status = cancelled ? 130 : last;
          }
        } finally { loopDepth--; }
      }
    }

    /**
     * A script file: sh runs it with its own variables, aliases and folder (what it changes is put back after), source
     * in this shell. $1 … are the values after its name. -> its exit status (the last command's, or exit N)
     */
    async function runFile(args, own) {
      if (!args.length) throw new Error('needs a script file');
      if (scriptDepth >= 20) throw new Error('Scripts run each other too deep (20)');
      const p = resolve(args[0]);
      const text = await readText(p);
      let nodes;
      try { nodes = parseScript(scriptTokens(text)); } catch (e) { throw new Error(shown(p) + ': ' + e.message); }
      const saved = { posArgs, arg0, loopDepth, vars: own ? Object.assign({}, vars) : null, aliases: own ? Object.assign({}, aliases) : null, cwd };
      posArgs = args.slice(1);
      arg0 = args[0];
      loopDepth = 0;
      scriptDepth++;
      try {
        await runNodes(nodes);
        return status;
      } catch (e) {
        if (e instanceof Flow && e.kind === 'exit') return e.code;
        throw e;
      } finally {
        scriptDepth--;
        posArgs = saved.posArgs;
        arg0 = saved.arg0;
        loopDepth = saved.loopDepth;
        if (own) {
          Object.keys(vars).forEach((k) => { delete vars[k]; });
          Object.assign(vars, saved.vars);
          Object.keys(aliases).forEach((k) => { delete aliases[k]; });
          Object.assign(aliases, saved.aliases);
          if (cwd !== saved.cwd) { cwd = saved.cwd; renderPrompt(); }
        }
      }
    }
    Object.assign(commands, {
      sh: (args) => runFile(args, true),
      source: (args) => runFile(args, false),
      '.': (args) => runFile(args, false),
      true: () => true,
      false: () => false,
      break() { if (!loopDepth) throw new Error('only inside a for or while loop'); throw new Flow('break'); },
      continue() { if (!loopDepth) throw new Error('only inside a for or while loop'); throw new Flow('continue'); },
      exit(args) {
        const code = args.length ? parseInt(args[0], 10) : status;
        if (args.length && Number.isNaN(code)) throw new Error('exit takes a number');
        if (scriptDepth) throw new Flow('exit', code & 255);
        if (o.onExit) { o.onExit(); return 0; }
        throw new Error('there’s no tab to close here');
      },
      shift(args) {
        const n = args.length ? parseInt(args[0], 10) : 1;
        if (!(n >= 0) || n > posArgs.length) throw new Error('there aren’t ' + n + ' values to drop');
        posArgs = posArgs.slice(n);
      },
    });

    /** A script typed or kept in a file, run in this shell without echoing (the start-up file). */
    async function execText(text, label) {
      setRunning(true);
      try { await execScript(text, label); } finally { setRunning(false); }
    }
    async function execScript(text, label) {
      printed = 0;
      cancelled = false;
      if (!root()) return;
      let nodes;
      try { nodes = parseScript(scriptTokens(text)); } catch (e) { print((label ? label + ': ' : '') + e.message, 'err'); return; }
      try { await runNodes(nodes); } catch (e) { if (!(e instanceof Flow)) print(e && e.message ? e.message : String(e), 'err'); }
    }

    /** Commands typed while one is still running wait their turn instead of being lost. */
    let queue = Promise.resolve();
    function enqueue(line, quiet) { queue = queue.then(() => exec(line, quiet)).then(scroll, scroll); }
    function cancel() {
      if (running || (busy && stopNow)) {
        cancelled = true;
        print('^C', 'sys', true);
        if (stopNow) stopNow();
        scroll();
        return true;
      }
      return false;
    }

    /** Tab: the first word completes a command's name, the others a path; a second Tab lists the choices. */
    async function complete() {
      if (!root()) return;
      const v = input.value.slice(0, input.selectionStart);
      const m = /(?:^|\s)((?:[^\s"'\\]|\\.)*)$/.exec(v);
      const word = m ? m[1] : '';

      /** The command being typed starts after the last | ; && or ||. */
      const seg = v.split(/\|\||&&|[|;]/).pop();
      const first = !/\S\s/.test(seg.replace(/^\s+/, '')) && !word.includes('/');
      const fillIn = (fill, base) => {
        const esc = fill.replace(/([\s"'\\])/g, '\\$1').replace(/\\ $/, ' ');
        const before = v.slice(0, v.length - base.length);
        input.value = before + esc + input.value.slice(input.selectionStart);
        const c = before.length + esc.length;
        input.setSelectionRange(c, c);
      };
      const common = (names) => names.reduce((acc, n) => { let i = 0; while (i < acc.length && i < n.length && acc[i].toLowerCase() === n[i].toLowerCase()) i++; return acc.slice(0, i); }, names[0]);

      /** ~ and an account's name (an administrator opening other drives). */
      if (!first && word[0] === '~' && !word.includes('/') && o.tildeNames) {
        const names = (await o.tildeNames()).map((n) => '~' + n).filter((n) => n.startsWith(word)).sort();
        if (!names.length) return;
        if (names.length === 1) { fillIn(names[0] + '/', word); return; }
        const fill = common(names);
        if (fill.length > word.length) { fillIn(fill, word); return; }
        printed = 0;
        print(names.join('   '), 'sys', true);
        scroll();
        return;
      }
      if (first) {
        const names = [...new Set(Object.keys(commands).concat(Object.keys(extra), Object.keys(aliases)))].filter((n) => n.startsWith(word)).sort();
        if (!names.length) return;
        if (names.length === 1) { fillIn(names[0] + ' ', word); return; }
        const fill = common(names);
        if (fill.length > word.length) { fillIn(fill, word); return; }
        printed = 0;
        print(names.join('   '), 'sys', true);
        scroll();
        return;
      }
      const slash = word.lastIndexOf('/');
      const dirPart = slash >= 0 ? word.slice(0, slash + 1) : '';
      const base = slash >= 0 ? word.slice(slash + 1) : word;
      let dir;
      try { dir = resolve(dirPart || '.'); } catch (e) { return; }
      let list;
      try { list = await OS.fs.list(dir); } catch (e) { return; }
      const hits = list.filter((e) => e.name.toLowerCase().startsWith(base.toLowerCase()));
      if (!hits.length) return;
      let fill;
      if (hits.length === 1) fill = hits[0].name + (hits[0].type === 'dir' ? '/' : ' ');
      else {
        fill = common(hits.map((e) => e.name));
        if (fill.length <= base.length) {
          printed = 0;
          names(hits);
          scroll();
          return;
        }
      }
      fillIn(fill, base);
    }

    function keep(line) {
      if (!line.trim()) return;
      if (history[history.length - 1] !== line) history.push(line);
      while (history.length > (o.history ? 1000 : 200)) history.shift();
      if (o.remember) o.remember(line);
    }
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (running) return;
        follow();
        const line = input.value;
        input.value = '';
        keep(line);
        histAt = history.length;
        enqueue(line);
      } else if (e.key === 'ArrowUp' && history.length) {
        e.preventDefault();
        histAt = Math.max(0, histAt - 1);
        input.value = history[histAt] || '';
      } else if (e.key === 'ArrowDown' && history.length) {
        e.preventDefault();
        histAt = Math.min(history.length, histAt + 1);
        input.value = history[histAt] || '';
      } else if (e.key === 'Tab') {
        e.preventDefault();
        complete();
      } else if ((e.key === 'c' || e.key === 'C') && e.ctrlKey && !e.shiftKey) {
        /** Ctrl+C: stops the command running, or drops the line being typed (text picked is copied as usual). */
        if (input.selectionStart !== input.selectionEnd) return;
        e.preventDefault();
        if (!cancel() && input.value) {
          echo(input.value + '^C');
          input.value = '';
          histAt = history.length;
          scroll();
        }
      } else if (e.key === 'l' && e.ctrlKey) {
        e.preventDefault();
        commands.clear();
      } else if (e.key === 'r' && e.ctrlKey && o.onSearch) {
        e.preventDefault();
        o.onSearch();
      }
    });

    /** The shell's surface; its getters (cwd, busy) stay live (Object.assign would copy their values once). */
    return Object.defineProperties(shell, Object.getOwnPropertyDescriptors({
      get name() { return o.name; },
      el: o.el,
      get cwd() { return cwd; },
      get busy() { return busy || running; },

      /** True once Ctrl+C stopped what is running, until the next line starts (a long command can stop its own work). */
      get cancelled() { return cancelled; },
      history,
      print,
      refresh() { root(); renderPrompt(); },
      focus() { root(); input.focus(); },
      clear: () => commands.clear(),
      cancel,

      /** Go to a folder without printing anything (a tab opened in a folder). -> whether it's there */
      async chdir(path) {
        const r = root();
        const p = normalize(path);
        if (!r || !under(p, r)) return false;
        const s = await stat(p);
        if (!s || s.type !== 'dir') return false;
        cwd = p;
        renderPrompt();
        return true;
      },
      setInput(line) { input.value = line; input.setSelectionRange(line.length, line.length); histAt = history.length; },

      /** Run a command as if it was typed (keep: put it in the history too). */
      run(line, kept) { if (kept) keep(line); enqueue(line); },

      /** Run a file of lines (a start-up file) as if typed, without echoing them; blank lines and # comments skipped. */
      runQuiet(text, label) { queue = queue.then(() => execText(String(text || ''), label)).then(scroll, scroll); },

      /** Keep the current folder valid after the project changes (folder renamed or removed). */
      fix(from, to) {
        if (cwd && under(cwd, from)) { cwd = to ? to + cwd.slice(from.length) : lastRoot; renderPrompt(); }
      },
    }));
  }

  window.LOS_shell = { create, parse, tokenize, parseScript, scriptTokens, normalize };
})();
