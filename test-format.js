// Unit test formatter WhatsApp (agent/format.js).
// Jalankan: node test-format.js  (di VM lokal maupun di container VPS)
// Tidak butuh .env / API key — murni tes string.
const { formatWhatsApp, splitMessage, formatAndSplit, MAX_MSG_LEN } = require('./agent/format');

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}
function eq(name, input, expected) {
  const got = formatWhatsApp(input);
  if (got === expected) report(name, 'PASS', JSON.stringify(got));
  else report(name, 'FAIL', `expected=${JSON.stringify(expected)} got=${JSON.stringify(got)}`);
}
function noRawMd(name, input) {
  const got = formatWhatsApp(input);
  const bad = [];
  if (/\*\*/.test(got)) bad.push('** mentah');
  if (/^#+\s/m.test(got)) bad.push('# heading mentah');
  if (/```[a-zA-Z]/.test(got)) bad.push('```lang mentah');
  if (/\u0001/.test(got)) bad.push('placeholder bocor');
  if (bad.length) report(name, 'FAIL', bad.join(', ') + ' :: ' + JSON.stringify(got));
  else report(name, 'PASS', JSON.stringify(got).slice(0, 200));
}

// ---- 1. Daftar skill (kasus nyata dari screenshot Reza) ----
// Perilaku baru (perbaikan keterbacaan): ada baris kosong antara
// paragraf pembuka dan daftar, antar item daftar, serta antara
// daftar dan penutup.
eq('skill-list',
  'Gua punya skill ini, Bos:\n1. *web-research* – Cari info terbaru di web dan baca halaman.\n2. *browser-automation* – Buka halaman web lewat browser dan ambil screenshot.\n3. *documents* – Bikin dan baca file Word, Excel, PDF, CSV, atau Markdown.\n4. *image-generation* – Bikin gambar dari teks.\n5. *video-generation* – Bikin video pendek (Veo).\n6. *memory* – Simpan catatan penting.\n\nMau pakai yang mana?',
  'Gua punya skill ini, Bos:\n\n1. _web-research_, Cari info terbaru di web dan baca halaman.\n\n2. _browser-automation_, Buka halaman web lewat browser dan ambil screenshot.\n\n3. _documents_, Bikin dan baca file Word, Excel, PDF, CSV, atau Markdown.\n\n4. _image-generation_, Bikin gambar dari teks.\n\n5. _video-generation_, Bikin video pendek (Veo).\n\n6. _memory_, Simpan catatan penting.\n\nMau pakai yang mana?');

// ---- 2. Bold dan italic ----
eq('bold-italic', '**tebal** dan *miring* serta __tebal2__ dan _miring2_',
  '*tebal* dan _miring_ serta *tebal2* dan _miring2_');
eq('bold-italic-mix', '***tebal miring*** dan ~~coret~~',
  '*_tebal miring_* dan ~coret~');

// ---- 3. Heading dan subheading ----
eq('headings', '# Judul Utama\nTeks pembuka.\n## Sub Judul\n### Sub Sub',
  'Judul Utama\n\nTeks pembuka.\n\nSub Judul\n\nSub Sub');

// ---- 4. Daftar bernomor dan bullet ----
eq('lists', '1. satu\n2. dua\n3) tiga\n- apel\n* jeruk\n+ mangga',
  '1. satu\n2. dua\n3. tiga\n• apel\n• jeruk\n• mangga');
eq('nested-bullets', '- induk\n  - anak\n    - cucu',
  '• induk\n  • anak\n    • cucu');

// ---- 5. Tabel ----
eq('table',
  '| Nama | Umur | Kota |\n|---|---|---|\n| Reza | 36 | Subang |\n| Mochi | 2 | Rumah |',
  '• Nama: Reza | Umur: 36 | Kota: Subang\n• Nama: Mochi | Umur: 2 | Kota: Rumah');

// ---- 6. Blok kode (nama bahasa dibuang, isi utuh) ----
eq('code-block', 'Contoh kode:\n```js\nconst x = 1;\nconsole.log("**bukan bold**");\n```\nSelesai.',
  'Contoh kode:\n```\nconst x = 1;\nconsole.log("**bukan bold**");\n```\nSelesai.');
eq('inline-code', 'Jalankan `npm install` lalu `node index.js`.',
  'Jalankan npm install lalu node index.js.');

// ---- 7. Link ----
eq('link', 'Daftar di [MethaTech](https://console.methatech.eu.org/sign-up) sekarang.',
  'Daftar di MethaTech: https://console.methatech.eu.org/sign-up sekarang.');
eq('link-image', 'Lihat ![logo](https://example.com/logo.png) di atas.',
  'Lihat logo: https://example.com/logo.png di atas.');

// ---- 8. Kutipan dan hr ----
eq('quote-hr', '> Kutipan penting.\n\n---\n\nTeks setelah garis.',
  '│ Kutipan penting.\n\nTeks setelah garis.');

// ---- 9. Hasil web research (realistis) ----
noRawMd('web-research',
  '# Berita AI Terbaru\n\n## Model Baru\n\n**Gemini 3.8** dirilis dengan *peningkatan* besar. Baca di [blog resmi](https://example.com/blog).\n\n- Poin satu\n- Poin dua\n\n| Model | Skor |\n|---|---|\n| A | 90 |\n| B | 85 |');

// ---- 10. Respons panjang + pemotongan aman ----
{
  const long = ('Paragraf panjang berisi kata-kata. '.repeat(40) + '\n\n').repeat(30);
  const chunks = formatAndSplit(long, 2000);
  const balanced = chunks.every((c) => ((c.match(/```/g) || []).length % 2 === 0));
  const rejoined = chunks.join('\n\n');
  const fmt = formatWhatsApp(long);
  report('long-split', chunks.length > 1 && balanced && rejoined.replace(/\s+/g, ' ') === fmt.replace(/\s+/g, ' ') ? 'PASS' : 'FAIL',
    `${chunks.length} chunks, balanced=${balanced}, total=${chunks.reduce((a, c) => a + c.length, 0)} chars`);
  report('long-split-maxlen', chunks.every((c) => c.length <= 2000) ? 'PASS' : 'FAIL',
    `max chunk=${Math.max(...chunks.map((c) => c.length))}`);
}
{
  // Pemotongan tidak merusak blok kode.
  const withCode = 'Pembuka.\n\n```js\n' + 'const a = 1;\n'.repeat(200) + '```\n\nPenutup.';
  const chunks = formatAndSplit(withCode, 500);
  const balanced = chunks.every((c) => ((c.match(/```/g) || []).length % 2 === 0));
  report('long-split-code', chunks.length > 1 && balanced ? 'PASS' : 'FAIL',
    `${chunks.length} chunks, balanced=${balanced}`);
}

// ---- 11. Hasil autonomous multi-step task ----
noRawMd('multi-step',
  '# Ringkasan Berita AI\n\n## Temuan Utama\n\n1. **Model baru** dirilis hari ini.\n2. *Harga* turun 20%.\n\n| Topik | Status |\n|---|---|\n| Riset | Selesai |\n\nFile tersimpan: `laporan.md`. Lihat [sumber](https://example.com/news).');

// ---- 12. Pesan error dan notifikasi progres ----
eq('error-msg', 'Maaf Bos, ada error: **gagal** memuat `config.json`.',
  'Maaf Bos, ada error: *gagal* memuat config.json.');
eq('progress-msg', 'Lagi dikerjain, Bos. Sebentar ya...', 'Lagi dikerjain, Bos. Sebentar ya...');

// ---- 13. Tidak ada formatting ganda / kerusakan bila dipanggil dua kali ----
// Catatan: formatter dirancang untuk input Markdown dan dipanggil SEKALI di
// send boundary. *teks* (WA bold) tidak bisa dibedakan dari *teks*
// (Markdown italic), jadi pass kedua bisa mengubah * menjadi _. Yang
// dijamin: tidak ada konten yang hilang dan tidak ada Markdown mentah.
{
  const once = formatWhatsApp('**tebal** dan *miring*');
  const twice = formatWhatsApp(once);
  const noRaw = !/\*\*/.test(twice) && !/^#+\s/m.test(twice) && !/\u0001/.test(twice);
  const contentKept = /tebal/.test(twice) && /miring/.test(twice);
  report('no-double-format', once === '*tebal* dan _miring_' && noRaw && contentKept ? 'PASS' : 'FAIL',
    `once=${JSON.stringify(once)} twice=${JSON.stringify(twice)}`);
}

// ---- 14. Teks biasa tanpa Markdown tidak berubah ----
eq('plain-text', 'Halo Bos, mau dibantuin apa hari ini?', 'Halo Bos, mau dibantuin apa hari ini?');
eq('empty', '', '');
eq('multiplication-kept', 'Harga 2 * 3 = 6 ribu.', 'Harga 2 * 3 = 6 ribu.');

// ---- 15. MAX_MSG_LEN default ----
report('max-len', MAX_MSG_LEN === 60000 ? 'PASS' : 'FAIL', `MAX_MSG_LEN=${MAX_MSG_LEN}`);

console.log('\n=== RINGKASAN ===');
const counts = {};
for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
console.log(JSON.stringify(counts));
const failed = results.filter((r) => r.status === 'FAIL');
if (failed.length) { console.log('GAGAL:', failed.map((f) => f.name).join(', ')); process.exit(1); }
else console.log('Semua tes formatter lolos.');
