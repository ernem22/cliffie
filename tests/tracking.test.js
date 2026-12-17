'use strict';
// Yeni bölüm takibi: meta yazımı, birleştirme, API dönüşümleri ve store sinyalleri.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const Core = require('../core/watchlist-core');
const ApiClient = require('../core/api-client');

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();
const ymd = (ms) => iso(ms).slice(0, 10);

/* ---------- core ---------- */

test('metaOnly yazımı updatedAt ve kullanıcı alanlarını korur, silinmiş öğeyi geri eklemez', () => {
  let wl = Core.createEmptyWatchlist({ nowMs: 1000 });
  wl = Core.addToWatchlist(wl, { id: 5, type: 'tv', title: 'X', status: 'İzleniyor', dateAdded: '2026-01-01T00:00:00.000Z' }, { nowIso: '2026-01-02T00:00:00.000Z' });
  const next = Core.addToWatchlist(wl, {
    id: 5, type: 'tv', title: 'X', dateAdded: '2026-06-01T00:00:00.000Z', metaOnly: true,
    seasons: [{ seasonNumber: 1, episodeCount: 2 }], airStatus: 'ongoing', airSig: 'a|1', airSyncedAt: '2026-06-01T00:00:00.000Z', seenAired: 2
  }, { nowIso: '2026-06-01T00:00:00.000Z' });
  const it = next.tv[0];
  assert.equal(it.updatedAt, '2026-01-02T00:00:00.000Z');
  assert.equal(it.dateAdded, '2026-01-01T00:00:00.000Z');
  assert.equal(it.status, 'İzleniyor');
  assert.equal(it.airSig, 'a|1');
  assert.equal(it.seenAired, 2);
  assert.equal(it.metaOnly, undefined, 'bayrak kaydedilmemeli');

  const ghost = Core.addToWatchlist(wl, { id: 99, type: 'tv', title: 'Y', metaOnly: true, seasons: [] });
  assert.equal(ghost.tv.length, 1);
});

test('birleştirme: kullanıcı değişikliği kazanır ama daha yeni yayın bilgisi korunur; seenAired yalnız ileri gider', () => {
  const base = { type: 'tv', title: 'X', dateAdded: '2026-01-01T00:00:00.000Z' };
  // A: bölüm işaretledi (daha yeni updatedAt), eski sezon verisi
  const a = { ...base, id: 1, updatedAt: '2026-03-02T00:00:00.000Z', watchedEpisodes: ['s1e1', 's1e2'], seasons: [{ seasonNumber: 1, episodeCount: 2 }], airSyncedAt: '2026-01-05T00:00:00.000Z', airSig: 'old', seenAired: 2 };
  // B: arka planda tazeledi (updatedAt dokunulmadı), yeni sezon geldi
  const b = { ...base, id: 1, updatedAt: '2026-03-01T00:00:00.000Z', watchedEpisodes: ['s1e1'], seasons: [{ seasonNumber: 1, episodeCount: 2 }, { seasonNumber: 2, episodeCount: 8 }], airSyncedAt: '2026-03-03T00:00:00.000Z', airSig: 'new', seenAired: 1 };
  const wa = { ...Core.createEmptyWatchlist({ nowMs: 1 }), tv: [a] };
  const wb = { ...Core.createEmptyWatchlist({ nowMs: 1 }), tv: [b] };
  const m = Core.mergeWatchlists(wa, wb);
  const it = m.tv.find((x) => x.id === 1);
  assert.deepEqual(it.watchedEpisodes, ['s1e1', 's1e2'], 'kullanıcı değişikliği korunmalı');
  assert.equal(it.seasons.length, 2, 'yeni sezon bilgisi korunmalı');
  assert.equal(it.airSig, 'new');
  assert.equal(it.seenAired, 2);
});

/* ---------- API dönüşümleri ---------- */

function fakeFetch(routes, log) {
  return async (url) => {
    log.push(url);
    const u = new URL(url);
    const key = u.pathname.replace(/^.*\/3/, '') + (u.searchParams.get('append_to_response') ? '?' + u.searchParams.get('append_to_response') : '');
    const body = routes[key];
    if (body === undefined) return { ok: false, status: 404, json: async () => ({}) };
    if (body === 429) return { ok: false, status: 429, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => body };
  };
}

