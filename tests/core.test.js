'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const WatchlistCore = require('../core/watchlist-core');
const SliderCore = require('../core/slider-core');
const ApiClient = require('../core/api-client');

const NOW_ISO = '2026-12-14T00:00:00.000Z';
const LATER_ISO = '2026-12-14T01:00:00.000Z';

test('normalizeWatchlist handles invalid inputs, legacy array sliders, and missing categories', () => {
  const fromNull = WatchlistCore.normalizeWatchlist(null, { nowMs: 1000 });
  assert.deepEqual(fromNull.movie, []);
  assert.deepEqual(fromNull.tv, []);
  assert.deepEqual(fromNull.anime, []);
  assert.equal(fromNull.sliders.homepage.length, 3);
  assert.equal(fromNull.sliders.movie.length, 3);
  assert.equal(fromNull.sliders.tv.length, 3);
  assert.equal(fromNull.sliders.anime.length, 3);

  const fromBadJson = WatchlistCore.normalizeWatchlist('{not-json', { nowMs: 1000 });
  assert.equal(fromBadJson.sliders.movie[0].name, 'İzleniyor');

  const legacyInput = {
    movie: [{ id: 1, title: 'Matrix', status: 'İzlenecek' }],
    sliders: [{ id: 'old-1', name: 'Old', index: 0 }]
  };
  const normalizedLegacy = WatchlistCore.normalizeWatchlist(legacyInput, { nowMs: 2000 });
  assert.equal(normalizedLegacy.movie.length, 1);
  assert.equal(Array.isArray(normalizedLegacy.sliders), false);
  assert.equal(normalizedLegacy.sliders.homepage.length, 3);
  assert.equal(normalizedLegacy.sliders.movie[1].name, 'İzlenecek');
  // Original input is not mutated
  assert.equal(Array.isArray(legacyInput.sliders), true);

  const partialSliders = {
    movie: [],
    tv: [],
    anime: [],
    sliders: {
      movie: [
        { id: 'm1', name: 'A', index: 5 },
        { id: 'm2', name: 'B', index: 9 }
      ]
    }
  };
  const normalizedPartial = WatchlistCore.normalizeWatchlist(partialSliders, { nowMs: 3000 });
  assert.deepEqual(
    normalizedPartial.sliders.movie.map(s => s.index),
    [0, 1]
  );
  assert.equal(normalizedPartial.sliders.homepage.length, 3);
  assert.equal(normalizedPartial.sliders.tv.length, 3);
  assert.equal(normalizedPartial.sliders.anime.length, 3);
});

test('addToWatchlist adds new items and merge-updates existing items without mutating input', () => {
  const initial = WatchlistCore.createEmptyWatchlist({ nowMs: 1000 });
  const afterAdd = WatchlistCore.addToWatchlist(
    initial,
    {
      id: 42,
      type: 'tv',
      title: 'Severance',
      year: 2022,
      imageUrl: 'img.jpg',
      status: 'İzleniyor',
      seasons: [{ seasonNumber: 1, episodeCount: 3 }]
    },
    NOW_ISO
  );

  assert.equal(initial.tv.length, 0);
  assert.equal(afterAdd.tv.length, 1);
  assert.deepEqual(afterAdd.tv[0].watchedEpisodes, []);
  assert.equal(afterAdd.tv[0].updatedAt, NOW_ISO);

  const withEpisode = WatchlistCore.updateEpisodeStatus(
    afterAdd,
    { mediaId: 42, mediaType: 'tv', seasonNumber: 1, episodeNumber: 2, isWatched: true },
    NOW_ISO
  );
  assert.deepEqual(withEpisode.tv[0].watchedEpisodes, ['s1e2', 's1e1']);

  // Merge update without watchedEpisodes or status must preserve both
  const merged = WatchlistCore.addToWatchlist(
    withEpisode,
    {
      id: 42,
      type: 'tv',
      title: 'Severance (Updated)',
      year: 2022,
      imageUrl: 'img2.jpg',
      rating: 8.7
    },
    LATER_ISO
  );

  assert.equal(merged.tv[0].title, 'Severance (Updated)');
  assert.equal(merged.tv[0].status, 'İzleniyor');
  assert.deepEqual(merged.tv[0].watchedEpisodes, ['s1e2', 's1e1']);
  assert.equal(merged.tv[0].updatedAt, LATER_ISO);
});

