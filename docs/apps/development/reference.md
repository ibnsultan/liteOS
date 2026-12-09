# App reference

What an app is made of, and the SDK it uses to talk to the desktop. For a walk-through, start with [Building an app](new-app.md).

## Where an app lives

```
public/assets/apps/<id>/            the package: manifest.json, the icon, the entry page, scripts and styles
```

An app with a reverse-domain id (`com.example.hello`) is a package of static files: its window opens its entry page
at `/apps/<id>/index.html`, and that page loads the SDK from `/sdk/v1/` (see *The entry page* below). LiteOS's own
apps, with short ids, have a Blade window page in `resources/views/apps/<id>.blade.php` instead.

After adding or changing an app, reload the desktop. An app whose manifest has a problem is left out, and the reason is written to `storage/logs/laravel.log`.

## manifest.json

| Field | Required | What it does |
| ----- | -------- | ------------ |
| `id` | yes | The app's id, also its folder name and address (`/apps/<id>`). Lowercase letters, digits, dots and dashes. Use a reverse-domain id such as `com.example.hello`. |
| `name` | yes | Shown in the launcher, the dock, window titles and notifications. |
| `version` | yes | Your version, for example `"1.0.0"`. Read back as `OS.app.version`. |
| `entry` | yes | The entry page, for example `"index.html"`, which the window opens. |
| `sdk` | no | The SDK range the app was built for, such as `"^1.0"`. The store will refuse an app the running SDK doesn't satisfy. |
| `icon` | yes | The icon file in the package, for example `"icon.svg"`: 64 × 64, no background. |
| `opens` | no | File types the app opens, without dots: `["txt", "md"]`. Used for double-click and **Open with**. When two apps list a type, the built-in one is the default. |
| `window.size` | no | `[width, height]` of a new window. Default `[960, 640]`. |
| `window.minSize` | no | `[width, height]` the window can't be made smaller than. Default `[360, 240]`. |
| `window.material` | no | `"mica"` for a frosted window over the wallpaper while Transparency effects is on; otherwise solid. |
| `window.chrome` | no | `"standard"` (LiteOS draws the title bar, the default) or `"custom"` (the app draws its own). |
| `window.single` | no | `true` to allow one window only: opening the app again brings it forward. |
| `window.reportsReady` | no | `true` to show the opening screen until the app calls `OS.win.loaded()`. |

`summary`, `author`, `category` and `permissions` are part of the store format. Set them, though nothing checks them yet.

## The entry page

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Hello</title>
<link rel="stylesheet" href="/sdk/v1/ui.css">
<link rel="stylesheet" href="hello.css">
</head>
<body>
  ...the app's markup...
<script src="/sdk/v1/liteos.js"></script>
<script src="app.js"></script>
</body>
</html>
```

`/sdk/v1/ui.css` is LiteOS's look, and `/sdk/v1/liteos.js` the SDK, both the same code LiteOS's own apps load. Links
in the page are relative to the app's folder. Put all script in files: the page may run scripts from LiteOS's address
only, so inline `<script>` blocks and `onclick=` attributes don't run.

## The window page (LiteOS's own apps)

```blade
<x-layout-window app="com.example.hello" title="Hello" :styles="['hello.css']" :scripts="['app.js']">
  ...the app's markup...
