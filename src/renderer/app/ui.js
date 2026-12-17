/* Watchflow — ortak arayüz parçaları: toast, modal, menü, poster kartı, yıldız, halka */
(function () {
  'use strict';
  const { html, raw, esc, $, icon: _i } = Object.assign({}, WF, { icon: WF.icon });
  const ic = WF.icon;
  const store = () => WF.store;

  /* ---------- Esc yığını: en üstteki katman önce kapanır ---------- */
  const escStack = [];
  function pushEsc(fn) { escStack.push(fn); return () => { const i = escStack.indexOf(fn); if (i > -1) escStack.splice(i, 1); }; }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && escStack.length) { e.preventDefault(); e.stopPropagation(); escStack[escStack.length - 1](); }
  }, true);

  /* ---------- toast ---------- */
  function toast(msg, opts = {}) {
    const host = $('#toasts');
    if (!host) return;
    const type = opts.type || 'success';
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.setAttribute('role', 'status');
    const glyph = type === 'error' ? 'alert' : type === 'info' ? 'info' : 'check';
    WF.mount(el, html`<span class="ico">${ic(glyph, 18, 2.2)}</span><span class="msg">${msg}</span>${opts.action ? html`<button class="tact" type="button">${opts.action.label}</button>` : ''}`);
    host.appendChild(el);
    while (host.children.length > 3) host.firstElementChild.remove();
    let closed = false;
    const close = () => { if (closed) return; closed = true; el.classList.add('is-out'); setTimeout(() => el.remove(), 260); };
    if (opts.action) {
      el.querySelector('.tact').addEventListener('click', async () => { close(); try { await opts.action.fn(); } catch (e) { console.error(e); } });
    }
    const ms = opts.duration != null ? opts.duration : opts.action ? 7000 : 3600;
    if (ms) setTimeout(close, ms);
    return close;
  }
  /** Geri alınabilir eylem bildirimi */
  const undoToast = (msg, undo) => toast(msg, { action: undo ? { label: WF.t('common.undo'), fn: undo } : null });

  /* ---------- modal ---------- */
  function modal({ title, body, foot, wide, onMount, onClose }) {
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    WF.mount(scrim, html`<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${title || ''}">
      <div class="modal-head"><h3>${title}</h3><button class="btn btn-ghost btn-icon btn-sm" data-close aria-label="${WF.t('common.close')}">${ic('x', 18)}</button></div>
      <div class="modal-body">${body}</div>
      ${foot ? html`<div class="modal-foot">${foot}</div>` : ''}</div>`);
    document.body.appendChild(scrim);
    let done = false;
    const off = pushEsc(() => close());
    function close(result) {
      if (done) return; done = true; off();
      scrim.style.transition = 'opacity 160ms'; scrim.style.opacity = '0';
      setTimeout(() => scrim.remove(), 160);
      if (onClose) onClose(result);
    }
    scrim.addEventListener('mousedown', (e) => { if (e.target === scrim) close(); });
    scrim.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
    const api = { el: scrim.firstElementChild, scrim, close };
    if (onMount) onMount(api);
    const focusEl = scrim.querySelector('[autofocus], input, textarea, .btn-primary');
    if (focusEl) setTimeout(() => focusEl.focus(), 30);
    return api;
  }
  function confirm({ title, message, confirm: label, danger }) {
    return new Promise((resolve) => {
      let result = false;
      modal({
        title,
        body: html`<p>${message}</p>`,
        foot: html`<button class="btn" data-close>${WF.t('common.cancel')}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${label || WF.t('common.ok')}</button>`,
        onMount: (m) => { m.scrim.querySelector('[data-ok]').addEventListener('click', () => { result = true; m.close(); }); },
        onClose: () => resolve(result)
      });
    });
  }
  /** Tek satır metin soran küçük modal */
  function prompt({ title, label, value, confirm: ok, placeholder }) {
    return new Promise((resolve) => {
      let result = null;
      modal({
        title,
        body: html`<label class="muted" style="display:block;margin-bottom:8px;font-size:13px">${label || ''}</label><input class="input" data-val value="${value || ''}" placeholder="${placeholder || ''}" autofocus>`,
        foot: html`<button class="btn" data-close>${WF.t('common.cancel')}</button><button class="btn btn-primary" data-ok>${ok || WF.t('common.save')}</button>`,
        onMount: (m) => {
          const inp = m.scrim.querySelector('[data-val]');
          const go = () => { if (inp.value.trim()) { result = inp.value.trim(); m.close(); } };
          m.scrim.querySelector('[data-ok]').addEventListener('click', go);
          inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
          inp.select();
        },
        onClose: () => resolve(result)
      });
    });
  }

  /* ---------- açılır menü ---------- */
  let openMenu = null;
  function closeMenu() { if (openMenu) { openMenu.off(); openMenu.el.remove(); openMenu = null; } }
  /** @param anchor Element | MouseEvent | {x,y} */
  function menu(anchor, entries, opts = {}) {
    closeMenu();
    const el = document.createElement('div');
    el.className = 'menu';
    el.setAttribute('role', 'menu');
    const rows = entries.filter(Boolean).map((en, i) => {
      if (en.sep) return html`<div class="menu-sep"></div>`;
      if (en.header) return html`<div class="menu-label">${en.header}</div>`;
      if (en.grid) return html`<div class="menu-grid">${en.grid.map((g, j) => html`<button type="button" class="menu-gi ${g.on ? 'on' : ''}" data-i="${i}" data-j="${j}" aria-label="${g.label || g.icon}" ${g.on ? WF.raw('aria-pressed="true"') : ''}>${ic(g.icon, 19, 1.8)}</button>`)}</div>`;
      return html`<button type="button" role="menuitem" class="menu-item ${en.on ? 'on' : ''} ${en.danger ? 'danger' : ''}" data-i="${i}">
        ${en.dot ? html`<span class="dot" style="--c:${en.dot}"></span>` : en.icon ? ic(en.icon, 16) : ''}<span>${en.label}</span>${en.on ? html`<span class="tick">${ic('check', 15, 2.4)}</span>` : ''}</button>`;
    });
    WF.mount(el, html`${rows}`);
    document.body.appendChild(el);
    let x, y;
    if (anchor && anchor.getBoundingClientRect) { const r = anchor.getBoundingClientRect(); x = opts.align === 'right' ? r.right : r.left; y = r.bottom + 6; }
    else if (anchor && anchor.clientX != null) { x = anchor.clientX; y = anchor.clientY; }
    else { x = (anchor && anchor.x) || 20; y = (anchor && anchor.y) || 20; }
    const w = el.offsetWidth, h = el.offsetHeight;
    if (opts.align === 'right') x -= w;
    if (x + w > innerWidth - 8) x = innerWidth - w - 8;
    if (y + h > innerHeight - 8) y = Math.max(8, (anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect().top - h - 6 : innerHeight - h - 8));
    el.style.left = Math.max(8, x) + 'px'; el.style.top = Math.max(8, y) + 'px';
    el.addEventListener('click', (e) => {
      const gi = e.target.closest('.menu-gi');
      if (gi) { const g = entries.filter(Boolean)[+gi.dataset.i].grid[+gi.dataset.j]; closeMenu(); if (g && g.fn) g.fn(); return; }
      const b = e.target.closest('.menu-item'); if (!b) return;
      const en = entries.filter(Boolean)[+b.dataset.i];
      closeMenu();
      if (en && en.fn) en.fn();
    });
    const onDown = (e) => { if (!el.contains(e.target)) closeMenu(); };
    const offEsc = pushEsc(closeMenu);
    setTimeout(() => document.addEventListener('mousedown', onDown, true), 0);
    openMenu = { el, off: () => { offEsc(); document.removeEventListener('mousedown', onDown, true); } };
    return el;
  }

  /** Liste ikonu seçici: ikon ızgarası + "varsayılana dön". onPick(null) = varsayılan. */
  function iconPicker(anchor, { current, fallback, title } = {}, onPick) {
    return menu(anchor, [
      { header: title || WF.t('lists.icon') },
      { grid: WF.LIST_ICONS.map((name) => ({ icon: name, on: name === current, fn: () => onPick(name) })) },
      current && current !== fallback ? { sep: true } : null,
      current && current !== fallback ? { label: WF.t('lists.iconReset'), icon: fallback, fn: () => onPick(null) } : null
    ], { align: 'left' });
  }

  /* ---------- yarım bırakılan bölüm ---------- */
  /** "Yarım kaldı" ya da "23. dakikada kaldın" */
  const halfLabel = (p) => (p && p.min ? WF.t('half.atMin', { m: p.min }) : WF.t('half.label'));
  /** Bölüm için yarım menüsü: izledim / yarım bıraktım / dakikayı yaz / yarımı kaldır */
  function halfMenu(anchor, it, sn, en) {
    const s = store();
    const cur = s.partialOf(it, sn, en);
    const ep = epShort(sn, en);
    const watched = (it.watchedEpisodes || []).includes(s.epKey(sn, en));
    const setHalf = (min) => { const r = s.setPartial(it, sn, en, min); undoToast(WF.t('half.toast', { ep, what: halfLabel(min ? { min } : null) }), r.undo); };
    return menu(anchor, [
      { header: ep },
      !watched ? { label: WF.t('act.markNext', { ep }), icon: 'check', fn: () => { const r = s.setEpisode(it, sn, en, true); undoToast(WF.t('toast.marked', { title: it.title, ep }), r.undo); if (r.completed) promptRate(it); } } : null,
      !watched ? { label: WF.t('half.mark'), icon: 'pause', on: !!cur && !cur.min, fn: () => setHalf(null) } : null,
      !watched ? { label: cur && cur.min ? WF.t('half.editMin', { m: cur.min }) : WF.t('half.withMin'), icon: 'clock', fn: async () => {
        const v = await prompt({ title: WF.t('half.minTitle', { ep }), label: WF.t('half.minLabel'), value: cur && cur.min ? String(cur.min) : '', placeholder: '23' });
        const m = parseInt(String(v || '').replace(/[^0-9]/g, ''), 10);
        if (m > 0 && m < 1000) setHalf(m);
      } } : null,
      cur ? { sep: true } : null,
      cur ? { label: WF.t('half.clear'), icon: 'x', fn: () => { const r = s.setPartial(it, sn, en, false); undoToast(WF.t('half.cleared', { ep }), r.undo); } } : null
    ]);
  }

  /* ---------- küçük parçalar ---------- */
  function stars(value, { size = 18, interactive = false } = {}) {
    const v = Math.round(value || 0);
    return html`<span class="stars ${interactive ? 'preview' : ''}" data-value="${v}">${[1, 2, 3, 4, 5].map((n) =>
      interactive
        ? html`<button type="button" data-star="${n}" class="${n <= v ? 'on' : ''}" aria-label="${n}">${WF.iconFill('star', size)}</button>`
        : html`<span class="${n <= v ? 'on' : ''}" style="color:${n <= v ? 'var(--accent)' : 'var(--surface-4)'}">${WF.iconFill('star', size)}</span>`)}</span>`;
  }
  function ring(pct, { size = 44, w = 4, color = 'var(--accent)', label } = {}) {
    const r = (size - w) / 2, c = 2 * Math.PI * r;
    return html`<span class="ring" style="--size:${size}px;--w:${w}px;--c:${color}">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle class="bg" cx="${size / 2}" cy="${size / 2}" r="${r}"/><circle class="fg" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - Math.min(1, pct / 100))}"/></svg>
      <b>${label != null ? label : pct + '%'}</b></span>`;
  }
  function stateTag(name) {
    const k = store().kind(name);
    return html`<span class="tag st" style="--c:${store().kindColor(k)}"><i class="dot"></i>${store().statusLabel(name)}</span>`;
  }
  const typeLabel = (t) => WF.t('type.' + t);
  const epShort = (s, e) => WF.t('ep.short', { s, e });
  function empty({ icon: name = 'film', title, text, action }) {
    return html`<div class="empty"><div class="ico">${ic(name, 26)}</div><h3>${title}</h3>${text ? html`<p>${text}</p>` : ''}${action || ''}</div>`;
  }

  /* ---------- poster kartı ---------- */
  const ghosts = new Map();
  /** Kütüphanede olmayan bir girdiyi kart olarak göstermek için kaydet */
  function ghostKey(entry) { const k = `${entry.type}:${entry.id}`; ghosts.set(k, entry); return k; }
  const resolve = (key) => {
    const [type, ...rest] = String(key).split(':');
    const id = rest.join(':');
    return { type, id, item: store().find(type, id), ghost: ghosts.get(key) };
  };

  function poster(it, o = {}) {
    const s = store();
    const key = s.keyOf(it);
    const inLib = !o.ghost;
    const k = inLib ? s.kindOfItem(it) : null;
    const p = inLib ? s.progress(it) : null;
    const series = s.isSeries(it);
    const next = inLib && series && p.next && k !== 'completed' ? p.next : null;
    const showProg = inLib && series && p.hasData && p.watched > 0 && !p.done;
    const rate = it.userRating ? { v: it.userRating, mine: true } : it.rating ? { v: Number(it.rating).toFixed(1), mine: false } : null;
    const meta = [it.year, o.metaExtra || typeLabel(it.type)].filter(Boolean).join(' · ');
    const canTick = inLib && ((series && next) || (!series && k !== 'completed'));
    const unaired = next && !s.aired(it, next.season, next.episode);
    const ctaLabel = series && next ? epShort(next.season, next.episode) : WF.t('act.markWatched');
    return html`<article class="pc ${o.ghost ? 'ghost' : ''} ${k === 'completed' ? 'is-done' : ''}" data-key="${key}" data-act="open" tabindex="0" role="button" aria-label="${it.title}" ${o.ghost ? raw('data-ghost="1"') : ''}>
      <div class="pc-art">
        ${WF.img(it.imageUrl, '')}
        <span class="pc-check">${ic('check', 14, 3)}</span>
        ${next && p.watched > 0 ? html`<span class="pc-next" title="${WF.t('detail.nextEp')}">${epShort(next.season, next.episode)}</span>` : ''}
        ${showProg ? html`<span class="pc-prog" title="${p.watched}/${p.total}"><i style="--p:${p.pct}%"></i></span>` : ''}
        <div class="pc-hover">
          ${o.ghost
            ? html`<button class="pc-cta" data-act="add-ghost">${ic('plus', 15, 2.6)}<span>${WF.t('common.add')}</span></button>`
            : html`${canTick ? html`<button class="pc-cta" data-act="${series ? 'next' : 'done'}" ${unaired ? raw('disabled') : ''} title="${series ? WF.t('act.markNext', { ep: ctaLabel }) : WF.t('act.markWatched')}">${ic('check', 15, 2.8)}<span>${ctaLabel}</span></button>` : html`<span class="grow"></span>`}
            <button class="pc-more" data-act="more" title="${WF.t('common.more')}" aria-label="${WF.t('common.more')}">${ic('more', 16)}</button>`}
        </div>
      </div>
      <div class="pc-body">
        <h4 class="pc-title clamp-2" title="${it.title}">${it.title}</h4>
        <p class="pc-meta"><span class="truncate">${meta}</span>${rate ? html`<span class="pc-rate ${rate.mine ? 'mine' : ''}" title="${rate.mine ? WF.t('detail.myRating') : WF.t('detail.platformRating')}">${WF.iconFill('star', 10)}${rate.v}</span>` : ''}</p>
      </div>
    </article>`;
  }

  /* ---------- kaydırıcı (Netflix tarzı tek satır; kaydırma çubuğu yok, oklarla sayfa sayfa) ---------- */
  /**
   * @param items  kart dizisi (html)
   * @param o { w: kart genişliği px, id: yeniden çizimde konumu korumak için kimlik, cls }
   */
  function rail(items, o = {}) {
    return html`<div class="rail ${o.cls || ''}" style="--pc-w:${o.w || 160}px" ${o.id ? raw(`data-rail-id="${esc(o.id)}"`) : ''}>
      <button class="rail-btn prev" data-rail="-1" tabindex="-1" aria-label="${WF.t('common.back')}">${ic('left', 22, 2.2)}</button>
      <div class="rail-track">${items}</div>
      <button class="rail-btn next" data-rail="1" tabindex="-1" aria-label="${WF.t('common.next')}">${ic('right', 22, 2.2)}</button>
    </div>`;
  }
  /* Ok düğmelerinin görünürlüğü (can-prev / can-next). Önce tüm ölçümler okunur, sonra sınıflar yazılır:
     okuma-yazma sırayla karışırsa her ray tüm sayfanın yerleşimini yeniden hesaplatır (eskiden kare başına ~50 ms).
     Gizli görünümlerdeki raylar ölçülmez; görünüm açılınca çizim zaten yeniden tetikler. */
  function syncRails(list) {
    const rs = [];
    // content-visibility ile ertelenmiş bölümdeki ray ölçülürse tarayıcı onu zorla yerleştirir; görünür olunca ölçülür.
    list.forEach((r) => { if (r.isConnected && !r.closest('[hidden]') && r.checkVisibility({ contentVisibilityAuto: true })) rs.push(r); });
    const m = rs.map((r) => { const tr = r.querySelector('.rail-track'); return tr ? [tr.scrollLeft, tr.scrollWidth - tr.clientWidth] : null; });
    rs.forEach((r, i) => {
      if (!m[i]) return;
      r.classList.toggle('can-prev', m[i][0] > 2);
      r.classList.toggle('can-next', m[i][0] < m[i][1] - 2);
    });
  }
  const syncRail = (r) => { if (r) syncRails([r]); };
  let railRaf = 0, railAll = false;
  const railPending = new Set();
  /** rails verilmezse tüm raylar (pencere boyutu değişti), verilirse yalnız onlar bir sonraki karede ölçülür. */
  const syncSoon = (rails) => {
    if (rails) rails.forEach((r) => railPending.add(r)); else railAll = true;
    if (railRaf) return;
    railRaf = requestAnimationFrame(() => {
      railRaf = 0;
      const list = railAll ? document.querySelectorAll('.rail') : [...railPending];
      railAll = false; railPending.clear();
      syncRails(list);
    });
  };
  /** Yalnız rayların eklendiği ya da içinin değiştiği DOM değişiklikleri ilgilendirir (ipucu, toast, hover değil). */
  const railsTouched = (muts) => {
    const rs = new Set();
    for (const mu of muts) {
      const t = mu.target;
      const own = t.nodeType === 1 && t.closest('.rail');
      if (own) rs.add(own);
      for (const n of mu.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.classList.contains('rail')) rs.add(n);
        else if (n.firstElementChild) n.querySelectorAll('.rail').forEach((x) => rs.add(x));
      }
    }
    if (rs.size) syncSoon(rs);
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rail]'); if (!b) return;
    e.stopPropagation();
    const r = b.closest('.rail'); const tr = r.querySelector('.rail-track');
    const card = tr.firstElementChild ? tr.firstElementChild.getBoundingClientRect().width : 160;
    const step = Math.max(card, Math.floor((tr.clientWidth - card * 0.5) / card) * (card + 16));
    tr.scrollBy({ left: +b.dataset.rail * step, behavior: 'smooth' });
  }, true);
  document.addEventListener('scroll', (e) => {
    if (!(e.target.classList && e.target.classList.contains('rail-track'))) return;
    const r = e.target.parentElement;
    if (r.dataset.railId) WF.railPos.set(r.dataset.railId, e.target.scrollLeft); // yeniden çizimde konum korunsun
    syncRail(r);
  }, true);
  // klavyeyle odaklanan kart görünür alana kaysın
  document.addEventListener('focusin', (e) => { const tr = e.target.closest && e.target.closest('.rail-track'); if (tr && e.target.parentElement === tr) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); });
  window.addEventListener('resize', () => syncSoon());
  // Ertelenmiş bölüm görünür oldu: oklarını ölç; çizim o sırada görünmezken yapıldıysa (tepsiden dönüş)
  // kaydırma konumu uygulanamamış olabilir, kayıttan geri yükle.
  document.addEventListener('contentvisibilityautostatechange', (e) => {
    if (e.skipped) return;
    const rails = e.target.querySelectorAll('.rail');
    rails.forEach((r) => {
      const v = r.dataset.railId && WF.railPos.get(r.dataset.railId);
      const tr = v && r.querySelector('.rail-track');
      if (tr && tr.scrollLeft !== v) tr.scrollLeft = v;
    });
    syncSoon(rails);
  }, true);
  new MutationObserver(railsTouched).observe(document.documentElement, { childList: true, subtree: true });

  /** Karttaki "⋯" menüsü ve ortak eylemler (tüm görünümlerde aynı) */
  function itemMenu(anchor, it) {
    const s = store();
    const entries = [{ header: WF.t('detail.moveTo') }].concat(
      s.lists(it.type).map((l) => ({ label: l.label, dot: s.kindColor(l.kind), on: l.name === it.status, fn: () => changeStatus(it, l.name) })),
      [{ sep: true },
        { label: WF.t('act.openDetail'), icon: 'eye', fn: () => WF.detail.open(it.type, it.id) },
        { label: WF.t('act.remove'), icon: 'trash', danger: true, fn: () => removeItem(it) }]);
    menu(anchor, entries);
  }
  function changeStatus(it, name) {
    const r = store().setStatus(it, name);
    if (r) undoToast(WF.t('toast.movedTo', { title: it.title, list: store().statusLabel(name) }), r.undo);
  }
  async function removeItem(it) {
    const ok = await confirm({ title: WF.t('confirm.removeTitle'), message: WF.t('confirm.removeText', { title: it.title }), confirm: WF.t('act.remove'), danger: true });
    if (!ok) return;
    const r = await store().remove(it);
    undoToast(WF.t('toast.removed', { title: it.title }), r.undo);
    if (WF.detail) WF.detail.closeIf(it);
  }
  function tickNext(it) {
    const r = store().markNext(it);
    if (!r) return;
    const msg = r.completed ? WF.t('toast.finished', { title: it.title }) : WF.t('toast.marked', { title: it.title, ep: epShort(r.season, r.episode) });
    undoToast(msg, r.undo);
    if (r.completed) promptRate(it);
  }
  function tickDone(it) {
    const r = store().markComplete(it);
    if (!r) return;
    undoToast(WF.t('toast.finished', { title: it.title }), r.undo);
    promptRate(it);
  }
  /** Bitirince hafif bir puan davetiyesi */
  function promptRate(it) {
    if (it.userRating) return;
    setTimeout(() => {
      toast(WF.t('toast.rateIt', { title: it.title }), { type: 'info', duration: 6000, action: { label: WF.t('detail.rate'), fn: () => WF.detail.open(it.type, it.id, { focusRating: true }) } });
    }, 900);
  }
  async function addEntry(entry, listName, btn) {
    if (btn) btn.classList.add('is-busy');
    try {
      const it = await store().add(entry, listName);
      undoToast(WF.t('toast.added', { title: entry.title, list: store().statusLabel(it ? it.status : listName || '') }), async () => { if (it) { await store().remove(it); } });
      return it;
    } catch (e) {
      toast(WF.t('err.add'), { type: 'error' });
    } finally { if (btn) btn.classList.remove('is-busy'); }
  }

  /** Kart eylemlerini tek yerden yönet (her görünüm kökte bir kez çağırır) */
  function bindCards(root, { onOpen } = {}) {
    root.addEventListener('click', (e) => {
      const card = e.target.closest('.pc'); if (!card || !root.contains(card)) return;
      const actEl = e.target.closest('[data-act]');
      const act = actEl ? actEl.dataset.act : 'open';
      const { type, id, item, ghost } = resolve(card.dataset.key);
      if (act === 'open') {
        if (root.dataset.selecting === '1' && item) { WF.bus.emit('select:toggle', item); return; }
        if (item) return onOpen ? onOpen(item) : WF.detail.open(type, id);
        if (ghost) return WF.detail.open(type, id, { preview: ghost });
        return;
      }
      e.stopPropagation();
      if (act === 'next' && item) tickNext(item);
      else if (act === 'done' && item) tickDone(item);
      else if (act === 'more' && item) itemMenu(actEl, item);
      else if (act === 'add-ghost' && ghost) addEntry(ghost, null, actEl);
    });
    root.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('pc')) { e.preventDefault(); e.target.click(); }
    });
  }

  WF.ui = { rail, pushEsc, toast, undoToast, modal, confirm, prompt, menu, closeMenu, iconPicker, halfLabel, halfMenu, stars, ring, stateTag, typeLabel, epShort, empty, poster, ghostKey, resolve, itemMenu, changeStatus, removeItem, tickNext, tickDone, addEntry, bindCards, promptRate };
})();
