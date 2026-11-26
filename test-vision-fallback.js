// Tes rantai vision multi-provider (Moondream -> Anoman -> Gemini).
// Tanpa API key asli: provider di-stub, jadi tidak ada panggilan API nyata.
// Jalankan: node test-vision-fallback.js
const fs = require('fs');
const path = require('path');
const moondream = require('./providers/moondream');
const anoman = require('./providers/anoman');
const gemini = require('./providers/gemini');
const providers = require('./providers');
const describeTool = require('./tools/vision');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}

// PNG 1x1 transparan untuk file gambar tes (tidak dikirim ke API mana pun).
const PNG_PATH = '/tmp/vision-fallback-test.png';
fs.writeFileSync(PNG_PATH, Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

// Key dummy supaya semua provider vision "available" (stub cegah API nyata).
process.env.MOONDREAM_API_KEY = 'dummy';
process.env.ANOMAN_API_KEY = 'dummy';
process.env.API_KEY = 'dummy';

const origMoon = moondream.vision;
const origAnoman = anoman.vision;
const origGemini = gemini.vision;
function restore() {
  moondream.vision = origMoon;
  anoman.vision = origAnoman;
  gemini.vision = origGemini;
}

async function main() {
  // 1. Urutan rantai: Moondream dulu, Anoman kedua, Gemini ketiga.
  ok('urutan rantai moondream,anoman,gemini',
    providers.visionProviders().map(p => p.id).join(',') === 'moondream,anoman,gemini',
    providers.visionProviders().map(p => p.id).join(','));

  // 2. File tidak ada -> gagal langsung, bukan limit.
  try {
    await providers.visionWithFallback({ imagePath: '/tmp/tidak-ada-gambar.png' });
    ok('file hilang gagal langsung', false, 'tidak throw');
  } catch (e) {
    ok('file hilang gagal langsung', /tidak ditemukan/.test(e.message), e.message);
  }

  // 3. Tidak ada provider tersedia -> error jelas.
  delete process.env.MOONDREAM_API_KEY;
  delete process.env.ANOMAN_API_KEY;
  delete process.env.API_KEY;
  try {
    await providers.visionWithFallback({ imagePath: PNG_PATH });
    ok('tanpa provider error jelas', false, 'tidak throw');
  } catch (e) {
    ok('tanpa provider error jelas', /Tidak ada provider vision/.test(e.message), e.message);
  }
  process.env.MOONDREAM_API_KEY = 'dummy';
  process.env.ANOMAN_API_KEY = 'dummy';
  process.env.API_KEY = 'dummy';

  // 4. Moondream limit (429) -> Anoman ganti.
  let geminiCalled = false;
  moondream.vision = async () => { const e = new Error('429 quota habis'); e.status = 429; throw e; };
  anoman.vision = async () => ({ text: 'stub anoman' });
  gemini.vision = async () => { geminiCalled = true; return { text: 'stub gemini' }; };
  let r = await providers.visionWithFallback({ imagePath: PNG_PATH });
  ok('moondream 429 -> anoman ganti', r.provider === 'anoman' && r.text === 'stub anoman', JSON.stringify(r));
  ok('gemini tidak dipanggil bila anoman berhasil', geminiCalled === false);

  // 5. Moondream error biasa -> tetap ganti ke Anoman.
  moondream.vision = async () => { throw new Error('boom'); };
  r = await providers.visionWithFallback({ imagePath: PNG_PATH });
  ok('moondream error biasa -> anoman ganti', r.provider === 'anoman');

  // 6. Moondream berhasil -> dipakai, yang lain tidak dipanggil.
  let anomanCalled = false;
  geminiCalled = false;
  moondream.vision = async () => ({ text: 'stub moondream' });
  anoman.vision = async () => { anomanCalled = true; return { text: 'stub anoman' }; };
  gemini.vision = async () => { geminiCalled = true; return { text: 'stub gemini' }; };
  r = await providers.visionWithFallback({ imagePath: PNG_PATH });
  ok('moondream berhasil dipakai', r.provider === 'moondream' && r.text === 'stub moondream', JSON.stringify(r));
  ok('cadangan tidak dipanggil bila utama berhasil', anomanCalled === false && geminiCalled === false);

  // 7. Semua gagal -> throw error terakhir (gemini).
  moondream.vision = async () => { throw new Error('moon down'); };
  anoman.vision = async () => { throw new Error('anoman down'); };
  gemini.vision = async () => { throw new Error('gemini down'); };
  try {
    await providers.visionWithFallback({ imagePath: PNG_PATH });
    ok('semua gagal throw', false, 'tidak throw');
  } catch (e) {
    ok('semua gagal throw error terakhir', e.message === 'gemini down', e.message);
  }

  // 8. Tool describe_image pakai rantai (Moondream 429 -> Anoman).
  moondream.vision = async () => { const e = new Error('429 quota habis'); e.status = 429; throw e; };
  anoman.vision = async () => ({ text: 'kucing oren di atas meja' });
  gemini.vision = async () => ({ text: 'stub gemini' });
  const d = await describeTool.handler({ image: PNG_PATH }, { imagesDir: '/tmp', filesDir: '/tmp' });
  ok('tool describe_image fallback anoman', d.ok === true && d.provider === 'anoman' && /kucing/.test(d.text), JSON.stringify(d));

  // 9. Tool describe_image dengan pertanyaan -> pertanyaan diteruskan.
  let gotQuestion = null;
  anoman.vision = async ({ question }) => { gotQuestion = question; return { text: 'jawabannya kucing' }; };
  const d2 = await describeTool.handler({ image: PNG_PATH, question: 'hewan apa ini?' }, { imagesDir: '/tmp', filesDir: '/tmp' });
  ok('tool pertanyaan diteruskan', d2.ok === true && gotQuestion === 'hewan apa ini?', JSON.stringify({ gotQuestion, d2 }));

  restore();
  fs.unlinkSync(PNG_PATH);
  console.log(`\n${pass} lulus, ${fail} gagal`);
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error('FATAL', e); restore(); try { fs.unlinkSync(PNG_PATH); } catch {} process.exit(1); });
