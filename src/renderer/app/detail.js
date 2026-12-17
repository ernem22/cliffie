/* Watchflow — detay çekmecesi
   Kütüphanedeki öğe: durum, ilerleme, puan, bölümler, bağlantılar, not.
   Kütüphanede olmayan (önizleme): özet + tek dokunuşla ekle + bağlantılar. */
(function () {
  'use strict';
  const { html, raw, mount, icon: ic } = Object.assign({}, WF, { icon: WF.icon });
  const S = () => WF.store;
  const t = (...a) => WF.t(...a);

  let host = null, panel = null;
  let cur = null;                  // { type, id, preview, tab, seasons:Set, tint }
  const stack = [];                // geri gitmek için
  let offEsc = null;
  let pendingRender = false;

  const RELATIONS_ORDER = () => WF.rel.ORDER;

  function item() { return cur && S().find(cur.type, cur.id); }
  function subject() { return item() || (cur && cur.preview) || null; }

  /* ---------- aç / kapat ---------- */
  function ensureHost() {
    if (host) return;
    host = document.createElement('div');
    host.className = 'drawer';
    host.innerHTML = '<div class="drawer-scrim"></div><aside class="drawer-panel" role="dialog" aria-modal="true"></aside>';
    document.body.appendChild(host);
    panel = host.querySelector('.drawer-panel');
    host.querySelector('.drawer-scrim').addEventListener('click', close);
    panel.addEventListener('click', onClick);
    // sağ tık (ya da menü tuşu) bölümde: yarım bıraktım / dakika
    panel.addEventListener('contextmenu', (e) => {
      const b = e.target.closest('.ep'); if (!b) return;
      const it = item(); if (!it) return;
      e.preventDefault();
      WF.ui.halfMenu(e.clientX || e.clientY ? e : b, it, +b.dataset.s, +b.dataset.e);
    });
    panel.addEventListener('input', onInput);
    panel.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.dr-jr-row')) { e.preventDefault(); e.target.click(); } });
    panel.addEventListener('focusout', (e) => { if (e.target.matches && e.target.matches('[data-notes]')) { saveNotes.flush && saveNotes.flush(); if (pendingRender) render(); } });
    WF.ui.bindCards(panel);
  }

  function open(type, id, opts = {}) {
    ensureHost();
    const wasOpen = host.classList.contains('is-open');
    if (wasOpen && cur && !opts.noPush && (cur.type !== type || String(cur.id) !== String(id))) stack.push({ type: cur.type, id: cur.id, preview: cur.preview, tab: cur.tab });
    if (!wasOpen) stack.length = 0;
    const lib = S().find(type, id);
    cur = { type, id, preview: lib ? null : (opts.preview ? { ...opts.preview, type } : { id, type, title: '' }), tab: opts.tab || 'overview', seasons: new Set(), tint: null, relLoading: false };
    host.classList.add('is-open');
    if (!offEsc) offEsc = WF.ui.pushEsc(close);
    render();
    panel.querySelector('.dr-scroll') && (panel.querySelector('.dr-scroll').scrollTop = 0);
    hydrate(opts);
  }
  function close() {
    if (!host || !host.classList.contains('is-open')) return;
    host.classList.remove('is-open');
    if (offEsc) { offEsc(); offEsc = null; }
    cur = null; stack.length = 0;
  }
  function closeIf(it) { if (cur && it && cur.type === it.type && String(cur.id) === String(it.id)) close(); }
  function back() {
    const prev = stack.pop();
    if (prev) open(prev.type, prev.id, { preview: prev.preview, tab: prev.tab, noPush: true });
  }

  /* ---------- veri yükleme ---------- */
  async function hydrate(opts) {
    const me = cur; if (!me) return;
    const it = item();
    if (it) {
      S().enrich(it).then(() => { if (cur === me) render(); });
      // sıradaki bölümün bulunduğu sezonu aç
      const n = S().nextEp(it);
      if (n) me.seasons.add(n.season);
      else { const ss = S().seasonsOf(it); if (ss.length) me.seasons.add(ss[ss.length - 1].seasonNumber); }
      if (opts.focusRating) setTimeout(() => { const b = panel.querySelector('[data-star="4"]'); if (b) b.focus(); }, 380);
    } else if (me.preview) {
      loadPreview(me);
    }
    const img = (it || me.preview || {}).imageUrl;
    WF.tint(img).then((rgb) => { if (cur === me && rgb) { me.tint = rgb.join(' '); panel.style.setProperty('--tint', me.tint); } });
    loadRelations(me);
    render();
  }
  async function loadPreview(me) {
    try {
      const p = me.preview;
      const d = p.type === 'anime' ? await window.watchflowAPI.getAnimeDetails(p.id) : await window.watchflowAPI.getMovieTVDetails(p.id, p.type);
      if (!d || cur !== me) return;
      const ov = d.overview || (typeof d.description === 'string' ? d.description : d.description && d.description.en);
      if (ov && !p.overview) p.overview = String(ov).replace(/<[^>]+>/g, '');
      const g = (d.genres || []).map((x) => (typeof x === 'string' ? x : x && x.name)).filter(Boolean);
      if (g.length) p.genres = g;
      const r = d.voteAverage || d.vote_average || d.score;
      if (r && p.rating == null) p.rating = r;
      if (!p.title) p.title = d.title || d.name || '';
      if (!p.year) p.year = d.year || (d.release_date || d.first_air_date || '').slice(0, 4);
      const bd = d.backdropUrl || (d.backdrop_path ? `https://image.tmdb.org/t/p/w1280${d.backdrop_path}` : d.bannerImage);
      if (bd) p.backdropUrl = bd;
      render();
    } catch (_) { /* önizleme yine de görünür */ }
  }
  async function loadRelations(me) {
    me.relLoading = true;
    try {
      // taramadan gelen "yalnız koleksiyon" kaydı önerileri içermez; get() bunu algılayıp tam sürümü ister
      me.rel = await WF.rel.get(me.type, me.id, { force: false });
    } catch (_) { me.rel = []; }
    me.relLoading = false;
    if (cur === me) render();
  }

  /* ---------- görünüm ---------- */
  function render() {
    if (!panel || !cur) return;
    if (document.activeElement && document.activeElement.matches && document.activeElement.matches('[data-notes]')) { pendingRender = true; return; }
    pendingRender = false;
    const scroller = panel.querySelector('.dr-scroll');
    const top = scroller ? scroller.scrollTop : 0;
    const sub = subject();
    if (!sub) { close(); return; }
    const lib = item();
    const s = S();
    const series = sub.type !== 'movie';
    const p = lib ? s.progress(lib) : null;
    const k = lib ? s.kindOfItem(lib) : null;
    const relCount = (cur.rel || []).reduce((n, g) => n + g.entries.length, 0);
    const tab = (cur.tab === 'episodes' && !(lib && series)) || (cur.tab === 'journal' && !lib) ? 'overview' : cur.tab;
    const jrCount = lib && WF.journal ? WF.journal.forItem(lib).length : 0;
    if (cur.tint) panel.style.setProperty('--tint', cur.tint);
    panel.style.setProperty('--st', lib ? s.kindColor(k) : 'var(--accent)');

    const genres = (sub.genres || []).slice(0, 3);
    const n = lib && series && p.next && k !== 'completed' ? p.next : null;
    const nInfo = n ? s.episodeInfo(lib, n.season, n.episode) : null;

    mount(panel, html`
      <div class="dr-scroll">
        <header class="dr-hero">
          <div class="dr-backdrop" style="background-image:url('${sub.backdropUrl ? WF.bgUrl(sub.backdropUrl, 1280) : WF.bgUrl(sub.imageUrl, 780)}')"></div>
          <div class="dr-shade"></div>
          <div class="dr-bar">
            ${stack.length ? html`<button class="dr-btn" data-d="back" aria-label="${t('common.back')}">${ic('left', 18, 2.2)}</button>` : html`<span></span>`}
            <div class="dr-bar-r">
              ${lib ? html`<button class="dr-btn" data-d="menu" aria-label="${t('common.more')}">${ic('more', 18)}</button>` : ''}
              <button class="dr-btn" data-d="close" aria-label="${t('common.close')}">${ic('x', 18, 2.2)}</button>
            </div>
          </div>
          <div class="dr-id">
            <div class="dr-poster">${WF.img(sub.imageUrl, sub.title)}</div>
            <div class="dr-info">
              <p class="dr-kicker">${[WF.ui.typeLabel(sub.type), sub.year, ...genres].filter(Boolean).join(' · ')}</p>
              <h2 class="dr-title">${sub.title || '…'}</h2>
              <div class="dr-ratings">
                ${sub.rating ? html`<span class="dr-rate" title="${t('detail.platformRating')}">${WF.iconFill('star', 13)}<b>${Number(sub.rating).toFixed(1)}</b></span>` : ''}
                ${lib && lib.userRating ? html`<span class="dr-rate mine" title="${t('detail.myRating')}">${t('detail.mine')} <b>${lib.userRating}</b><small>/5</small></span>` : ''}
                ${lib && lib.rewatchCount ? html`<span class="dr-rate">${ic('refresh', 13, 2.2)}<b>${lib.rewatchCount}</b></span>` : ''}
              </div>
              ${lib ? actionsLib(lib, p, k, series) : actionsPreview(sub)}
            </div>
          </div>
        </header>

        <div class="dr-body ${lib ? '' : 'no-aside'}">
          <div class="dr-main">
            <nav class="dr-tabs" role="tablist">
              <button role="tab" data-tab="overview" class="${tab === 'overview' ? 'is-on' : ''}">${t('detail.tabOverview')}</button>
              ${lib && series ? html`<button role="tab" data-tab="episodes" class="${tab === 'episodes' ? 'is-on' : ''}">${t('detail.tabEpisodes')}${p.hasData ? html`<span class="n num">${p.total}</span>` : ''}</button>` : ''}
              ${lib ? html`<button role="tab" data-tab="journal" class="${tab === 'journal' ? 'is-on' : ''}">${t('nav.journal')}${jrCount ? html`<span class="n num">${jrCount}</span>` : ''}</button>` : ''}
              <button role="tab" data-tab="links" class="${tab === 'links' ? 'is-on' : ''}">${t('detail.tabLinks')}${relCount ? html`<span class="n num">${relCount}</span>` : ''}</button>
            </nav>
            <div class="dr-pane">${tab === 'overview' ? paneOverview(sub, lib, n, nInfo) : tab === 'episodes' ? paneEpisodes(lib) : tab === 'journal' ? paneJournal(lib) : paneLinks()}</div>
          </div>
          ${lib ? aside(lib, p, k, series) : ''}
        </div>
      </div>`);
    const sc = panel.querySelector('.dr-scroll'); if (sc) sc.scrollTop = top;
  }

  function actionsLib(lib, p, k, series) {
    const s = S();
    let cta;
    if (series) {
      if (p.next && p.caughtUp && k !== 'completed') cta = html`<button class="btn" disabled>${ic('clock', 17, 2.2)}${t('detail.airsOn', { ep: WF.ui.epShort(p.next.season, p.next.episode), when: WF.date.until(p.nextAirDate) })}</button>`;
      else if (p.next && k !== 'completed') cta = html`<button class="btn btn-primary" data-d="next">${ic('check', 18, 2.6)}${t('act.markNext', { ep: WF.ui.epShort(p.next.season, p.next.episode) })}</button>`;
      else if (k === 'completed' || p.done) cta = html`<button class="btn" data-d="rewatch">${ic('refresh', 17, 2.2)}${t('act.rewatch')}</button>`;
      else cta = html`<button class="btn btn-primary" data-d="done">${ic('check', 18, 2.6)}${t('act.markWatched')}</button>`;
    } else {
      cta = k === 'completed'
        ? html`<button class="btn" data-d="rewatch">${ic('refresh', 17, 2.2)}${t('act.watchedAgain')}</button>`
        : html`<button class="btn btn-primary" data-d="done">${ic('check', 18, 2.6)}${t('act.markWatched')}</button>`;
    }
    return html`<div class="dr-actions">
      ${cta}
      <button class="btn dr-status" data-d="status" style="--c:${s.kindColor(k)}"><i class="dot"></i><span class="truncate">${s.statusLabel(lib.status)}</span>${ic('down', 15, 2.2)}</button>
      <button class="btn" data-d="jr-write">${ic('pencil', 15, 2.2)}${t('jr.write')}</button>
    </div>`;
  }
  function actionsPreview(sub) {
    const lists = S().lists(sub.type);
    const def = S().listName(sub.type, 'planned');
    return html`<div class="dr-actions">
      <button class="btn btn-primary" data-d="add">${ic('plus', 18, 2.6)}${t('detail.addTo', { list: S().statusLabel(def) })}</button>
      ${lists.length > 1 ? html`<button class="btn btn-icon" data-d="add-menu" aria-label="${t('detail.moveTo')}">${ic('down', 16, 2.2)}</button>` : ''}
    </div>`;
  }

  function paneOverview(sub, lib, n, nInfo) {
    const ov = sub.overview;
    const recent = lib && WF.journal ? WF.journal.forItem(lib).slice(0, 3) : [];
    return html`
      ${n ? recap(lib) : ''}
      ${n ? html`<section class="dr-next">
        <div class="dr-next-txt"><span class="dr-h">${t('detail.nextEp')}</span><b class="num">${WF.ui.epShort(n.season, n.episode)}</b>${nInfo && nInfo.title ? html`<span class="muted">${nInfo.title}</span>` : ''}
          ${nInfo && nInfo.airDate ? html`<span class="faint">${WF.date.fmt(nInfo.airDate, { day: 'numeric', month: 'long', year: 'numeric' })}</span>` : ''}</div>
        <button class="btn btn-sm" data-tab="episodes">${t('detail.allEpisodes')}${ic('arrow', 14, 2.2)}</button>
      </section>` : ''}
      <section class="dr-sec">
        ${ov ? html`<p class="dr-ov ${cur.ovOpen ? 'open' : ''}">${ov}</p>${ov.length > 420 ? html`<button class="link-btn" data-d="ov">${cur.ovOpen ? t('common.less') : t('common.more2')}</button>` : ''}`
             : html`<p class="faint">${lib ? t('detail.noOverview') : t('common.loading')}</p>`}
      </section>
      ${recent.length ? html`<section class="dr-sec">
        <h4 class="dr-h">${t('detail.recentSessions')}<span class="grow"></span><button class="link-btn" data-tab="journal">${t('detail.seeJournal')}</button></h4>
        <ol class="dr-jr">${recent.map((x) => jrRow(x))}</ol>
      </section>` : ''}`;
  }

  /** Uzun aradan sonra: son izlenen bölümün özeti (bırakılan yere dönmeyi kolaylaştırır). */
  function recap(lib) {
    const s = S();
    const lw = s.lastWatchedEp(lib);
    if (!lw || Date.now() - lw.at < s.RECAP_DAYS * WF.date.DAY) return '';
    const info = s.episodeInfo(lib, lw.season, lw.episode);
    if (!info || !(info.overview || info.title)) return '';
    return html`<section class="dr-recap">
      <div class="dr-recap-top"><span class="dr-h">${t('detail.recap')}</span><b class="num">${WF.ui.epShort(lw.season, lw.episode)}</b>${info.title ? html`<span class="muted truncate">${info.title}</span>` : ''}<span class="grow"></span><span class="faint">${t('detail.recapWhen', { ago: WF.date.ago(lw.at) })}</span></div>
      ${info.overview ? html`<p class="dr-recap-txt">${info.overview}</p>` : ''}
    </section>`;
  }

  function aside(lib, p, k, series) {
    const s = S();
    const last = s.lastActivity(lib);
    return html`<aside class="dr-aside">
      ${series && p.hasData ? html`<section class="dr-card dr-progress">
        <div class="dr-prog-top"><b class="num">%${p.pct}</b><span class="muted num">${t('detail.epsOf', { n: p.watched, total: p.total })}</span></div>
        <div class="bar" style="--p:${p.pct}%;--c:var(--fg-default)"><i></i></div>
        <p class="faint">${p.done ? t('detail.allDone')
          : p.caughtUp && p.next ? t('detail.caughtUp', { ep: WF.ui.epShort(p.next.season, p.next.episode), when: WF.date.until(p.nextAirDate) })
          : [s.seasonsOf(lib).length > 1 ? t('detail.seasonsN', { n: s.seasonsOf(lib).length }) : '', p.upcoming ? t('detail.upcomingN', { n: p.upcoming }) : ''].filter(Boolean).join(' · ')}</p>
        ${lib.airStatus ? html`<p class="faint">${t(lib.airStatus === 'ongoing' ? 'detail.airStatusOngoing' : 'detail.airStatusEnded')}</p>` : ''}
      </section>` : ''}
      <section class="dr-card">
        <h4 class="dr-h">${t('detail.myRating')}</h4>
        <div class="dr-rate-row">${WF.ui.stars(lib.userRating, { size: 24, interactive: true })}</div>
        <p class="dr-rate-lbl"><span class="muted">${lib.userRating ? t('rating.' + lib.userRating) : t('detail.notRated')}</span>${lib.userRating ? html`<button class="link-btn" data-d="rate-clear">${t('common.clear')}</button>` : ''}</p>
      </section>
      <section class="dr-card">
        <h4 class="dr-h">${t('detail.notes')}</h4>
        <textarea class="textarea" data-notes rows="4" placeholder="${t('detail.notesPh')}">${lib.notes || ''}</textarea>
      </section>
      <dl class="dr-facts">
        <div><dt>${t('detail.added')}</dt><dd>${lib.dateAdded ? WF.date.fmt(lib.dateAdded, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</dd></div>
        <div><dt>${t('detail.lastActivity')}</dt><dd>${last ? WF.date.ago(last) : '—'}</dd></div>
        ${lib.watchedAt ? html`<div><dt>${t('detail.finishedOn')}</dt><dd>${WF.date.fmt(lib.watchedAt, { day: 'numeric', month: 'short', year: 'numeric' })}</dd></div>` : ''}
      </dl>
    </aside>`;
  }

  /** Sezonda yayınlanmamış bölüm varsa: kaç tane ve ilki ne zaman. */
  function soonNote(lib, sn) {
    const s = S();
    let n = 0, first = null;
    for (let e = 1; e <= sn.episodeCount; e++) if (!s.aired(lib, sn.seasonNumber, e)) { n++; if (!first) first = s.episodeInfo(lib, sn.seasonNumber, e); }
    if (!n) return '';
    return html`<span class="season-soon num">${t('detail.soonN', { n, when: first && first.airDate ? WF.date.until(first.airDate) : t('time.unknown') })}</span>`;
  }

  function paneEpisodes(lib) {
    const s = S();
    const seasons = s.seasonsOf(lib);
    if (!seasons.length) {
      return html`<div class="empty" style="padding:36px 16px"><div class="ico">${ic('clock', 24)}</div><h3>${t('detail.noEpisodes')}</h3><p>${t('detail.noEpisodesHint')}</p>
        <button class="btn" data-d="reload">${ic('refresh', 16)}${t('detail.reload')}</button></div>`;
    }
    const watched = new Set(lib.watchedEpisodes || []);
    const nxt = s.nextEp(lib);
    return html`${seasons.map((sn) => {
      const n = sn.seasonNumber;
      let w = 0; for (let e = 1; e <= sn.episodeCount; e++) if (watched.has(s.epKey(n, e))) w++;
      const open = cur.seasons.has(n);
      const full = w === sn.episodeCount;
      return html`<section class="season ${open ? 'open' : ''}" data-s="${n}">
        <header class="season-head" data-d="season-toggle" data-s="${n}">
          <span class="season-chev">${ic('right', 16, 2.4)}</span>
          <b>${sn.seasonName && !/^season \d+$/i.test(sn.seasonName) ? sn.seasonName : t('detail.season', { n })}</b>
          <span class="muted num">${w}/${sn.episodeCount}</span>${soonNote(lib, sn)}
          <span class="season-bar"><i style="width:${Math.round((w / sn.episodeCount) * 100)}%;background:${full ? 'var(--st-completed)' : 'var(--st-watching)'}"></i></span>
          <span class="season-acts">
            ${!full ? html`<button class="btn btn-ghost btn-sm" data-d="season-mark" data-s="${n}" title="${t('detail.seasonMarkHint')}">${ic('check', 14, 2.6)}${t('detail.seasonMark')}</button>` : ''}
            ${w > 0 ? html`<button class="btn btn-ghost btn-sm" data-d="season-clear" data-s="${n}" title="${t('detail.seasonClearHint')}">${ic('undo', 14, 2.2)}</button>` : ''}
          </span>
        </header>
        ${open ? html`<div class="eps">${Array.from({ length: sn.episodeCount }, (_, i) => {
          const e = i + 1;
          const isW = watched.has(s.epKey(n, e));
          const isN = nxt && nxt.season === n && nxt.episode === e;
          const un = !s.aired(lib, n, e);
          const info = s.episodeInfo(lib, n, e);
          const half = !isW && s.partialOf(lib, n, e);
          const tip = [WF.ui.epShort(n, e), info && info.title, info && info.airDate && WF.date.fmt(info.airDate, { day: 'numeric', month: 'short', year: 'numeric' }), half && WF.ui.halfLabel(half)].filter(Boolean).join(' · ');
          return html`<button class="ep ${isW ? 'w' : ''} ${half ? 'h' : ''} ${isN ? 'n' : ''} ${un ? 'u' : ''}" data-d="ep" data-s="${n}" data-e="${e}" title="${tip}" aria-pressed="${isW}">${isW ? ic('check', 13, 3) : e}</button>`;
        })}</div>` : ''}
      </section>`;
    })}
    <p class="eps-hint faint">${t('half.hint')}</p>
    <button class="btn btn-ghost btn-sm" data-d="reload" style="margin-top:10px">${ic('refresh', 14)}${t('detail.reload')}</button>`;
  }

  function jrRow(x) {
    const e = x.entry || {};
    return html`<li class="dr-jr-row ${WF.journal.isRich(x) ? 'is-rich' : ''}" data-d="jr-edit" data-day="${x.key}" tabindex="0" role="button">
      <div class="dr-jr-date"><b class="num">${x.date.getDate()}</b><span>${WF.date.fmt(x.date, { month: 'short', year: x.date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}</span></div>
      <div class="dr-jr-body"><div class="dr-jr-line"><span class="truncate">${WF.journal.epsLabel(x)}</span>${e.rewatch ? html`<span class="jr-re">${ic('refresh', 12, 2.4)}${t('jr.rewatchShort')}</span>` : ''}${e.rating ? WF.journal.quietStars(e.rating) : ''}</div>
        ${e.note ? html`<p class="jr-note">${e.note}</p>` : ''}${e.with ? html`<p class="jr-with">${t('jr.withLabel', { who: e.with })}</p>` : ''}</div>
    </li>`;
  }
  function paneJournal(lib) {
    const list = WF.journal.forItem(lib);
    const head = html`<div class="dr-jr-head"><p class="muted">${list.length ? t('jr.drawerSub', { n: list.length }) : t('jr.drawerEmpty')}</p><span class="grow"></span>
      <button class="btn btn-sm" data-d="jr-write">${ic('pencil', 14, 2.2)}${t('jr.write')}</button></div>`;
    if (!list.length) return head;
    return html`${head}<ol class="dr-jr">${list.map(jrRow)}</ol>`;
  }

  function paneLinks() {
    if (cur.relLoading && !cur.rel) {
      return WF.ui.rail([1, 2, 3, 4, 5].map(() => html`<div class="skeleton" style="aspect-ratio:2/3"></div>`), { w: 136 });
    }
    const groups = (cur.rel || []).slice().sort((a, b) => RELATIONS_ORDER().indexOf(a.relation) - RELATIONS_ORDER().indexOf(b.relation));
    if (!groups.length) {
      return html`<div class="empty" style="padding:36px 16px"><div class="ico">${ic('network', 24)}</div><h3>${t('detail.noLinks')}</h3><p>${t(cur.type === 'anime' ? 'detail.noLinksAnime' : 'detail.noLinksHint')}</p></div>`;
    }
    return html`${groups.map((g) => html`<section class="dr-sec">
      <h4 class="dr-h">${g.relation === 'COLLECTION' && g.collectionName ? g.collectionName : t('rel.' + g.relation)}<span class="faint num">${g.entries.length}</span></h4>
      ${WF.ui.rail(g.entries.map((e) => {
        const lib = S().find(e.type, e.id);
        if (lib) return WF.ui.poster(lib, {});
        const entry = { ...e };
        WF.ui.ghostKey(entry);
        return WF.ui.poster(entry, { ghost: true, metaExtra: e.format || WF.ui.typeLabel(e.type) });
      }), { w: 136, id: 'dr-' + g.relation + (g.collectionName || '') })}</section>`)}`;
  }

  /* ---------- etkileşim ---------- */
  const saveNotes = WF.debounce((it, text) => { S().setNotes(it, text); }, 700);
  function onInput(e) {
    if (e.target.matches('[data-notes]')) {
      const it = item(); if (it) { it.notes = e.target.value; saveNotes(it, e.target.value); }
    }
  }

  function onClick(e) {
    const star = e.target.closest('[data-star]');
    if (star) {
      const it = item(); if (!it) return;
      const n = +star.dataset.star;
      const next = it.userRating === n ? 0 : n;
      const r = S().setRating(it, next);
      WF.ui.undoToast(next ? t('toast.rated', { n: next }) : t('toast.ratingCleared'), r.undo);
      return;
    }
    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) { cur.tab = tabBtn.dataset.tab; render(); return; }
    const b = e.target.closest('[data-d]');
    if (!b) return;
    const it = item();
    const d = b.dataset.d;
    const s = S();
    switch (d) {
      case 'close': close(); break;
      case 'back': back(); break;
      case 'ov': cur.ovOpen = !cur.ovOpen; render(); break;
      case 'next': if (it) WF.ui.tickNext(it); break;
      case 'done': if (it) WF.ui.tickDone(it); break;
      case 'rewatch': if (it) { const r = s.rewatch(it); WF.ui.undoToast(t('toast.rewatch', { title: it.title }), r.undo); } break;
      case 'rate-clear': if (it) { const r = s.setRating(it, 0); WF.ui.undoToast(t('toast.ratingCleared'), r.undo); } break;
      case 'status': if (it) {
        WF.ui.menu(b, s.lists(it.type).map((l) => ({ label: l.label, dot: s.kindColor(l.kind), on: l.name === it.status, fn: () => WF.ui.changeStatus(it, l.name) })));
      } break;
      case 'menu': if (it) {
        WF.ui.menu(b, [
          { label: t('detail.reload'), icon: 'refresh', fn: () => { s.enrich(it, { force: true }).then(() => { WF.ui.toast(t('toast.reloaded')); }); loadRelationsForce(); } },
          { label: t('detail.rescanLinks'), icon: 'network', fn: loadRelationsForce },
          { sep: true },
          { label: t('act.remove'), icon: 'trash', danger: true, fn: () => WF.ui.removeItem(it) }
        ], { align: 'right' });
      } break;
      case 'add': if (cur.preview) { addPreview(null, b); } break;
      case 'add-menu': {
        const sub = cur.preview;
        WF.ui.menu(b, s.lists(sub.type).map((l) => ({ label: l.label, dot: s.kindColor(l.kind), fn: () => addPreview(l.name) })), { align: 'right' });
      } break;
      case 'season-toggle': {
        if (e.target.closest('[data-d="season-mark"],[data-d="season-clear"]')) break;
        const n = +b.dataset.s; if (cur.seasons.has(n)) cur.seasons.delete(n); else cur.seasons.add(n); render();
      } break;
      case 'season-mark': if (it) { const r = s.setSeason(it, +b.dataset.s, true); WF.ui.undoToast(t('toast.seasonMarked', { n: b.dataset.s }), r.undo); } break;
      case 'season-clear': if (it) { const r = s.setSeason(it, +b.dataset.s, false); WF.ui.undoToast(t('toast.seasonCleared', { n: b.dataset.s }), r.undo); } break;
      case 'ep': if (it) {
        const sn = +b.dataset.s, en = +b.dataset.e;
        const was = (it.watchedEpisodes || []).includes(s.epKey(sn, en));
        // izlenmiş son bölüme tekrar dokununca onu geri al; aksi halde oraya kadar işaretle
        const r = s.setEpisode(it, sn, en, !was);
        WF.ui.undoToast(was ? t('toast.unmarked', { ep: WF.ui.epShort(sn, en) }) : t('toast.marked', { title: it.title, ep: WF.ui.epShort(sn, en) }), r.undo);
        if (r.completed) WF.ui.promptRate(it);
      } break;
      case 'jr-write': if (it) WF.journal.write({ item: it }); break;
      case 'jr-edit': if (it) WF.journal.write({ item: it, day: b.dataset.day }); break;
      case 'reload': if (it) { b.classList.add('is-busy'); s.enrich(it, { force: true }).then(() => { render(); }); } break;
      default: break;
    }
  }
  async function loadRelationsForce() {
    const me = cur; if (!me) return;
    me.relLoading = true; me.rel = null; render();
    me.rel = await WF.rel.get(me.type, me.id, { force: true });
    me.relLoading = false; if (cur === me) render();
  }
  async function addPreview(listName, btn) {
    const sub = cur && cur.preview; if (!sub) return;
    const created = await WF.ui.addEntry({ ...sub }, listName, btn);
    if (created && cur) { cur.preview = null; render(); hydrate({}); }
  }

  WF.bus.on('store:change', (e) => { if (e && e.meta && e.key !== `${cur && cur.type}:${cur && cur.id}`) return; if (cur && host && host.classList.contains('is-open')) { if (cur.preview && S().find(cur.type, cur.id)) cur.preview = null; render(); } });
  WF.bus.on('rel:update', (key) => { if (cur && key === `${cur.type}:${cur.id}`) { const c = WF.rel.cached(cur.type, cur.id); if (c && !cur.rel) { cur.rel = c; render(); } } });
  WF.detail = { open, close, closeIf, isOpen: () => !!(host && host.classList.contains('is-open')) };
})();
