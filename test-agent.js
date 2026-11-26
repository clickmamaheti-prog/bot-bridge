// Test harness bot v3. Jalankan di container: node test-agent.js
// State diisolasi ke /tmp/wa-test (tidak menyentuh history/memory bot live).
// Key dibaca dari .env bot (tidak pernah dicetak).
const fs = require('fs');
const path = require('path');

const BOT_DIR = __dirname;
const TEST_DIR = '/tmp/wa-test';
const V3_DIR = __dirname;

for (const line of fs.readFileSync(path.join(BOT_DIR, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)="([^"]*)"$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
process.env.WA_BOT_DIR = TEST_DIR;
for (const d of ['', 'skills', 'jobs', 'files', 'images']) {
  fs.mkdirSync(path.join(TEST_DIR, d), { recursive: true });
}

const memory = require('./agent/memory');
const { SkillLoader } = require('./agent/skills');
const { ToolRegistry } = require('./agent/registry');
const { JobQueue } = require('./agent/jobs');
const { runAgent, parseJsonToolCall } = require('./agent/core');
const providers = require('./providers');
const { registerAll } = require('./tools');
const gemini = require('./providers/gemini');
const pollinations = require('./providers/pollinations');
const veo = require('./providers/veo');
const exa = require('./providers/exa');
const firecrawl = require('./providers/firecrawl');

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  console.log('=== BOT v3 TEST HARNESS ===');
  console.log('BOT_DIR:', BOT_DIR, '| TEST_DIR:', TEST_DIR);

  // ---- 1. Skill discovery (real skills dir) ----
  try {
    const loader = new SkillLoader(path.join(V3_DIR, 'skills')).load();
    const list = loader.list();
    const names = list.map(s => s.name).sort().join(',');
    report('skill-discovery', list.length >= 6 ? 'PASS' : 'FAIL',
      `${list.length} skills: ${names}; errors: ${loader.errors.length ? loader.errors.join(' | ') : 'none'}`);
    const desc = loader.descriptionsForContext();
    report('skill-descriptions', desc.includes('web-research') && desc.includes('image-generation') ? 'PASS' : 'FAIL',
      `${desc.split('\n').length} baris deskripsi`);
    const body = loader.bodyForTool('web_search');
    report('skill-lazy-body', body && body.includes('Web Research') ? 'PASS' : 'FAIL', body ? `${body.length} chars` : 'kosong');
  } catch (e) { report('skill-discovery', 'FAIL', e.message); }

  // ---- 2. Skill validation negatif (temp dir) ----
  try {
    const tmp = path.join(TEST_DIR, 'skills-neg');
    fs.mkdirSync(path.join(tmp, 'broken'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'dummy'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'dupe'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'broken', 'SKILL.md'),
      '---\nname: broken\nversion: 1.0.0\n---\n# Broken (tanpa description)\n');
    fs.writeFileSync(path.join(tmp, 'dummy', 'SKILL.md'),
      '---\nname: dummy-skill\nversion: 0.1.0\ndescription: Skill dummy untuk tes discovery.\ntools: []\ndependencies: []\nenabled: true\n---\n# Dummy\n');
    fs.writeFileSync(path.join(tmp, 'dupe', 'SKILL.md'),
      '---\nname: dummy-skill\nversion: 0.1.0\ndescription: Duplikat nama dummy.\ntools: []\n---\n# Dupe\n');
    const loader = new SkillLoader(tmp).load();
    const names = loader.list().map(s => s.name);
    report('skill-validation-negatif',
      names.length === 1 && names[0] === 'dummy-skill' && loader.errors.length >= 2 ? 'PASS' : 'FAIL',
      `loaded: ${names.join(',')}; errors: ${loader.errors.length}`);
  } catch (e) { report('skill-validation-negatif', 'FAIL', e.message); }

  // ---- 3. Function calling probe (Gemini, dummy tool) ----
  try {
    const tools = [{
      type: 'function',
      function: {
        name: 'get_time',
        description: 'Get the current time.',
        parameters: { type: 'object', properties: {} }
      }
    }];
    const r = await gemini.chat({
      messages: [{ role: 'user', content: 'What time is it now? Use the get_time tool.' }],
      tools
    });
    const hasCalls = !!(r.tool_calls && r.tool_calls.length);
    report('function-calling-probe', hasCalls ? 'PASS' : 'INFO',
      hasCalls
        ? `tool_calls: ${JSON.stringify(r.tool_calls).slice(0, 200)}`
        : `tidak ada tool_calls; content: ${(r.content || '').slice(0, 120)}`);
  } catch (e) { report('function-calling-probe', 'FAIL', e.message.slice(0, 200)); }

  // ---- 4. JSON fallback parser (unit) ----
  try {
    const p1 = parseJsonToolCall('Baik, saya panggil tool.\n{"tool":"web_search","args":{"query":"tes"}}');
    const p2 = parseJsonToolCall('Halo, apa kabar?');
    report('json-fallback-parser', p1 && p1.tool === 'web_search' && !p2 ? 'PASS' : 'FAIL',
      `p1=${JSON.stringify(p1)}, p2=${JSON.stringify(p2)}`);
  } catch (e) { report('json-fallback-parser', 'FAIL', e.message); }

  // ---- 5. Provider matrix ----
  try {
    const list = providers.list();
    report('provider-matrix', 'INFO', list.map(p => `${p.id}:${p.available ? 'ok' : 'no-key'}`).join(', '));
  } catch (e) { report('provider-matrix', 'FAIL', e.message); }

  // ---- 6. Gemini chat (real) ----
  try {
    const r = await gemini.chat({ messages: [{ role: 'user', content: 'Jawab dengan satu kata saja: OK' }] });
    report('gemini-chat', (r.content || '').trim().length > 0 ? 'PASS' : 'FAIL', `balasan: ${(r.content || '').trim().slice(0, 80)}`);
  } catch (e) { report('gemini-chat', 'FAIL', e.message.slice(0, 200)); }

  // ---- 7. Gemini image (diharapkan 429 kuota 0) ----
  try {
    const img = await gemini.image({ prompt: 'a red apple on a table' });
    report('gemini-image', 'PASS', `berhasil (unexpected), ${img.buffer.length} bytes`);
  } catch (e) {
    const expected = /429|quota|exceeded/i.test(e.message);
    report('gemini-image', expected ? 'EXPECTED-FAIL' : 'FAIL', e.message.slice(0, 200));
  }

  // ---- 8. Pollinations image (fallback gratis) ----
  try {
    const img = await pollinations.image({ prompt: 'a red apple on a table' });
    const f = path.join(TEST_DIR, 'images', `test-pollinations.${img.ext}`);
    fs.writeFileSync(f, img.buffer);
    report('pollinations-image', img.buffer.length > 1000 ? 'PASS' : 'FAIL', `${img.buffer.length} bytes -> ${f}`);
  } catch (e) { report('pollinations-image', 'FAIL', e.message.slice(0, 200)); }

  // ---- 9. Exa / Firecrawl / Veo (key) ----
  report('exa-key', exa.available() ? 'INFO' : 'NEEDS-KEY', 'EXA_API_KEY belum ada di .env');
  report('firecrawl-key', firecrawl.available() ? 'INFO' : 'NEEDS-KEY', 'FIRECRAWL_API_KEY belum ada di .env');
  report('veo-key', 'NEEDS-KEY', 'Veo tanpa free tier; butuh key Gemini berbayar (tidak dites live agar tidak ada biaya)');

  // ---- 10. Registry + tools (search/scrape/docs/memory) ----
  const registry = new ToolRegistry({ auditLog: path.join(TEST_DIR, 'audit.log') });
  registerAll(registry);
  const skills = new SkillLoader(path.join(V3_DIR, 'skills')).load();
  const jobs = new JobQueue({ jobsDir: path.join(TEST_DIR, 'jobs'), onComplete: async () => {} });
  const ctx = {
    jid: 'test-user@lid', imagesDir: path.join(TEST_DIR, 'images'),
    filesDir: path.join(TEST_DIR, 'files'), jobs, registry, skills,
    memory, history: memory, sendMessage: null, sendImage: null, sendFile: null
  };
  report('registry-tools', registry.list().length >= 10 ? 'PASS' : 'FAIL',
    `${registry.list().length} tools: ${registry.list().map(t => t.name).join(',')}`);

  try {
    const r = await registry.execute('web_search', { query: 'Jakarta' }, ctx);
    report('tool-web_search', r.ok && r.data && r.data.results && r.data.results.length > 0 ? 'PASS' : 'FAIL',
      r.ok ? `provider=${r.data.provider}, ${r.data.results.length} hasil` : r.error);
  } catch (e) { report('tool-web_search', 'FAIL', e.message); }

  try {
    // Query obscure (tanpa abstrak DDG) — diharapkan "tidak ada hasil" yang jujur.
    const r = await registry.execute('web_search', { query: 'MethaTech' }, ctx);
    report('tool-web_search-obscure', !r.ok && /tidak menemukan hasil/i.test(r.error || '') ? 'EXPECTED-FAIL' : 'INFO',
      r.ok ? `provider=${r.data.provider}, ${r.data.results.length} hasil` : r.error);
  } catch (e) { report('tool-web_search-obscure', 'FAIL', e.message); }

  try {
    const r = await registry.execute('scrape_page', { url: 'https://example.com' }, ctx);
    report('tool-scrape_page', r.ok && /Example/i.test(r.text || '') ? 'PASS' : 'FAIL',
      r.ok ? `provider=${r.data.provider}, ${(r.text || '').length} chars` : r.error);
  } catch (e) { report('tool-scrape_page', 'FAIL', e.message); }

  try {
    const c = await registry.execute('create_document', { filename: 'tes.md', content: '# Tes\nHalo dunia.' }, ctx);
    const rd = await registry.execute('read_document', { filename: 'tes.md' }, ctx);
    report('tool-docs-roundtrip', c.ok && c.kind === 'file' && rd.ok && /Halo dunia/.test(rd.text || '') ? 'PASS' : 'FAIL',
      c.ok ? `file=${c.file}` : c.error);
  } catch (e) { report('tool-docs-roundtrip', 'FAIL', e.message); }

  try {
    const r = await registry.execute('remember', { text: 'Tes ingatan: kucing Reza bernama Mochi.' }, ctx);
    const mem = memory.loadMemory();
    const found = mem.notes.some(n => n.includes('Mochi'));
    const rel = memory.retrieveRelevant(mem, 'kucing Mochi');
    report('tool-memory', r.ok && found && rel.length > 0 ? 'PASS' : 'FAIL',
      `notes=${mem.notes.length}, retrieve=${rel.length}`);
  } catch (e) { report('tool-memory', 'FAIL', e.message); }

  try {
    await registry.execute('list_skills', { api_key: 'SECRET123-DO-NOT-LEAK' }, ctx);
    const log = fs.readFileSync(path.join(TEST_DIR, 'audit.log'), 'utf8');
    const leaked = log.includes('SECRET123');
    report('audit-log-sanitize', !leaked && log.includes('[REDACTED]') ? 'PASS' : 'FAIL',
      leaked ? 'KEY BOCOR KE LOG!' : 'key tersanitasi');
  } catch (e) { report('audit-log-sanitize', 'FAIL', e.message); }

  // ---- 11. Agent loop multi-step dengan mock tool ----
  try {
    const reg2 = new ToolRegistry({ auditLog: path.join(TEST_DIR, 'audit2.log') });
    reg2.register({
      name: 'get_time', description: 'Get the current time as a fixed string.',
      parameters: { type: 'object', properties: {} },
      timeout: 5000, permission: 'read', skill: 'memory',
      handler: async () => ({ ok: true, kind: 'text', text: 'Jam sekarang 12:00 WIB.' })
    });
    const answer = await runAgent({
      userText: 'Jam berapa sekarang? Pakai tool get_time.',
      jid: 'test-agent@lid',
      deps: {
        registry: reg2, skills, memory, jobs,
        basePrompt: 'Kamu asisten. Jawab singkat.',
        imagesDir: path.join(TEST_DIR, 'images'), filesDir: path.join(TEST_DIR, 'files'),
        sendMessage: null, sendImage: null, sendFile: null
      }
    });
    const usedTool = /12:00/.test(answer.text || '');
    report('agent-loop-mock-tool', usedTool ? 'PASS' : 'FAIL',
      `kind=${answer.kind}, text=${(answer.text || '').slice(0, 120)}`);
  } catch (e) { report('agent-loop-mock-tool', 'FAIL', e.message.slice(0, 200)); }

  // ---- 12. Agent loop end-to-end (chat biasa, model asli) ----
  try {
    const answer = await runAgent({
      userText: 'Halo, jawab dengan satu kata: SIAP',
      jid: 'test-agent2@lid',
      deps: {
        registry, skills, memory, jobs,
        basePrompt: 'Kamu asisten. Jawab singkat.',
        imagesDir: path.join(TEST_DIR, 'images'), filesDir: path.join(TEST_DIR, 'files'),
        sendMessage: null, sendImage: null, sendFile: null
      }
    });
    report('agent-loop-chat', answer.kind === 'text' && /SIAP/i.test(answer.text || '') ? 'PASS' : 'FAIL',
      `kind=${answer.kind}, text=${(answer.text || '').slice(0, 80)}`);
  } catch (e) { report('agent-loop-chat', 'FAIL', e.message.slice(0, 200)); }

  // ---- 13. Image tool end-to-end (Gemini 429 -> Pollinations) ----
  try {
    const r = await registry.execute('generate_image', { prompt: 'a cute orange cat sitting on a beach' }, ctx);
    report('tool-generate_image', r.ok && r.kind === 'image' ? 'PASS' : 'FAIL',
      r.ok ? `provider=${r.provider}, file=${r.file}, ${fs.statSync(r.file).size} bytes` : r.error);
  } catch (e) { report('tool-generate_image', 'FAIL', e.message.slice(0, 200)); }

  // ---- 14. Video tool (job dibuat, lalu gagal kuota — diharapkan) ----
  try {
    const r = await registry.execute('generate_video', { prompt: 'a cat playing on a beach' }, ctx);
    if (!r.ok) {
      report('tool-generate_video', 'EXPECTED-FAIL', r.error.slice(0, 150));
    } else {
      await sleep(12000);
      const job = jobs.get(r.jobId);
      report('tool-generate_video', job && job.status === 'failed' ? 'EXPECTED-FAIL' : 'INFO',
        `job=${r.jobId}, status=${job && job.status}, error=${(job && job.error || '').slice(0, 150)}`);
    }
  } catch (e) { report('tool-generate_video', 'FAIL', e.message.slice(0, 200)); }

  // ---- 15. Per-user history isolation ----
  try {
    memory.saveHistory('userA@lid', [{ role: 'user', content: 'pesan A' }]);
    memory.saveHistory('userB@lid', [{ role: 'user', content: 'pesan B' }]);
    const a = memory.loadHistory('userA@lid');
    const b = memory.loadHistory('userB@lid');
    report('history-isolation',
      a.length === 1 && a[0].content === 'pesan A' && b.length === 1 && b[0].content === 'pesan B' ? 'PASS' : 'FAIL',
      `A=${a.length}, B=${b.length}`);
  } catch (e) { report('history-isolation', 'FAIL', e.message); }

  console.log('\n=== RINGKASAN ===');
  const counts = {};
  for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
  console.log(JSON.stringify(counts));
  const failed = results.filter(r => r.status === 'FAIL');
  if (failed.length) console.log('GAGAL:', failed.map(f => f.name).join(', '));
  else console.log('Tidak ada FAIL (EXPECTED-FAIL / NEEDS-KEY adalah hasil yang diharapkan).');
}

main().catch(e => { console.error('HARNESS ERROR:', e); process.exit(1); });
