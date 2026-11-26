// Audit harness: Cloudflare Workers AI provider (test copy).
// Verifikasi: registry, urutan provider, available(), 1x chat live, 1x run live,
// getStats per akun, agent core + jumlah tool, dan file provider lain tidak berubah.
// Token dibaca dari .env test copy (transien, TIDAK PERNAH dicetak).
// Jalankan dari direktori test copy: node audit-live-cloudflare.js
'use strict';
const fs = require('fs');
const path = require('path');

function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)="([^"]*)"$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
loadEnv();

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || '' });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`);
}

(async () => {
  // 1. Registry + provider loading
  const idx = require('./providers/index.js');
  const cf = idx.get('cloudflare');
  check('provider cloudflare terdaftar', !!cf);
  const order = idx.chatProviders().map(p => p.id);
  check('urutan chatProviders cloudflare dulu', order[0] === 'cloudflare' && order[1] === 'gemini', order.join(' -> '));
  check('cloudflare available (token ada)', cf.available());
  check('gemini tetap terdaftar', !!idx.get('gemini'));
  const models = cf.listModels();
  check('registry 52 model', models.length === 52, 'count=' + models.length);
  const reg = require('./providers/cloudflare-models.json');
  check('registry usable 42', reg.models.filter(m => m.usable).length === 42, 'usable=' + reg.models.filter(m => m.usable).length);
  check('default model mistral-small', cf.defaultModel === '@cf/mistralai/mistral-small-3.1-24b-instruct', cf.defaultModel);
  check('provider lain tidak berubah (ALL=7)', idx.ALL.length === 7, idx.ALL.map(p => p.id).join(','));

  // 2. Live chat (1x, prompt kecil, model default). Catat akun yang melayani.
  try {
    const r = await cf.chat({ messages: [{ role: 'user', content: 'What is 2+2? Answer with one word.' }] });
    check('live chat mengembalikan konten', typeof r.content === 'string' && r.content.trim().length > 0, 'account=' + r.account + ' content=' + JSON.stringify(r.content).slice(0, 60));
  } catch (e) {
    check('live chat mengembalikan konten', false, 'ERROR status=' + e.status + ' ' + String(e.message).slice(0, 120));
  }

  // 3. Live run (1x, embedding murah bge-small). Catat akun yang melayani.
  try {
    const r = await cf.run({ model: '@cf/baai/bge-small-en-v1.5', input: { text: ['hello world'] } });
    const dim = r.result && r.result.data && r.result.data[0] && r.result.data[0].length;
    check('live run embedding mengembalikan vektor', dim === 384, 'account=' + r.account + ' dim=' + dim);
  } catch (e) {
    check('live run embedding mengembalikan vektor', false, 'ERROR status=' + e.status + ' ' + String(e.message).slice(0, 120));
  }

  // 4. Stats per akun
  const stats = cf.getStats();
  check('getStats mencatat per akun', stats.account1 && stats.account2 && (stats.account1.calls + stats.account2.calls) >= 2, JSON.stringify(stats));

  // 5. Agent core + tool count (tidak berubah)
  try {
    const tools = require('./tools/index.js');
    let n = 0; const names = [];
    const mock = { register(t) { n++; if (t && t.name) names.push(t.name); } };
    tools.registerAll(mock);
    check('jumlah tool tetap 41', n === 41, 'count=' + n);
  } catch (e) {
    check('jumlah tool tetap 41', false, 'ERROR ' + String(e.message).slice(0, 100));
  }

  // 6. Fallback tercatat bila account 1 429 (opsional, informatif)
  const s = cf.getStats();
  console.log(`[INFO] stats akhir: ${JSON.stringify(s)}`);
  console.log(`[INFO] account 1 calls=${s.account1.calls} ok=${s.account1.ok} fail=${s.account1.fail} | account 2 calls=${s.account2.calls} ok=${s.account2.ok} fail=${s.account2.fail} fallbackTo=${s.account2.fallbackTo}`);

  const passed = results.filter(x => x.ok).length;
  console.log(`\nAUDIT-CLOUDFLARE: ${passed}/${results.length} PASS`);
  process.exit(passed === results.length ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
