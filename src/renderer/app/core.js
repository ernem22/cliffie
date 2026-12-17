/* Watchflow — çekirdek: şablon yardımcıları, ikonlar, tercihler, olay yolu, i18n */
(function () {
  'use strict';

  const WF = (window.WF = { views: {}, mods: {} });

  /* ---------- güvenli HTML şablonu ---------- */
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
  class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
  const raw = (s) => new Raw(String(s));
  const part = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(part).join('') : v == null || v === false ? '' : esc(v));
  function html(strs, ...vals) {
    let o = strs[0];
    for (let i = 0; i < vals.length; i++) o += part(vals[i]) + strs[i + 1];
    return new Raw(o);
  }
  /** İçeriği yeniden çiz; kaydırıcıların (data-rail-id) yatay konumu korunur.
      Yumuşak çizimde (opts.soft ya da WF.softRender) içerik aynıysa DOM'a dokunulmaz:
      arka plan yazımları hover/kaydırma durumunu bozmasın. */
  /* data-rail-id → scrollLeft. Kaydırma anında yazılır (ui.js): çizimde/boşaltmada konum OKUNMAZ, çünkü
     content-visibility ile ertelenmiş bölümde her okuma o bölümü zorla yerleştirir (ilişkilerden çıkış 220 ms'ydi). */
  const railPos = new Map();
  const mount = (el, content, opts) => {
    const str = part(content);
    if ((opts && opts.soft || WF.softRender) && el.__wfHtml === str) return el;
    el.__wfHtml = str;
    el.innerHTML = str;
    el.querySelectorAll('.rail[data-rail-id]').forEach((r) => { const v = railPos.get(r.dataset.railId); const tr = v && r.querySelector('.rail-track'); if (tr) tr.scrollLeft = v; });
    return el;
  };
  /** Görünümü DOM'dan kaldır (ray konumları saklanır). Sonraki mount yumuşak çizimde bile baştan kurar. */
  const unmount = (el) => { el.replaceChildren(); el.__wfHtml = undefined; };
  /* TMDB görselleri kayıtta w500/w1280/original olarak durur; ekranda 30–170 px gösterilir.
     Çözülmüş görsel bellekte genişlik×yükseklik×4 bayt tutar (w500 poster ≈ 1,5 MB, 4K arka plan ≈ 33 MB),
     bu yüzden her zaman gösterilen boyuta yakın dosya istenir. TMDB her boyutu poster ve arka plan için sunar. */
  const TMDB_RE = /^(https?:\/\/image\.tmdb\.org\/t\/p\/)\w+(\/[^/?#]+)$/;
  const TMDB_W = [92, 154, 185, 342, 500, 780];
  /** TMDB adresini istenen genişliğe çevirir; TMDB dışı adresler olduğu gibi döner. */
  const tmdbAt = (u, w) => { const m = TMDB_RE.exec(u || ''); return m ? `${m[1]}w${w}${m[2]}` : u; };
  /** CSS url() için görsel adresi: eski kayıtlarda görülen çift önekli adresleri ("…/w1280https://…") onarır.
      w verilirse TMDB görseli o genişlikte istenir (bulanık/soluk arka planlar küçük dosyayla aynı görünür). */
  const bgUrl = (u, w) => {
    const clean = String(u || '').replace(/^https?:\/\/image\.tmdb\.org\/t\/p\/\w+(?=https?:\/\/)/, '');
    return (w ? tmdbAt(clean, w) : clean).replace(/'/g, '%27');
  };
  Object.assign(WF, { esc, raw, html, mount, unmount, railPos, part, bgUrl, tmdbAt, TMDB_W });

  /* ---------- DOM ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  function on(root, type, selector, fn, opts) {
    root.addEventListener(type, (e) => {
      const t = e.target && e.target.closest ? e.target.closest(selector) : null;
      if (t && root.contains(t)) fn(e, t);
    }, opts);
  }
  Object.assign(WF, { $, $$, on });

  /* ---------- yardımcılar ---------- */
  const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const uid = () => Math.random().toString(36).slice(2, 9);
  function norm(s) {
    return String(s == null ? '' : s).toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ç/g, 'c').replace(/ö/g, 'o');
  }
  Object.assign(WF, { debounce, sleep, clamp, uid, norm });

  /* ---------- olay yolu ---------- */
  const handlers = {};
  WF.bus = {
    on(ev, fn) { (handlers[ev] = handlers[ev] || new Set()).add(fn); return () => handlers[ev].delete(fn); },
    emit(ev, data) { (handlers[ev] ? [...handlers[ev]] : []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } }); }
  };

  /* ---------- tercihler (yalnız arayüz; izleme verisine dokunmaz) ---------- */
  /** Etkin profil (bootstrap ile aynı kural). Profile özel yerel anahtarlar bunu ek olarak kullanır. */
  WF.profileId = (() => { try { const p = localStorage.getItem('cliffie.profile'); return p && /^[a-z0-9][a-z0-9-]{0,31}$/.test(p) ? p : 'main'; } catch (_) { return 'main'; } })();
  WF.profileKey = (k) => (WF.profileId === 'main' ? k : `${k}:${WF.profileId}`);
  const PREF_KEY = 'wf.prefs.v1';
  const defaults = { theme: 'dark', accent: 'tungsten', libView: 'grid', libGroup: 'lists', libSort: 'recent', autoScan: true, collapsed: {}, density: 'comfortable' };
  let prefCache = null;
  function readPrefs() {
    if (prefCache) return prefCache;
    try { prefCache = { ...defaults, ...(JSON.parse(localStorage.getItem(PREF_KEY) || '{}')) }; } catch (_) { prefCache = { ...defaults }; }
    return prefCache;
  }
  WF.prefs = {
    get: (k) => readPrefs()[k],
    set(k, v) {
      readPrefs()[k] = v;
      try { localStorage.setItem(PREF_KEY, JSON.stringify(prefCache)); } catch (_) { /* depolama dolu olabilir */ }
      WF.bus.emit('pref:' + k, v);
    }
  };
  WF.applyTheme = () => {
    let theme = WF.prefs.get('theme');
    if (theme === 'system') theme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.accent = WF.prefs.get('accent');
  };

  /* ---------- tarih ---------- */
  const DAY = 86400000;
  const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  WF.date = {
    DAY,
    dayStart,
    sameDay: (a, b) => dayStart(a).getTime() === dayStart(b).getTime(),
    addDays: (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; },
    weekStart(d) { const x = dayStart(d); const wd = (x.getDay() + 6) % 7; x.setDate(x.getDate() - wd); return x; },
    locale: () => (WF.lang === 'en' ? 'en-US' : 'tr-TR'),
    fmt(d, opts) { return new Date(d).toLocaleDateString(WF.date.locale(), opts || { day: 'numeric', month: 'short' }); },
    ago(ms) {
      if (!ms) return '';
      const days = Math.floor((dayStart(Date.now()) - dayStart(ms)) / DAY);
      if (days <= 0) return WF.t('time.today');
      if (days === 1) return WF.t('time.yesterday');
      if (days < 7) return WF.t('time.daysAgo', { n: days });
      if (days < 31) return WF.t('time.weeksAgo', { n: Math.floor(days / 7) });
      if (days < 365) return WF.t('time.monthsAgo', { n: Math.floor(days / 30) });
      return WF.t('time.yearsAgo', { n: Math.floor(days / 365) });
    },
    /** Gelecek tarih için kısa ifade: bugün / yarın / 3 gün sonra / 12 Oca */
    until(d) {
      if (!d) return WF.t('time.unknown');
      const days = Math.round((dayStart(d) - dayStart(Date.now())) / DAY);
      if (isNaN(days)) return WF.t('time.unknown');
      if (days <= 0) return WF.t('time.today');
      if (days === 1) return WF.t('time.tomorrow');
      if (days < 14) return WF.t('time.inDays', { n: days });
      return WF.date.fmt(d, { day: 'numeric', month: 'short' });
    }
  };

  /* ---------- i18n ---------- */
  WF.lang = 'tr';
  WF.t = function t(key, params) {
    const dict = (WF.dict && (WF.dict[WF.lang] || WF.dict.tr)) || {};
    let s = dict[key];
    if (s == null && WF.dict && WF.dict.tr) s = WF.dict.tr[key];
    if (s == null) return key;
    if (params) s = s.replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined ? params[k] : m));
    return s;
  };
  WF.setLang = function (lang) {
    if (!WF.dict[lang]) lang = 'tr';
    WF.lang = lang;
    document.documentElement.lang = lang;
    try { window.watchflowAPI.setLanguage(lang); } catch (_) { /* kalıcılık yoksa oturumluk */ }
    WF.bus.emit('lang', lang);
  };

  /* ---------- görsel ---------- */
  const PLACEHOLDER = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="#14191e"/><g fill="none" stroke="#3a424d" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><rect x="62" y="116" width="76" height="68" rx="9"/><path d="M62 134h76M84 116l-8 18M108 116l-8 18"/></g></svg>');
  WF.PLACEHOLDER = PLACEHOLDER;
  const loadedImgs = new Set();
  /* TMDB posterleri srcset + sizes="auto" ile: tarayıcı yerleşimdeki gerçek genişliğe (× DPR) uyan en küçük
     dosyayı seçer (36 px küçük resim → w92, 148 px kart → w185/w342). sizes="auto" yalnız loading="lazy" ile
     çalışır; desteklemeyen tarayıcı 160px varsayar. */
  const tmdbSrcset = (url) => (TMDB_RE.test(url) ? TMDB_W.map((w) => `${tmdbAt(url, w)} ${w}w`).join(', ') : '');
  WF.img = (url, alt, cls) => {
    const set = url ? tmdbSrcset(url) : '';
    return html`<img class="${cls || ''} ${url && !loadedImgs.has(url) ? 'is-loading' : ''}" src="${url || PLACEHOLDER}"${set ? raw(` srcset="${esc(set)}" sizes="auto, 160px"`) : ''} alt="${alt || ''}" loading="lazy" decoding="async" draggable="false">`;
  };
  document.addEventListener('load', (e) => { if (e.target && e.target.tagName === 'IMG') { e.target.classList.remove('is-loading'); loadedImgs.add(e.target.getAttribute('src')); } }, true);
  document.addEventListener('error', (e) => {
    const im = e.target;
    // srcset kalırsa tarayıcı src'yi yok sayar; yedek görsel için ikisi birlikte değişir.
    if (im && im.tagName === 'IMG' && !im.dataset.fb) { im.dataset.fb = '1'; im.removeAttribute('srcset'); im.removeAttribute('sizes'); im.src = PLACEHOLDER; im.classList.remove('is-loading'); }
  }, true);

  /* baskın renk (çekmece parıltısı için); CORS izin vermezse sessizce null */
  const tintCache = new Map();
  WF.tint = function (url) {
    if (!url) return Promise.resolve(null);
    url = tmdbAt(url, 92); // baskın renk için 92 px yeter; tam poster çözülmesin
    if (tintCache.has(url)) return tintCache.get(url);
    const p = new Promise((resolve) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = c.height = 24;
          const x = c.getContext('2d', { willReadFrequently: true });
          x.drawImage(im, 0, 0, 24, 24);
          const d = x.getImageData(0, 0, 24, 24).data;
          let r = 0, g = 0, b = 0, w = 0;
          for (let i = 0; i < d.length; i += 4) {
            const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
            const sat = mx === 0 ? 0 : (mx - mn) / mx;
            const lum = (d[i] + d[i + 1] + d[i + 2]) / 765;
            const wt = (0.15 + sat * 2) * (lum > 0.08 && lum < 0.92 ? 1 : 0.2);
            r += d[i] * wt; g += d[i + 1] * wt; b += d[i + 2] * wt; w += wt;
          }
          resolve(w ? [Math.round(r / w), Math.round(g / w), Math.round(b / w)] : null);
        } catch (_) { resolve(null); }
      };
      im.onerror = () => resolve(null);
      im.src = url;
    });
    tintCache.set(url, p);
    return p;
  };

  /* ---------- ikonlar (24px, çizgi) ---------- */
  const P = {
    home: '<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11h13V9"/><path d="M10 20v-5.5h4V20"/>',
    shelf: '<path d="M4 20.5h16"/><rect x="5" y="4" width="3.5" height="14" rx="1"/><rect x="10" y="6.5" width="3.5" height="11.5" rx="1"/><path d="m15.6 7.6 3.3-.9 3 11.2-3.3.9z"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    // Cliffie: oynat üçgeninin ucu kenardan kopup düşer (cliffhanger)
    logo: '<defs><clipPath id="cfA"><rect width="12.6" height="24"/></clipPath><clipPath id="cfB"><rect x="14.2" width="10" height="24"/></clipPath></defs><path d="M5 3.5V20.5L19.5 12z" fill="currentColor" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" clip-path="url(#cfA)"/><g transform="translate(.7 2) rotate(26 14.2 12)"><path d="M5 3.5V20.5L19.5 12z" fill="currentColor" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" clip-path="url(#cfB)"/></g>',
    playc: '<circle cx="12" cy="12" r="9"/><path d="M10 8.6v6.8l5.6-3.4z" fill="currentColor" stroke-width="1.2"/>',
    checkc: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.7 2.7L16.2 9.5"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    library: '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>',
    network: '<circle cx="18" cy="5.5" r="2.8"/><circle cx="6" cy="12" r="2.8"/><circle cx="18" cy="18.5" r="2.8"/><path d="m8.5 13.4 6.9 3.8M15.5 6.8l-6.9 3.8"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="3.5"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    sliders: '<path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    right: '<path d="m9 18 6-6-6-6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    up: '<path d="m18 15-6-6-6 6"/>',
    star: '<path d="m12 2.5 2.9 6.1 6.6.9-4.8 4.6 1.2 6.6L12 17.5l-5.9 3.2 1.2-6.6L2.5 9.5l6.6-.9z"/>',
    film: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4"/>',
    tv: '<rect x="2.5" y="6" width="19" height="13" rx="2.5"/><path d="m8 2 4 4 4-4"/>',
    spark: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 17v4M17 19h4"/>',
    dice: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1.2" fill="currentColor"/><circle cx="8.5" cy="15.5" r="1.2" fill="currentColor"/>',
    play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
    more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    download: '<path d="M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5M4 20h16"/>',
    upload: '<path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M4 20h16"/>',
    refresh: '<path d="M21 12a9 9 0 0 1-15.4 6.4L3 16m0 0v5m0-5h5M3 12A9 9 0 0 1 18.4 5.6L21 8m0 0V3m0 5h-5"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
    arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    flame: '<path d="M12 22c4 0 7-2.8 7-7 0-3-1.8-5-3.3-6.6C14.3 6.9 13.5 5 13.5 2c-3 1.6-5 4.6-5 7.6 0 .8.2 1.5.4 2.1-1.2-.3-2-1.2-2.4-2.4C5 11 4.8 12.8 5 14.4 5.4 18.9 8.2 22 12 22z"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    bookmark: '<path d="M6 3h12v18l-6-4.5L6 21z"/>',
    book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5M8 7.5h8"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
    link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
    drag: '<circle cx="9" cy="6" r="1.4" fill="currentColor"/><circle cx="15" cy="6" r="1.4" fill="currentColor"/><circle cx="9" cy="12" r="1.4" fill="currentColor"/><circle cx="15" cy="12" r="1.4" fill="currentColor"/><circle cx="9" cy="18" r="1.4" fill="currentColor"/><circle cx="15" cy="18" r="1.4" fill="currentColor"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    sort: '<path d="M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3"/>',
    win_min: '<path d="M5 12h14"/>',
    win_max: '<rect x="5.5" y="5.5" width="13" height="13" rx="1.5"/>',
    win_res: '<path d="M8.5 8.5V5.5h10v10h-3"/><rect x="5.5" y="8.5" width="10" height="10" rx="1.5"/>',
    cloud: '<path d="M7 18a4.5 4.5 0 1 1 .9-8.9A6 6 0 0 1 19.4 11 3.5 3.5 0 0 1 18 18z"/>',
    // istatistik + liste ikonu seçenekleri
    stats: '<path d="M4 20V10M10 20V4M16 20v-7M21.5 20h-19"/>',
    xc: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
    heart: '<path d="M12 20.5s-8-4.6-8-10.4A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8 3.1c0 5.8-8 10.4-8 10.4z"/>',
    trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H4.5v1.5A3.5 3.5 0 0 0 8 11M16 6h3.5v1.5A3.5 3.5 0 0 1 16 11M12 13v4M8.5 20.5h7M9.5 17h5v3.5h-5z"/>',
    flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>',
    gift: '<rect x="3.5" y="8" width="17" height="4" rx="1"/><path d="M5 12v8.5h14V12M12 8v12.5M12 8C10.5 4 7 4.2 7 6.2S10 8 12 8zM12 8c1.5-4 5-3.8 5-1.8S14 8 12 8z"/>',
    ghost: '<path d="M5 21V10a7 7 0 0 1 14 0v11l-2.3-1.8L14.3 21 12 19.2 9.7 21l-2.4-1.8z"/><path d="M9.5 10.5h.01M14.5 10.5h.01"/>',
    coffee: '<path d="M4 9h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6zM17 10.5h1.5a2.5 2.5 0 0 1 0 5H17M8 2.5v3M12 2.5v3"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>'
  };
  /** Listeye seçilebilecek ikonlar (sıra = seçicide görünme sırası) */
  WF.LIST_ICONS = ['playc', 'bookmark', 'checkc', 'pause', 'xc', 'heart', 'star', 'flame', 'trophy', 'flag', 'clock', 'eye', 'moon', 'spark', 'ghost', 'users', 'gift', 'coffee', 'music', 'film', 'tv', 'book', 'layers', 'list'];
  let clipSeq = 0;
  const shape = (name) => (name === 'logo' ? P.logo.replace(/cf([AB])/g, `cf$1${++clipSeq}`) : P[name] || '');
  WF.icon = (name, size = 18, sw = 1.9, extra = '') =>
    raw(`<svg class="ic ${extra}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${shape(name)}</svg>`);
  WF.iconFill = (name, size = 18) => raw(`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`);
  WF.typeIcon = (t) => (t === 'movie' ? 'film' : t === 'tv' ? 'tv' : 'spark');
})();