test('TMDB sezonları 10\'arlı append_to_response gruplarıyla çeker ve yayın imzası üretir', async () => {
  const seasons = Array.from({ length: 12 }, (_, i) => ({ season_number: i + 1, episode_count: 2, name: 'S' + (i + 1) }));
  const show = { id: 7, name: 'Show', status: 'Returning Series', number_of_seasons: 12, number_of_episodes: 24, seasons: [{ season_number: 0, episode_count: 3 }, ...seasons], next_episode_to_air: { id: 900, season_number: 12, episode_number: 2, air_date: '2027-01-10' }, last_episode_to_air: { id: 899 } };
  const ep = (n) => ({ episodes: [{ id: n * 10 + 1, episode_number: 1, name: 'a', air_date: '2020-01-01' }, { id: n * 10 + 2, episode_number: 2, name: 'b', air_date: '2020-01-08' }] });
  const chunk = (from, to) => { const o = { ...show }; for (let n = from; n <= to; n++) o['season/' + n] = ep(n); return o; };
  const routes = {
    '/tv/7': show,
    '/tv/7?season/1,season/2,season/3,season/4,season/5,season/6,season/7,season/8,season/9,season/10': chunk(1, 10),
    '/tv/7?season/11,season/12': chunk(11, 12)
  };
  const log = [];
  const tmdb = ApiClient.createTmdbClient({ apiKey: 'k', fetchFn: fakeFetch(routes, log) });
  const r = await tmdb.getTvShowSeasons(7);
  assert.equal(log.length, 3, '1 dizi + 2 sezon grubu isteği');
  assert.equal(r.seasons.length, 12);
  assert.equal(r.seasons[11].episodes[1].airDate, '2020-01-08');
  assert.equal(r.airStatus, 'ongoing');
  assert.equal(r.airSig, 'Returning Series|12|24|899|900|2027-01-10');
  assert.deepEqual(r.nextEpisode, { season: 12, episode: 2, airDate: '2027-01-10' });

  const info = await tmdb.getTvAirInfo(7);
  assert.equal(info.airSig, r.airSig);
});

test('TMDB sezon grubu alınamazsa hata fırlatır (yarım sezon listesi yazılmasın)', async () => {
  const show = { id: 8, status: 'Ended', seasons: [{ season_number: 1, episode_count: 1 }] };
  const tmdb = ApiClient.createTmdbClient({ apiKey: 'k', fetchFn: fakeFetch({ '/tv/8': show, '/tv/8?season/1': 429 }, []) });
  await assert.rejects(() => tmdb.getTvShowSeasons(8), /429/);
});

test('AniList: yayını süren animede bölüm sayısı ve tarihler takvimden türetilir', async () => {
  const now = Math.floor(Date.now() / 1000);
  const media = {
    id: 21, title: { romaji: 'Anime' }, episodes: null, status: 'RELEASING',
    nextAiringEpisode: { episode: 6, airingAt: now + 3 * 86400 },
    airingSchedule: { nodes: [{ episode: 6, airingAt: now + 3 * 86400 }, { episode: 7, airingAt: now + 10 * 86400 }] }
  };
  const anilist = ApiClient.createAnilistClient({ fetchFn: async () => ({ ok: true, json: async () => ({ data: { Media: media } }) }) });
  const r = await anilist.getAnimeSeasons(21);
  assert.equal(r.seasons.length, 1);
  assert.equal(r.seasons[0].episodeCount, 7);
  assert.deepEqual(r.seasons[0].episodes.map((e) => e.episodeNumber), [6, 7]);
  assert.equal(r.airStatus, 'ongoing');
  assert.ok(r.airSig.startsWith('RELEASING|0|6|'));

  const done = ApiClient.createAnilistClient({ fetchFn: async () => ({ ok: true, json: async () => ({ data: { Media: { id: 3, title: { romaji: 'B' }, episodes: 12, status: 'FINISHED', nextAiringEpisode: null, airingSchedule: { nodes: [] } } } }) }) });
  const d = await done.getAnimeSeasons(3);
  assert.equal(d.seasons[0].episodeCount, 12);
  assert.equal(d.seasons[0].episodes, undefined);
  assert.equal(d.airStatus, 'ended');
});

/* ---------- store sinyalleri (tarayıcı modülü, sahte ortamda) ---------- */

function loadStore(api) {
  const handlers = {};
  const WF = {
    norm: (s) => String(s).toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i'),
    bus: { emit: () => {}, on: () => {} },
    t: (k) => ({ 'kind.paused': 'Beklemede', 'kind.watching': 'İzleniyor' }[k] || k),
    debounce: (fn) => fn
  };
  const ctx = { WF, window: { watchflowAPI: api, addEventListener: (n, f) => { handlers[n] = f; } }, console, Date, Promise, Set, Map, JSON, Math, Number, String, Object, Array, isNaN, RegExp };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/app/store.js'), 'utf8'), ctx);
  return WF.store;
}

function memApi(wl) {
  let doc = Core.normalizeWatchlist(wl);
  return {
    get doc() { return doc; },
    getWatchlist: async () => JSON.parse(JSON.stringify(doc)),
    addToWatchlist: async (item) => { doc = Core.addToWatchlist(doc, item); return { success: true }; },
    updateWatchlist: async (next) => { doc = Core.normalizeWatchlist(next); return { success: true }; },
    updateEpisodeStatus: async () => ({ success: true })
  };
}

const eps = (n, airedUntil, start = Date.now() - 100 * DAY) => Array.from({ length: n }, (_, i) => ({ episodeNumber: i + 1, airDate: ymd(i < airedUntil ? start + i * 7 * DAY : Date.now() + (i - airedUntil + 2) * 7 * DAY) }));

