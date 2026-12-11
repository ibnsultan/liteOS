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

## Store

![Store](../assets/apps/store.png)

Where apps from a store, and the components apps use, come from. It's laid out in **Home**, **Apps**, **Components** and **Installed**, with **Settings** for administrators.

- **Apps:** what's approved on this server, with what each app can use: files you open with it, its own folders, your whole drive, your camera and microphone, or the clipboard. Administrators and standard accounts install the ones they want, and remove them again; Local accounts and the guest see the apps an administrator chose for them.
- **Components:** the runtimes and models apps use, such as Python and PHP for Code and Terminal, and background removal for Photos. A component can have several builds (Python core or full, PHP 8.3, 8.4 or 8.5); you use the default build unless you pick another. Components download to the device you're using and stay there for every account on it. A device keeps one build of each, and asks before swapping it. A download carries on when the Store closes.
- **Installed:** your store apps and the components on this device, with their size, to remove.

Administrators also:

- set the store's address (Settings);
- approve an app or a component's build, update it, roll it back to the version before, or remove it. Each download is checked against the size and checksum the store lists, and an update that asks for more than before waits for approval again;
- choose the default build of a component;
- under **Installed › System apps**, switch LiteOS's own apps off or on for everyone. A switched-off app leaves every account's launcher, dock and Open with until it's switched back on. Files, Settings and the Store are always on.

