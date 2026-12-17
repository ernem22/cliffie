/* Watchflow — Kütüphane: tek ekranda film/dizi/anime; süz, sırala, grupla, toplu işlem */
(function () {
  'use strict';
  const { html, mount, icon: ic } = Object.assign({}, WF, { icon: WF.icon });
  const S = () => WF.store;
  const t = (...a) => WF.t(...a);
  let root = null, selbar = null;

  const st = { type: 'all', status: 'all', quick: null, q: '', selecting: false, sel: new Set() };
  const KIND_ORDER = ['watching', 'planned', 'paused', 'other', 'completed', 'dropped'];
  const SORTS = ['recent', 'title', 'rating', 'year', 'added', 'progress'];

  /* ---------- süzme / sıralama ---------- */
  function visible() {
    const s = S();
    const q = WF.norm(st.q.trim());
    return s.items(st.type === 'all' ? null : st.type).filter((it) => {
      if (st.status !== 'all' && it.status !== st.status) return false;
      if (q && !WF.norm(it.title).includes(q)) return false;
      if (st.quick === 'unrated') return s.isDone(it) && !it.userRating;
      if (st.quick === 'waiting') { const p = s.progress(it); return s.isSeries(it) && s.kindOfItem(it) === 'watching' && p.next && s.aired(it, p.next.season, p.next.episode); }
      if (st.quick === 'stale') return isHalf(it);
      if (st.quick === 'caughtUp') return s.isSeries(it) && s.kindOfItem(it) === 'watching' && s.progress(it).caughtUp;
      if (st.quick === 'news') return s.hasNew(it);
      if (st.quick === 'linked') return !!(WF.rel.cached(it.type, it.id) || []).some((g) => WF.rel.STORY.has(g.relation));
      return true;
    });
  }
  /** Yarım kalan: uzun süredir dokunulmamış izleniyor ya da beklemedeki (bitmemiş) dizi. */
  function isHalf(it) { const s = S(); return s.isSeries(it) && (s.isStale(it) || (s.kindOfItem(it) === 'paused' && !s.progress(it).done)); }
  function quickCount(q) {
    const s = S();
    return s.items().filter((it) => s.isSeries(it) && (q === 'stale' ? isHalf(it) : q === 'news' ? s.hasNew(it) : s.kindOfItem(it) === 'watching' && s.progress(it).caughtUp)).length;
  }
  function sorter(mode) {
    const s = S();
    const n = (v) => Number(v) || 0;
    switch (mode) {
      case 'title': return (a, b) => a.title.localeCompare(b.title, WF.lang);
      case 'rating': return (a, b) => n(b.userRating) - n(a.userRating) || n(b.rating) - n(a.rating);
      case 'year': return (a, b) => n(b.year) - n(a.year);
      case 'added': return (a, b) => new Date(b.dateAdded || 0) - new Date(a.dateAdded || 0);
      case 'progress': return (a, b) => s.progress(b).pct - s.progress(a).pct;
      default: return (a, b) => s.lastActivity(b) - s.lastActivity(a);
    }
  }
  function statusChips() {
    const s = S();
    const seen = new Map();
    (st.type === 'all' ? s.TYPES : [st.type]).forEach((ty) => s.lists(ty).forEach((l) => {
      const e = seen.get(l.name) || { name: l.name, kind: l.kind, label: l.label, count: 0 };
      e.count += l.count; seen.set(l.name, e);
    }));
    return [...seen.values()].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  }

  function groups(list, mode) {
    const s = S();
    const sort = sorter(WF.prefs.get('libSort'));
    if (mode === 'none') return [{ key: 'all', label: null, items: list.sort(sort) }];
    if (mode === 'type') return s.TYPES.map((ty) => ({ key: 'type:' + ty, label: WF.ui.typeLabel(ty), icon: WF.typeIcon(ty), items: list.filter((i) => i.type === ty).sort(sort) })).filter((g) => g.items.length);
    const byName = new Map();
    list.forEach((it) => { (byName.get(it.status) || byName.set(it.status, []).get(it.status)).push(it); });
    return [...byName.entries()].map(([name, items]) => ({ key: 'list:' + name, label: s.statusLabel(name), color: s.kindColor(s.kind(name)), kind: s.kind(name), items: items.sort(sort) }))
      .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  }

  /* ---------- satır görünümü ---------- */
  function row(it) {
    const s = S(); const k = s.kindOfItem(it); const p = s.progress(it);
    const series = s.isSeries(it);
    const next = series && p.next && k !== 'completed' ? p.next : null;
    return html`<article class="lr ${st.sel.has(s.keyOf(it)) ? 'is-selected' : ''}" data-key="${s.keyOf(it)}" data-act="open" tabindex="0" role="button">
      <span class="lr-check">${ic('check', 13, 3)}</span>
      <div class="lr-thumb">${WF.img(it.imageUrl, '')}</div>
      <div class="lr-main"><b class="truncate">${it.title}</b><span class="faint truncate">${[WF.ui.typeLabel(it.type), it.year].filter(Boolean).join(' · ')}</span></div>
      <div class="lr-state">${WF.ui.stateTag(it.status)}</div>
      <div class="lr-prog">${series && p.hasData ? html`<div class="bar" style="--p:${p.pct}%;--c:${s.kindColor(k)}"><i></i></div><span class="num faint">${p.watched}/${p.total}</span>` : ''}</div>
      <div class="lr-rate">${it.userRating ? WF.ui.stars(it.userRating, { size: 13 }) : it.rating ? html`<span class="faint num">★ ${Number(it.rating).toFixed(1)}</span>` : ''}</div>
      <div class="lr-acts">
        ${next ? html`<button class="btn btn-sm" data-act="next" title="${t('act.markNext', { ep: WF.ui.epShort(next.season, next.episode) })}">${ic('check', 14, 2.8)}${WF.ui.epShort(next.season, next.episode)}</button>` : ''}
        ${!series && k !== 'completed' ? html`<button class="btn btn-sm" data-act="done">${ic('check', 14, 2.8)}</button>` : ''}
        <button class="btn btn-ghost btn-sm btn-icon" data-act="more" aria-label="${t('common.more')}">${ic('more', 16)}</button>
      </div>
    </article>`;
  }

  /* ---------- render ---------- */
  function render() {
    if (!root) return;
    const s = S();
    const all = s.items();
    if (!all.length) {
      mount(root, html`<div class="page-head"><div><h1>${t('nav.library')}</h1></div></div>
        <div style="margin-top:24px">${WF.ui.empty({ icon: 'library', title: t('lib.emptyTitle'), text: t('lib.emptyText'), action: html`<button class="btn btn-primary" data-go="add" style="margin-top:8px">${ic('plus', 17, 2.6)}${t('common.add')}</button>` })}</div>`);
      return;
    }
    const list = visible();
    const view = WF.prefs.get('libView');
    const gmode = WF.prefs.get('libGroup');
    const gs = groups(list, gmode);
    const counts = { all: all.length, movie: s.items('movie').length, tv: s.items('tv').length, anime: s.items('anime').length };
    const chips = statusChips();
    if (st.status !== 'all' && !chips.some((c) => c.name === st.status)) st.status = 'all';
    const collapsed = WF.prefs.get('collapsed') || {};
    const filtered = st.status !== 'all' || st.q || st.quick || st.type !== 'all';
    const cardW = WF.prefs.get('density') === 'compact' ? 140 : 164;

    const dups = s.duplicates();
    mount(root, html`
      ${dups.length ? html`<div class="lib-note">${ic('copy', 16, 2.2)}<span class="grow"><b>${t('dup.title', { n: dups.length })}</b> ${t('dup.text')}</span><button class="btn btn-sm" data-l="merge-dups">${t('dup.merge')}</button></div>` : ''}
      <div class="page-head ph-compact">
        <h1>${t('nav.library')}</h1><span class="ph-count num">${filtered ? t('lib.summary', { n: list.length, total: all.length }) : t('lib.total', { n: all.length })}</span>
        <span class="grow"></span>
        <div class="acts">
          <div class="tb-search">${ic('search', 15, 2.2)}<input class="input" data-l="q" value="${st.q}" placeholder="${t('lib.filterPh')}" spellcheck="false" autocomplete="off">${st.q ? html`<button class="tb-clear" data-l="q-clear" aria-label="${t('common.clear')}">${ic('x', 14, 2.4)}</button>` : ''}</div>
          <button class="btn btn-sm" data-l="arrange" aria-haspopup="menu">${ic(view === 'grid' ? 'grid' : 'list', 15, 2)}${t('lib.arrange')}${ic('down', 14, 2.2)}</button>
          <button class="btn btn-sm ${st.selecting ? 'btn-soft' : ''}" data-l="select">${ic('check', 15, 2.4)}${st.selecting ? t('lib.selectDone') : t('lib.select')}</button>
          <button class="btn btn-sm btn-primary" data-go="add">${ic('plus', 15, 2.6)}${t('common.add')}</button>
        </div>
      </div>

      <div class="toolbar tb-compact">
        <div class="seg" role="tablist">${['all', 'movie', 'tv', 'anime'].map((ty) => html`<button data-l="type" data-v="${ty}" class="${st.type === ty ? 'is-on' : ''}">${ty === 'all' ? t('type.all') : WF.ui.typeLabel(ty)}<span class="n">${counts[ty]}</span></button>`)}</div>
        <span class="chip-sep"></span>
        <div class="chips">
          <button class="chip ${st.status === 'all' && !st.quick ? 'is-on' : ''}" data-l="status" data-v="all">${t('lib.allLists')}</button>
          ${chips.map((c) => html`<button class="chip ${st.status === c.name ? 'is-on' : ''}" style="--c:${s.kindColor(c.kind)}" data-l="status" data-v="${c.name}"><i class="dot"></i>${c.label}<span class="n">${c.count}</span></button>`)}
        </div>
        <span class="chip-sep"></span>
        <div class="chips">
          ${['waiting', 'caughtUp', 'stale', 'news', 'unrated', 'linked'].filter((q) => st.quick === q || !['caughtUp', 'stale', 'news'].includes(q) || quickCount(q) > 0)
            .map((q) => html`<button class="chip ${st.quick === q ? 'is-on' : ''}" data-l="quick" data-v="${q}">${t('quick.' + q)}</button>`)}
          ${filtered ? html`<button class="chip chip-reset" data-l="reset">${ic('x', 13, 2.4)}${t('lib.reset')}</button>` : ''}
        </div>
      </div>

      ${list.length ? gs.map((g) => {
        const isCol = g.label && collapsed[g.key];
        return html`<section class="lib-group" ${g.label ? '' : 'style="margin-top:18px"'}>
          ${g.label ? html`<header class="lib-gh" data-l="collapse" data-v="${g.key}"><span class="chev ${isCol ? '' : 'open'}">${ic('right', 16, 2.4)}</span>
            ${g.color ? html`<i class="dot" style="--c:${g.color}"></i>` : g.icon ? ic(g.icon, 16, 2) : ''}<h2>${g.label}</h2><span class="faint num">${g.items.length}</span><span class="lib-gh-line"></span></header>` : ''}
          ${isCol ? '' : view === 'grid'
            ? (gs.length > 1
              ? WF.ui.rail(g.items.map((it) => cardFor(it)), { w: cardW, id: 'lib-' + g.key })
              : html`<div class="grid" style="--pc-w:${cardW}px">${g.items.map((it) => cardFor(it))}</div>`)
            : html`<div class="lrows">${g.items.map(row)}</div>`}
        </section>`;
      }) : html`<div style="margin-top:28px">${WF.ui.empty({ icon: 'search', title: t('lib.noMatch'), text: t('lib.noMatchText'), action: html`<button class="btn" data-l="reset" style="margin-top:6px">${t('lib.reset')}</button>` })}</div>`}
    `);
    root.dataset.selecting = st.selecting ? '1' : '';
    renderSelbar();
  }
  function cardFor(it) {
    const key = S().keyOf(it);
    let h = WF.ui.poster(it).s;
    if (st.selecting) {
      h = h.replace('class="pc ', `class="pc is-select ${st.sel.has(key) ? 'is-selected' : ''} `);
    }
    return WF.raw(h);
  }

  function renderSelbar() {
    if (!selbar) { selbar = document.createElement('div'); document.body.appendChild(selbar); }
    if (!st.selecting || !st.sel.size) { selbar.innerHTML = ''; return; }
    mount(selbar, html`<div class="selbar"><b class="num">${t('lib.selected', { n: st.sel.size })}</b>
      <button class="btn btn-sm" data-b="move">${ic('layers', 15)}${t('detail.moveTo')}</button>
      <button class="btn btn-sm btn-danger" data-b="remove">${ic('trash', 15)}${t('act.remove')}</button>
      <button class="btn btn-sm btn-ghost" data-b="cancel">${t('common.cancel')}</button></div>`);
  }
  function selectedItems() { return [...st.sel].map((k) => WF.ui.resolve(k).item).filter(Boolean); }

  /* ---------- etkileşim ---------- */
  function mountView(el) {
    root = el;
    WF.ui.bindCards(root);
    root.addEventListener('click', async (e) => {
      const lr = e.target.closest('.lr');
      if (lr && !e.target.closest('.pc')) {
        const act = e.target.closest('[data-act]');
        const { item } = WF.ui.resolve(lr.dataset.key);
        if (!item) return;
        if (st.selecting) { toggleSel(item); return; }
        if (act && act.dataset.act === 'next') { e.stopPropagation(); WF.ui.tickNext(item); return; }
        if (act && act.dataset.act === 'done') { e.stopPropagation(); WF.ui.tickDone(item); return; }
        if (act && act.dataset.act === 'more') { e.stopPropagation(); WF.ui.itemMenu(act, item); return; }
        WF.detail.open(item.type, item.id);
        return;
      }
      const go = e.target.closest('[data-go="add"]'); if (go) { WF.palette.open(); return; }
      const b = e.target.closest('[data-l]'); if (!b) return;
      const v = b.dataset.v;
      switch (b.dataset.l) {
        case 'type': st.type = v; render(); break;
        case 'status': st.status = v; st.quick = null; render(); break;
        case 'quick': st.quick = st.quick === v ? null : v; render(); break;
        case 'merge-dups': {
          const g = S().duplicates();
          const ok = await WF.ui.confirm({ title: t('dup.confirmTitle', { n: g.length }), message: t('dup.confirmText', { list: g.map((a) => a[0].title).join(', ') }), confirm: t('dup.merge') });
          if (!ok) break;
          const n = await S().mergeDuplicates();
          WF.ui.toast(t('dup.done', { n }));
          render(); break;
        }
        case 'reset': st.type = 'all'; st.status = 'all'; st.quick = null; st.q = ''; render(); break;
        case 'view': WF.prefs.set('libView', v); render(); break;
        case 'q-clear': st.q = ''; render(); root.querySelector('[data-l="q"]').focus(); break;
        case 'arrange': arrangeMenu(b); break;
        case 'select': st.selecting = !st.selecting; st.sel.clear(); render(); break;
        case 'collapse': { const c = { ...(WF.prefs.get('collapsed') || {}) }; c[v] = !c[v]; WF.prefs.set('collapsed', c); render(); } break;
        default: break;
      }
    });
    root.addEventListener('change', (e) => {
      const b = e.target.closest('[data-l]'); if (!b) return;
      if (b.dataset.l === 'sort') { WF.prefs.set('libSort', b.value); render(); }
      if (b.dataset.l === 'group') { WF.prefs.set('libGroup', b.value); render(); }
    });
    root.addEventListener('input', WF.debounce((e) => {
      if (e.target.matches('[data-l="q"]')) {
        st.q = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const inp = root.querySelector('[data-l="q"]'); if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
      }
    }, 140));
    WF.bus.on('select:toggle', (it) => { if (root && root.isConnected && root.dataset.selecting === '1') toggleSel(it); });

    selbarHandlers();
  }
  function arrangeMenu(anchor) {
    const sort = WF.prefs.get('libSort'), group = WF.prefs.get('libGroup'), view = WF.prefs.get('libView');
    WF.ui.menu(anchor, [{ header: t('lib.sort') }]
      .concat(SORTS.map((x) => ({ label: t('sort.' + x), on: sort === x, fn: () => { WF.prefs.set('libSort', x); render(); } })))
      .concat([{ sep: true }, { header: t('lib.group') }])
      .concat(['lists', 'type', 'none'].map((x) => ({ label: t('group.' + x), on: group === x, fn: () => { WF.prefs.set('libGroup', x); render(); } })))
      .concat([{ sep: true }, { header: t('lib.view') },
        { label: t('lib.viewGrid'), icon: 'grid', on: view === 'grid', fn: () => { WF.prefs.set('libView', 'grid'); render(); } },
        { label: t('lib.viewList'), icon: 'list', on: view === 'list', fn: () => { WF.prefs.set('libView', 'list'); render(); } }]), { align: 'right' });
  }
  function toggleSel(it) {
    const k = S().keyOf(it);
    if (st.sel.has(k)) st.sel.delete(k); else st.sel.add(k);
    // yalnız ilgili öğenin görünümünü güncelle (tüm sayfayı yeniden çizme)
    root.querySelectorAll(`[data-key="${k}"]`).forEach((el) => el.classList.toggle('is-selected', st.sel.has(k)));
    renderSelbar();
  }
  function selbarHandlers() {
    document.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-b]'); if (!b || !selbar || !selbar.contains(b)) return;
      const items = selectedItems();
      if (b.dataset.b === 'cancel') { st.selecting = false; st.sel.clear(); render(); }
      if (b.dataset.b === 'move') {
        const kinds = ['watching', 'planned', 'completed', 'paused', 'dropped'];
        WF.ui.menu(b, [{ header: t('detail.moveTo') }].concat(kinds.map((k) => ({ label: t('kind.' + k), dot: S().kindColor(k), fn: async () => {
          const snaps = items.map((it) => [it, S().snapshot(it)]);
          items.forEach((it) => { const name = S().lists(it.type).find((l) => l.kind === k); if (name) S().setStatus(it, name.name); });
          WF.ui.undoToast(t('toast.bulkMoved', { n: items.length, list: t('kind.' + k) }), () => snaps.forEach(([it, sn]) => S().restore(it, sn)));
          st.sel.clear(); render();
        } }))));
      }
      if (b.dataset.b === 'remove') {
        const ok = await WF.ui.confirm({ title: t('confirm.removeTitle'), message: t('confirm.bulkRemove', { n: items.length }), confirm: t('act.remove'), danger: true });
        if (!ok) return;
        const r = await S().bulkRemove(items);
        WF.ui.undoToast(t('toast.bulkRemoved', { n: items.length }), r.undo);
        st.sel.clear(); st.selecting = false; render();
      }
    });
  }

  function leave() { st.selecting = false; st.sel.clear(); if (selbar) selbar.innerHTML = ''; }
  function setParams(p) {
    if (!p) return;
    if (p.kind) {
      st.type = 'all';
      const chip = statusChips().find((c) => c.kind === p.kind);
      st.status = chip ? chip.name : 'all';
      st.quick = null;
    }
    if (p.status) { st.type = 'all'; st.status = p.status; st.quick = null; }
    if (p.quick) { st.type = 'all'; st.status = 'all'; st.quick = p.quick; }
    if (p.type) st.type = p.type;
    if (p.q != null) st.q = p.q;
  }
  function focusFilter() { const i = root && root.querySelector('[data-l="q"]'); if (i) { i.focus(); i.select(); return true; } return false; }

  WF.views.library = { mount: mountView, render, leave, setParams, focusFilter };
})();
