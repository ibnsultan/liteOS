# App reference

What an app is made of, and the SDK it uses to talk to the desktop. For a walk-through, start with [Building an app](new-app.md).

## Where an app lives

```
public/assets/apps/<id>/                  an app bundled with LiteOS: manifest.json, the icon, the pages, scripts and styles
storage/app/apps/<id>/<version>/          an app from a store, unpacked from its zip
```

An app with a reverse-domain id (`com.example.hello`) is a package of static files: its window opens its entry page,
and that page loads the SDK from `/sdk/v1/` (see *The entry page* below). There are two kinds:

- **Bundled**, in `public/assets/apps/<id>/`. It runs trusted, with the signed-in user's rights, at
  `/apps/<id>/<entry>`. Use this while you develop an app.
- **From a store**, installed from a zip. It runs sandboxed (see [Store apps](#store-apps)). The version in use and the
  one before it are kept.

LiteOS's own apps, with short ids, have a Blade window page in `resources/views/apps/<id>.blade.php` instead.

After adding or changing a bundled app, reload the desktop. A bundled app whose manifest has a problem is left out, and the reason is written to `storage/logs/laravel.log`. A store app's zip with a problem is refused when it's installed or approved, with the reason.

## manifest.json

| Field | Required | What it does |
| ----- | -------- | ------------ |
| `id` | yes | The app's id, also its folder name and address (`/apps/<id>`). Use a reverse-domain id such as `com.example.hello`: two or more parts joined by dots, each of lowercase letters and digits, with dashes allowed after the first part. A store app's id is at most 120 characters and can't be the name of a folder in `public/assets/apps`. |
| `name` | yes | Shown in the launcher, the dock, window titles and notifications. At most 120 characters for a store app. |
| `version` | yes | Your version, for example `"1.0.0"`. Read back as `OS.app.version`. A store app's must be three numbers, `x.y.z`. |
| `entry` | yes | The entry page, for example `"index.html"`, which the window opens. |
| `sdk` | for a store app | The SDK range the app was built for, such as `"^1.0"`: `^`, `~`, `>=`, an exact version or `*`. A store app whose range the running SDK doesn't satisfy is refused. Bundled apps aren't checked. |
| `icon` | yes | The icon file in the package, for example `"icon.svg"`: 64 × 64, no background. |
| `opens` | no | File types the app opens, without dots: `["txt", "md"]`. Used for double-click and **Open with**. When two apps list a type, the built-in one is the default. |
| `summary`, `author`, `category` | no | Shown in the Store and in Settings. The Store groups apps by `category`: `Productivity`, `Creativity`, `Developer` or `Utilities`. A store app's longer description comes from the store's catalog. |
| `permissions` | no | For a store app, what it may use beyond the files the user opens with it: see [Permissions](#permissions). Ignored for bundled apps, which run trusted. |
| `folders` | with `files.folder` | For a store app with the `files.folder` permission, the drive folders it may use, such as `["/Documents/Hello"]`. |
| `uses` | no | The [components](#components) the app may load, such as `["runtime.python"]`. |
| `glyph`, `colors` | no | A line icon's name (default `apps`) and two colours (a gradient, default grey), used where LiteOS draws the app as a glyph rather than its icon file. |
| `system` | no | For apps bundled with LiteOS only: `true` keeps the app on (administrators can't switch it off) and lets it manage every component. Files, Settings and the Store have it. |
| `kind` | no | `"app"`, the default. Components in a store have `"component"`. |
| `window.size` | no | `[width, height]` of a new window. Default `[960, 640]`. |
| `window.minSize` | no | `[width, height]` the window can't be made smaller than. Default `[360, 240]`. |
| `window.material` | no | `"mica"` for a frosted window over the wallpaper while Transparency effects is on; otherwise solid. |
| `window.chrome` | no | `"standard"` (LiteOS draws the title bar, the default) or `"custom"` (the app draws its own). |
| `window.single` | no | `true` to allow one window only: opening the app again brings it forward. |
| `window.reportsReady` | no | `true` to show the opening screen until the app calls `OS.win.loaded()`. |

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

`/sdk/v1/ui.css` is LiteOS's look, and `/sdk/v1/liteos.js` the SDK. A bundled app gets the same code LiteOS's own apps
load; a store app gets a version of the SDK that talks to the desktop through a broker (see [Store apps](#store-apps)).
Links in the page are relative to the app's folder. Put all script in files: the page may run scripts from files only
(a bundled app's from LiteOS's address, a store app's from its own folder and `/sdk/v1/`), so inline `<script>` blocks
and `onclick=` attributes don't run. WebAssembly may run.

## The window page (LiteOS's own apps)

```blade
<x-layout-window app="notes" title="Notes" :styles="['notes.css']" :scripts="['app.js']">
  ...the app's markup...
</x-layout-window>
```

Only apps with a short id, such as `notes`, have a window page; an app with a dot in its id always opens its entry page.

| Attribute | What it is |
| --------- | ---------- |
| `app` | The app id, also its folder in `public/assets/apps`. |
| `title` | The page title. |
| `:styles` | Your stylesheets, relative to the package folder. |
| `:scripts` | Your scripts in load order, relative to the package folder. Default `['app.js']`. |
| `:vendor` | Third-party libraries, relative to `public/assets/vendor/` (put there by `npm run vendor`), loaded before yours. |
| `:shared` | Scripts LiteOS shares between apps, relative to `public/assets/js/`, loaded before yours: `['shell/commands.js', 'shell/shell.js']` gives an app the shell Terminal and Code use (`window.LOS_shell`). |

The layout loads LiteOS's styles and the SDK before your files. Window pages have a script policy: the only inline script is LiteOS's own configuration, so script goes in files, and `on…=` attributes don't run. Its classes, such as `btn`, `btn-primary` and `input`, follow the user's theme, text size and contrast settings.

## The SDK

Start your code with `LiteOS.ready((OS) => { ... })`. It runs once the page and the theme are ready, and hands you the SDK as `OS`.

### Start-up

| | |
| - | - |
| `OS.args` | What the app was opened with, for example `{ path: '/Documents/a.txt' }`. |
| `OS.user` | The signed-in user: `name`, `username`, `role`, and `can`, what the account may do. A store app gets only `name`. |
| `OS.settings` | The user's settings, such as `theme` and `textSize`. A store app gets only the look: theme, accent, transparency, contrast, motion, focus ring, pointer, caption and text size, caret colour and volume. |
| `OS.system` | System settings the account may see (`{}` in a store app). |
| `OS.inShell` | `true` inside a desktop window, `false` when the page is opened on its own. |
| `OS.app` | The running app: `{ id, name, version }`. |
| `OS.version` | The SDK's version, `"1.0.0"`. |
| `OS.kinds` | File types by group: `{ image, video, audio, text }`, each a list of extensions. |

### App storage: `OS.storage`

The app's own data, per user, kept out of sight in the user's drive under `/.apps/<id>/` (a guest's in its browser). It stays when the app is removed.

| | |
| - | - |
| `get(key)` / `set(key, value)` / `remove(key)` / `keys()` | Small values JSON can hold, in `/.apps/<id>/storage.json`. |
| `file(name)` | For larger data, in `/.apps/<id>/files/`: `{ path, read(), write(text) }`. `read()` gives `null` when there is none yet. `name` is a plain file name: no folders, and not starting with a dot. |

### The window: `OS.win`

| | |
| - | - |
| `setTitle(title)` | Names the window. |
| `setDirty(dirty)` | Marks unsaved changes; closing the window then asks first. |
| `id` | The window's id, as `OS.tasks` lists it. |
| `setMenus(menus)` | The app's menus in the top bar: `[{ label, items: [{ label, key, icon, action }] }]`. An item may be `'sep'` for a line, or `{ label, items }` for a submenu. |
| `loading(text, progress)` / `loaded()` | With `reportsReady`: a line of text on the opening screen, then remove it. |
| `close()` | Closes the window. |
| `dragRegion(el, isHandle)` | Makes an element drag the window, for a custom title bar. `isHandle(target)` can limit which parts start a drag (not its buttons, say). |
| `controlsWidth` | With `chrome: "custom"`, the width the window buttons take at the right of the title bar, to leave clear. |
| `resize(width, height)` | Asks for another window size, kept from its top left. |
| `compact(on, { width, height })` / `isCompact` | Compact view: the window becomes small (320 × 200 if no size is given), moves to the top right and stays above the other windows, like Clock's Keep on top timer. It can be moved and resized but not maximised. `compact(false)` puts it back where it was. |
| `onArgs(fn)` | For a `single` app opened again with arguments (a file): `fn(args)` gets them instead of the page reloading. An app with several windows gets them too when it's opened with `newTab` (the Browser takes a `url` as a new tab). |
| `keepState(fn)` / `restored` | Before the window reloads (F5, or LiteOS restarting), `fn()` returns a small object of state; `OS.win.restored` gives it back once in the new page. Up to 32 KB; never put file contents in it. |
| `setItem({ kind, name })` | What the window has open, for usage tracking: `{ kind: 'file', name: path }` or `{ kind: 'site', name: 'example.com' }` (a domain only). |
| `preview(fn)` | For apps that draw on a canvas: `fn()` returns the canvas to show on the window's card in the taskbar previews. |

### Files: `OS.fs`

| | |
| - | - |
| `read(path, { track })` | Reads a text file: `{ content, entry }`. `track: false` keeps it out of Recent. |
| `write(path, content, { overwrite })` | Saves text, creating or replacing the file; `overwrite: false` fails instead of replacing one. |
| `list(path)` / `stat(path)` | A folder's entries, or one entry. |
| `mkdir(path)`, `rename(path, name)`, `move(paths, dest)`, `copy(paths, dest)`, `remove(paths)` | Make, rename, move, copy, or move to the Trash. |
| `upload(dir, files)` | Uploads files (`File` objects) into a folder. |
| `rawUrl(path, download)` | A URL for a file's bytes, for `<img>`, `<video>` or `fetch`. It answers byte ranges, so a large file can be read in pieces. With `download`, the browser saves it instead. |
| `objectUrl(path)` / `revokeUrl(url)` | A `blob:` URL of a file for `<img>`, `<video>` or `<audio>`, freed when the window closes or with `revokeUrl`. Works everywhere, store apps and USB drives included. |
| `readBlob(path)` / `writeBase64(path, base64)` | Reads a file's bytes as a `Blob`, or saves bytes given as base64. |
| `tree(path, { skip, limit })` | Every file and folder under a folder in one call: `{ items: [{ path, type, size, mtime }], more }`, paths relative to it. `skip` lists folder names to leave out. |
| `bundle(path, files)` | Many files of a folder in one request: a `Map` of relative path to `ArrayBuffer`. Up to 5,000 files and 64 MB a call, so ask again for any it left out. |
| `writeMany(path, files)` | Many files saved under a folder in a few requests: `[{ path, data }]`, text or `ArrayBuffer`, making missing folders. Gives how many were saved. |
| `recent()` / `search(query, kind, limit)` | Recently opened files, or files found by name; `kind` is `''`, `'image'`, `'video'` or `'audio'`. |
| `usage()` / `drives()` | The drive's `{ used, quota }` in bytes, or the storage this device has: `[{ id, name, path, kind, used, quota, icon }]`. |
| `trash.list()`, `trash.restore(ids)`, `trash.purge(ids)` | What's in the Trash (`{ id, name, original, type, size, deletedAt }`), putting items back, and deleting for good. |
| `isUsb(path)` | Whether a path is on a USB drive (see [Apps on a LiteLink device](litelink.md)). |
| `owners()` / `otherOf(path)` | For an administrator allowed to open other accounts' files: the accounts whose drives may be opened, and whether a path is in one. Such a path is written `user:<username>:/Documents`; every call above takes it, read-only. |

`tree`, `bundle` and `writeMany` work on your own drive only; on a USB drive or another account's they fail, and the app goes file by file instead.

### Dialogs: `OS.dialog`

| | |
| - | - |
| `open({ title, accept, startIn })` | LiteOS's Open window. Returns the chosen path, or `null`. `startIn` is the folder it opens in, such as `'/Documents'`. |
| `save({ title, defaultName, ext, startIn })` | LiteOS's Save window. Returns the path to save to, or `null`. |
| `folder({ title, startIn })` | Choose a folder. |
| `confirm({ title, message, okLabel, danger })` | `true` or `false`. |
| `prompt({ title, label, value, okLabel })` | The text entered, or `null`. |
| `alert({ title, message })` | A message with an OK button. |

`confirm`, `prompt` and `alert` also take a plain string.

### Windows: `OS.tasks`

| | |
| - | - |
| `list()` | The open windows: `{ id, app: { id, name, img }, title, rect, dirty, min, max, focused, asleep, starting, responding, opened }`. |
| `services()` | What LiteOS keeps running in the background: `{ id, name, detail, since }`. |
| `watch(fn)` | `fn(list)` whenever a window opens, closes or changes. Returns a function that stops it. |
| `focus(id)` | Brings a window to the front. |
| `close(id)` / `end(id)` | Closes a window as its close button does (asking about unsaved changes), or without asking. Ask the user before `end`. |

### Fonts: `OS.fonts`

| | |
| - | - |
| `list()` | A promise of the fonts the user installed (from Character Map): `{ family, style, weight, italic, file }`. They are already usable by `font-family` in your page. |
| `changed()` | After installing or removing a font: every window reads the list again. |

### Components: `OS.components`

Runtimes, models and tools from the store (see [Components](#components)). An app may load only the components its manifest lists in `uses`, and never downloads one on its own: when `has()` is false, say what's missing and offer `get()`, which asks the user first.

| | |
| - | - |
| `info(name)` | `{ id, provides, name, summary, version, size, memory, onDevice, update, downloading }`, or `null` when none is approved for this account. |
| `has(name)` | Whether it's on this device. |
| `get(name, { onProgress })` | Asks the user, then downloads it. `true` once it's on the device; `onProgress(loaded, total)` follows the download. |
| `load(name)` | Where to read it from: `{ id, provides, name, version, base, files, cache }`. A worker reads each file from Cache Storage (`caches.open(cache)`, key `base + file`). A store app gets `{ blobs, urls }` instead. Fails when it isn't on the device. |

### Everything else

| | |
| - | - |
| `OS.notify(message, opts)` | A notification from the desktop. `opts` is a type (`'info'`, `'success'`, `'error'`) or `{ type, title, image, imageShape, actions: [{ label, action }] }`. `image` is a URL or a drive path, and `imageShape: 'round'` draws it as a circle. |
| `OS.open(appId, args)` | Opens another app, for example `OS.open('documents', { path })`. With `newTab: '1'` in `args`, an app with several windows that uses `onArgs` gets the arguments in its window that was in front last, and a new window opens only when none is open: `OS.open('browser', { url, newTab: '1' })` opens a link as a new Browser tab. |
| `OS.openFile(path)` | Opens a file in its default app. |
| `OS.saveSettings(changes)` / `OS.onSettings(fn)` | Change the user's settings, or hear when they change. |
| `OS.menu(items, at, { onClose })` / `OS.closeMenu()` | A context menu at a mouse event or `{ x, y }`, with the same items as `setMenus` (plus `danger`, `disabled` and `checked`); `onClose` hears when it goes. Returns a function that closes it. |
| `OS.icon(name, size, cls)` | One of LiteOS's line icons, for toolbars. |
| `OS.sysIcon(role)` / `OS.sysGlyph(name, size, cls)` / `OS.fileTile(entry, size, cls)` | A system icon's URL from the icon set (`'place.downloads'`), a system icon as markup, or a file's icon as an `<img>`. |
| `OS.api(action, data, query)` | Calls the LiteOS server's API directly: `data` for actions that change things, `query` for reads. Prefer the calls above. |
| `OS.media` | The server's media tools, so a thin client never encodes: `status()`, `audio(blob, { to, quality, keep })` to convert or trim sound, and `picture`, `region`, `band`, `join` and `close` for pictures too large to edit in the browser. |
| `OS.capture` | Screenshots and recordings of the LiteOS screen: `supported()`, `take(opts)`, `record(opts)`, and `recording` while one runs. |
| `OS.perf` | The desktop's last 5 minutes of memory, busyness, network and frame rate: `history()`, `totals()`, `watch(fn)`. |
| `OS.session.lock()` / `OS.session.signOut()` | Locks the screen, or signs out (asking about unsaved changes first). |
| `OS.util` | Helpers: `basename`, `dirname`, `join`, `ext`, `stem`, `formatSize`, `formatDate`, `escape`, `debounce`, `toBase64`. |

USB drives, printing and the rest of a LiteLink device are covered in [Apps on a LiteLink device](litelink.md).

## Store apps

An app from a store comes as a zip with `manifest.json` at its top, beside the entry page, the icon and the rest of the
package. The zip may hold up to 5,000 files and 200 MB unpacked; names with `..`, drive letters or links are refused.

It gets onto a LiteOS in one of two ways:

- **From a store.** An administrator sets the store's address in the Store app and approves the app there. LiteOS
  downloads the zip, checks its size and checksum against the catalog, and checks that the manifest's id, version,
  permissions and folders match it. An update that asks for more permissions or folders than the version before waits
  until an administrator approves it again. The Store can also roll an app back to its previous version, or remove it.
- **From a zip in hand**, for a developer or an administrator: `php artisan liteos:install-package <zip>`, and
  `php artisan liteos:remove-package <id>` to take it off.

Either way, administrators and standard accounts then install it for themselves in the Store; an administrator adds it
to a Local account's apps, or the guest's, for them. Removing an app leaves what each user kept with `OS.storage`.

### The sandbox

A store app's window opens its entry page at a signed address of its own, in a frame without access to LiteOS's
session or cookies. Its pages may load scripts, styles and pictures only from its own folder and `/sdk/v1/`, may not
reach the network, open frames or post forms, and may run WebAssembly and workers.

The SDK it loads talks to the desktop through a broker, which lets it reach:

- the files the user picks in its Open, Save and folder dialogs, and the file it was opened with, for as long as the
  desktop is open;
- its own `OS.storage`;
- whatever its permissions add (below).

Some of the SDK isn't there for it: `OS.tasks`, `OS.capture`, `OS.perf`, `OS.media`, `OS.session`, `OS.saveSettings`,
the Trash, other accounts' drives and installed fonts. `rawUrl`, `tree`, `bundle` and `writeMany` don't work either;
use `readBlob` and `objectUrl`. Notifications, menus, the window calls, dialogs and printing work as for any app.

### Permissions

| Permission | What it allows |
| ---------- | -------------- |
| `files.pick` | Files the user opens or saves with it. Every store app has this. |
| `files.folder` | The folders listed in `folders`, and everything in them. |
| `files.drive` | The user's whole drive, with `search` and `recent`. |
| `media.stream` | The camera and microphone, once the browser asks the user. |
| `clipboard` | Reading and writing the clipboard. |
| `net.fetch` | Reserved for reaching the web. It allows nothing yet. |

The Store shows these to administrators before they approve an app, and to users before they install it.

### Components

Components are runtimes, models and tools in a store: Python (`runtime.python`), PHP (`runtime.php`) and background
removal (`model.background-removal`) today. Each provides a name, and an app lists the names it loads in `uses`.

An administrator approves a component's builds in the Store (Python core and full, say). The first approved is the
default, and an administrator can choose another. Each account may pick the build it uses. An account may download a
component only when it can open an app that uses it.

Components download to the device, into the browser's Cache Storage, which every account on that browser shares. A
device keeps one build of each name, and asks before swapping it. The download runs in the desktop, so it carries on
when the app's window closes.

### The store catalog

A store is a JSON file at an address an administrator enters:

```json
{
  "format": 1,
  "name": "Example store",
  "updated": "2026-12-01",
  "apps": [
    {
      "id": "com.example.hello",
      "kind": "app",
      "name": "Hello",
      "summary": "Opens and saves text files.",
      "description": "A longer description for the Store.",
      "author": "Example",
      "category": "Utilities",
      "icon": "hello/icon.svg",
      "latest": "1.0.0",
      "versions": [
        { "version": "1.0.0", "url": "hello/com.example.hello-1.0.0.zip", "sha256": "…", "size": 4096, "sdk": "^1.0", "permissions": [], "folders": [] }
      ]
    }
  ]
}
```

Addresses are relative to the catalog's. A component's entry has `"kind": "component"` and also `provides`, `memory`
and `licence`. The catalog may be up to 4 MB, and the store may be on the local network.

### Apps switched off

An administrator can switch any of LiteOS's own apps off for everyone, under **Installed › System apps** in the Store.
A switched-off app is in no account's launcher, dock or Open with, and its pages answer 403. Apps with `system: true`
can't be switched off.

## Testing

- Test inside a desktop window, not only in a browser tab: dialogs, menus, the title and notifications only exist there.
- Use a test account. A bundled app can read and write everything on the signed-in user's drive.
- Test a store app installed from its zip too: in the sandbox it reaches only the files it's given and what its permissions allow.
- Check light and dark themes, a larger text size and high contrast.
