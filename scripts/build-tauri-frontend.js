#!/usr/bin/env node
// tauri.conf.json'un beforeBuild/beforeDev komutu. Asıl iş scripts/build-frontend.js'te (tauri hedefi).
// İsteğe bağlı ilk argüman: çıktı klasörü (testler paralel çalışırken tauri/dist ile yarışmasın diye).
const path = require('path');
const { build } = require('./build-frontend');

const out = build('tauri', process.argv[2]);
console.log(`Tauri frontend hazır: ${path.relative(path.resolve(__dirname, '..'), out)}`);
