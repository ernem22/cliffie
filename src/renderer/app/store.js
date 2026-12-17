/* Watchflow — veri katmanı
   • Tek doğruluk kaynağı: bellekteki kütüphane (main sürecindeki watchlist.json'un aynası)
   • Tüm yazmalar TEK kuyruktan geçer (hızlı art arda dokunuşlar dosyada yarışmasın)
   • Mutasyonlar iyimser: önce ekran, sonra disk; hata olursa diskten yeniden okunur
   • Her mutasyon bir "geri al" kapanışı döndürür */
(function () {
  'use strict';
  const { norm, bus } = WF;
  const api = () => window.watchflowAPI;

  const TYPES = ['movie', 'tv', 'anime'];
  const S = { movie: [], tv: [], anime: [], sliders: { movie: [], tv: [], anime: [] }, loaded: false };

  /* ---------- liste (durum) türleri ---------- */
  const KIND_RULES = [
    ['completed', /izlendi|completed|watched|bitti|tamam|finish/],
    ['watching', /izleniyor|watching|devam/],
    ['planned', /izlenecek|plan|sirada|later|backlog/],
    ['dropped', /birak|drop/],
    // "Yarım kaldı / Yarım Kalanlar" gibi elle tutulan listeler de beklemede sayılır
    ['paused', /beklet|bekleme|hold|pause|ara ver|yarim/]
  ];
  const DEFAULT_NAMES = { watching: 'İzleniyor', planned: 'İzlenecek', completed: 'İzlendi', paused: 'Beklemede' };
  const kindCache = new Map();
  function kind(name) {
    if (kindCache.has(name)) return kindCache.get(name);
    const n = norm(name || '');
    let k = 'other';
    for (const [key, re] of KIND_RULES) if (re.test(n)) { k = key; break; }
    kindCache.set(name, k);
    return k;
  }
  const kindColor = (k) => `var(--st-${k || 'other'})`;
  function statusLabel(name) {
    const k = kind(name);
    const n = norm(name || '');
    const isDefault = ['izleniyor', 'izlenecek', 'izlendi', 'beklemede', 'watching', 'plan to watch', 'planned', 'completed', 'watched', 'to watch', 'on hold'].includes(n);
    return isDefault && DEFAULT_NAMES[k] ? WF.t('kind.' + k) : name || '';
  }

  /* ---------- seçiciler ---------- */
  const items = (type) => (type ? S[type] : [].concat(S.movie, S.tv, S.anime));
  const find = (type, id) => S[type] && S[type].find((i) => String(i.id) === String(id));
  const keyOf = (it) => `${it.type}:${it.id}`;
  const has = (type, id) => !!find(type, id);
  const isSeries = (it) => it.type === 'tv' || it.type === 'anime';

  function lists(type) {
    const out = [];
    const seen = new Set();
    [...(S.sliders[type] || [])].sort((a, b) => (a.index || 0) - (b.index || 0)).forEach((s) => {
      seen.add(s.name);
      out.push({ id: s.id, name: s.name, kind: kind(s.name), label: statusLabel(s.name), icon: s.icon || null, declared: true });
    });
    (S[type] || []).forEach((it) => {
      if (it.status && !seen.has(it.status)) {
        seen.add(it.status);
        out.push({ id: 'ghost:' + it.status, name: it.status, kind: kind(it.status), label: statusLabel(it.status), icon: null, declared: false });
      }
    });
    out.forEach((l) => { l.count = (S[type] || []).filter((i) => i.status === l.name).length; });
    return out;
  }
  function listName(type, k) {
    const l = lists(type).find((x) => x.kind === k);
    if (l) return l.name;
    return DEFAULT_NAMES[k] || DEFAULT_NAMES.planned;
  }
  const kindOfItem = (it) => kind(it.status);

  /* ---------- kenar çubuğu listeleri ----------
     Temel üç tür (izleniyor/izlenecek/izlendi) türler arası tek düğmede toplanır; diğer her liste
     (Fav, Bırakılanlar, Yarım kaldı…) adıyla ayrı düğmedir. İkon listenin kaydında durur (senkronla taşınır). */
  const BASE_KINDS = ['watching', 'planned', 'completed'];
  const KIND_ICON = { watching: 'playc', planned: 'bookmark', completed: 'checkc', paused: 'pause', dropped: 'xc', other: 'list' };
  function sideLists() {
    const groups = new Map();
    BASE_KINDS.forEach((k) => groups.set('kind:' + k, { key: 'kind:' + k, kind: k, names: [], label: WF.t('kind.' + k), count: 0, icon: null }));
    TYPES.forEach((ty) => lists(ty).forEach((l) => {
      const key = BASE_KINDS.includes(l.kind) ? 'kind:' + l.kind : 'name:' + l.name;
      let g = groups.get(key);
      if (!g) { g = { key, kind: l.kind, names: [], label: l.label, count: 0, icon: null }; groups.set(key, g); }
      if (!g.names.includes(l.name)) g.names.push(l.name);
      g.count += l.count;
      if (!g.icon && l.icon) g.icon = l.icon;
    }));
    return [...groups.values()].map((g) => ({ ...g, icon: g.icon || KIND_ICON[g.kind] || 'list' }));
  }
  const isDone = (it) => kind(it.status) === 'completed';

  function seasonsOf(it) {
    return (it.seasons || []).filter((s) => (s.episodeCount || (s.episodes && s.episodes.length) || 0) > 0 && s.seasonNumber !== 0)
      .map((s) => ({ ...s, episodeCount: s.episodeCount || s.episodes.length }))
      .sort((a, b) => a.seasonNumber - b.seasonNumber);
  }
  const epKey = (s, e) => `s${s}e${e}`;
  const totalEps = (it) => seasonsOf(it).reduce((n, s) => n + s.episodeCount, 0);
  function episodeInfo(it, sn, en) {
    const s = (it.seasons || []).find((x) => x.seasonNumber === sn);
    return s && s.episodes ? s.episodes.find((x) => x.episodeNumber === en) : null;
  }
  /** Bölüm yayınlandı mı? Yalnız tarih (TMDB) → saat dilimi payı 1 gün; tam zaman (AniList) → tam karşılaştırma. */
  function airedInfo(info, now = Date.now()) {
    if (!info || !info.airDate) return true;
    const d = new Date(info.airDate);
    if (isNaN(d)) return true;
    return d.getTime() <= now + (String(info.airDate).length > 10 ? 0 : 86400000);
  }
  const aired = (it, sn, en) => airedInfo(episodeInfo(it, sn, en));
  /** Sezon listesindeki yayınlanmış bölüm sayısı (yeni bölüm sinyalinin taban çizgisi için). */
  function airedCount(seasons) {
    const now = Date.now();
    let n = 0;
    seasonsOf({ seasons }).forEach((s) => {
      const by = new Map((s.episodes || []).map((x) => [x.episodeNumber, x]));
      for (let e = 1; e <= s.episodeCount; e++) if (airedInfo(by.get(e), now)) n++;
    });
    return n;
  }
  function nextEp(it) {
    const w = new Set(it.watchedEpisodes || []);
    for (const s of seasonsOf(it)) {
      for (let e = 1; e <= s.episodeCount; e++) if (!w.has(epKey(s.seasonNumber, e))) return { season: s.seasonNumber, episode: e, seasonName: s.seasonName };
    }
    return null;
  }
  /**
   * İlerleme. total/watched/pct YALNIZ yayınlanmış bölümler üzerinden (duyurulmuş ama
   * yayınlanmamış bölümler yüzdeyi düşürmesin). done = bilinen tüm bölümler izlendi.
   * caughtUp = yayınlanan her şey izlendi, sıradaki bölüm henüz yayınlanmadı (izleniyor'da kalır).
   * fresh = yayınlanmış ama izlenmemiş bölüm sayısı.
   */
  function progress(it) {
    if (!isSeries(it)) { const done = isDone(it); return { total: 1, watched: done ? 1 : 0, pct: done ? 100 : 0, next: null, done, hasData: true, known: 1, upcoming: 0, fresh: 0, caughtUp: false, nextAirDate: null }; }
    const set = new Set(it.watchedEpisodes || []);
    const now = Date.now();
    let known = 0, airedN = 0, watched = 0, watchedAired = 0, next = null, nextInfo = null;
    seasonsOf(it).forEach((s) => {
      const by = new Map((s.episodes || []).map((x) => [x.episodeNumber, x]));
      for (let e = 1; e <= s.episodeCount; e++) {
        const info = by.get(e);
        const a = airedInfo(info, now);
        const w = set.has(epKey(s.seasonNumber, e));
        known++;
        if (a) airedN++;
        if (w) { watched++; if (a) watchedAired++; }
        else if (!next) { next = { season: s.seasonNumber, episode: e, seasonName: s.seasonName }; nextInfo = info || null; }
      }
    });
    if (!known) {
      const n = (it.watchedEpisodes || []).length;
      return { total: 0, watched: n, pct: 0, next: null, done: false, hasData: false, known: 0, upcoming: 0, fresh: 0, caughtUp: false, nextAirDate: null };
    }
    const done = watched >= known;
    const caughtUp = !done && !!next && !airedInfo(nextInfo, now);
    return {
      total: airedN, watched: watchedAired, pct: airedN ? Math.round((watchedAired / airedN) * 100) : 0,
      next, done, hasData: true, known, upcoming: known - airedN, fresh: airedN - watchedAired,
      caughtUp, nextAirDate: caughtUp && nextInfo ? nextInfo.airDate : null
    };
  }

  /* ---------- takip sinyalleri ---------- */
  const STALE_DAYS = 21;      // bu kadar gündür dokunulmamış "izleniyor" dizi yarım kalmış sayılır
  const RECAP_DAYS = 30;      // bu kadar aradan sonra detayda "önceki bölümde" gösterilir
  /** Son gerçek izleme (ya da "devam et" ile yeniden ele alma) zamanı. */
  function lastWatchAt(it) {
    let latest = epEpisodeEpoch(it);
    const r = it.resumedAt ? new Date(it.resumedAt).getTime() : 0;
    if (r > latest) latest = r;
    return latest || lastActivity(it);
  }
  /** Yarım kalmış: izleniyor, sıradaki bölüm yayında, uzun süredir dokunulmamış. */
  function isStale(it, p = progress(it)) {
    if (!isSeries(it) || kind(it.status) !== 'watching' || !p.next || p.caughtUp) return false;
    return Date.now() - lastWatchAt(it) > STALE_DAYS * 86400000;
  }
  /** İzlendi'deki diziye yeni bölüm/sezon geldi (taban çizgisinden sonra yayınlanmış, izlenmemiş). */
  function hasNew(it, p = progress(it)) {
    if (!isSeries(it) || kind(it.status) !== 'completed' || it.seenAired == null) return false;
    return p.fresh > 0 && p.total > Number(it.seenAired);
  }
  /** Son izlenen bölüm (özet için). */
  function lastWatchedEp(it) {
    let best = null, at = 0;
    Object.entries(it.episodeWatchedAt || {}).forEach(([k, v]) => {
      const t = new Date(v).getTime(); const m = /^s(\d+)e(\d+)$/.exec(k);
      if (!m || isNaN(t)) return;
      const c = { season: +m[1], episode: +m[2], at: t };
      // aynı anda işaretlenenlerde (kademeli işaretleme) en ileri bölüm
      if (!best || t > at || (t === at && (c.season > best.season || (c.season === best.season && c.episode > best.episode)))) { at = t; best = c; }
    });
    return best;
  }
  function lastActivity(it) {
    let latest = 0;
    const take = (v) => { const t = v ? new Date(v).getTime() : 0; if (t > latest) latest = t; };
    take(it.updatedAt); take(it.watchedAt);
    if (it.episodeWatchedAt) Object.values(it.episodeWatchedAt).forEach(take);
    if (!latest) take(it.dateAdded);
    return latest;
  }
  const epEpisodeEpoch = (it) => {
    let latest = 0;
    if (it.episodeWatchedAt) Object.values(it.episodeWatchedAt).forEach((v) => { const t = new Date(v).getTime(); if (t > latest) latest = t; });
    return latest;
  };

  /* ---------- yükleme ---------- */
  async function load() {
    const wl = await api().getWatchlist();
    if (!wl || wl.error) throw new Error((wl && wl.error) || 'watchlist okunamadı');
    TYPES.forEach((t) => { S[t] = (wl[t] || []).map((it) => { it.type = t; return it; }); S.sliders[t] = (wl.sliders && wl.sliders[t]) || []; });
    S.loaded = true;
    bus.emit('store:change');
    return S;
  }

  /* ---------- yazma kuyruğu ---------- */
  let chain = Promise.resolve();
  function enqueue(fn) { const p = chain.then(fn); chain = p.catch(() => {}); return p; }
  const whenIdle = () => chain;

  async function recover(err) {
    console.error('[store]', err);
    WF.ui && WF.ui.toast(WF.t('err.save'), { type: 'error' });
    try { await load(); } catch (_) { /* ekran eski haliyle kalır */ }
  }

  const basePatch = (it) => ({ id: it.id, type: it.type, title: it.title, imageUrl: it.imageUrl, year: it.year, dateAdded: it.dateAdded });
  const SNAP_FIELDS = ['status', 'watchedEpisodes', 'episodeWatchedAt', 'watchedAt', 'userRating', 'notes', 'rewatchCount', 'journal', 'resumedAt', 'seenAired', 'partialEps'];
  function snapshot(it) {
    const o = {};
    SNAP_FIELDS.forEach((f) => { if (it[f] !== undefined) o[f] = JSON.parse(JSON.stringify(it[f])); });
    return o;
  }

  /** İzlenmiş sayılan bölümlerin "yarım" kaydını düşür; değiştiyse yeni nesneyi döndürür. */
  function prunePartial(it, watchedList) {
    const p = it.partialEps;
    if (!p || !Object.keys(p).length) return null;
    const w = new Set(watchedList || it.watchedEpisodes || []);
    const keep = {};
    let changed = false;
    Object.entries(p).forEach(([k, v]) => { if (w.has(k)) changed = true; else keep[k] = v; });
    return changed ? keep : null;
  }
  /** Alanları hemen belleğe yaz, sonra kuyruktan diske gönder. */
  function commit(it, fields) {
    if (fields.watchedEpisodes && fields.partialEps === undefined) { const pp = prunePartial(it, fields.watchedEpisodes); if (pp) fields.partialEps = pp; }
    Object.assign(it, fields, { updatedAt: new Date().toISOString() });
    bus.emit('store:change');
    return enqueue(async () => {
      const r = await api().addToWatchlist({ ...basePatch(it), ...fields });
      if (!r || !r.success) throw new Error((r && r.error) || 'kaydedilemedi');
    }).catch(recover);
  }
  /** Eski bir anlık görüntüye dön (geri al). Silinmiş alanlar için null göndermek yerine boş değer yazar. */
  function restore(it, snap) {
    const fields = {};
    SNAP_FIELDS.forEach((f) => {
      if (snap[f] !== undefined) fields[f] = snap[f];
      else if (f === 'watchedEpisodes') fields[f] = [];
      else if (f === 'episodeWatchedAt' || f === 'journal' || f === 'partialEps') fields[f] = {};
      else if (f === 'resumedAt') fields[f] = null;
    });
    return commit(it, fields);
  }
  const undoer = (it, snap) => () => restore(it, snap);

  /* ---------- mutasyonlar ---------- */
  function autoStatus(it, wasKind) {
    // izleme ilerledikçe liste kendiliğinden doğru yere gider
    const p = progress(it);
    const k = kind(it.status);
    const f = {};
    if (isSeries(it) && p.hasData) {
      if (p.done && k !== 'completed') { f.status = listName(it.type, 'completed'); f.watchedAt = new Date().toISOString(); }
      else if (!p.done && p.watched > 0 && (k === 'planned' || k === 'completed')) { f.status = listName(it.type, 'watching'); if (k === 'completed') f.watchedAt = null; }
    }
    return f;
  }

  function applyEpisodeLocal(it, sn, en, watched) {
    const set = new Set(it.watchedEpisodes || []);
    const at = { ...(it.episodeWatchedAt || {}) };
    const now = new Date().toISOString();
    seasonsOf(it).forEach((s) => {
      for (let e = 1; e <= s.episodeCount; e++) {
        const id = epKey(s.seasonNumber, e);
        const before = s.seasonNumber < sn || (s.seasonNumber === sn && e <= en);
        const after = s.seasonNumber > sn || (s.seasonNumber === sn && e >= en);
        if (watched && before) { set.add(id); if (!at[id]) at[id] = now; }
        if (!watched && after) { set.delete(id); delete at[id]; }
      }
    });
    if (!seasonsOf(it).length) { const id = epKey(sn, en); if (watched) { set.add(id); at[id] = now; } else { set.delete(id); delete at[id]; } }
    return { watchedEpisodes: [...set], episodeWatchedAt: at };
  }

  function setEpisode(it, sn, en, watched) {
    const snap = snapshot(it);
    const local = applyEpisodeLocal(it, sn, en, watched);
    Object.assign(it, local, { updatedAt: new Date().toISOString() });
    const extra = autoStatus(it, kind(snap.status));
    Object.assign(it, extra);
    const pp = prunePartial(it);
    if (pp) it.partialEps = pp;
    bus.emit('store:change');
    enqueue(async () => {
      // bölüm yazımı için ana sürecin kademeli (cascade) kuralını kullan; ardından yalnız fark varsa durumu yaz
      const r = await api().updateEpisodeStatus({ mediaId: it.id, mediaType: it.type, seasonNumber: sn, episodeNumber: en, isWatched: watched });
      if (!r || !r.success) throw new Error((r && r.error) || 'bölüm kaydedilemedi');
      if (Object.keys(extra).length || pp) {
        const patch = { ...basePatch(it), status: it.status };
        if (it.watchedAt !== undefined) patch.watchedAt = it.watchedAt;
        if (pp) patch.partialEps = pp;
        const r2 = await api().addToWatchlist(patch);
        if (!r2 || !r2.success) throw new Error((r2 && r2.error) || 'durum kaydedilemedi');
      }
    }).catch(recover);
    return { undo: undoer(it, snap), completed: !!extra.status && kind(extra.status) === 'completed' };
  }
  /* ---------- yarım bırakılan bölüm ----------
     partialEps: { 's1e3': { at: ISO, min?: dakika } }. İzlendi sayılmaz (ilerleme/sıradaki değişmez);
     bölüm izlenince kayıt kendiliğinden düşer. */
  function partialOf(it, sn, en) {
    const k = epKey(sn, en);
    const p = it && it.partialEps && it.partialEps[k];
    return p && !(it.watchedEpisodes || []).includes(k) ? p : null;
  }
  /** min: sayı = kaldığın dakika, null = dakika bilinmiyor, false = yarım kaydını kaldır */
  function setPartial(it, sn, en, min) {
    const snap = snapshot(it);
    const map = { ...(it.partialEps || {}) };
    const k = epKey(sn, en);
    if (min === false) delete map[k];
    else map[k] = Number(min) > 0 ? { at: new Date().toISOString(), min: Math.round(Number(min)) } : { at: new Date().toISOString() };
    const fields = { partialEps: map };
    // yarım bırakmak başlamak demek: izlenecekteyse izleniyora geçer
    if (min !== false && kind(it.status) === 'planned') fields.status = listName(it.type, 'watching');
    commit(it, fields);
    return { undo: undoer(it, snap) };
  }
  function markNext(it) {
    const n = nextEp(it);
    if (!n) return null;
    const res = setEpisode(it, n.season, n.episode, true);
    return { ...res, season: n.season, episode: n.episode };
  }
  function setSeason(it, sn, watched) {
    const snap = snapshot(it);
    const set = new Set(it.watchedEpisodes || []);
    const at = { ...(it.episodeWatchedAt || {}) };
    const now = new Date().toISOString();
    seasonsOf(it).forEach((s) => {
      const hit = watched ? s.seasonNumber <= sn : s.seasonNumber >= sn;
      if (!hit) return;
      for (let e = 1; e <= s.episodeCount; e++) {
        const id = epKey(s.seasonNumber, e);
        if (watched) { set.add(id); if (!at[id]) at[id] = now; } else { set.delete(id); delete at[id]; }
      }
    });
    const fields = { watchedEpisodes: [...set], episodeWatchedAt: at };
    Object.assign(it, fields);
    Object.assign(fields, autoStatus(it, kind(snap.status)));
    commit(it, fields);
    return { undo: undoer(it, snap) };
  }
  function setStatus(it, name) {
    if (!name || name === it.status) return null;
    const snap = snapshot(it);
    const fields = { status: name };
    const k = kind(name);
    if (k === 'completed') {
      fields.watchedAt = new Date().toISOString();
      if (isSeries(it) && seasonsOf(it).length) {
        const set = new Set(it.watchedEpisodes || []);
        const at = { ...(it.episodeWatchedAt || {}) };
        seasonsOf(it).forEach((s) => { for (let e = 1; e <= s.episodeCount; e++) { const id = epKey(s.seasonNumber, e); set.add(id); if (!at[id]) at[id] = fields.watchedAt; } });
        fields.watchedEpisodes = [...set]; fields.episodeWatchedAt = at;
      }
    } else if (kind(snap.status) === 'completed') {
      fields.watchedAt = null;
    }
    commit(it, fields);
    return { undo: undoer(it, snap) };
  }
  function markComplete(it) { return setStatus(it, listName(it.type, 'completed')); }
  function rewatch(it) {
    const snap = snapshot(it);
    const fields = { rewatchCount: (it.rewatchCount || 0) + 1, journal: archiveHistory(it) };
    if (isSeries(it)) {
      fields.watchedEpisodes = []; fields.episodeWatchedAt = {}; fields.partialEps = {}; fields.status = listName(it.type, 'watching'); fields.watchedAt = null;
    } else {
      fields.watchedAt = new Date().toISOString();
    }
    commit(it, fields);
    return { undo: undoer(it, snap) };
  }
  function setRating(it, n) {
    const snap = snapshot(it);
    it.userRating = n; it.updatedAt = new Date().toISOString();
    bus.emit('store:change');
    enqueue(async () => {
      const r = await api().updateContentRating({ mediaId: it.id, mediaType: it.type, rating: n });
      if (!r || !r.success) throw new Error('puan kaydedilemedi');
    }).catch(recover);
    return { undo: undoer(it, snap) };
  }
  function setNotes(it, text) { return commit(it, { notes: text }); }

  /* ---------- günlük ----------
     journal: { 'YYYY-MM-DD': { note?, rating?, rewatch?, with?, eps?: ['s1e2'], hidden? } }
     Seanslar izleme geçmişinden (episodeWatchedAt / watchedAt) türetilir; journal yalnız
     notu, seans puanını, yeniden izlemeyi ve ilerlemeye işlenmemiş bölümleri taşır. */
  const pad = (n) => String(n).padStart(2, '0');
  function dayKey(d) { const x = new Date(d); return isNaN(x) ? '' : `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; }
  function dayDate(key) { const [y, m, d] = String(key).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); }
  /** Seçilen gün için kayıt zamanı: bugünse şimdi, geçmişse o günün öğlesi (saat dilimi kaymasın). */
  function dayIso(key) {
    if (key === dayKey(new Date())) return new Date().toISOString();
    const d = dayDate(key); d.setHours(12, 0, 0, 0); return d.toISOString();
  }
  const cleanEntry = (e) => {
    const o = {};
    if (e.note && String(e.note).trim()) o.note = String(e.note).trim();
    if (e.rating) o.rating = Math.max(1, Math.min(5, Math.round(e.rating)));
    if (e.rewatch) o.rewatch = true;
    if (e.with && String(e.with).trim()) o.with = String(e.with).trim().slice(0, 80);
    if (e.eps && e.eps.length) o.eps = [...new Set(e.eps)];
    if (e.hidden) o.hidden = true;
    return o;
  };
  /** Silinmek üzere olan izleme geçmişini (yeniden izlemeden önce) günlüğe taşı. */
  function archiveHistory(it) {
    const j = JSON.parse(JSON.stringify(it.journal || {}));
    if (isSeries(it)) {
      Object.entries(it.episodeWatchedAt || {}).forEach(([ep, at]) => {
        const k = dayKey(at); if (!k) return;
        const e = j[k] || (j[k] = {});
        e.eps = [...new Set([...(e.eps || []), ep])];
      });
    } else if (it.watchedAt) {
      const k = dayKey(it.watchedAt);
      if (k && !j[k]) j[k] = { eps: ['film'] };
    }
    return j;
  }
  /** Tek günün kaydını yaz/sil (null = sil). */
  function setJournal(it, key, entry) {
    const snap = snapshot(it);
    const j = JSON.parse(JSON.stringify(it.journal || {}));
    const c = entry ? cleanEntry(entry) : null;
    if (c && Object.keys(c).length) j[key] = c; else delete j[key];
    commit(it, { journal: j });
    return { undo: undoer(it, snap) };
  }
  /**
   * Bir seansı günlüğe yaz: isteğe bağlı olarak ilerlemeye de işler (tek yazma, tek geri al).
   * @param o { day, eps:[{s,e}], mark, rewatch, note, rating, with, prevDay? }
   */
  function logSession(it, o) {
    const snap = snapshot(it);
    const key = o.day || dayKey(new Date());
    const at = dayIso(key);
    const fields = {};
    let j = JSON.parse(JSON.stringify(it.journal || {}));
    if (o.prevDay && o.prevDay !== key && j[o.prevDay]) { j[key] = { ...j[o.prevDay], ...(j[key] || {}) }; delete j[o.prevDay]; }
    const prev = j[key] || {};
    const entry = { ...prev, note: o.note, rating: o.rating, with: o.with, rewatch: !!o.rewatch, hidden: false };
    const ids = (o.eps || []).map((x) => epKey(x.s, x.e));
    if (isSeries(it)) {
      const set = new Set(it.watchedEpisodes || []);
      const fresh = ids.filter((id) => !set.has(id));
      if (o.mark && fresh.length) {
        const times = { ...(it.episodeWatchedAt || {}) };
        fresh.forEach((id) => { set.add(id); times[id] = at; });
        fields.watchedEpisodes = [...set]; fields.episodeWatchedAt = times;
        Object.assign(it, fields);
        Object.assign(fields, autoStatus(it, kind(snap.status)));
        if (fields.status && kind(fields.status) === 'completed') fields.watchedAt = at;
      }
      // ilerlemeye işlenmeyen (ya da zaten izlenmiş) bölümler günlükte tutulur
      const logged = o.mark ? ids.filter((id) => !fresh.includes(id)) : ids;
      entry.eps = [...new Set([...(prev.eps || []), ...logged])];
    } else {
      const done = kind(it.status) === 'completed';
      if (o.mark && !done) {
        fields.status = listName(it.type, 'completed'); fields.watchedAt = at;
      } else if (done && o.rewatch) {
        j = { ...archiveHistory({ ...it, journal: j }) };
        fields.rewatchCount = (it.rewatchCount || 0) + 1;
        if (!it.watchedAt || new Date(at) >= new Date(it.watchedAt)) fields.watchedAt = at;
        else entry.eps = ['film'];
      } else if (!o.mark || done) {
        entry.eps = ['film'];
      }
    }
    const c = cleanEntry(entry);
    if (Object.keys(c).length) j[key] = c; else delete j[key];
    fields.journal = j;
    commit(it, fields);
    return { undo: undoer(it, snap), key };
  }

  async function add(entry, statusName) {
    const type = entry.type;
    const status = statusName || listName(type, 'planned');
    const base = {
      id: entry.id, type, title: entry.title, year: entry.year || '', imageUrl: entry.imageUrl || null, status,
      rating: entry.rating != null ? entry.rating : entry.voteAverage != null ? entry.voteAverage : entry.score != null ? entry.score : undefined,
      overview: entry.overview || entry.description || undefined
    };
    if (base.rating === undefined) delete base.rating;
    if (base.overview === undefined) delete base.overview;
    await enqueue(async () => {
      const r = await api().addToWatchlist(base);
      if (!r || !r.success) throw new Error((r && r.error) || 'eklenemedi');
    });
    await load();
    const it = find(type, entry.id);
    if (it) enrich(it);
    return it;
  }

  /** Eksik zenginleştirme: puan, özet, tür etiketleri, sezon/bölüm. Durumu asla değiştirmez. */
  const enriching = new Set();
  async function enrich(it, { force } = {}) {
    const k = keyOf(it);
    if (enriching.has(k)) return;
    enriching.add(k);
    try {
      const patch = {};
      const needMeta = force || it.rating == null || !it.overview || !it.genres || !it.genres.length;
      if (needMeta) {
        try {
          const d = it.type === 'anime' ? await api().getAnimeDetails(it.id) : await api().getMovieTVDetails(it.id, it.type);
          if (d) {
            const r = d.voteAverage || d.vote_average || d.score;
            if (r && it.rating == null) patch.rating = r;
            const ov = d.overview || (typeof d.description === 'string' ? d.description : d.description && d.description.en);
            if (ov && !it.overview) patch.overview = String(ov).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '');
            const g = (d.genres || []).map((x) => (typeof x === 'string' ? x : x && x.name)).filter(Boolean);
            if (g.length && !(it.genres && it.genres.length)) patch.genres = g;
            const bd = d.backdropUrl || (d.backdrop_path ? `https://image.tmdb.org/t/p/w1280${d.backdrop_path}` : d.bannerImage);
            if (bd && !it.backdropUrl) patch.backdropUrl = bd;
          }
        } catch (_) { /* ağ yoksa sonra denenir */ }
      }
      if (isSeries(it) && (force || !seasonsOf(it).length)) {
        try {
          const data = it.type === 'tv' ? await api().getTvShowSeasons(it.id) : await api().getAnimeSeasons(it.id);
          const ap = airPatch(it, data);
          if (ap) {
            Object.assign(patch, ap);
            if (data && data.overview && !it.overview && !patch.overview) patch.overview = data.overview;
            if (data && data.backdropUrl && !it.backdropUrl && !patch.backdropUrl) patch.backdropUrl = data.backdropUrl;
          }
        } catch (_) { /* detay açılınca tekrar denenir */ }
      }
      if (Object.keys(patch).length) await writeMeta(it, patch);
    } finally { enriching.delete(k); }
  }

  /**
   * Sezon verisinden yazılacak yayın alanları. "Yeni bölüm" taban çizgisi (seenAired) ilk kez
   * burada kurulur: önceden bölüm verisi varsa ESKİ veriye göre (aradaki yeni bölümler sinyal
   * versin), hiç yoksa yeni veriye göre (ilk yüklemede her şey "yeni" görünmesin).
   */
  function airPatch(it, data) {
    const seasons = Array.isArray(data) ? data : data && Array.isArray(data.seasons) ? data.seasons : null;
    if (!seasons || !seasons.length || !seasonsOf({ seasons }).length) return null;
    const patch = { seasons, totalSeasons: (data && data.totalSeasons) || seasons.length, airSyncedAt: new Date().toISOString() };
    if (data && data.airStatus !== undefined) patch.airStatus = data.airStatus;
    if (data && data.airSig) patch.airSig = data.airSig;
    if (it.seenAired == null) patch.seenAired = totalEps(it) ? airedCount(it.seasons) : airedCount(seasons);
    return patch;
  }
  /** Meta yazımı: updatedAt'e dokunmaz (senkronda kullanıcı değişikliğini ezmesin). */
  async function writeMeta(it, patch) {
    Object.assign(it, patch);
    bus.emit('store:change', { meta: true, key: keyOf(it) });
    await enqueue(async () => {
      const r = await api().addToWatchlist({ ...basePatch(it), ...patch, metaOnly: true });
      if (r && r.success === false) throw new Error(r.error || 'kaydedilemedi');
    });
  }
  /**
   * Arka plan tazelemesinden gelen sezon verisini yaz (çağıran, airSig değiştiğinde çağırır).
   * Durum değiştirilmez; durum yalnız kullanıcı izledikçe değişir.
   * Dönüş: yazıldı mı, bu yazımla yeni bölüm sinyali doğdu mu.
   */
  async function applyAir(it, data) {
    const ap = airPatch(it, data);
    if (!ap) return { changed: false };
    const hadNew = hasNew(it);
    await writeMeta(it, ap);
    return { changed: true, gotNew: !hadNew && hasNew(it) };
  }

  /* ---------- takip eylemleri ---------- */
  /** Yarım kalanı yeniden ele al: "son dokunma" yenilenir, devam et listesine döner. */
  function resume(it) {
    const snap = snapshot(it);
    commit(it, { resumedAt: new Date().toISOString() });
    return { undo: undoer(it, snap) };
  }
  /** Beklemeye al: "Beklemede" listesi yoksa oluşturur. */
  async function pause(it) {
    const { type, id } = it;
    if (!lists(type).some((l) => l.kind === 'paused')) await addList(type, WF.t('kind.paused'));
    const cur = find(type, id);
    return cur ? setStatus(cur, listName(type, 'paused')) : null;
  }
  /** Yarım kalanı yeniden izlemeye al (beklemedeyse İzleniyor'a taşır). */
  function resumeHalfway(it) {
    const snap = snapshot(it);
    const fields = { resumedAt: new Date().toISOString() };
    if (kind(it.status) !== 'watching') { fields.status = listName(it.type, 'watching'); if (kind(it.status) === 'completed') fields.watchedAt = null; }
    commit(it, fields);
    return { undo: undoer(it, snap) };
  }
  /** Bırak: "Bırakıldı" listesi yoksa oluşturur. */
  async function drop(it) {
    const { type, id } = it;
    if (!lists(type).some((l) => l.kind === 'dropped')) await addList(type, WF.t('kind.dropped'));
    const cur = find(type, id);
    return cur ? setStatus(cur, listName(type, 'dropped')) : null;
  }
  /**
   * Yarım kalanlar: uzun süredir dokunulmamış "izleniyor" diziler + beklemedeki (elle "yarım"
   * listesine konmuş dahil) diziler. En son izlenen önce (dönmesi en kolay olan).
   */
  function halfway() {
    const out = [];
    items().forEach((it) => {
      if (!isSeries(it)) return;
      const k = kind(it.status);
      if (k !== 'watching' && k !== 'paused') return;
      const p = progress(it);
      if (k === 'watching' && !isStale(it, p)) return;
      if (p.done) return;
      // gerçek izleme zamanı (bölüm/yeniden ele alma); düzenleme tarihi "izleme" sayılmaz
      const r = it.resumedAt ? new Date(it.resumedAt).getTime() : 0;
      const since = Math.max(epEpisodeEpoch(it), isNaN(r) ? 0 : r) || null;
      out.push({ it, p, since, paused: k === 'paused' });
    });
    // izleme geçmişi olanlar önce (dönmesi en kolay), en yeni en üstte; hiç başlanmayanlar sonda
    return out.sort((a, b) => (b.since || 0) - (a.since || 0) || a.it.title.localeCompare(b.it.title));
  }

  /* ---------- kopya kayıtlar ----------
     Aynı türde aynı kimlikle iki kayıt geçersizdir: tüm işlemler ilkini günceller, ikincisi
     hayalet kalır. Birleştirme kayıpsızdır: ilerlemesi en fazla (eşitse en yeni) kayıt temel
     alınır; izlenen bölümler, izleme zamanları ve günlük birleşir; eksik not/puan tamamlanır. */
  function duplicates() {
    const groups = [];
    TYPES.forEach((t) => {
      const by = new Map();
      S[t].forEach((it) => { const k = String(it.id); (by.get(k) || by.set(k, []).get(k)).push(it); });
      by.forEach((arr) => { if (arr.length > 1) groups.push(arr); });
    });
    return groups;
  }
  function mergeGroup(arr) {
    const score = (x) => [(x.watchedEpisodes || []).length + (x.watchedAt ? 1 : 0), new Date(x.updatedAt || x.dateAdded || 0).getTime()];
    const sorted = [...arr].sort((a, b) => { const sa = score(a), sb = score(b); return sb[0] - sa[0] || sb[1] - sa[1]; });
    const base = JSON.parse(JSON.stringify(sorted[0]));
    sorted.slice(1).forEach((o) => {
      base.watchedEpisodes = [...new Set([...(base.watchedEpisodes || []), ...(o.watchedEpisodes || [])])];
      base.episodeWatchedAt = { ...(o.episodeWatchedAt || {}), ...(base.episodeWatchedAt || {}) };
      const j = { ...(o.journal || {}) };
      Object.entries(base.journal || {}).forEach(([d, e]) => { j[d] = { ...(j[d] || {}), ...e }; });
      if (Object.keys(j).length) base.journal = j;
      ['notes', 'userRating', 'overview', 'backdropUrl', 'genres', 'rating', 'resumedAt'].forEach((f) => { if (base[f] == null && o[f] != null) base[f] = o[f]; });
      if (!(base.seasons && base.seasons.length) && o.seasons && o.seasons.length) base.seasons = o.seasons;
      base.rewatchCount = Math.max(base.rewatchCount || 0, o.rewatchCount || 0) || undefined;
      const da = [base.dateAdded, o.dateAdded].filter(Boolean).sort()[0];
      if (da) base.dateAdded = da;
    });
    if (base.rewatchCount === undefined) delete base.rewatchCount;
    base.updatedAt = new Date().toISOString();
    return base;
  }
  /** Tüm kopyaları birleştir (tek tam yazma; öncesinde yedek alınır). */
  async function mergeDuplicates() {
    const n = duplicates().length;
    if (!n) return 0;
    try { if (api().backupWatchlistBeforeImport) await api().backupWatchlistBeforeImport(); } catch (_) { /* yedek alınamasa da birleştirme kayıpsız */ }
    await mutateLists((wl) => {
      TYPES.forEach((t) => {
        const by = new Map();
        wl[t].forEach((it) => { const k = String(it.id); (by.get(k) || by.set(k, []).get(k)).push(it); });
        const out = [];
        const done = new Set();
        wl[t].forEach((it) => {
          const k = String(it.id);
          if (done.has(k)) return;
          done.add(k);
          const arr = by.get(k);
          out.push(arr.length > 1 ? mergeGroup(arr) : it);
        });
        wl[t] = out;
      });
    });
    return n;
  }

  /** Yeni bölüm sinyalini kapat (daha yeni bölüm gelirse yeniden doğar). */
  function dismissNew(it) {
    const snap = snapshot(it);
    commit(it, { seenAired: progress(it).total });
    return { undo: undoer(it, snap) };
  }
  /** Yeni sezona başla: İzlendi → İzleniyor (izlenmiş bölümler korunur). */
  function startNew(it) {
    const snap = snapshot(it);
    commit(it, { status: listName(it.type, 'watching'), watchedAt: null, seenAired: progress(it).total });
    return { undo: undoer(it, snap) };
  }

  async function remove(it) {
    const full = JSON.parse(JSON.stringify(it));
    S[it.type] = S[it.type].filter((x) => x !== it);
    bus.emit('store:change');
    await enqueue(async () => {
      const r = await api().removeFromWatchlist(Number(it.id), it.type);
      if (r && r.success === false) throw new Error(r.error);
    }).catch(recover);
    return {
      undo: async () => {
        await enqueue(async () => { await api().addToWatchlist({ ...full, type: full.type }); });
        await load();
      }
    };
  }

  /* ---------- liste yönetimi (tam yazma; kuyrukta) ---------- */
  async function mutateLists(fn) {
    await enqueue(async () => {
      const fresh = await api().getWatchlist();
      if (!fresh || fresh.error) throw new Error('okunamadı');
      fresh.sliders = fresh.sliders && !Array.isArray(fresh.sliders) ? fresh.sliders : {};
      TYPES.forEach((t) => { fresh.sliders[t] = fresh.sliders[t] || []; fresh[t] = fresh[t] || []; });
      fn(fresh);
      const r = await api().updateWatchlist(fresh);
      if (!r || r.success === false || r.error) throw new Error((r && r.error) || 'kaydedilemedi');
    }).catch(recover);
    await load();
  }
  const addList = (type, name) => mutateLists((wl) => {
    const idx = wl.sliders[type].reduce((m, s) => Math.max(m, s.index || 0), -1) + 1;
    wl.sliders[type].push({ id: `${type}-slider-${Date.now()}`, name: name.trim(), index: idx });
  });
  const renameList = (type, oldName, name) => mutateLists((wl) => {
    const s = wl.sliders[type].find((x) => x.name === oldName);
    if (s) s.name = name.trim();
    wl[type].forEach((it) => { if (it.status === oldName) it.status = name.trim(); });
  });
  const deleteList = (type, name, moveTo) => mutateLists((wl) => {
    wl.sliders[type] = wl.sliders[type].filter((x) => x.name !== name).map((x, i) => ({ ...x, index: i }));
    wl[type].forEach((it) => { if (it.status === name) it.status = moveTo; });
  });
  /** Adı verilen listelerin (tüm türlerde) ikonunu ayarlar; icon boşsa varsayılana döner. */
  const setListIcon = (names, icon) => mutateLists((wl) => {
    TYPES.forEach((ty) => {
      const sl = wl.sliders[ty];
      // Kaydı olmayan (yalnız yapımların kullandığı) liste ikon alabilsin diye düzene eklenir
      names.forEach((n) => {
        if (!sl.some((x) => x.name === n) && wl[ty].some((it) => it.status === n)) {
          sl.push({ id: `${ty}-slider-${Date.now()}-${sl.length}`, name: n, index: sl.length });
        }
      });
      sl.forEach((x) => { if (!names.includes(x.name)) return; if (icon) x.icon = icon; else delete x.icon; });
    });
  });
  const reorderLists = (type, names) => mutateLists((wl) => {
    const byName = new Map(wl.sliders[type].map((s) => [s.name, s]));
    wl.sliders[type] = names.map((n, i) => ({ ...(byName.get(n) || { id: `${type}-slider-${Date.now()}-${i}`, name: n }), index: i }));
  });

  /** Toplu: seçilen öğelere durum ata */
  async function bulkStatus(list, name) {
    const snaps = list.map((it) => [it, snapshot(it)]);
    list.forEach((it) => setStatus(it, name));
    return { undo: async () => { snaps.forEach(([it, sn]) => restore(it, sn)); } };
  }
  async function bulkRemove(list) {
    const fulls = list.map((it) => JSON.parse(JSON.stringify(it)));
    for (const it of list) await remove(it);
    return { undo: async () => { for (const f of fulls) await enqueue(async () => { await api().addToWatchlist(f); }); await load(); } };
  }

  // Başka cihazdan gelen senkron değişikliği: bekleyen yazmalar bitince listeyi yeniden oku
  window.addEventListener('watchflow:remote-change', WF.debounce(() => {
    if (!S.loaded) return;
    whenIdle().then(load).then(() => bus.emit('sync:remote')).catch(() => { /* sonraki tazelemede */ });
  }, 300));

  WF.store = {
    TYPES, state: S, load, items, find, has, keyOf, isSeries, lists, listName, kind, kindColor, kindOfItem, statusLabel, isDone,
    seasonsOf, totalEps, nextEp, progress, lastActivity, epEpisodeEpoch, aired, episodeInfo, epKey,
    setEpisode, markNext, partialOf, setPartial, setSeason, setStatus, markComplete, rewatch, setRating, setNotes, add, enrich, remove,
    dayKey, dayDate, dayIso, setJournal, logSession,
    addList, renameList, deleteList, reorderLists, setListIcon, sideLists, KIND_ICON, bulkStatus, bulkRemove, whenIdle, snapshot, restore,
    STALE_DAYS, RECAP_DAYS, lastWatchAt, isStale, hasNew, lastWatchedEp, applyAir, resume, pause, dismissNew, startNew,
    resumeHalfway, drop, halfway, duplicates, mergeDuplicates
  };
})();
