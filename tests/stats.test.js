'use strict';
// İstatistik ekranı hesabı + liste ikonları (kayıtta korunur, senkronda taşınır, kenar çubuğunda gruplanır).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const Core = require('../core/watchlist-core.js');

/** core + strings + store + stats'ı sahte bir pencerede yükler; doc store'a okunur. */
async function loadApp(doc) {
  const el = () => ({ dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {} });
  const document = { documentElement: el(), body: el(), createElement: el, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  const mem = new Map();
  let saved = JSON.parse(JSON.stringify(doc));
  const ctx = {
    console, document, setTimeout, clearTimeout,
    localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    navigator: { language: 'tr-TR' },
    addEventListener() {}
  };
  ctx.window = ctx;
  ctx.watchflowAPI = {
    getWatchlist: async () => JSON.parse(JSON.stringify(saved)),
    updateWatchlist: async (wl) => { saved = JSON.parse(JSON.stringify(wl)); return { success: true }; }
  };
  vm.createContext(ctx);
  for (const m of ['core', 'strings', 'store', 'stats']) vm.runInContext(read('src', 'renderer', 'app', m + '.js'), ctx, { filename: m + '.js' });
  ctx.WF.lang = 'tr';
  await ctx.WF.store.load();
  return { WF: ctx.WF, saved: () => saved };
}

const sliders = (names) => names.map((name, i) => ({ id: `s-${name}-${i}`, name, index: i }));
const DOC = {
  movie: [
    { id: 1, title: 'Eski Film', year: 1957, status: 'İzlendi', dateAdded: '2025-05-11T10:00:00Z', userRating: 5, rating: 6.0, watchedAt: '2025-06-01T21:00:00Z' },
    { id: 2, title: 'Yeni Film', year: 2014, status: 'İzlendi', dateAdded: '2025-06-01T10:00:00Z', userRating: 1, rating: 8.5 },
    { id: 3, title: 'Bekleyen', year: 2020, status: 'İzlenecek', dateAdded: '2025-07-01T10:00:00Z' },
    { id: 4, title: 'Favori', year: 2011, status: 'Fav', dateAdded: '2025-07-01T10:00:00Z' }
  ],
  tv: [
    { id: 10, title: 'Uzun Dizi', year: 2012, status: 'İzlendi', dateAdded: '2025-05-12T10:00:00Z', watchedEpisodes: ['s1e1', 's1e2', 's1e3', 's1e4', 's1e5'],
      episodeWatchedAt: { s1e1: '2026-03-01T10:00:00Z', s1e2: '2026-03-02T10:00:00Z', s1e3: '2026-03-03T09:00:00Z', s1e4: '2026-03-03T10:00:00Z', s1e5: '2026-03-03T11:00:00Z' } },
    { id: 11, title: 'Bırakılan', year: 2016, status: 'Bırakılanlar', dateAdded: '2025-05-12T10:00:00Z', watchedEpisodes: ['s1e1'] }
  ],
  anime: [
    { id: 20, title: 'Toplu', year: 2015, status: 'İzlendi', dateAdded: '2025-05-12T10:00:00Z', watchedEpisodes: ['s1e1', 's1e2', 's1e3', 's1e4'],
      // "hepsini izledim" ile aynı anda işaretlenmiş: etkinlik sayılmaz
      episodeWatchedAt: { s1e1: '2026-01-01T12:00:00Z', s1e2: '2026-01-01T12:00:00Z', s1e3: '2026-01-01T12:00:00Z', s1e4: '2026-01-01T12:00:00Z' } }
  ],
  sliders: {
    movie: sliders(['İzlendi', 'İzlenecek', 'Fav']),
    tv: sliders(['İzleniyor', 'İzlenecek', 'İzlendi', 'Bırakılanlar']),
    anime: sliders(['İzleniyor', 'İzlenecek', 'İzlendi'])
  }
};

test('core: liste ikonu normalize ve birleştirmede korunur, geçersizi atılır', () => {
  const doc = { movie: [], tv: [], anime: [], sliders: { movie: [{ id: 'a', name: 'Fav', icon: 'heart' }, { id: 'b', name: 'X', icon: '<svg onload=1>' }] } };
  const n = Core.normalizeWatchlist(doc);
  assert.equal(n.sliders.movie[0].icon, 'heart');
  assert.equal('icon' in n.sliders.movie[1], false);
  const local = { ...doc, slidersUpdatedAt: '2026-01-02T00:00:00Z' };
  const remote = { movie: [], tv: [], anime: [], sliders: { movie: [{ id: 'a', name: 'Fav' }] }, slidersUpdatedAt: '2026-01-01T00:00:00Z' };
  const m = Core.mergeWatchlists(local, remote);
  assert.equal(m.sliders.movie.find((s) => s.name === 'Fav').icon, 'heart', 'yeni düzen ikonu taşımalı');
});

test('kenar çubuğu: üç temel tür türler arası tek düğme, diğer listeler adıyla ayrı, ikon varsayılanı türden', async () => {
  const { WF } = await loadApp(DOC);
  const g = WF.store.sideLists();
  assert.deepEqual([...g.map((x) => x.key)], ['kind:watching', 'kind:planned', 'kind:completed', 'name:Fav', 'name:Bırakılanlar']);
  assert.equal(g.find((x) => x.key === 'kind:completed').count, 4);
  assert.equal(g.find((x) => x.key === 'name:Fav').icon, 'list');
  assert.equal(g.find((x) => x.key === 'name:Bırakılanlar').icon, 'xc');
  for (const x of g) assert.ok(WF.LIST_ICONS.includes(x.icon) || x.icon === 'list', x.icon + ' seçicide yok');
});

test('liste ikonu: tüm türlerdeki aynı adlı listelere yazılır, sıfırlanınca kalkar; kaydı olmayan listeye düzen eklenir', async () => {
  const doc = JSON.parse(JSON.stringify(DOC));
  doc.anime.push({ id: 21, title: 'Hayalet', year: 2001, status: 'Yarım kaldı', dateAdded: '2025-05-12T10:00:00Z' });
  const { WF, saved } = await loadApp(doc);
  await WF.store.setListIcon(['İzlendi'], 'trophy');
  for (const ty of ['movie', 'tv', 'anime']) assert.equal(saved().sliders[ty].find((s) => s.name === 'İzlendi').icon, 'trophy', ty);
  assert.equal(WF.store.sideLists().find((x) => x.key === 'kind:completed').icon, 'trophy');
  await WF.store.setListIcon(['Yarım kaldı'], 'ghost');
  assert.equal(saved().sliders.anime.find((s) => s.name === 'Yarım kaldı').icon, 'ghost');
  assert.equal(saved().sliders.movie.some((s) => s.name === 'Yarım kaldı'), false, 'kullanılmayan türe eklenmez');
  await WF.store.setListIcon(['İzlendi'], null);
  assert.equal('icon' in saved().sliders.movie.find((s) => s.name === 'İzlendi'), false);
});

test('istatistik: süre tahmini, bitirme, puan ayrışması, on yıl, en eski', async () => {
  const { WF } = await loadApp(DOC);
  const M = WF.stats.MIN;
  const r = WF.stats.compute(WF.store.items(), WF.store, Date.parse('2026-06-01T12:00:00Z'));
  assert.equal(r.films, 2);
  assert.equal(r.eps, 10);
  assert.equal(r.mins, 2 * M.movie + 6 * M.tv + 4 * M.anime);
  assert.equal(r.seriesDone, 2);
  assert.equal(r.started, 3);
  assert.equal(r.dropped, 1);
  assert.equal(r.completion, 67);
  assert.equal(r.rated, 2);
  assert.equal(r.avg, 3);
  assert.deepEqual([...r.loved.map((x) => x.title)], ['Eski Film']); // 10 vs 6.0
  assert.deepEqual([...r.cold.map((x) => x.title)], ['Yeni Film']); // 2 vs 8.5
  assert.equal(r.oldest.title, 'Eski Film');
  assert.equal(r.favDecade.decade, 2010);
  assert.equal(r.journeys[0].it.title, 'Uzun Dizi');
  assert.equal(r.queueN, 1);
  assert.equal(r.queueMins, M.movie);
  assert.equal(r.since, Date.parse('2025-05-11T10:00:00Z'));
});

test('istatistik etkinliği: toplu işaretleme sayılmaz; rekor gün, seri, bu yıl', async () => {
  const { WF } = await loadApp(DOC);
  const a = WF.stats.compute(WF.store.items(), WF.store, Date.parse('2026-06-01T12:00:00Z')).activity;
  assert.ok(a, 'etkinlik olmalı');
  assert.equal(a.n, 6); // 5 bölüm + 1 film; 4 toplu bölüm hariç
  assert.equal(a.yearEps, 5);
  assert.equal(a.yearFilms, 0);
  assert.equal(a.best.title, 'Uzun Dizi');
  assert.equal(a.best.n, 3);
  assert.equal(a.streak, 3);
  assert.equal(a.nightPct, null, '20 olaydan az: gece oranı gösterilmez');
});

test('istatistik etkinliği: az kayıtla gizlenir', async () => {
  const doc = JSON.parse(JSON.stringify(DOC));
  doc.tv[0].episodeWatchedAt = {}; doc.movie[0].watchedAt = undefined;
  const { WF } = await loadApp(doc);
  assert.equal(WF.stats.compute(WF.store.items(), WF.store).activity, null);
});

test('bağlama: gezinme, yükleyici, palet, metinler, stil', () => {
  assert.match(read('src', 'renderer', 'renderer.js'), /'calendar', 'stats', 'settings'/);
  assert.match(read('src', 'renderer', 'index.html'), /css\/stats\.css/);
  const app = read('src', 'renderer', 'app', 'app.js');
  assert.match(app, /\{ id: 'stats', icon: 'stats' \}/);
  assert.match(app, /\/\^\[1-7\]\$\//);
  assert.match(app, /s\.sideLists\(\)/);
  assert.match(read('src', 'renderer', 'app', 'search.js'), /WF\.nav\.go\('stats'\)/);
  const str = read('src', 'renderer', 'app', 'strings.js');
  const keys = [...read('src', 'renderer', 'app', 'stats.js').matchAll(/t\('(stx\.[a-zA-Z]+|nav\.stats)'/g)].map((m) => m[1]);
  assert.ok(keys.length > 20);
  for (const k of new Set(keys)) assert.equal(str.split(`'${k}':`).length - 1, 2, `${k} tr+en olmalı`);
});
