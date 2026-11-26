'use strict';
// Tes F1: dash, backtick inline, dan kutip nama file dibersihkan.
// Jalankan: node test-format-clean.js (dari folder bot)

const { formatWhatsApp } = require('./agent/format');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('ok   - ' + name); }
  else { fail++; console.log('FAIL - ' + name + (extra ? '\n       ' + extra : '')); }
}

const QUOTED_FILE_RE = /["“”][\w.\-]+\.[A-Za-z0-9]+["“”]/;
function assertClean(label, out, files) {
  check(label + ': tanpa em dash', !out.includes('—'), out);
  check(label + ': tanpa en dash', !out.includes('–'), out);
  check(label + ': tanpa backtick', !out.includes('`'), out);
  check(label + ': tanpa "nama-file"', !QUOTED_FILE_RE.test(out), out);
  for (const f of files) check(label + ': nama file utuh ' + f, out.includes(f), out);
}

// ---- Tiga pesan bot dari screenshot audit (input mentah) ----
const msg1 = 'Maaf, file "cleanup.js" tidak ditemukan di bot, jadi tidak bisa dikirim. Coba minta dibuat ulang.';
const msg2 = 'Maaf, file "cleanup2.js" tidak ditemukan di bot, jadi tidak bisa dikirim. Coba minta dibuat ulang.';
const msg3 = [
  'Bersih. Kedua landing page udah kehapus:',
  '',
  '- `contoh-landing-jasa-digital.html` — dihapus',
  '- `landing-kopi-senja.html` — dihapus',
  '',
  'Sisa file di folder: `sysinfo.js`, `vector-live-test.md`, `laporan-test.md`.',
  '',
  'Satu catatan: link review yang tadi ada di server publik — gua nggak punya akses buat ngehapusnya.',
  '',
  'Catatan: "cleanup.js", "cleanup2.js" gagal terkirim (file tidak ditemukan; file tidak ditemukan). Ketik: kirim ulang cleanup.js, cleanup2.js untuk mencoba lagi.'
].join('\n');

const o1 = formatWhatsApp(msg1);
const o2 = formatWhatsApp(msg2);
const o3 = formatWhatsApp(msg3);

assertClean('pesan1', o1, ['cleanup.js']);
assertClean('pesan2', o2, ['cleanup2.js']);
assertClean('pesan3', o3, [
  'contoh-landing-jasa-digital.html',
  'landing-kopi-senja.html',
  'sysinfo.js',
  'vector-live-test.md',
  'laporan-test.md',
  'cleanup.js',
  'cleanup2.js'
]);

check('pesan1: kalimat terbaca', o1.includes('file cleanup.js tidak ditemukan di bot'), o1);
check('pesan3: bullet + koma', o3.includes('• contoh-landing-jasa-digital.html, dihapus'), o3);
check('pesan3: catatan server publik', o3.includes('di server publik, gua nggak punya akses'), o3);
check('pesan3: footer kutip hilang', o3.includes('Catatan: cleanup.js, cleanup2.js gagal terkirim'), o3);

// ---- Aturan dash ----
check('dash em berspasi jadi koma', formatWhatsApp('satu — dua') === 'satu, dua');
check('dash en berspasi jadi koma', formatWhatsApp('satu – dua') === 'satu, dua');
check('hyphen berspasi jadi koma', formatWhatsApp('satu - dua') === 'satu, dua');
check('hyphen tanpa spasi utuh', formatWhatsApp('file contoh-landing-jasa-digital.html ada') === 'file contoh-landing-jasa-digital.html ada');

// ---- Kutip ----
check('kutip kalimat biasa tidak dihapus', formatWhatsApp('Dia bilang "halo dunia" tadi') === 'Dia bilang "halo dunia" tadi');
check('kutip angka tidak dihapus', formatWhatsApp('versi "3.5" dipakai') === 'versi "3.5" dipakai');

// ---- Inline code: backtick dibuang, isi tetap ----
check('inline code jadi polos', formatWhatsApp('Buka `index.js` sekarang') === 'Buka index.js sekarang');

// ---- Blok kode tetap apa adanya ----
const codeIn = 'Contoh:\n```js\nrm -rf x - y — z "a.js"\n```\nSelesai.';
const codeOut = formatWhatsApp(codeIn);
check('blok kode dipertahankan', codeOut.includes('```\nrm -rf x - y — z "a.js"\n```'), codeOut);

// ---- Idempotent ----
check('idempotent pesan3', formatWhatsApp(o3) === o3, formatWhatsApp(o3));

console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
process.exit(fail ? 1 : 0);
