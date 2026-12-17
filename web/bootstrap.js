// Web (Cloudflare Pages) girişi: core -> adapters -> webWatchflowAPI -> bootstrap -> renderer sırasıyla yüklenir.
(function () {
  'use strict';
  // API (Pages Functions) sayfayla aynı kökte: kullanıcıdan yalnız erişim token'ı istenir.
  var sameOrigin = /^https?:$/.test(location.protocol) ? location.origin : '';
  // Etkin profil (cihaza özel). Profil değişince sayfa yeniden yüklenir.
  var profile = 'main';
  try { var p = localStorage.getItem('cliffie.profile'); if (p && /^[a-z0-9][a-z0-9-]{0,31}$/.test(p)) profile = p; } catch (_e) { /* yok */ }
  var api = window.WebWatchflowAPI.initWebWatchflowAPI({ defaultSyncUrl: sameOrigin, profile: profile });
  window.__watchflowReady = Promise.resolve(api.ready && api.ready()).catch(function (e) {
    console.error('Ayarlar okunamadı', e);
  });
})();
