// Tauri WebView girişi: core -> adapters -> tauriWatchflowAPI -> bootstrap -> renderer sırasıyla yüklenir.
(function () {
  'use strict';
  // Senkron bağlantısı (isteğe bağlı) localStorage'da; dil/kurulum gibi ayarlar appData/config.json'da.
  // Etkin profil (cihaza özel). Profil değişince sayfa yeniden yüklenir.
  var profile = 'main';
  try { var p = localStorage.getItem('cliffie.profile'); if (p && /^[a-z0-9][a-z0-9-]{0,31}$/.test(p)) profile = p; } catch (_e) { /* yok */ }
  var api = window.TauriWatchflowAPI.initTauriWatchflowAPI({ profile: profile });

  // renderer.js bu sözü bekler; config.json okunmadan getLanguage() varsayılana düşerdi.
  window.__watchflowReady = Promise.resolve(api.ready && api.ready()).catch(function (e) {
    console.error('Ayarlar okunamadı', e);
  });

  // ---- Çerçevesiz pencere: CSS'te --app-drag: drag işaretli alanlar JS ile sürüklenir ----
  // Yerel -webkit-app-region Tauri'de kapalıdır (refine.css): WebView2 onu başlık çubuğu sayıp her fare
  // hareketini ana iş parçacığından geçiriyor, arayüzü yüzlerce ms geciktiriyordu.
  var tauriWindow = window.__TAURI__ && window.__TAURI__.window;
  var win = tauriWindow && tauriWindow.getCurrentWindow ? tauriWindow.getCurrentWindow() : null;
  if (!win) return;

  var INTERACTIVE = 'button, a, input, textarea, select, label, summary, [role="button"], [contenteditable]';
  function regionOf(el) {
    if (!el || el.nodeType !== 1) return 'none';
    if (el.closest(INTERACTIVE)) return 'no-drag';
    // --app-drag kalıtılır: en yakın işaretli atanın değeri gelir.
    var r = getComputedStyle(el).getPropertyValue('--app-drag').trim();
    return r === 'drag' || r === 'no-drag' ? r : 'none';
  }

  document.addEventListener('mousedown', function (e) {
    if (e.button !== 0 || regionOf(e.target) !== 'drag') return;
    e.preventDefault();
    if (e.detail === 2) {
      win.toggleMaximize().catch(function () {});
    } else {
      win.startDragging().catch(function () {});
    }
  });
})();
