'use strict';
// Senkron birleştirme kuralları: silme kayıtları ve liste (slider) düzeni.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../core/watchlist-core');

const T = (d) => `2026-12-${String(d).padStart(2, '0')}T00:00:00.000Z`;
const movie = (id, status, d = 1) => ({ id, title: 'M' + id, type: 'movie', status, dateAdded: T(d), updatedAt: T(d) });
const names = (wl, cat = 'movie') => wl.sliders[cat].map((s) => s.name);

test('iki cihazın ayrı kimlikli varsayılan listeleri birleşince çoğalmaz', () => {
  const a = Core.createEmptyWatchlist({ nowMs: Date.parse(T(1)) });
  const b = Core.createEmptyWatchlist({ nowMs: Date.parse(T(2)) });
  assert.notEqual(a.sliders.movie[0].id, b.sliders.movie[0].id);
  const m = Core.mergeWatchlists(a, b);
  for (const cat of Core.SLIDER_CATEGORIES) {
    assert.equal(m.sliders[cat].length, a.sliders[cat].length, `${cat} listeleri çoğaldı`);
  }
});

test('liste yeniden adlandırma son düzenleyen cihazdan gelir; eski ad geri dönmez', () => {
  const base = Core.normalizeWatchlist({ ...Core.createEmptyWatchlist({ nowMs: Date.parse(T(1)) }), movie: [movie(1, 'İzlenecek')], updatedAt: T(1) });
  // A: "İzlenecek" → "Sonra" (öğe de taşınır), liste damgası 3
  const renamed = JSON.parse(JSON.stringify(base));
  renamed.sliders.movie = renamed.sliders.movie.map((s) => (s.name === 'İzlenecek' ? { ...s, name: 'Sonra' } : s));
  renamed.movie[0] = { ...renamed.movie[0], status: 'Sonra', updatedAt: T(3) };
  const a = Core.updateWatchlist(base, renamed, { nowIso: T(3) });
  const aStamped = Core.stampSliders(base, a, { nowIso: T(3) });
  assert.equal(aStamped.slidersUpdatedAt, T(3));
  // B: liste düzenine dokunmadan daha yeni bir yapım ekler (belge damgası 4 ama liste damgası yok)
  const b = Core.addToWatchlist(base, movie(2, 'İzlendi', 4), { nowIso: T(4) });

  const m = Core.mergeWatchlists(b, aStamped);
  assert.ok(names(m).includes('Sonra'));
  assert.ok(!names(m).includes('İzlenecek'), 'eski ad geri gelmemeli');
  assert.deepEqual(m.movie.map((i) => i.id).sort(), [1, 2]);
});

test('kazanan düzende olmayan ama bir yapımın kullandığı liste korunur', () => {
  const a = Core.normalizeWatchlist({ movie: [], sliders: { movie: [{ id: 'a1', name: 'İzlendi' }] }, slidersUpdatedAt: T(5), updatedAt: T(5) });
  const b = Core.normalizeWatchlist({ movie: [movie(7, 'Festival', 2)], sliders: { movie: [{ id: 'b1', name: 'İzlendi' }, { id: 'b2', name: 'Festival' }] }, updatedAt: T(2) });
  const m = Core.mergeWatchlists(a, b);
  assert.deepEqual(names(m), ['İzlendi', 'Festival']);
});

test('tam liste güncellemesinde çıkarılan yapım silme kaydı alır; yeniden eklenince kayıt kalkar', () => {
  const base = Core.normalizeWatchlist({ movie: [movie(1, 'İzlendi'), movie(2, 'İzlendi')], updatedAt: T(1) });
  const next = JSON.parse(JSON.stringify(base));
  next.movie = next.movie.filter((i) => i.id !== 2);
  const u = Core.updateWatchlist(base, next, { nowIso: T(2) });
  assert.equal(u.deleted.movie['2'], T(2));
  // diğer cihaz hâlâ 2'yi tutuyor → birleşimde gitmeli
  assert.deepEqual(Core.mergeWatchlists(base, u).movie.map((i) => i.id), [1]);
  // daha sonra yeniden eklenirse kalır ve kayıt temizlenir
  const readded = Core.addToWatchlist(u, movie(2, 'İzlenecek', 3), { nowIso: T(3) });
  assert.equal(readded.deleted, undefined);
  assert.deepEqual(Core.mergeWatchlists(u, readded).movie.map((i) => i.id).sort(), [1, 2]);
});

test('çok eski silme kayıtları budanır', () => {
  const wl = Core.normalizeWatchlist({ movie: [], deleted: { movie: { 1: '2024-01-01T00:00:00.000Z', 2: T(10) } } }, { nowIso: T(15) });
  assert.deepEqual(Object.keys(wl.deleted.movie), ['2']);
});
