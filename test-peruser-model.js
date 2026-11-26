'use strict';
// Tes model khusus per pengguna: hanya nomor pengguna contoh (6281000000001) yang
// memakai dolphin-mistral-24b-venice-edition + key sendiri; user lain
// tetap rantai biasa. Key di sini DUMMY, bukan key asli.
// Jalankan: node test-peruser-model.js (dari folder bot)
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'peruser-model-'));
process.env.WA_BOT_DIR = TEST_DIR;
for (const d of ['', 'skills', 'jobs', 'files', 'images']) {
  fs.mkdirSync(path.join(TEST_DIR, d), { recursive: true });
}
process.env.ANOMAN_API_KEY = 'test-normal-key';
process.env.SIBLING_ANOMAN_API_KEY = 'test-sibling-key';
process.env.PUTER_AUTH_TOKEN = 'test-puter-key';

const memory = require('./agent/memory');
const { SkillLoader } = require('./agent/skills');
const { ToolRegistry } = require('./agent/registry');
const { JobQueue } = require('./agent/jobs');
const { runAgent, perUserModel } = require('./agent/core');
const { registerAll } = require('./tools');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('ok   - ' + name); }
  else { fail++; console.log('FAIL - ' + name + (extra ? '\n       ' + String(extra).slice(0, 300) : '')); }
}

// Tangkap semua fetch (Anoman) tanpa kena API asli.
const calls = [];
global.fetch = async (url, opts) => {
  calls.push({ url, opts });
  return {
    ok: true,
    json: async () => ({
      choices: [{ message: { content: 'JAWABAN TES', tool_calls: null } }],
      usage: { cost: 0 },
    }),
  };
};

function modelOf(call) {
  try { return JSON.parse(call.opts.body).model; } catch { return null; }
}
function keyOf(call) {
  return call.opts && call.opts.headers && call.opts.headers.Authorization;
}

async function main() {
  // ---- 1. Resolusi perUserModel ----
  const hit = perUserModel('6281000000001@s.whatsapp.net');
  check('adik dikenali', !!hit && hit.provider === 'anoman'
    && hit.model === 'dolphin-mistral-24b-venice-edition'
    && hit.apiKey === 'test-sibling-key', JSON.stringify(hit && { provider: hit.provider, model: hit.model }));
  check('adik dikenali lewat LID langsung',
    !!perUserModel('100000000000001@lid')
    && perUserModel('100000000000001@lid').model === 'dolphin-mistral-24b-venice-edition');
  check('adik dikenali lewat altJid',
    !!perUserModel('999999999@lid', '6281000000001@s.whatsapp.net'));
  check('Reza (LID) tidak kena override', perUserModel('100000000000002@lid') === null);
  check('owner (nomor) tidak kena override', perUserModel('6281000000002@s.whatsapp.net') === null);
  check('nomor lain tidak kena override', perUserModel('628000000000@s.whatsapp.net') === null);
  const saved = process.env.SIBLING_ANOMAN_API_KEY;
  delete process.env.SIBLING_ANOMAN_API_KEY;
  check('tanpa key env override mati', perUserModel('6281000000001@s.whatsapp.net') === null);
  process.env.SIBLING_ANOMAN_API_KEY = 'test-sibling-key';

  // ---- 2. runAgent end-to-end (fetch stub) ----
  const loader = new SkillLoader(path.join(__dirname, 'skills')).load();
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
  const ansAdik = await runAgent({ userText: 'halo', jid: '6281000000001@s.whatsapp.net', deps });
  check('adik dijawab', ansAdik && /JAWABAN TES/.test(ansAdik.text || ''), JSON.stringify(ansAdik).slice(0, 200));
  check('adik kena Anoman', calls.length >= 1 && /api\.anoman\.io\/v1\/chat\/completions/.test(calls[0].url), calls[0] && calls[0].url);
  check('adik pakai model dolphin', modelOf(calls[0]) === 'dolphin-mistral-24b-venice-edition', modelOf(calls[0]));
  check('adik pakai key sendiri', keyOf(calls[0]) === 'Bearer test-sibling-key');

  calls.length = 0;
  const ansAdikLid = await runAgent({ userText: 'halo', jid: '999999999@lid', altJid: '6281000000001@s.whatsapp.net', deps });
  check('adik via LID+altJid dijawab', ansAdikLid && /JAWABAN TES/.test(ansAdikLid.text || ''));
  check('adik via LID pakai model dolphin', calls.length >= 1 && modelOf(calls[0]) === 'dolphin-mistral-24b-venice-edition');
  check('adik via LID pakai key sendiri', calls.length >= 1 && keyOf(calls[0]) === 'Bearer test-sibling-key');

  calls.length = 0;
  const ansReza = await runAgent({ userText: 'halo', jid: '100000000000002@lid', deps });
  check('owner dijawab', ansReza && /JAWABAN TES/.test(ansReza.text || ''));
  check('owner pakai model biasa', calls.length >= 1 && modelOf(calls[0]) === 'deepseek-v4-1-flash', modelOf(calls[0]));
  check('owner pakai key biasa', calls.length >= 1 && keyOf(calls[0]) === 'Bearer test-normal-key');

  fs.rmSync(TEST_DIR, { recursive: true, force: true });
  console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exit(1); });
