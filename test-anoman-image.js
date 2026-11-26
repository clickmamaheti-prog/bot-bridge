// Tes rantai generate_image (Anoman -> Gemini -> Puter -> Pollinations).
// Provider di-stub, jadi tidak ada panggilan API nyata.
// Jalankan: node test-anoman-image.js
const fs = require('fs');
const path = require('path');
const gemini = require('./providers/gemini');
const puter = require('./providers/puter');
const anoman = require('./providers/anoman');
const pollinations = require('./providers/pollinations');
const imageTools = require('./tools/image');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}

const IMG_DIR = '/tmp/anoman-image-test';
fs.mkdirSync(IMG_DIR, { recursive: true });
const ctx = { imagesDir: IMG_DIR, filesDir: '/tmp' };
const fakeImg = { buffer: Buffer.from('fake-png-bytes'), ext: 'png', mime: 'image/png' };

// Key dummy supaya semua provider "available" (stub cegah API nyata).
process.env.API_KEY = 'dummy';
process.env.PUTER_AUTH_TOKEN = 'dummy';
process.env.ANOMAN_API_KEY = 'dummy';

const orig = {
  gemini: gemini.image, puter: puter.image,
  anoman: anoman.image, pollinations: pollinations.image,
};
function restore() {
  gemini.image = orig.gemini; puter.image = orig.puter;
  anoman.image = orig.anoman; pollinations.image = orig.pollinations;
}

async function main() {
  // 1. Anoman terdaftar sebagai provider image.
  ok('anoman punya capability image', anoman.capabilities.includes('image'));
  ok('anoman image model default flux-schnell', anoman.imageModel === 'flux-schnell', anoman.imageModel);

  // 2. Anoman default: berhasil dipakai duluan, Gemini/Puter tidak dipanggil.
  let geminiCalled = false, puterCalled = false;
  anoman.image = async () => fakeImg;
  gemini.image = async () => { geminiCalled = true; return fakeImg; };
  puter.image = async () => { puterCalled = true; return fakeImg; };
  pollinations.image = async () => { throw new Error('tidak boleh dipanggil'); };
  let r = await imageTools.generate_image.handler({ prompt: 'gunung meletus kartun' }, ctx);
  ok('anoman default dipakai duluan', r.ok === true && r.provider === 'anoman' && fs.existsSync(r.file), JSON.stringify({ ok: r.ok, provider: r.provider }));
  ok('gemini dan puter tidak dipanggil bila anoman berhasil', geminiCalled === false && puterCalled === false);

  // 3. Anoman gagal -> Gemini ganti.
  anoman.image = async () => { throw new Error('503'); };
  gemini.image = async () => fakeImg;
  puter.image = async () => { throw new Error('tidak boleh dipanggil'); };
  r = await imageTools.generate_image.handler({ prompt: 'gunung meletus kartun' }, ctx);
  ok('anoman gagal -> gemini ganti', r.ok === true && r.provider === 'gemini', JSON.stringify({ ok: r.ok, provider: r.provider }));

  // 4. Anoman + Gemini + Puter gagal -> Pollinations ganti.
  anoman.image = async () => { throw new Error('403 not entitled'); };
  gemini.image = async () => { throw new Error('quota habis'); };
  puter.image = async () => { throw new Error('kredit habis'); };
  pollinations.image = async () => fakeImg;
  r = await imageTools.generate_image.handler({ prompt: 'gunung meletus kartun' }, ctx);
  ok('anoman+gemini+puter gagal -> pollinations ganti', r.ok === true && r.provider === 'pollinations', JSON.stringify({ ok: r.ok, provider: r.provider }));

  // 5. Semua gagal -> error menyebut semua provider.
  gemini.image = async () => { throw new Error('quota habis'); };
  puter.image = async () => { throw new Error('kredit habis'); };
  anoman.image = async () => { throw new Error('403 not entitled'); };
  pollinations.image = async () => { throw new Error('402'); };
  r = await imageTools.generate_image.handler({ prompt: 'gunung meletus kartun' }, ctx);
  ok('semua gagal error jelas', r.ok === false && /Gemini/.test(r.error) && /Puter/.test(r.error) && /Anoman/.test(r.error) && /Pollinations/.test(r.error), r.error);

  // 6. Prompt terlalu pendek -> ditolak sebelum provider dipanggil.
  let called = false;
  gemini.image = async () => { called = true; return fakeImg; };
  r = await imageTools.generate_image.handler({ prompt: 'ab' }, ctx);
  ok('prompt pendek ditolak', r.ok === false && called === false, JSON.stringify(r));

  // 7. Deteksi format dari magic bytes (Anoman bisa kembalikan JPEG
  // walau diminta b64_json; jangan asumsikan PNG).
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const webpBytes = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
  ok('deteksi png', JSON.stringify(anoman.detectImageFormat(pngBytes)) === JSON.stringify({ ext: 'png', mime: 'image/png' }));
  ok('deteksi jpg', JSON.stringify(anoman.detectImageFormat(jpgBytes)) === JSON.stringify({ ext: 'jpg', mime: 'image/jpeg' }));
  ok('deteksi webp', JSON.stringify(anoman.detectImageFormat(webpBytes)) === JSON.stringify({ ext: 'webp', mime: 'image/webp' }));
  ok('format tidak dikenal default png', anoman.detectImageFormat(Buffer.from('hello')).ext === 'png');

  restore();
  fs.rmSync(IMG_DIR, { recursive: true, force: true });
  console.log(`\n${pass} lulus, ${fail} gagal`);
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error('FATAL', e); restore(); process.exit(1); });
