/* Cliffie — İstatistik: grafik yok; büyük sayılar, kısa cümleler, tıklanabilir yapımlar.
   Süre verisi kayıtta yok: film/bölüm başına ortalama süreyle tahmin edilir (ekranda "≈" ile belirtilir).
   Hesap compute() içinde saf tutulur (testlenir); çizim yalnız sonucu yazar. */
(function () {
  'use strict';
  const { html, mount } = WF;
  const S = () => WF.store;
  const t = (...a) => WF.t(...a);
  let root = null;

  /** Ortalama süreler (dakika): film, dizi bölümü, anime bölümü */
  const MIN = { movie: 110, tv: 42, anime: 24 };
  /** Aynı anda bu kadar çok bölüm işaretlendiyse toplu işaretlemedir ("hepsini izledim"); etkinlik sayılmaz. */
  const BULK = 4;

  function compute(items, s, now = Date.now()) {
    const watchedEps = (it) => (it.watchedEpisodes || []).length;
    const filmDone = (it) => it.type === 'movie' && (s.kindOfItem(it) === 'completed' || !!it.watchedAt);
    const minsOf = (it) => (it.type === 'movie' ? (filmDone(it) ? MIN.movie : 0) : watchedEps(it) * MIN[it.type]);

    const byType = {};
    s.TYPES.forEach((ty) => { byType[ty] = { total: 0, done: 0, eps: 0, mins: 0 }; });
    let mins = 0, eps = 0, films = 0, seriesDone = 0, started = 0, dropped = 0, since = 0;
    const rated = [];
    const decades = new Map();
    let oldest = null;
    items.forEach((it) => {
      const k = s.kindOfItem(it);
      const b = byType[it.type]; if (!b) return;
      const m = minsOf(it);
      const e = it.type === 'movie' ? 0 : watchedEps(it);
      const seen = it.type === 'movie' ? filmDone(it) : e > 0;
      b.total++; b.mins += m; b.eps += e;
      mins += m; eps += e;
      if (it.type === 'movie' && seen) { films++; b.done++; }
      if (it.type !== 'movie') {
        if (e > 0 || k === 'completed') started++;
        if (k === 'completed') { seriesDone++; b.done++; }
        if (k === 'dropped') dropped++;
      }
      const added = new Date(it.dateAdded || 0).getTime();
      if (added > 0 && (!since || added < since)) since = added;
      if (it.userRating) rated.push(it);
      const y = parseInt(it.year, 10);
      if (seen && y > 1880) {
        const d = Math.floor(y / 10) * 10;
        decades.set(d, (decades.get(d) || 0) + 1);
        if (!oldest || y < parseInt(oldest.year, 10)) oldest = it;
      }
    });

    // puan: ortalama, en sık yıldız, herkesle ayrıştığın yapımlar (senin 1–5 → 0–10)
    const avg = rated.length ? rated.reduce((n, it) => n + Number(it.userRating), 0) / rated.length : 0;
    const starCount = [0, 0, 0, 0, 0, 0];
    rated.forEach((it) => { starCount[Math.round(it.userRating)] = (starCount[Math.round(it.userRating)] || 0) + 1; });
    const topStar = starCount.reduce((best, n, i) => (n > (starCount[best] || 0) ? i : best), 0);
    const gap = (it) => Number(it.userRating) * 2 - Number(it.rating);
    const comparable = rated.filter((it) => Number(it.rating) > 0);
    const loved = comparable.filter((it) => gap(it) >= 1.5).sort((a, b) => gap(b) - gap(a)).slice(0, 5);
    const cold = comparable.filter((it) => gap(it) <= -2).sort((a, b) => gap(a) - gap(b)).slice(0, 5);

    // uzun yolculuklar: en çok bölüm izlenen diziler
    const journeys = items.filter((it) => it.type !== 'movie' && watchedEps(it) > 0)
      .sort((a, b) => minsOf(b) - minsOf(a)).slice(0, 6)
      .map((it) => ({ it, eps: watchedEps(it), mins: minsOf(it) }));

    // sıradakiler: izlenecek listesi ne kadar sürer
    let queueMins = 0, queueN = 0;
    items.forEach((it) => {
      if (s.kindOfItem(it) !== 'planned') return;
      queueN++;
      queueMins += it.type === 'movie' ? MIN.movie : Math.max(0, (s.totalEps(it) || 0) - watchedEps(it)) * MIN[it.type];
    });

    let favDecade = null;
    const seenTotal = [...decades.values()].reduce((a, b) => a + b, 0);
    decades.forEach((n, d) => { if (!favDecade || n > favDecade.n) favDecade = { decade: d, n, pct: Math.round((n / seenTotal) * 100) }; });

    return {
      mins, eps, films, seriesDone, started, dropped, since, byType,
      completion: started ? Math.round((seriesDone / started) * 100) : null,
      rated: rated.length, avg, topStar, topStarN: starCount[topStar] || 0, loved, cold,
      journeys, queueMins, queueN, favDecade, oldest,
      activity: activity(items, now)
    };
  }

  /** İzleme anlarından etkinlik: bu yıl, en yoğun gün, en uzun seri, gece oranı. */
  function activity(items, now) {
    const raw = [];
    items.forEach((it) => {
      Object.values(it.episodeWatchedAt || {}).forEach((at) => raw.push({ at, it, film: false }));
      if (it.type === 'movie' && it.watchedAt) raw.push({ at: it.watchedAt, it, film: true });
    });
    const same = new Map();
    raw.forEach((x) => same.set(x.at, (same.get(x.at) || 0) + 1));
    const ev = raw.filter((x) => same.get(x.at) < BULK).map((x) => ({ ...x, d: new Date(x.at) })).filter((x) => !isNaN(x.d));
    if (ev.length < 5) return null;

    const year = new Date(now).getFullYear();
    const thisYear = ev.filter((x) => x.d.getFullYear() === year);
    const days = new Map();
    ev.forEach((x) => {
      const k = WF.store.dayKey(x.d);
      const e = days.get(k) || { k, d: x.d, n: 0, titles: new Map() };
      e.n++; e.titles.set(x.it.title, (e.titles.get(x.it.title) || 0) + 1);
      days.set(k, e);
    });
    let best = null;
    days.forEach((e) => { if (!best || e.n > best.n) best = e; });
    const bestTitle = best ? [...best.titles.entries()].sort((a, b) => b[1] - a[1])[0][0] : '';

    const sorted = [...days.values()].map((e) => WF.date.dayStart(e.d).getTime()).sort((a, b) => a - b);
    let streak = 1, run = 1;
    for (let i = 1; i < sorted.length; i++) {
      run = Math.round((sorted[i] - sorted[i - 1]) / WF.date.DAY) === 1 ? run + 1 : 1;
      if (run > streak) streak = run;
    }
    const night = ev.filter((x) => { const h = x.d.getHours(); return h >= 22 || h < 4; }).length;
    const wd = [0, 0, 0, 0, 0, 0, 0];
    ev.forEach((x) => { wd[x.d.getDay()]++; });
    const topWd = wd.indexOf(Math.max(...wd));

    return {
      n: ev.length,
      yearEps: thisYear.filter((x) => !x.film).length, yearFilms: thisYear.filter((x) => x.film).length,
      best: best && best.n > 2 ? { n: best.n, d: best.d, title: bestTitle } : null,
      streak: streak > 2 ? streak : 0,
      nightPct: ev.length >= 20 ? Math.round((night / ev.length) * 100) : null,
      topWd, activeDays: days.size
    };
  }

  /* ---------- çizim ---------- */
  const nf = (n, d = 0) => Number(n).toLocaleString(WF.date.locale(), { maximumFractionDigits: d, minimumFractionDigits: d ? 1 : 0 });
  const hours = (m) => nf(Math.round(m / 60));
  const thumb = (it) => html`<span class="stx-th">${WF.img(it.imageUrl, '')}</span>`;
  const weekday = (i) => { const w = new Date(2024, 0, 7 + i).toLocaleDateString(WF.date.locale(), { weekday: 'long' }); return w.charAt(0).toLocaleUpperCase(WF.date.locale()) + w.slice(1); };
  const pct = (n) => (WF.lang === 'tr' ? '%' + n : n + '%');
  /** Türkçe on yıl eki ses uyumuyla: 2010'lar, 2000'ler, 1990'lar, 1980'ler… (son okunan sözcüğe göre; yüzler ve binler -ler) */
  const TR_TENS = { 0: 'ler', 10: 'lar', 20: 'ler', 30: 'lar', 40: 'lar', 50: 'ler', 60: 'lar', 70: 'ler', 80: 'ler', 90: 'lar' };
  const decadeLabel = (d) => (WF.lang === 'tr' ? `${d}'${TR_TENS[d % 100]}` : t('stx.decadeV', { d }));

  function fact({ label, value, unit, note, it }) {
    const attrs = it ? WF.raw(`data-key="${WF.esc(S().keyOf(it))}" tabindex="0" role="button"`) : '';
    return html`<div class="stx-fact ${it ? 'is-link' : ''}" ${attrs}>
      <span class="stx-l">${label}</span>
      <b class="stx-v num">${value}${unit ? html`<small>${unit}</small>` : ''}</b>
      ${note ? html`<span class="stx-n">${note}</span>` : ''}</div>`;
  }
  function row(it, right, sub) {
    return html`<div class="stx-row" data-key="${S().keyOf(it)}" tabindex="0" role="button">${thumb(it)}
      <span class="stx-rt"><b class="truncate">${it.title}</b><span class="faint truncate">${sub}</span></span>
      <span class="stx-rr num">${right}</span></div>`;
  }

  function render() {
    if (!root) return;
    const s = S();
    const items = s.items();
    if (!items.length) {
      mount(root, html`<div class="page-head"><div><h1>${t('nav.stats')}</h1></div></div>${WF.ui.empty({ icon: 'stats', title: t('stx.emptyTitle'), text: t('stx.emptyText') })}`);
      return;
    }
    const r = compute(items, s);
    const a = r.activity;
    const days = r.mins / 60 / 24;
    const facts = [
      r.rated ? fact({ label: t('stx.avg'), value: nf(r.avg, 1), unit: '/5', note: t('stx.avgNote', { n: nf(r.rated), star: r.topStar, k: nf(r.topStarN) }) }) : null,
      r.completion != null ? fact({ label: t('stx.completion'), value: pct(r.completion), note: t('stx.completionNote', { done: nf(r.seriesDone), n: nf(r.started), drop: nf(r.dropped) }) }) : null,
      r.journeys[0] ? fact({ label: t('stx.longest'), value: r.journeys[0].it.title, note: t('stx.epsHours', { eps: nf(r.journeys[0].eps), h: hours(r.journeys[0].mins) }), it: r.journeys[0].it }) : null,
      r.queueN ? fact({ label: t('stx.queue'), value: '≈ ' + hours(r.queueMins), unit: t('stx.hoursUnit'), note: t('stx.queueNote', { n: nf(r.queueN) }) }) : null,
      r.favDecade ? fact({ label: t('stx.decade'), value: decadeLabel(r.favDecade.decade), note: t('stx.decadeNote', { pct: r.favDecade.pct }) }) : null,
      r.oldest ? fact({ label: t('stx.oldest'), value: r.oldest.title, note: String(r.oldest.year), it: r.oldest }) : null,
      a && a.best ? fact({ label: t('stx.binge'), value: nf(a.best.n), unit: t('stx.epUnit'), note: `${WF.date.fmt(a.best.d, { day: 'numeric', month: 'long', year: 'numeric' })} · ${a.best.title}` }) : null,
      a && a.streak ? fact({ label: t('stx.streak'), value: nf(a.streak), unit: t('stx.dayUnit'), note: t('stx.streakNote') }) : null,
      a && a.nightPct != null ? fact({ label: t('stx.night'), value: pct(a.nightPct), note: t('stx.nightNote') }) : null,
      a && a.activeDays >= 14 ? fact({ label: t('stx.weekday'), value: weekday(a.topWd), note: t('stx.weekdayNote', { n: nf(a.activeDays) }) }) : null
    ].filter(Boolean);

    mount(root, html`
      <div class="page-head"><div><h1>${t('nav.stats')}</h1>
        <p class="sub">${r.since ? t('stx.since', { d: WF.date.fmt(r.since, { month: 'long', year: 'numeric' }), n: nf(items.length) }) : t('stx.count', { n: nf(items.length) })}</p></div></div>

      <section class="stx-hero">
        <div class="stx-big"><span class="stx-approx">≈</span><b class="display num">${hours(r.mins)}</b><span class="stx-unit">${t('stx.hoursUnit')}</span></div>
        <p class="stx-lede">${days >= 1 ? t('stx.lede', { d: nf(days, days < 10 ? 1 : 0) }) : t('stx.ledeShort')}</p>
        <div class="stx-trio">
          <div><b class="num">${nf(r.eps)}</b><span>${t('stx.eps')}</span></div>
          <div><b class="num">${nf(r.films)}</b><span>${t('stx.films')}</span></div>
          <div><b class="num">${nf(r.seriesDone)}</b><span>${t('stx.seriesDone')}</span></div>
          ${a ? html`<div><b class="num">${nf(a.yearEps + a.yearFilms)}</b><span>${t('stx.thisYear', { y: new Date().getFullYear() })}</span></div>` : ''}
        </div>
        <p class="stx-foot faint">${t('stx.estimate', { m: MIN.movie, tv: MIN.tv, an: MIN.anime })}</p>
      </section>

      ${facts.length ? html`<div class="stx-facts">${facts}</div>` : ''}
      ${!a ? html`<p class="stx-hint faint">${t('stx.noActivity')}</p>` : ''}

      <section class="sec">
        <div class="sec-head"><div><h2>${t('stx.byType')}</h2></div></div>
        <div class="stx-types">${s.TYPES.map((ty) => { const b = r.byType[ty]; return html`<div class="stx-type">
          <span class="stx-tl">${WF.icon(WF.typeIcon(ty), 17, 1.9)}${WF.ui.typeLabel(ty)}</span>
          <b class="num">≈ ${hours(b.mins)} <small>${t('stx.hoursUnit')}</small></b>
          <span class="faint">${ty === 'movie' ? t('stx.typeMovie', { done: nf(b.done), n: nf(b.total) }) : t('stx.typeSeries', { eps: nf(b.eps), done: nf(b.done), n: nf(b.total) })}</span></div>`; })}</div>
      </section>

      ${r.journeys.length ? html`<section class="sec">
        <div class="sec-head"><div><h2>${t('stx.journeys')}</h2><p>${t('stx.journeysSub')}</p></div></div>
        <div class="stx-list">${r.journeys.map((j) => row(j.it, html`≈ ${hours(j.mins)} <small>${t('stx.hoursUnit')}</small>`, `${nf(j.eps)} ${t('stx.epUnit')}`))}</div>
      </section>` : ''}

      ${r.loved.length || r.cold.length ? html`<section class="sec">
        <div class="sec-head"><div><h2>${t('stx.vsAll')}</h2><p>${t('stx.vsAllSub')}</p></div></div>
        <div class="stx-two">
          ${r.loved.length ? html`<div><h3 class="stx-h3">${t('stx.loved')}</h3><div class="stx-list">${r.loved.map((it) => row(it, html`${it.userRating}<small>/5</small>`, t('stx.theyGave', { r: nf(it.rating, 1) })))}</div></div>` : ''}
          ${r.cold.length ? html`<div><h3 class="stx-h3">${t('stx.cold')}</h3><div class="stx-list">${r.cold.map((it) => row(it, html`${it.userRating}<small>/5</small>`, t('stx.theyGave', { r: nf(it.rating, 1) })))}</div></div>` : ''}
        </div>
      </section>` : ''}`);
  }

  function mountView(el) {
    root = el;
    root.addEventListener('click', (e) => {
      const k = e.target.closest('[data-key]'); if (!k) return;
      const { item } = WF.ui.resolve(k.dataset.key);
      if (item) WF.detail.open(item.type, item.id);
    });
    root.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-key]')) { e.preventDefault(); e.target.click(); } });
  }

  WF.stats = { compute, MIN };
  WF.views.stats = { mount: mountView, render };
})();
