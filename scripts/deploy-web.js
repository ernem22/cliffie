#!/usr/bin/env node
// Web sürümünü Cloudflare Pages'e yükler: önce yapılandırmayı denetler, sonra derler ve gönderir.
//   npm run deploy:web            → üretim (production)
//   npm run deploy:web -- --preview → önizleme dalı
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { build } = require('./build-frontend');

const root = path.resolve(__dirname, '..');
const cfg = fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8');
if (cfg.includes('REPLACE_WITH_KV_NAMESPACE_ID')) {
  console.error(
    'wrangler.jsonc içinde KV kimliği girilmemiş.\n' +
      '  1) npx wrangler kv namespace create WATCHFLOW_KV\n' +
      '  2) çıktıdaki "id" değerini wrangler.jsonc → kv_namespaces[0].id alanına yaz.'
  );
  process.exit(1);
}

build('web');
const args = ['wrangler', 'pages', 'deploy'];
// Dal adı açıkça verilir: yoksa wrangler çalışılan git dalını kullanır ve yayın önizlemeye düşer
args.push('--branch', process.argv.includes('--preview') ? 'preview' : 'main');
execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
console.log('\nYayınlandı. SYNC_TOKEN tanımlı değilse API her isteği reddeder: npx wrangler pages secret put SYNC_TOKEN');
