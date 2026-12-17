'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const WatchlistCore = require('../core/watchlist-core');
const BrowserLocalAdapter = require('../adapters/browserLocalAdapter');
const SyncAdapter = require('../adapters/syncAdapter');
const TauriFsAdapter = require('../adapters/tauriFsAdapter');
const WebWatchflowAPI = require('../web/webWatchflowAPI');
const TauriWatchflowAPI = require('../tauri/tauriWatchflowAPI');

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function createMemoryTauriFs() {
  const files = new Map();
  return {
    files,
    fs: {
      exists: async (p) => files.has(p),
      mkdir: async () => {},
      readTextFile: async (p) => {
        if (!files.has(p)) throw new Error(`ENOENT: ${p}`);
        return files.get(p);
      },
      writeTextFile: async (p, content) => {
        files.set(p, content);
      },
      copyFile: async (src, dst) => {
        if (!files.has(src)) throw new Error(`ENOENT: ${src}`);
        files.set(dst, files.get(src));
      }
    },
    path: {
      appDataDir: async () => '/app-data',
      join: async (...parts) => parts.join('/')
    }
  };
}

const EXPECTED_PRELOAD_METHODS = [
  'getLanguage',
  'setLanguage',
  'setTheme',
  'checkServerStatus',
  'getTranslations',
  'listLanguages',
  'listAvailableLanguages',
  'getAppVersion',
  'minimizeWindow',
  'closeWindow',
  'maximizeWindow',
  'onWindowMaximizeChange',
  'searchMedia',
  'searchTMDB',
  'searchJikan',
  'batchSearchAnime',
  'getMovieTVDetails',
  'getAnimeDetails',
  'getTvShowSeasons',
  'getAnimeSeasons',
  'getAnimeRelations',
  'addToWatchlist',
  'bulkAddToWatchlist',
  'getWatchlist',
  'updateWatchlist',
  'updateEpisodeStatus',
  'saveApiKeys',
  'updateContentRating',
  'removeFromWatchlist',
  'markAsWatched',
  'exportWatchlist',
  'importWatchlist',
  'getLastBackupDate',
  'showSaveDialog',
  'showOpenDialog',
  'getApiKeys',
  'restartApp',
  'openExternalLink',
  'createCustomSlider',
  'updateCustomSlider',
  'deleteCustomSlider',
  'addItemToSlider',
  'removeItemFromSlider'
];

test('BrowserLocalAdapter persists watchlist, settings, apiKeys, and backup date', async () => {
  const storage = createMemoryStorage();
  const adapter = BrowserLocalAdapter.createBrowserLocalAdapter({ storage });

  const initial = await adapter.loadWatchlist();
  assert.deepEqual(initial.movie, []);
  assert.equal(initial.sliders.movie.length, 3);

  const updated = WatchlistCore.addToWatchlist(initial, {
    id: 1,
    type: 'movie',
    title: 'Inception',
    imageUrl: 'inc.jpg',
    status: 'İzlenecek'
  });
  await adapter.saveWatchlist(updated);

  const reloaded = await adapter.loadWatchlist();
  assert.equal(reloaded.movie.length, 1);
  assert.equal(reloaded.movie[0].title, 'Inception');

  await adapter.saveSettings({ language: 'en', theme: 'purple-theme' });
  assert.deepEqual(await adapter.loadSettings(), { language: 'en', theme: 'purple-theme' });

  await adapter.saveApiKeys({ TMDB_API_KEY: 'secret-key' });
  assert.deepEqual(await adapter.getApiKeys(), { TMDB_API_KEY: 'secret-key' });

  assert.equal(await adapter.getLastBackupDate(), null);
  await adapter.setLastBackupDate('2026-12-14T00:00:00.000Z');
  assert.equal(await adapter.getLastBackupDate(), '2026-12-14T00:00:00.000Z');
});

