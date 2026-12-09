{{-- Photos: the app window's page (AppsController). Its script and styles are in public/assets/apps/photos/.
     app.js keeps the edits as one set of steps on the original (turned, flipped, straightened, cropped, resized),
     draws them from a preview no larger than about 4 megapixels, and applies them to the full picture only to save.
     Laid out as Windows' photo editor: Reset, Undo and Redo at the left of the bar, the tools in the middle, Save
     options and Cancel at the right; Crop keeps its controls under the picture, the other tools at the side. --}}
<x-layout-window app="photos" title="Photos" :styles="['photos.css']" :shared="['marks.js']" :scripts="['adjust.js', 'retouch.js', 'app.js']">
<div class="app pe" id="app">
  <header class="pe-bar" id="bar" role="toolbar" aria-label="Photos">
    <div class="pe-left">
      <button type="button" class="pe-tb" id="homeBtn" aria-label="All photos" title="All photos"></button>
      <button type="button" class="pe-tbtext" id="resetBtn" title="Take off all the edits" disabled>Reset</button>
      <span class="pe-vsep" aria-hidden="true"></span>
      <button type="button" class="pe-tb" id="undoBtn" aria-label="Undo" title="Undo (Ctrl+Z)" disabled></button>
      <button type="button" class="pe-tb" id="redoBtn" aria-label="Redo" title="Redo (Ctrl+Y)" disabled></button>
      <button type="button" class="pe-tb" id="compareBtn" aria-label="Before and after" aria-pressed="false" title="Before and after (hold \)" disabled></button>
      <button type="button" class="pe-tb" id="infoBtn" aria-label="Properties" aria-haspopup="dialog" aria-expanded="false" title="Properties (Alt+Enter)" disabled></button>
    </div>
    <div class="pe-tools" id="tools" role="tablist" aria-label="Tools" data-rove="row">
      <button type="button" class="pe-tool" role="tab" aria-selected="true" id="tabCrop" data-tool="crop" aria-label="Crop" title="Crop"></button>
      <button type="button" class="pe-tool" role="tab" aria-selected="false" data-tool="adjust" aria-label="Adjust" title="Adjust" disabled></button>
      <button type="button" class="pe-tool" role="tab" aria-selected="false" data-tool="filters" aria-label="Filters" title="Filters" disabled></button>
      <button type="button" class="pe-tool" role="tab" aria-selected="false" data-tool="markup" aria-label="Mark up" title="Mark up" disabled></button>
      <button type="button" class="pe-tool" role="tab" aria-selected="false" data-tool="retouch" aria-label="Retouch" title="Retouch" disabled></button>
      <button type="button" class="pe-tool" role="tab" aria-selected="false" data-tool="background" aria-label="Background" title="Background" disabled></button>
    </div>
    <div class="pe-right">
      <button type="button" class="btn btn-primary pe-saveopts" id="saveBtn" aria-haspopup="menu" aria-label="Save options" title="Save options" disabled><span class="pe-btn-ico" id="saveIco" aria-hidden="true"></span><span class="pe-btn-text">Save options</span></button>
      <button type="button" class="btn pe-cancel" id="cancelBtn" aria-label="Cancel" title="Close without saving"><span class="pe-btn-ico" id="cancelIco" aria-hidden="true"></span><span class="pe-btn-text">Cancel</span></button>
    </div>
  </header>
  <div class="pe-body" id="body">
    <main class="pe-stage" id="stage">
      <div class="pe-view" id="viewBox">
        <canvas id="view" role="img" aria-label="No picture open"></canvas>
        <div class="pe-clip" id="clip" aria-hidden="true" hidden><div class="pe-dim" id="dim"></div></div>
        <div class="pe-crop" id="crop" tabindex="0" role="group" aria-label="Crop area. Arrow keys move it; Shift and the arrow keys change its size." hidden>
          <span class="h" data-h="nw"></span><span class="h" data-h="n"></span><span class="h" data-h="ne"></span>
          <span class="h" data-h="w"></span><span class="h" data-h="e"></span>
          <span class="h" data-h="sw"></span><span class="h" data-h="s"></span><span class="h" data-h="se"></span>
        </div>
        <textarea class="pe-textin" id="textIn" rows="1" spellcheck="false" aria-label="Text to add" hidden></textarea>
        <span class="pe-badge" id="badge" hidden>Original</span>
        <span class="pe-info" id="info"></span>
      </div>
      <div class="pe-cropbar" id="cropbar" hidden>
        <div class="pe-ratios" id="ratios" hidden>
          <div class="pe-rstrip-wrap">
            <button type="button" class="pe-tb pe-rless" id="rless" tabindex="-1" aria-label="Back" title="Back" hidden></button>
            <div class="pe-rstrip" id="rstrip" role="radiogroup" aria-label="Aspect ratio" data-rove="row" data-rove-pick></div>
            <button type="button" class="pe-tb pe-rmore" id="rmore" tabindex="-1" aria-label="More ratios" title="More ratios" hidden></button>
          </div>
          <button type="button" class="pe-tbtext pe-done" id="ratiosDone">Done</button>
        </div>
        <div class="pe-cropmain" id="cropMain">
        <label class="pe-angle" for="angIn"><output id="angOut" for="angIn">0°</output><span class="pe-hidden-label">Straighten</span></label>
        <input type="range" class="pe-ticks" id="angIn" min="-45" max="45" step="0.5" value="0" title="Straighten. Double-click to set it back to 0°">
        <div class="pe-cb-row">
          <div class="pe-cb-side">
            <button type="button" class="pe-tb" data-act="turn-l" aria-label="Turn left" title="Turn left ([)"></button>
            <button type="button" class="pe-tb" data-act="turn-r" aria-label="Turn right" title="Turn right (])"></button>
          </div>
          <button type="button" class="pe-ratio" id="ratioBtn" aria-expanded="false" title="Aspect ratio"><span class="pe-ratio-ico" id="ratioIco"></span><span id="ratioText">Free</span></button>
          <div class="pe-cb-side end">
            <button type="button" class="pe-tb" data-act="flip-h" aria-label="Flip across" title="Flip across"></button>
            <button type="button" class="pe-tb" data-act="flip-v" aria-label="Flip upside down" title="Flip upside down"></button>
          </div>
        </div>
        </div>
      </div>
      <div class="pe-markbar" id="markbar" hidden>
        <div class="pe-mtools" id="mtools" role="toolbar" aria-label="Mark up" data-rove="row">
          <button type="button" class="pe-mtool" data-m="pen" aria-label="Pen" title="Pen"></button>
          <button type="button" class="pe-mtool" data-m="hl" aria-label="Highlighter" title="Highlighter"></button>
          <button type="button" class="pe-mtool" data-m="shape" aria-label="Shapes" title="Shapes"></button>
          <button type="button" class="pe-mtool" data-m="text" aria-label="Text" title="Text"></button>
          <span class="pe-vsep" aria-hidden="true"></span>
          <button type="button" class="pe-mtool" data-m="soft" aria-label="Blur" title="Blur: drag over a part to soften it"></button>
          <button type="button" class="pe-mtool" data-m="pixelate" aria-label="Pixelate" title="Pixelate: drag over faces or numbers to hide them"></button>
          <button type="button" class="pe-mtool" data-m="eraser" aria-label="Eraser" title="Eraser: click a mark to take it off"></button>
        </div>
        <div class="pe-mfly" id="mfly" role="dialog" hidden></div>
      </div>
      <div class="pe-empty" id="empty" hidden></div>
    </main>
    <aside class="pe-pane" id="pane" hidden></aside>
  </div>
  <main class="pe-home" id="home" aria-label="All photos" hidden></main>
  <main class="pe-batch" id="batch" aria-labelledby="bTitle" hidden></main>
  <div class="pe-flyout" id="flyout" role="dialog" aria-label="Save as copy" hidden></div>
  <div class="pe-flyout pe-infofly" id="infoFly" role="dialog" aria-label="Properties" hidden></div>
  <div class="pe-say" id="say" aria-live="polite" aria-atomic="true"></div>
</div>
</x-layout-window>
