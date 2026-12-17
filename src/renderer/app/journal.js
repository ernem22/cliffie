/* Watchflow — Günlük: izlediğin her oturum bir "seans"tır.
   • Seanslar izleme geçmişinden türetilir (bölüm/film işaretleme zamanları); günlük boş başlamaz.
   • Üstüne yazdıkların (not, seans puanı, kiminle, yeniden izleme) öğenin journal alanında durur.
   • Not düşülmüş seanslar zaman çizelgesinde öne çıkar; yalın seanslar tek satır kalır. */
(function () {
  'use strict';
  const { html, raw, mount, icon: ic } = Object.assign({}, WF, { icon: WF.icon });
  const S = () => WF.store;
  const t = (...a) => WF.t(...a);

  let root = null;
  const st = { year: new Date().getFullYear(), month: null, type: 'all', noted: false, q: '', limit: 90 };

  /* ---------- seans modeli ---------- */
  let cache = null;
  WF.bus.on('store:change', () => { cache = null; });

  const parseEp = (id) => { const m = /^s(\d+)e(\d+)$/.exec(id); return m ? { s: +m[1], e: +m[2] } : null; };

  /** Tüm seanslar, yeniden eskiye. { it, key, date, eps:[{s,e}], film, entry } */
  function sessions() {
    if (cache) return cache;
    const s = S();
    const out = [];
    s.items().forEach((it) => {
      const days = new Map();
      const day = (k) => days.get(k) || days.set(k, { eps: new Set(), film: false }).get(k);
      if (s.isSeries(it)) {
        Object.entries(it.episodeWatchedAt || {}).forEach(([ep, at]) => { const k = s.dayKey(at); if (k && parseEp(ep)) day(k).eps.add(ep); });
      } else if (it.watchedAt && s.isDone(it)) {
        const k = s.dayKey(it.watchedAt); if (k) day(k).film = true;
      }
      const j = it.journal || {};
      Object.keys(j).forEach((k) => {
        const e = j[k] || {};
        const d = day(k);
        (e.eps || []).forEach((ep) => { if (ep === 'film') d.film = true; else if (parseEp(ep)) d.eps.add(ep); });
      });
      days.forEach((d, k) => {
        const entry = j[k] || null;
        if (entry && entry.hidden) return;
        const has = d.eps.size || d.film || (entry && (entry.note || entry.rating || entry.with));
        if (!has) return;
        const eps = [...d.eps].map(parseEp).sort((a, b) => a.s - b.s || a.e - b.e);
        out.push({ it, key: k, date: s.dayDate(k), eps, film: d.film || (!s.isSeries(it) && !eps.length), entry });
      });
    });
    out.sort((a, b) => b.date - a.date || S().lastActivity(b.it) - S().lastActivity(a.it));
    cache = out;
    return out;
  }
  const isRich = (x) => !!(x.entry && (x.entry.note || x.entry.with));

  /** "S2 · B3–5, 8" — tam sezon "S2 tamamı"; çok sezonda özet */
  function epsLabel(x) {
    if (!S().isSeries(x.it)) return t('jr.film');
    if (!x.eps.length) return t('jr.noteOnly');
    const by = new Map();
    x.eps.forEach((p) => (by.get(p.s) || by.set(p.s, []).get(p.s)).push(p.e));
    if (by.size > 3) return t('jr.manySeasons', { s: by.size, n: x.eps.length });
    const seasons = S().seasonsOf(x.it);
    return [...by.entries()].map(([sn, arr]) => {
      const info = seasons.find((z) => z.seasonNumber === sn);
      if (info && arr.length >= info.episodeCount && arr.length > 1) return t('jr.wholeSeason', { s: sn });
      const parts = [];
      let a = arr[0], b = arr[0];
      for (let i = 1; i <= arr.length; i++) {
        if (arr[i] === b + 1) { b = arr[i]; continue; }
        parts.push(a === b ? String(a) : `${a}–${b}`);
        a = b = arr[i];
      }
      return t('jr.epRange', { s: sn, e: parts.join(', ') });
    }).join(' · ');
  }
  const unitCount = (x) => (S().isSeries(x.it) ? x.eps.length : 1);

  function filtered(all) {
    const qn = WF.norm(st.q.trim());
    return all.filter((x) => {
      if (x.date.getFullYear() !== st.year) return false;
      if (st.month != null && x.date.getMonth() !== st.month) return false;
      if (st.type !== 'all' && x.it.type !== st.type) return false;
      if (st.noted && !isRich(x)) return false;
      if (qn && !WF.norm(x.it.title).includes(qn) && !WF.norm((x.entry && (x.entry.note || '') + ' ' + (x.entry.with || '')) || '').includes(qn)) return false;
      return true;
    });
  }

  /* ---------- yıl hesapları ---------- */
  function yearStats(list) {
    const months = Array(12).fill(0);
    const weekdays = Array(7).fill(0);
    let eps = 0, films = 0, notes = 0;
    const per = new Map();
    const days = new Set();
    list.forEach((x) => {
      months[x.date.getMonth()]++;
      weekdays[(x.date.getDay() + 6) % 7]++;
      if (S().isSeries(x.it)) eps += x.eps.length; else films++;
      if (x.entry && x.entry.note) notes++;
      const k = S().keyOf(x.it);
      const p = per.get(k) || per.set(k, { it: x.it, n: 0, units: 0 }).get(k);
      p.n++; p.units += unitCount(x);
      days.add(x.key);
    });
    // en uzun seri (ardışık gün)
    const sorted = [...days].map((k) => S().dayDate(k).getTime()).sort((a, b) => a - b);
    let best = 0, run = 0, prev = null;
    sorted.forEach((d) => { run = prev != null && Math.round((d - prev) / WF.date.DAY) === 1 ? run + 1 : 1; prev = d; if (run > best) best = run; });
    const top = [...per.values()].sort((a, b) => b.n - a.n || b.units - a.units).slice(0, 4);
    const loved = list.filter((x) => x.entry && x.entry.rating >= 4).sort((a, b) => b.entry.rating - a.entry.rating || b.date - a.date);
    const seenLoved = new Set();
    const lovedUniq = loved.filter((x) => { const k = S().keyOf(x.it); if (seenLoved.has(k)) return false; seenLoved.add(k); return true; }).slice(0, 6);
    return { months, weekdays, eps, films, notes, sessions: list.length, days: days.size, streak: best, top, loved: lovedUniq };
  }
  function yearsWithData(all) {
    const ys = new Set(all.map((x) => x.date.getFullYear()));
    ys.add(new Date().getFullYear());
    return [...ys].sort((a, b) => a - b);
  }

  /* ---------- parçalar ---------- */
  const monthName = (m, style = 'long') => new Date(2000, m, 1).toLocaleDateString(WF.date.locale(), { month: style });
  const weekdayName = (i, style = 'short') => new Date(2024, 0, 1 + i).toLocaleDateString(WF.date.locale(), { weekday: style }); // 1 Ocak 2024 = Pazartesi

  function quietStars(n) {
    return html`<span class="jr-stars" aria-label="${t('jr.ratedN', { n })}" title="${t('rating.' + n)}">${[1, 2, 3, 4, 5].map((i) => html`<i class="${i <= n ? 'on' : ''}">${WF.iconFill('star', 12)}</i>`)}</span>`;
  }

  function entryRow(x) {
    const it = x.it;
    const e = x.entry || {};
    const rich = isRich(x);
    const kick = S().isSeries(it) ? [WF.ui.typeLabel(it.type), epsLabel(x)] : [WF.ui.typeLabel(it.type), it.year].filter(Boolean);
    return html`<article class="jr-e ${rich ? 'is-rich' : ''}" data-key="${S().keyOf(it)}" data-day="${x.key}" tabindex="0" role="button" aria-label="${it.title} · ${epsLabel(x)}">
      <button class="jr-poster" data-j="open" tabindex="-1" aria-label="${t('act.openDetail')}">${WF.img(it.imageUrl, '')}</button>
      <div class="jr-body">
        <div class="jr-line">
          <h3 class="jr-title truncate">${it.title}</h3>
          ${e.rewatch ? html`<span class="jr-re" title="${t('jr.rewatch')}">${ic('refresh', 12, 2.4)}${t('jr.rewatchShort')}</span>` : ''}
          ${e.rating ? quietStars(e.rating) : ''}
        </div>
        <div class="jr-kick truncate">${kick.join(' · ')}</div>
        ${e.note ? html`<p class="jr-note">${e.note}</p>` : ''}
        ${e.with ? html`<p class="jr-with">${t('jr.withLabel', { who: e.with })}</p>` : ''}
      </div>
      ${rich ? '' : html`<button class="btn btn-ghost btn-sm jr-add-note" data-j="edit">${ic('pencil', 14, 2)}${t('jr.addNote')}</button>`}
    </article>`;
  }

  function timeline(list) {
    if (!list.length) return '';
    const shown = list.slice(0, st.limit);
    const today = S().dayKey(new Date());
    const yest = S().dayKey(WF.date.addDays(new Date(), -1));
    const byMonth = new Map();
    shown.forEach((x) => { const m = x.date.getMonth(); (byMonth.get(m) || byMonth.set(m, []).get(m)).push(x); });
    const all = filtered(sessions());
    return html`${[...byMonth.entries()].map(([m, arr]) => {
      const total = all.filter((x) => x.date.getMonth() === m).length;
      const byDay = new Map();
      arr.forEach((x) => (byDay.get(x.key) || byDay.set(x.key, []).get(x.key)).push(x));
      return html`<section class="jr-month">
        <header class="jr-mh"><h2>${monthName(m)}</h2><span class="cnt num">${t('jr.nSessions', { n: total })}</span><span class="jr-mh-line"></span></header>
        ${[...byDay.entries()].map(([k, xs]) => {
          const d = S().dayDate(k);
          const rel = k === today ? t('time.today') : k === yest ? t('time.yesterday') : weekdayName((d.getDay() + 6) % 7, 'long');
          return html`<div class="jr-day ${k === today ? 'is-today' : ''}">
            <div class="jr-date"><b class="num">${d.getDate()}</b><span>${rel}</span></div>
            <div class="jr-entries">${xs.sort((a, b) => Number(isRich(b)) - Number(isRich(a))).map(entryRow)}</div>
          </div>`;
        })}
      </section>`;
    })}
    ${list.length > shown.length ? html`<div class="jr-more"><button class="btn" data-j="more">${t('jr.older', { n: list.length - shown.length })}</button></div>` : ''}`;
  }

  function monthStrip(stats) {
    const max = Math.max(1, ...stats.months);
    const now = new Date();
    return html`<div class="jr-months" role="group" aria-label="${t('jr.months')}">
      ${stats.months.map((n, m) => {
        const future = st.year === now.getFullYear() && m > now.getMonth();
        return html`<button class="jr-m ${st.month === m ? 'is-on' : ''} ${!n ? 'is-empty' : ''}" data-m="${m}" ${future && !n ? raw('disabled') : ''} aria-pressed="${st.month === m}" title="${monthName(m)} · ${t('jr.nSessions', { n })}">
          <span class="jr-m-bar"><i style="--h:${n ? Math.max(8, Math.round((n / max) * 100)) : 0}%"></i></span>
          <span class="jr-m-l">${monthName(m, 'short')}</span><span class="jr-m-n num">${n || ''}</span></button>`;
      })}</div>`;
  }

  function side(stats) {
    const wmax = Math.max(1, ...stats.weekdays);
    const busiest = stats.sessions ? stats.weekdays.indexOf(Math.max(...stats.weekdays)) : -1;
    return html`<aside class="jr-side">
      <div class="card jr-book">
        <h3 class="jr-side-h">${t('jr.yearBook', { y: st.year })}</h3>
        <div class="jr-nums">
          <div><b class="num">${stats.sessions}</b><span>${t('jr.sessions')}</span></div>
          <div><b class="num">${stats.eps}</b><span>${t('jr.episodes')}</span></div>
          <div><b class="num">${stats.films}</b><span>${t('jr.films')}</span></div>
        </div>
        <p class="jr-facts">${[
          stats.days ? t('jr.factDays', { n: stats.days }) : '',
          stats.streak > 1 ? t('jr.factStreak', { n: stats.streak }) : '',
          stats.notes ? t('jr.factNotes', { n: stats.notes }) : ''
        ].filter(Boolean).join(' · ') || t('jr.factNone')}</p>
        ${stats.sessions ? html`<div class="jr-week" aria-label="${t('jr.byWeekday')}">
          ${stats.weekdays.map((n, i) => html`<div class="jr-wd ${i === busiest ? 'is-top' : ''}" title="${weekdayName(i, 'long')} · ${n}"><span class="jr-wd-bar"><i style="--h:${Math.round((n / wmax) * 100)}%"></i></span><span>${weekdayName(i, 'short')}</span></div>`)}
        </div>
        <p class="jr-facts">${t('jr.busiest', { d: weekdayName(busiest, 'long') })}</p>` : ''}
      </div>
      ${stats.top.length ? html`<div class="jr-side-sec">
        <h3 class="jr-side-h">${t('jr.mostReturned')}</h3>
        <ol class="jr-top">${stats.top.map((p, i) => html`<li class="jr-top-row" data-key="${S().keyOf(p.it)}" data-j="open" tabindex="0" role="button">
          <span class="jr-top-i num">${i + 1}</span><span class="jr-top-thumb">${WF.img(p.it.imageUrl, '')}</span>
          <span class="jr-top-txt"><b class="truncate">${p.it.title}</b><span class="faint">${S().isSeries(p.it) ? t('jr.topSeries', { n: p.n, e: p.units }) : t('jr.topFilm', { n: p.n })}</span></span></li>`)}</ol>
      </div>` : ''}
      ${stats.loved.length ? html`<div class="jr-side-sec">
        <h3 class="jr-side-h">${t('jr.loved')}</h3>
        <div class="jr-loved">${stats.loved.map((x) => html`<button class="jr-lv" data-key="${S().keyOf(x.it)}" data-j="open" title="${x.it.title} · ${t('rating.' + x.entry.rating)}">${WF.img(x.it.imageUrl, x.it.title)}</button>`)}</div>
      </div>` : ''}
    </aside>`;
  }

  /* ---------- sayfa ---------- */
  function render() {
    if (!root) return;
    const all = sessions();
    const years = yearsWithData(all);
    if (!years.includes(st.year)) st.year = years[years.length - 1];
    const yearList = all.filter((x) => x.date.getFullYear() === st.year);
    const stats = yearStats(yearList);
    const list = filtered(all);
    const ti = years.indexOf(st.year);
    const counts = { all: yearList.length };
    S().TYPES.forEach((ty) => { counts[ty] = yearList.filter((x) => x.it.type === ty).length; });
    const sub = stats.sessions
      ? [t('jr.nSessions', { n: stats.sessions }), stats.eps ? t('jr.nEpisodes', { n: stats.eps }) : '', stats.films ? t('jr.nFilms', { n: stats.films }) : ''].filter(Boolean).join(' · ')
      : t('jr.subEmpty');

    if (!all.length) {
      mount(root, html`<div class="page-head"><div><h1>${t('nav.journal')}</h1><p class="sub">${t('jr.lede')}</p></div></div>
        ${WF.ui.empty({ icon: 'book', title: t('jr.emptyTitle'), text: t('jr.emptyText'), action: html`<button class="btn btn-primary" data-j="write" style="margin-top:8px">${ic('pencil', 16, 2.2)}${t('jr.write')}</button>` })}`);
      return;
    }

    mount(root, html`
      <div class="page-head ph-compact jr-head">
        <h1>${t('nav.journal')}</h1><span class="ph-count num">${sub}</span>
        <span class="grow"></span>
        <div class="acts">
          <div class="jr-yr">
            <button class="btn btn-ghost btn-icon btn-sm" data-j="y-prev" ${ti <= 0 ? raw('disabled') : ''} aria-label="${t('jr.prevYear')}">${ic('left', 16, 2.2)}</button>
            <b class="num">${st.year}</b>
            <button class="btn btn-ghost btn-icon btn-sm" data-j="y-next" ${ti >= years.length - 1 ? raw('disabled') : ''} aria-label="${t('jr.nextYear')}">${ic('right', 16, 2.2)}</button>
          </div>
          <button class="btn btn-sm btn-primary" data-j="write">${ic('pencil', 15, 2.2)}${t('jr.write')}</button>
        </div>
      </div>

      ${monthStrip(stats)}

      <div class="toolbar tb-compact jr-tools">
        <div class="seg" role="group" aria-label="${t('jr.typeFilter')}">${['all', ...S().TYPES].map((ty) => html`<button class="${st.type === ty ? 'is-on' : ''}" data-ty="${ty}">${t('type.' + ty)}<span class="n num">${counts[ty]}</span></button>`)}</div>
        <button class="chip ${st.noted ? 'is-on' : ''}" data-j="noted" aria-pressed="${st.noted}">${ic('pencil', 13, 2.2)}${t('jr.onlyNoted')}</button>
        ${st.month != null ? html`<button class="chip is-on" data-j="month-clear">${monthName(st.month)}${ic('x', 13, 2.4)}</button>` : ''}
        <span class="grow"></span>
        <label class="tb-search">${ic('search', 15, 2.2)}<input class="input" data-l="q" value="${st.q}" placeholder="${t('jr.searchPh')}" aria-label="${t('jr.searchPh')}">${st.q ? html`<button class="tb-clear" data-j="q-clear" aria-label="${t('common.clear')}">${ic('x', 14, 2.4)}</button>` : ''}</label>
      </div>

      <div class="jr-cols">
        <div class="jr-tl">${list.length ? timeline(list) : html`<p class="jr-none">${st.q || st.noted || st.type !== 'all' || st.month != null ? t('jr.noMatch') : t('jr.noYear', { y: st.year })}</p>`}</div>
        ${side(stats)}
      </div>`);
  }

  /* ---------- etkileşim ---------- */
  function mountView(el) {
    root = el;
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-j], [data-m], [data-ty]');
      const row = e.target.closest('.jr-e');
      if (b && b.dataset.m != null) { const m = +b.dataset.m; st.month = st.month === m ? null : m; st.limit = 90; render(); return; }
      if (b && b.dataset.ty) { st.type = b.dataset.ty; st.limit = 90; render(); return; }
      const j = b && b.dataset.j;
      if (j === 'write') { write(); return; }
      if (j === 'y-prev' || j === 'y-next') { const ys = yearsWithData(sessions()); const i = ys.indexOf(st.year) + (j === 'y-prev' ? -1 : 1); if (ys[i]) { st.year = ys[i]; st.month = null; st.limit = 90; render(); } return; }
      if (j === 'noted') { st.noted = !st.noted; render(); return; }
      if (j === 'month-clear') { st.month = null; render(); return; }
      if (j === 'q-clear') { st.q = ''; render(); return; }
      if (j === 'more') { st.limit += 120; render(); return; }
      if (j === 'open') { const host = b.closest('[data-key]'); const { item } = WF.ui.resolve(host.dataset.key); if (item) WF.detail.open(item.type, item.id, { tab: 'journal' }); return; }
      if (row) { const { item } = WF.ui.resolve(row.dataset.key); if (item) write({ item, day: row.dataset.day }); }
    });
    root.addEventListener('input', WF.debounce((e) => { if (e.target.matches('[data-l="q"]')) { st.q = e.target.value; st.limit = 90; render(); const i = root.querySelector('[data-l="q"]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } } }, 160));
    root.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.jr-e, .jr-top-row')) { e.preventDefault(); e.target.click(); }
    });
  }

  /* ---------- Günlüğe yaz ---------- */
  /**
   * @param o { item?, day? } — day verilirse o günün seansı düzenlenir
   */
  function write(o = {}) {
    const s = S();
    const today = s.dayKey(new Date());
    const w = { item: o.item || null, day: o.day || today, editing: !!o.day, q: '', rating: 0, note: '', with: '', rewatch: false, mark: true, season: null, from: null, to: null };

    function load() {
      const it = w.item;
      const ex = it && it.journal && it.journal[w.day];
      w.rating = ex && ex.rating || 0; w.note = ex && ex.note || ''; w.with = ex && ex.with || ''; w.rewatch = !!(ex && ex.rewatch);
      if (!it) return;
      if (s.isSeries(it)) {
        const seasons = s.seasonsOf(it);
        const x = w.editing ? sessions().find((z) => z.it === it && z.key === w.day) : null;
        if (x && x.eps.length) { w.season = x.eps[0].s; w.from = x.eps[0].e; w.to = x.eps.filter((p) => p.s === w.season).slice(-1)[0].e; }
        else {
          const n = s.nextEp(it);
          w.season = n ? n.season : seasons.length ? seasons[0].seasonNumber : 1;
          w.from = w.to = n ? n.episode : 1;
          if (!n && seasons.length) w.rewatch = true;
        }
        w.mark = !w.editing;
      } else {
        const done = s.isDone(it);
        w.mark = !done;
        if (done && !w.editing) w.rewatch = true;
      }
    }
    load();

    const seasonOpts = (it) => {
      const ss = s.seasonsOf(it);
      // sezon verisi yoksa elle seçim için makul bir üst sınır
      return ss.length ? ss : [{ seasonNumber: w.season || 1, episodeCount: Math.max(w.to || 1, 30), seasonName: '' }];
    };
    function selectedEps() {
      if (!w.item || !s.isSeries(w.item)) return [];
      const a = Math.min(w.from, w.to), b = Math.max(w.from, w.to);
      return Array.from({ length: b - a + 1 }, (_, i) => ({ s: w.season, e: a + i }));
    }
    function allWatched() {
      const set = new Set(w.item.watchedEpisodes || []);
      return selectedEps().every((p) => set.has(s.epKey(p.s, p.e)));
    }

    function pickResults() {
      const qn = WF.norm(w.q.trim());
      const pool = s.items().filter((it) => !qn || WF.norm(it.title).includes(qn))
        .sort((a, b) => {
          const ka = s.kindOfItem(a) === 'watching' ? 0 : 1, kb = s.kindOfItem(b) === 'watching' ? 0 : 1;
          return ka - kb || s.lastActivity(b) - s.lastActivity(a);
        }).slice(0, 8);
      return html`${pool.length ? pool.map((it) => html`<button class="jw-r" data-w="pick" data-key="${s.keyOf(it)}" role="option">
          <span class="jw-r-thumb">${WF.img(it.imageUrl, '')}</span>
          <span class="jw-r-txt"><b class="truncate">${it.title}</b><span class="faint">${[WF.ui.typeLabel(it.type), it.year, s.statusLabel(it.status)].filter(Boolean).join(' · ')}</span></span>
          ${s.isSeries(it) && s.nextEp(it) && s.kindOfItem(it) === 'watching' ? html`<span class="jw-r-next num">${WF.ui.epShort(s.nextEp(it).season, s.nextEp(it).episode)}</span>` : ''}</button>`)
          : html`<p class="faint jw-none">${t('jr.pickNone')}</p>`}`;
    }
    const pickBody = () => html`<div class="jw-pick">
        <label class="tb-search jw-search">${ic('search', 15, 2.2)}<input class="input" data-w="q" value="${w.q}" placeholder="${t('jr.pickPh')}" autofocus></label>
        <div class="jw-res" role="listbox">${pickResults()}</div>
      </div>`;

    function formBody() {
      const it = w.item;
      const series = s.isSeries(it);
      const seasons = series ? seasonOpts(it) : [];
      const cur = seasons.find((z) => z.seasonNumber === w.season) || seasons[0];
      const epN = cur ? cur.episodeCount : 1;
      const done = s.isDone(it);
      const watchedAll = series && allWatched();
      const markLabel = series ? (watchedAll ? t('jr.markAlready') : t('jr.markEps')) : (done ? t('jr.markAlreadyFilm') : t('jr.markFilm'));
      const markDisabled = series ? watchedAll : done;
      const ex = w.editing ? sessions().find((z) => z.it === it && z.key === w.day) : null;
      const editLabel = ex ? epsLabel(ex) : '';
      return html`<div class="jw">
        <div class="jw-subject">
          <span class="jw-poster">${WF.img(it.imageUrl, '')}</span>
          <div class="jw-id"><span class="faint">${[WF.ui.typeLabel(it.type), it.year].filter(Boolean).join(' · ')}</span><h4>${it.title}</h4></div>
          ${w.editing ? '' : html`<button class="btn btn-ghost btn-sm" data-w="change">${t('jr.change')}</button>`}
        </div>

        ${w.editing ? html`<p class="jw-when"><b>${WF.date.fmt(s.dayDate(w.day), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</b>${editLabel ? html`<span class="faint"> · ${editLabel}</span>` : ''}</p>` : html`<div class="jw-grid ${series ? 'series' : ''}">
          <label class="jw-f"><span>${t('jr.date')}</span><input class="input" type="date" data-w="day" value="${w.day}" max="${today}"></label>
          ${series ? html`
          <label class="jw-f"><span>${t('jr.season')}</span><select class="select" data-w="season">${seasons.map((z) => html`<option value="${z.seasonNumber}" ${z.seasonNumber === w.season ? raw('selected') : ''}>${t('detail.season', { n: z.seasonNumber })}</option>`)}</select></label>
          <div class="jw-f"><span>${t('jr.episodesFromTo')}</span><div class="jw-range">
            <select class="select" data-w="from" aria-label="${t('jr.from')}">${Array.from({ length: epN }, (_, i) => html`<option value="${i + 1}" ${i + 1 === w.from ? raw('selected') : ''}>${i + 1}</option>`)}</select>
            <span class="faint">–</span>
            <select class="select" data-w="to" aria-label="${t('jr.to')}">${Array.from({ length: epN }, (_, i) => html`<option value="${i + 1}" ${i + 1 === w.to ? raw('selected') : ''}>${i + 1}</option>`)}</select>
          </div></div>` : ''}
        </div>`}

        <div class="jw-rate">
          <span class="jw-lbl">${t('jr.sessionRating')}</span>
          ${WF.ui.stars(w.rating, { size: 24, interactive: true })}
          <span class="muted" data-w="rl">${w.rating ? t('rating.' + w.rating) : t('jr.noRating')}</span>
        </div>

        <label class="jw-f jw-note"><span>${t('jr.note')}</span><textarea class="textarea" data-w="note" rows="5" placeholder="${t('jr.notePh')}">${w.note}</textarea></label>
        <label class="jw-f"><span>${t('jr.with')}</span><input class="input" data-w="with" value="${w.with}" maxlength="80" placeholder="${t('jr.withPh')}"></label>

        <div class="jw-toggles">
          ${w.editing ? '' : html`<div class="jw-tg ${markDisabled ? 'is-off' : ''}"><div><b>${markLabel}</b><span class="faint">${series ? t('jr.markEpsHint') : t('jr.markFilmHint')}</span></div>
            <button class="switch" role="switch" data-w="mark" aria-checked="${!markDisabled && w.mark}" ${markDisabled ? raw('disabled') : ''} aria-label="${markLabel}"></button></div>`}
          <div class="jw-tg"><div><b>${t('jr.rewatch')}</b><span class="faint">${t('jr.rewatchHint')}</span></div>
            <button class="switch" role="switch" data-w="rewatch" aria-checked="${w.rewatch}" aria-label="${t('jr.rewatch')}"></button></div>
        </div>
      </div>`;
    }

    let m = null;
    const foot = () => html`${w.editing ? html`<button class="btn btn-danger" data-w="hide">${ic('trash', 15, 2)}${t('jr.remove')}</button>` : ''}<span class="grow"></span>
      <button class="btn" data-close>${t('common.cancel')}</button><button class="btn btn-primary" data-w="save" ${w.item ? '' : raw('disabled')}>${t('jr.save')}</button>`;
    function paint(focusSel) {
      mount(m.el.querySelector('.modal-body'), w.item ? formBody() : pickBody());
      mount(m.el.querySelector('.modal-foot'), foot());
      const f = m.el.querySelector(focusSel || (w.item ? '[data-w="note"]' : '[data-w="q"]'));
      if (f) { f.focus(); if (f.setSelectionRange && f.value != null && f.type !== 'date') f.setSelectionRange(f.value.length, f.value.length); }
    }
    function readForm() {
      const el = m.el;
      const v = (k) => { const x = el.querySelector(`[data-w="${k}"]`); return x ? x.value : null; };
      if (v('note') != null) w.note = v('note');
      if (v('with') != null) w.with = v('with');
      if (v('day')) w.day = v('day');
    }
    function save() {
      readForm();
      const it = w.item; if (!it) return;
      if (!w.day || w.day > today) { WF.ui.toast(t('jr.badDate'), { type: 'error' }); return; }
      const series = s.isSeries(it);
      const markOk = series ? !allWatched() : !s.isDone(it);
      const r = s.logSession(it, {
        day: w.day, prevDay: w.editing ? o.day : null,
        eps: w.editing ? [] : selectedEps(),
        mark: !w.editing && w.mark && markOk,
        rewatch: w.rewatch, note: w.note, rating: w.rating, with: w.with
      });
      m.close();
      WF.ui.undoToast(w.editing ? t('jr.updated') : t('jr.saved', { title: it.title }), r.undo);
      if (WF.nav.current() === 'journal') {
        const y = s.dayDate(r.key).getFullYear();
        if (y !== st.year) { st.year = y; st.month = null; }
      }
    }

    m = WF.ui.modal({
      title: w.editing ? t('jr.editTitle', { d: WF.date.fmt(s.dayDate(w.day), { day: 'numeric', month: 'long', year: 'numeric' }) }) : t('jr.write'),
      wide: true,
      body: w.item ? formBody() : pickBody(),
      foot: foot(),
      onMount: (mm) => {
        mm.el.classList.add('jw-modal');
        mm.el.addEventListener('input', (e) => {
          const k = e.target.dataset && e.target.dataset.w;
          if (k === 'q') { w.q = e.target.value; mount(mm.el.querySelector('.jw-res'), pickResults()); }
        });
        mm.el.addEventListener('change', (e) => {
          const k = e.target.dataset && e.target.dataset.w;
          if (k === 'season') { readForm(); w.season = +e.target.value; w.from = w.to = 1; const sn = seasonOpts(w.item).find((z) => z.seasonNumber === w.season); if (sn && w.item) { const set = new Set(w.item.watchedEpisodes || []); for (let i = 1; i <= sn.episodeCount; i++) if (!set.has(s.epKey(w.season, i))) { w.from = w.to = i; break; } } paint('[data-w="season"]'); }
          if (k === 'from') { readForm(); w.from = +e.target.value; if (w.to < w.from) w.to = w.from; paint('[data-w="from"]'); }
          if (k === 'to') { readForm(); w.to = +e.target.value; if (w.from > w.to) w.from = w.to; paint('[data-w="to"]'); }
          if (k === 'day') readForm();
        });
        mm.el.addEventListener('click', async (e) => {
          const star = e.target.closest('[data-star]');
          if (star) { readForm(); const n = +star.dataset.star; w.rating = w.rating === n ? 0 : n; paint('[data-star="' + n + '"]'); return; }
          const b = e.target.closest('[data-w]'); if (!b) return;
          const k = b.dataset.w;
          if (k === 'pick') { const { item } = WF.ui.resolve(b.dataset.key); if (item) { w.item = item; load(); paint(); } }
          else if (k === 'change') { readForm(); w.item = null; w.q = ''; paint(); }
          else if (k === 'mark') { readForm(); w.mark = !w.mark; paint('[data-w="mark"]'); }
          else if (k === 'rewatch') { readForm(); w.rewatch = !w.rewatch; paint('[data-w="rewatch"]'); }
          else if (k === 'save') save();
          else if (k === 'hide') {
            const it = w.item; const r = s.setJournal(it, o.day, { ...(it.journal && it.journal[o.day]), hidden: true, note: '', rating: 0, with: '' });
            mm.close(); WF.ui.undoToast(t('jr.removed'), r.undo);
          }
        });
        mm.el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && w.item) { e.preventDefault(); save(); }
          if (e.key === 'Enter' && e.target.matches('[data-w="q"]')) { const first = mm.el.querySelector('[data-w="pick"]'); if (first) { e.preventDefault(); first.click(); } }
        });
      }
    });
    if (w.item) setTimeout(() => { const n = m.el.querySelector('[data-w="note"]'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 40);
  }

  /** Detay çekmecesindeki "Günlük" sekmesi için: bu öğenin seansları */
  const forItem = (it) => sessions().filter((x) => x.it === it);

  WF.views.journal = { mount: mountView, render };
  WF.journal = { write, sessions, forItem, epsLabel, isRich, quietStars };
})();