test('SyncAdapter batches rapid saves into a single PUT and skips unchanged hashes', async () => {
  const storage = createMemoryStorage();
  const localAdapter = BrowserLocalAdapter.createBrowserLocalAdapter({ storage });
  const requests = [];

  const sync = SyncAdapter.createSyncAdapter({
    localAdapter,
    remoteUrl: 'https://watchflow.example.workers.dev',
    getToken: () => 'tok-123',
    metaStorage: storage,
    debounceMs: 30,
    maxWaitMs: 100,
    fetchFn: async (url, init) => {
      requests.push({ url, method: init.method, headers: init.headers, body: init.body, keepalive: init.keepalive });
      return {
        ok: true,
        status: 200,
        headers: { get: (h) => (h === 'ETag' ? '"v1"' : null) },
        json: async () => ({ success: true, updatedAt: '2026-12-14T01:00:00.000Z' })
      };
    }
  });

  let wl = WatchlistCore.createEmptyWatchlist({ nowMs: 1000 });
  // Three rapid edits within debounce window should coalesce into 1 PUT
  wl = WatchlistCore.addToWatchlist(wl, { id: 1, type: 'movie', title: 'A', imageUrl: 'a.jpg', status: 'İzlenecek' });
  await sync.saveWatchlist(wl);
  wl = WatchlistCore.addToWatchlist(wl, { id: 2, type: 'movie', title: 'B', imageUrl: 'b.jpg', status: 'İzlenecek' });
  await sync.saveWatchlist(wl);
  wl = WatchlistCore.addToWatchlist(wl, { id: 3, type: 'movie', title: 'C', imageUrl: 'c.jpg', status: 'İzlenecek' });
  await sync.saveWatchlist(wl);

  assert.equal(requests.length, 0);
  assert.equal(sync.getSyncState().dirty, true);

  await new Promise(resolve => setTimeout(resolve, 60));

  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, 'PUT');
  assert.equal(requests[0].headers.Authorization, 'Bearer tok-123');
  const sentBody = JSON.parse(requests[0].body);
  assert.equal(sentBody.movie.length, 3);
  assert.equal(sync.getSyncState().dirty, false);
  assert.equal(sync.getSyncState().etag, '"v1"');

  // Saving identical watchlist again must not schedule or send another PUT
  await sync.saveWatchlist(wl);
  const flushRes = await sync.flush();
  assert.equal(flushRes.skipped, true);
  assert.equal(requests.length, 1);

  sync.destroy();
});

test('SyncAdapter flush(keepalive) pushes immediately and loadWatchlist respects 304 + offline fallback', async () => {
  const storage = createMemoryStorage();
  const localAdapter = BrowserLocalAdapter.createBrowserLocalAdapter({ storage });

  let mode = 'ok';
  const calls = [];
  const sync = SyncAdapter.createSyncAdapter({
    localAdapter,
    remoteUrl: 'https://watchflow.example.workers.dev',
    pullIntervalMs: 0, // her yüklemede uzaktan çek (bu test ağ davranışını sınıyor)
    metaStorage: storage,
    debounceMs: 5000,
    maxWaitMs: 10000,
    fetchFn: async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers, keepalive: init.keepalive });
      if (mode === 'offline') {
        throw new Error('Network offline');
      }
      if (init.method === 'GET' && mode === '304') {
        return { ok: false, status: 304, headers: { get: () => null } };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: (h) => (h === 'ETag' ? '"v2"' : null) },
        json: async () => ({ success: true, updatedAt: '2026-12-14T02:00:00.000Z' })
      };
    }
  });

  const wl = WatchlistCore.addToWatchlist(
    WatchlistCore.createEmptyWatchlist({ nowMs: 1000 }),
    { id: 10, type: 'tv', title: 'Andor', imageUrl: 'andor.jpg', status: 'İzleniyor' }
  );
  await sync.saveWatchlist(wl);

  const flushed = await sync.flush({ keepalive: true });
  assert.equal(flushed.pushed, true);
  assert.equal(calls[0].keepalive, true);
  assert.equal(sync.getSyncState().etag, '"v2"');

  // 304 Not Modified on loadWatchlist sends If-None-Match and returns local
  mode = '304';
  const loaded304 = await sync.loadWatchlist();
  assert.equal(calls[1].headers['If-None-Match'], '"v2"');
  assert.equal(loaded304.tv[0].title, 'Andor');

  // Offline loadWatchlist returns local without throwing
  mode = 'offline';
  const loadedOffline = await sync.loadWatchlist();
  assert.equal(loadedOffline.tv[0].title, 'Andor');
  assert.match(sync.getSyncState().lastError, /Network offline/);

  sync.destroy();
});

