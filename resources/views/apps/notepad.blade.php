{{-- Notepad: the app window's page (AppsController). Its script and styles are in public/assets/apps/notepad/.
     One plain text file per window: the find bar (Find and Replace) over the text, and the status bar under it
     (line and column, characters, zoom, line endings, encoding). The menus are the window's own (OS.win.setMenus). --}}
<x-layout-window app="notepad" title="Notepad" :styles="['notepad.css']" :scripts="['app.js']">
<div class="app np">
  <div class="np-find" id="find" role="search" hidden>
    <div class="np-find-row">
      <input class="input np-find-input" id="findInput" type="text" placeholder="Find" aria-label="Find" autocomplete="off" spellcheck="false">
      <span class="np-find-count" id="findCount" aria-live="polite"></span>
      <button class="icon-btn" id="findPrev" title="Previous match (Shift+F3)" aria-label="Previous match"></button>
      <button class="icon-btn" id="findNext" title="Next match (F3)" aria-label="Next match"></button>
      <button class="icon-btn" id="findCase" title="Match case" aria-label="Match case" aria-pressed="false">Aa</button>
      <button class="icon-btn" id="replaceToggle" title="Replace (Ctrl+H)" aria-label="Show replace" aria-expanded="false"></button>
      <button class="icon-btn" id="findClose" title="Close (Esc)" aria-label="Close find"></button>
    </div>
    <div class="np-find-row" id="replaceRow" hidden>
      <input class="input np-find-input" id="replaceInput" type="text" placeholder="Replace with" aria-label="Replace with" autocomplete="off" spellcheck="false">
      <button class="btn btn-sm" id="replaceOne">Replace</button>
      <button class="btn btn-sm" id="replaceAll">Replace all</button>
    </div>
  </div>
  <textarea class="np-text" id="text" spellcheck="false" aria-label="Text" wrap="off"></textarea>
  <footer class="statusbar np-status" id="status">
    <span id="stPos">Ln 1, Col 1</span>
    <span id="stChars"></span>
    <span class="spacer"></span>
    <span id="stZoom">100%</span>
    <span id="stEol">Windows (CRLF)</span>
    <span>UTF-8</span>
  </footer>
</div>
</x-layout-window>
