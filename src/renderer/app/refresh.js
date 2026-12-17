/* Watchflow — yayın tazeleme: yeni sezon / bölüm haberleri
   • Açılıştan kısa süre sonra ve uygulama açıkken 30 dakikada bir "vadesi gelen" dizileri denetler.
   • Vade: izleniyor 24 sa (yayına 2 günden az kaldıysa 6 sa), izlendi/beklemede 3 gün, biten diziler 21 gün.
     Planlanan ve bırakılanlar denetlenmez.
   • API sınırları: TMDB istekleri arası 350 ms (~3/sn; TMDB sınırı ~40-50/sn), AniList istekleri arası
     2,5 sn (~24/dk; AniList sınırı 90/dk, yoğunlukta 30/dk). Tek turda en çok 40 dizi + 20 anime.
     429 gelirse o kaynak 15 dk dinlenir. İlişki taraması (AniList'i yoğun kullanır) sürerken anime atlanır.
   • TMDB'de önce tek hafif istek (yayın imzası); imza değişmediyse sezonlar çekilmez.
   • Denetim zamanları cihaza özeldir (localStorage); veriye yalnız değişiklik olduğunda yazılır. */
(function () {
  'use strict';
  const S = () => WF.store;
  const api = () => window.watchflowAPI;
  const KEY = WF.profileKey('wf.airCheck.v1');
  const H = 3600000;
  const GAP = { tv: 350, anime: 2500 };
  const MAX_PER_RUN = { tv: 40, anime: 20 };
  const BACKOFF = 15 * 60000;
  const FIRST_DELAY = 20000;
  const EVERY = 30 * 60000;

  const state = { running: false, lastRun: 0, pauseUntil: { tv: 0, anime: 0 }, done: 0, total: 0 };
  let checked = read();

  function read() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (_) { return {}; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(checked)); } catch (_) { /* kota/özel mod */ } }

  function ttl(it) {
    const s = S();
    if (s.kindOfItem(it) === 'watching') {
      const p = s.progress(it);
      if (p.caughtUp && p.nextAirDate && new Date(p.nextAirDate).getTime() - Date.now() < 2 * 24 * H) return 6 * H;
      return 24 * H;
    }
    if (it.airStatus === 'ended') return 21 * 24 * H;
    return 3 * 24 * H;
  }
  function due(type) {
    const s = S();
    const now = Date.now();
    return s.items(type).filter((it) => {
      const k = s.kindOfItem(it);
      if (k === 'planned' || k === 'dropped') return false;
      return now - (checked[s.keyOf(it)] || 0) >= ttl(it);
    }).sort((a, b) => {
      const wa = s.kindOfItem(a) === 'watching' ? 0 : 1, wb = s.kindOfItem(b) === 'watching' ? 0 : 1;
      return wa - wb || (checked[s.keyOf(a)] || 0) - (checked[s.keyOf(b)] || 0);
    });
  }

  const isRateLimit = (e) => /\b429\b/.test(String(e && e.message));
  const isNoKey = (e) => /anahtar|api key|not_configured|503/i.test(String(e && e.message));

  /** Tek diziyi denetle. Dönüş: applyAir sonucu ya da null (değişiklik yok). */
  async function checkOne(it) {
    const a = api();
    const s = S();
    if (it.type === 'tv') {
      if (it.airSig && s.seasonsOf(it).length && a.getTvAirInfo) {
        const info = await a.getTvAirInfo(it.id);
        if (info && info.airSig === it.airSig) return null;
        await WF.sleep(GAP.tv);
      }
      const data = await a.getTvShowSeasons(it.id);
      const cur = s.find(it.type, it.id);
      return cur ? s.applyAir(cur, data) : null;
    }
    const data = await a.getAnimeSeasons(it.id);
    // airSig yalnız AniList yanıtında var. AniList düşüp Kitsu/Jikan'a geçildiyse (kimlikler
    // AniList'e ait, başka kaynakta başka yapıma denk gelebilir) asla yazma; sınır gibi davran.
    if (!data || !data.airSig) throw new Error('AniList 429 (yedek kaynak)');
    if (data.airSig === it.airSig && s.seasonsOf(it).length) return null;
    const cur = s.find(it.type, it.id);
    return cur ? s.applyAir(cur, data) : null;
  }

  async function runType(type, found) {
    const s = S();
    const a = api();
    if (Date.now() < state.pauseUntil[type]) return;
    if (type === 'tv' && !a.getTvShowSeasons) return;
    if (type === 'anime' && (!a.getAnimeSeasons || (WF.rel && WF.rel.scan && WF.rel.scan.running))) return;
    const list = due(type).slice(0, MAX_PER_RUN[type]);
    state.total += list.length;
    for (const it of list) {
      if (!s.has(it.type, it.id)) { state.done++; continue; }
      const key = s.keyOf(it);
      try {
        const res = await checkOne(it);
        if (res && res.gotNew) found.push(it);
        checked[key] = Date.now();
      } catch (e) {
        if (isRateLimit(e)) { state.pauseUntil[type] = Date.now() + BACKOFF; save(); return; }
        if (type === 'tv' && isNoKey(e)) { save(); return; }
        // geçici hata: bir saat sonra yeniden dene
        checked[key] = Date.now() - ttl(it) + H;
      }
      state.done++;
      save();
      WF.bus.emit('air:progress', { ...state });
      await WF.sleep(GAP[type]);
    }
  }

  async function run({ manual } = {}) {
    if (state.running) return false;
    if (!S() || !S().state.loaded || document.body.classList.contains('is-setup')) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    if (!api()) return false;
    state.running = true; state.done = 0; state.total = 0;
    WF.bus.emit('air:progress', { ...state });
    const found = [];
    try {
      await S().whenIdle();
      // TMDB ve AniList ayrı sınırlara tabi: ikisini paralel yürüt
      await Promise.all([runType('tv', found), runType('anime', found)]);
    } finally {
      state.running = false; state.lastRun = Date.now();
      WF.bus.emit('air:progress', { ...state });
      WF.bus.emit('air:done', { found: found.length });
    }
    if (found.length) {
      const msg = found.length === 1 ? WF.t('air.foundOne', { title: found[0].title }) : WF.t('air.foundMany', { n: found.length });
      WF.ui.toast(msg, { type: 'info', duration: 9000, action: { label: WF.t('air.show'), fn: () => WF.nav.go('home') } });
    } else if (manual) {
      WF.ui.toast(WF.t('air.none'), { type: 'info' });
    }
    return true;
  }

  /** Elle denetim: tüm vadeleri sıfırla (yine de aynı aralıklarla ve tur sınırıyla). */
  function checkNow() {
    const s = S();
    s.items().forEach((it) => { if (s.isSeries(it)) delete checked[s.keyOf(it)]; });
    save();
    return run({ manual: true });
  }

  function start() {
    setTimeout(() => run(), FIRST_DELAY);
    // Tepsideyken (WF.inBackground) sayfa gizlidir ama mini pencere yeni bölümleri göstermeye devam eder.
    setInterval(() => { if (!document.hidden || WF.inBackground) run(); }, EVERY);
    window.addEventListener('focus', () => { if (Date.now() - state.lastRun > EVERY) run(); });
    window.addEventListener('online', () => run());
  }

  WF.air = { start, run, checkNow, state, lastCheck: () => Object.values(checked).reduce((m, v) => Math.max(m, v || 0), 0) };
})();