test('TauriFsAdapter reads/writes JSON files and creates .bak before import', async () => {
  const { fs, path, files } = createMemoryTauriFs();
  const adapter = TauriFsAdapter.createTauriFsAdapter({ fs, path });

  const wl = await adapter.loadWatchlist();
  assert.equal(files.has('/app-data/watchlist.json'), true);

  const next = WatchlistCore.addToWatchlist(wl, {
    id: 7,
    type: 'anime',
    title: 'Monster',
    imageUrl: 'm.jpg',
    status: 'İzlenecek'
  });
  await adapter.saveWatchlist(next);

  const backedUp = await adapter.backupWatchlistBeforeImport();
  assert.equal(backedUp, true);
  assert.equal(files.has('/app-data/watchlist.json.bak'), true);

  await adapter.saveApiKeys({ TMDB_API_KEY: 'tauri-key' });
  assert.deepEqual(await adapter.getApiKeys(), { TMDB_API_KEY: 'tauri-key' });
});

test('webWatchflowAPI and tauriWatchflowAPI expose the full preload.js contract and execute CRUD', async () => {
  const storage = createMemoryStorage();
  const webApi = WebWatchflowAPI.createWebWatchflowAPI({
    storage,
    fetchFn: async () => ({ ok: true, json: async () => ({ results: [] }) })
  });

  const { fs, path } = createMemoryTauriFs();
  const windowActions = [];
  const tauriApi = TauriWatchflowAPI.createTauriWatchflowAPI({
    fs,
    path,
    tauri: {
      dialog: {
        save: async () => '/tmp/export.json',
        open: async () => '/tmp/export.json'
      },
      window: {
        getCurrentWindow: () => ({
          minimize: async () => windowActions.push('minimize'),
          close: async () => windowActions.push('close'),
          toggleMaximize: async () => windowActions.push('maximize'),
          onResized: () => {},
          isMaximized: async () => false
        })
      },
      opener: {
        openUrl: async (url) => windowActions.push(`open:${url}`)
      },
      app: {
        getVersion: async () => '1.0.0-tauri'
      }
    },
    fetchFn: async () => ({ ok: true, json: async () => ({ results: [] }) })
  });

  for (const method of EXPECTED_PRELOAD_METHODS) {
    assert.equal(typeof webApi[method], 'function', `webApi missing ${method}`);
    assert.equal(typeof tauriApi[method], 'function', `tauriApi missing ${method}`);
  }

  // Test shared CRUD + slider + export/import on Tauri shim
  assert.equal(await tauriApi.getAppVersion(), '1.0.0-tauri');
  assert.deepEqual(await tauriApi.addToWatchlist({
    id: 101,
    type: 'tv',
    title: 'Fallout',
    imageUrl: 'f.jpg',
    status: 'İzleniyor',
    seasons: [{ seasonNumber: 1, episodeCount: 2 }]
  }), { success: true });

  const epRes = await tauriApi.updateEpisodeStatus({
    mediaId: 101,
    mediaType: 'tv',
    seasonNumber: 1,
    episodeNumber: 2,
    isWatched: true
  });
  assert.equal(epRes.success, true);
  assert.deepEqual(epRes.watchedEpisodes, ['s1e2', 's1e1']);

  const sliderRes = await tauriApi.createCustomSlider({ name: 'Favoriler', category: 'tv' });
  assert.equal(sliderRes.success, true);
  assert.equal(sliderRes.slider.name, 'Favoriler');

  const saveDialogRes = await tauriApi.showSaveDialog();
  assert.equal(saveDialogRes.canceled, false);
  const exportRes = await tauriApi.exportWatchlist(saveDialogRes.filePath);
  assert.equal(exportRes.success, true);

  const importRes = await tauriApi.importWatchlist('/tmp/export.json');
  assert.equal(importRes.success, true);
  assert.equal(importRes.counts.tv, 1);

  tauriApi.minimizeWindow();
  tauriApi.openExternalLink('https://example.com');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(windowActions, ['minimize', 'open:https://example.com']);

  // Test web export/import round-trip
  await webApi.addToWatchlist({ id: 202, type: 'movie', title: 'Heat', imageUrl: 'h.jpg', status: 'İzlendi' });
  const webExport = await webApi.exportWatchlist('backup.json');
  assert.equal(webExport.success, true);
  assert.ok(await webApi.getLastBackupDate());
});
