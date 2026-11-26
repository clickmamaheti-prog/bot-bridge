// Audit independen: vision (describe_image) + edit (edit_image) bot WA.
// State terisolasi di TEST_DIR; TIDAK menyentuh memory.json live maupun history live.
// Catatan: chat Gemini sedang kuota 0 (reset ~14:36 WIB), jadi agent loop
// diuji dengan chatWithFallback yang di-stub (membuktikan wiring instruksi
// gambar -> tool -> jawaban). Verifikasi end-to-end dengan Gemini asli
// menunggu kuota kembali (tes WA langsung oleh Reza / harness ulang).
'use strict';
const fs = require('fs');
const path = require('path');

const BOT_DIR = __dirname;
const TEST_DIR = '/tmp/wa-test-vision/state';
try {
  for (const line of fs.readFileSync(path.join(BOT_DIR, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)="([^"]*)"$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
} catch {}
process.env.WA_BOT_DIR = TEST_DIR;
for (const d of ['', 'skills', 'jobs', 'files', 'images']) {
  fs.mkdirSync(path.join(TEST_DIR, d), { recursive: true });
}

const providers = require('./providers');
const moondream = require('./providers/moondream');
const memory = require('./agent/memory');
const { SkillLoader } = require('./agent/skills');
const { ToolRegistry } = require('./agent/registry');
const { JobQueue } = require('./agent/jobs');
const { runAgent } = require('./agent/core');
const { formatWhatsApp } = require('./agent/format');
const { registerAll } = require('./tools');
const { createDelivery } = require('./agent/delivery');

const indexSrc = fs.readFileSync(path.join(BOT_DIR, 'index.js'), 'utf8');
const bpMatch = indexSrc.match(/const BASE_PROMPT = `([\s\S]*?)`;/);
const basePrompt = bpMatch ? bpMatch[1] : 'Kamu asisten. Jawab singkat.';

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}

// Gambar tes: foto publik (picsum) yang sudah diunduh di /tmp.
const TEST_IMG = '/tmp/moondream-vps-test.jpg';
const TEST_IMG_COPY = path.join(TEST_DIR, 'images', 'incoming-test.jpg');