test('bulkAddToWatchlist processes valid items and collects errors for invalid items', () => {
  const initial = WatchlistCore.createEmptyWatchlist({ nowMs: 1000 });
  const result = WatchlistCore.bulkAddToWatchlist(
    initial,
    [
      { id: 1, type: 'movie', title: 'Movie 1', imageUrl: 'a.jpg', status: 'İzlenecek' },
      { id: 2, type: 'invalid', title: 'Bad Item' },
      { id: 3, type: 'anime', title: 'Anime 1', imageUrl: 'b.jpg', status: 'İzleniyor' }
    ],
    NOW_ISO
  );

  assert.equal(result.successCount, 2);
  assert.equal(result.errorCount, 1);
  assert.equal(result.errors.length, 1);
  assert.equal(result.watchlist.movie.length, 1);
  assert.equal(result.watchlist.anime.length, 1);
});

test('updateEpisodeStatus cascades forward when watching and backward when unwatching', () => {
  const base = WatchlistCore.addToWatchlist(
    WatchlistCore.createEmptyWatchlist({ nowMs: 1000 }),
    {
      id: 10,
      type: 'tv',
      title: 'Dark',
      imageUrl: 'dark.jpg',
      status: 'İzleniyor',
      seasons: [
        { seasonNumber: 1, episodeCount: 3 },
        { seasonNumber: 2, episodeCount: 3 }
      ]
    },
    NOW_ISO
  );

  const watched = WatchlistCore.updateEpisodeStatus(
    base,
    { mediaId: 10, mediaType: 'tv', seasonNumber: 2, episodeNumber: 2, isWatched: true },
    NOW_ISO
  );
  assert.deepEqual(watched.tv[0].watchedEpisodes, ['s2e2', 's1e1', 's1e2', 's1e3', 's2e1']);
  assert.equal(watched.tv[0].episodeWatchedAt.s1e1, NOW_ISO);

  const unwatched = WatchlistCore.updateEpisodeStatus(
    watched,
    { mediaId: 10, mediaType: 'tv', seasonNumber: 1, episodeNumber: 2, isWatched: false },
    LATER_ISO
  );
  assert.deepEqual(unwatched.tv[0].watchedEpisodes, ['s1e1']);
  assert.equal(unwatched.tv[0].episodeWatchedAt.s1e1, NOW_ISO);
  assert.equal(unwatched.tv[0].episodeWatchedAt.s1e2, undefined);
  assert.equal(unwatched.tv[0].episodeWatchedAt.s2e1, undefined);
});

test('updateWatchlist stamps watchedAt on completion transition and clears on uncomplete', () => {
  const prev = WatchlistCore.addToWatchlist(
    WatchlistCore.createEmptyWatchlist({ nowMs: 1000 }),
    {
      id: 7,
      type: 'anime',
      title: 'Frieren',
      imageUrl: 'f.jpg',
      status: 'İzleniyor',
      watchedEpisodes: ['s1e1']
    },
    NOW_ISO
  );

  const completedInput = WatchlistCore.cloneValue(prev);
  completedInput.anime[0].status = 'İzlendi';

  const completed = WatchlistCore.updateWatchlist(prev, completedInput, LATER_ISO);
  assert.equal(completed.anime[0].watchedAt, LATER_ISO);
  assert.equal(completed.anime[0].episodeWatchedAt.s1e1, LATER_ISO);

  const uncompletedInput = WatchlistCore.cloneValue(completed);
  uncompletedInput.anime[0].status = 'İzleniyor';
  const uncompleted = WatchlistCore.updateWatchlist(completed, uncompletedInput, LATER_ISO);
  assert.equal(uncompleted.anime[0].watchedAt, undefined);
});

test('updateContentRating, removeFromWatchlist, importWatchlistData, and serializeWatchlist work as specified', () => {
  const wl = WatchlistCore.addToWatchlist(
    WatchlistCore.createEmptyWatchlist({ nowMs: 1000 }),
    { id: 99, type: 'movie', title: 'Arrival', imageUrl: 'arr.jpg', status: 'İzlendi' },
    NOW_ISO
  );

  const rated = WatchlistCore.updateContentRating(
    wl,
    { mediaId: 99, mediaType: 'movie', rating: 9.5 },
    LATER_ISO
  );
  assert.equal(rated.movie[0].userRating, 9.5);

  const serialized = WatchlistCore.serializeWatchlist(rated);
  const imported = WatchlistCore.importWatchlistData(serialized);
  assert.deepEqual(imported.counts, { movie: 1, tv: 0, anime: 0 });
  assert.equal(imported.watchlist.movie[0].userRating, 9.5);

  assert.throws(() => WatchlistCore.importWatchlistData('{invalid-json'));
  assert.throws(() => WatchlistCore.importWatchlistData('[]'));

  const removed = WatchlistCore.removeFromWatchlist(rated, { id: 99, mediaType: 'movie' });
  assert.equal(removed.movie.length, 0);
  assert.throws(() => WatchlistCore.removeFromWatchlist(removed, { id: 99, mediaType: 'movie' }));
});

