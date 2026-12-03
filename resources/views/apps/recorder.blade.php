{{-- Sound Recorder: the app window's page (AppsController). Its script and styles are in public/assets/apps/recorder/;
     assets/js/media/webm.js writes the length into a finished recording so it can be seeked, and assets/js/media/trim.js
     cuts one without encoding it again. The window draws its own
     title bar (chrome custom): the name over the list of recordings, the page under the window buttons. --}}
<x-layout-window app="recorder" title="Sound Recorder" :styles="['recorder.css']" :shared="['media/webm.js', 'media/trim.js']" :scripts="['app.js']">
<div class="app recorder" id="app">
  <div class="sr-narrowbar" id="tbNarrow"><button type="button" class="sr-menu" id="menuBtn" aria-label="Recordings" aria-expanded="false" title="Recordings"></button><span class="sr-tb-icon" id="tbIcon2" aria-hidden="true"></span><span class="sr-tb-name">Sound Recorder</span></div>
  <div class="split">
    <nav class="sidebar sr-side" id="side" aria-label="Recordings">
      <div class="sr-titlebar" id="tbLeft"><span class="sr-tb-icon" id="tbIcon" aria-hidden="true"></span><span class="sr-tb-name">Sound Recorder</span></div>
      <div class="sr-list-head">Recordings</div>
      <div class="sr-list" id="list" role="listbox" aria-label="Recordings"></div>
      <div class="sr-side-foot"><button type="button" class="sr-new" id="newBtn" title="New recording (R)"><span class="sr-new-dot" aria-hidden="true"></span><span>New recording</span></button><button type="button" class="sr-gear" id="setBtn" aria-label="Settings" aria-pressed="false" title="Settings"></button></div>
    </nav>
    <div class="sr-body">
      <div class="sr-drag" id="tbRight" aria-hidden="true"></div>
      <main class="sr-main" id="main"></main>
    </div>
  </div>
  <div class="sr-say" id="say" aria-live="polite" aria-atomic="true"></div>
</div>
</x-layout-window>
