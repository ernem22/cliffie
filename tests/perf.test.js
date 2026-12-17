'use strict';
// Akıcılık: görünümler tek seferde gereksiz yere yeniden kurulmasın, gizli DOM birikmesin, yerleşim zorlanmasın.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

function fakeEl() {
  const el = { _html: '', children: 0, dataset: {}, hidden: false, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } };
  Object.defineProperty(el, 'innerHTML', { get: () => el._html, set: (v) => { el._html = v; el.writes = (el.writes || 0) + 1; } });
  el.querySelectorAll = () => [];
  el.querySelector = () => null;
  el.replaceChildren = () => { el._html = ''; el.cleared = (el.cleared || 0) + 1; };
  return el;
}

function loadCore() {
  const document = { documentElement: fakeEl(), body: fakeEl(), createElement: fakeEl, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  const ctx = { console, document, localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }), navigator: { language: 'tr' }, setTimeout, clearTimeout, CSS: { escape: (s) => s } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('src', 'renderer', 'app', 'core.js'), ctx);
  return ctx.WF;
}

test('mount: yumuşak çizimde içerik aynıysa DOM\'a dokunmaz; unmount sonrası yumuşak çizim bile baştan kurar', () => {
  const WF = loadCore();
  const el = fakeEl();
  WF.mount(el, WF.html`<p>${'a'}</p>`);
  assert.equal(el.writes, 1);
  WF.mount(el, WF.html`<p>${'a'}</p>`, { soft: true });
  assert.equal(el.writes, 1, 'aynı içerik yeniden yazılmamalı');
  WF.unmount(el);
  assert.equal(el.cleared, 1);
  WF.mount(el, WF.html`<p>${'a'}</p>`, { soft: true });
  assert.equal(el.writes, 2, 'boşaltılmış kök yumuşak çizimde de dolmalı');
  assert.equal(el.innerHTML, '<p>a</p>');
});

test('ray konumu çizimde okunmaz (ertelenmiş bölümü zorla yerleştirmesin), kayıttan geri yüklenir', () => {
  const WF = loadCore();
  const tr = { scrollLeft: 0 };
  const rail = { dataset: { railId: 'home-x' }, querySelector: () => tr };
  const el = fakeEl();
  el.querySelectorAll = (sel) => (sel === '.rail[data-rail-id]' && el._html ? [rail] : []);
  WF.railPos.set('home-x', 328);
  WF.mount(el, WF.html`<div class="rail" data-rail-id="home-x"></div>`);
  assert.equal(tr.scrollLeft, 328);
  const core = read('src', 'renderer', 'app', 'core.js');
  const mountSrc = core.slice(core.indexOf('const mount ='), core.indexOf('const unmount ='));
  assert.ok(!/\.scrollLeft\)/.test(mountSrc) && !/railPos\.set/.test(mountSrc), 'mount konum okumamalı');
});

function loadLinks() {
  const handlers = {};
  const timers = [];
  const mounts = [];
  const scanbar = fakeEl();
  const rootEl = fakeEl();
  rootEl.querySelector = (s) => (s === '[data-scanbar]' ? scanbar : null);
  rootEl.addEventListener = () => {};
  const WF = {
    views: {},
    html: (s, ...v) => s.reduce((a, x, i) => a + x + (i < v.length ? [].concat(v[i]).join('') : ''), ''),
    mount: (el, str, opts) => { mounts.push({ el: el === rootEl ? 'root' : el === scanbar ? 'bar' : '?', soft: !!(opts && opts.soft) }); return el; },
    icon: () => '', t: (k) => k, debounce: (fn) => fn,
    bus: { on: (n, f) => { handlers[n] = f; } },
    rel: { scan: { running: true, done: 1, total: 9 }, graph: () => [], suggestions: () => [], todoCount: () => 0 },
    ui: { bindCards() {}, rail: () => '', poster: () => '', empty: () => '', ring: () => '', typeLabel: () => '', ghostKey() {} },
    store: {}
  };
  const ctx = { WF, console, setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout() {} };
  vm.createContext(ctx);
  vm.runInContext(read('src', 'renderer', 'app', 'links.js'), ctx);
  WF.views.links.mount(rootEl);
  return { handlers, timers, mounts, render: WF.views.links.render };
}

