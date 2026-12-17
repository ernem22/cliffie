'use strict';
// Tauri masaüstü: ilk açılış kurulumu, Electron'dan geçiş, kalıcı ayarlar, TMDB ilişkileri ve CSP.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ApiClient = require('../core/api-client');
const TauriWatchflowAPI = require('../tauri/tauriWatchflowAPI');

const root = path.resolve(__dirname, '..');

function memoryTauri(seed = {}) {
  const files = new Map(Object.entries(seed));
  return {
    files,
    fs: {
      exists: async (p) => files.has(p),
      mkdir: async () => {},
      readTextFile: async (p) => {
        if (!files.has(p)) throw new Error(`ENOENT: ${p}`);
        return files.get(p);
      },
      writeTextFile: async (p, c) => { files.set(p, c); },
      copyFile: async (a, b) => { files.set(b, files.get(a)); },
      stat: async () => ({ mtime: new Date('2026-12-01T10:00:00Z') })
    },
    path: {
      appDataDir: async () => '/roaming/com.macidko.watchflow',
      dataDir: async () => '/roaming',
      join: async (...p) => p.join('/')
    }
  };
}

const legacyWatchlist = JSON.stringify({
  movie: [{ id: 1, title: 'Inception', type: 'movie', status: 'İzlendi' }],
  tv: [{ id: 2, title: 'Dark', type: 'tv', status: 'İzleniyor' }],
  anime: [{ id: 3, title: 'Steins;Gate', type: 'anime', status: 'İzlendi' }]
});

function makeApi(m, fetchFn) {
  return TauriWatchflowAPI.createTauriWatchflowAPI({
    fs: m.fs,
    path: m.path,
    tauri: {},
    fetchFn: fetchFn || (async () => ({ ok: true, json: async () => ({}) }))
  });
}

test('kurulum: Electron verisi bulunur, mevcut veri yedeklenip aktarılır, anahtar taşınır', async () => {
  const current = JSON.stringify({ movie: [{ id: 9, title: 'Eski', type: 'movie', status: 'İzlenecek' }], tv: [], anime: [] });
  const m = memoryTauri({
    '/roaming/watchflow/watchlist.json': legacyWatchlist,
    '/roaming/watchflow/watchflow-settings.json': JSON.stringify({ TMDB_API_KEY: ' legacy-key ' }),
    '/roaming/com.macidko.watchflow/watchlist.json': current
  });
  const api = makeApi(m);
  await api.ready();

  const st = await api.getSetupState();
  assert.equal(st.done, false);
  assert.equal(st.hasApiKey, false);
  assert.deepEqual(st.current, { movie: 1, tv: 0, anime: 0 });
  assert.deepEqual(st.legacy.counts, { movie: 1, tv: 1, anime: 1 });
  assert.equal(st.legacy.hasApiKey, true);
  assert.equal(st.legacy.modifiedAt, '2026-12-01T10:00:00.000Z');

  const res = await api.importLegacyData({ watchlist: true, apiKey: true });
  assert.equal(res.success, true);
  assert.deepEqual(res.counts, { movie: 1, tv: 1, anime: 1 });
  assert.equal(res.keyImported, true);
  assert.match(res.backupPath, /watchlist\.json\.pre-electron-\d+\.bak$/);
  assert.equal(m.files.get(res.backupPath), current, 'mevcut veri yedeklenmeli');

  const wl = await api.getWatchlist();
  assert.deepEqual([wl.movie.length, wl.tv.length, wl.anime.length], [1, 1, 1]);
  assert.deepEqual(await api.getApiKeys(), { TMDB_API_KEY: 'legacy-key' });
  // Electron dosyalarına dokunulmaz
  assert.equal(m.files.get('/roaming/watchflow/watchlist.json'), legacyWatchlist);
});

test('kurulum: var olan anahtar önceki sürümünkiyle ezilmez; Electron verisi yoksa legacy null', async () => {
  const m = memoryTauri({
    '/roaming/watchflow/watchflow-settings.json': JSON.stringify({ TMDB_API_KEY: 'old' }),
    '/roaming/com.macidko.watchflow/api_keys.json': JSON.stringify({ TMDB_API_KEY: 'mine' })
  });
  const api = makeApi(m);
  const r = await api.importLegacyData({ watchlist: true, apiKey: true });
  assert.equal(r.keyImported, false);
  assert.deepEqual(await api.getApiKeys(), { TMDB_API_KEY: 'mine' });

  const empty = makeApi(memoryTauri());
  assert.equal((await empty.getSetupState()).legacy, null);
});

