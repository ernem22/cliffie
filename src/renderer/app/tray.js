/* Cliffie — tepsi/mini pencere köprüsü (yalnız Tauri masaüstü).
   Ana pencere gizliyken de yaşar ve verinin TEK yazarıdır: mini pencere (mini.html) olaylarla
   liste ister ve bölüm ileri/geri adımı gönderir; burada store üzerinden işlenip liste geri yollanır.
   Ayrıca tepsideki "Çıkış": bekleyen yazımlar bitmeden süreç kapanmasın. */
(function () {
  'use strict';
  const T = window.__TAURI__;
  if (!T || !T.event || !T.core) return;
  const S = () => WF.store;
  const t = (...a) => WF.t(...a);

  // Panel açıkken sıra sabit kalsın (işaretlenen dizi en üste zıplamasın, biten dizi kaybolmasın).
  let order = [];

  function epsOf(it) {
    const out = [];
    S().seasonsOf(it).forEach((s) => { for (let e = 1; e <= s.episodeCount; e++) out.push({ season: s.seasonNumber, episode: e }); });
    return out;
  }
  /** Geri adımı: sıradaki bölümden bir önceki (hepsi izlendiyse sonuncusu), izlenmişse. */
  function prevEp(it, p) {
    const all = epsOf(it);
    let i = p.next ? all.findIndex((x) => x.season === p.next.season && x.episode === p.next.episode) - 1 : all.length - 1;
    if (i < 0) return null;
    const w = new Set(it.watchedEpisodes || []);
    return w.has(S().epKey(all[i].season, all[i].episode)) ? all[i] : null;
  }

  function reset() {
    const s = S();
    order = s.items()
      .filter((it) => s.isSeries(it) && s.kindOfItem(it) === 'watching')
      .map((it) => ({ it, p: s.progress(it) }))
      .sort((a, b) => (a.p.caughtUp - b.p.caughtUp) || (s.lastActivity(b.it) - s.lastActivity(a.it)))
      .map((c) => s.keyOf(c.it));
  }

  function rows() {
    const s = S();
    const byKey = new Map(s.items().map((it) => [s.keyOf(it), it]));
    return order.map((k) => byKey.get(k)).filter(Boolean).map((it) => {
      const p = s.progress(it);
      const n = p.next;
      const aired = !!n && s.aired(it, n.season, n.episode);
      const half = n ? s.partialOf(it, n.season, n.episode) : null;
      return {
        key: s.keyOf(it),
        title: it.title,
        poster: WF.tmdbAt(it.imageUrl, 342) || '',
        ep: n ? WF.ui.epShort(n.season, n.episode) : t('mini.done'),
        note: n && !aired ? t('mini.wait') : '',
        canNext: aired,
        half: half ? WF.ui.halfLabel(half) : '',
        canHalf: aired,
        canPrev: !!prevEp(it, p),
        done: !n,
        pct: p.pct || 0
      };
    });
  }

  const labels = () => ({ title: t('mini.title'), open: t('mini.open'), empty: t('mini.empty'), hint: t('mini.hint'), halfOn: t('half.mark'), halfOff: t('half.clear') });
  const push = () => { if (S().state.loaded) T.event.emitTo('mini', 'mini:list', { rows: rows(), labels: labels() }).catch(() => {}); };

  T.event.listen('mini:want', async (e) => {
    await S().whenIdle().catch(() => {});
    if (!S().state.loaded) { try { await S().load(); } catch (_) { return; } }
    if (e.payload && e.payload.reset) reset();
    push();
  });

  T.event.listen('mini:step', (e) => {
    const { key, dir } = e.payload || {};
    const s = S();
    const it = s.items().find((x) => s.keyOf(x) === key);
    if (!it) return push();
    const p = s.progress(it);
    if (dir > 0) {
      if (p.next && s.aired(it, p.next.season, p.next.episode)) s.markNext(it);
    } else {
      const pv = prevEp(it, p);
      if (pv) s.setEpisode(it, pv.season, pv.episode, false);
    }
    push();
  });

  /* Sıradaki bölümü yarım bıraktım / yarım kaydını kaldır (dakika ana pencereden yazılır). */
  T.event.listen('mini:half', (e) => {
    const { key } = e.payload || {};
    const s = S();
    const it = s.items().find((x) => s.keyOf(x) === key);
    const n = it && s.nextEp(it);
    if (n && s.aired(it, n.season, n.episode)) s.setPartial(it, n.season, n.episode, s.partialOf(it, n.season, n.episode) ? false : null);
    push();
  });

  // Ana penceredeki değişiklikler (senkron, başka ekrandan işaretleme) açık panele de yansısın.
  WF.bus.on('store:change', WF.debounce(push, 250));

  T.event.listen('app:quit', async () => {
    try {
      await S().whenIdle();
      if (window.watchflowAPI && window.watchflowAPI.flushSync) await window.watchflowAPI.flushSync();
    } catch (_) { /* yine de çık */ }
    T.core.invoke('quit_app').catch(() => {});
  });
})();
