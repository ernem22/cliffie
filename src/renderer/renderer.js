// Watchflow arayüz girişi.
// Uygulama app/ altındaki sade (derleyicisiz) betiklerden oluşur; burada sırayla yüklenir.
/ Tauri ve web aynı dosyaları kullanır: window.watchflowAPI hazır olduğunda başlar
// (Tauri, kalıcı ayarları okuyana dek window.__watchflowReady sözünü bekletir).
(function () {
  'use strict';
  var MODULES = [
    'core', 'strings', 'store', 'ui', 'profiles', 'relations', 'refresh', 'detail',
    'home', 'journal', 'library', 'links', 'calendar', 'stats', 'settings', 'search', 'setup', 'app', 'tray'
  ];
  var base = 'app/';
  var i = 0;
  function next() {
    if (i >= MODULES.length) {
      Promise.resolve(window.__watchflowReady).then(function () { window.WF.boot(); });
      return;
    }
    var s = document.createElement('script');
    s.src = base + MODULES[i++] + '.js';
    s.onload = next;
    s.onerror = function () { document.body.innerHTML = '<pre style="padding:24px;color:#f66">Yüklenemedi: ' + s.src + '</pre>'; };
    document.body.appendChild(s);
  }
  next();
})();
