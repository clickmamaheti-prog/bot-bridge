'use strict';
// Tes prompt khusus per pengguna + routing model REAL.
// - Unit: perUserPrompt pengguna contoh (nomor + LID) -> prompt khusus;
//   owner/lain -> null.
// - REAL (tanpa stub fetch, butuh .env dengan key asli): runAgent dengan
//   LID pengguna contoh memanggil Anoman model dolphin + key sendiri;
//   runAgent owner memanggil deepseek + key biasa. Fetch dibungkus untuk
//   MENCATAT model + key yang dipakai, lalu diteruskan ke fetch asli
//   (panggilan API beneran, bukan contoh). Tanpa .env, bagian REAL dilewati.
// - Nilai key TIDAK PERNAH dicetak; hanya dicocokkan boolean.
// Jalankan di folder bot: node test-peruser-prompt.js
const fs = require('fs');
const os = require('os');
const path = require('path');

const BOT_DIR = __dirname;
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'peruser-prompt-'));
process.env.WA_BOT_DIR = TEST_DIR;
for (const d of ['', 'skills', 'jobs', 'files', 'images']) {
  fs.mkdirSync(path.join(TEST_DIR, d), { recursive: true });
}

// Muat .env bila ada (key asli, tanpa mencetak nilainya). Tanpa .env,
// pakai key dummy dan hanya jalankan cek unit; cek API asli dilewati.
let hasRealKeys = false;
const envPath = path.join(BOT_DIR, '.env');
if (fs.existsSync(envPath)) {
  const envText = fs.readFileSync(envPath, 'utf8');
  for (const line of envText.split('\n')) {
    const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!(m[1] in process.env)) process.env[m[1]] = v;
  }
  hasRealKeys = !!(process.env.SIBLING_ANOMAN_API_KEY && process.env.ANOMAN_API_KEY);
}
if (!hasRealKeys) {
  process.env.SIBLING_ANOMAN_API_KEY = process.env.SIBLING_ANOMAN_API_KEY || 'test-sibling-key';
  process.env.ANOMAN_API_KEY = process.env.ANOMAN_API_KEY || 'test-normal-key';
}

const memory = require('./agent/memory');
const { SkillLoader } = require('./agent/skills');
const { ToolRegistry } = require('./agent/registry');
const { JobQueue } = require('./agent/jobs');
const { runAgent, perUserModel, perUserPrompt } = require('./agent/core');
const { registerAll } = require('./tools');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('ok   - ' + name); }
  else { fail++; console.log('FAIL - ' + name + (extra ? '\n       ' + String(extra).slice(0, 300) : '')); }
}

// Bungkus fetch asli: catat model + key yang dipakai, teruskan panggilan asli.
const realFetch = global.fetch;
const calls = [];
global.fetch = async (url, opts) => {
  let model = null;
  try { model = JSON.parse(opts && opts.body || '{}').model || null; } catch {}
  const auth = opts && opts.headers && opts.headers.Authorization;
  calls.push({
    url: String(url),
    model,
    authIsSibling: auth === ('Bearer ' + process.env.SIBLING_ANOMAN_API_KEY),
    authIsNormal: auth === ('Bearer ' + process.env.ANOMAN_API_KEY),
  });
  return realFetch(url, opts);
};

async function main() {
  // ---- 1. Unit perUserPrompt ----
  const pAdik = perUserPrompt('6281000000001@s.whatsapp.net');
  check('pengguna contoh (nomor) dapat prompt khusus',
    !!pAdik && /tutor/i.test(pAdik));
  const pAdikLid = perUserPrompt('100000000000001@lid');
  check('pengguna contoh (LID) dapat prompt khusus',
    !!pAdikLid && /tutor/i.test(pAdikLid));
  check('owner (LID) tetap prompt biasa', perUserPrompt('100000000000002@lid') === null);
  check('nomor lain tetap prompt biasa', perUserPrompt('628000000000@s.whatsapp.net') === null);
  check('perUserModel pengguna contoh tetap dolphin',
    !!perUserModel('100000000000001@lid')
    && perUserModel('100000000000001@lid').model === 'dolphin-mistral-24b-venice-edition');

  if (!hasRealKeys) {
    console.log('\nCek API asli dilewati (tidak ada .env dengan key asli).');
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
    console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
    process.exit(fail ? 1 : 0);
  }

  // ---- 2. runAgent REAL ----
  const loader = new SkillLoader(path.join(BOT_DIR, 'skills')).load();
  const registry = new ToolRegistry({ auditLog: path.join(TEST_DIR, 'audit.log') });
  registerAll(registry);
  const jobs = new JobQueue({ jobsDir: path.join(TEST_DIR, 'jobs'), onComplete: async () => {} });
  const deps = {
    registry, skills: loader, memory, jobs,
    basePrompt: 'BASE PROMPT TES',
    imagesDir: path.join(TEST_DIR, 'images'),
    filesDir: path.join(TEST_DIR, 'files'),
  };

  calls.length = 0;
  const ansAdik = await runAgent({
    userText: 'halo, kamu model apa? jawab singkat nama modelnya saja',
    jid: '100000000000001@lid', deps,
  });
  const anomanCallsAdik = calls.filter(c => /api\.anoman\.io\/v1\/chat\/completions/.test(c.url));
  check('adik dijawab', !!ansAdik && !!(ansAdik.text || '').length, JSON.stringify(ansAdik).slice(0, 200));
  console.log('       jawaban adik:', String((ansAdik && ansAdik.text) || '').slice(0, 200));
  check('adik kena Anoman', anomanCallsAdik.length >= 1);
  check('adik pakai model dolphin',
    anomanCallsAdik.length >= 1 && anomanCallsAdik[0].model === 'dolphin-mistral-24b-venice-edition',
    anomanCallsAdik[0] && anomanCallsAdik[0].model);
  check('adik pakai key sendiri',
    anomanCallsAdik.length >= 1 && anomanCallsAdik[0].authIsSibling === true);

  calls.length = 0;
  const ansOwner = await runAgent({
    userText: 'halo, kamu model apa? jawab singkat nama modelnya saja',
    jid: '100000000000002@lid', deps,
  });
  const anomanCallsReza = calls.filter(c => /api\.anoman\.io\/v1\/chat\/completions/.test(c.url));
  check('owner dijawab', !!ansOwner && !!(ansReza.text || '').length, JSON.stringify(ansReza).slice(0, 200));
  console.log('       jawaban Reza:', String((ansOwner && ansReza.text) || '').slice(0, 200));
  check('owner pakai model biasa',
    anomanCallsReza.length >= 1 && anomanCallsReza[0].model === 'deepseek-v4-1-flash',
    anomanCallsReza[0] && anomanCallsReza[0].model);
  check('owner pakai key biasa',
    anomanCallsReza.length >= 1 && anomanCallsReza[0].authIsNormal === true);

  fs.rmSync(TEST_DIR, { recursive: true, force: true });
  console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exit(1); });
