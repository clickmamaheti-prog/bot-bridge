'use strict';
// Tes sweeper file 24 jam. Jalankan: node test-file-sweeper.js
// (dari folder bot, tanpa WA asli)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sweepOldFiles, DAY_MS } = require('./agent/file-sweeper');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('ok   - ' + name); }
  else { fail++; console.log('FAIL - ' + name + (extra ? '\n       ' + String(extra).slice(0, 300) : '')); }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sweeper-'));
const filesDir = path.join(tmp, 'files');
const imagesDir = path.join(tmp, 'images');
fs.mkdirSync(filesDir);
fs.mkdirSync(imagesDir);
const old = Date.now() - 25 * 3600 * 1000; // 25 jam lalu
const fresh = Date.now() - 60 * 1000; // 1 menit lalu
function mk(dir, name, mtime) {
  const f = path.join(dir, name);
  fs.writeFileSync(f, 'x');
  fs.utimesSync(f, new Date(mtime), new Date(mtime));
  return f;
}
mk(filesDir, 'contoh-lama.html', old);
mk(filesDir, 'contoh-baru.html', fresh);
mk(imagesDir, 'gambar-lama.jpg', old);
mk(imagesDir, 'gambar-baru.jpg', fresh);
// Subfolder berisi file lama: tidak disentuh (sweeper tidak rekursif).
const sub = path.join(filesDir, 'sub');
fs.mkdirSync(sub);
mk(sub, 'di-dalam-sub.txt', old);

const res = sweepOldFiles({ dirs: [filesDir, imagesDir, path.join(tmp, 'tidak-ada')], maxAgeMs: DAY_MS, log: () => {} });
check('file 25 jam dihapus',
  res.deleted.some((d) => d.file === 'contoh-lama.html') && res.deleted.some((d) => d.file === 'gambar-lama.jpg'),
  JSON.stringify(res.deleted));
check('file baru dipertahankan',
  fs.existsSync(path.join(filesDir, 'contoh-baru.html')) && fs.existsSync(path.join(imagesDir, 'gambar-baru.jpg')));
check('file lama benar-benar hilang', !fs.existsSync(path.join(filesDir, 'contoh-lama.html')));
check('subfolder tidak disentuh', fs.existsSync(path.join(sub, 'di-dalam-sub.txt')));
check('folder tidak ada tidak error', res.errors.length === 0, JSON.stringify(res.errors));
check('DAY_MS = 24 jam', DAY_MS === 24 * 3600 * 1000, String(DAY_MS));

fs.rmSync(tmp, { recursive: true, force: true });
console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
process.exit(fail ? 1 : 0);
