/* Watchflow — Takvim: haftalık yayın akışı + bekleyen bölümler */
(function () {
  'use strict';
  const { html, mount, icon: ic } = Object.assign({}, WF, { icon: WF.icon });
  const S = () => WF.store;
  const t = (...a) => WF.t(...a);
  let root = null;
  let offset = 0;

  function entriesForWeek(start) {
    const end = WF.date.addDays(start, 7);
    const out = [];
    S().items().forEach((it) => {
      if (!S().isSeries(it) || S().kindOfItem(it) === 'dropped') return;
      const done = S().kindOfItem(it) === 'completed';
      const w = new Set(it.watchedEpisodes || []);
      (it.seasons || []).forEach((sn) => (sn.episodes || []).forEach((ep) => {
        if (!ep.airDate) return;
        const d = new Date(ep.airDate); if (isNaN(d)) return;
        const day = WF.date.dayStart(d);
        if (day < start || day >= end) return;
        const watched = w.has(S().epKey(sn.seasonNumber, ep.episodeNumber));
        if (done && !watched) return;
        out.push({ it, season: sn.seasonNumber, episode: ep.episodeNumber, title: ep.title, day, watched });
      }));
    });
    return out;
  }
  function backlog() {
    return S().items().filter((it) => S().isSeries(it) && S().kindOfItem(it) === 'watching')
      .map((it) => ({ it, p: S().progress(it) }))
      .filter((x) => x.p.next && S().aired(x.it, x.p.next.season, x.p.next.episode))
      .sort((a, b) => S().lastActivity(b.it) - S().lastActivity(a.it));
  }
  const hasAnyAirData = () => S().items().some((it) => (it.seasons || []).some((sn) => (sn.episodes || []).some((e) => e.airDate)));

  function render() {
    if (!root) return;
    const today = WF.date.dayStart(new Date());
    const start = WF.date.addDays(WF.date.weekStart(today), offset * 7);
    const days = Array.from({ length: 7 }, (_, i) => WF.date.addDays(start, i));
    const entries = entriesForWeek(start);
    const bl = backlog();
    const range = `${WF.date.fmt(days[0], { day: 'numeric', month: 'short' })} – ${WF.date.fmt(days[6], { day: 'numeric', month: 'short', year: 'numeric' })}`;
    mount(root, html`
      <div class="page-head"><div><h1>${t('nav.calendar')}</h1><p class="sub num">${offset === 0 ? t('cal.thisWeek') : range}${offset === 0 ? ' · ' + range : ''}</p></div><span class="grow"></span>
        <div class="acts"><button class="btn btn-icon" data-c="prev" aria-label="${t('common.back')}">${ic('left', 18, 2.2)}</button>
          <button class="btn" data-c="today" ${offset === 0 ? 'disabled' : ''}>${t('time.today')}</button>
          <button class="btn btn-icon" data-c="next" aria-label="${t('common.next')}">${ic('right', 18, 2.2)}</button></div></div>

      <div class="week ${entries.length ? '' : 'is-empty'}">${days.map((d) => {
        const list = entries.filter((e) => e.day.getTime() === d.getTime());
        const isToday = d.getTime() === today.getTime();
        return html`<div class="wk-day ${isToday ? 'today' : ''} ${d < today ? 'past' : ''}">
          <div class="wk-head"><span>${WF.date.fmt(d, { weekday: 'short' })}</span><b class="display num">${d.getDate()}</b></div>
          <div class="wk-list">${list.length ? list.map((a) => html`<div class="wk-item ${a.watched ? 'done' : ''}" data-key="${S().keyOf(a.it)}" tabindex="0" role="button">
            <div class="wk-thumb">${WF.img(a.it.imageUrl, '')}</div>
            <div class="wk-txt"><b class="clamp-2">${a.it.title}</b><span class="muted">${WF.ui.epShort(a.season, a.episode)}</span></div>
            ${a.watched ? html`<span class="wk-ok">${ic('check', 14, 3)}</span>` : html`<button class="wk-tick" data-c="tick" data-s="${a.season}" data-e="${a.episode}" aria-label="${t('act.markWatched')}">${ic('check', 15, 2.8)}</button>`}
          </div>`) : ''}</div></div>`;
      })}</div>
      ${!entries.length ? html`<p class="wk-empty">${hasAnyAirData() ? t('cal.emptyWeek') : t('cal.noData')}</p>` : ''}

      <section class="sec">
        <div class="sec-head"><div><h2>${t('cal.backlog')}<span class="cnt">${bl.length}</span></h2><p>${t('cal.backlogSub')}</p></div></div>
        ${bl.length ? html`<div class="bl">${bl.map(({ it, p }) => html`<div class="bl-row" data-key="${S().keyOf(it)}" tabindex="0" role="button">
          <div class="bl-thumb">${WF.img(it.imageUrl, '')}</div>
          <div class="bl-main"><b class="truncate">${it.title}</b><span class="muted truncate">${WF.ui.epShort(p.next.season, p.next.episode)}${(S().episodeInfo(it, p.next.season, p.next.episode) || {}).title ? ' · ' + S().episodeInfo(it, p.next.season, p.next.episode).title : ''}</span></div>
          <div class="bl-prog"><div class="bar" style="--p:${p.pct}%;--c:var(--st-watching)"><i></i></div><span class="num faint">${p.watched}/${p.total}</span></div>
          <button class="btn btn-sm" data-c="bl-tick">${ic('check', 14, 2.8)}${t('act.watchedIt')}</button></div>`)}</div>`
          : html`<p class="faint">${t('cal.backlogEmpty')}</p>`}
      </section>`);
  }

  function mountView(el) {
    root = el;
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-c]');
      const rowEl = e.target.closest('[data-key]');
      if (b) {
        const c = b.dataset.c;
        if (c === 'prev') { offset--; render(); return; }
        if (c === 'next') { offset++; render(); return; }
        if (c === 'today') { offset = 0; render(); return; }
        const { item } = WF.ui.resolve(rowEl.dataset.key);
        if (!item) return;
        e.stopPropagation();
        if (c === 'tick') {
          const r = S().setEpisode(item, +b.dataset.s, +b.dataset.e, true);
          WF.ui.undoToast(t('toast.marked', { title: item.title, ep: WF.ui.epShort(+b.dataset.s, +b.dataset.e) }), r.undo);
          if (r.completed) WF.ui.promptRate(item);
        }
        if (c === 'bl-tick') WF.ui.tickNext(item);
        return;
      }
      if (rowEl) { const { item } = WF.ui.resolve(rowEl.dataset.key); if (item) WF.detail.open(item.type, item.id); }
    });
    root.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.wk-item, .bl-row')) { e.preventDefault(); e.target.click(); } });
  }
  WF.views.calendar = { mount: mountView, render, resetWeek() { offset = 0; } };
})();
