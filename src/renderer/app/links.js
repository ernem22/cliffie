/* Watchflow — Bağlantılar: aynı evrene ait yapımlar, eksik halkalar */
(function () {
  'use strict';
  const { html, mount, icon: ic } = Object.assign({}, WF, { icon: WF.icon });
  const S = () => WF.store;
  const t = (...a) => WF.t(...a);
  let root = null;
  let filter = 'all';
  const visible = () => root && !root.hidden;
  /* Tarama sürerken ekranın tamamı yeniden kurulmaz (5 bin+ düğüm, yüzlerce görsel; kaydırma/hover takılıyordu):
     ilerlemede yalnız tarama çubuğu, grafik değişince en çok 2 sn'de bir ve içerik aynıysa dokunmadan çizilir. */
  const renderSoon = WF.debounce(() => { if (visible()) render(); }, 250);
  const updateBar = () => { if (!visible()) return; const el = root.querySelector('[data-scanbar]'); if (el) mount(el, scanBar()); };
  let graphT = 0;
  const graphSoon = () => { if (graphT) return; graphT = setTimeout(() => { graphT = 0; if (visible()) render(true); }, 2000); };

  function scanBar() {
    const sc = WF.rel.scan;
    const pct = sc.total ? Math.round((sc.done / sc.total) * 100) : 0;
    if (sc.running) {
      return html`<div class="scan card"><div class="scan-ico spin">${ic('refresh', 18, 2.2)}</div>
        <div class="scan-txt"><b>${t('links.scanning')}</b><span class="muted num">${t('links.scanProgress', { done: sc.done, total: sc.total })}</span>
        <div class="bar" style="--p:${pct}%"><i></i></div></div>
        <button class="btn btn-sm" data-k="stop">${t('links.stop')}</button></div>`;
    }
    const todo = WF.rel.todoCount();
    return html`<div class="scan card idle"><div class="scan-ico">${ic('network', 18, 2)}</div>
      <div class="scan-txt"><b>${todo ? t('links.pending', { n: todo }) : t('links.upToDate')}</b><span class="muted">${t('links.scanHint')}</span></div>
      <button class="btn btn-sm ${todo ? 'btn-primary' : ''}" data-k="scan">${ic('refresh', 14, 2.2)}${todo ? t('links.scanNow') : t('links.rescan')}</button></div>`;
  }

  function node(n) {
    if (n.inLib) return WF.ui.poster(n.item, {});
    const entry = { ...n.entry, type: n.type, id: n.id, title: n.title, imageUrl: n.imageUrl, year: n.year };
    WF.ui.ghostKey(entry);
    return WF.ui.poster(entry, { ghost: true, metaExtra: n.format || WF.ui.typeLabel(n.type) });
  }

  function cluster(c) {
    const pct = Math.round((c.done / c.nodes.length) * 100);
    return html`<section class="fr">
      <header class="fr-head">
        <div class="fr-id"><h3 class="clamp-2">${c.title}</h3>
          <p class="muted"><span class="num">${t('links.owned', { n: c.owned, total: c.nodes.length })}</span>${c.missing ? html` · <b class="warn">${t('links.missing', { n: c.missing })}</b>` : html` · <b class="ok">${ic('check', 13, 3)}${t('links.complete')}</b>`}</p></div>
        <span class="grow"></span>
        <div class="fr-ring" title="${t('links.watchedOf', { n: c.done, total: c.nodes.length })}">${WF.ui.ring(pct, { size: 46, w: 4, color: 'var(--st-completed)', label: pct + '%' })}</div>
      </header>
      ${WF.ui.rail(c.nodes.map((n) => node(n)), { w: 124, cls: 'chain', id: 'fr-' + c.title })}
    </section>`;
  }

  function render(soft) {
    if (!root) return;
    const all = WF.rel.graph();
    const sugs = WF.rel.suggestions({ limit: 18 });
    const list = all.filter((c) => filter === 'all' ? true : filter === 'missing' ? c.missing > 0 : c.missing === 0);
    const counts = { all: all.length, missing: all.filter((c) => c.missing > 0).length, complete: all.filter((c) => c.missing === 0).length };
    const sc = WF.rel.scan;
    mount(root, html`
      <div class="page-head"><div><h1>${t('nav.links')}</h1><p class="sub">${t('links.sub')}</p></div></div>
      <div style="margin-top:16px" data-scanbar></div>

      ${sugs.length ? html`<section class="sec">
        <div class="sec-head"><div><h2>${t('home.missed')}<span class="cnt">${sugs.length}</span></h2><p>${t('home.missedSub')}</p></div></div>
        ${WF.ui.rail(sugs.map((sg) => {
          const e = { ...sg.entry }; WF.ui.ghostKey(e);
          const why = sg.relation === 'COLLECTION' ? (sg.collectionName || t('rel.COLLECTION')) : t('home.sequelOf', { title: sg.from.title });
          return html`<div class="sug">${WF.ui.poster(e, { ghost: true, metaExtra: e.format || WF.ui.typeLabel(e.type) })}<p class="sug-why clamp-2" title="${why}">${ic('link', 12, 2.2)}${why}</p></div>`;
        }), { w: 156, id: 'links-sugs' })}</section>` : ''}

      <section class="sec">
        <div class="sec-head"><div><h2>${t('links.universes')}<span class="cnt">${all.length}</span></h2></div><span class="grow"></span>
          <div class="chips">${['all', 'missing', 'complete'].map((f) => html`<button class="chip ${filter === f ? 'is-on' : ''}" data-k="f" data-v="${f}">${t('links.f_' + f)}<span class="n">${counts[f]}</span></button>`)}</div></div>
        ${list.length ? html`<div class="frs">${list.map(cluster)}</div>`
          : sc.running || WF.rel.todoCount() ? html`<div class="frs">${[1, 2].map(() => html`<div class="skeleton" style="height:210px"></div>`)}</div><p class="faint" style="margin-top:12px">${t('links.waitScan')}</p>`
          : WF.ui.empty({ icon: 'network', title: t('links.emptyTitle'), text: t('links.emptyText') })}
      </section>`, { soft: soft === true });
    // Tarama çubuğu ayrı doldurulur: ilerleme metni ana şablonu her seferinde "değişmiş" göstermesin.
    mount(root.querySelector('[data-scanbar]'), scanBar());
  }

  function mountView(el) {
    root = el;
    WF.ui.bindCards(root);
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]'); if (!b) return;
      if (b.dataset.k === 'f') { filter = b.dataset.v; render(); }
      if (b.dataset.k === 'scan') WF.rel.scanLibrary();
      if (b.dataset.k === 'stop') WF.rel.stopScan();
      if (b.dataset.k === 'scan' && !WF.rel.scan.running) { /* ilerleme olayı yeniden çizer */ }
    });
    root.addEventListener('contextmenu', () => {});
    WF.bus.on('rel:progress', updateBar);
    WF.bus.on('rel:update', graphSoon);
    WF.bus.on('rel:done', renderSoon);
  }

  WF.views.links = { mount: mountView, render };
})();