</x-layout-window>
```

| Attribute | What it is |
| --------- | ---------- |
| `app` | The app id. |
| `title` | The page title. |
| `:styles` | Your stylesheets, relative to the package folder. |
| `:scripts` | Your scripts in load order, relative to the package folder. Default `['app.js']`. |
| `:shared` | Scripts LiteOS shares between apps, relative to `public/assets/js/`, loaded before yours: `['shell/commands.js', 'shell/shell.js']` gives an app the shell Terminal and Code use (`window.LOS_shell`). |

The layout loads LiteOS's styles and the SDK before your files. Its classes, such as `btn`, `btn-primary` and `input`, follow the user's theme, text size and contrast settings.

## The SDK

Start your code with `LiteOS.ready((OS) => { ... })`. It runs once the page and the theme are ready, and hands you the SDK as `OS`.

### Start-up

| | |
| - | - |
| `OS.args` | What the app was opened with, for example `{ path: '/Documents/a.txt' }`. |
| `OS.user` | The signed-in user: `name`, `username`, `role`, and `can`, what the account may do. |
| `OS.settings` | The user's settings, such as `theme` and `textSize`. |
| `OS.inShell` | `true` inside a desktop window, `false` when the page is opened on its own. |
| `OS.app` | The running app: `{ id, name, version }`. |
| `OS.version` | The SDK's version, `"1.0.0"`. |
| `OS.kinds` | File types by group: `{ image, video, audio, text }`, each a list of extensions. |

### App storage: `OS.storage`

The app's own data, per user, kept out of sight in the user's drive (a guest's in its browser).

| | |
| - | - |
| `get(key)` / `set(key, value)` / `remove(key)` / `keys()` | Small values JSON can hold. |
| `file(name)` | For larger data: `{ path, read(), write(text) }`. `read()` gives `null` when there is none yet. |

### The window: `OS.win`

| | |
| - | - |
| `setTitle(title)` | Names the window. |
| `setDirty(dirty)` | Marks unsaved changes; closing the window then asks first. |
| `setMenus(menus)` | The app's menus in the top bar: `[{ label, items: [{ label, key, action }] }]`. |
| `loading(text, progress)` / `loaded()` | With `reportsReady`: a line of text on the opening screen, then remove it. |
| `close()` | Closes the window. |
| `dragRegion(el, isHandle)` | Makes an element drag the window, for a custom title bar. `isHandle(target)` can limit which parts start a drag (not its buttons, say). |
| `controlsWidth` | With `chrome: "custom"`, the width the window buttons take at the right of the title bar, to leave clear. |
| `resize(width, height)` | Asks for another window size, kept from its top left. |
| `compact(on, { width, height })` / `isCompact` | Compact view: the window becomes small (320 × 200 if no size is given), moves to the top right and stays above the other windows, like Clock's Keep on top timer. It can be moved and resized but not maximised. `compact(false)` puts it back where it was. |
| `onArgs(fn)` | For a `single` app opened again with arguments (a file): `fn(args)` gets them instead of the page reloading. An app with several windows gets them too when it's opened with `newTab` (the Browser takes a `url` as a new tab). |
| `keepState(fn)` / `restored` | Before the window reloads (F5, or LiteOS restarting), `fn()` returns a small object of state; `OS.win.restored` gives it back once in the new page. Never put file contents in it. |
| `setItem({ kind, name })` | What the window has open, for usage tracking: `{ kind: 'file', name: path }` or `{ kind: 'site', name: 'example.com' }` (a domain only). |
| `preview(fn)` | For apps that draw on a canvas: `fn()` returns the canvas to show on the window's card in the taskbar previews. |

### Files: `OS.fs`

| | |
| - | - |
| `read(path)` | Reads a text file: `{ content, entry }`. |
| `write(path, content)` | Saves text, creating or replacing the file. |
| `list(path)` / `stat(path)` | A folder's entries, or one entry. |
| `mkdir(path)`, `rename(path, name)`, `move(paths, dest)`, `copy(paths, dest)`, `remove(paths)` | Make, rename, move, copy, or move to the Trash. |
| `upload(dir, files)` | Uploads files (`File` objects) into a folder. |
| `rawUrl(path)` | A URL for a file's bytes, for `<img>`, `<video>` or `fetch`. It answers byte ranges, so a large file can be read in pieces. |
| `readBlob(path)` / `writeBase64(path, base64)` | Reads a file's bytes as a `Blob`, or saves bytes given as base64. |
| `recent()` / `search(query)` | Recently opened files, or files found by name. |
| `usage()` | The drive's `{ used, quota }` in bytes. |
| `trash.list()`, `trash.restore(ids)`, `trash.purge(ids)` | What's in the Trash (`{ id, name, original, type, size, deletedAt }`), putting items back, and deleting for good. |
| `isUsb(path)` | Whether a path is on a USB drive (see [Apps on a LiteLink device](litelink.md)). |
| `owners()` / `otherOf(path)` | For an administrator allowed to open other accounts' files: the accounts whose drives may be opened, and whether a path is in one. Such a path is written `user:<username>:/Documents`; every call above takes it, read-only. |

### Dialogs: `OS.dialog`

| | |
| - | - |
| `open({ title, accept })` | LiteOS's Open window. Returns the chosen path, or `null`. |
| `save({ title, defaultName, ext })` | LiteOS's Save window. Returns the path to save to, or `null`. |
| `folder({ title })` | Choose a folder. |
| `confirm({ title, message, okLabel, danger })` | `true` or `false`. |
| `prompt({ title, label, value })` | The text entered, or `null`. |
| `alert({ title, message })` | A message with an OK button. |

### Windows: `OS.tasks`

| | |
| - | - |
| `list()` | The open windows: `{ id, app: { id, name }, title, dirty, min, max, focused, asleep, starting, responding, opened }`. |
| `services()` | What LiteOS keeps running in the background: `{ id, name, detail, since }`. |
| `watch(fn)` | `fn(list)` whenever a window opens, closes or changes. Returns a function that stops it. |
| `focus(id)` | Brings a window to the front. |
| `close(id)` / `end(id)` | Closes a window as its close button does (asking about unsaved changes), or without asking. Ask the user before `end`. |

### Fonts: `OS.fonts`

| | |
| - | - |
| `list()` | A promise of the fonts the user installed (from Character Map): `{ family, style, weight, italic, file }`. They are already usable by `font-family` in your page. |

### Everything else

| | |
| - | - |
| `OS.notify(message, opts)` | A notification from the desktop. `opts` is a type (`'info'`, `'success'`, `'error'`) or `{ type, title, image, actions: [{ label, action }] }`. |
| `OS.open(appId, args)` | Opens another app, for example `OS.open('documents', { path })`. With `newTab: '1'` in `args`, an app with several windows that uses `onArgs` gets the arguments in its window that was in front last, and a new window opens only when none is open: `OS.open('browser', { url, newTab: '1' })` opens a link as a new Browser tab. |
| `OS.openFile(path)` | Opens a file in its default app. |
| `OS.saveSettings(changes)` / `OS.onSettings(fn)` | Change the user's settings, or hear when they change. |
| `OS.menu(items, at)` | A context menu at a mouse event. |
| `OS.icon(name, size)` | One of LiteOS's line icons, for toolbars. |
| `OS.sysIcon(role)` / `OS.fileTile(entry, size)` | A system icon's URL from the icon set (`'place.downloads'`), or a file's icon as an `<img>`. |
| `OS.capture` | Screenshots and recordings of the LiteOS screen: `supported()`, `take(opts)`, `record(opts)`. |
| `OS.perf` | The desktop's last 5 minutes of memory, busyness, network and frame rate: `history()`, `totals()`, `watch(fn)`. |
| `OS.session.lock()` / `OS.session.signOut()` | Locks the screen, or signs out (asking about unsaved changes first). |
| `OS.util` | Helpers: `basename`, `dirname`, `join`, `ext`, `formatSize`, `formatDate`, `escape`, `debounce`. |

USB drives, printing and the rest of a LiteLink device are covered in [Apps on a LiteLink device](litelink.md).

## Testing

- Test inside a desktop window, not only in a browser tab: dialogs, menus, the title and notifications only exist there.
- Use a test account. An app can read and write everything on the signed-in user's drive.
- Check light and dark themes, a larger text size and high contrast.
