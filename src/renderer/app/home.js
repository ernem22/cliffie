/* Watchflow — "Bugün"
   Okuma sırası amaca göre: özet şeridi → yeni gelenler → devam et (hepsi görünür) →
   yarım kalanlar | yaklaşan bölümler → devamını kaçırma → sırada → ritim.
   Birincil eylem her yerde aynı: sıradaki bölümü tek dokunuşla işaretle. */
(function () {
  'use strict';
  const { html, raw, mount, icon: ic } = Object.assign({}, WF, { icon: WF.icon });
  const S = () => WF.store;
  const t = (...a) => WF.t(...a);
  let root = null;

  const LEAD = 2;          // devam et: büyük kart sayısı
  const HALF_SHOWN = 6;    // yarım kalanlar: ilk bakışta satır sayısı
  const UPCOMING_DAYS = 14;

  /* ---------- hesaplar ---------- */
  /** İzleniyor'daki diziler: devam et (sıradaki bölüm yayında) ve yetişilmiş (yeni bölüm bekleniyor). */
  function watching() {
    const s = S();
    const cont = [], caught = [];
    s.items().filter((it) => s.isSeries(it) && s.kindOfItem(it) === 'watching').forEach((it) => {
      const p = s.progress(it);
      if (p.caughtUp) caught.push({ it, p });
      else if (!s.isStale(it, p)) cont.push({ it, p, last: s.lastActivity(it) });
    });
    cont.sort((a, b) => b.last - a.last);
    return { cont, caught };
  }
  function newsList() {
    const s = S();
    return s.items().filter((it) => s.isSeries(it) && s.kindOfItem(it) === 'completed')
      .map((it) => ({ it, p: s.progress(it) }))
      .filter((c) => s.hasNew(c.it, c.p))
      .sort((a, b) => new Date(b.it.airSyncedAt || 0) - new Date(a.it.airSyncedAt || 0));
  }
  /**
   * Yaklaşan: önümüzdeki 14 günün yayınları (bugün dahil) + yetiştiğin ama tarihi pencerede
   * olmayan diziler ("tarihi belli değil" / daha ileri). Gün gün gruplanır.
   */
  function upcoming(caught) {
    const s = S();
    const today = WF.date.dayStart(new Date());
    const end = WF.date.addDays(today, UPCOMING_DAYS);
    const out = [];
    const seen = new Set();
    s.items().forEach((it) => {
      if (!s.isSeries(it)) return;
      const k = s.kindOfItem(it);
      if (k === 'completed' || k === 'dropped' || k === 'planned') return;
      const w = new Set(it.watchedEpisodes || []);
      (it.seasons || []).forEach((sn) => (sn.episodes || []).forEach((ep) => {
        if (!ep.airDate) return;
        const d = new Date(ep.airDate); if (isNaN(d)) return;
        const day = WF.date.dayStart(d);
        if (day < today || day >= end) return;
        const key = s.epKey(sn.seasonNumber, ep.episodeNumber);
        out.push({ it, season: sn.seasonNumber, episode: ep.episodeNumber, title: ep.title, day, watched: w.has(key) });
        seen.add(s.keyOf(it));
      }));
    });
    const later = caught.filter((c) => !seen.has(s.keyOf(c.it)))
      .map((c) => ({ it: c.it, season: c.p.next.season, episode: c.p.next.episode, day: c.p.nextAirDate ? WF.date.dayStart(new Date(c.p.nextAirDate)) : null, watched: false }));
    out.sort((a, b) => a.day - b.day || a.it.title.localeCompare(b.it.title));
    later.sort((a, b) => (a.day ? a.day.getTime() : Infinity) - (b.day ? b.day.getTime() : Infinity));
    return { soon: out, later };
  }
  function activityDays() {
    const map = new Map();
    const bump = (v) => { const d = WF.date.dayStart(v); if (isNaN(d)) return; const k = d.getTime(); map.set(k, (map.get(k) || 0) + 1); };
    S().items().forEach((it) => {
      if (it.episodeWatchedAt) Object.values(it.episodeWatchedAt).forEach(bump);
      if (!S().isSeries(it) && it.watchedAt && S().isDone(it)) bump(it.watchedAt);
    });
    return map;
  }
  function monthStats() {
    const now = new Date();
    const m = now.getMonth(), y = now.getFullYear();
    let eps = 0, movies = 0;
    S().items().forEach((it) => {
      if (S().isSeries(it) && it.episodeWatchedAt) Object.values(it.episodeWatchedAt).forEach((v) => { const d = new Date(v); if (d.getMonth() === m && d.getFullYear() === y) eps++; });
      if (!S().isSeries(it) && it.watchedAt && S().isDone(it)) { const d = new Date(it.watchedAt); if (d.getMonth() === m && d.getFullYear() === y) movies++; }
    });
    return { eps, movies };
  }
  function streak(map) {
    let n = 0; let d = WF.date.dayStart(new Date());
    if (!map.has(d.getTime())) d = WF.date.addDays(d, -1);
    while (map.has(d.getTime())) { n++; d = WF.date.addDays(d, -1); }
    return n;
  }

  /* ---------- parçalar ---------- */
  const ep = (sn, en) => WF.ui.epShort(sn, en);
  /** Birden çok profil varsa başlıkta kimin kütüphanesinde olunduğu (tıklanınca profil menüsü). */
  const profChip = () => (WF.profiles.multi() ? html`<button class="td-prof" data-prof aria-haspopup="menu">${WF.profiles.avatar(WF.profiles.current(), 20)}<span>${WF.profiles.current().name}</span></button>` : '');
  const bgUrl = (it) => WF.bgUrl(it.backdropUrl || it.imageUrl, 780);
  const backlog = (p) => (p.fresh > 1 ? t('home.backlog', { n: p.fresh }) : '');

  function head(title, count, o = {}) {
    return html`<div class="td-sec-head">
      <h2>${title}${count ? html`<span class="td-cnt num">${count}</span>` : ''}</h2>
      ${o.sub ? html`<p>${o.sub}</p>` : ''}
      ${o.action || ''}
    </div>`;
  }
  const seeAll = (go, n) => html`<button class="td-more" data-go="${go}">${t('home.seeAll', { n })}${ic('arrow', 14, 2.2)}</button>`;
  const tickBtn = (it, n, unaired, label) => html`<button class="${label ? 'btn btn-primary td-tick-lg' : 'td-tick'}" data-h="tick" ${unaired ? raw('disabled') : ''}
    title="${unaired ? t('home.notAired') : t('act.markNext', { ep: ep(n.season, n.episode) })}" aria-label="${t('act.markNext', { ep: ep(n.season, n.episode) })}">${ic('check', label ? 17 : 16, 2.8)}${label ? html`<span>${t('act.markNext', { ep: ep(n.season, n.episode) })}</span>` : ''}</button>`;

  /** Sıradaki bölüm yarım bırakıldıysa küçük not */
  const halfNote = (it, n) => { const p = S().partialOf(it, n.season, n.episode); return p ? html`<span class="td-halfnote">${WF.ui.halfLabel(p)}</span>` : ''; };
  /** Devam et — büyük kart: sıradaki bölümün adı ve özeti, birikmiş bölüm, etiketli birincil eylem. */
  function leadCard({ it, p, last }) {
    const s = S();
    const n = p.next;
    const info = n ? s.episodeInfo(it, n.season, n.episode) : null;
    const unaired = n && !s.aired(it, n.season, n.episode);
    return html`<article class="td-lead td-open" data-key="${s.keyOf(it)}" tabindex="0" role="button" aria-label="${it.title}">
      <div class="td-lead-bg" style="background-image:url('${bgUrl(it)}')"></div>
      <div class="td-lead-poster">${WF.img(it.imageUrl, '')}</div>
      <div class="td-lead-main">
        <h3 class="td-lead-title clamp-2">${it.title}</h3>
        <p class="td-meta">${WF.ui.typeLabel(it.type)} · ${WF.date.ago(last)}${backlog(p) ? html` · <b>${backlog(p)}</b>` : ''}</p>
        ${n ? html`<div class="td-lead-ep"><b class="td-code num">${ep(n.season, n.episode)}</b>${halfNote(it, n)}${info && info.title ? html`<span class="truncate">${info.title}</span>` : ''}</div>
          ${info && info.overview ? html`<p class="td-lead-ov clamp-2">${info.overview}</p>` : ''}`
          : html`<p class="td-meta">${p.hasData ? t('home.allCaughtUp') : t('home.noEpisodeData')}</p>`}
        <div class="td-lead-foot">
          ${n ? tickBtn(it, n, unaired, true) : ''}
          ${n && !unaired ? html`<button class="btn btn-ghost td-half-btn" data-h="half" aria-label="${t('half.mark')}">${ic('pause', 15, 2.2)}<span>${t('half.markShort')}</span></button>` : ''}
          ${p.hasData ? html`<div class="td-prog"><div class="bar" style="--p:${p.pct}%"><i></i></div><span class="num">${p.watched}/${p.total}</span></div>` : ''}
        </div>
      </div>
    </article>`;
  }
  /** Devam et — sıkı satır. */
  function contRow({ it, p }) {
    const s = S();
    const n = p.next;
    const info = n ? s.episodeInfo(it, n.season, n.episode) : null;
    const unaired = n && !s.aired(it, n.season, n.episode);
    return html`<div class="td-row td-open" data-key="${s.keyOf(it)}" tabindex="0" role="button" aria-label="${it.title}">
      <div class="td-thumb">${WF.img(it.imageUrl, '')}</div>
      <div class="td-row-main">
        <b class="truncate">${it.title}</b>
        <span class="td-row-sub truncate">${n ? html`<b class="td-code num">${ep(n.season, n.episode)}</b>${halfNote(it, n)}${info && info.title ? ' ' + info.title : ''}` : (p.hasData ? t('home.allCaughtUp') : t('home.noEpisodeData'))}</span>
      </div>
      ${p.hasData ? html`<div class="td-row-prog"><span class="num">${backlog(p) || `${p.watched}/${p.total}`}</span><div class="bar" style="--p:${p.pct}%"><i></i></div></div>` : ''}
      ${n ? tickBtn(it, n, unaired, false) : html`<span class="td-tick-slot"></span>`}
    </div>`;
  }

  /** Yeni bölüm geldi — satır. */
  function newsRow({ it, p }) {
    const s = S();
    const n = p.next;
    const watchedSeasons = new Set((it.watchedEpisodes || []).map((k) => +(/^s(\d+)e/.exec(k) || [])[1]));
    const isSeason = n && n.episode === 1 && !watchedSeasons.has(n.season);
    return html`<div class="td-row td-news td-open" data-key="${s.keyOf(it)}" tabindex="0" role="button" aria-label="${it.title}">
      <div class="td-thumb">${WF.img(it.imageUrl, '')}</div>
      <div class="td-row-main">
        <b class="truncate">${it.title}</b>
        <span class="td-row-sub truncate"><b class="td-new">${isSeason ? t('home.newsSeason', { n: n.season }) : t('home.newsEps', { n: p.fresh })}</b>${n ? html` · ${t('home.startsWith', { ep: ep(n.season, n.episode) })}` : ''}</span>
      </div>
      <div class="td-acts"><button class="btn btn-sm btn-primary" data-h="start">${t('act.startNew')}</button><button class="btn btn-sm btn-ghost" data-h="dismiss">${t('act.dismissNew')}</button></div>
    </div>`;
  }

  /** Yarım kalan — satır: nerede kaldın, ne zamandır, iki karar. */
  function halfRow({ it, p, since, paused }) {
    const s = S();
    const n = p.next;
    return html`<div class="td-row td-half td-open" data-key="${s.keyOf(it)}" tabindex="0" role="button" aria-label="${it.title}">
      <div class="td-thumb">${WF.img(it.imageUrl, '')}</div>
      <div class="td-row-main">
        <b class="truncate">${it.title}</b>
        <span class="td-row-sub truncate">${n ? html`<b class="td-code-quiet num">${ep(n.season, n.episode)}</b> · ` : ''}${since ? t('home.lastWatched', { ago: WF.date.ago(since) }) : p.watched ? t('home.noWatchDate') : t('home.neverStarted')}${paused ? html` · <span class="td-list">${s.statusLabel(it.status)}</span>` : ''}</span>
      </div>
      <div class="td-acts">
        <button class="btn btn-sm btn-soft" data-h="resume">${t('act.resume')}</button>
        <button class="btn btn-sm btn-ghost" data-h="${paused ? 'drop' : 'pause'}">${paused ? t('act.drop') : t('act.pause')}</button>
      </div>
    </div>`;
  }

  /** Yaklaşan — gün gün zaman çizelgesi. */
  function timeline({ soon, later }) {
    const today = WF.date.dayStart(new Date());
    const byDay = new Map();
    soon.forEach((a) => { const k = a.day.getTime(); (byDay.get(k) || byDay.set(k, []).get(k)).push(a); });
    const label = (day) => {
      const diff = Math.round((day - today) / WF.date.DAY);
      return diff === 0 ? t('time.today') : diff === 1 ? t('time.tomorrow') : WF.date.fmt(day, { weekday: 'long' });
    };
    const item = (a, showDate) => html`<div class="td-up td-open ${a.watched ? 'done' : ''}" data-key="${S().keyOf(a.it)}" tabindex="0" role="button">
      <div class="td-thumb sm">${WF.img(a.it.imageUrl, '')}</div>
      <span class="td-up-txt"><b class="truncate">${a.it.title}</b><span class="truncate"><span class="num">${ep(a.season, a.episode)}</span>${showDate ? ' · ' + (a.day ? WF.date.until(a.day) : t('time.unknown')) : a.title ? ' · ' + a.title : ''}</span></span>
      ${a.watched ? html`<span class="td-up-ok" aria-label="${t('kind.completed')}">${ic('check', 14, 2.8)}</span>` : ''}
    </div>`;
    return html`<div class="td-tl">
      ${[...byDay.entries()].map(([k, arr]) => { const day = new Date(k); const isToday = day.getTime() === today.getTime(); return html`<div class="td-tl-day ${isToday ? 'now' : ''}">
        <div class="td-tl-label"><b>${label(day)}</b><span class="num">${WF.date.fmt(day, { day: 'numeric', month: 'short' })}</span></div>
        <div class="td-tl-items">${arr.map((a) => item(a, false))}</div></div>`; })}
      ${later.length ? html`<div class="td-tl-day later">
        <div class="td-tl-label"><b>${t('home.later')}</b><span>${t('home.laterSub')}</span></div>
        <div class="td-tl-items">${later.map((a) => item(a, true))}</div></div>` : ''}
    </div>`;
  }

  function rhythm(map, weeks) {
    const start = WF.date.weekStart(WF.date.addDays(new Date(), -(weeks - 1) * 7));
    let max = 0;
    const cells = [];
    for (let w = 0; w < weeks; w++) for (let d = 0; d < 7; d++) {
      const day = WF.date.addDays(start, w * 7 + d);
      const n = day > new Date() ? -1 : map.get(day.getTime()) || 0;
      if (n > max) max = n;
      cells.push({ day, n });
    }
    return html`<div class="heat" role="img" aria-label="${t('home.rhythm')}">${cells.map((c) => {
      const lvl = c.n < 0 ? 'x' : c.n === 0 ? 0 : max <= 1 ? 4 : Math.min(4, Math.ceil((c.n / max) * 4));
      return html`<i class="l${lvl}" title="${c.n > 0 ? `${WF.date.fmt(c.day, { day: 'numeric', month: 'long' })} · ${c.n}` : ''}"></i>`;
    })}</div>`;
  }

  function suggestCard(sg) {
    const e = { ...sg.entry };
    WF.ui.ghostKey(e);
    const why = sg.relation === 'COLLECTION' ? (sg.collectionName || t('rel.COLLECTION')) : t('home.sequelOf', { title: sg.from.title });
    return html`<div class="sug">${WF.ui.poster(e, { ghost: true, metaExtra: e.format || WF.ui.typeLabel(e.type) })}<p class="sug-why clamp-2" title="${why}">${ic('link', 12, 2.2)}${why}</p></div>`;
  }

  /* ---------- sayfa ---------- */
  function render() {
    if (!root) return;
    const s = S();
    const all = s.items();
    if (!all.length) {
      mount(root, html`<div class="page-head"><div><h1>${t('nav.home')}${profChip()}</h1><p class="sub">${t('home.emptySub')}</p></div></div>
        <div class="welcome">
          <div class="welcome-art">${ic('film', 40, 1.5)}</div>
          <h2>${t('home.welcomeTitle')}</h2><p class="muted">${t('home.welcomeText')}</p>
          <div class="welcome-acts"><button class="btn btn-primary btn-lg" data-go="add">${ic('plus', 18, 2.6)}${t('common.add')}</button>
            <button class="btn btn-lg" data-go="bulk">${ic('list', 18)}${t('bulk.title')}</button>
            <button class="btn btn-lg btn-ghost" data-go="import">${ic('upload', 18)}${t('settings.import')}</button></div>
          <p class="faint" style="font-size:12.5px;margin-top:18px">${t('home.tipKeys')}</p>
        </div>`);
      return;
    }
    const { cont, caught } = watching();
    const news = newsList();
    const half = s.halfway();
    const up = upcoming(caught);
    const upCount = up.soon.filter((a) => !a.watched).length + up.later.length;
    const act = activityDays();
    const month = monthStats();
    const streakN = streak(act);
    const plannedAll = all.filter((i) => s.kindOfItem(i) === 'planned');
    const planned = plannedAll.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0)).slice(0, 24);
    const sugs = WF.rel.suggestions({ limit: 24 });
    const ready = cont.filter((c) => c.p.next && s.aired(c.it, c.p.next.season, c.p.next.episode)).length;
    const date = new Date().toLocaleDateString(WF.date.locale(), { weekday: 'long', day: 'numeric', month: 'long' });

    const sum = [
      news.length ? { j: 'news', n: news.length, label: t('sum.news', { n: news.length }), hot: true } : null,
      ready ? { j: 'cont', n: ready, label: t('sum.ready', { n: ready }), hot: true } : null,
      half.length ? { j: 'half', n: half.length, label: t('sum.half', { n: half.length }) } : null,
      upCount ? { j: 'up', n: upCount, label: t('sum.up', { n: upCount }) } : null
    ].filter(Boolean);

    const halfAndUp = half.length || upCount;

    mount(root, html`
      <header class="td-head">
        <div class="td-head-txt">
          <h1>${t('nav.home')}<span class="td-date">${date}</span>${profChip()}</h1>
          ${sum.length ? html`<nav class="td-sum" aria-label="${t('home.summary')}">${sum.map((x) => html`<button class="td-sum-i ${x.hot ? 'hot' : ''}" data-jump="${x.j}">${x.label}</button>`)}</nav>`
                       : html`<p class="td-idle">${t('home.subIdle')}</p>`}
        </div>
        <button class="btn btn-soft" data-go="pick">${ic('dice', 16, 2.2)}${t('home.pick')}</button>
      </header>

      ${news.length ? html`<section class="td-sec" id="td-news">
        ${head(t('home.news'), news.length, { sub: t('home.newsSub') })}
        <div class="td-grid">${news.map(newsRow)}</div>
      </section>` : ''}

      ${cont.length ? html`<section class="td-sec" id="td-cont">
        ${head(t('home.continue'), cont.length, { action: cont.length > 8 ? seeAll('library-watching', cont.length) : '' })}
        <div class="td-leads ${cont.length === 1 ? 'one' : ''}">${cont.slice(0, LEAD).map(leadCard)}</div>
        ${cont.length > LEAD ? html`<div class="td-grid td-rows">${cont.slice(LEAD).map(contRow)}</div>` : ''}
      </section>` : ''}

      ${halfAndUp ? html`<div class="td-split ${half.length && upCount ? '' : 'solo'}">
        ${half.length ? html`<section class="td-sec" id="td-half">
          ${head(t('home.stale'), half.length, { sub: t('home.halfSub', { d: s.STALE_DAYS }), action: half.length > HALF_SHOWN ? seeAll('library-quick-stale', half.length) : '' })}
          <div class="td-list-col">${half.slice(0, HALF_SHOWN).map(halfRow)}</div>
        </section>` : ''}
        ${upCount || up.soon.length ? html`<section class="td-sec" id="td-up">
          ${head(t('home.upcoming'), 0, { action: html`<button class="td-more" data-nav="calendar">${t('nav.calendar')}${ic('arrow', 14, 2.2)}</button>` })}
          ${timeline(up)}
        </section>` : ''}
      </div>` : ''}

      ${sugs.length ? html`<section class="td-sec">
        ${head(t('home.missed'), 0, { sub: t('home.missedSub'), action: html`<button class="td-more" data-nav="links">${t('nav.links')}${ic('arrow', 14, 2.2)}</button>` })}
        ${WF.ui.rail(sugs.map(suggestCard), { w: 148, id: 'home-sugs' })}
      </section>` : ''}

      ${planned.length ? html`<section class="td-sec">
        ${head(t('home.upNext'), 0, { sub: t('home.upNextSub'), action: seeAll('library-planned', plannedAll.length) })}
        ${WF.ui.rail(planned.map((i) => WF.ui.poster(i)), { w: 148, id: 'home-planned' })}
      </section>` : ''}

      <section class="td-sec td-rhythm">
        ${head(t('home.rhythm'), 0)}
        <div class="td-rhythm-band">
          <p class="td-rhythm-txt">${raw(t('home.rhythmLine', { eps: `<b class="num">${month.eps}</b>`, movies: `<b class="num">${month.movies}</b>` }))}${streakN ? html`<span class="td-streak">${ic('flame', 14, 2.2)}${t('home.streakN', { n: streakN })}</span>` : ''}</p>
          ${rhythm(act, 52)}
        </div>
      </section>
    `);
  }

  function pickRandom() {
    const s = S();
    const pool = s.items().filter((i) => s.kindOfItem(i) === 'planned');
    const list = pool.length ? pool : s.items().filter((i) => !s.isDone(i));
    if (!list.length) { WF.ui.toast(t('home.pickNone'), { type: 'info' }); return; }
    let it = list[Math.floor(Math.random() * list.length)];
    const body = () => html`<div class="pick"><div class="pick-poster">${WF.img(it.imageUrl, it.title)}</div>
      <div class="pick-info"><span class="tag">${WF.ui.typeLabel(it.type)}</span>
      <h3 class="display" style="font-size:26px;margin:10px 0 6px">${it.title}</h3>
      <p class="muted">${[it.year, it.rating ? '★ ' + Number(it.rating).toFixed(1) : '', (it.genres || []).slice(0, 3).join(', ')].filter(Boolean).join(' · ')}</p>
      ${it.overview ? html`<p class="clamp-3 muted" style="margin-top:10px;font-size:13px">${it.overview}</p>` : ''}</div></div>`;
    const m = WF.ui.modal({
      title: t('home.pickTitle'), body: body(),
      foot: html`<button class="btn" data-again>${ic('dice', 16)}${t('home.pickAgain')}</button><button class="btn btn-primary" data-open>${t('act.openDetail')}</button>`,
      onMount: (mm) => {
        mm.scrim.querySelector('[data-again]').addEventListener('click', () => { it = list[Math.floor(Math.random() * list.length)]; mount(mm.scrim.querySelector('.modal-body'), body()); });
        mm.scrim.querySelector('[data-open]').addEventListener('click', () => { mm.close(); WF.detail.open(it.type, it.id); });
      }
    });
    return m;
  }

  async function onAction(hb) {
    const { item } = WF.ui.resolve(hb.closest('[data-key]').dataset.key);
    if (!item) return;
    const s = S();
    const title = item.title;
    switch (hb.dataset.h) {
      case 'tick': WF.ui.tickNext(item); break;
      case 'half': { const n = s.nextEp(item); if (n) WF.ui.halfMenu(hb, item, n.season, n.episode); break; }
      case 'start': { const r = s.startNew(item); WF.ui.undoToast(t('toast.startedNew', { title }), r.undo); break; }
      case 'dismiss': { const r = s.dismissNew(item); WF.ui.undoToast(t('toast.dismissedNew'), r.undo); break; }
      case 'resume': { const r = s.resumeHalfway(item); WF.ui.undoToast(t('toast.resumed', { title }), r.undo); WF.detail.open(item.type, item.id); break; }
      case 'pause': { hb.disabled = true; const r = await s.pause(item); if (r) WF.ui.undoToast(t('toast.paused', { title }), r.undo); break; }
      case 'drop': { hb.disabled = true; const r = await s.drop(item); if (r) WF.ui.undoToast(t('toast.dropped', { title }), r.undo); break; }
    }
  }

  function mountView(el) {
    root = el;
    WF.ui.bindCards(root);
    root.addEventListener('click', (e) => {
      const hb = e.target.closest('[data-h]');
      if (hb) { e.stopPropagation(); onAction(hb); return; }
      const jump = e.target.closest('[data-jump]');
      if (jump) { const sec = root.querySelector('#td-' + jump.dataset.jump); if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      const open = e.target.closest('.td-open');
      if (open && !e.target.closest('.pc')) { const { item } = WF.ui.resolve(open.dataset.key); if (item) WF.detail.open(item.type, item.id); return; }
      const go = e.target.closest('[data-go]');
      if (go) {
        const g = go.dataset.go;
        if (g === 'add') WF.palette.open();
        else if (g === 'bulk') WF.bulk.open();
        else if (g === 'import') WF.nav.go('settings');
        else if (g === 'pick') pickRandom();
        else if (g.startsWith('library-quick-')) WF.nav.go('library', { quick: g.slice(14) });
        else if (g.startsWith('library-')) WF.nav.go('library', { kind: g.slice(8) });
        return;
      }
      const nv = e.target.closest('[data-nav]');
      if (nv) WF.nav.go(nv.dataset.nav);
    });
    root.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.td-open')) { e.preventDefault(); e.target.click(); } });
  }

  WF.views.home = { mount: mountView, render, pickRandom };
})();
