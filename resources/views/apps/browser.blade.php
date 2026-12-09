{{-- Browser: the app window's page (AppsController). Its scripts and styles are in public/assets/apps/browser/. --}}
<x-layout-window app="browser" title="Browser" :styles="['browser.css']" :shared="['localhost/localhost.js']" :scripts="['app.js']">
<div class="app">
  <div class="br-tabs" id="tabs" role="tablist" aria-label="Tabs"></div>
  <div class="toolbar br-toolbar">
    <button class="icon-btn" id="back" title="Back (Alt+Left)" aria-label="Back"></button>
    <button class="icon-btn" id="forward" title="Forward (Alt+Right)" aria-label="Forward"></button>
    <button class="icon-btn" id="reload" title="Reload (F5)" aria-label="Reload"></button>
    <button class="icon-btn" id="home" title="New tab page" aria-label="Home"></button>
    <form class="br-address" id="addrForm" autocomplete="off">
      <span class="br-addr-ico" id="addrIco"></span>
      <input class="input" id="addr" type="text" spellcheck="false" placeholder="Search or type a web address" aria-label="Address">
      <button type="button" class="br-star" id="zoomBadge" hidden></button>
      <button type="button" class="br-star" id="star" title="Bookmark this tab (Ctrl+D)" aria-label="Bookmark this tab"></button>
    </form>
    <span class="br-private" id="privateBadge" title="Private window: pages you visit aren’t kept in your history" hidden></span>
    <button class="icon-btn" id="downloads" title="Downloads (Ctrl+J)" aria-label="Downloads"></button>
    <button class="icon-btn" id="menu" title="Menu" aria-label="Menu"></button>
  </div>
  <div class="br-bookbar" id="bookbar" role="toolbar" aria-label="Bookmarks bar" hidden>
    <div class="br-bm-list" id="bookList"></div>
    <button type="button" class="br-bm br-bm-more" id="bookMore" title="More bookmarks" aria-label="More bookmarks" hidden></button>
  </div>
  <div class="br-progress" id="progress" hidden></div>
  <div class="br-content grow" id="content">
    <div class="br-find" id="findBar" role="search" hidden>
      <input class="input" id="findInput" type="text" spellcheck="false" placeholder="Find in page" aria-label="Find in page">
      <span class="br-find-count" id="findCount" aria-live="polite"></span>
      <button type="button" class="icon-btn" id="findPrev" title="Previous match (Shift+Enter)" aria-label="Previous match"></button>
      <button type="button" class="icon-btn" id="findNext" title="Next match (Enter)" aria-label="Next match"></button>
      <button type="button" class="icon-btn" id="findClose" title="Close (Esc)" aria-label="Close find bar"></button>
    </div>
  </div>
</div>
</x-layout-window>
