import test from 'node:test';
import assert from 'node:assert/strict';

import WatchlistCore from '../core/watchlist-core.js';
import * as watchlistFn from '../functions/api/watchlist.js';
import * as tmdbProxyFn from '../functions/api/tmdb/[[path]].js';

function createMemoryKv() {
  const store = new Map();
  return {
    store,
    get: async (key) => (store.has(key) ? store.get(key) : null),
    put: async (key, value) => {
      store.set(key, String(value));
    }
  };
}

test('GET and PUT /api/watchlist enforce auth, normalize payloads, and support ETag/304', async () => {
  const kv = createMemoryKv();
  const env = {
    WATCHFLOW_KV: kv,
    SYNC_TOKEN: 'my-secret-token'
  };

  // Unauthorized without Bearer token
  const unauthRes = await watchlistFn.onRequestGet({
    request: new Request('https://example.com/api/watchlist'),
    env
  });
  assert.equal(unauthRes.status, 401);

  // Initial GET returns empty normalized watchlist with version 0
  const initialRes = await watchlistFn.onRequestGet({
    request: new Request('https://example.com/api/watchlist', {
      headers: { Authorization: 'Bearer my-secret-token' }
    }),
    env
  });
  assert.equal(initialRes.status, 200);
  const initialJson = await initialRes.json();
  assert.equal(initialJson.version, 0);
  assert.deepEqual(initialJson.watchlist.movie, []);

  // PUT normalizes payload, increments version, and returns ETag
  const putRes = await watchlistFn.onRequestPut({
    request: new Request('https://example.com/api/watchlist', {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer my-secret-token',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        movie: [{ id: 1, title: 'Dune', status: 'İzlendi' }],
        sliders: [] // legacy array slider should normalize to canonical object
      })
    }),
    env
  });
  assert.equal(putRes.status, 200);
  const putJson = await putRes.json();
  assert.equal(putJson.success, true);
  assert.equal(putJson.version, 1);
  const etag = putRes.headers.get('ETag');
  assert.ok(etag);

  // GET with matching If-None-Match returns 304 Not Modified
  const notModifiedRes = await watchlistFn.onRequestGet({
    request: new Request('https://example.com/api/watchlist', {
      headers: {
        Authorization: 'Bearer my-secret-token',
        'If-None-Match': etag
      }
    }),
    env
  });
  assert.equal(notModifiedRes.status, 304);

  // GET without If-None-Match returns stored normalized watchlist
  const getRes = await watchlistFn.onRequestGet({
    request: new Request('https://example.com/api/watchlist', {
      headers: { Authorization: 'Bearer my-secret-token' }
    }),
    env
  });
  assert.equal(getRes.status, 200);
  const getJson = await getRes.json();
  assert.equal(getJson.version, 1);
  assert.equal(getJson.watchlist.movie[0].title, 'Dune');
  assert.equal(Array.isArray(getJson.watchlist.sliders), false);
});