test('mergeWatchlists resolves item conflicts via LWW updatedAt and merges sliders', () => {
  const local = WatchlistCore.normalizeWatchlist(
    {
      updatedAt: '2026-12-14T02:00:00.000Z',
      movie: [
        { id: 1, title: 'Local Older', updatedAt: '2026-12-14T01:00:00.000Z' },
        { id: 2, title: 'Local Newer', updatedAt: '2026-12-14T03:00:00.000Z' },
        { id: 3, title: 'Local Only', updatedAt: '2026-12-14T01:00:00.000Z' }
      ],
      sliders: {
        homepage: [{ id: 'h1', name: 'Local Home', index: 0 }],
        movie: [{ id: 'm1', name: 'İzleniyor', index: 0 }],
        tv: [],
        anime: []
      }
    },
    { nowMs: 1000 }
  );

  const remote = WatchlistCore.normalizeWatchlist(
    {
      updatedAt: '2026-12-14T04:00:00.000Z',
      movie: [
        { id: 1, title: 'Remote Newer', updatedAt: '2026-12-14T02:30:00.000Z' },
        { id: 2, title: 'Remote Older', updatedAt: '2026-12-14T01:00:00.000Z' },
        { id: 4, title: 'Remote Only', updatedAt: '2026-12-14T02:00:00.000Z' }
      ],
      sliders: {
        homepage: [{ id: 'h1', name: 'Remote Home', index: 0 }],
        movie: [
          { id: 'm1', name: 'İzleniyor', index: 0 },
          { id: 'm2', name: 'Favoriler', index: 1 }
        ],
        tv: [],
        anime: []
      }
    },
    { nowMs: 1000 }
  );

  const merged = WatchlistCore.mergeWatchlists(local, remote);
  const byId = new Map(merged.movie.map(m => [m.id, m]));
  assert.equal(byId.get(1).title, 'Remote Newer');
  assert.equal(byId.get(2).title, 'Local Newer');
  assert.equal(byId.get(3).title, 'Local Only');
  assert.equal(byId.get(4).title, 'Remote Only');
  assert.equal(merged.sliders.homepage[0].name, 'Remote Home');
  assert.deepEqual(
    merged.sliders.movie.map(s => s.id),
    ['m1', 'm2']
  );
});

test('SliderCore handles CRUD, Shape A normalization, reorder, and item membership', () => {
  let wl = WatchlistCore.createEmptyWatchlist({ nowMs: 1000 });
  wl = WatchlistCore.addToWatchlist(
    wl,
    { id: 55, type: 'movie', title: 'Dune', imageUrl: 'd.jpg', status: 'İzleniyor' },
    NOW_ISO
  );

  // Shape A legacy input without category defaults to 'movie'
  wl = SliderCore.createSlider(
    wl,
    { id: 'custom-1', name: 'Bilim Kurgu', type: 'custom', itemIds: { movie: [] } },
    { nowMs: 2000, nowIso: NOW_ISO }
  );
  const created = wl.sliders.movie.find(s => s.id === 'custom-1');
  assert.equal(created.name, 'Bilim Kurgu');
  assert.equal(created.index, 3);
  assert.equal(created.type, undefined);
  assert.equal(created.itemIds, undefined);

  wl = SliderCore.updateSlider(wl, 'custom-1', 'Sci-Fi', LATER_ISO);
  assert.equal(wl.sliders.movie[3].name, 'Sci-Fi');

  wl = SliderCore.addItemToSlider(wl, 'custom-1', 55, 'movie', LATER_ISO);
  assert.equal(wl.movie[0].status, 'Sci-Fi');

  wl = SliderCore.removeItemFromSlider(wl, 'custom-1', 55, 'movie', LATER_ISO);
  assert.equal(wl.movie[0].status, 'İzlenecek');

  const movieIds = wl.sliders.movie.map(s => s.id);
  const reversed = [...movieIds].reverse();
  wl = SliderCore.reorderSliders(wl, 'movie', reversed, LATER_ISO);
  assert.deepEqual(
    wl.sliders.movie.map(s => ({ id: s.id, index: s.index })),
    reversed.map((id, index) => ({ id, index }))
  );

  wl = SliderCore.deleteSlider(wl, 'custom-1', LATER_ISO);
  assert.equal(wl.sliders.movie.length, 3);
  assert.deepEqual(
    wl.sliders.movie.map(s => s.index),
    [0, 1, 2]
  );
});

