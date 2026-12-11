# Code

A code editor laid out like a desktop IDE, for web pages, scripts and any text file on your drive.

![Code](../assets/apps/code.png)

## Files

Code opens text and code files: HTML, CSS, JavaScript and TypeScript, JSON, Markdown, PHP, Python, plain text, logs and more. Open a single file, or a whole folder as a project.

Files larger than 8 MB aren't opened, and files over 2 MB open without highlighting.

## The window

- **Explorer:** the open folder as a tree, with new files and folders, rename, move to the Trash, and **Open editors**
- **Search:** find text across every file in the folder
- **Tabs:** several files open at once; a dot marks unsaved changes
- **Live preview:** HTML and Markdown shown beside the code as you type
- **Extensions** (Ctrl+Shift+X): the Python and PHP runtimes, to download, update or remove
- **Bottom panel:** terminals (as many as you like, each named after what runs in it), the console, problems and output
- **Status bar:** line and column, indentation, encoding, line endings and the language

## Editing

- Highlighting for HTML, CSS, JavaScript and JSX, TypeScript and TSX, JSON, Markdown, PHP, Python, SQL, XML, YAML, shell scripts, C and C++, Java and INI files
- Several cursors, moving and duplicating lines, folding, matching brackets and go to line
- A command palette, and go to file by name
- Indent with spaces or tabs, word wrap, and LF or CRLF line endings
- When a file changes on the drive while it's open, Code tells you

## Preview and console

The preview shows the page from the open folder, with its stylesheets, scripts and pictures. What the page writes with `console.log`, and any errors, appear in the **Console** panel. You can also type JavaScript into the console, and it runs in the preview page. The preview runs in a locked-down frame, so a page can't reach your files or the rest of LiteOS.

## Terminal

The terminal is the LiteOS shell, the same one as the [Terminal](terminal.md) app: pipes, redirection, variables, aliases, scripts with `if`, `for` and `while`, and about sixty commands for files, text, archives and the desktop. The Terminal page describes all of it.

Web addresses in the output are links: Ctrl+click one (Cmd+click on a Mac) to open it in the Browser, as a new tab when a Browser window is open.

In Code it works inside the open folder only: `/` is the project folder, `cd` with no folder goes back to it, and paths can't leave it. It goes through the same file access as the explorer. It isn't a server shell: nothing typed here runs on the server, and only `composer` reaches the network, for package hosts. `python`, `php` and `composer` are there too (see [Running Python and PHP](#running-python-and-php)). The **+** in the panel opens another terminal, and the menu beside it starts one with a command already running.

Two commands are Code's own:

| Command       | What it does               |
| ------------- | -------------------------- |
| `open <file>` | Opens a file in a tab      |
| `run`         | Refreshes the live preview |

## Running Python and PHP

Code runs Python and PHP files, and PHP or HTML sites as web apps. They run in the browser with WebAssembly, the way Database runs SQLite.

**How it works**

- Each language is a component from the [Store](README.md#store), which an administrator approves. Code downloads it the first time a file of that kind is run, and the device keeps it after that.
- The runtime works in a background worker, so a long-running script never freezes the window, and it can be stopped.
- Before a run, the open folder's files are copied into the runtime's own in-memory file system, so a script can read and include them. Files the script writes are copied back to the folder when it finishes.
- What the script prints appears in the terminal, and an HTML page a PHP script produces can show in the live preview.
- Everything runs on the device you're using, and nothing runs on the server.
- A script runs in a locked-down frame, like the live preview, so it has none of your rights in LiteOS: it can't reach your drive, your session or anything LiteOS keeps in the browser. It sees only the files Code copies in, and only files in its own folder are saved back.
- A run stops after the time limit in Code's settings (1 minute to start with), or with Ctrl+C in the terminal. A runtime unloads after two minutes without a run.

**The languages**

- **Python:** the Python component from the Store (Pyodide core or full, whichever an administrator approved). Run a `.py` file with **Run › Run Python file** (F5), or `python <file>` in the terminal. The **Extensions** view (Ctrl+Shift+X) downloads, updates and removes it. `python` alone opens an interactive prompt, and `input()` asks in the terminal (it needs a browser that can pause Python while it waits, such as Chrome or Edge 137 or newer).
- **PHP:** the PHP component from the Store: PHP 8.3, 8.4 or 8.5, whichever an administrator approved. These are the WordPress Playground builds for WebAssembly, with json, mbstring, pdo_sqlite, sqlite3, zip, gd, openssl and the other common extensions, but not intl. Run a `.php` file with **Run › Run PHP file** (F5), or `php <file>` in the terminal. PHP's own options work too: `php -r '<code>'`, `php -l <file>`, `php -m` and `php -i`.
  - The open folder is copied in with its subfolders: up to 20,000 files and 256 MB, leaving out hidden files, `.git` and `node_modules`. Files up to 128 MB are copied in, such as a large SQLite database, but changes to a file over 16 MB aren't saved back yet. The terminal names the files it leaves out or can't save, and a file that wasn't copied in is never replaced on your drive. So `require` and `include` work across the project, a framework's `vendor/` folder included (Laravel's runs), and a script can use a SQLite database.
  - The first run copies the whole folder in; a copy is then kept in this browser, so later runs only read the files that changed. It's cleared when you sign out.
  - Files the script creates or changes, text or binary, are saved back, into folders that already exist.
  - Output shows as the script writes it, and errors show in red.
  - In the Terminal app, the copy is the script's own folder with its subfolders, except in the top of the drive and its own folders (Desktop, Documents and so on), where it's only that folder's files.
  - `php -S localhost:8000` (with `-t <folder>` and a router script, as usual) runs PHP's development server on a virtual `localhost`. Open the address in the LiteOS Browser: forms, sessions, cookies, `fetch` and XHR all work. Files you change while it runs are picked up on the next request, and a PHP error shows in the page and the terminal, as with `php -S` on a desktop. Only LiteOS windows on the same device can reach it, and it stops with Ctrl+C or when its window closes.
  - `composer` runs Composer: `composer require`, `install`, `update`, `remove`, `dump-autoload` and the rest, in the folder you're in. Packages come through LiteOS from package hosts only (Packagist, GitHub, GitLab), and `vendor/` and `composer.lock` are saved into the folder. Composer downloads once, the first time. Scripts in composer.json that run other programs (such as `@php artisan`) don't run.
  - Not available: typed input while a script runs (STDIN is empty), the interactive shell (`php -a`), and the network from PHP scripts (only Composer reaches package hosts).

**Run as web app**

**Run › Run as web app** starts PHP's development server for the open folder (from `public/` when the folder has `public/index.php` or `public/index.html`, as Laravel does) in a terminal of its own, and the preview shows the site. It works for plain HTML sites as well as PHP: links between pages, forms, sessions and `fetch` all work. Saving a file reloads the page. **Stop web app**, or closing its terminal, stops the server, and **Open web app in Browser** (or the button at the top of the preview) opens it in the Browser.

**Not available yet:** running SQL files against a SQLite database (Code edits them), a Run and a Stop button, and a memory limit.
