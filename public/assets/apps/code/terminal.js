/**
 * Code's terminal
 *
 * The LiteOS shell (assets/js/shell/shell.js, shared with the Terminal app) kept inside the project folder: its file
 * commands go through the same SDK calls as the explorer, open puts a file in a tab, run refreshes the live preview,
 * and python and php run Python and PHP in the browser (the shared runners, assets/js/python/ and assets/js/php/).
 * Nothing typed here runs on the host.
 */
(function () {
  'use strict';

  function create(o) {
    let shell = null;

    /** A path typed in the terminal, as a drive path: from the project folder when it starts with /, else from here. */
    const resolve = (arg) => {
      const base = arg.startsWith('/') ? (o.root() || '/') : shell.cwd;
      return window.LOS_shell.normalize((base.endsWith('/') ? base : base + '/') + arg.replace(/^\/+/, ''));
    };
    shell = window.LOS_shell.create(Object.assign({}, o, {
      helpText: { 'cd [path]': 'Change folder (no path: the project folder)', 'open <file>': 'Open a file in a tab' },
      extra: {
        run: { help: ['run', 'Refresh the live preview'], fn: (args, sh) => { o.run(); sh.print('Preview refreshed.', 'sys'); } },
        python: window.LOS_pythonCommand({
          OS: o.OS, input: o.input, prompt: o.prompt, out: o.out, changed: o.changed,
          limit: o.runLimit, where: 'Code’s settings', resolve: (arg) => resolve(arg),
        }),
        php: window.LOS_phpCommand({
          OS: o.OS, changed: o.changed, limit: o.runLimit, where: 'Code’s settings', resolve: (arg) => resolve(arg),
          root: () => o.root() || '/',
        }),
        composer: window.LOS_composerCommand({
          OS: o.OS, changed: o.changed, limit: o.runLimit, where: 'Code’s settings', resolve: (arg) => resolve(arg),
          root: () => o.root() || '/',
        }),
      },
    }));
    return shell;
  }

  window.CodeTerminal = { create, parse: (line) => window.LOS_shell.parse(line), normalize: (p) => window.LOS_shell.normalize(p) };
})();
