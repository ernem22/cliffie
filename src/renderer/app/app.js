/* Watchflow — kabuk: gezinme, kısayollar, banner'lar, açılış */
(function () {
  'use strict';
  const { html, mount, icon: ic, $ } = Object.assign({}, WF, { icon: WF.icon });
  const S = () => WF.store;
  const t = (...a) => WF.t(...a);

  const NAV = [
    { id: 'home', icon: 'home' },
    { id: 'journal', icon: 'book' },
    { id: 'library', icon: 'shelf' },
    { id: 'links', icon: 'network' },
    { id: 'calendar', icon: 'calendar' },
    { id: 'stats', icon: 'stats' }
  ];
  const VIEWS = NAV.map((n) => n.id).concat('settings');
  let current = null;
  const roots = {};
  const mounted = new Set();

  /* ---------- kabuk iskeleti ---------- */
  function buildShell() {
    const app = $('#app');
    mount(app, html`
      <aside class="sidebar" aria-label="Cliffie">
        <button class="brand" data-nav="home" aria-label="Cliffie">${ic('logo', 26, 2.6)}<span class="tip">Cliffie</span></button>
        <nav class="nav" id="nav" aria-label="${t('nav.main')}"></nav>
        <div class="side-sep" role="separator"></div>
        <div class="side-lists" id="sideLists" aria-label="${t('nav.lists')}"></div>
        <div class="side-foot"><div id="profSlot"></div><button class="nav-item" data-nav="settings" aria-label="${t('nav.settings')}">${ic('gear', 20, 1.8)}<span class="tip">${t('nav.settings')}<small id="ver"></small></span></button></div>
      </aside>
      <div class="main">
        <header class="titlebar">
          <button class="cmd-trigger" data-sh="add" aria-label="${t('pal.title')}">${ic('search', 17, 2)}<span>${t('pal.trigger')}</span><kbd class="kbd">Ctrl K</kbd></button>
          <span class="spacer"></span>
          <div class="prof-top" id="profTop"></div>
          <div class="win-controls">
            <button class="win-btn" data-win="min" aria-label="${t('win.min')}">${ic('win_min', 16, 1.6)}</button>
            <button class="win-btn" data-win="max" aria-label="${t('win.max')}"><span class="i-max">${ic('win_max', 16, 1.6)}</span><span class="i-restore">${ic('win_res', 16, 1.6)}</span></button>
            <button class="win-btn close" data-win="close" aria-label="${t('win.close')}">${ic('x', 17, 1.7)}</button>
          </div>
        </header>
        <main class="view" id="view"><div id="banners"></div></main>
      </div>`);
    const view = $('#view');
    VIEWS.forEach((id) => {
      const r = document.createElement('section');
      r.className = 'view-inner'; r.dataset.view = id; r.hidden = true;
      view.appendChild(r); roots[id] = r;
    });
  }

  const SOFT = { soft: true };
  function renderNav() {
    const nav = $('#nav'); if (!nav) return;
    const s = S();
    const sugN = WF.rel ? WF.rel.suggestions({ limit: 99 }).length : 0;
    mount(nav, html`${NAV.map((n, i) => html`<button class="nav-item ${current === n.id ? 'is-active' : ''}" data-nav="${n.id}" ${current === n.id ? raw('aria-current="page"') : ''} aria-label="${t('nav.' + n.id)}">${ic(n.icon, 20, 1.8)}
      <span class="tip">${t('nav.' + n.id)}${n.id === 'library' && s.items().length ? html`<small class="num">${s.items().length}</small>` : ''}${n.id === 'links' && sugN ? html`<small>${t('home.missed')}</small>` : ''}<kbd class="kbd">Ctrl ${i + 1}</kbd></span>
      ${n.id === 'links' && sugN ? html`<span class="nav-dot"></span>` : ''}</button>`)}`, SOFT);
    const sl = $('#sideLists');
    sideGroups = s.sideLists();
    mount(sl, html`${sideGroups.map((g, i) => html`<button class="side-list" data-sl="${i}" style="--c:${s.kindColor(g.kind)}" aria-label="${g.label} · ${g.count}">${ic(g.icon, 19, 1.8)}<span class="tip">${g.label}<small class="num">${g.count}</small></span></button>`)}`, SOFT);
    const settingsBtn = document.querySelector('.side-foot .nav-item');
    if (settingsBtn) settingsBtn.classList.toggle('is-active', current === 'settings');
  }
  const raw = WF.raw;
  let sideGroups = [];
  const openSideList = (g) => go('library', g.key.startsWith('kind:') ? { kind: g.kind } : { status: g.names[0] });
  /** Sağ tık / Shift+F10: listenin ikonunu değiştir */
  function pickSideIcon(btn) {
    const g = sideGroups[+btn.dataset.sl]; if (!g) return;
    const r = btn.getBoundingClientRect();
    const fallback = S().KIND_ICON[g.kind] || 'list';
    WF.ui.iconPicker({ x: r.right + 10, y: r.top }, { current: g.icon, fallback, title: g.label }, async (icon) => {
      try { await S().setListIcon(g.names, icon); renderNav(); } catch (_) { WF.ui.toast(t('err.generic'), { type: 'error' }); }
    });
  }
  /* Liste rayı kaydırılabilir (çok liste olunca); ipucu kırpılmasın diye sabit konumlanır, yeri üzerine gelince hesaplanır. */
  function placeSideTip(e) {
    const b = e.target.closest && e.target.closest('.side-list'); if (!b) return;
    const r = b.getBoundingClientRect();
    b.style.setProperty('--tip-x', (r.right + 12) + 'px');
    b.style.setProperty('--tip-y', (r.top + r.height / 2) + 'px');
  }

  /* ---------- yönlendirici ---------- */
  function go(id, params) {
    if (!roots[id]) id = 'home';
    if (current && current !== id && WF.views[current] && WF.views[current].leave) WF.views[current].leave();
    // Ayrılınan görünüm DOM'dan çıkarılır: gizli görünümler (kütüphane ~10 bin, ilişkiler ~5 bin düğüm) her stil,
    // yerleşim ve isabet testine yük bindiriyordu. Her görünüm render()'da kökünü baştan kurar.
    if (current && current !== id && roots[current]) WF.unmount(roots[current]);
    Object.entries(roots).forEach(([k, r]) => { r.hidden = k !== id; });
    const first = !mounted.has(id);
    if (first) { WF.views[id].mount(roots[id]); mounted.add(id); }
    current = id;
    if (params && WF.views[id].setParams) WF.views[id].setParams(params);
    if (id === 'calendar' && !params) WF.views.calendar.resetWeek();
    WF.views[id].render();
    $('#view').scrollTop = 0;
    renderNav();
  }
  let rafId = 0;
  function scheduleRender(soft) {
    if (soft !== true) { clearTimeout(softT); softT = 0; softSince = 0; }
    if (rafId || WF.inBackground) return; // arka planda çizilmez; dönüşte zaten tam çizim yapılır
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      WF.softRender = soft === true;
      try { renderNow(); } finally { WF.softRender = false; }
    });
  }
  /* Arka plan yazımları (yayın tazeleme, ilişki taraması) tek tek değil, toplu çizilir:
     tarama sürerken bitişi beklenir (en geç 45 sn'de bir ara çizim), yoksa 600 ms sonra.
     Yumuşak çizimde içeriği değişmeyen bölümlere dokunulmaz. */
  let softT = 0, softSince = 0;
  const SOFT_MAX = 45000;
  const bgBusy = () => !!((WF.air && WF.air.state && WF.air.state.running) || (WF.rel && WF.rel.scan && WF.rel.scan.running));
  function softRender() {
    const now = Date.now();
    if (!softSince) softSince = now;
    clearTimeout(softT);
    softT = setTimeout(flushSoft, bgBusy() ? Math.max(0, SOFT_MAX - (now - softSince)) : 600);
  }
  function flushSoft() {
    if (!softSince) return;
    clearTimeout(softT); softT = 0; softSince = 0;
    scheduleRender(true);
  }
  function renderNow() {
    {
      if (current && WF.views[current]) {
        const v = $('#view'); const top = v.scrollTop;
        const keep = document.activeElement;
        WF.views[current].render();
        v.scrollTop = top;
        if (keep && keep.dataset && keep.dataset.l === 'q') { const i = roots[current].querySelector('[data-l="q"]'); if (i) { i.focus(); const l = i.value.length; i.setSelectionRange(l, l); } }
      }
      renderNav();
    }
  }

  /* ---------- banner'lar ---------- */
  async function checkBanners() {
    const host = $('#banners'); const items = [];
    try {
      const a = window.watchflowAPI;
      let noAccess;
      if (a.getTmdbAccess) noAccess = (await a.getTmdbAccess()).mode === 'none';
      else { const keys = await a.getApiKeys(); noAccess = !keys || !keys.TMDB_API_KEY; }
      // Web'de anahtar yerine sunucuya bağlanmak beklenir (vekil + eşitleme)
      const webConnect = noAccess && a.getSyncConfig && !a.getSyncConfig().urlEditable;
      if (noAccess) items.push(html`<div class="banner" data-b="key">${ic('alert', 18, 2)}<span class="grow">${webConnect ? t('banner.connect') : t('banner.noKey')}</span><button class="btn btn-sm" data-nav="settings">${webConnect ? t('banner.connectBtn') : t('banner.openSettings')}</button><button class="btn btn-ghost btn-sm btn-icon" data-b-dismiss="key" aria-label="${t('common.close')}">${ic('x', 15, 2.4)}</button></div>`);
    } catch (_) { /* anahtar sorgulanamıyorsa sessiz */ }
    try {
      const last = await window.watchflowAPI.getLastBackupDate();
      const days = last ? Math.floor((Date.now() - new Date(last)) / 86400000) : null;
      const dismissed = sessionStorage.getItem('wf.dismiss.backup');
      if (!dismissed && S().items().length > 5 && (last === null || days > 30)) {
        items.push(html`<div class="banner" data-b="backup">${ic('cloud', 18, 2)}<span class="grow">${last ? t('banner.backupStale', { n: days }) : t('banner.backupNever')}</span><button class="btn btn-sm" data-sh="export">${t('settings.export')}</button><button class="btn btn-ghost btn-sm btn-icon" data-b-dismiss="backup" aria-label="${t('common.close')}">${ic('x', 15, 2.4)}</button></div>`);
      }
    } catch (_) { /* yedek bilgisi yoksa sessiz */ }
    const dk = sessionStorage.getItem('wf.dismiss.key');
    mount(host, html`${items.filter((x) => !(dk && x.s.includes('data-b="key"')))}`);
  }

  /* ---------- olaylar ---------- */
  function bindGlobal() {
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-reload]')) { location.reload(); return; }
      const nav = e.target.closest('[data-nav]'); if (nav) { go(nav.dataset.nav); return; }
      const sh = e.target.closest('[data-sh]');
      if (sh) { if (sh.dataset.sh === 'add') WF.palette.open(); if (sh.dataset.sh === 'export') { go('settings'); setTimeout(() => document.querySelector('[data-s="export"]') && document.querySelector('[data-s="export"]').click(), 120); } return; }
      const sl = e.target.closest('[data-sl]'); if (sl) { const g = sideGroups[+sl.dataset.sl]; if (g) openSideList(g); return; }
      const dis = e.target.closest('[data-b-dismiss]'); if (dis) { sessionStorage.setItem('wf.dismiss.' + dis.dataset.bDismiss, '1'); const b = dis.closest('.banner'); if (b) b.remove(); return; }
      const w = e.target.closest('[data-win]');
      if (w) { const a = window.watchflowAPI; if (w.dataset.win === 'min') a.minimizeWindow(); else if (w.dataset.win === 'max') a.maximizeWindow(); else a.closeWindow(); }
    });
    document.addEventListener('keydown', (e) => {
      if (document.body.classList.contains('is-setup')) return;
      const typing = e.target.matches && e.target.matches('input, textarea, select, [contenteditable]');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); WF.palette.open(); return; }
      if (!typing && e.key === '/' && !e.ctrlKey) { e.preventDefault(); WF.palette.open(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && current === 'library') { e.preventDefault(); WF.views.library.focusFilter(); return; }
      if ((e.ctrlKey || e.metaKey) && /^[1-7]$/.test(e.key)) { e.preventDefault(); go(VIEWS[+e.key - 1]); return; }
      if (e.target.matches && e.target.matches('.side-list') && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) { e.preventDefault(); pickSideIcon(e.target); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); WF.journal.write(); }
    });
    document.addEventListener('contextmenu', (e) => { const b = e.target.closest('.side-list'); if (b) { e.preventDefault(); pickSideIcon(b); } });
    const sideEl = $('#sideLists');
    sideEl.addEventListener('pointerover', placeSideTip);
    sideEl.addEventListener('focusin', placeSideTip);
    try { window.watchflowAPI.onWindowMaximizeChange((m) => document.body.classList.toggle('is-maximized', !!m)); } catch (_) { /* tarayıcıda yok */ }
    WF.bus.on('store:change', (e) => (e && e.meta ? softRender() : scheduleRender()));
    WF.bus.on('rel:update', softRender);
    WF.bus.on('rel:done', () => { softRender(); flushSoft(); });
    WF.bus.on('air:done', flushSoft);
    WF.bus.on('lang', () => location.reload());
    WF.bus.on('apikey:changed', checkBanners);
    WF.bus.on('backup:done', checkBanners);
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (WF.prefs.get('theme') === 'system') WF.applyTheme(); });
    WF.bus.on('pref:density', () => scheduleRender());
    bindBackgroundSync();
    bindBackgroundMode();
  }

  /* ---------- arka plan (Tauri: tepsiye inince / küçültülünce) ----------
     Görünümlerin DOM'u boşaltılır: yüzlerce poster çözülmüş halde bellekte durmasın. Store, mini köprüsü,
     eşitleme ve yayın denetimi çalışmayı sürdürür; arada gelen değişiklikler yalnız dönüşte çizilir.
     Her görünümün render()'ı kökünü baştan kurduğu için boşaltmak güvenlidir. */
  function bindBackgroundMode() {
    const T = window.__TAURI__;
    if (!T || !T.event) return;
    let top = 0;
    T.event.listen('app:background', (e) => setBackground(!!e.payload));
    function setBackground(bg) {
      if (bg === !!WF.inBackground) return;
      const v = $('#view');
      WF.inBackground = bg;
      if (bg) {
        top = v.scrollTop;
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        clearTimeout(softT); softT = 0; softSince = 0;
        Object.values(roots).forEach((r) => WF.unmount(r));
      } else {
        renderNow();
        v.scrollTop = top;
      }
    }
  }

  /* ---------- arka plan eşitlemesi: odaklanınca ve görünürken (tepside de) 5 dakikada bir ---------- */
  function bindBackgroundSync() {
    const a = window.watchflowAPI;
    if (!a || !a.getSyncConfig || !a.syncNow) return;
    let last = Date.now();
    let running = false;
    const tick = async (minGapMs) => {
      if (running || (document.hidden && !WF.inBackground) || document.body.classList.contains('is-setup')) return;
      if (!a.getSyncConfig().connected || Date.now() - last < minGapMs) return;
      running = true; last = Date.now();
      // değişiklik varsa watchflow:remote-change olayı store'u yeniden okutur
      try { await a.syncNow(); } catch (_) { /* çevrimdışı: sonra yeniden denenir */ } finally { running = false; }
    };
    document.addEventListener('visibilitychange', () => tick(30000));
    window.addEventListener('focus', () => tick(30000));
    setInterval(() => tick(5 * 60000), 60000);
  }
  function bindShellEvents() {
    api_version();
  }
  async function api_version() {
    try { const v = await window.watchflowAPI.getAppVersion(); const el = $('#ver'); if (el && v) el.textContent = 'v' + v; } catch (_) { /* sürüm yok */ }
  }

  /* ---------- açılış ---------- */
  async function boot() {
    WF.applyTheme();
    let lang = 'tr';
    try { lang = window.watchflowAPI.getLanguage() || 'tr'; } catch (_) { lang = 'tr'; }
    WF.lang = WF.dict[lang] ? lang : 'tr';
    document.documentElement.lang = WF.lang;
    buildShell();
    bindGlobal();
    bindShellEvents();
    $('#view').insertAdjacentHTML('afterbegin', '');
    // İlk açılış kurulumu (yalnız destekleyen platformlarda, bir kez)
    try { if (WF.setup && await WF.setup.needed()) await WF.setup.run(); } catch (e) { console.error(e); }
    try {
      await S().load();
    } catch (e) {
      console.error(e);
      mount($('#view'), html`<div class="view-inner">${WF.ui.empty({ icon: 'alert', title: t('err.loadTitle'), text: t('err.loadText') + ' ' + (e.message || ''), action: html`<button class="btn btn-primary" data-reload style="margin-top:8px">${t('common.retry')}</button>` })}</div>`);
      return;
    }
    WF.rel.seedLegacy();
    go('home');
    checkBanners();
    // arka planda ilişkileri tara (yalnız boşta; API'yi yormayacak aralıkla)
    setTimeout(() => { if (WF.prefs.get('autoScan') && WF.rel.todoCount()) WF.rel.scanLibrary(); }, 6000);
    // yeni sezon/bölüm denetimi (arka planda, API sınırlarına saygılı)
    WF.air.start();
    WF.profiles.render();
    WF.profiles.pull();
  }

  WF.nav = { go, current: () => current };
  WF.boot = boot;
})();
