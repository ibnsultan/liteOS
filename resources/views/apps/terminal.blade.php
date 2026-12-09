{{-- Terminal: the app window's page (AppsController). Its script and styles are in public/assets/apps/terminal/; the
     shell itself (the parser, the commands, the line editor) is the one Code shares, assets/js/shell/shell.js and
     commands.js; zip and unzip use Archives' ZIP engine, assets/apps/archives/zip.js; python and php are the runners Code
     shares too, assets/js/python/ and assets/js/php/.
     app.js draws the tabs in the title bar, one shell per tab (its log with the line at its end), and the history
     search strip at the bottom. --}}
<x-layout-window app="terminal" title="Terminal" :styles="['terminal.css']" :shared="['shell/commands.js', 'shell/shell.js', 'python/python.js', 'python/command.js', 'localhost/localhost.js', 'php/php.js', 'php/command.js']" :scripts="['app.js']">
<script src="@versioned('assets/apps/archives/zip.js')"></script>
<div class="app tm" id="app">
  <div class="tm-tabs" id="tabs" role="tablist" aria-label="Tabs"></div>
  <div class="tm-body" id="body"></div>
  <div class="tm-search" id="search" hidden>
    <label class="tm-search-lbl" for="searchInput">History</label>
    <input class="tm-search-in" id="searchInput" type="text" autocomplete="off" spellcheck="false" aria-describedby="searchKeys">
    <span class="tm-search-hit" id="searchHit" aria-live="polite"></span>
    <span class="tm-search-keys" id="searchKeys">Ctrl+R older · Enter run · Right edit · Esc cancel</span>
  </div>
</div>
</x-layout-window>
