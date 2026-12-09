/**
 * php shell command
 *
 * php for the LiteOS shell (shell/shell.js), in Code's terminal and the Terminal app. It runs PHP's own command-line
 * interpreter with the PHP runner beside this file (php.js): in the browser, in a sandbox. Its options are PHP's (-r,
 * -l, -m, -i, -d, -n, -f...); a script's path is mapped into the copy of the project PHP sees, and what follows the
 * script goes to it in $argv. Each app hands it what differs between them:
 *
 *   LOS_phpCommand({
 *     OS,                      the SDK, with the fs the shell uses (Terminal's understands /~name paths)
 *     resolve(arg, shell),     a typed path -> a drive path
 *     root(dir),               the folder copied in for a script in dir (Code: the open folder; else dir itself)
 *     changed(dir),            after the script saved files there
 *     limit(),                 seconds a run may take (0: no limit; 60 when not given)
 *     where,                   how the help names the time limit's setting, e.g. "Code’s settings"
 *   }) -> { help, fn } for the shell's extra commands.
 *
 * php --help is answered by the shell from LOS_shellMore.OPTIONS, which this file fills in.
 */
(function () {
  'use strict';

  if (window.LOS_shellMore && window.LOS_shellMore.OPTIONS && !window.LOS_shellMore.OPTIONS.php) {
    window.LOS_shellMore.OPTIONS.php = {
      opts: [
        ['-r <code>', 'Run PHP code without the <?php tag'],
        ['-S <addr>:<port>', 'Run the development server on http://localhost:<port>'],
        ['-t <docroot>', 'The folder the development server serves'],
        ['-l <file>', 'Check a file’s syntax only'],
        ['-m', 'List the extensions'],
        ['-i', 'Show phpinfo()'],
        ['-d key=value', 'Set an ini setting'],
        ['-v, --version', 'Show the PHP version'],
        ['-h, --help', 'Show this help'],
      ],
      eg: 'php index.php   (php -r \'echo PHP_VERSION;\' runs code; php -S localhost:8000 serves this folder to the Browser)',
    };
  }

  const UNSUPPORTED = {
    '-a': 'The interactive shell (php -a) isn’t available here: PHP can’t read typed input in the sandbox. Run a file, or code with php -r.',
    '--interactive': 'The interactive shell isn’t available here: PHP can’t read typed input in the sandbox. Run a file, or code with php -r.',
    '-B': 'Processing input line by line (-B, -R, -F, -E) isn’t available: PHP can’t read input in the sandbox.',
    '-R': 'Processing input line by line (-B, -R, -F, -E) isn’t available: PHP can’t read input in the sandbox.',
    '-F': 'Processing input line by line (-B, -R, -F, -E) isn’t available: PHP can’t read input in the sandbox.',
    '-E': 'Processing input line by line (-B, -R, -F, -E) isn’t available: PHP can’t read input in the sandbox.',
  };

  const WITH_VALUE = ['-r', '-d', '-c', '-z', '-S', '-t', '--rf', '--rc', '--re', '--rz', '--ri'];

  /** The addresses php -S may listen on: all of them mean this device's virtual localhost. */
  const ADDRESS = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])?:(\d{1,5})$/i;

  function command(o) {
    const P = () => window.LOS_php;
    const limit = () => (o.limit ? o.limit() : 60);

    /**
     * php -S <addr>:<port> [-t docroot] [router.php]: the development server, on this device's virtual localhost
     * (php.js serve()). It runs until Ctrl+C.
     */
    async function startServer(sh, listen, docroot, router) {
      const m = ADDRESS.exec(String(listen).replace(/^https?:\/\//i, ''));
      const port = m ? +m[2] : 0;
      if (!m || port < 1 || port > 65535) { sh.print('Invalid address: ' + listen + '. Use localhost:<port>, such as php -S localhost:8000.', 'err'); return 2; }
      const dir = docroot != null ? o.resolve(docroot, sh) : sh.cwd;
      if (dir !== '/') {
        try { const st = await o.OS.fs.stat(dir); if (st && st.type && st.type !== 'dir') throw new Error(); } catch (e) { sh.print('Directory ' + (docroot || dir) + ' does not exist.', 'err'); return 1; }
      }
      const routerPath = router != null ? o.resolve(router, sh) : '';
      const root = o.root ? o.root(dir) : dir;
      return P().serve(o.OS, {
        root, docroot: dir, router: routerPath, port,
        say: (text, cls) => sh.print(text, cls, cls === 'sys'),
        alive: () => !sh.cancelled, changed: o.changed, limit: limit(), where: o.where,
      });
    }

    return {
      help: ['php <file.php> [args]', 'Run a PHP file in this browser, in a sandbox: it sees the files of its project (' +
        (o.where ? 'the open folder' : 'its own folder') + ', with subfolders) and saves files back there, but can’t reach your drive, LiteOS or the network, and stops after the time limit' +
        (o.where ? ' in ' + o.where : ' (1 minute)') + '. php -r runs code. PHP downloads once, the first time'],
      fn: async (args, sh) => {
        if (!P()) { sh.print('PHP isn’t available in this app.', 'err'); return 1; }
        const say = (text, cls) => sh.print(text, cls, cls === 'sys');
        const pre = [];
        let script = null;
        let code = false;
        let lint = false;
        let listen = null;
        let docroot = null;
        let i = 0;
        while (i < args.length) {
          const a = args[i];
          if (a === '--') { i++; break; }
          if (!a.startsWith('-') || a === '-') break;
          if (UNSUPPORTED[a]) { sh.print(UNSUPPORTED[a], 'err'); return 1; }
          if (a === '-f') { script = args[i + 1]; i += 2; break; }
          if (WITH_VALUE.includes(a)) {
            if (i + 1 >= args.length) { sh.print('php: ' + a + ' needs a value. Try php -h.', 'err'); return 2; }
            if (a === '-r') code = true;
            if (a === '-S') { listen = args[i + 1]; i += 2; continue; }
            if (a === '-t') { docroot = args[i + 1]; i += 2; continue; }
            pre.push(a, args[i + 1]);
            i += 2;
            if (code) break;
            continue;
          }
          if (a === '-l' || a === '--syntax-check') lint = true;
          pre.push(a);
          i++;
        }
        if (script == null && !code && i < args.length) script = args[i++];
        const rest = args.slice(i);

        if (listen != null) return startServer(sh, listen, docroot, script);
        if (docroot != null) { sh.print('php: -t is for the development server (php -S localhost:8000 -t public).', 'err'); return 2; }

        if (script == null && !code) {
          if (!pre.length) { sh.print('Give php a file to run (php index.php), or code (php -r \'echo 1;\'). The interactive shell isn’t available here.', 'err'); return 2; }
          if (pre.every((a) => a === '-v' || a === '--version')) {
            const v = await P().version(o.OS);
            if (!v) { sh.print('PHP isn’t available here. An administrator can approve it in the Store.', 'err'); return 1; }
            sh.print(v.text);
            if (v.note) sh.print(v.note, 'sys', true);
            return 0;
          }
          if (lint) { sh.print('php -l needs a file to check.', 'err'); return 2; }
          return P().run(o.OS, { root: sh.cwd, cwd: sh.cwd, argv: pre.concat(rest), bare: true, say, alive: () => !sh.cancelled, limit: limit(), where: o.where });
        }

        if (code) {
          const dir = sh.cwd;
          const root = o.root ? o.root(dir) : dir;
          return P().run(o.OS, { root, cwd: dir, argv: pre.concat(rest), say, alive: () => !sh.cancelled, changed: o.changed, limit: limit(), where: o.where });
        }

        const path = o.resolve(script, sh);
        const dir = o.OS.util.dirname(path);
        const root = o.root ? o.root(dir) : dir;
        return P().run(o.OS, {
          root, cwd: dir, script: path,
          argv: pre.concat([o.OS.util.basename(path)], rest),
          say, alive: () => !sh.cancelled, changed: o.changed, limit: limit(), where: o.where,
        });
      },
    };
  }

  window.LOS_phpCommand = command;

  /**
   * composer for the LiteOS shell: Composer run by PHP in the sandbox (php.js composer()), in the folder the shell is
   * in, with its downloads through the LiteOS server's package relay. Takes the same options as LOS_phpCommand.
   */
  window.LOS_composerCommand = function (o) {
    return {
      help: ['composer <command>', 'Composer, PHP’s package manager, run in this browser: composer install, require, update, remove, dump-autoload and the rest, in this folder. Packages come through LiteOS from package hosts only (Packagist, GitHub, GitLab) and are saved into the folder'],
      fn: async (args, sh) => {
        const P = window.LOS_php;
        if (!P || !P.composer) { sh.print('Composer isn’t available in this app.', 'err'); return 1; }
        const dir = sh.cwd;
        return P.composer(o.OS, {
          root: o.root ? o.root(dir) : dir, cwd: dir, args,
          say: (text, cls) => sh.print(text, cls, cls === 'sys'),
          alive: () => !sh.cancelled, changed: o.changed,
        });
      },
    };
  };
})();