Apps from a store run sandboxed, away from your account: they see the files you open or save with them, and the folders and rights the administrator approved, and nothing else. See [App reference](development/reference.md#store-apps) for how they're built.

## Notes

![Notes](../assets/apps/notes.png)

> **Still in development.** Notes and Whiteboard are getting a full revamp.

Quick notes. Each note is a text file in the **Notes** folder of your drive, so it can also be opened in Code or any other text app. Notes save on their own as you type. Search finds notes by their text.

## Notepad

![Notepad](../assets/apps/notepad.png)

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
- **Marking up:** highlight, draw and add text in five colours, add pictures, and sign with a signature you draw, type or take from a picture (kept for next time).
- **Notes and bookmarks:** every mark is listed in the Notes tab, and any mark can have a note (the Note button on the mark, or the pencil in the list), saved into the PDF. Bookmark a page with Ctrl+D; bookmarks are your own and don't change the file. A click on either goes back to it.
- **Forms:** fill in text fields, check boxes, lists and the rest, and save them into the file.
- **Organise pages:** reorder by dragging, rotate, delete, insert blank pages, pages from another PDF or pictures, pull pages out into a new PDF, and split every few pages or at each bookmark.
- **Page colour:** Original, Dark or Sepia in the Page layout menu. The text and paper change colour; pictures keep theirs.
- **Read aloud** (the speaker button, or Ctrl+Shift+U) reads the page, or from the text you pick, with the voices your computer has, marking each word as it's said, and goes on to the next page. Pause, the voice and the speed are on its bar.
- Print, save, save a copy, and see the document's properties. Password-protected PDFs ask for their password.
- F6 moves between the toolbar, the side pane and the pages, and screen readers hear each page by its number.
- A damaged PDF opens as far as it can, with a note saying what could be read. A scanned PDF says that its text can't be selected, found or read aloud.

Scripts inside a PDF never run, links to the web ask before they open, and attached files are saved to your drive, never opened by the viewer.

## Code

A code editor laid out like a desktop IDE, with a live preview for HTML and Markdown, a console and a terminal. It runs Python and PHP files, Composer, and PHP or HTML sites as web apps, all in the browser. See [Code](code.md).

## Media

![Media](../assets/apps/media.png)

Plays photos, music and videos from your drive, and live TV.

- Play a file, a whole folder or a queue, and make playlists
- Add subtitles to a video, and save a frame to the Pictures folder
- A mini player and full screen
- Live TV: add a stream or a playlist address and its channels appear in the list

## Photos

![Photos](../assets/apps/photos.png)

Edits pictures: JPEG, PNG, WebP, GIF, BMP and AVIF. Photos opens on All photos, your pictures from anywhere on your drive, newest first; click one to edit it, and the arrow at the top left brings you back. You can also choose Edit on a picture in Files, on the desktop, or in Media's photo viewer (the pen button), or Open a picture from somewhere else. Media still opens pictures when you double-click them.

- Crop: drag the frame's corners and sides, or move it. The aspect ratio button under the picture shows a row of ratios (Free, Original, Square, 9:16, 16:9 and more); pick one, then Done. With the frame picked, the arrow keys move it and Shift and the arrows change its size.
- Straighten with the ticked slider under the picture (double-click it for 0°); the picture grows just enough to leave no empty corners. Turn left and right ([ and ]) and flip across or upside down.
- Adjust: sliders for brightness, exposure, contrast, highlights, shadows and vignette, and for saturation, warmth, tint and sharpness. Double-click a slider to set it back to 0.
- Mark up: the bar under the picture has a pen, a highlighter, shapes, text, blur, pixelate (to hide faces or numbers) and an eraser. Choose a tool again to pick its colour and size, and the kind of stroke: the pen draws freehand, with arrowheads, or straight lines and arrows; the highlighter freehand or straight; Text has its font. Shapes has a line, triangles, rectangles (square or rounded corners), a diamond, a pentagon, a hexagon, a star and a circle, each as an outline, filled, or with a light fill, and with a normal, dashed, dotted, sketchy or spongy line (Shift keeps a shape regular).
- Retouch: Spot fix takes out a spot or something small you brush over, filling it from what's around it; Red eye darkens a red pupil you click.
- Background: blur what's behind the subject, take it out (saved as PNG so it stays see-through) or replace it with a colour. The first time you choose one, Photos finds the subject itself, with the background-removal model an administrator approved in the [Store](#store); it's downloaded to the device once, and runs there. Without a model, or to correct what it found, paint over what to keep with the subject brush (Erase takes back too much).
- Properties (the info button at the top, or Alt+Enter): the picture's name, where it is, its type, its size in pixels and on disk, and when it was changed.
- Filters: Auto enhance sets the light and colour for you; the filters show your picture in each, and Strength sets how much of the one you chose.
- Undo, Redo and Reset at the top left; Before and after (or holding \\) shows the picture as it was. Nothing changes the picture until you save.
- Save options: Save (over the picture; the one before goes to the Trash), or Save as copy, a new picture: choose its name ("(edited)" to start with), the folder, JPEG, PNG or WebP, the quality and the size (width and height, or a scale).
- Cancel closes Photos, asking first if there are edits you haven't saved.
- Large pictures: one over 16 megapixels (a phone's 48-megapixel photo) is opened on the LiteOS server, so it's quick on a small computer, and saved at its full size. Saving it takes a little longer and shows how far it has got.
- Resize several pictures at once: select them in Files and choose Resize pictures. Pick Small, Medium, Large or Phone, a width and height of your own, or a percentage; whether pictures may only get smaller, whether to replace the originals (they go to the Trash) or save copies beside them ("Beach (Small).jpg"), and the format.
- Keyboard: Tab moves between the bar, the tools and the panes; in a group of buttons (the tools, the colours, the shapes, the filters, your photos) the arrow keys move and Home and End go to its ends. A screen reader hears the picture's name and size, each tool and slider with its value, and what each edit did. With high contrast on (Settings, Accessibility), Photos is solid black or white, with what's chosen filled in the accent colour.

## Browser

![Browser](../assets/apps/browser.png)

Browses the web in tabs.

- A new tab page with shortcuts and your most visited sites, and a choice of search engine: Google, Bing, Brave Search or Wikipedia
- Bookmarks: the star in the address bar (Ctrl+D) keeps a page, the bookmarks bar shows them (Ctrl+B), and the Bookmarks page (Ctrl+Shift+O) arranges them
- Find in page (Ctrl+F, then F3 or Ctrl+G for the next match), with every match marked
- Zoom (Ctrl+plus, Ctrl+minus, Ctrl+0), kept for each site; the badge in the address bar shows the level
- History (Ctrl+H), reopening a closed tab (Ctrl+Shift+T), and printing (Ctrl+P)
- Private windows (Ctrl+Shift+N), which keep no history, no tabs for next time and no list of downloads
- Downloads (Ctrl+J) are saved to the **Downloads** folder of your drive, or a folder you pick; they never go to the computer's own Downloads. Save a page, a link, a picture, or a video or sound, straight to your drive
- A JSON viewer: an API's answer shows as text in LiteOS's colours, with a Pretty-print switch
- `localhost`: a server started on this device with `php -S` in [Code](code.md) or [Terminal](terminal.md) opens at its `http://localhost:<port>` address, with back, forward and reload working as for any site
- Browser settings: the search engine, what opens on start-up (the new tab page, the tabs from last time, or a page of your own), the bookmarks bar, Pretty-print, zoom for each site, history, and where downloads go

Some sites refuse to be shown inside another page. On a LiteLink device the LiteOS Frame Helper lets them load normally; elsewhere, a card says the site can't be shown here.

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

**Keep on top** (the button beside History, or Alt+Up) shows Standard in a small window at the top right of the screen that stays above your other windows; the same button, or Alt+Down, goes back. Screen readers hear the display after each key, and the high-contrast themes outline every key.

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

## Sound Recorder

![Sound Recorder](../assets/apps/recorder.png)

Records sound from a microphone. Recordings are kept in **Music › Recordings**, or the folder you choose in Settings.

- Record, pause and go on, and stop to save, with the time and a live waveform as you go (R, or Ctrl+R, starts and stops; Space pauses).
- Keep on top (the button at the bottom right while recording, or File › Keep on top): the recording shrinks to a small window that stays above your other windows, with the time, the waveform and the marker, stop and pause buttons. The arrows at its top left, or Escape, bring the whole of Sound Recorder back; stopping does too.
- Your recordings are listed with when they were made and how long they are. Pick one to play it, with its waveform to seek in, 10-second jumps and a speed from 0.5× to 2×.
- Rename (F2), Show in Files and Delete (to the Trash) are beside a recording's name.
- Markers: press M (or the flag button) while recording or playing to mark a moment. They show on the waveform and in a list under the player, where you can jump to one, rename it or delete it.
- Zoom: the + and - buttons under the waveform (or the + and - keys, or Ctrl and the mouse wheel) zoom in to see a part closely; the bar under it, or the wheel, moves along.
- Trim (the scissors beside the name): drag the two handles, or drag across the waveform, to choose a part, then either keep it or cut it out. Play to hear what is kept, then Save as new (a new recording, "(trimmed)") or Save over (the original goes to the Trash). Markers move with the sound. WebM and WAV recordings are trimmed in the browser without re-encoding, so nothing is lost; MP3, M4A, OGG and FLAC are trimmed on the LiteOS server.
- A recording cut short, because the window or the browser closed, is saved the next time Sound Recorder opens.
- Settings (the button beside New recording): the recording format (WebM, or MP3, M4A and WAV, made on the LiteOS server when you stop), the quality (Low for speech, Medium, High for music; for WAV, the sample rate), the microphone, noise suppression and echo cancellation, the folder recordings are saved to, and whether new recordings are numbered ("Recording 3") or named by date and time. If the chosen folder is moved or deleted, recordings go back to Music › Recordings and Settings say so.
- Under the record button you can choose the microphone and see its level before you start. The level shows once the browser has been allowed to use the microphone; until then, Check the microphone asks for it.

The browser asks for permission to use the microphone the first time.

## Terminal

![Terminal](../assets/apps/terminal.png)

A command line for your files, in tabs: pipes, redirection, variables, aliases, scripts with `if`, `for` and `while`, and commands for text, archives, the Trash and the desktop, with `python`, `php` and `composer` once an administrator approves them. Nothing typed runs on the server. See [Terminal](terminal.md).

## Coming next

### In development

**Notes** and **Whiteboard** are getting a full revamp. They keep working in the meantime.

### Still to come

| App            | What's next                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------- |
| Calculator     | Currency conversion, once apps can read data from the web                                                    |
| System Monitor | The LiteLink device's own processor, memory and network (waiting on LiteLink)                                  |
