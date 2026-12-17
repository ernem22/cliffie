'use strict';
// Bellek: TMDB görselleri gösterilen boyutta istenir; Tauri kabuğu gizli pencereyi arka plana alır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

function loadCore() {
  const listeners = {};
  const el = () => ({ dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {} });
  const document = {
    documentElement: el(),
    body: el(),
    createElement: el,
    addEventListener: (n, f) => { listeners[n] = f; },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const store = new Map();
  const ctx = {
    console, document,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    navigator: { language: 'tr-TR' },
    setTimeout, clearTimeout
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('src', 'renderer', 'app', 'core.js'), ctx, { filename: 'core.js' });
  return { WF: ctx.WF, listeners };
}

const P = 'https://image.tmdb.org/t/p/w500/abc.jpg';

test('tmdbAt: TMDB adresini istenen genişliğe çevirir, diğerlerine dokunmaz', () => {
  const { WF } = loadCore();
  assert.equal(WF.tmdbAt(P, 92), 'https://image.tmdb.org/t/p/w92/abc.jpg');
  assert.equal(WF.tmdbAt('https://image.tmdb.org/t/p/original/x.jpg', 300), 'https://image.tmdb.org/t/p/w300/x.jpg');
  assert.equal(WF.tmdbAt('https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/b1.jpg', 92), 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/b1.jpg');
  assert.equal(WF.tmdbAt(null, 92), null);
  assert.equal(WF.tmdbAt('', 92), '');
});

test('bgUrl: çift önekli eski adresi onarır, genişlik verilirse küçültür, tırnağı kaçırır', () => {
  const { WF } = loadCore();
  const broken = 'https://image.tmdb.org/t/p/w1280https://image.tmdb.org/t/p/w1280/bd.jpg';
  assert.equal(WF.bgUrl(broken), 'https://image.tmdb.org/t/p/w1280/bd.jpg');
  assert.equal(WF.bgUrl(broken, 300), 'https://image.tmdb.org/t/p/w300/bd.jpg');
  assert.equal(WF.bgUrl("https://x.test/a'b.jpg", 300), 'https://x.test/a%27b.jpg');
  assert.equal(WF.bgUrl(undefined, 300), '');
});

test('WF.img: TMDB posteri srcset + sizes="auto" ile, diğer görseller düz src ile', () => {
  const { WF } = loadCore();
  const tm = String(WF.img(P, 'Dark'));
  for (const w of WF.TMDB_W) assert.ok(tm.includes(`https://image.tmdb.org/t/p/w${w}/abc.jpg ${w}w`), `w${w} eksik`);
  assert.match(tm, /sizes="auto, 160px"/);
  assert.match(tm, /loading="lazy"/); // sizes="auto" yalnız tembel yüklemeyle çalışır
  assert.match(tm, new RegExp(`src="${P}"`)); // yedek ve "yüklendi" anahtarı değişmez
  const ani = String(WF.img('https://s4.anilist.co/x/medium/b1.jpg', ''));
  assert.doesNotMatch(ani, /srcset/);
  const none = String(WF.img(null, ''));
  assert.doesNotMatch(none, /srcset/);
  assert.match(none, /src="data:image\/svg\+xml/);
});

test('görsel hatası: srcset de kaldırılır (yoksa tarayıcı yedek src\'yi yok sayar)', () => {
  const { WF, listeners } = loadCore();
  const removed = [];
  const im = { tagName: 'IMG', dataset: {}, src: P, removeAttribute: (a) => removed.push(a), classList: { remove() {} } };
  listeners.error({ target: im });
  assert.deepEqual(removed.sort(), ['sizes', 'srcset']);
  assert.equal(im.src, WF.PLACEHOLDER);
  assert.equal(im.dataset.fb, '1');
});

test('kayıtlı TMDB adresleri "original" boyutta istenmez', () => {
  for (const f of ['core/api-client.js']) {
    assert.doesNotMatch(read(f), /t\/p\/original/, f);
  }
});

test('detay arka planı net gösterilir: tam genişlik dosya istenir (w300 bulanıklaşıyordu)', () => {
  const js = read('src', 'renderer', 'app', 'detail.js');
  assert.match(js, /bgUrl\(sub\.backdropUrl, 1280\)/);
  assert.match(js, /bgUrl\(sub\.imageUrl, 780\)/); // poster için TMDB'de w1280 yok
  assert.doesNotMatch(js, /bgUrl\([^)]*, 300\)/);
});

test('mini pencere posteri ve baskın renk küçük görselden', () => {
  assert.match(read('src', 'renderer', 'app', 'tray.js'), /poster: WF\.tmdbAt\(it\.imageUrl, \d+\)/);
  assert.match(read('src', 'renderer', 'app', 'core.js'), /url = tmdbAt\(url, 92\)/);
});

test('Tauri kabuğu: arka plan olayı adı iki tarafta aynı, mini gizlenmez kapatılır', () => {
  const rs = read('src-tauri', 'src', 'lib.rs');
  const js = read('src', 'renderer', 'app', 'app.js');
  assert.ok(/emit_to\(.*"app:background"/.test(rs), "lib.rs app:background yaymıyor");
  assert.match(js, /listen\('app:background'/);
  assert.ok(rs.includes("COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW"));
  assert.ok(rs.includes('SetIsVisible(!bg)'), 'gizli pencerede WebView2 görünmez yapılmalı');
  // Tepside sayfa "hidden" olsa da eşitleme ve yayın denetimi sürer
  assert.ok(js.includes('(document.hidden && !WF.inBackground)'));
  assert.ok(read('src', 'renderer', 'app', 'refresh.js').includes('!document.hidden || WF.inBackground'));
  // Arka planda çizim yapılmaz; dönüşte tam çizim
  assert.ok(js.includes('if (rafId || WF.inBackground) return;'));
  const showMain = rs.slice(rs.indexOf('fn show_main'), rs.indexOf('fn show_mini'));
  assert.match(showMain, /\.destroy\(\)/);
  assert.ok(!rs.includes("CLIFFIE_EXP"), 'ölçüm anahtarları üretim koduna kalmamalı');
  // webview2-com, wry'ın kullandığı sürümle aynı olmalı (yoksa ICoreWebView2 türleri uyuşmaz)
  const lock = read('src-tauri', 'Cargo.lock');
  const wv = [...lock.matchAll(/name = "webview2-com"\nversion = "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(wv).size, 1, `birden çok webview2-com sürümü: ${wv}`);
});