async function main() {
  console.log('=== AUDIT LIVE vision + edit ===');
  if (!fs.existsSync(TEST_IMG)) { console.log('TEST-IMG-MISSING'); process.exit(2); }
  fs.copyFileSync(TEST_IMG, TEST_IMG_COPY);

  // ---- P0: registrasi ----
  try {
    const list = providers.list();
    const md = list.find(p => p.id === 'moondream');
    report('provider-moondream-vision', md && md.capabilities.includes('vision') ? 'PASS' : 'FAIL', `capabilities=${md ? md.capabilities.join(',') : 'missing'}`);
    report('provider-moondream-bukan-chat', !providers.chatProviders().some(p => p.id === 'moondream') ? 'PASS' : 'FAIL', `chatProviders=${providers.chatProviders().map(p => p.id).join(',')}`);
    const registry = new ToolRegistry({ auditLog: path.join(TEST_DIR, 'audit.log') });
    registerAll(registry);
    report('tools-41', registry.list().length === 41 ? 'PASS' : 'FAIL', `tools=${registry.list().length}`);
    report('tool-describe-edit-ada', registry.list().some(t => t.name === 'describe_image') && registry.list().some(t => t.name === 'edit_image') ? 'PASS' : 'FAIL', '');
  } catch (e) { report('provider-moondream-vision', 'FAIL', e.message.slice(0, 200)); }

  // ---- P1: Baileys downloadMediaMessage tersedia ----
  try {
    const b = require('@whiskeysockets/baileys');
    report('baileys-downloadMediaMessage', typeof b.downloadMediaMessage === 'function' ? 'PASS' : 'FAIL', `typeof=${typeof b.downloadMediaMessage}`);
  } catch (e) { report('baileys-downloadMediaMessage', 'FAIL', e.message.slice(0, 200)); }

  const registry = new ToolRegistry({ auditLog: path.join(TEST_DIR, 'audit.log') });
  registerAll(registry);
  const delivery = createDelivery({
    sendText: async () => ({ ok: true }), sendImage: async () => ({ ok: true }), sendFile: async () => ({ ok: true }),
    filesDir: path.join(TEST_DIR, 'files'), webroot: '/var/www/web-ui/shared',
    publicBase: 'https://your-domain.example/shared', logFile: null
  });
  const ctx = {
    jid: 'audit-vision@lid', imagesDir: path.join(TEST_DIR, 'images'), filesDir: path.join(TEST_DIR, 'files'),
    jobs: null, registry, skills: null, memory, history: memory,
    publishFile: (...args) => delivery.publishFile(...args),
    sendMessage: null, sendImage: null, sendFile: null
  };

  // ---- T1: describe_image caption (gambar picsum acak -> asersi isi generik) ----
  try {
    const r = await registry.execute('describe_image', { image: TEST_IMG_COPY }, ctx);
    const ok = r.ok && typeof r.text === 'string' && r.text.length > 30;
    report('describe-caption', ok ? 'PASS' : 'FAIL', `balasan: ${JSON.stringify((r.text || r.error || '').slice(0, 200))}`);
  } catch (e) { report('describe-caption', 'FAIL', e.message.slice(0, 200)); }

  // ---- T2: describe_image query ----
  try {
    const r = await registry.execute('describe_image', { image: TEST_IMG_COPY, question: 'What is the main object in this image?' }, ctx);
    const ok = r.ok && typeof r.text === 'string' && r.text.length > 10;
    report('describe-query', ok ? 'PASS' : 'FAIL', `balasan: ${JSON.stringify((r.text || r.error || '').slice(0, 200))}`);
  } catch (e) { report('describe-query', 'FAIL', e.message.slice(0, 200)); }

  // ---- T3: edit_image (Gemini 429 -> Pollinations fallback) ----
  let publishedFile = null;
  try {
    const r = await registry.execute('edit_image', { image: TEST_IMG_COPY, prompt: 'turn this into a cartoon illustration' }, ctx);
    const ok = r.ok && r.kind === 'image' && fs.existsSync(r.file || '');
    report('edit-image-fallback', ok ? 'PASS' : 'FAIL', `provider=${r.provider || ''}, file=${r.file || ''}, error=${(r.error || '').slice(0, 150)}`);
    if (r.file) {
      const st = fs.statSync(r.file);
      report('edit-image-file-valid', st.size > 1000 ? 'PASS' : 'FAIL', `size=${st.size}`);
    }
  } catch (e) { report('edit-image-fallback', 'FAIL', e.message.slice(0, 200)); }

  // ---- T4: rotasi key Moondream (key1 invalid -> key2 jalan) ----
  try {
    const realKey1 = process.env.MOONDREAM_API_KEY;
    const realKey2 = process.env.MOONDREAM_API_KEY_2;
    process.env.MOONDREAM_API_KEY = 'invalid-key-untuk-tes-rotasi';
    process.env.MOONDREAM_API_KEY_2 = realKey2;
    const r = await moondream.caption({ imagePath: TEST_IMG_COPY });
    const ok = !!r.caption;
    report('moondream-rotasi-key2', ok ? 'PASS' : 'FAIL', `caption: ${JSON.stringify((r.caption || '').slice(0, 120))}`);
    process.env.MOONDREAM_API_KEY = realKey1;
    process.env.MOONDREAM_API_KEY_2 = realKey2;
  } catch (e) { report('moondream-rotasi-key2', 'FAIL', e.message.slice(0, 200)); }

  // ---- T5: agent loop (chat di-stub) — instruksi gambar -> describe_image ----
  try {
    const skills = new SkillLoader(path.join(BOT_DIR, 'skills')).load();
    const jobs = new JobQueue({ jobsDir: path.join(TEST_DIR, 'jobs'), onComplete: async () => {} });
    const deps = {
      registry, skills, memory, jobs, basePrompt,
      imagesDir: path.join(TEST_DIR, 'images'), filesDir: path.join(TEST_DIR, 'files'),
      publishFile: (...args) => delivery.publishFile(...args),
      sendMessage: null, sendImage: null, sendFile: null
    };
    const toolCalls = [];
    const origExecute = registry.execute.bind(registry);
    registry.execute = async (name, args, c2) => { toolCalls.push({ tool: name, args }); return origExecute(name, args, c2); };
    // Stub chat: langkah 1 -> JSON tool call describe_image; langkah 2 -> jawaban akhir.
    let step = 0;
    const origChat = providers.chatWithFallback;
    providers.chatWithFallback = async () => {
      step++;
      if (step === 1) return { provider: 'stub', content: `{"tool":"describe_image","args":{"image":"${TEST_IMG_COPY}"}}`, tool_calls: null };
      return { provider: 'stub', content: 'Gambar ini menunjukkan sebuah perahu di atas air.', tool_calls: null };
    };
    const a = await runAgent({ userText: `Jelaskan gambar ini.\n[Gambar terlampir: ${TEST_IMG_COPY}]`, jid: 'audit-vision-loop@lid', deps });
    providers.chatWithFallback = origChat;
    registry.execute = origExecute;
    const out = formatWhatsApp(a.text || '');
    const used = toolCalls.map(c => c.tool);
    report('loop-describe-dipanggil', used.includes('describe_image') ? 'PASS' : 'FAIL', `tools: ${used.join(',')}`);
    report('loop-jawaban-akhir', /perahu|boat/i.test(out) ? 'PASS' : 'FAIL', `balasan: ${JSON.stringify(out.slice(0, 200))}`);
  } catch (e) { report('loop-describe-dipanggil', 'FAIL', e.message.slice(0, 200)); }

  // Bersihkan file publik yang dibuat publishFile (link acak, gambar tes publik).
  try {
    const sharedDir = '/var/www/web-ui/shared';
    if (fs.existsSync(sharedDir)) {
      for (const f of fs.readdirSync(sharedDir)) {
        if (f.endsWith('-incoming-test.jpg')) fs.unlinkSync(path.join(sharedDir, f));
      }
    }
  } catch {}

  const fails = results.filter(r => r.status === 'FAIL').length;
  console.log(`\n=== RINGKASAN AUDIT VISION: ${results.length - fails} PASS, ${fails} FAIL ===`);
  process.exit(fails ? 1 : 0);
}

main().catch(e => { console.error('ERROR', e); process.exit(2); });
