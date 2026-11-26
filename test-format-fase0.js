// Unit test formatter Fase 0 (restrukturisasi keterbacaan).
// Jalankan: node test-format-fase0.js
// Menguji tahap baru restructureForReadability() di agent/format.js:
// baris kosong antar item daftar padat, pisah judul/deskripsi,
// potong paragraf panjang di batas kalimat, lindungi kode/tabel/
// kutipan/urutan proses, pecah pesan >65.000 karakter dengan rapi,
// dan integritas teks ala delivery (URL + nama file tidak rusak).
// Sebagian tes SENGAJA MERAH sebelum Fase 0 (TDD): mereka mendefinisikan
// kontrak yang harus dipenuhi implementasi restructureForReadability.
// Tes penjaga (F4/F5/F6/F8/F10) sudah hijau sekarang dan harus tetap hijau.
'use strict';

const {
  formatWhatsApp,
  splitMessage,
  formatAndSplit,
  MAX_MSG_LEN,
  restructureForReadability,
} = require('./agent/format');

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}
function check(name, cond, detail) {
  report(name, cond ? 'PASS' : 'FAIL', detail);
}
function eq(name, input, expected) {
  const got = formatWhatsApp(input);
  if (got === expected) report(name, 'PASS', JSON.stringify(got).slice(0, 200));
  else report(name, 'FAIL', `expected=${JSON.stringify(expected)} got=${JSON.stringify(got)}`);
}

// ---- F1: daftar bernomor padat (5 item, tiap item > 60 karakter) ----
// Harus ada baris kosong antar item setelah direstrukturisasi.
const denseList = [
  '1. Riset dan Web Search: mencari informasi terbaru di web, membaca halaman, dan merangkum hasilnya.',
  '2. Dokumen dan Data: membuat serta membaca file Word, Excel, PDF, CSV, atau teks Markdown.',
  '3. Visual dan Kreatif: membuat gambar dan video pendek dari deskripsi teks yang diberikan.',
  '4. Memori dan Manajemen: menyimpan catatan atau ingatan penting supaya tidak hilang.',
  '5. Akun Eksternal: menghubungkan akun seperti Facebook lewat jalur resmi yang tersedia.',
].join('\n');
check('daftar-padat-diberi-jarak',
  (() => {
    const out = formatWhatsApp(denseList);
    // Setiap item bernomor harus didahului baris kosong (kecuali item pertama).
    return /1\..*\n\n2\./.test(out) && /2\..*\n\n3\./.test(out) &&
      /3\..*\n\n4\./.test(out) && /4\..*\n\n5\./.test(out);
  })(),
  JSON.stringify(formatWhatsApp(denseList)).slice(0, 300));

// ---- F2: paragraf panjang (> 600 karakter) dipotong di batas kalimat ----
const longPara = 'Riset ini membahas banyak hal penting. ' +
  'Pertama, kami mengumpulkan data dari berbagai sumber tepercaya di internet. ' +
  'Kedua, data tersebut diperiksa silang dengan dokumen resmi yang tersedia. ' +
  'Ketiga, hasilnya dirangkum menjadi poin-poin yang mudah dibaca di layar kecil. ' +
  'Keempat, setiap klaim penting diberi tautan sumber supaya bisa diverifikasi. ' +
  'Kelima, laporan akhir disusun dengan struktur yang rapi dan konsisten. ' +
  'Keenam, tim peninjau membaca ulang seluruh laporan sebelum diterbitkan ke publik. ' +
  'Ketujuh, umpan balik dari pembaca dicatat untuk perbaikan pada laporan berikutnya. ' +
  'Kedelapan, seluruh temuan dirangkum dalam satu halaman eksekutif di awal laporan.';
check('paragraf-panjang-dipotong-di-kalimat',
  (() => {
    const out = formatWhatsApp(longPara);
    if (!out.includes('\n\n')) return false;
    // Tidak ada bagian yang terpotong di tengah kalimat: tiap potongan
    // (kecuali terakhir) harus berakhir dengan tanda akhir kalimat.
    const parts = out.split('\n\n').map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) return false;
    return parts.slice(0, -1).every((p) => /[.!?]$/.test(p));
  })(),
  `panjang input=${longPara.length}, output=${JSON.stringify(formatWhatsApp(longPara)).slice(0, 200)}`);

