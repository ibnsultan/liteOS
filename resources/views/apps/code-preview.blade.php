{{-- Code's live preview page (AppsController::codePreview), loaded into the app's sandboxed preview frame as
     /apps/code/preview?t=<token>. It tells Code it is ready, Code posts back the document to show with the same token,
     and the page writes that document over itself, so the document keeps this page's policy (a reload asks again).
     Code then hears it was written, which is when the console can run code in it. --}}
<!doctype html>
<html><head><meta charset="utf-8"><script>
(function () {
  var T = new URLSearchParams(location.search).get('t') || '';
  function show(e) {
    var d = e.data;
    if (e.source !== parent || !d || d.__losPreview !== 'doc' || d.token !== T || typeof d.doc !== 'string') return;
    removeEventListener('message', show);
    document.open();
    document.write(d.doc);
    document.close();
    parent.postMessage({ __losPreview: 'written', token: T }, '*');
  }
  addEventListener('message', show);
  parent.postMessage({ __losPreview: 'ready', token: T }, '*');
})();
</script></head><body></body></html>
