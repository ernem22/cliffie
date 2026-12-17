const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');

test('tauri/dist: scriptler bundler olmadan sırayla yüklenir ve window.watchflowAPI oluşur', () => {
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build-tauri-frontend.js')], { stdio: 'pipe' });
  const dist = path.join(root, 'tauri', 'dist');
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  assert.strictEqual(srcs[srcs.length - 1], 'renderer.js');
  const prelude = srcs.slice(0, -1);
  assert.ok(prelude.includes('tauri/bootstrap.js'));

  const classes = new Set();
  const win = {
    __TAURI__: { fs: { exists: async () => false, readTextFile: async () => '', writeTextFile: async () => {}, mkdir: async () => {}, copyFile: async () => {}, remove: async () => {}, BaseDirectory: { AppData: 14 } }, path: { appDataDir: async () => 'C:/appdata', join: async (...p) => p.join('/') } },
    localStorage: { getItem: () => null },
    document: { body: { classList: { add: (c) => classes.add(c) } } }
  };
  const ctx = vm.createContext({ console, localStorage: win.localStorage, document: win.document, __TAURI__: win.__TAURI__ });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  for (const s of prelude) vm.runInContext(fs.readFileSync(path.join(dist, s), 'utf8'), ctx, { filename: s });
  assert.strictEqual(typeof ctx.watchflowAPI.addToWatchlist, 'function');
  assert.ok(classes.has('platform-tauri'));
  for (const f of ['lang/tr.json', 'lang/en.json']) assert.ok(fs.existsSync(path.join(dist, f)));
});