// ---- F3: pisah judul dan deskripsi, nama teknis dihapus ----
eq('pisah-judul-deskripsi',
  '1. Riset & Web (web-research): Cari info terbaru di web, baca halaman, dan rangkum hasilnya untuk Reza.',
  '1. *Riset & Web*\nCari info terbaru di web, baca halaman, dan rangkum hasilnya untuk Reza.');

// ---- F4 (penjaga): blok kode tidak berubah ----
check('blok-kode-utuh',
  (() => {
    const input = 'Berikut contohnya:\n```js\nconst a = 1;\nconsole.log(a);\n```\nSelesai.';
    const out = formatWhatsApp(input);
    return out.includes('```\nconst a = 1;\nconsole.log(a);\n```') && out.includes('Berikut contohnya:');
  })(),
  JSON.stringify(formatWhatsApp('Berikut contohnya:\n```js\nconst a = 1;\nconsole.log(a);\n```\nSelesai:')).slice(0, 200));

// ---- F5 (penjaga): tabel tetap dikonversi seperti sebelumnya ----
check('tabel-tetap-dikonversi',
  (() => {
    const input = '| Nama | Nilai |\n|---|---|\n| Alpha | 10 |\n| Beta | 20 |';
    const out = formatWhatsApp(input);
    return out.includes('• Nama: Alpha | Nilai: 10') && out.includes('• Nama: Beta | Nilai: 20');
  })(),
  JSON.stringify(formatWhatsApp('| Nama | Nilai |\n|---|---|\n| Alpha | 10 |')).slice(0, 200));

// ---- F6 (penjaga): urutan proses tetap bernomor, tidak diacak-acak ----
check('urutan-proses-tetap-bernomor',
  (() => {
    const input = 'Cara mengerjakannya:\n1. Langkah pertama adalah membuka file konfigurasi yang sudah disiapkan sebelumnya di folder proyek.\n2. Lalu ubah nilai yang diperlukan sesuai dengan instruksi yang diberikan oleh tim.\n3. Kemudian simpan file dan jalankan ulang layanan supaya perubahan diterapkan.';
    const out = formatWhatsApp(input);
    // Nomor dipertahankan, tidak jadi bullet, dan tidak disisipi baris kosong antar langkah.
    return /1\. Langkah pertama/.test(out) && /2\. Lalu/.test(out) && /3\. Kemudian/.test(out) &&
      !/\n\n2\. Lalu/.test(out) && !/• Langkah pertama/.test(out);
  })(),
  JSON.stringify(formatWhatsApp('Cara mengerjakannya:\n1. Langkah pertama adalah membuka file konfigurasi yang sudah disiapkan sebelumnya di folder proyek.\n2. Lalu ubah nilai yang diperlukan sesuai dengan instruksi yang diberikan oleh tim.\n3. Kemudian simpan file dan jalankan ulang layanan supaya perubahan diterapkan.')).slice(0, 300));

