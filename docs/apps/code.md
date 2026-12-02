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
- **Bottom panel:** the terminal, the console, problems and output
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

In Code it works inside the open folder only: `/` is the project folder, `cd` with no folder goes back to it, and paths can't leave it. It goes through the same file access as the explorer. It isn't a server shell: nothing typed here runs on the server, and there are no network commands.

Two commands are Code's own:

| Command       | What it does               |
| ------------- | -------------------------- |
| `open <file>` | Opens a file in a tab      |
| `run`         | Refreshes the live preview |

## To do: running PHP, Python and SQLite

As of now Code edits PHP, Python and SQL files but can't run them. The plan is to run them in the browser with WebAssembly, the way Database already runs SQLite.

**How it would work**

- Each language has a runtime compiled to WebAssembly. Code loads it the first time a file of that kind is run, and the browser keeps it cached after that.
- The runtime works in a background worker, so a long-running script never freezes the window, and it can be stopped.
- Before a run, the open folder's files are copied into the runtime's own in-memory file system, so a script can read and include them. Files the script writes are copied back to the folder when it finishes.
- What the script prints appears in the terminal and the console, and an HTML page a PHP script produces can show in the live preview.
- Everything runs on the device you're using. Nothing reaches the server, so a script has no more access than the editor itself.

**The pieces**

- [ ] **SQLite:** reuse the SQLite engine Database ships with (SQLite compiled to WebAssembly). Open a `.db` or `.sqlite` file, run the SQL file in the editor against it, and show the results as a table in the panel.
- [ ] **Python:** a Python runtime built for WebAssembly, with the standard library. Run a `.py` file with **Run**, or `python <file>` in the terminal.
- [ ] **PHP:** a PHP runtime built for WebAssembly. Run a `.php` file in the terminal, or open its output in the live preview as a page.
- [ ] A **Run** button and `python`, `php` and `sqlite` terminal commands that use them.
- [ ] Limits on run time and memory, and a **Stop** button.