test('ilerleme yalnız yayınlanmışları sayar; yetişince "bekleniyor" olur ama İzleniyor\'da kalır', async () => {
  const api = memApi({ tv: [{ id: 1, title: 'A', status: 'İzleniyor', seasons: [{ seasonNumber: 1, episodeCount: 10, episodes: eps(10, 8) }], watchedEpisodes: Array.from({ length: 8 }, (_, i) => `s1e${i + 1}`), episodeWatchedAt: { s1e8: iso(Date.now() - DAY) } }] });
  const S = loadStore(api);
  await S.load();
  const it = S.find('tv', 1);
  const p = S.progress(it);
  assert.equal(p.total, 8);
  assert.equal(p.pct, 100);
  assert.equal(p.upcoming, 2);
  assert.equal(p.caughtUp, true);
  assert.equal(p.done, false);
  assert.equal(S.kindOfItem(it), 'watching');
  assert.equal(S.isStale(it), false);
});

test('yarım kalan: 21 günden uzun dokunulmamış, sıradaki bölüm yayında; devam et ve beklet', async () => {
  const api = memApi({ tv: [{ id: 2, title: 'B', status: 'İzleniyor', seasons: [{ seasonNumber: 1, episodeCount: 5, episodes: eps(5, 5) }], watchedEpisodes: ['s1e1', 's1e2'], episodeWatchedAt: { s1e1: iso(Date.now() - 40 * DAY), s1e2: iso(Date.now() - 40 * DAY) } }] });
  const S = loadStore(api);
  await S.load();
  let it = S.find('tv', 2);
  assert.equal(S.isStale(it), true);
  const lw = S.lastWatchedEp(it);
  assert.equal(`${lw.season}x${lw.episode}`, '1x2', 'aynı anda işaretlenenlerde en ileri bölüm');

  S.resume(it);
  assert.equal(S.isStale(it), false);
  await S.whenIdle();
  assert.ok(api.doc.tv[0].resumedAt, 'resumedAt kaydedilmeli');

  await S.pause(it);
  await S.whenIdle();
  it = S.find('tv', 2);
  assert.equal(S.kindOfItem(it), 'paused');
  assert.ok(api.doc.sliders.tv.some((s) => s.name === 'Beklemede'), 'Beklemede listesi oluşturulmalı');
});

test('yeni bölüm sinyali: taban çizgisi eski veriden kurulur, yoksay ile kapanır, başla ile İzleniyor\'a geçer', async () => {
  const old = [{ seasonNumber: 1, episodeCount: 3, episodes: eps(3, 3) }];
  const api = memApi({ tv: [{ id: 3, title: 'C', status: 'İzlendi', seasons: old, watchedEpisodes: ['s1e1', 's1e2', 's1e3'], updatedAt: '2026-01-01T00:00:00.000Z' }] });
  const S = loadStore(api);
  await S.load();
  let it = S.find('tv', 3);
  assert.equal(S.hasNew(it), false);

  const fresh = { airSig: 'x', airStatus: 'ongoing', seasons: [...old, { seasonNumber: 2, episodeCount: 4, episodes: eps(4, 2, Date.now() - 20 * DAY) }] };
  const r = await S.applyAir(it, fresh);
  assert.equal(r.changed, true);
  assert.equal(r.gotNew, true);
  assert.equal(it.seenAired, 3);
  assert.equal(S.hasNew(it), true);
  assert.equal(S.progress(it).fresh, 2);
  assert.equal(api.doc.tv[0].updatedAt, '2026-01-01T00:00:00.000Z', 'meta yazımı updatedAt değiştirmemeli');

  const d = S.dismissNew(it);
  assert.equal(S.hasNew(it), false);
  d.undo();
  assert.equal(S.hasNew(it), true);

  S.startNew(it);
  await S.whenIdle();
  it = S.find('tv', 3);
  assert.equal(S.kindOfItem(it), 'watching');
  const nx = S.nextEp(it);
  assert.equal(`${nx.season}x${nx.episode}`, '2x1');
});

test('ilk kez bölüm verisi gelen bitmiş dizi "yeni" sayılmaz', async () => {
  const api = memApi({ tv: [{ id: 4, title: 'D', status: 'İzlendi', watchedEpisodes: [] }] });
  const S = loadStore(api);
  await S.load();
  const it = S.find('tv', 4);
  const r = await S.applyAir(it, { airSig: 'y', seasons: [{ seasonNumber: 1, episodeCount: 6, episodes: eps(6, 6) }] });
  assert.equal(r.gotNew, false);
  assert.equal(S.hasNew(it), false);
});

test('anime tam zaman damgası: yarın yayınlanacak bölüm yayınlanmış sayılmaz', async () => {
  const api = memApi({ anime: [{ id: 5, title: 'E', status: 'İzleniyor', seasons: [{ seasonNumber: 1, episodeCount: 3, episodes: [{ episodeNumber: 3, airDate: iso(Date.now() + 20 * 3600000) }] }], watchedEpisodes: ['s1e1', 's1e2'] }] });
  const S = loadStore(api);
  await S.load();
  const p = S.progress(S.find('anime', 5));
  assert.equal(p.caughtUp, true);
  assert.equal(p.total, 2);
});
