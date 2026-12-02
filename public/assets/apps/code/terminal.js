/*
|--------------------------------------------------------------------------
| Code's terminal
|--------------------------------------------------------------------------
|
| The LiteOS shell (assets/js/shell/shell.js, shared with the Terminal app) kept inside the project folder: its file
| commands go through the same SDK calls as the explorer, open puts a file in a tab, and run refreshes the live
| preview. Nothing typed here runs on the host.
|
*/
(function () {
  'use strict';

  function create(o) {
    return window.LOS_shell.create(Object.assign({}, o, {
      helpText: { 'cd [path]': 'Change folder (no path: the project folder)', 'open <file>': 'Open a file in a tab' },
      extra: {
        run: { help: ['run', 'Refresh the live preview'], fn: (args, shell) => { o.run(); shell.print('Preview refreshed.', 'sys'); } },
      },
    }));
  }

  window.CodeTerminal = { create, parse: (line) => window.LOS_shell.parse(line), normalize: (p) => window.LOS_shell.normalize(p) };
})();
