# Terminal

A command line for the files on your drive. Terminal runs the LiteOS shell: a small, Unix-like shell written for LiteOS, with pipes, redirection, variables, aliases and scripts, and about sixty commands for files, text, archives and the desktop itself.

![Terminal](../assets/apps/terminal.png)

It isn't a server shell. Nothing you type runs on the server or on the computer in front of you, and the only command that reaches the network is `composer`, for package hosts. Every command works through the same file access as Files, so it can do what Files can do on your drive, and nothing more. `python` and `php` run in the browser, in a sandbox (see [Python, PHP and Composer](#python-php-and-composer)).

The same shell is the terminal in [Code](code.md), where it works inside the project folder.

## Contents

- [Opening Terminal](#opening-terminal)
- [The window](#the-window)
- [Paths](#paths)
- [The shell language](#the-shell-language)
- [Scripts](#scripts)
- [Commands](#commands)
- [Limits](#limits)
- [Examples](#examples)

## Opening Terminal

- Click its icon on the dock or taskbar (it's pinned there to start with), or find it in the launcher.
- In Files, right-click a folder, or empty space in a folder, and choose **Open in Terminal**. The same is on the desktop's right-click menu and on folders on the desktop. Terminal opens a tab in that folder.
- Terminal is one window with tabs. Opening it again, or **Open in Terminal**, adds a tab to the window that's open.

## The window

The tabs are in the title bar. Each tab is its own shell, with its own folder, variables and aliases. The tab is named after its folder, and the prompt shows where you are:

```
sam $                  the top of your drive
sam/Documents $        in Documents
ali/Reports $          in another account's drive (administrators), in its own colour
```

Command lines keep the prompt's colour in the log, so you can tell what you typed from what it printed. Folders are listed in blue and files in green.

### Typing

| Key | What it does |
| --- | ------------ |
| Enter | Runs the line. Lines typed while a command is still running wait their turn. |
| Up / Down | Goes through the lines typed before. |
| Tab | Completes a command's name, an alias, a path, or `~name`. When there are several choices, it fills in what they share, then lists them. |
| Ctrl+R | Searches the history, from the latest back (see below). |
| Ctrl+C | Stops the command that's running, a loop included. With text selected, copies it. With nothing running, drops the line you were typing. |
| Ctrl+L | Clears the tab. |

The history is one list for every tab: the last 1,000 lines, kept on your drive, so it's there after you sign in again.

**Searching the history.** Ctrl+R opens a strip at the bottom. Type part of a command: the latest line with it is shown, the match marked. Ctrl+R again finds an older one, Enter runs it, Right arrow or Tab puts it in the line to change, and Escape closes the strip.

### Tabs, copy and paste, text size

| Key | What it does |
| --- | ------------ |
| Ctrl+Shift+T | New tab, in the folder of the tab you're in |
| Ctrl+Shift+W | Close the tab (closing the last one closes the window) |
| Ctrl+Tab, Ctrl+Shift+Tab | Next and previous tab |
| Ctrl+Shift+C, Ctrl+Shift+V | Copy and paste |
| Ctrl+=, Ctrl+-, Ctrl+0 | Bigger, smaller and normal text |

Web addresses in a command's output are links: Ctrl+click one (Cmd+click on a Mac) to open it in the Browser, such as the address `php -S` prints. It opens as a new tab in the Browser window you used last, or in a new window when none is open.

While a command runs, a small spinner takes the prompt's place.

A middle click on a tab closes it too. The **View** menu also has **Scrollback**: how many lines a tab keeps, 1,000 to 20,000. The text size and scrollback are kept on your drive.

**File › Edit start-up file** opens the [start-up file](#the-start-up-file).

## Paths

- `/` is the top of your drive. `/Documents/notes.txt` is the same file wherever you are.
- A path without `/` at the start is from the folder you're in: `Documents/notes.txt`, `notes.txt`.
- `.` is the folder you're in and `..` the one above it.
- `~` is your home, the top of your drive, and `~/Pictures` is a folder in it.
- Names with spaces need quotes or a backslash: `cd "My Reports"`, `cd My\ Reports`.
- Names that start with a dot, such as `.apps` (where apps keep their settings), are hidden: `ls -a` shows them.

### Other accounts' drives (administrators)

When **Settings › Accounts › Let administrators open other accounts' files** is on, an administrator can look in other accounts' drives:

- `users` lists the accounts whose drives you may open.
- `~name` is that account's drive: `cd ~ali`, `ls ~ali/Documents`. Tab completes the names after `~`.
- It's read-only: commands that would change something there say so. Copying a file out of it into your own drive works.
- Each opening is logged, and the owner is told the next time they sign in.

The setting is off to start with.

## The shell language

A line is one or more commands. The language is a small part of a Unix shell's, and works the same way where it has the same thing.

### Words and quoting

A line is split into words at spaces. To keep spaces in a word, or to stop the shell treating a character as special, quote it:

| Written | What the command gets |
| ------- | --------------------- |
| `'any $text here'` | Exactly what's inside: nothing is expanded. |
| `"any $text here"` | The text, with variables and `$(( ))` filled in. |
| `\` before a character | That character as it is: `\$HOME`, `My\ Reports`. Inside double quotes it works before `"`, `\`, `$` and `` ` ``. |

An empty pair of quotes, `""`, is an empty word.

### Patterns

In a word that isn't quoted, these match file names in a folder:

| Pattern | Matches |
| ------- | ------- |
| `*` | Any run of characters: `*.txt`, `Report*` |
| `?` | One character: `photo?.jpg` |
| `[abc]`, `[a-z]` | One of those characters |
| `[!abc]` | One character that isn't one of those |

The matches are sorted. A pattern that matches nothing is left as it was typed. Names starting with a dot match only when the pattern starts with a dot. `find -name` and `grep` take their own patterns, so those words are left alone.

### Variables

| Written | What it is |
| ------- | ---------- |
| `NAME=value` | Sets a variable (no spaces around `=`). |
| `$NAME`, `${NAME}` | Its value. Use `${NAME}` when letters follow: `${NAME}s`. An unset variable is empty. |
| `export NAME=value` | Sets it too. `export` alone lists every variable. |
| `unset NAME` | Removes it. |

The shell keeps some itself:

| Variable | What it holds |
| -------- | ------------- |
| `$HOME` | Your home: `/` in Terminal, the project folder in Code |
| `$PWD` | The folder you're in |
| `$OLDPWD` | The folder you were in before (`cd -` goes back to it) |
| `$USER` | Your username |
| `$?` | The exit status of the last command (see [Chaining](#chaining-and-exit-statuses)) |

In a script there are also `$1` to `$9`, `$#`, `$@` and `$0`: see [Scripts](#scripts).

Each tab has its own variables. To have some in every tab, set them in the [start-up file](#the-start-up-file).

A variable's value is always one word, even with spaces in it: `X="a b"; ls $X` looks for a file called `a b`.

### Arithmetic

`$(( ))` works out whole-number arithmetic and puts the answer in the word:

```
echo $((7 * 6))            42
i=$((i + 1))               adds 1 to i
echo $(( (17 + 3) / 6 ))   3 (division rounds toward 0)
```

It knows `+ - * / %`, brackets, comparisons (`< <= > >= == !=`, giving 1 or 0), `&&`, `||` and `!`. Variables are written with or without `$`: `$((i + 1))` and `$(($i + 1))` are the same. An empty or unset variable counts as 0.

### Aliases

An alias is a short name for a command:

```
alias ll='ls -1'
alias docs='cd ~/Documents'
ll Pictures
```

`alias` alone lists them, `alias ll` shows one, and `unalias ll` removes it. An alias works anywhere a command starts, even later on the same line it was made on. Like variables, aliases belong to the tab: keep the ones you want in the start-up file.

### Comments

A `#` at the start of a word, and everything after it on the line, is left out: `ls # list here`.

### Pipes

`|` hands what one command prints to the next:

```
ls | grep -i report
cat names.txt | sort | uniq -c | sort -rn | head -n 5
```

The commands that read text (`cat`, `head`, `tail`, `grep`, `wc`, `sort`, `uniq`, `cut`, `tr`, `sed`, `base64`, `sha256sum`, `notify`) read the lines handed to them when no file is named. `ls` lists one name a line into a pipe.

Each command finishes before the next one starts. Errors, and the dimmed notes some commands print (such as "No matches."), still show on the screen: only the output goes through the pipe.

### Redirection

| Written | What it does |
| ------- | ------------ |
| `> file` | Writes the output to a file, replacing what was in it |
| `>> file` | Adds the output to the end of a file |
| `< file` | Reads the file as the command's input |
| `2> file` | Writes the errors to a file |
| `2>> file` | Adds the errors to the end of a file |
| `2>&1` | Sends the errors where the output goes |
| `/dev/null` | As a file name: throws away what's written, or reads nothing |

```
ls -1 > list.txt
date >> log.txt
grep -i toner < notes.txt
find . -name "*.tmp" 2> /dev/null
```

A file written with `>` is made if it isn't there; its folder must be.

### Chaining and exit statuses

Every command ends with an **exit status**: 0 when it succeeded, another number when it didn't. `$?` holds the last one.

| Written | Runs the second command |
| ------- | ----------------------- |
| `a ; b` | Always |
| `a && b` | Only if `a` succeeded |
| `a \|\| b` | Only if `a` failed |

```
mkdir Reports && cd Reports
cat notes.txt || echo "There are no notes yet"
grep -q toner notes.txt; echo $?      0 if notes.txt has toner, 1 if not
```

| Status | Means |
| ------ | ----- |
| 0 | Success |
| 1 | A failure, or a search (`grep`, `find`, `diff`, `test`) that found nothing or a difference |
| 2 | A mistake in how the line was written |
| 127 | No such command |
| 130 | Stopped with Ctrl+C |

`true` does nothing and succeeds; `false` does nothing and fails.

## Scripts

A script is a text file of commands, one a line, run as if typed. Scripts can also decide and repeat, with `if`, `for` and `while`. The same blocks work typed on one line at the prompt:

```
for f in *.txt; do echo "$f"; wc -l "$f"; done
```

### Running a script

| Command | What it does |
| ------- | ------------ |
| `sh tidy.sh` | Runs the script. What it changes (variables, aliases, the folder it `cd`s into) is put back when it ends. |
| `sh tidy.sh Downloads 30` | Runs it with values, which it reads as `$1`, `$2` … |
| `source aliases.sh` or `. aliases.sh` | Runs it in this tab: its variables, aliases and folder stay. |

The whole file is checked before anything in it runs. A mistake names its line: `tidy.sh: line 7: if needs fi at its end`.

A first line such as `#!/bin/sh` is a comment, so scripts from elsewhere start the same way. A line ending in `\`, `&&`, `||` or `|` goes on to the next line.

### Values

| Written | What it is |
| ------- | ---------- |
| `$1` … `$9`, `${10}` | The values given after the script's name |
| `$#` | How many values there are |
| `$@` | All of them. `"$@"` alone in a `for` or a command gives each value as its own word. |
| `$*` | All of them, as one line of text |
| `$0` | The script's name |
| `shift`, `shift N` | Drops the first value (or N): `$2` becomes `$1` |

### if

```
if [ -f notes.txt ]; then
  echo "There are notes"
elif [ -d Notes ]; then
  echo "There's a Notes folder"
else
  echo "Nothing yet"
fi
```

`if` runs a command and looks at its exit status: 0 runs the `then` part. Any command will do, not only `[`:

```
if grep -qi toner notes.txt; then echo "Order toner"; fi
if mkdir Reports; then cd Reports; fi
```

### for

```
for f in *.txt; do
  echo "== $f"
  head -n 3 "$f"
done
```

`for` runs its body once for each word after `in`, with the variable set to it. Patterns in the words are matched first. Without `in`, it goes through the script's values (`$@`).

### while and until

```
i=1
while [ $i -le 5 ]; do
  echo "Round $i"
  i=$((i + 1))
done
```

`while` runs its body as long as the command after it succeeds; `until` as long as it fails. A loop that never ends can be stopped with Ctrl+C: loops give the window a moment every few rounds, so it stays usable.

### break, continue and exit

- `break` leaves the loop it's in. `continue` goes on to the loop's next round.
- `exit` ends the script; `exit N` ends it with exit status N. Without `exit`, a script's status is its last command's.
- Typed at the prompt in Terminal, `exit` closes the tab.

### test and [ ]

`test` checks something and succeeds (0) or fails (1). `[ … ]` is the same, with a `]` at the end. Put spaces around the brackets and every part, and quote variables, so an empty one still counts as a word: `[ "$1" = "" ]`.

| Test | Succeeds when |
| ---- | ------------- |
| `-e path` | It's there |
| `-f path` | It's a file |
| `-d path` | It's a folder |
| `-s path` | It's a file with something in it |
| `-z text` | The text is empty |
| `-n text` | The text isn't empty |
| `a = b`, `a != b` | The two are the same text, or different |
| `a -eq b`, `-ne`, `-lt`, `-le`, `-gt`, `-ge` | Numbers: equal, not equal, less, less or equal, greater, greater or equal |
| `! test` | The test fails |
| `test -a test`, `test -o test` | Both pass; either passes |

### The start-up file

Each new tab first runs `/.apps/terminal/startup.sh`, if there is one, without showing its lines: only what its commands print, and any errors, appear. Keep your aliases and variables there. **File › Edit start-up file** makes it, with a few examples, and opens it. Changes apply to the next tab you open.

```
# Terminal start-up file
alias ll='ls -1'
alias docs='cd ~/Documents'
export REPORTS=~/Documents/Reports
```

### An example script

`tidy.sh` moves the files of one kind from a folder into a folder of their own:

```
#!/bin/sh
# tidy.sh FOLDER EXTENSION: moves FOLDER/*.EXTENSION into FOLDER/EXTENSION
if [ $# -ne 2 ]; then
  echo "Use: sh tidy.sh folder extension"
  exit 2
fi
cd "$1" || exit 1
moved=0
for f in *."$2"; do
  [ -f "$f" ] || continue
  mkdir -p "$2"
  mv "$f" "$2"
  moved=$((moved + 1))
done
echo "Moved $moved files into $1/$2"
```

```
sh tidy.sh Downloads pdf
```

## Commands

Every command says how it's used with `--help` (or `help` and its name): its options and an example. `help` lists them all.

### Files and folders

| Command | What it does |
| ------- | ------------ |
| `pwd` | Shows the folder you're in |
| `cd [path]` | Goes to a folder. No path: home. `cd ..` up one, `cd /` the top, `cd -` back to the folder before. |
| `ls [-a] [-1] [path…]` | Lists a folder in columns, folders in blue and files in green. `-a` shows hidden names, `-1` one a line. |
| `tree [path]` | Shows a folder and everything in it |
| `mkdir [-p] folder…` | Makes a folder. `-p` makes the folders above it too, and doesn't mind one that's there. |
| `touch file…` | Makes an empty file (a file that's there is left as it is) |
| `cp [-r] from… to` | Copies. `-r` for folders. Several files go into a folder. |
| `mv from… to` | Moves, or renames |
| `rm [-r] path…` | Moves to the Trash. `-r` for folders. A folder, or several items, asks first. |
| `open file` | Opens a file in its app |
| `stat path…` | A file's or folder's name, path, type, size (or how many items) and when it changed |
| `file path…` | What kind of file it is: text, image, PDF document, LiteOS spreadsheet… |
| `du [-s] [path…]` | How much space a folder takes, and each folder in it. `-s` only the total. |
| `df` | How full your drive is: its size, what's used and what's free |

### Reading and searching

| Command | What it does |
| ------- | ------------ |
| `cat [file…]` | Shows files, one after another |
| `head [-n N] [file]` | The first 10 lines (or N) |
| `tail [-n N] [file]` | The last 10 lines (or N) |
| `grep [-i] [-v] [-q] pattern [path]` | Lines that match a pattern (a regular expression), in a file, in every file of a folder (with file name and line number), or in the lines handed to it. `-i` ignores case, `-v` gives the lines that don't match, `-q` prints nothing (for `if` and `&&`: only the exit status counts). With no path and nothing handed to it, it searches the folder you're in. |
| `find [path] [-name pattern]` | Files and folders by name, everything under a folder (`*` and `?`) |
| `diff file1 file2` | How two files differ, line by line: the lines taken out in red with `-`, the lines put in in green with `+`, three lines around each change |

### Text tools

| Command | What it does |
| ------- | ------------ |
| `echo [-n] text…` | Prints the text |
| `printf format [value…]` | Prints values in a format. `%s` text, `%d` a whole number, `%.2f` a number with 2 decimals, `%x` hex, `%5s` padded to 5 (`%-5s` on the right), `%05d` padded with zeros, `\n` a new line, `\t` a tab. The format is used again while values are left. |
| `wc [-l] [-w] [-c] [file…]` | Counts lines, words and characters |
| `sort [-r] [-n] [-u] [-f] [file…]` | Sorts lines. `-r` reverse, `-n` by number, `-u` each line once, `-f` ignoring case. |
| `uniq [-c] [-d] [-u] [-i] [file]` | Leaves out a line that repeats the one before (sort first to catch them all). `-c` counts them, `-d` only lines that repeat, `-u` only lines that don't, `-i` ignoring case. |
| `cut -f list [-d x] [file]` | Picks fields from each line, separated by tabs, or by `x`. A list is `1,3`, `2-4`, `3-` or `-2`. |
| `cut -c list [file]` | Picks characters from each line |
| `tr set1 set2` | Changes characters in the lines handed to it: `tr a-z A-Z`. Sets take ranges and classes: `[:upper:]`, `[:lower:]`, `[:digit:]`, `[:alpha:]`, `[:alnum:]`, `[:space:]`, `[:punct:]`. |
| `tr -d set` | Deletes the characters |
| `tr -s set` | Squeezes each run of one of the characters into one |
| `sed script [file…]` | Edits lines as they go through (see below) |
| `base64 [-d] [file]` | Encodes as base64, or decodes it |
| `sha256sum [file…]` | A file's SHA-256 checksum, to check it's the file you expect |

**sed.** A script is one or more commands, apart by `;`:

| Command | What it does |
| ------- | ------------ |
| `s/find/replace/` | Replaces the first match on each line. Add `g` for every match, `i` to ignore case, `p` to print the line. In the replacement, `&` is what matched and `\1` the first group. Another separator works too: `s#a/b#c#`. |
| `d` | Deletes the line |
| `p` | Prints the line (with `-n`, only these lines are printed) |

A command can be given lines to work on: a number (`3d`), `$` for the last line, a pattern (`/^#/d`), or two with a comma (`2,5d`, `/start/,/end/p`).

| Option | What it does |
| ------ | ------------ |
| `-n` | Prints only what `p` picks |
| `-i` | Changes the files themselves instead of printing |
| `-e script` | Adds a script; use it several times for several |
| `-E` | Patterns as in JavaScript: `( ) + ? |` without backslashes. Without it, groups are written `\( \)` as in basic sed. |

```
sed -i 's/colour/color/g' report.txt
sed -n '/total/p' figures.txt
sed '1d' marks.csv | cut -d , -f 2
```

### Dates, numbers and waiting

| Command | What it does |
| ------- | ------------ |
| `date [-u] [+format]` | The date and time. `-u` in UTC. A format such as `+%Y-%m-%d` (2026-12-02) or `+%H:%M` (09:30): `%Y` year, `%m` month, `%d` day, `%e` day without a zero, `%H` hours, `%I` hours (12-hour) with `%p` AM or PM, `%M` minutes, `%S` seconds, `%A` and `%a` the weekday, `%B` and `%b` the month, `%j` day of the year, `%s` seconds since 1970, `%F` and `%T` the date and time together. |
| `seq [first [step]] last` | Counts: `seq 5`, `seq 0 5 100`, `seq 10 -1 1`, `seq 1 0.5 3` |
| `sleep time` | Waits: `5` seconds, `1.5`, `2m`, `1h` (an hour at most) |

### Archives and the Trash

| Command | What it does |
| ------- | ------------ |
| `zip [-r] [-q] archive.zip path…` | Makes a ZIP archive. `-r` for folders, `-q` without listing each file. `.zip` is added to the name if it's missing. |
| `unzip [-l] archive.zip` | Lists what's in an archive |
| `unzip [-d folder] [-o] [-q] archive.zip` | Extracts it into the folder you're in, or into `folder` (made if it isn't there). Files that are there already stop it before anything is written; `-o` replaces them, and the old ones go to the Trash. |
| `trash` | Lists what's in the Trash, numbered, with when it was deleted and where from |
| `trash restore 2`, `trash restore name` | Puts items back where they were |

`zip` and `unzip` use the same engine as [Archives](README.md#archives), with the same limits an administrator sets: how many items, how much in all, how large one file, and how much a file may grow (zip bombs). An extraction never takes more than a third of your free space. `unzip` reads ZIP archives only; open others in Archives. Unsafe names (`../`) and links are left out.

### The desktop

| Command | What it does |
| ------- | ------------ |
| `ps [-a]` | The open windows: an ID such as `w3`, the app, its state (in front, open, minimised, maximised, asleep, starting, not responding), how long ago it opened, and its title, with unsaved changes and this window marked. `-a` adds what LiteOS runs in the background. |
| `kill id…`, `kill app…` | Closes windows by ID, or every window of an app, as their close buttons do: unsaved changes ask first. |
| `kill -f …` | Closes them without asking. If one has unsaved changes, a dialog asks first, as they'll be lost. |
| `apps` | The apps you can open: ID, name, the files each opens, and which are open |
| `launch app [path]` | Opens an app by its ID or name, with a file or folder: `launch documents Documents/plan.ldoc` |
| `notify [-t title] [-s] [-e] text` | Shows a notification: `-s` as a success, `-e` as an error. Without text, it shows the lines handed to it. |
| `users` | The accounts whose drives you may open (administrators, see [Paths](#other-accounts-drives-administrators)) |

### The shell itself

| Command | What it does |
| ------- | ------------ |
| `help [command]` | Lists the commands, or says how one is used |
| `history [N]` | The lines typed before, numbered (the last N) |
| `clear` | Clears the tab |
| `env` | Lists the variables |
| `export`, `unset` | Set and remove variables (see [Variables](#variables)) |
| `alias`, `unalias` | Make and remove aliases (see [Aliases](#aliases)) |
| `which name…` | Says what a name runs: an alias or a command |
| `sh`, `source`, `.` | Run scripts (see [Scripts](#scripts)) |
| `test`, `[ ]` | Check something (see [test](#test-and--)) |
| `true`, `false` | Succeed or fail, doing nothing |
| `exit [N]`, `break`, `continue`, `shift [N]` | In scripts (at the prompt, `exit` closes the tab) |

### Python, PHP and Composer

These run once an administrator has approved the Python and PHP components in the [Store](README.md#store). Each downloads to the device the first time it's used.

| Command | What it does |
| ------- | ------------ |
| `python file.py` | Runs a Python file in the browser, in a sandbox: it sees the files in its own folder and saves files back there, but can't reach the rest of your drive or LiteOS. Stops after 1 minute, or with Ctrl+C. |
| `python` | The interactive Python prompt. `input()` asks in the terminal, in browsers that can pause Python while they wait (such as Chrome or Edge 137 or newer). |
| `php file.php [args]` | Runs a PHP file the same way, with its project's files copied in. `php -r 'code'`, `php -l`, `php -m` and `php -i` work too. |
| `php -S localhost:8000` | PHP's development server, on a `localhost` only LiteOS windows on this device can reach. Ctrl+click the address it prints to open it in the Browser; Ctrl+C stops it. |
| `composer command` | Composer: `install`, `require`, `update`, `remove`, `dump-autoload` and the rest, in the folder you're in. Packages come through LiteOS from package hosts only. |

What each copies in, what's saved back, and what isn't available is on the [Code](code.md#running-python-and-php) page. In Terminal the copy is the script's own folder with its subfolders, except at the top of the drive and in its own folders (Desktop, Documents and so on), where it's only that folder's files.

### In Code

Code's terminal is the same shell inside the project folder: `/` is the project folder, and paths can't leave it. `open` opens a file in a tab, and `run` refreshes the live preview. Code can have several terminals open in its panel. There's no start-up file, `~name`, or `exit` to close a tab there.

## Limits

These keep the shell light enough for a thin client.

- **Not here:** running in the background (`&`), command substitution (`$( )` and backquotes: use a variable, or a pipe), `read`, functions, `case`, and splitting variables into words. A line with `&`, `$( )` or backquotes says they aren't supported.
- **Pipes run one command at a time.** Each command finishes before the next starts, so `sleep 10 | echo hi` waits ten seconds.
- **Line by line.** Commands handle text as lines, so `tr` can't join lines (`tr '\n' ' '`), and a `printf` without `\n` still ends its line.
- **Sizes.** A command shows up to 1,000 lines on the screen ("output cut at 1,000 lines"); a pipe or redirection carries up to 100,000. `find`, `grep` and `tree` look at up to 5,000 items; `grep` skips files over 2 MB and files that aren't text. `base64` and `sha256sum` read files up to 100 MB. `seq` counts up to 100,000 numbers, and `sleep` waits an hour at most. Scripts may run scripts 20 deep.
- **Trash, not deletion.** `rm`, `unzip -o` and `kill` never delete for good: files go to the Trash, where `trash restore` gets them back.

## Examples

```
# How much space each folder in Documents takes
du Documents

# How many text files, and how many lines in them
ls *.txt | wc -l
cat *.txt | wc -l

# Names that appear most often in a list
sort names.txt | uniq -c | sort -rn | head -n 5

# The second column of a CSV file, without its heading
sed 1d marks.csv | cut -d , -f 2

# Copy every report from 2026 into one folder
mkdir -p Reports-2026 && cp *2026*.ldoc Reports-2026

# Zip a folder, check it, and move the folder to the Trash
zip -r photos.zip Photos && unzip -l photos.zip && rm -r Photos

# A reminder in 25 minutes
sleep 25m; notify -t Break "Time for a break"

# Close every Files window
kill files
```