test('ApiClient TMDB and Anime fallback work purely via injected fetchFn', async () => {
  const tmdbMissingKey = ApiClient.createTmdbClient({ fetchFn: async () => ({ ok: true, json: async () => ({}) }) });
  await assert.rejects(() => tmdbMissingKey.searchMedia('Dune'), /TMDB API anahtarı/);

  const requestedUrls = [];
  const tmdbProxy = ApiClient.createTmdbClient({
    baseUrl: '/api/tmdb',
    proxyMode: true,
    fetchFn: async (url) => {
      requestedUrls.push(url);
      if (url.includes('/search/movie')) {
        return {
          ok: true,
          json: async () => ({
            results: [
              {
                id: 438631,
                title: 'Dune',
                release_date: '2021-09-15',
                poster_path: '/p.jpg',
                backdrop_path: '/b.jpg',
                overview: 'Arrakis',
                vote_average: 7.8
              }
            ]
          })
        };
      }
      return {
        ok: true,
        json: async () => ({ id: 438631, title: 'Dune' })
      };
    }
  });

  const searchRes = await tmdbProxy.searchMedia('Dune', 'movie');
  assert.equal(searchRes[0].year, 2021);
  assert.equal(searchRes[0].type, 'movie');
  assert.equal(requestedUrls[0].includes('api_key='), false);

  const detailsRes = await tmdbProxy.getDetails(438631, 'movie');
  assert.equal(detailsRes.id, 438631);

  const animeClient = ApiClient.createAnimeClient({
    sleepFn: async () => {},
    jikanDelayMs: 0,
    anilist: {
      searchAnime: async () => {
        throw new Error('AniList down');
      },
      batchSearchAnime: async () => ({}),
      getAnimeDetails: async () => {
        throw new Error('down');
      },
      getAnimeSeasons: async () => {
        throw new Error('down');
      },
      getAnimeRelations: async () => {
        throw new Error('down');
      }
    },
    kitsu: {
      searchAnime: async (q) => [{ id: 'k1', title: q, type: 'anime' }],
      batchSearchAnime: async () => ({}),
      getAnimeDetails: async (id) => ({ id, title: 'Kitsu Hit' }),
      getAnimeSeasons: async (id) => ({ id, totalSeasons: 1, seasons: [] })
    },
    jikan: {
      searchAnime: async (q) => [{ id: 99, title: q, type: 'anime' }],
      getAnimeDetails: async (id) => ({ id, title: 'Jikan Hit' }),
      getAnimeSeasons: async () => [],
      getAnimeRelations: async () => [{ relation: 'SEQUEL', entries: [{ id: 100, title: 'Next' }] }]
    }
  });

  const fallbackSearch = await animeClient.searchAnime('Bleach');
  assert.equal(fallbackSearch[0].id, 'k1');

  const fallbackBatch = await animeClient.batchSearchAnime(['Naruto']);
  assert.equal(fallbackBatch.Naruto[0].id, 99);

  const relations = await animeClient.getAnimeRelations(1);
  assert.equal(relations[0].relation, 'SEQUEL');
});

test('Core modules load without bundler in a plain globalThis context (no module/require/window)', () => {
  const sandbox = {
    console,
    URLSearchParams,
    setTimeout,
    Date,
    JSON,
    Math,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Map,
    Set,
    Error,
    Promise
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const file of ['watchlist-core.js', 'slider-core.js', 'api-client.js']) {
    const code = fs.readFileSync(path.join(__dirname, '..', 'core', file), 'utf8');
    vm.runInContext(code, sandbox, { filename: file });
  }

  assert.ok(sandbox.WatchlistCore);
  assert.ok(sandbox.SliderCore);
  assert.ok(sandbox.ApiClient);

  const wl = sandbox.WatchlistCore.createEmptyWatchlist({ nowMs: 1234 });
  const wl2 = sandbox.SliderCore.createSlider(wl, { name: 'Test', category: 'movie' });
  assert.equal(wl2.sliders.movie.length, 4);
});

test('addToWatchlist keeps journal entries and merge-updates them without touching other fields', () => {
  const base = WatchlistCore.addToWatchlist(
    WatchlistCore.normalizeWatchlist(null, { nowMs: 1000 }),
    { id: 7, type: 'movie', title: 'Paprika', status: 'İzlendi', watchedAt: NOW_ISO, notes: 'genel not' },
    { nowIso: NOW_ISO }
  );
  const journal = { '2026-12-13': { note: 'rüya sahnesi', rating: 5, with: 'Ada' } };
  const next = WatchlistCore.addToWatchlist(base, { id: 7, type: 'movie', title: 'Paprika', journal }, { nowIso: LATER_ISO });
  const it = next.movie.find((x) => x.id === 7);
  assert.deepEqual(it.journal, journal);
  assert.equal(it.notes, 'genel not');
  assert.equal(it.status, 'İzlendi');
  assert.equal(it.watchedAt, NOW_ISO);
  journal['2026-12-13'].note = 'değişti';
  assert.equal(it.journal['2026-12-13'].note, 'rüya sahnesi');
});
