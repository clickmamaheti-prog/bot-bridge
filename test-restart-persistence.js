// Tes persistensi restart pasca-deployment recall_memory.
// Dijalankan dari folder bot (BOT_DIR = live). WA_BOT_DIR = live state.
// Alur: simpan kode via runAgent (model live) -> restart bot via start.sh ->
// baca kembali kode via runAgent dengan JID baru (tanpa riwayat) -> bersihkan catatan tes.
// Dipakai oleh cron runonce setelah kuota Gemini kembali (~08:00 UTC 24 Nov 2026).
'use strict';
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const BOT_DIR = __dirname;
try {
  for (const line of fs.readFileSync(path.join(BOT_DIR, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)="([^"]*)"$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
} catch {}
process.env.WA_BOT_DIR = BOT_DIR;

const memory = require('./agent/memory');
const { SkillLoader } = require('./agent/skills');
const { ToolRegistry } = require('./agent/registry');
const { JobQueue } = require('./agent/jobs');
const { runAgent } = require('./agent/core');
const { formatWhatsApp } = require('./agent/format');
const { registerAll } = require('./tools');

const indexSrc = fs.readFileSync(path.join(BOT_DIR, 'index.js'), 'utf8');
const bpMatch = indexSrc.match(/const BASE_PROMPT = `([\s\S]*?)`;/);
const basePrompt = bpMatch ? bpMatch[1] : 'Kamu asisten. Jawab singkat.';

const CODE = 'VX-241126-777';
const NOTE = 'VECTOR_RESTART_TEST = ' + CODE;
const JID1 = 'audit-restart@lid';
const JID2 = 'audit-restart2@lid';

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}
const isQuota = (e) => /429|quota|RESOURCE_EXHAUSTED/i.test(String((e && e.message) || e || ''));

function botPid() {
  try {
    const out = execSync('ps aux | grep "[n]ode index.js" | awk "{print \\$2}"', { encoding: 'utf8' }).trim();
    return out.split('\n').filter(Boolean)[0] || null;
  } catch { return null; }
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
  console.log('=== TES PERSISTENSI RESTART recall_memory (live) ===');
  const registry = new ToolRegistry({ auditLog: path.join(BOT_DIR, 'audit-restart-test.log') });
  registerAll(registry);
  const toolCalls = [];
  const origExecute = registry.execute.bind(registry);
  registry.execute = async (name, args, ctx) => {
    toolCalls.push(name);
    return origExecute(name, args, ctx);
  };
  const skills = new SkillLoader(path.join(BOT_DIR, 'skills')).load();
  const jobs = new JobQueue({ jobsDir: path.join(BOT_DIR, 'jobs'), onComplete: async () => {} });
  const deps = {
    registry, skills, memory, jobs, basePrompt,
    imagesDir: path.join(BOT_DIR, 'images'), filesDir: path.join(BOT_DIR, 'files'),
    sendMessage: null, sendImage: null, sendFile: null
  };
  console.log('tools:', registry.list().length, '| recall_memory:', registry.list().some(t => t.name === 'recall_memory'));
  const pidBefore = botPid();
  console.log('PID bot sebelum restart:', pidBefore);

  // ---- Turn 1: simpan kode ----
  try {
    toolCalls.length = 0;
    const a1 = await runAgent({ userText: 'Inget kode ini: ' + NOTE, jid: JID1, deps });
    const out1 = formatWhatsApp(a1.text || '');
    const mem = memory.loadMemory();
    const saved = mem.notes.some(n => n.includes(CODE));
    report('restart-simpan-ke-disk', saved ? 'PASS' : 'FAIL', `notes=${mem.notes.length}, balasan: ${JSON.stringify(out1.slice(0, 120))}`);
  } catch (e) {
    if (isQuota(e)) { console.log('QUOTA-BELUM-KEMBALI: ' + String(e.message).slice(0, 200)); process.exit(3); }
    report('restart-simpan-ke-disk', 'FAIL', String(e.message).slice(0, 200));
  }

  // ---- Restart bot live via start.sh ----
  try {
    const pid = botPid();
    if (pid) execSync('kill ' + pid);
    await sleep(3000);
    execSync('cd ' + BOT_DIR + ' && nohup ./start.sh >> bot.log 2>&1 &', { stdio: 'ignore' });
    await sleep(9000);
    const pidAfter = botPid();
    const log = fs.readFileSync(path.join(BOT_DIR, 'bot.log'), 'utf8');
    const has39 = /recall_memory/.test(log.slice(-4000));
    report('restart-bot-hidup-lagi', pidAfter && pidAfter !== pidBefore && has39 ? 'PASS' : 'FAIL', `PID ${pidBefore} -> ${pidAfter}, recall_memory di log: ${has39}`);
  } catch (e) { report('restart-bot-hidup-lagi', 'FAIL', String(e.message).slice(0, 200)); }

  // ---- Turn 2: baca kembali dengan JID baru (tanpa riwayat) ----
  try {
    toolCalls.length = 0;
    const a2 = await runAgent({ userText: 'Baca kembali kode VECTOR_RESTART_TEST yang gua simpan. Jangan pakai isi percakapan sebelumnya sebagai sumber jawaban.', jid: JID2, deps });
    const out2 = formatWhatsApp(a2.text || '');
    report('restart-recall-dipanggil', toolCalls.includes('recall_memory') ? 'PASS' : 'FAIL', `tools: ${[...new Set(toolCalls)].join(',')}`);
    report('restart-kode-terbaca', out2.includes(CODE) ? 'PASS' : 'FAIL', `balasan: ${JSON.stringify(out2.slice(0, 300))}`);
    report('restart-kutip-output-mentah', /skor \d+|Ditemukan \d+ catatan|Catatan tersimpan/.test(out2) ? 'PASS' : 'FAIL', `balasan: ${JSON.stringify(out2.slice(0, 300))}`);
  } catch (e) {
    if (isQuota(e)) { console.log('QUOTA-BELUM-KEMBALI: ' + String(e.message).slice(0, 200)); process.exit(3); }
    report('restart-recall-dipanggil', 'FAIL', String(e.message).slice(0, 200));
  }

  // ---- Bersihkan catatan tes dari memory.json live + riwayat tes ----
  try {
    const memPath = path.join(BOT_DIR, 'memory.json');
    const mem = JSON.parse(fs.readFileSync(memPath, 'utf8'));
    const before = (mem.notes || []).length;
    mem.notes = (mem.notes || []).filter(n => !n.includes('VECTOR_RESTART_TEST'));
    fs.writeFileSync(memPath, JSON.stringify(mem, null, 2));
    for (const j of [JID1, JID2]) {
      const h = path.join(BOT_DIR, `history-${j}.json`);
      if (fs.existsSync(h)) fs.unlinkSync(h);
    }
    report('restart-bersihkan-catatan-tes', mem.notes.length === before - 1 ? 'PASS' : 'FAIL', `notes ${before} -> ${mem.notes.length}`);
  } catch (e) { report('restart-bersihkan-catatan-tes', 'FAIL', String(e.message).slice(0, 200)); }

  const fails = results.filter(r => r.status === 'FAIL').length;
  console.log(`\n=== RINGKASAN TES PERSISTENSI RESTART: ${results.length - fails} PASS, ${fails} FAIL ===`);
  process.exit(fails ? 1 : 0);
}

main().catch(e => { console.error('ERROR', e); process.exit(2); });
