/* Cliffie — profiller: aynı uygulamada birbirinden bağımsız kütüphaneler.
   • Her profilin kendi izleme listesi vardır (masaüstünde watchlist.<id>.json, web'de ayrı anahtar,
     sunucuda /api/watchlist?profile=<id>). Ana profil ("main") eski yerinde kalır: mevcut veri taşınmaz.
   • Ayarlar, TMDB anahtarı ve eşitleme bağlantısı ortaktır.
   • Etkin profil cihaza özeldir; geçişte bekleyen yazımlar bitirilir, sayfa yeniden yüklenir
     (bellekte başka profilin verisi kalmasın).
   • Profil adları eşitleme sunucusunda da tutulur; yeni cihaz var olan profilleri görür. */
(function () {
  'use strict';
  const { html, mount } = WF;
  const t = (k, p) => WF.t(k, p);
  const api = () => window.watchflowAPI;
  const LIST = 'cliffie.profiles.v1';
  const ACTIVE = 'cliffie.profile';
  const RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
  const MAX = 12;

  function read() {
    try { const v = JSON.parse(localStorage.getItem(LIST) || '[]'); return Array.isArray(v) ? v.filter((p) => p && RE.test(p.id)) : []; } catch (_) { return []; }
  }
  function write(list) { try { localStorage.setItem(LIST, JSON.stringify(list.map(({ id, name }) => ({ id, name: name || '' })))); } catch (_) { /* kota */ } }
  /** Ad yoksa ana profil "Ben" görünür. Renk tonu kimlikten türetilir (sıradan bağımsız, cihazlar arası aynı). */
  const HUES = [330, 250, 160, 295, 200, 20];
  function hue(id) { if (id === 'main') return 75; let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; }
  function list() {
    const l = read();
    if (!l.some((p) => p.id === 'main')) l.unshift({ id: 'main', name: '' });
    return l.map((p) => ({ id: p.id, name: p.name || (p.id === 'main' ? t('prof.me') : p.id), hue: hue(p.id) }));
  }
  const active = () => WF.profileId;
  const current = () => list().find((p) => p.id === active()) || list()[0];
  const multi = () => list().length > 1;

  function slug(name) {
    const map = { ç: 'c', ğ: 'g', ı: 'i', i: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
    const base = String(name).toLocaleLowerCase('tr').replace(/[çğıöşüâîû]/g, (c) => map[c] || c)
      .normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '').slice(0, 24) || 'profil';
    const taken = new Set(list().map((p) => p.id));
    let id = base === 'main' ? 'main-2' : base; let n = 2;
    while (taken.has(id)) id = `${base}-${n++}`;
    return id;
  }

  async function switchTo(id) {
    if (id === active() || !list().some((p) => p.id === id)) return;
    document.body.classList.add('is-switching');
    try { await WF.store.whenIdle(); } catch (_) { /* yine de geç */ }
    try { if (api().flushSync) await api().flushSync(); } catch (_) { /* çevrimdışı: yerel veri durur */ }
    try { localStorage.setItem(ACTIVE, id); } catch (_) { /* yok */ }
    location.reload();
  }

  async function push() {
    const a = api();
    if (!a || !a.saveRemoteProfiles || !(a.getSyncConfig && a.getSyncConfig().connected)) return;
    try { await a.saveRemoteProfiles(read()); } catch (_) { /* sonra yeniden denenir */ }
  }
  /** Sunucudaki adları al, yerelde olmayanları ekle; yerelde olup sunucuda olmayanları gönder. */
  async function pull() {
    const a = api();
    if (!a || !a.getRemoteProfiles || !(a.getSyncConfig && a.getSyncConfig().connected)) return;
    let remote;
    try { remote = await a.getRemoteProfiles(); } catch (_) { return; }
    if (!remote) return;
    const local = read();
    const byId = new Map(local.map((p) => [p.id, p]));
    let changed = false;
    for (const r of remote) {
      const l = byId.get(r.id);
      if (!l) { byId.set(r.id, { id: r.id, name: r.name }); changed = true; } else if (!l.name && r.name) { l.name = r.name; changed = true; }
    }
    const merged = [...byId.values()].slice(0, MAX);
    if (changed) { write(merged); render(); }
    const rIds = new Map(remote.map((p) => [p.id, p.name]));
    if (merged.some((p) => p.name && rIds.get(p.id) !== p.name)) push();
  }

  async function add() {
    if (list().length >= MAX) { WF.ui.toast(t('prof.max', { n: MAX }), { type: 'error' }); return; }
    const name = await WF.ui.prompt({ title: t('prof.addTitle'), label: t('prof.addLabel'), placeholder: t('prof.addPh'), confirm: t('prof.addOk') });
    if (!name) return;
    const id = slug(name);
    const l = read();
    if (!l.some((p) => p.id === 'main')) l.unshift({ id: 'main', name: '' });
    l.push({ id, name: name.slice(0, 40) });
    write(l);
    await push();
    switchTo(id);
  }
  async function rename() {
    const cur = current();
    const name = await WF.ui.prompt({ title: t('prof.renameTitle'), label: t('prof.addLabel'), value: cur.name, confirm: t('common.save') });
    if (!name || name === cur.name) return;
    const l = read();
    const row = l.find((p) => p.id === cur.id);
    if (row) row.name = name.slice(0, 40); else l.push({ id: cur.id, name: name.slice(0, 40) });
    if (!l.some((p) => p.id === 'main')) l.unshift({ id: 'main', name: '' });
    write(l);
    render();
    WF.bus.emit('profiles:change');
    push();
  }

  function avatar(p, size) {
    return html`<span class="pf-av" style="--h:${p.hue};--s:${size}px" aria-hidden="true">${(p.name.trim()[0] || '?').toLocaleUpperCase('tr')}</span>`;
  }
  function openMenu(anchor) {
    const cur = active();
    const r = anchor.getBoundingClientRect();
    WF.ui.menu({ x: r.right + 10, y: r.top }, [
      { header: t('prof.title') },
      ...list().map((p) => ({ label: p.name, dot: `oklch(.62 .12 ${p.hue})`, on: p.id === cur, fn: () => switchTo(p.id) })),
      { sep: true },
      { icon: 'plus', label: t('prof.add'), fn: add },
      { icon: 'pencil', label: t('prof.rename', { name: current().name }), fn: rename }
    ], {});
  }

  function render() {
    const p = current();
    const btn = html`<button class="nav-item pf-btn" data-prof aria-label="${t('prof.aria', { name: p.name })}" aria-haspopup="menu">${avatar(p, 26)}<span class="tip">${p.name}<small>${t('prof.switch')}</small></span></button>`;
    // kenar çubuğu (masaüstü) ve üst çubuk (telefon) — görünürlüğü CSS seçer
    ['profSlot', 'profTop'].forEach((id) => { const slot = document.getElementById(id); if (slot) mount(slot, btn); });
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-prof]');
    if (b) { e.preventDefault(); openMenu(b); }
  });

  WF.profiles = { list, active, current, multi, switchTo, add, rename, pull, render, avatar };
})();
