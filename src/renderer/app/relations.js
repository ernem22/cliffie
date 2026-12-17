/* Watchflow — ilişki servisi
   Anime: ön hikaye / devam / yan hikaye (AniList→Kitsu→Jikan). Film: TMDB koleksiyonu. Öneriler: TMDB.
   Sonuçlar localStorage'da önbelleklenir (izleme verisine hiç yazmaz → veri güvenliği riski yok).
   Kütüphane arka planda yavaşça taranır; ilişkiler yoksa Bağlantılar ekranı "taranıyor" der. */
(function () {
  'use strict';
  const { bus, sleep } = WF;
  const KEY = 'wf.rel.v2';
  const TTL = 21 * 86400000;
  const NEG_TTL = 20 * 60000;

  /** Hikaye bağı sayılan ilişkiler (kümeleri bunlar kurar) */
  const NOISE = new Set(['SPECIAL', 'MUSIC', 'TV_SHORT', 'CM', 'PV']);
  const STORY = new Set(['SEQUEL', 'PREQUEL', 'SIDE_STORY', 'PARENT', 'SPIN_OFF', 'ALTERNATIVE', 'SUMMARY', 'COLLECTION']);
  const ORDER = ['PREQUEL', 'PARENT', 'COLLECTION', 'SEQUEL', 'SIDE_STORY', 'SPIN_OFF', 'ALTERNATIVE', 'SUMMARY', 'RECOMMENDATION', 'SOURCE', 'ADAPTATION', 'CHARACTER', 'OTHER'];

  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) { cache = {}; }
  const persist = WF.debounce(() => {
    try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch (_) {
      // dolduysa en eski yarısını at
      const keys = Object.keys(cache).sort((a, b) => cache[a].t - cache[b].t);
      keys.slice(0, Math.ceil(keys.length / 2)).forEach((k) => delete cache[k]);
      try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch (__) { /* vazgeç */ }
    }
  }, 600);

  const k = (type, id) => `${type}:${id}`;
  const fresh = (e) => e && Date.now() - e.t < (e.err ? NEG_TTL : TTL);
  const api = () => window.watchflowAPI;
  const inflight = new Map();

  function annotate(type, groups) {
    return (groups || []).map((g) => ({
      relation: g.relation, collectionName: g.collectionName,
      entries: (g.entries || []).map((e) => ({ ...e, type: e.type || (type === 'anime' ? 'anime' : type) }))
    })).filter((g) => g.entries.length);
  }

  async function fetchGroups(type, id, light) {
    if (type === 'anime') return annotate('anime', await api().getAnimeRelations(id));
    if (typeof api().getMediaRelations !== 'function') return [];
    return annotate(type, await api().getMediaRelations(id, type, { light }));
  }

  /** Bir öğenin ilişki grupları (önbellek → ağ). light: yalnız koleksiyon (tarama) */
  async function get(type, id, { force, light } = {}) {
    const key = k(type, id);
    const hit = cache[key];
    if (!force && fresh(hit) && !(hit.light && !light)) return hit.g;
    if (inflight.has(key)) return inflight.get(key);
    const p = (async () => {
      try {
        const g = await fetchGroups(type, id, !!light);
        cache[key] = { t: Date.now(), g, light: !!light && type !== 'anime' };
        persist(); bus.emit('rel:update', key);
        return g;
      } catch (err) {
        cache[key] = { t: Date.now(), g: (hit && hit.g) || [], err: true };
        persist();
        return (hit && hit.g) || [];
      } finally { inflight.delete(key); }
    })();
    inflight.set(key, p);
    return p;
  }
  const cached = (type, id) => { const e = cache[k(type, id)]; return e && !e.err ? e.g : null; };
  /** Eski sürümde item.relations olarak saklanmış anime ilişkilerini önbelleğe al */
  function seedLegacy() {
    WF.store.items('anime').forEach((it) => {
      if (Array.isArray(it.relations) && it.relations.length && !cache[k('anime', it.id)]) {
        cache[k('anime', it.id)] = { t: Date.now() - TTL / 2, g: annotate('anime', it.relations) };
      }
    });
    persist();
  }

  /* ---------- arka plan taraması ---------- */
  const scan = { running: false, total: 0, done: 0, stop: false };
  function todo() {
    const list = [];
    WF.store.items('anime').forEach((it) => { if (!fresh(cache[k('anime', it.id)])) list.push(it); });
    WF.store.items('movie').forEach((it) => { if (!fresh(cache[k('movie', it.id)])) list.push(it); });
    return list;
  }
  async function scanLibrary({ force } = {}) {
    if (scan.running) return;
    if (force) Object.keys(cache).forEach((key) => { if (key.startsWith('anime:') || key.startsWith('movie:')) delete cache[key]; });
    const list = todo();
    scan.running = true; scan.stop = false; scan.total = list.length; scan.done = 0;
    bus.emit('rel:progress', { ...scan });
    for (const it of list) {
      if (scan.stop) break;
      if (!WF.store.has(it.type, it.id)) { scan.done++; continue; }
      await get(it.type, it.id, { light: true });
      scan.done++;
      bus.emit('rel:progress', { ...scan });
      if (scan.done < scan.total) await sleep(it.type === 'anime' ? 1150 : 380);
    }
    scan.running = false;
    bus.emit('rel:progress', { ...scan });
    bus.emit('rel:done');
  }
  const stopScan = () => { scan.stop = true; };

  /* ---------- kümeler (franchise) ---------- */
  function graph() {
    const parent = new Map();
    const nodes = new Map();
    const find = (a) => { while (parent.get(a) !== a) { parent.set(a, parent.get(parent.get(a))); a = parent.get(a); } return a; };
    const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
    const ensure = (key, data) => { if (!parent.has(key)) parent.set(key, key); if (!nodes.has(key) || (data && data.inLib)) nodes.set(key, { ...(nodes.get(key) || {}), ...data }); };

    WF.store.items().forEach((it) => {
      const key = WF.store.keyOf(it);
      const groups = cached(it.type, it.id);
      if (!groups) return;
      ensure(key, { key, type: it.type, id: it.id, title: it.title, imageUrl: it.imageUrl, year: it.year, inLib: true, item: it });
      groups.forEach((g) => {
        if (!STORY.has(g.relation)) return;
        g.entries.forEach((e) => {
          const ek = k(e.type, e.id);
          const lib = WF.store.find(e.type, e.id);
          if (!lib && NOISE.has(e.format)) return;
          ensure(ek, lib
            ? { key: ek, type: e.type, id: e.id, title: lib.title, imageUrl: lib.imageUrl, year: lib.year, inLib: true, item: lib }
            : { key: ek, type: e.type, id: e.id, title: e.title, imageUrl: e.imageUrl, year: e.year, format: e.format, episodes: e.episodes, inLib: false, entry: e });
          union(key, ek);
        });
      });
    });

    const byRoot = new Map();
    nodes.forEach((n, key) => { const r = find(key); (byRoot.get(r) || byRoot.set(r, []).get(r)).push(n); });
    const clusters = [];
    byRoot.forEach((list) => {
      const own = list.filter((n) => n.inLib);
      if (list.length < 2 || !own.length) return;
      list.sort((a, b) => (Number(a.year) || 9999) - (Number(b.year) || 9999) || String(a.title).localeCompare(String(b.title)));
      const done = own.filter((n) => WF.store.isDone(n.item)).length;
      const last = own.reduce((m, n) => Math.max(m, WF.store.lastActivity(n.item)), 0);
      clusters.push({ id: list[0].key, title: list[0].title, nodes: list, owned: own.length, missing: list.length - own.length, done, last, type: list[0].type });
    });
    clusters.sort((a, b) => (b.missing > 0) - (a.missing > 0) || b.last - a.last);
    return clusters;
  }

  /** "Devamını kaçırma": izlediğin/izlediğin şeylerin kütüphanende olmayan devamları */
  function suggestions({ limit = 20 } = {}) {
    const out = new Map();
    WF.store.items().forEach((it) => {
      const kd = WF.store.kindOfItem(it);
      if (kd !== 'completed' && kd !== 'watching') return;
      const groups = cached(it.type, it.id);
      if (!groups) return;
      groups.forEach((g) => {
        const isSeq = g.relation === 'SEQUEL';
        const isCol = g.relation === 'COLLECTION';
        if (!isSeq && !isCol) return;
        g.entries.forEach((e) => {
          if (e.format === 'MUSIC') return;
          if (WF.store.has(e.type, e.id)) return;
          if (isCol && it.year && e.year && Number(e.year) < Number(it.year)) return; // yalnız sonrası
          const key = k(e.type, e.id);
          const prev = out.get(key);
          const score = WF.store.lastActivity(it) + (kd === 'completed' ? 1 : 0);
          if (!prev || prev.score < score) out.set(key, { key, entry: e, from: it, relation: g.relation, collectionName: g.collectionName, score });
        });
      });
    });
    return [...out.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  }

  WF.rel = { STORY, ORDER, get, cached, seedLegacy, scan, scanLibrary, stopScan, graph, suggestions, todoCount: () => todo().length };
})();