test('ayarlar: dil ve kurulum durumu yeniden açılışta config.json\'dan okunur', async () => {
  const m = memoryTauri();
  const first = makeApi(m);
  await first.ready();
  assert.equal(first.getLanguage(), 'tr');
  first.setLanguage('en');
  await first.completeSetup();

  const second = makeApi(m);
  await second.ready();
  assert.equal(second.getLanguage(), 'en');
  assert.equal((await second.getSetupState()).done, true);
});

test('validateApiKey: 200 geçerli, 401 geçersiz, ağ hatası network', async () => {
  const seen = [];
  const statusFor = { good: 200, bad: 401, down: 503 };
  const api = makeApi(memoryTauri(), async (url) => {
    seen.push(url);
    const key = new URL(url).searchParams.get('api_key');
    if (key === 'offline') throw new Error('fail');
    return { ok: statusFor[key] === 200, status: statusFor[key], json: async () => ({}) };
  });
  assert.deepEqual(await api.validateApiKey('good'), { valid: true });
  assert.deepEqual(await api.validateApiKey('bad'), { valid: false, reason: 'invalid' });
  assert.deepEqual(await api.validateApiKey('down'), { valid: false, reason: 'network' });
  assert.deepEqual(await api.validateApiKey('offline'), { valid: false, reason: 'network' });
  assert.deepEqual(await api.validateApiKey('  '), { valid: false, reason: 'invalid' });
  assert.ok(seen[0].startsWith('https://api.themoviedb.org/3/configuration?api_key=good'));
});

test('getMediaRelations: koleksiyon (kendisi hariç, tarihe göre) + öneriler; light yalnız koleksiyon', async () => {
  const responses = {
    '/movie/10': { id: 10, belongs_to_collection: { id: 77 } },
    '/collection/77': { name: 'Seri', parts: [
      { id: 12, title: 'Üç', release_date: '2012-01-01' },
      { id: 10, title: 'Bir', release_date: '2008-01-01' },
      { id: 11, title: 'İki', release_date: '2010-01-01', poster_path: '/p.jpg', vote_average: 7.5 }
    ] },
    '/movie/10/recommendations': { results: [{ id: 99, title: 'Öneri', release_date: '2015-05-05' }] }
  };
  const client = ApiClient.createTmdbClient({
    apiKey: 'k',
    fetchFn: async (url) => {
      const p = new URL(url).pathname.replace('/3', '');
      return { ok: !!responses[p], status: responses[p] ? 200 : 404, json: async () => responses[p] };
    }
  });
  const groups = await client.getMediaRelations(10, 'movie');
  assert.equal(groups[0].relation, 'COLLECTION');
  assert.equal(groups[0].collectionName, 'Seri');
  assert.deepEqual(groups[0].entries.map((e) => e.id), [11, 12]);
  assert.equal(groups[0].entries[0].imageUrl, 'https://image.tmdb.org/t/p/w500/p.jpg');
  assert.equal(groups[0].entries[0].year, 2010);
  assert.equal(groups[1].relation, 'RECOMMENDATION');
  assert.equal((await client.getMediaRelations(10, 'movie', { light: true })).length, 1);
});

test('tauri/dist: CSP IPC çağrılarına izin verir; kaynak HTML değişmez', () => {
  const out = fs.mkdtempSync(path.join(require('os').tmpdir(), 'wf-tauri-dist-'));
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build-tauri-frontend.js'), out], { stdio: 'pipe' });
  const dist = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  const csp = dist.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /connect-src 'self' ipc: http:\/\/ipc\.localhost/);
  assert.doesNotMatch(dist, /X-Content-Security-Policy/);
  const src = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');
  assert.doesNotMatch(src, /ipc:/);
  assert.ok(fs.existsSync(path.join(out, 'app', 'setup.js')));
  fs.rmSync(out, { recursive: true, force: true });
});

test('tauri.conf.json: NSIS yükleyici varlıkları mevcut ve capability pencere izinlerini içerir', () => {
  const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const nsis = conf.bundle.windows.nsis;
  for (const rel of [nsis.headerImage, nsis.sidebarImage, nsis.installerIcon, ...conf.bundle.icon]) {
    assert.ok(fs.existsSync(path.join(root, 'src-tauri', rel)), `eksik: ${rel}`);
  }
  assert.equal(conf.version, require('../package.json').version);
  const cap = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'capabilities', 'default.json'), 'utf8'));
  for (const p of ['core:window:allow-start-dragging', 'core:window:allow-toggle-maximize']) assert.ok(cap.permissions.includes(p), p);
});
