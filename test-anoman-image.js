// Tes rantai generate_image (Gemini -> Puter -> Anoman -> Pollinations).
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

  // 2. Gemini + Puter gagal -> Anoman ganti.
  gemini.image = async () => { throw new Error('quota habis'); };
  puter.image = async () => { throw new Error('kredit habis'); };
  anoman.image = async () => fakeImg;
  pollinations.image = async () => { throw new Error('tidak boleh dipanggil'); };
  let r = await imageTools.generate_image.handler({ prompt: 'gunung meletus kartun' }, ctx);
  ok('gemini+puter gagal -> anoman ganti', r.ok === true && r.provider === 'anoman' && fs.existsSync(r.file), JSON.stringify({ ok: r.ok, provider: r.provider }));

  // 3. Gemini berhasil -> dipakai, Anoman tidak dipanggil.
  let anomanCalled = false;
  gemini.image = async () => fakeImg;
  puter.image = async () => { throw new Error('tidak boleh dipanggil'); };
  anoman.image = async () => { anomanCalled = true; return fakeImg; };
  r = await imageTools.generate_image.handler({ prompt: 'gunung meletus kartun' }, ctx);
  ok('gemini berhasil dipakai', r.ok === true && r.provider === 'gemini', JSON.stringify({ ok: r.ok, provider: r.provider }));
  ok('anoman tidak dipanggil bila gemini berhasil', anomanCalled === false);

  // 4. Anoman gagal -> Pollinations ganti.
  gemini.image = async () => { throw new Error('quota habis'); };
  puter.image = async () => { throw new Error('kredit habis'); };
  anoman.image = async () => { throw new Error('403 not entitled'); };
  pollinations.image = async () => fakeImg;
  r = await imageTools.generate_image.handler({ prompt: 'gunung meletus kartun' }, ctx);
  ok('anoman gagal -> pollinations ganti', r.ok === true && r.provider === 'pollinations', JSON.stringify({ ok: r.ok, provider: r.provider }));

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

  restore();
  fs.rmSync(IMG_DIR, { recursive: true, force: true });
  console.log(`\n${pass} lulus, ${fail} gagal`);
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error('FATAL', e); restore(); process.exit(1); });
