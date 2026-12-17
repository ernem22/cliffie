/* Watchflow — Ayarlar: görünüm, listeler, veri/yedek, API, bağlantı taraması, kısayollar */
(function () {
  'use strict';
  const { html, mount, icon: ic } = Object.assign({}, WF, { icon: WF.icon });
  const S = () => WF.store;
  const t = (...a) => WF.t(...a);
  const api = () => window.watchflowAPI;
  let root = null;
  let listType = 'movie';
  let lastBackup;      // undefined = henüz sorulmadı, null = hiç yok
  let appVersion = '';
  let apiKey = '';
  let showKey = false;

  const ACCENTS = [['tungsten', '#dc9415'], ['sky', '#4c8df6'], ['jade', '#3fae78'], ['orchid', '#b583ff'], ['rose', '#ff5f8a']];

  let tmdbMode = 'none';
  let syncBusy = '';      // '' | 'connect' | 'sync'

  async function loadMeta() {
    try { lastBackup = await api().getLastBackupDate(); } catch (_) { lastBackup = null; }
    try { appVersion = await api().getAppVersion(); } catch (_) { appVersion = ''; }
    try { const k = await api().getApiKeys(); apiKey = (k && k.TMDB_API_KEY) || ''; } catch (_) { apiKey = ''; }
    try { tmdbMode = api().getTmdbAccess ? (await api().getTmdbAccess()).mode : 'none'; } catch (_) { tmdbMode = 'none'; }
    if (root && !root.hidden) render();
  }

  /* ---------- eşitleme ---------- */
  const syncCfg = () => (api().getSyncConfig ? api().getSyncConfig() : { supported: false });
  const hostOf = (u) => { try { return new URL(u).host; } catch (_) { return u; } };

  function airBlock() {
    if (!WF.air) return '';
    const st = WF.air.state;
    const last = WF.air.lastCheck();
    return html`<section class="card set">
      <h3>${t('air.title')}</h3>
      <p class="faint" style="margin:-4px 0 14px">${t('air.desc')}</p>
      <div class="set-row"><div><b>${st.running ? t('air.checking', { done: st.done, total: st.total }) : last ? t('air.last', { ago: WF.date.ago(last) }) : t('air.never')}</b></div>
        <button class="btn" data-s="aircheck" ${st.running ? 'disabled' : ''}>${ic('refresh', 15, 2.2)}${t('air.check')}</button></div>
    </section>`;
  }

  function syncBlock() {
    const c = syncCfg();
    if (!c.supported) return '';
    const st = c.state || {};
    const web = !c.urlEditable;
    if (c.connected) {
      const authErr = st.lastErrorStatus === 401;
      return html`<section class="card set sync-card">
        <h3>${t('sync.title')}</h3>
        <div class="sync-status is-on"><span class="sync-dot"></span><div><b>${t('sync.on', { host: hostOf(c.url) })}</b>
          <span class="faint">${st.lastSyncedAt ? t('sync.last', { ago: WF.date.ago(new Date(st.lastSyncedAt).getTime()).toLocaleLowerCase(WF.date.locale()) }) : t('sync.never')}</span></div></div>
        ${authErr ? html`<div class="note warn">${ic('alert', 16, 2.2)}<span>${t('sync.errAuth')}</span></div>`
          : st.lastError ? html`<div class="note warn">${ic('alert', 16, 2.2)}<span>${t('sync.errState')}</span></div>`
          : st.dirty ? html`<p class="faint" style="font-size:12.5px;margin:0 0 6px">${t('sync.pending')}</p>` : ''}
        <div class="set-btns">
          <button class="btn btn-primary" data-s="syncnow" ${syncBusy ? 'disabled' : ''}>${ic('refresh', 15, 2.2)}${syncBusy === 'sync' ? t('sync.syncing') : t('sync.now')}</button>
          <button class="btn" data-s="syncoff" ${syncBusy ? 'disabled' : ''}>${t('sync.disconnect')}</button>
        </div></section>`;
    }
    return html`<section class="card set sync-card">
      <h3>${t('sync.title')}</h3>
      <div class="sync-status"><span class="sync-dot"></span><div><b>${t('sync.off')}</b></div></div>
      <p class="faint" style="font-size:12.5px;margin:0 0 12px">${web ? t('sync.hintWeb') : t('sync.hintDesktop')}</p>
      ${web ? '' : html`<label class="faint" style="font-size:12.5px" for="s-sync-url">${t('sync.url')}</label>
        <input id="s-sync-url" class="input" data-s="syncurl" type="url" placeholder="${t('sync.urlPh')}" autocomplete="off" spellcheck="false" style="margin-bottom:10px">`}
      <label class="faint" style="font-size:12.5px" for="s-sync-token">${t('sync.token')}</label>
      <div class="key-row"><input id="s-sync-token" class="input" data-s="synctoken" type="password" placeholder="${t('sync.tokenPh')}" autocomplete="off" spellcheck="false">
        <button class="btn btn-primary" data-s="syncon" ${syncBusy ? 'disabled' : ''}>${syncBusy === 'connect' ? t('sync.connecting') : t('sync.connect')}</button></div>
    </section>`;
  }

  async function connectSync() {
    const url = root.querySelector('[data-s="syncurl"]');
    const tok = root.querySelector('[data-s="synctoken"]');
    syncBusy = 'connect'; render();
    let r;
    try { r = await api().connectSync({ url: url ? url.value : '', token: tok ? tok.value : '' }); } catch (_) { r = { success: false, reason: 'network' }; }
    syncBusy = '';
    if (r.success) {
      const n = r.counts ? r.counts.movie + r.counts.tv + r.counts.anime : 0;
      WF.ui.toast(t('sync.connected', { n }));
      await S().load(); await loadMeta(); WF.bus.emit('apikey:changed');
      WF.profiles.pull();
    } else {
      render();
      WF.ui.toast(t('sync.err.' + (r.reason || 'server')), { type: 'error' });
      const keep = root.querySelector('[data-s="synctoken"]'); if (keep && tok) { keep.value = tok.value; keep.focus(); }
      const ku = root.querySelector('[data-s="syncurl"]'); if (ku && url) ku.value = url.value;
    }
  }

  async function syncNow() {
    syncBusy = 'sync'; render();
    try { await api().syncNow(); await S().load(); WF.ui.toast(t('sync.done')); } catch (_) { WF.ui.toast(t('sync.errState'), { type: 'error' }); }
    syncBusy = ''; render();
  }

  function listsBlock() {
    const s = S();
    const lists = s.lists(listType);
    return html`<div class="seg" style="margin-bottom:14px">${s.TYPES.map((ty) => html`<button data-s="ltype" data-v="${ty}" class="${listType === ty ? 'is-on' : ''}">${WF.ui.typeLabel(ty)}</button>`)}</div>
      <div class="list-edit">${lists.map((l, i) => html`<div class="le-row">
        <button class="le-icon" style="--c:${s.kindColor(l.kind)}" data-s="licon" data-n="${l.name}" aria-label="${t('lists.icon')} · ${l.label}">${ic(l.icon || s.KIND_ICON[l.kind] || 'list', 18, 1.8)}</button>
        <div class="le-name"><b>${l.label}</b>${l.label !== t('kind.' + l.kind) ? html`<span class="faint">${t('kind.' + l.kind)}</span>` : ''}</div>
        <span class="faint num le-n">${l.count}</span>
        <div class="le-acts">
          <button class="btn btn-ghost btn-sm btn-icon" data-s="up" data-n="${l.name}" ${i === 0 ? 'disabled' : ''} aria-label="${t('settings.moveUp')}">${ic('up', 16, 2.2)}</button>
          <button class="btn btn-ghost btn-sm btn-icon" data-s="down" data-n="${l.name}" ${i === lists.length - 1 ? 'disabled' : ''} aria-label="${t('settings.moveDown')}">${ic('down', 16, 2.2)}</button>
          <button class="btn btn-ghost btn-sm btn-icon" data-s="rename" data-n="${l.name}" aria-label="${t('common.rename')}">${ic('pencil', 15)}</button>
          <button class="btn btn-ghost btn-sm btn-icon" data-s="del" data-n="${l.name}" ${lists.length < 2 ? 'disabled' : ''} aria-label="${t('act.remove')}">${ic('trash', 15)}</button>
        </div></div>`)}</div>
      <div class="le-add"><input class="input" data-s="newname" placeholder="${t('settings.newListPh')}" maxlength="40"><button class="btn" data-s="addlist">${ic('plus', 16, 2.4)}${t('common.add')}</button></div>`;
  }

  function render() {
    if (!root) return;
    const theme = WF.prefs.get('theme'), accent = WF.prefs.get('accent');
    const days = lastBackup ? Math.floor((Date.now() - new Date(lastBackup)) / 86400000) : null;
    const stale = lastBackup === null || (days != null && days > 30);
    mount(root, html`
      <div class="page-head"><div><h1>${t('nav.settings')}</h1></div></div>
      <div class="set-grid">

        <section class="card set">
          <h3>${t('settings.appearance')}</h3>
          <div class="set-row"><div><b>${t('settings.theme')}</b></div>
            <div class="seg">${[['dark', 'moon'], ['light', 'sun'], ['system', 'sliders']].map(([v, i]) => html`<button data-s="theme" data-v="${v}" class="${theme === v ? 'is-on' : ''}">${ic(i, 15)}${t('theme.' + v)}</button>`)}</div></div>
          <div class="set-row"><div><b>${t('settings.accent')}</b><p class="faint">${t('settings.accentHint')}</p></div>
            <div class="swatches">${ACCENTS.map(([k, c]) => html`<button class="swatch ${accent === k ? 'on' : ''}" style="--sw:${c}" data-s="accent" data-v="${k}" aria-label="${k}" title="${k}">${accent === k ? ic('check', 14, 3.2) : ''}</button>`)}</div></div>
          <div class="set-row"><div><b>${t('settings.density')}</b></div>
            <div class="seg">${['comfortable', 'compact'].map((v) => html`<button data-s="density" data-v="${v}" class="${WF.prefs.get('density') === v ? 'is-on' : ''}">${t('density.' + v)}</button>`)}</div></div>
          <div class="set-row"><div><b>${t('settings.language')}</b></div>
            <select class="select sm" data-s="lang" style="width:auto">${Object.keys(WF.dict).map((l) => html`<option value="${l}" ${WF.lang === l ? 'selected' : ''}>${t('lang.' + l)}</option>`)}</select></div>
        </section>

        <section class="card set">
          <h3>${t('settings.data')}</h3>
          ${stale ? html`<div class="note warn">${ic('alert', 16, 2.2)}<span>${lastBackup ? t('settings.backupStale', { n: days }) : t('settings.backupNever')}</span></div>`
                  : html`<div class="note ok">${ic('check', 16, 2.6)}<span>${t('settings.backupOk', { date: WF.date.fmt(lastBackup, { day: 'numeric', month: 'long', year: 'numeric' }) })}</span></div>`}
          <div class="set-btns">
            <button class="btn btn-primary" data-s="export">${ic('download', 16, 2.2)}${t('settings.export')}</button>
            <button class="btn" data-s="import">${ic('upload', 16, 2.2)}${t('settings.import')}</button>
          </div>
          <p class="faint" style="font-size:12.5px;margin-top:10px">${t('settings.dataHint')}</p>
        </section>

        <section class="card set wide">
          <h3>${t('settings.lists')}</h3>
          <p class="faint" style="margin:-4px 0 14px">${t('settings.listsHint')}</p>
          ${listsBlock()}
        </section>

        <section class="card set">
          <h3>${t('settings.links')}</h3>
          <div class="set-row"><div><b>${t('settings.autoScan')}</b><p class="faint">${t('settings.autoScanHint')}</p></div>
            <button class="switch" role="switch" aria-checked="${!!WF.prefs.get('autoScan')}" data-s="autoscan" aria-label="${t('settings.autoScan')}"></button></div>
          <div class="set-btns"><button class="btn" data-s="rescan">${ic('refresh', 15, 2.2)}${t('links.rescan')}</button></div>
        </section>

        ${airBlock()}

        ${syncBlock()}

        <section class="card set">
          <h3>${t('settings.api')}</h3>
          ${!apiKey && tmdbMode === 'proxy' ? html`<div class="note ok">${ic('check', 16, 2.6)}<span>${t('sync.tmdbViaServer')}</span></div>` : ''}
          <label class="faint" style="font-size:12.5px">${t('settings.tmdbKey')}</label>
          <div class="key-row"><input class="input" data-s="key" type="${showKey ? 'text' : 'password'}" value="${apiKey}" placeholder="${t('settings.tmdbPh')}" autocomplete="off" spellcheck="false">
            <button class="btn btn-icon" data-s="showkey" aria-label="${t('settings.show')}">${ic('eye', 17)}</button>
            <button class="btn btn-primary" data-s="savekey">${t('common.save')}</button></div>
          <p class="faint" style="font-size:12.5px;margin-top:10px">${t('settings.tmdbHint')} <a href="#" data-s="tmdb">${t('settings.tmdbGet')} ${ic('external', 12, 2.2)}</a></p>
        </section>

        <section class="card set">
          <h3>${t('settings.shortcuts')}</h3>
          <div class="keys">
            <div><span>${t('sc.search')}</span><span><kbd class="kbd">Ctrl</kbd> <kbd class="kbd">K</kbd></span></div>
            <div><span>${t('sc.pages')}</span><span><kbd class="kbd">Ctrl</kbd> <kbd class="kbd">1</kbd>–<kbd class="kbd">7</kbd></span></div>
            <div><span>${t('sc.write')}</span><span><kbd class="kbd">Ctrl</kbd> <kbd class="kbd">J</kbd></span></div>
            <div><span>${t('sc.filter')}</span><span><kbd class="kbd">Ctrl</kbd> <kbd class="kbd">F</kbd></span></div>
            <div><span>${t('sc.close')}</span><span><kbd class="kbd">Esc</kbd></span></div>
            <div><span>${t('sc.navigate')}</span><span><kbd class="kbd">↑</kbd> <kbd class="kbd">↓</kbd> <kbd class="kbd">Enter</kbd></span></div>
          </div>
        </section>

        <section class="card set about">
          <div class="about-mark">${ic('play', 22)}</div>
          <div><b class="display" style="font-size:18px">Cliffie</b><p class="faint">${appVersion ? 'v' + appVersion + ' · ' : ''}${t('settings.about')}</p></div>
        </section>
      </div>`);
  }

  async function doExport() {
    try {
      const r = await api().showSaveDialog({ title: t('settings.export'), defaultPath: `watchflow-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (!r || r.canceled || !r.filePath) return;
      const res = await api().exportWatchlist(r.filePath);
      if (res && res.success) { WF.ui.toast(t('settings.exported')); lastBackup = new Date().toISOString(); render(); WF.bus.emit('backup:done'); }
      else WF.ui.toast((res && res.error) || t('err.generic'), { type: 'error' });
    } catch (e) { WF.ui.toast(String(e.message || e), { type: 'error' }); }
  }
  async function doImport() {
    try {
      const r = await api().showOpenDialog({ title: t('settings.import'), properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (!r || r.canceled || !r.filePaths || !r.filePaths.length) return;
      const ok = await WF.ui.confirm({ title: t('settings.import'), message: t('settings.importWarn'), confirm: t('settings.importGo'), danger: true });
      if (!ok) return;
      const res = await api().importWatchlist(r.filePaths[0]);
      if (res && res.success) { await S().load(); WF.ui.toast(t('settings.imported')); }
      else WF.ui.toast((res && res.error) || t('err.generic'), { type: 'error' });
    } catch (e) { WF.ui.toast(String(e.message || e), { type: 'error' }); }
  }

  function mountView(el) {
    root = el;
    root.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-s]'); if (!a) return;
      const v = a.dataset.v, n = a.dataset.n, s = S();
      switch (a.dataset.s) {
        case 'theme': WF.prefs.set('theme', v); WF.applyTheme(); render(); break;
        case 'accent': WF.prefs.set('accent', v); WF.applyTheme(); render(); break;
        case 'density': WF.prefs.set('density', v); render(); break;
        case 'autoscan': WF.prefs.set('autoScan', !WF.prefs.get('autoScan')); render(); break;
        case 'rescan': WF.rel.scanLibrary({ force: true }); WF.nav.go('links'); break;
        case 'aircheck': WF.air.checkNow(); break;
        case 'export': doExport(); break;
        case 'import': doImport(); break;
        case 'ltype': listType = v; render(); break;
        case 'up': case 'down': {
          const names = s.lists(listType).map((l) => l.name);
          const i = names.indexOf(n); const j = a.dataset.s === 'up' ? i - 1 : i + 1;
          if (i < 0 || j < 0 || j >= names.length) break;
          [names[i], names[j]] = [names[j], names[i]];
          await s.reorderLists(listType, names); render();
        } break;
        case 'licon': {
          const l = s.lists(listType).find((x) => x.name === n); if (!l) break;
          const fallback = s.KIND_ICON[l.kind] || 'list';
          WF.ui.iconPicker(a, { current: l.icon || fallback, fallback, title: l.label }, async (icon) => { await s.setListIcon([n], icon); render(); });
        } break;
        case 'rename': {
          const nv = await WF.ui.prompt({ title: t('common.rename'), label: t('settings.listName'), value: n });
          if (nv && nv !== n) { await s.renameList(listType, n, nv); render(); }
        } break;
        case 'del': {
          const others = s.lists(listType).filter((l) => l.name !== n);
          const count = s.items(listType).filter((i) => i.status === n).length;
          const target = (others.find((l) => l.kind === 'planned') || others[0]).name;
          const ok = await WF.ui.confirm({ title: t('settings.deleteList'), message: count ? t('settings.deleteListMove', { n: count, to: s.statusLabel(target) }) : t('settings.deleteListEmpty'), confirm: t('act.remove'), danger: true });
          if (ok) { await s.deleteList(listType, n, target); render(); }
        } break;
        case 'addlist': {
          const inp = root.querySelector('[data-s="newname"]'); const name = inp.value.trim(); if (!name) { inp.focus(); break; }
          if (s.lists(listType).some((l) => WF.norm(l.name) === WF.norm(name))) { WF.ui.toast(t('settings.listExists'), { type: 'error' }); break; }
          await s.addList(listType, name); render();
        } break;
        case 'showkey': showKey = !showKey; apiKey = root.querySelector('[data-s="key"]').value; render(); break;
        case 'savekey': {
          const key = root.querySelector('[data-s="key"]').value.trim();
          if (!key) { WF.ui.toast(t('settings.keyEmpty'), { type: 'error' }); break; }
          try {
            const r = await api().saveApiKeys({ TMDB_API_KEY: key });
            if (r && r.success) { apiKey = key; WF.ui.toast(t('settings.keySaved'), { action: { label: t('settings.restart'), fn: () => api().restartApp() }, duration: 9000 }); WF.bus.emit('apikey:changed'); }
            else WF.ui.toast((r && r.error) || t('err.generic'), { type: 'error' });
          } catch (er) { WF.ui.toast(String(er.message || er), { type: 'error' }); }
        } break;
        case 'tmdb': e.preventDefault(); api().openExternalLink('https://www.themoviedb.org/settings/api'); break;
        case 'syncon': connectSync(); break;
        case 'syncnow': syncNow(); break;
        case 'syncoff': {
          const ok = await WF.ui.confirm({ title: t('sync.disconnect'), message: t('sync.disconnected'), confirm: t('sync.disconnect') });
          if (ok) { await api().disconnectSync(); await loadMeta(); WF.ui.toast(t('sync.disconnected')); WF.bus.emit('apikey:changed'); }
        } break;
        default: break;
      }
    });
    root.addEventListener('change', (e) => {
      if (e.target.matches('[data-s="lang"]')) { WF.setLang(e.target.value); }
    });
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      if (e.target.matches('[data-s="newname"]')) root.querySelector('[data-s="addlist"]').click();
      if (e.target.matches('[data-s="synctoken"], [data-s="syncurl"]')) { e.preventDefault(); connectSync(); }
    });
    // Başka cihazdan değişiklik gelince "son eşitleme" satırı tazelensin
    WF.bus.on('sync:remote', () => { if (root && !root.hidden) render(); });
    // denetim ilerlemesi: yazı yazılırken (ör. API anahtarı) ekranı yeniden çizme
    WF.bus.on('air:progress', WF.debounce(() => {
      const typing = document.activeElement && root && root.contains(document.activeElement) && document.activeElement.matches('input, textarea, select');
      if (root && !root.hidden && !typing) render();
    }, 250));
    loadMeta();
  }
  WF.views.settings = { mount: mountView, render, reload: loadMeta };
})();
