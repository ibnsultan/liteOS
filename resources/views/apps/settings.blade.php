{{-- Settings: the app window's page (AppsController). Its scripts and styles are in public/assets/apps/settings/. --}}
<x-layout-window app="settings" title="Settings" :styles="['settings.css']" :scripts="['testpage.js', 'app.js']">
<div class="app st">
  <nav class="st-nav" id="nav" aria-label="Settings sections"></nav>
  <main class="st-page" id="page"></main>
</div>
<dialog class="dlg dlg-wide" id="dlg" aria-labelledby="dlg-title"></dialog>
</x-layout-window>