test('GET /api/tmdb/* strips client api_key, injects secret, and validates endpoint prefix', async () => {
  const forwardedUrls = [];
  const env = {
    SYNC_TOKEN: 'tok',
    TMDB_API_KEY: 'server-tmdb-secret',
    FETCH_FN: async (url) => {
      forwardedUrls.push(url);
      return new Response(JSON.stringify({ results: [{ id: 10, title: 'Arrival' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  };

  // Disallowed path is rejected
  const badPathRes = await tmdbProxyFn.onRequestGet({
    request: new Request('https://example.com/api/tmdb/account/123', { headers: { Authorization: 'Bearer tok' } }),
    env,
    params: { path: ['account', '123'] }
  });
  assert.equal(badPathRes.status, 400);

  // Client api_key is stripped and replaced with env.TMDB_API_KEY
  const okRes = await tmdbProxyFn.onRequestGet({
    request: new Request('https://example.com/api/tmdb/search/movie?query=Arrival&api_key=leaked-client-key', { headers: { Authorization: 'Bearer tok' } }),
    env,
    params: { path: ['search', 'movie'] }
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('Cache-Control'), 'private, max-age=3600');
  assert.equal(forwardedUrls.length, 1);
  assert.match(forwardedUrls[0], /api_key=server-tmdb-secret/);
  assert.equal(forwardedUrls[0].includes('leaked-client-key'), false);
  const body = await okRes.json();
  assert.equal(body.results[0].title, 'Arrival');
});

const auth = (t = 'tok') => ({ Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' });
const put = (env, body) => watchlistFn.onRequestPut({ request: new Request('https://example.com/api/watchlist', { method: 'PUT', headers: auth(), body: JSON.stringify(body) }), env });

test('güvenli varsayılan: SYNC_TOKEN yoksa watchlist ve TMDB uçları 503, yanlış token 401', async () => {
  const kv = createMemoryKv();
  const noToken = await watchlistFn.onRequestGet({ request: new Request('https://x.dev/api/watchlist', { headers: auth() }), env: { WATCHFLOW_KV: kv } });
  assert.equal(noToken.status, 503);
  assert.equal((await noToken.json()).code, 'not_configured');
  const tmdbNoToken = await tmdbProxyFn.onRequestGet({ request: new Request('https://x.dev/api/tmdb/search/movie?query=a'), env: { TMDB_API_KEY: 'k' }, params: { path: ['search', 'movie'] } });
  assert.equal(tmdbNoToken.status, 503);
  const wrong = await tmdbProxyFn.onRequestGet({ request: new Request('https://x.dev/api/tmdb/search/movie', { headers: auth('nope') }), env: { SYNC_TOKEN: 'tok', TMDB_API_KEY: 'k' }, params: { path: ['search', 'movie'] } });
  assert.equal(wrong.status, 401);
});

test('PUT birleştirir: iki cihazın eşzamanlı eklemeleri korunur, silme geri gelmez', async () => {
  const env = { WATCHFLOW_KV: createMemoryKv(), SYNC_TOKEN: 'tok' };
  const t0 = '2026-12-01T00:00:00.000Z';
  // Gerçek istemciler sliders gönderir; sabit sliders olmadan varsayılan kimlikler saate bağlı üretilir
  const sliders = WatchlistCore.createDefaultSliders(Date.parse(t0));
  const base = { movie: [{ id: 1, title: 'Dune', status: 'İzlendi', dateAdded: t0, updatedAt: t0 }, { id: 2, title: 'Heat', status: 'İzlenecek', dateAdded: t0, updatedAt: t0 }], tv: [], anime: [], sliders };
  await put(env, base);

  // Cihaz A: 3'ü ekler (eski kopya üstünden)
  const a = await (await put(env, { ...base, movie: [...base.movie, { id: 3, title: 'Alien', dateAdded: '2026-12-02T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z' }] })).json();
  assert.equal(a.merged, false);
  // Cihaz B: A'yı görmeden 2'yi siler
  const b = await (await put(env, { movie: [base.movie[0]], tv: [], anime: [], sliders, deleted: { movie: { 2: '2026-12-03T00:00:00.000Z' } } })).json();
  assert.equal(b.merged, true, "B'nin gönderdiğinde 3 yoktu, yanıt birleşimi taşımalı");
  assert.deepEqual(b.watchlist.movie.map((m) => m.id).sort(), [1, 3]);

  // Cihaz A tekrar eski listeyle (2 dahil) gönderse bile 2 geri gelmez
  const again = await (await put(env, { ...base, movie: [...base.movie, { id: 3, title: 'Alien', dateAdded: '2026-12-02T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z' }] })).json();
  assert.deepEqual(again.watchlist.movie.map((m) => m.id).sort(), [1, 3]);
});

test('CORS varsayılan kapalı; yalnız ALLOWED_ORIGINS içindeki kökene açılır', async () => {
  const env = { WATCHFLOW_KV: createMemoryKv(), SYNC_TOKEN: 'tok', ALLOWED_ORIGINS: 'https://ok.example' };
  const mk = (origin) => watchlistFn.onRequestGet({ request: new Request('https://x.dev/api/watchlist', { headers: { ...auth(), Origin: origin } }), env });
  assert.equal((await mk('https://evil.example')).headers.get('Access-Control-Allow-Origin'), null);
  assert.equal((await mk('https://ok.example')).headers.get('Access-Control-Allow-Origin'), 'https://ok.example');
});
