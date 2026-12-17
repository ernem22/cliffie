'use strict';
// Yarım bırakılan bölüm: kayıt yolu (core), izlenince düşmesi, geri alma, izlenecekten izleniyora geçiş.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Core = require('../core/watchlist-core.js');

const root = path.resolve(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

/** Arayüz modüllerini, diske core ile yazan sahte bir API üzerinde yükler (Tauri/web ile aynı yazım yolu). */
async function loadApp(doc) {
  const el = () => ({ dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {} });
  const document = { documentElement: el(), body: el(), createElement: el, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  const mem = new Map();
  let disk = Core.normalizeWatchlist(doc);
  const ok = (wl) => { disk = wl; return { success: true }; };
  const ctx = {
    console, document, setTimeout, clearTimeout,
    localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    navigator: { language: 'tr-TR' },
    addEventListener() {}
  };
  ctx.window = ctx;
  ctx.watchflowAPI = {
    getWatchlist: async () => JSON.parse(JSON.stringify(disk)),
    updateWatchlist: async (wl) => ok(Core.normalizeWatchlist(wl)),
    addToWatchlist: async (it) => ok(Core.addToWatchlist(disk, it)),
    updateEpisodeStatus: async (d) => ok(Core.updateEpisodeStatus(disk, d))
  };
  vm.createContext(ctx);
  for (const m of ['core', 'strings', 'store']) vm.runInContext(read('src', 'renderer', 'app', m + '.js'), ctx, { filename: m + '.js' });
  await ctx.WF.store.load();
  return { WF: ctx.WF, disk: () => disk, find: () => ctx.WF.store.find('tv', 7) };
}

const DOC = {
  movie: [], anime: [],
  tv: [{
    id: 7, title: 'Dizi', year: 2020, status: 'İzlenecek', dateAdded: '2025-01-01T00:00:00Z', watchedEpisodes: [],
    seasons: [{ seasonNumber: 1, episodeCount: 4 }]
  }],
  sliders: { tv: [{ id: 'a', name: 'İzleniyor', index: 0 }, { id: 'b', name: 'İzlenecek', index: 1 }, { id: 'c', name: 'İzlendi', index: 2 }] }
};
const idle = (WF) => WF.store.whenIdle();

test('yarım bıraktım: dakika ile kaydedilir, izlenmiş sayılmaz, izleniyora geçer', async () => {
  const { WF, disk, find } = await loadApp(DOC);
  WF.store.setPartial(find(), 1, 2, 23);
  await idle(WF);
  const it = disk().tv[0];
  assert.equal(it.partialEps.s1e2.min, 23);
  assert.ok(it.partialEps.s1e2.at);
  assert.deepEqual([...(it.watchedEpisodes || [])], []);
  assert.equal(it.status, 'İzleniyor');
  assert.equal(WF.store.partialOf(find(), 1, 2).min, 23);
  assert.equal(WF.store.progress(find()).watched, 0, 'ilerleme değişmez');
  assert.deepEqual({ ...WF.store.nextEp(find()) }.episode, 1);
});

test('dakikasız yarım ve kaldırma; geri al eski hale döner', async () => {
  const { WF, disk, find } = await loadApp(DOC);
  WF.store.setPartial(find(), 1, 1, null);
  await idle(WF);
  assert.equal('min' in disk().tv[0].partialEps.s1e1, false);
  const r = WF.store.setPartial(find(), 1, 1, false);
  await idle(WF);
  assert.deepEqual({ ...disk().tv[0].partialEps }, {});
  r.undo(); await idle(WF);
  assert.ok(disk().tv[0].partialEps.s1e1, 'geri alınca yarım kaydı döner');
});

test('bölüm izlenince yarım kaydı diskte de düşer (tek bölüm, sezon, tamamla)', async () => {
  const { WF, disk, find } = await loadApp(DOC);
  WF.store.setPartial(find(), 1, 2, 10);
  WF.store.setPartial(find(), 1, 4, 5);
  await idle(WF);
  WF.store.setEpisode(find(), 1, 2, true);
  await idle(WF);
  assert.deepEqual(Object.keys(disk().tv[0].partialEps), ['s1e4']);
  assert.equal(WF.store.partialOf(find(), 1, 2), null);
  WF.store.setSeason(find(), 1, true);
  await idle(WF);
  assert.deepEqual({ ...disk().tv[0].partialEps }, {});
});

test('yarım kaydı core normalize/merge ile korunur', () => {
  const doc = Core.normalizeWatchlist({ ...DOC, tv: [{ ...DOC.tv[0], partialEps: { s1e3: { at: '2026-01-01T00:00:00Z', min: 12 } } }] });
  assert.equal(doc.tv[0].partialEps.s1e3.min, 12);
  const m = Core.mergeWatchlists(doc, Core.normalizeWatchlist(DOC));
  assert.equal(m.tv[0].partialEps.s1e3.min, 12);
});

test('arayüz: detayda sağ tık menüsü, bölüm kutusu sınıfı, ana sayfada not ve düğme, metinler', () => {
  const d = read('src', 'renderer', 'app', 'detail.js');
  assert.match(d, /addEventListener\('contextmenu'[\s\S]{0,200}halfMenu/);
  assert.match(d, /\$\{half \? 'h' : ''\}/);
  const h = read('src', 'renderer', 'app', 'home.js');
  assert.match(h, /data-h="half"/);
  assert.match(h, /case 'half'/);
  const str = read('src', 'renderer', 'app', 'strings.js');
  const keys = new Set([...(d + h + read('src', 'renderer', 'app', 'ui.js')).matchAll(/t\('(half\.[a-zA-Z]+)'/g)].map((m) => m[1]));
  assert.ok(keys.size >= 8);
  for (const k of keys) assert.equal(str.split(`'${k}':`).length - 1, 2, `${k} tr+en olmalı`);
  assert.match(read('src', 'renderer', 'css', 'stats.css'), /\.ep\.h\{/);
});

test('mini pencere: yarım düğmesi köprüye gider, köprü sıradaki bölümü yarım yapar/kaldırır, not gösterilir', () => {
  const mini = read('src', 'renderer', 'mini.js');
  assert.match(mini, /class="hb"/);
  assert.match(mini, /emit\('mini:half', \{ key: r\.key \}\)/);
  assert.match(mini, /r\.note \|\| r\.half/);
  const tray = read('src', 'renderer', 'app', 'tray.js');
  assert.match(tray, /listen\('mini:half'/);
  assert.match(tray, /setPartial\(it, n\.season, n\.episode, s\.partialOf\(it, n\.season, n\.episode\) \? false : null\)/);
  assert.match(tray, /half: half \? WF\.ui\.halfLabel\(half\) : ''/);
  assert.match(read('src', 'renderer', 'css', 'mini.css'), /\.it\.half \.hb/);
});
