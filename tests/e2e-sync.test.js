'use strict';
// Uçtan uca senkron: iki "cihaz" (ayrı yerel depolar) gerçek bir Watchflow sunucusuna bağlanır.
// Varsayılan olarak ATLANIR. Çalıştırmak için (yerelde, gerçek veriye dokunmaz):
//   1) .dev.vars içinde SYNC_TOKEN=... ;  npm run dev:web
//   2) WATCHFLOW_E2E_URL=http://localhost:8788 WATCHFLOW_E2E_TOKEN=... node --test tests/e2e-sync.test.js
// DİKKAT: Sunucudaki listeye yazar; yayındaki sunucuya karşı çalıştırma.
const test = require('node:test');
const assert = require('node:assert/strict');
const WebWatchflowAPI = require('../web/webWatchflowAPI');

const URL_ = process.env.WATCHFLOW_E2E_URL;
const TOKEN = process.env.WATCHFLOW_E2E_TOKEN;

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

function device() {
  return WebWatchflowAPI.createWebWatchflowAPI({
    storage: memoryStorage(),
    defaultSyncUrl: URL_,
    fetchFn: fetch,
    documentObj: null,
    windowObj: null
  });
}

const ids = async (api, type = 'movie') => (await api.getWatchlist())[type].map((i) => i.id).sort((a, b) => a - b);
const uniq = Date.now() % 1e6; // önceki çalıştırmalarla çakışmasın
const item = (n, title) => ({ id: uniq * 10 + n, type: 'movie', title, status: 'İzlenecek', year: 2020 });

test('iki cihaz: ekleme, silme ve eşzamanlı değişiklikler kaybolmadan eşitlenir', { skip: !URL_ || !TOKEN }, async () => {
  const a = device();
  const b = device();

  assert.deepEqual(await a.connectSync({ token: 'yanlis' }), { success: false, reason: 'unauthorized' });
  assert.equal((await a.connectSync({ token: TOKEN })).success, true);
  assert.equal(a.getSyncConfig().connected, true);

  await a.addToWatchlist(item(1, 'Bir'));
  await a.addToWatchlist(item(2, 'İki'));
  await a.flushSync();

  assert.equal((await b.connectSync({ token: TOKEN })).success, true);
  const bIds = await ids(b);
  assert.ok(bIds.includes(uniq * 10 + 1) && bIds.includes(uniq * 10 + 2), 'B, A\'nın eklediklerini almalı');
  // Her cihaz varsayılan listeleri kendi kimlikleriyle doğurur; birleşimde çoğalmamalı
  const bLists = (await b.getWatchlist()).sliders;
  for (const cat of ['movie', 'tv', 'anime']) {
    const names = bLists[cat].map((s) => s.name.toLocaleLowerCase('tr'));
    assert.equal(new Set(names).size, names.length, `${cat} listeleri çoğaldı: ${names.join(', ')}`);
  }

  // B siler → A'da da gider (silme kaydı sayesinde geri gelmez)
  await b.removeFromWatchlist(uniq * 10 + 2, 'movie');
  await b.flushSync();
  await a.syncNow();
  assert.ok(!(await ids(a)).includes(uniq * 10 + 2), 'silinen yapım A\'dan da gitmeli');

  // Eşzamanlı: ikisi de birbirini görmeden ekler ve gönderir → sunucu birleştirir
  await a.addToWatchlist(item(3, 'Üç (A)'));
  await b.addToWatchlist(item(4, 'Dört (B)'));
  await a.flushSync();
  await b.flushSync();
  await a.syncNow();
  for (const api of [a, b]) {
    const got = await ids(api);
    assert.ok(got.includes(uniq * 10 + 3) && got.includes(uniq * 10 + 4), 'iki eklemenin ikisi de korunmalı');
    assert.ok(!got.includes(uniq * 10 + 2), 'silinen geri gelmemeli');
  }

  // Bağlantıyı kesmek yerel veriyi silmez
  await b.disconnectSync();
  assert.equal(b.getSyncConfig().connected, false);
  assert.ok((await ids(b)).includes(uniq * 10 + 3));
});
