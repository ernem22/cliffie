#!/usr/bin/env node
// Ortak arayüzü (src/renderer) DEĞİŞTİRMEDEN hedef klasöre kopyalar ve HTML'e platform köprüsünü enjekte eder.
//   node scripts/build-frontend.js tauri [çıktı]   → tauri/dist   (Tauri WebView)
//   node scripts/build-frontend.js web   [çıktı]   → web/dist     (Cloudflare Pages)
// Aynı renderer, aynı core; fark yalnız depolama/köprü katmanı ve güvenlik başlıklarıdır.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');

const CORE = ['core/watchlist-core.js', 'core/slider-core.js', 'core/api-client.js'];

// Web'de anime API'leri tarayıcıdan doğrudan, TMDB ise kendi anahtarınla doğrudan ya da /api/tmdb vekiliyle çağrılır.
const WEB_CONNECT = [
  "'self'",
  'https://graphql.anilist.co',
  'https://kitsu.io',
  'https://api.jikan.moe',
  'https://api.themoviedb.org'
];

const TARGETS = {
  tauri: {
    out: path.join(root, 'tauri', 'dist'),
    pages: ['index.html'],
    prelude: [
      ...CORE,
      'adapters/tauriFsAdapter.js',
      'adapters/syncAdapter.js',
      'adapters/switchableAdapter.js',
      'adapters/createWatchflowAPI.js',
      'tauri/tauriWatchflowAPI.js',
      'tauri/bootstrap.js'
    ],
    // Eklenti çağrıları (http, fs, dialog…) IPC üzerinden gider; connect-src'de ipc: olmazsa önce engellenir.
    csp: [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' https: data: asset: http://asset.localhost",
      "font-src 'self' data:",
      "connect-src 'self' ipc: http://ipc.localhost https:"
    ]
  },
  web: {
    out: path.join(root, 'web', 'dist'),
    pages: ['index.html'],
    exclude: ['mini.html', 'mini.js', 'css/mini.css'], // Tauri mini pencere
    prelude: [
      ...CORE,
      'adapters/browserLocalAdapter.js',
      'adapters/syncAdapter.js',
      'adapters/switchableAdapter.js',
      'adapters/createWatchflowAPI.js',
      'web/webWatchflowAPI.js',
      'web/bootstrap.js'
    ],
    csp: [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' https: data:",
      "font-src 'self' data:",
      `connect-src ${WEB_CONNECT.join(' ')}`,
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'"
    ]
  }
};

function webExtras(out, csp) {
  // Cloudflare Pages başlık dosyası: CSP başlıkta da verilir (frame-ancestors yalnız başlıkta geçerli).
  fs.writeFileSync(
    path.join(out, '_headers'),
    [
      '/*',
      `  Content-Security-Policy: ${csp}`,
      '  X-Content-Type-Options: nosniff',
      '  Referrer-Policy: strict-origin-when-cross-origin',
      '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
      '',
      '/fonts/*',
      '  Cache-Control: public, max-age=31536000, immutable',
      ''
    ].join('\n')
  );
  const icon = path.join(root, 'src-tauri', 'icons', '32x32.png');
  if (fs.existsSync(icon)) fs.copyFileSync(icon, path.join(out, 'favicon.png'));
  const big = path.join(root, 'src-tauri', 'icons', '128x128@2x.png');
  if (fs.existsSync(big)) fs.copyFileSync(big, path.join(out, 'apple-touch-icon.png'));
}

function build(target, outDir) {
  const t = TARGETS[target];
  if (!t) throw new Error(`Bilinmeyen hedef: ${target} (tauri | web)`);
  const out = outDir ? path.resolve(outDir) : t.out;
  const csp = t.csp.join('; ');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.cpSync(path.join(root, 'src', 'renderer'), out, { recursive: true });
  fs.cpSync(path.join(root, 'src', 'lang'), path.join(out, 'lang'), { recursive: true });
  for (const rel of t.exclude || []) fs.rmSync(path.join(out, rel), { force: true });

  for (const rel of t.prelude) {
    const dest = path.join(out, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, rel), dest);
  }

  const tags = t.prelude.map((p) => `  <script src="${p}"></script>`).join('\n') + '\n';
  for (const page of t.pages) {
    const file = path.join(out, page);
    let html = fs.readFileSync(file, 'utf8');
    const m = html.match(/^[ \t]*<script src="renderer\.js"><\/script>/m);
    if (!m) throw new Error(`${page}: renderer script etiketi bulunamadı`);
    html = html
      .replace(/^[ \t]*<meta http-equiv="X-Content-Security-Policy"[^>]*>\r?\n/m, '')
      .replace(
        /<meta http-equiv="Content-Security-Policy" content="[^"]*">/,
        `<meta http-equiv="Content-Security-Policy" content="${csp.replace(/; frame-ancestors 'none'/, '')}">`
      );
    if (target === 'web') {
      html = html.replace(
        '<title>Watchflow</title>',
        '<title>Watchflow</title>\n  <link rel="icon" type="image/png" href="favicon.png">\n  <link rel="apple-touch-icon" href="apple-touch-icon.png">'
      );
    }
    fs.writeFileSync(file, html.replace(m[0], tags + m[0]));
  }

  if (target === 'web') webExtras(out, csp);
  return out;
}

module.exports = { build, TARGETS };

if (require.main === module) {
  const [target = 'tauri', outDir] = process.argv.slice(2);
  const out = build(target, outDir);
  console.log(`${target} arayüzü hazır: ${path.relative(root, out) || out}`);
}
