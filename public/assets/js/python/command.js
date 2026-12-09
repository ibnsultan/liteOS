/**
 * python shell command
 *
 * python for the LiteOS shell (shell/shell.js), in Code's terminal and the Terminal app. It runs a file, or with no
 * file opens the interactive prompt, with the Python runner beside this file (python.js): in the browser, in a
 * sandbox. Each app hands it what differs between them:
 *
 *   LOS_pythonCommand({
 *     OS,                      the SDK, with the fs the shell uses (Terminal's understands /~name paths)
 *     input, prompt, out,      the shell's line, its prompt and its log (the prompt takes the line over)
 *     resolve(arg, shell),     a typed path -> a drive path
 *     changed(dir),            after the script saved files there
 *     limit(),                 seconds a run or a statement may take (0: no limit; 60 when not given)
 *     where,                   how the help names the time limit's setting, e.g. "Code’s settings"
 *   }) -> { help, fn } for the shell's extra commands.
 *
 * python --help is answered by the shell from LOS_shellMore.OPTIONS, which this file fills in.
 */
(function () {
  'use strict';

  if (window.LOS_shellMore && window.LOS_shellMore.OPTIONS && !window.LOS_shellMore.OPTIONS.python) {
    window.LOS_shellMore.OPTIONS.python = {
      opts: [['-V, --version', 'Show the Python version'], ['-h, --help', 'Show this help']],
      eg: 'python main.py   (python alone opens the interactive prompt; input() asks here)',
    };
  }

  function command(o) {
    const P = () => window.LOS_python;
    const limit = () => (o.limit ? o.limit() : 60);

    /** A figure from plt.show(), as a picture in the log; it follows the end only while the reader is there. */
    function figure(png, num) {
      const log = o.out;
      if (!log || !png) return;
      const sc = o.scroller || log;
      const atEnd = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 32;
      const wrap = document.createElement('div');
      wrap.className = 'term-line term-figure';
      const img = document.createElement('img');
      img.alt = 'Figure ' + num;
      img.title = 'Figure ' + num;
      img.style.cssText = 'display:block;max-width:100%;max-height:420px;margin:6px 0;border-radius:6px';
      img.addEventListener('load', () => { if (atEnd) sc.scrollTop = sc.scrollHeight; }, { once: true });
      img.src = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
      wrap.appendChild(img);
      log.appendChild(wrap);
      if (atEnd) sc.scrollTop = sc.scrollHeight;
    }

    /**
     * input() in a running script or statement: the line shows the script's prompt, Enter answers, Ctrl+D is the end
     * of input. Ctrl+C is left to what stops the run (the shell for a file, the prompt for a statement).
     */
    function asker(sh) {
      const input = o.input;
      const promptEl = o.prompt;
      let pending = null;
      const restore = (p) => { promptEl.textContent = p.saved.text; promptEl.style.display = p.saved.vis; input.placeholder = p.saved.hint; };
      function done(text) {
        const p = pending;
        pending = null;
        sh.print(p.prompt + (text == null ? '^D' : text), '', true);
        restore(p);
        p.resolve(text);
      }
      function onKey(e) {
        if (!pending) return;
        const k = e.key;
        if (k === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); const text = input.value; input.value = ''; done(text); }
        else if ((k === 'd' || k === 'D') && e.ctrlKey && !input.value) { e.preventDefault(); e.stopImmediatePropagation(); done(null); }
      }
      input.addEventListener('keydown', onKey, true);
      return {
        get waiting() { return !!pending; },
        ask(text) {
          return new Promise((resolve) => {
            pending = { resolve, prompt: text, saved: { text: promptEl.textContent, vis: promptEl.style.display, hint: input.placeholder } };
            promptEl.textContent = text.replace(/\s+$/, '');
            promptEl.style.display = text.trim() ? '' : 'none';
            input.placeholder = '';
            const sc = o.scroller || o.out;
            if (sc) sc.scrollTop = sc.scrollHeight;
            input.focus();
          });
        },
        close() {
          input.removeEventListener('keydown', onKey, true);
          if (pending) { const p = pending; pending = null; restore(p); p.resolve(null); }
        },
      };
    }

    /**
     * python with no file: the interactive prompt. While it's open, the shell's input line is taken over (Enter,
     * Up/Down, Tab, Ctrl+C, Ctrl+D) ahead of the shell, and the prompt shows >>> or ... inside a block. The shell
     * hides its prompt while a command runs; this one reads the line, so it is shown. "Starting Python…" shows at
     * once; the runner's own note of it, a moment later, isn't printed twice.
     */
    function prompt(sh) {
      const input = o.input;
      const promptEl = o.prompt;
      let last = '';
      const say = (text, cls) => { if (cls === 'sys' && text === last) return; last = cls === 'sys' ? text : ''; sh.print(text, cls, true); };
      let onEnd = null;
      say('Starting Python…', 'sys');
      const ask = asker(sh);
      return new Promise((resolveAll) => {
        P().repl(o.OS, sh.cwd, {
          say, changed: o.changed, limit: limit(), where: o.where, ask: (text) => ask.ask(text), figure,
          onEnd: (why) => { if (onEnd) onEnd(why); },
        }).then((s) => {
          if (!s) { ask.close(); resolveAll(1); return; }
          const savedPrompt = promptEl.textContent;
          const savedHint = input.placeholder;
          const hist = [];
          let at = 0;
          let busy = false;
          let done = false;
          const setPrompt = (p) => { promptEl.textContent = p; };

          /** Enter brings the log to its end; the shell's print keeps it there while the reader stays at the end. */
          const follow = () => { const sc = o.scroller || o.out; if (sc) sc.scrollTop = sc.scrollHeight; };

          /** Leaves the prompt and hides it; the shell shows its own again once python has returned. */
          function finish(code, why) {
            if (done) return;
            done = true;
            input.removeEventListener('keydown', onKey, true);
            ask.close();
            setPrompt(savedPrompt);
            promptEl.style.display = 'none';
            input.placeholder = savedHint;
            s.end();
            if (why) say(why, 'err');
            resolveAll(code);
          }
          onEnd = (why) => finish(130, why || 'The Python prompt closed.');
          async function submit(line) {
            follow();
            say(promptEl.textContent + ' ' + line, 'cmd');
            if (line.trim() && hist[hist.length - 1] !== line) hist.push(line);
            at = hist.length;
            busy = true;
            const r = await s.push(line);
            busy = false;
            if (done) return;
            if (r.status === 'more') { setPrompt('...'); return; }
            setPrompt('>>>');
            if (r.status === 'ok' && r.text != null) String(r.text).split('\n').forEach((l) => say(l, ''));
            else if (r.status === 'error' && r.text) String(r.text).replace(/\n$/, '').split('\n').forEach((l) => say(l, 'err'));
            else if (r.status === 'exit') finish(0);
            else if (r.status === 'ended') finish(130, r.text || 'The Python prompt closed.');
          }

          /**
           * The prompt's keys. While input() is waiting for an answer the line is the asker's, except Ctrl+C, which
           * still stops the statement.
           */
          function onKey(e) {
            const k = e.key;
            const take = () => { e.preventDefault(); e.stopImmediatePropagation(); };
            if (ask.waiting && !((k === 'c' || k === 'C') && e.ctrlKey && !e.shiftKey)) return;
            if (k === 'Enter') {
              take();
              if (busy) return;
              const line = input.value;
              input.value = '';
              submit(line);
            } else if (k === 'ArrowUp' && hist.length) {
              take();
              at = Math.max(0, at - 1);
              input.value = hist[at] || '';
            } else if (k === 'ArrowDown' && hist.length) {
              take();
              at = Math.min(hist.length, at + 1);
              input.value = hist[at] || '';
            } else if (k === 'Tab') {
              take();
              const a = input.selectionStart;
              input.value = input.value.slice(0, a) + '    ' + input.value.slice(input.selectionEnd);
              input.setSelectionRange(a + 4, a + 4);
            } else if ((k === 'c' || k === 'C') && e.ctrlKey && !e.shiftKey) {
              if (input.selectionStart !== input.selectionEnd) return;
              take();
              if (busy) { say('KeyboardInterrupt', 'err'); P().stop(); return; }
              say(promptEl.textContent + ' ' + input.value + '^C', 'cmd');
              say('KeyboardInterrupt', 'err');
              input.value = '';
              if (promptEl.textContent === '...') { s.reset(); setPrompt('>>>'); }
            } else if ((k === 'd' || k === 'D') && e.ctrlKey && !input.value) {
              take();
              if (!busy) finish(0);
            }
          }
          input.addEventListener('keydown', onKey, true);
          input.placeholder = '';
          setPrompt('>>>');
          promptEl.style.display = '';
          say('Python ' + s.version + ' in a sandbox: it sees the files in this folder and saves files back here. Type exit() or press Ctrl+D to leave.', 'sys');
          input.focus();
        }, (err) => { ask.close(); say('Couldn’t start the Python prompt: ' + (err && err.message ? err.message : String(err)), 'err'); resolveAll(1); });
      });
    }

    return {
      help: ['python <file.py>', 'Run a Python file in this browser, in a sandbox: it sees the files in its own folder and saves files back there, but can’t reach your drive or LiteOS, and stops after the time limit' +
        (o.where ? ' in ' + o.where : ' (1 minute)') + '. python alone opens the interactive prompt. Python downloads once, the first time'],

      /** CPython's flags are -V and --version; -v alone (verbose there) can only mean the version here. */
      fn: async (args, sh) => {
        if (!P()) { sh.print('Python isn’t available in this app.', 'err'); return 1; }
        const file = args.find((a) => !a.startsWith('-'));
        const flags = args.filter((a) => a.startsWith('-'));
        if (!file && flags.some((a) => ['-V', '--version', '-v'].includes(a))) {
          const v = await P().version(o.OS);
          if (!v) { sh.print('Python isn’t available here. An administrator can approve it in the Store.', 'err'); return 1; }
          sh.print(v.text);
          if (v.note) sh.print(v.note, 'sys', true);
          return 0;
        }
        if (!file && flags.length) { sh.print('python: unknown option ' + flags[0] + '. Try python -h.', 'err'); return 2; }
        if (!file) return prompt(sh);
        if (!/\.py$/i.test(file)) { sh.print(file + ' isn’t a Python file (.py).', 'err'); return 2; }
        const ask = asker(sh);
        try {
          return await P().run(o.OS, o.resolve(file, sh), {
            say: (text, cls) => sh.print(text, cls, cls === 'sys'),
            alive: () => !sh.cancelled,
            changed: o.changed,
            limit: limit(),
            where: o.where,
            ask: (text) => ask.ask(text),
            figure,
          });
        } finally {
          ask.close();
        }
      },
    };
  }

  window.LOS_pythonCommand = command;
})();
