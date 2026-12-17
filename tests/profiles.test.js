// Profil ayrımı: senkron adresi ve yerel depolama anahtarları profile göre ayrılır.
const test = require('node:test');
const assert = require('node:assert');
const SyncAdapter = require('../adapters/syncAdapter');
const SwitchableAdapter = require('../adapters/switchableAdapter');
const WatchlistCore = require('../core/watchlist-core');

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), keys: () => [...m.keys()] };
}
function fakeLocal() {
  let wl = WatchlistCore.createEmptyWatchlist();
  return { loadWatchlist: async () => wl, saveWatchlist: async (w) => { wl = w; } };
}
function fakeFetch(urls) {
  return async (url) => {
    urls.push(url);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ watchlist: WatchlistCore.createEmptyWatchlist() }) };
  };
}

test('ana profil eski adresi, diğer profil ?profile= kullanır', async () => {
  const main = [], other = [];
  await SyncAdapter.createSyncAdapter({ localAdapter: fakeLocal(), remoteUrl: 'https://x.test', fetchFn: fakeFetch(main), metaStorage: memStorage(), profile: 'main' }).syncNow();
  await SyncAdapter.createSyncAdapter({ localAdapter: fakeLocal(), remoteUrl: 'https://x.test', fetchFn: fakeFetch(other), metaStorage: memStorage(), profile: 'ayse' }).syncNow();
  assert.ok(main.every((u) => u === 'https://x.test/api/watchlist'));
  assert.ok(other.length && other.every((u) => u === 'https://x.test/api/watchlist?profile=ayse'));
});

test('senkron meta anahtarı profile göre ayrılır', async () => {
  const st = memStorage();
  const a = SwitchableAdapter.createSwitchableAdapter({ localAdapter: fakeLocal(), fetchFn: fakeFetch([]), metaStorage: st, profile: 'ayse' });
  a.setRemote({ url: 'https://x.test', token: 't' });
  await a.syncNow();
  const b = SwitchableAdapter.createSwitchableAdapter({ localAdapter: fakeLocal(), fetchFn: fakeFetch([]), metaStorage: st });
  b.setRemote({ url: 'https://x.test', token: 't' });
  await b.syncNow();
  const keys = st.keys().filter((k) => k.startsWith('watchflow_sync_meta'));
  assert.deepStrictEqual(keys.sort(), ['watchflow_sync_meta:https://x.test', 'watchflow_sync_meta:https://x.test:ayse']);
});