// ---- F7: pesan > 65.000 karakter terpecah rapi, daftar tetap berjarak ----
check('pesan-sangat-panjang-terpecah-rapi',
  (() => {
    const item = (n) => `${n}. Poin laporan nomor ${n} yang isinya cukup panjang supaya menyerupai daftar padat hasil riset multi-sumber.`;
    const fence = '```\nconst kode = "contoh blok kode yang harus tetap utuh";\nconsole.log(kode);\n```';
    const body = Array.from({ length: 40 }, (_, i) => item(i + 1)).join('\n') + '\n\n' + fence + '\n\n' +
      'Penutup laporan yang panjang. '.repeat(2500);
    const input = body;
    if (input.length <= 65000) return false; // pastikan input memang > 65.000
    const chunks = formatAndSplit(input);
    if (chunks.length < 2) return false;
    if (!chunks.every((c) => c.length <= MAX_MSG_LEN)) return false;
    // Fence seimbang di tiap chunk (jumlah ``` genap).
    if (!chunks.every((c) => (c.match(/```/g) || []).length % 2 === 0)) return false;
    // Daftar tetap diberi jarak di output gabungan.
    const joined = chunks.join('\n');
    return /\n\n2\. Poin laporan/.test(joined);
  })(),
  'cek chunk <= 60000, fence seimbang, dan daftar berjarak');

// ---- F8 (penjaga): teks ala delivery (URL + nama file) tidak rusak ----
check('teks-delivery-utuh',
  (() => {
    const input = 'Laporan sudah siap.\n\nUnduh di sini: https://your-domain.example/shared/abc123def456-laporan.md\n\nKalau belum sampai, ketik: kirim ulang laporan.md';
    const out = formatWhatsApp(input);
    return out.includes('https://your-domain.example/shared/abc123def456-laporan.md') &&
      out.includes('kirim ulang laporan.md');
  })(),
  JSON.stringify(formatWhatsApp('Laporan sudah siap.\n\nUnduh di sini: https://your-domain.example/shared/abc123def456-laporan.md')).slice(0, 200));

// ---- F9: restructureForReadability diekspor ----
check('restructure-diekspos',
  typeof restructureForReadability === 'function',
  `typeof restructureForReadability = ${typeof restructureForReadability}`);

// ---- F10 (penjaga): daftar pendek (1-2 item) dibiarkan apa adanya ----
check('daftar-pendek-dibiarkan',
  (() => {
    const input = '1. Satu saja.\n2. Dua saja.';
    return formatWhatsApp(input) === input;
  })(),
  JSON.stringify(formatWhatsApp('1. Satu saja.\n2. Dua saja.')));

// ---- F11: daftar bullet padat dengan judul tebal (kasus screenshot) ----
// Judul harus di baris sendiri, deskripsi di baris berikut, ada baris
// kosong antar item, dan penutup terpisah.
eq('bullet-padat-judul-tebal',
  'Gua siap bantu lu urus MethaTech dan proyek-proyek lainnya lewat 5 kategori kemampuan:\n\n- **Kemampuan inti AI** – Memahami bahasa, merencanakan tugas, memakai tool, dan mengevaluasi hasil secara mandiri.\n- **Skill terpasang** – Riset web, otomatisasi browser, pengolahan dokumen (Word, Excel, PDF, CSV), pembuatan gambar, memori, dan penghubung akun.\n- **Tools sistem** – Berbagai fungsi teknis yang bisa gua jalankan langsung saat lu butuh.\n- **Kemampuan tambahan** – Skill baru bisa dipasang oleh pengembang bila dibutuhkan.\n- **Konfigurasi khusus** – Beberapa fitur tertentu butuh kunci atau setup tambahan dari admin.\n\nMau pakai kemampuan yang mana sekarang, Bos?',
  'Gua siap bantu lu urus MethaTech dan proyek-proyek lainnya lewat 5 kategori kemampuan:\n\n• *Kemampuan inti AI*\nMemahami bahasa, merencanakan tugas, memakai tool, dan mengevaluasi hasil secara mandiri.\n\n• *Skill terpasang*\nRiset web, otomatisasi browser, pengolahan dokumen (Word, Excel, PDF, CSV), pembuatan gambar, memori, dan penghubung akun.\n\n• *Tools sistem*\nBerbagai fungsi teknis yang bisa gua jalankan langsung saat lu butuh.\n\n• *Kemampuan tambahan*\nSkill baru bisa dipasang oleh pengembang bila dibutuhkan.\n\n• *Konfigurasi khusus*\nBeberapa fitur tertentu butuh kunci atau setup tambahan dari admin.\n\nMau pakai kemampuan yang mana sekarang, Bos?');

// ---- F12: bullet "•" langsung dari model (bukan "- ") ----
check('bullet-langsung-dipisah',
  (() => {
    const input = '• **Judul A** – Deskripsi pertama yang cukup panjang supaya melewati ambang empat puluh karakter.\n• **Judul B** – Deskripsi kedua yang cukup panjang supaya melewati ambang empat puluh karakter.\n• **Judul C** – Deskripsi ketiga yang cukup panjang supaya melewati ambang empat puluh karakter.';
    const out = formatWhatsApp(input);
    return /• \*Judul A\*\nDeskripsi pertama/.test(out) &&
      /• \*Judul B\*\nDeskripsi kedua/.test(out) &&
      out.includes('\n\n• *Judul B*') && out.includes('\n\n• *Judul C*');
  })(),
  JSON.stringify(formatWhatsApp('• **Judul A** – Deskripsi pertama yang cukup panjang supaya melewati ambang empat puluh karakter.\n• **Judul B** – Deskripsi kedua yang cukup panjang supaya melewati ambang empat puluh karakter.')).slice(0, 300));

// ---- F13: penutup tanpa baris kosong di input tetap dipisah ----
check('penutup-daftar-dipisah',
  (() => {
    const input = '- **Satu** – Deskripsi pertama yang cukup panjang supaya melewati ambang empat puluh karakter.\n- **Dua** – Deskripsi kedua yang cukup panjang supaya melewati ambang empat puluh karakter.\n- **Tiga** – Deskripsi ketiga yang cukup panjang supaya melewati ambang empat puluh karakter.\nPenutup tanpa baris kosong.';
    const out = formatWhatsApp(input);
    return out.includes('\n\nPenutup tanpa baris kosong.') &&
      /• \*Satu\*\nDeskripsi pertama/.test(out);
  })(),
  JSON.stringify(formatWhatsApp('- **Satu** – Deskripsi pertama yang cukup panjang supaya melewati ambang empat puluh karakter.\nPenutup tanpa baris kosong.')).slice(0, 200));

// ---- F14: pembuka tanpa baris kosong di input tetap dipisah ----
check('pembuka-daftar-dipisah',
  (() => {
    const input = 'Berikut daftarnya:\n- **Satu** – Deskripsi pertama yang cukup panjang supaya melewati ambang empat puluh karakter.\n- **Dua** – Deskripsi kedua yang cukup panjang supaya melewati ambang empat puluh karakter.\n- **Tiga** – Deskripsi ketiga yang cukup panjang supaya melewati ambang empat puluh karakter.';
    const out = formatWhatsApp(input);
    return out.startsWith('Berikut daftarnya:\n\n• *Satu*');
  })(),
  JSON.stringify(formatWhatsApp('Berikut daftarnya:\n- **Satu** – Deskripsi pertama yang cukup panjang supaya melewati ambang empat puluh karakter.')).slice(0, 200));

// ---- F15: paragraf sedang (> 400 karakter) dipotong di batas kalimat ----
check('paragraf-400-dipotong',
  (() => {
    const para = 'Riset ini membahas banyak hal penting untuk pengguna sehari-hari. ' +
      'Pertama, kami mengumpulkan data dari berbagai sumber tepercaya di internet. ' +
      'Kedua, data tersebut diperiksa silang dengan dokumen resmi yang tersedia. ' +
      'Ketiga, hasilnya dirangkum menjadi poin-poin yang mudah dibaca di layar kecil. ' +
      'Keempat, setiap klaim penting diberi tautan sumber supaya bisa diverifikasi. ' +
      'Kelima, laporan akhir disusun dengan struktur yang rapi dan konsisten.';
    const out = formatWhatsApp(para);
    if (!out.includes('\n\n')) return false;
    const parts = out.split('\n\n').map((p) => p.trim()).filter(Boolean);
    return parts.length >= 2 && parts.slice(0, -1).every((p) => /[.!?]$/.test(p));
  })(),
  'paragraf ~450 karakter harus terpotong di batas kalimat');

// ---- F16: laporan realistis (heading + daftar bernomor padat + penutup) ----
check('laporan-realistis',
  (() => {
    const input = '# Laporan Riset AI\n\n## Temuan Utama\n\n1. **Model baru** dirilis hari ini dengan peningkatan besar pada penalaran dan kecepatan respons.\n2. **Harga turun** dua puluh persen untuk tier standar setelah kompetisi antar penyedia makin ketat.\n3. **Integrasi baru** tersedia untuk tiga platform populer mulai minggu depan.\n\nKesimpulan: tren mengarah ke model yang lebih murah dan lebih cepat.';
    const out = formatWhatsApp(input);
    return out.includes('Laporan Riset AI\n\n') && out.includes('Temuan Utama\n\n') &&
      /1\. \*Model baru\*\ndirilis hari ini/.test(out) &&
      /\n\n2\. \*Harga turun\*\n/.test(out) &&
      /\n\n3\. \*Integrasi baru\*\n/.test(out) &&
      out.includes('\n\nKesimpulan: tren mengarah ke model yang lebih murah dan lebih cepat.');
  })(),
  JSON.stringify(formatWhatsApp('# Laporan Riset AI\n\n## Temuan Utama\n\n1. **Model baru** dirilis hari ini dengan peningkatan besar.')).slice(0, 300));

// ---- F17: tutorial — langkah tetap rapat, pembuka/penutup dipisah ----
check('tutorial-langkah-tetap-rapat',
  (() => {
    const input = 'Cara membuat gambar:\n1. Langkah pertama adalah menulis deskripsi gambar yang jelas dan spesifik.\n2. Lalu kirim deskripsi itu ke bot dan tunggu hasilnya.\n3. Kemudian simpan gambar yang sudah jadi ke galeri.\nSelesai, gambar bisa langsung dipakai.';
    const out = formatWhatsApp(input);
    return out.startsWith('Cara membuat gambar:\n\n1. Langkah pertama') &&
      !/\n\n2\. Lalu/.test(out) && !/\n\n3\. Kemudian/.test(out) &&
      out.includes('\n\nSelesai, gambar bisa langsung dipakai.');
  })(),
  JSON.stringify(formatWhatsApp('Cara membuat gambar:\n1. Langkah pertama adalah menulis deskripsi gambar yang jelas dan spesifik.\n2. Lalu kirim deskripsi itu ke bot dan tunggu hasilnya.')).slice(0, 300));

// ---- F18: hasil riset dengan tabel — tabel utuh, bullet dipisah ----
check('riset-dengan-tabel',
  (() => {
    const input = '# Hasil Riset\n\n- **Model A** – Model terbaru dengan skor tertinggi pada benchmark penalaran dan pemahaman bahasa.\n- **Model B** – Alternatif yang lebih murah dengan performa hampir setara untuk tugas sehari-hari.\n- **Model C** – Model lama yang masih dipakai karena stabil dan sudah teruji di produksi.\n\n| Model | Skor |\n|---|---|\n| A | 90 |\n| B | 85 |';
    const out = formatWhatsApp(input);
    return /• \*Model A\*\nModel terbaru/.test(out) &&
      out.includes('\n\n• *Model B*') &&
      out.includes('• Model: A | Skor: 90') && out.includes('• Model: B | Skor: 85');
  })(),
  JSON.stringify(formatWhatsApp('# Hasil Riset\n\n- **Model A** – Model terbaru dengan skor tertinggi pada benchmark penalaran.')).slice(0, 300));

// ---- F19: daftar bullet ITEM PENDEK tetap diberi jarak (kasus live S2/S3) ----
// Jawaban live model sering berisi item 45-60 karakter; syarat lama
// (tiap item > 60 karakter) membuat daftar seperti ini tidak dipisah.
check('bullet-item-pendek-diberi-jarak',
  (() => {
    const input = 'Gua punya beberapa kemampuan utama untuk bantu urusan lu:\n\n\u2022 **Riset & Informasi** \u2013 Cari data dan baca halaman web terbaru.\n\u2022 **Dokumen & Data** \u2013 Bikin atau baca file Word, Excel, PDF, CSV, dan Markdown.\n\u2022 **Visual** \u2013 Bikin gambar dan video pendek dari teks.\n\u2022 **Memori** \u2013 Menyimpan catatan dan ingatan penting.\n\u2022 **Integrasi** \u2013 Menghubungkan akun eksternal seperti Facebook.\n\nMau pakai yang mana sekarang';
    const out = formatWhatsApp(input);
    return out.includes('\n\n\u2022 *Dokumen & Data*') &&
      out.includes('\n\n\u2022 *Visual*') &&
      out.includes('\n\n\u2022 *Memori*') &&
      out.includes('\n\n\u2022 *Integrasi*') &&
      !/^\u2022 .*\n\u2022 /m.test(out);
  })(),
  'item 45-60 karakter harus tetap dipisah baris kosong');

// ---- Ringkasan ----
const passed = results.filter((r) => r.status === 'PASS').length;
const failed = results.filter((r) => r.status === 'FAIL').length;
console.log(`\n=== RINGKASAN: ${passed} PASS, ${failed} FAIL, ${results.length - passed - failed} INFO ===`);
process.exitCode = failed > 0 ? 1 : 0;