test('ilişkiler: tarama ilerlemesi yalnız çubuğu günceller, grafik değişimi 2 sn\'de bir ve yumuşak çizer', () => {
  const L = loadLinks();
  L.render();
  assert.deepEqual(L.mounts.map((m) => m.el), ['root', 'bar']);
  L.mounts.length = 0;
  for (let i = 0; i < 10; i++) L.handlers['rel:progress']({});
  assert.ok(L.mounts.length === 10 && L.mounts.every((m) => m.el === 'bar'), 'ilerleme kökü yeniden kurmamalı');
  L.mounts.length = 0;
  for (let i = 0; i < 10; i++) L.handlers['rel:update']('k' + i);
  assert.equal(L.mounts.length, 0, 'grafik değişimi hemen çizmemeli');
  assert.equal(L.timers.filter((x) => x.ms === 2000).length, 1, 'tek bir 2 sn zamanlayıcısı');
  L.timers.find((x) => x.ms === 2000).f();
  assert.deepEqual(L.mounts.find((m) => m.el === 'root'), { el: 'root', soft: true });
});

test('ray senkronu: tüm belgeyi değil yalnız rayları izler; önce okur sonra yazar; ertelenmiş rayı ölçmez', () => {
  const ui = read('src', 'renderer', 'app', 'ui.js');
  assert.ok(!ui.includes('new MutationObserver(syncSoon)'), 'her DOM değişikliğinde tüm raylar ölçülmemeli');
  assert.ok(ui.includes('new MutationObserver(railsTouched)'));
  const fn = ui.slice(ui.indexOf('function syncRails'), ui.indexOf('const syncRail ='));
  assert.ok(fn.indexOf('scrollWidth') < fn.indexOf('classList.toggle'), 'ölçümler yazmalardan önce');
  assert.ok(fn.includes('contentVisibilityAuto: true'), 'ertelenmiş raylar atlanmalı');
  assert.ok(ui.includes("'contentvisibilityautostatechange'"), 'bölüm görünür olunca ölçülmeli');
});

test('görünüm değişince ayrılınan kök boşaltılır; ekran dışı bölümler ertelenir', () => {
  const app = read('src', 'renderer', 'app', 'app.js');
  assert.ok(/if \(current && current !== id && roots\[current\]\) WF\.unmount\(roots\[current\]\);/.test(app));
  const css = read('src', 'renderer', 'css', 'refine.css');
  assert.match(css, /\.lib-group,\.fr\{content-visibility:auto;contain-intrinsic-size:auto \d+px\}/);
});

test('Tauri: yerel app-region kapalı, sürükleme --app-drag ile JS\'ten (WebView2 başlık çubuğu yolu ana iş parçacığını kilitliyordu)', () => {
  const css = read('src', 'renderer', 'css', 'refine.css');
  assert.ok(css.includes('.platform-tauri,.platform-tauri *{-webkit-app-region:no-drag!important;app-region:no-drag!important}'));
  const shell = read('src', 'renderer', 'css', 'shell.css');
  // her yerel drag bölgesinin JS işareti de olmalı (Tauri JS kullanır)
  const nativeDrag = (shell.match(/-webkit-app-region: drag;/g) || []).length;
  const marked = (shell.match(/--app-drag: drag;/g) || []).length;
  assert.equal(marked, nativeDrag);
  const boot = read('tauri', 'bootstrap.js');
  assert.ok(boot.includes("getPropertyValue('--app-drag')"));
  assert.ok(!/getPropertyValue\('-webkit-app-region'\)/.test(boot), 'bootstrap kapatılmış yerel değeri okumamalı');
});

test('bootstrap regionOf: düğme sürüklemez, işaretli alan sürükler, işaretsiz alan hiçbir şey', () => {
  const src = read('tauri', 'bootstrap.js');
  const body = src.slice(src.indexOf('function regionOf'), src.indexOf("document.addEventListener('mousedown'"));
  const INTERACTIVE = 'button, a, input, textarea, select, label, summary, [role="button"], [contenteditable]';
  const el = (drag, interactive) => ({ nodeType: 1, closest: (s) => (s === INTERACTIVE && interactive ? {} : null), _d: drag });
  const ctx = { getComputedStyle: (e) => ({ getPropertyValue: () => e._d }) };
  vm.createContext(ctx);
  vm.runInContext(`var INTERACTIVE = ${JSON.stringify(INTERACTIVE)};\n${body}\nthis.regionOf = regionOf;`, ctx);
  assert.equal(ctx.regionOf(el(' drag', false)), 'drag');
  assert.equal(ctx.regionOf(el('drag', true)), 'no-drag');
  assert.equal(ctx.regionOf(el(' no-drag', false)), 'no-drag');
  assert.equal(ctx.regionOf(el('', false)), 'none');
  assert.equal(ctx.regionOf(null), 'none');
});
