/* Watchflow — ilk açılış kurulumu: dil, eşitleme, kütüphane (önceki sürümden geçiş / yedek), TMDB anahtarı.
   Yalnız platform `getSetupState` sağlıyorsa (Tauri masaüstü, web) ve kurulum bitmemişse görünür.
   Adımlar duruma göre değişir: eşitleme yalnız destekleyen platformda; sunucu üzerinden arama
   açıksa anahtar adımı atlanır. */
(function () {
  'use strict';
  const { html, mount, icon: ic, $ } = Object.assign({}, WF, { icon: WF.icon });
  const t = (...a) => WF.t(...a);
  const api = () => window.watchflowAPI;

  const LANGS = [['tr', 'Türkçe'], ['en', 'English']];
  const KEY_URL = 'https://www.themoviedb.org/settings/api';

  let st = null;          // getSetupState() sonucu (yerel olarak güncellenir)
  let step = 'lang';
  let keyVisited = false; // anahtar adımı bir kez görüldüyse listeden düşmesin
  let syncMsg = null;     // { ok, text }
  let host = null;
  let finish = null;      // run() sözünü çözer
  let busy = false;
  let libResult = null;   // { ok, text }
  let keyMsg = null;      // { ok, text }
  let editingKey = false;
  let maskedKey = '';
  let version = '';

  const total = (c) => (c ? (c.movie || 0) + (c.tv || 0) + (c.anime || 0) : 0);
  const countsLine = (c) => t('setup.libCounts', { movie: c.movie || 0, tv: c.tv || 0, anime: c.anime || 0 });
  const hasLegacyLibrary = () => !!(st.legacy && total(st.legacy.counts));
  const isWeb = () => !!(st.sync && !st.sync.urlEditable);

  function steps() {
    const list = ['lang'];
    if (st.sync && st.sync.supported) list.push('sync');
    list.push('library');
    if (keyVisited || st.tmdb !== 'proxy') list.push('key');
    list.push('done');
    return list;
  }
  const idx = () => steps().indexOf(step);

  async function needed() {
    const a = api();
    if (!a || typeof a.getSetupState !== 'function') return false;
    try { st = await a.getSetupState(); } catch (e) { console.error(e); return false; }
    return !st.done;
  }

  async function refreshKey() {
    try { const k = await api().getApiKeys(); const v = (k && k.TMDB_API_KEY) || ''; st.hasApiKey = !!v; maskedKey = v ? '•••• ' + v.slice(-4) : ''; if (v) st.tmdb = 'key'; } catch (_) { /* yok sayılır */ }
  }

  /* ---------- adımlar ---------- */
  function rail() {
    return html`<aside class="setup-rail">
      <div class="setup-brand">${ic('logo', 22, 2.6)}<span>Cliffie</span></div>
      <ol class="setup-steps">${steps().map((s, i) => html`<li class="${i < idx() ? 'is-done' : ''} ${s === step ? 'is-current' : ''}" ${s === step ? WF.raw('aria-current="step"') : ''}>
        <span class="ss-n">${i < idx() ? ic('check', 13, 3) : i + 1}</span><span class="ss-l">${t('setup.s.' + s)}</span></li>`)}</ol>
      ${version ? html`<p class="setup-ver">v${version}</p>` : ''}
    </aside>`;
  }

  function langStep() {
    return html`<h1>${t('setup.langTitle')}</h1>
      <p class="setup-lead">${t('setup.langText')}</p>
      <div class="setup-field"><span class="setup-label" id="su-lang">${t('setup.langLabel')}</span>
        <div class="setup-choices" role="radiogroup" aria-labelledby="su-lang">${LANGS.map(([code, name]) => html`<button class="setup-choice ${WF.lang === code ? 'is-on' : ''}" role="radio" aria-checked="${WF.lang === code}" data-su="lang" data-v="${code}" lang="${code}">
          <b>${name}</b><span class="sc-mark">${WF.lang === code ? ic('check', 14, 3) : ''}</span></button>`)}</div></div>
      ${actions({ next: true })}`;
  }

  function syncStep() {
    const web = isWeb();
    const head = html`<h1>${web ? t('setup.syncTitleWeb') : t('setup.syncTitle')}</h1>
      <p class="setup-lead">${web ? t('setup.syncTextWeb') : t('setup.syncText')}</p>`;
    if (st.sync.connected) {
      return html`${head}
        <div class="sync-status is-on"><span class="sync-dot"></span><div><b>${t('sync.on', { host: hostOf(st.sync.url) })}</b>
          <span class="faint">${t('setup.syncOk', { n: total(st.current) })}</span></div></div>
        ${actions({ next: true })}`;
    }
    return html`${head}
      ${web ? '' : html`<div class="setup-field"><label class="setup-label" for="su-url">${t('sync.url')}</label>
        <input id="su-url" class="input" data-su="syncurl" type="url" placeholder="${t('sync.urlPh')}" autocomplete="off" spellcheck="false" ${busy ? 'disabled' : ''}></div>`}
      <div class="setup-field"><label class="setup-label" for="su-token">${t('sync.token')}</label>
        <input id="su-token" class="input" data-su="synctoken" type="password" placeholder="${t('sync.tokenPh')}" autocomplete="off" spellcheck="false" ${busy ? 'disabled' : ''}></div>
      <div class="setup-msg" aria-live="polite">${syncMsg && !syncMsg.ok ? html`<div class="note warn">${ic('alert', 16, 2.2)}<span>${syncMsg.text}</span></div>` : ''}</div>
      ${actions({ primary: ['syncconnect', busy ? t('sync.connecting') : t('sync.connect')], secondary: ['next', web ? t('setup.syncLocal') : t('setup.keyLater')] })}`;
  }

  function libraryStep() {
    const cur = total(st.current);
    if (hasLegacyLibrary() && !libResult) {
      const lg = st.legacy;
      return html`<h1>${t('setup.libTitle')}</h1>
        <p class="setup-lead">${t('setup.libText')}</p>
        <div class="setup-compare">
          <div class="sc-tile is-source"><span class="sc-k">${t('setup.libFrom')}</span><b class="sc-n num">${total(lg.counts)}</b>
            <span class="sc-d">${countsLine(lg.counts)}</span>
            ${lg.modifiedAt ? html`<span class="sc-d faint">${t('setup.libModified', { date: WF.date.fmt(lg.modifiedAt, { day: 'numeric', month: 'long', year: 'numeric' }) })}</span>` : ''}</div>
          <span class="sc-arrow" aria-hidden="true">${ic('right', 20, 2)}</span>
          <div class="sc-tile"><span class="sc-k">${t('setup.libHere')}</span>${cur ? html`<b class="sc-n num">${cur}</b><span class="sc-d">${countsLine(st.current)}</span>` : html`<b class="sc-n sc-empty">${t('setup.libEmpty')}</b>`}</div>
        </div>
        ${cur ? html`<div class="note warn">${ic('alert', 16, 2.2)}<span>${t('setup.libReplaceWarn', { n: cur })}</span></div>` : ''}
        ${actions({ primary: ['libimport', t('setup.libImport'), 'download'], secondary: ['libskip', cur ? t('setup.libKeep') : t('setup.libSkip')] })}`;
    }
    if (cur || (libResult && libResult.ok)) {
      return html`<h1>${t('setup.haveTitle')}</h1>
        <p class="setup-lead">${libResult && libResult.ok ? t('setup.importedText') : t('setup.haveText')}</p>
        <div class="setup-compare single"><div class="sc-tile is-source"><span class="sc-k">${t('setup.libHere')}</span><b class="sc-n num">${cur}</b><span class="sc-d">${countsLine(st.current)}</span></div></div>
        ${libResult ? html`<div class="note ${libResult.ok ? 'ok' : 'warn'}">${ic(libResult.ok ? 'check' : 'alert', 16, 2.4)}<span>${libResult.text}</span></div>` : ''}
        ${actions({ next: true })}`;
    }
    return html`<h1>${t('setup.freshTitle')}</h1>
      <p class="setup-lead">${t('setup.freshText')}</p>
      ${libResult && !libResult.ok ? html`<div class="note warn">${ic('alert', 16, 2.2)}<span>${libResult.text}</span></div>` : ''}
      ${actions({ primary: ['libempty', t('setup.freshEmpty')], secondary: ['libfile', t('setup.freshImport'), 'upload'] })}`;
  }

  function keyStep() {
    const ready = st.hasApiKey && !editingKey;
    return html`<h1>${t('setup.keyTitle')}</h1>
      <p class="setup-lead">${t('setup.keyText')}</p>
      ${ready ? html`<div class="setup-keyready"><span class="kr-ic">${ic('check', 16, 3)}</span><div><b>${t('setup.keyReady')}</b><span class="faint num">${maskedKey}</span></div>
          <button class="btn btn-ghost btn-sm" data-su="keyedit">${t('setup.keyChange')}</button></div>
        ${keyMsg && keyMsg.ok ? html`<div class="note ok">${ic('check', 16, 2.6)}<span>${keyMsg.text}</span></div>` : ''}
        ${actions({ next: true })}`
      : html`<div class="setup-field"><label class="setup-label" for="su-key">${t('settings.tmdbKey')}</label>
          <input id="su-key" class="input" data-su="key" placeholder="${t('settings.tmdbPh')}" autocomplete="off" spellcheck="false" ${busy ? 'disabled' : ''}>
          <p class="setup-hint">${t('setup.keyHow')} <a href="${KEY_URL}" data-su="tmdb">${t('settings.tmdbGet')}${ic('external', 13, 2)}</a></p></div>
        <div class="setup-msg" aria-live="polite">${keyMsg && !keyMsg.ok ? html`<div class="note warn">${ic('alert', 16, 2.2)}<span>${keyMsg.text}</span></div>` : ''}</div>
        ${actions({ primary: ['keycheck', busy ? t('setup.keyChecking') : t('setup.keyCheck')], secondary: ['next', t('setup.keyLater')] })}`}`;
  }

  function doneStep() {
    const n = total(st.current);
    const row = (ok, text) => html`<li class="${ok ? 'is-ok' : ''}"><span class="dl-ic">${ic(ok ? 'check' : 'info', 14, ok ? 3 : 2.2)}</span>${text}</li>`;
    return html`<h1>${t('setup.doneTitle')}</h1>
      <p class="setup-lead">${t('setup.doneText')}</p>
      <ul class="setup-summary">
        ${row(true, LANGS.find(([c]) => c === WF.lang)[1])}
        ${row(n > 0, n ? t('setup.doneLib', { n }) : t('setup.doneLibEmpty'))}
        ${st.sync && st.sync.supported ? row(st.sync.connected, st.sync.connected ? t('setup.doneSync') : t('setup.doneNoSync')) : ''}
        ${row(st.tmdb !== 'none', st.tmdb === 'key' ? t('setup.doneKey') : st.tmdb === 'proxy' ? t('setup.doneTmdbServer') : t('setup.doneNoKey'))}
      </ul>
      <p class="setup-hint">${t('setup.doneTip')}</p>
      ${actions({ primary: ['finish', t('setup.open'), 'arrow'] })}`;
  }

  function actions({ next, primary, secondary }) {
    const back = idx() > 0 ? html`<button class="btn btn-ghost" data-su="back" ${busy ? 'disabled' : ''}>${ic('left', 16, 2.2)}${t('common.back')}</button>` : '';
    const prim = next ? ['next', t('common.next'), 'right'] : primary;
    return html`<div class="setup-actions">${back}<span class="spacer"></span>
      ${secondary ? html`<button class="btn" data-su="${secondary[0]}" ${busy ? 'disabled' : ''}>${secondary[2] ? ic(secondary[2], 16, 2.2) : ''}${secondary[1]}</button>` : ''}
      ${prim ? html`<button class="btn btn-primary" data-su="${prim[0]}" ${busy ? 'disabled' : ''}>${prim[1]}${prim[2] ? ic(prim[2], 16, 2.4) : ''}</button>` : ''}</div>`;
  }

  function render(focusPrimary) {
    if (!host) return;
    if (step === 'key') keyVisited = true;
    const body = { lang: langStep, sync: syncStep, library: libraryStep, key: keyStep, done: doneStep }[step]();
    mount(host, html`<div class="setup" role="region" aria-label="${t('setup.aria')}">
      ${rail()}
      <section class="setup-panel" data-step="${step}">
        <p class="setup-count">${t('setup.stepOf', { n: idx() + 1, total: steps().length })}</p>
        ${body}
      </section></div>`);
    if (focusPrimary) {
      const f = host.querySelector('[data-su="key"], [data-su="syncurl"], [data-su="synctoken"]') || host.querySelector('.setup-actions .btn-primary');
      if (f) f.focus();
    }
  }
  const go = (delta) => {
    const list = steps();
    step = list[WF.clamp(list.indexOf(step) + delta, 0, list.length - 1)];
    keyMsg = keyMsg && keyMsg.ok ? keyMsg : null;
    render(true);
  };
  const hostOf = (u) => { try { return new URL(u).host; } catch (_) { return u; } };

  /* ---------- eylemler ---------- */
  async function withBusy(fn) {
    if (busy) return;
    busy = true; render();
    try { await fn(); } finally { busy = false; render(true); }
  }

  async function reloadCounts() {
    try { const s = await api().getSetupState(); st.current = s.current; st.hasApiKey = s.hasApiKey; st.tmdb = s.tmdb; st.sync = s.sync; } catch (_) { /* eski sayılar kalır */ }
    await refreshKey();
  }

  async function importLegacy() {
    await withBusy(async () => {
      const r = await api().importLegacyData({ watchlist: true, apiKey: true });
      if (r && r.success) {
        await reloadCounts();
        libResult = { ok: true, text: t('setup.libImported', { n: total(r.counts) }) };
      } else {
        libResult = { ok: false, text: t('setup.libImportFail', { err: (r && r.error) || t('err.generic') }) };
      }
    });
  }

  async function importFile() {
    const r = await api().showOpenDialog({ title: t('settings.import'), properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!r || r.canceled || !r.filePaths || !r.filePaths.length) return;
    await withBusy(async () => {
      const res = await api().importWatchlist(r.filePaths[0]);
      if (res && res.success) { await reloadCounts(); libResult = { ok: true, text: t('setup.libImported', { n: total(res.counts) }) }; }
      else libResult = { ok: false, text: t('setup.libImportFail', { err: (res && res.error) || t('err.generic') }) };
    });
  }

  async function connectSync() {
    const u = host.querySelector('[data-su="syncurl"]');
    const k = host.querySelector('[data-su="synctoken"]');
    const url = u ? u.value : '';
    const token = k ? k.value : '';
    await withBusy(async () => {
      let r;
      try { r = await api().connectSync({ url, token }); } catch (_) { r = { success: false, reason: 'network' }; }
      if (r.success) { syncMsg = null; await reloadCounts(); }
      else syncMsg = { ok: false, text: t('sync.err.' + (r.reason || 'server')) };
    });
    if (syncMsg && !syncMsg.ok) {
      const u2 = host.querySelector('[data-su="syncurl"]'); if (u2) u2.value = url;
      const k2 = host.querySelector('[data-su="synctoken"]'); if (k2) { k2.value = token; k2.select(); }
    }
  }

  async function checkKey() {
    const inp = host.querySelector('[data-su="key"]');
    const key = inp ? inp.value.trim() : '';
    if (!key) { keyMsg = { ok: false, text: t('settings.keyEmpty') }; render(true); return; }
    await withBusy(async () => {
      const v = await api().validateApiKey(key);
      if (!v.valid) { keyMsg = { ok: false, text: v.reason === 'invalid' ? t('setup.keyInvalid') : t('setup.keyNetwork') }; return; }
      const s = await api().saveApiKeys({ TMDB_API_KEY: key });
      if (s && s.success) { keyMsg = { ok: true, text: t('setup.keyOk') }; editingKey = false; await refreshKey(); WF.bus.emit('apikey:changed'); }
      else keyMsg = { ok: false, text: (s && s.error) || t('err.generic') };
    });
    if (keyMsg && !keyMsg.ok) { const i = host.querySelector('[data-su="key"]'); if (i) { i.value = key; i.select(); } }
  }

  function setLang(code) {
    if (!WF.dict[code] || WF.lang === code) return;
    // WF.setLang sayfayı yeniden yükler; kurulumda yerinde çevirip yalnızca kalıcı kaydederiz.
    WF.lang = code;
    document.documentElement.lang = code;
    try { api().setLanguage(code); } catch (_) { /* oturumluk */ }
    render();
    const on = host.querySelector('.setup-choice.is-on'); if (on) on.focus();
  }

  async function onClick(e) {
    const b = e.target.closest('[data-su]'); if (!b || b.disabled) return;
    switch (b.dataset.su) {
      case 'lang': setLang(b.dataset.v); break;
      case 'next': go(1); break;
      case 'back': go(-1); break;
      case 'syncconnect': await connectSync(); break;
      case 'libimport': await importLegacy(); break;
      case 'libskip': case 'libempty': libResult = null; go(1); break;
      case 'libfile': await importFile(); break;
      case 'keyedit': editingKey = true; keyMsg = null; render(true); break;
      case 'keycheck': await checkKey(); break;
      case 'tmdb': e.preventDefault(); api().openExternalLink(KEY_URL); break;
      case 'finish': {
        b.disabled = true;
        try { await api().completeSetup(); } catch (er) { console.error(er); }
        const done = finish; finish = null; if (done) done();
      } break;
      default: break;
    }
  }

  function onKey(e) {
    if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-su="key"]')) { e.preventDefault(); checkKey(); return; }
    if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-su="syncurl"], [data-su="synctoken"]')) { e.preventDefault(); connectSync(); return; }
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.closest && e.target.closest('.setup-choices')) {
      e.preventDefault();
      const i = LANGS.findIndex(([c]) => c === WF.lang);
      const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
      setLang(LANGS[(i + d + LANGS.length) % LANGS.length][0]);
    }
  }

  /** Kurulumu #view içinde gösterir; kullanıcı bitirince çözülür. */
  async function run() {
    host = document.createElement('div');
    host.className = 'setup-host';
    $('#view').appendChild(host);
    document.body.classList.add('is-setup');
    try { version = await api().getAppVersion(); } catch (_) { version = ''; }
    // Önceki sürümde kayıtlı anahtar zararsızdır: bu kurulumda anahtar yoksa sessizce taşınır.
    if (st.legacy && st.legacy.hasApiKey && !st.hasApiKey) {
      try { await api().importLegacyData({ watchlist: false, apiKey: true }); } catch (_) { /* elle girilebilir */ }
    }
    await refreshKey();
    host.addEventListener('click', onClick);
    host.addEventListener('keydown', onKey);
    step = 'lang';
    render(true);
    await new Promise((resolve) => { finish = resolve; });
    host.removeEventListener('click', onClick);
    host.removeEventListener('keydown', onKey);
    document.body.classList.remove('is-setup');
    host.remove();
    host = null;
  }

  WF.setup = { needed, run };
})();
