{{-- Character Map: the app window's page (AppsController). Its script and styles are in public/assets/apps/charmap/,
     with the Unicode data it reads in data/ (blocks, names, HTML entities, emoji; built with
     php artisan liteos:charmap-data).
     app.js draws Recent, Favourites, Emoji and the blocks at the side, the bar over the sheet (the block or the emoji
     categories, the skin tone, the font), the grid (only the rows in view), the sheet of recent, favourite or emoji
     characters, the details of the character picked, the search results, and the characters-to-copy field. A font
     file opened from Files is read by fontinfo.js and shown as a sample, its details and its characters. --}}
<x-layout-window app="charmap" title="Character Map" :styles="['charmap.css']" :scripts="['fontinfo.js', 'app.js']">
<div class="app cm" id="app">
  <header class="cm-top" id="top">
    <button type="button" class="btn cm-blockbtn" id="blockBtn" aria-haspopup="listbox" aria-label="Block"></button>
    <span class="spacer"></span>
    <button type="button" class="icon-btn" id="searchBtn" aria-label="Search characters" title="Search (Ctrl+F)"></button>
  </header>
  <div class="cm-body">
    <aside class="cm-side" id="side">
      <label class="cm-search" id="searchBox">
        <span class="cm-search-ico" id="searchIco" aria-hidden="true"></span>
        <input type="search" id="searchInput" placeholder="Search characters" aria-label="Search characters by name, code or the character" autocomplete="off" spellcheck="false">
        <button type="button" class="icon-btn" id="searchClear" aria-label="Clear search" title="Clear (Esc)" hidden></button>
      </label>
      <nav class="cm-places" id="places" aria-label="Your characters">
        <button type="button" class="cm-blk cm-place" data-view="recent"><span class="cm-pico" data-ico="clock"></span><span>Recent</span></button>
        <button type="button" class="cm-blk cm-place" data-view="fav"><span class="cm-pico" data-ico="star"></span><span>Favourites</span></button>
        <button type="button" class="cm-blk cm-place" data-view="emoji"><span class="cm-pico" data-ico="smile"></span><span>Emoji</span></button>
      </nav>
      <div class="cm-side-sec">Blocks</div>
      <nav class="cm-blocks" id="blocks" aria-label="Unicode blocks"></nav>
    </aside>
    <main class="cm-main" id="main">
      <div class="cm-bar" id="bar">
        <span class="cm-bar-title" id="barTitle"></span>
        <div class="cm-cats" id="cats" role="toolbar" aria-label="Emoji categories" hidden></div>
        <span class="spacer"></span>
        <button type="button" class="btn cm-barbtn" id="toneBtn" aria-haspopup="listbox" aria-label="Skin tone" title="Skin tone" hidden></button>
        <button type="button" class="btn cm-barbtn" id="fontBtn" aria-haspopup="listbox" title="Font"></button>
      </div>
      <div class="cm-grid" id="grid" role="grid" aria-label="Characters" tabindex="0"><div class="cm-spacer" id="spacer"></div></div>
      <div class="cm-coll" id="coll" role="grid" aria-label="Characters" tabindex="0" hidden></div>
      <div class="cm-results" id="results" role="listbox" aria-label="Search results" tabindex="0" hidden></div>
    </main>
    <aside class="cm-detail" id="detail" aria-live="polite"></aside>
  </div>
  <footer class="cm-foot">
    <label class="cm-foot-lbl" for="buffer">Characters to copy</label>
    <input class="input cm-buffer" id="buffer" type="text" autocomplete="off" spellcheck="false">
    <button type="button" class="btn" id="clearBtn">Clear</button>
    <button type="button" class="btn btn-primary" id="copyBtn">Copy</button>
  </footer>
</div>
</x-layout-window>
