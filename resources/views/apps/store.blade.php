{{-- Store: the app window's page (AppsController). Its script and styles are in public/assets/apps/store/: its own
     title bar with the search, the sections down the side, the section on the right. It lists the components
     (runtimes, models, tools) apps use, to download onto this device, and for administrators what the store offers,
     to approve (App\Support\Components). --}}
<x-layout-window app="store" title="Store" :styles="['store.css']" :scripts="['app.js']">
<div class="app so" id="app">
  <header class="so-title" id="titlebar">
    <span class="so-title-icon" id="tbIcon" aria-hidden="true"></span>
    <span class="so-title-name">Store</span>
    <span class="spacer"></span>
    <label class="search so-search" id="searchBox"><span class="so-search-ico" id="searchIco" aria-hidden="true"></span><input class="input" id="search" type="search" placeholder="Search the store" aria-label="Search the store" autocomplete="off" spellcheck="false"></label>
    <span class="spacer"></span>
    <span class="so-title-controls" id="tbControls"></span>
  </header>
  <div class="so-body">
    <nav class="so-nav" id="nav" aria-label="Store"></nav>
    <main class="so-main" id="main"></main>
  </div>
</div>
</x-layout-window>
