// Läuft vor dem ersten Zeichnen, damit das gewählte Design nicht aufblitzt
(function () {
  var t = 'orbit';
  try { t = (JSON.parse(localStorage.getItem('tp.settings.v1')) || {}).theme || 'orbit'; } catch (e) { /* Standard */ }
  document.documentElement.dataset.theme = t === 'ruhig' ? 'ruhig' : 'orbit';
  document.querySelector('meta[name="theme-color"]').content = t === 'ruhig' ? '#0e1116' : '#000000';
})();
