# Apps

Every app opens in its own window on the desktop. Start one from the launcher, the dock or taskbar, or by double-clicking a file: each kind of file opens in the app made for it, and **Open with** in Files lets you choose another.

These apps have their own pages:

- [Code](code.md): a code editor with a live preview, a console and a terminal
- [Terminal](terminal.md): a command line for your files, with pipes, variables, scripts and about sixty commands
- [Documents](office/documents.md): documents with real pages, and Word files
- [Sheets](office/sheets.md): spreadsheets with formulas, and Excel workbooks
- [Slides](office/slides.md): slide decks and presentations, and PowerPoint files
- [Database](office/database.md): databases you design and fill in, saved as SQLite files

To build an app of your own, see [Building an app](development/new-app.md), and [Apps on a LiteLink device](development/litelink.md) for USB drives and printing.

Notes and Whiteboard are still in development, and a few apps have more on the way: see [Coming next](#coming-next).

## Files

![Files](../assets/apps/files.png)

The file manager. The left pane works like Explorer's: Home, the folders pinned to Quick access, This PC with your drive and any USB drives, and the Trash.

- Create folders, documents, spreadsheets, presentations and text files with **New**. They're named in place, without a dialog.
- Upload files from your computer, download them, and drag them between folders and onto the desktop.
- Cut, copy, paste, rename and move to the Trash. Items in the Trash can be restored or deleted for good.
- Sort and change the view, open the details pane, and see a file's properties.
- Pin folders to Quick access, and set a picture as the wallpaper.
- **Compress to ZIP**, and **Extract Here** or **Extract To** for archives, in the right-click menu (see [Archives](#archives)).
- **Open in Terminal** on a folder opens a [Terminal](terminal.md) tab there.
- Administrators can open other accounts' drives, read-only, under This PC, when Settings allows it (see below).

## Settings

![Settings](../assets/apps/settings.png)

Where you set up LiteOS and your account. It's grouped like this:

- **System**: display and night light, sound, notifications and Focus, power, storage, and the device's specifications
- **Bluetooth & devices**: Bluetooth devices, USB drives, printers and the mouse pointer
- **Network & internet**: Wi-Fi, Ethernet and VPN
- **Personalisation**: background, colours and theme, the dock or taskbar, desktop icons
- **Apps**: installed apps, and which app opens each kind of file
- **Accounts**: your details, your password, and, for administrators, other users, the guest account, and whether administrators may open other accounts' files (off to start with; each opening is logged and the owner is told)
- **Time & language**: time zone, clock format, language and keyboard
- **Accessibility**: text size, pointer size, contrast, animations and more

Device settings such as Bluetooth, network and printers only work when LiteOS runs on a LiteLink device. On an ordinary computer they're shown greyed out.

## Notes

![Notes](../assets/apps/notes.png)

> **Still in development.** Notes and Whiteboard are getting a full revamp.

Quick notes. Each note is a text file in the **Notes** folder of your drive, so it can also be opened in Code or any other text app. Notes save on their own as you type. Search finds notes by their text.

## Notepad

Plain text files. Text files (.txt, .log) open here when you double-click them, on every account, Guest and Local accounts included. Code is still there for full accounts under **Open with**.

- One file per window. **New**, **Open**, **Save** and **Save as** are in the File menu.
- Find (Ctrl+F) and Replace (Ctrl+H), with Match case. Go to a line with Ctrl+G, and put in the time and date with F5.
- Word wrap, zoom (Ctrl+plus, Ctrl+minus, Ctrl+0, or Ctrl and the mouse wheel) and the status bar are in the View menu, and stay as you leave them.
- A file keeps its line endings, Windows (CRLF) or Unix (LF), when it's saved. You can change them in the View menu.
- Files up to 5 MB open.

## PDF Viewer

![PDF Viewer](../assets/apps/pdf.png)

Reads, marks up and arranges PDF files. Large files open quickly: only the pages you look at are read.

- **Home:** a greeting, the tools (Combine files, Pictures to PDF, Split, Organise pages, Fill & sign, Mark up, Print), recent files as previews with stars, and your folders and drives to browse for PDFs. Drop PDFs or pictures anywhere on the window to open or combine them.
- **Reading:** thumbnails, the outline, attached files and layers in the side pane; zoom, fit and rotate; one page, two pages or book view, scrolling down, across or a page at a time; find with every match marked; page labels (i, ii, iii); back and forward through links (Alt+Left, Alt+Right); presentation view (F5); each file opens where you left it.
- **Marking up:** highlight, draw and add text in five colours, add pictures, and sign with a signature you draw, type or take from a picture (kept for next time). Every mark is listed in the Notes tab.
- **Forms:** fill in text fields, check boxes, lists and the rest, and save them into the file.
- **Organise pages:** reorder by dragging, rotate, delete, insert blank pages, pages from another PDF or pictures, pull pages out into a new PDF, and split every few pages or at each bookmark.
- Print, save, save a copy, and see the document's properties. Password-protected PDFs ask for their password.

Scripts inside a PDF never run, links to the web ask before they open, and attached files are saved to your drive, never opened by the viewer.

## Code

A code editor laid out like a desktop IDE, with a live preview for HTML and Markdown, a console and a terminal. See [Code](code.md).

## Media

![Media](../assets/apps/media.png)

Plays photos, music and videos from your drive, and live TV.

- Play a file, a whole folder or a queue, and make playlists
- Add subtitles to a video, and save a frame to the Pictures folder
- A mini player and full screen
- Live TV: add a stream or a playlist address and its channels appear in the list

## Browser

![Browser](../assets/apps/browser.png)

Browses the web in tabs.

- A new tab page with shortcuts, and a choice of search engine: Google, Bing, Brave Search or Wikipedia
- History, and downloads that are saved to the **Downloads** folder of your drive
- Save a page, a link, a picture, or a video or sound, straight to your drive

## Whiteboard

![Whiteboard](../assets/apps/board.png)

> **Still in development.** Notes and Whiteboard are getting a full revamp.

Sketch, write and mark up pictures. Draw with a pen or highlighter, add lines, arrows, rectangles, ellipses and text, and erase. There are eight colours, four line sizes, and a dotted, lined or plain background. Open a picture to draw on it. Boards are saved as PNG pictures.

## Calculator

![Calculator](../assets/apps/calculator.png)

Standard, scientific and programmer calculations, date calculations, and unit conversions, picked from the mode's name at the top. Arithmetic is exact: 0.1 + 0.2 is 0.3.

- **Standard:** the four operations, percent, square, square root and reciprocal, worked left to right as on a pocket calculator.
- **Scientific:** trigonometry in degrees, radians or gradians, powers, roots, logs, factorials, brackets and the order of operations.
- **Programmer:** hex, decimal, octal and binary side by side, byte to qword sizes, bitwise operations and shifts.
- **Date calculation:** the time between two dates, or a date plus or minus days, months and years.
- **Converters:** length, area, volume, mass, temperature, speed, time, data, energy, power, pressure and angle.

A history and a memory sit beside the keys (Ctrl+H), and the whole keyboard works. Calculator remembers the mode, units and settings you used last.

## Clock

![Clock](../assets/apps/clock.png)

Timers, alarms, a stopwatch and world clocks, chosen from the side bar.

- **Timer:** several named timers at once, each with its progress, pause and reset. **Keep on top** shows one timer in a small window at the top right of the screen that stays above your other windows; the arrows (or Escape) go back to the whole of Clock.
- **Alarm:** a time and a name, repeating on the days you pick (or once), with a sound and a snooze length. An alarm rings as a notification with **Snooze** and **Dismiss**, shown even in Do not disturb. When an alarm is due within a day, its time shows beside the date in the top bar; a click opens the Alarm page.
- **Stopwatch:** laps with the fastest and slowest marked, copying the laps, and an expanded view (Space, L and R work too).
- **World clock:** a map with the night side shaded, and the cities you add with their time and how far ahead or behind they are.

Alarms and timers ring even when the Clock window is closed, as long as LiteOS is open in a browser; alarms and timers missed while it was closed are listed when it opens again. A running timer or stopwatch keeps going while Clock is closed. Screen readers hear laps and timers as they change.

## Calendar

![Calendar](../assets/apps/calendar.png)

Your calendars, with events, repeats and reminders. Each calendar is an `.ics` file in the **Calendar** folder of your drive.

- Day, week, month and agenda views, a small month at the side, and search (Ctrl+F).
- Make an event by clicking a day or dragging over the hours; move it and change its length by dragging. Each change can be undone.
- Several calendars, each with its colour, shown or hidden. Events repeat daily, weekly on chosen days, monthly or yearly, until a date or a number of times; change one occurrence or the whole series.
- Reminders before an event ring as notifications with **Snooze** and **Open**, even with Calendar closed. The date in the top bar opens the month with the day's events.
- Open an `.ics` file to add its events, export a calendar, or subscribe to a calendar's web address (read-only, refreshed on its own).
- Time zones for events, week numbers, and printing a day, week, month or the agenda.

## Archives

![Archives](../assets/apps/archives.png)

Opens, extracts and makes compressed archives: ZIP, TAR and GZIP (`.tar.gz`, `.tgz`, `.gz`), and, read-only, 7z and RAR.

- Browse an archive's folders without extracting it, open a file from inside it, and extract everything or what you pick. When a file is already there, choose to replace it, keep both or skip it.
- Make a new archive, and add files to it or delete them from it.
- Password-protected ZIP files ask for their password.
- **Test archive** checks every file in it, and a ZIP's comment can be read and changed.
- In Files: **Compress to ZIP**, **Extract Here** and **Extract To** in the right-click menu.

Everything happens in your browser: the server never unpacks an archive. Administrators set limits on how much an archive may extract (Settings › System › Archives), so an archive made to fill the drive (a zip bomb) is stopped before it does.

## Screenshot

![Screenshot](../assets/apps/screenshot.png)

Takes pictures and recordings of the LiteOS screen.

- Capture the whole screen, a window or a region you drag, now or after 3, 5 or 10 seconds. The picture is saved to **Pictures › Screenshots** and copied to the clipboard.
- Mark it up: crop, pen, highlighter, shapes and arrows, text and blur, with undo.
- Record the screen, a window or a region as a video, with the microphone and the sound playing in LiteOS. Recordings are saved to **Videos › Recordings**.
- Keys work with the window closed: Ctrl+Alt+S or PrtSc for a screenshot, Alt+PrtSc for the window in front, Ctrl+Alt+R to start and stop a recording.

The browser asks for permission to capture the screen each time.

## System Monitor

![System Monitor](../assets/apps/monitor.png)

What's running, how LiteOS is doing, and how you use it. Open it with Ctrl+Shift+Esc or from the taskbar's menu.

- **Processes:** the open apps with their windows, which have unsaved changes and which aren't responding. Switch to, close, or end a window.
- **Usage:** when an administrator has turned it on, how long each app was used, by day, week and month, the files worked on most, and websites (by name only, never the page's address). You see only your own; administrators can see everyone's.
- **Performance:** the memory, how busy the page is, network use and the frame rate over the last few minutes.
- **Storage:** your drive's use by folder, the largest files and the Trash. Administrators also see everyone's storage.
- **Server** (administrators): the LiteOS server's versions, disk, who's signed in, and live charts of its processor, memory, disk and network.

## Character Map

![Character Map](../assets/apps/charmap.png)

Every Unicode character, to find and copy.

- Browse by Unicode block, or search by name or code (`U+00E9`, "acute"). Emoji, with their skin tones and the country flags, have their own sheet.
- A character's details: its name, code, HTML entity, UTF-8 and UTF-16, and how to type it on Windows.
- Copy one character, or build up several and copy them together. Recently used and favourites are kept.
- Show the characters in any font on the computer; the ones the font lacks are greyed.
- Open a font file (`.ttf`, `.otf`, `.woff`, `.woff2`) to see its sample, details and characters, and install it for your documents.

## Terminal

![Terminal](../assets/apps/terminal.png)

A command line for your files, in tabs: pipes, redirection, variables, aliases, scripts with `if`, `for` and `while`, and commands for text, archives, the Trash and the desktop. Nothing typed runs on the server. See [Terminal](terminal.md).

## Coming next

### In development

**Notes** and **Whiteboard** are getting a full revamp. They keep working in the meantime.

### Still to come

| App            | What's next                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------- |
| PDF Viewer     | Reading colours (dark and sepia pages) and read aloud; damaged files opened as far as they go; very large pages |
| Calculator     | Keep on top in a small window, names for screen readers on every key, high contrast; currency conversion       |
| System Monitor | The LiteLink device's own processor, memory and network (waiting on LiteLink)                                  |
