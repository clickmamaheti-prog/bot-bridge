'use strict';
// Uji end-to-end skenario audit: "hapus aja landingpage nya bersihin".
// Jalur penuh: runAgent (model live) -> deliverAgentResult (delivery asli)
// -> pengirim palsu yang mencatat pesan. State diisolasi ke /tmp/wa-test-cleanup.
// Jalankan: node test-cleanup-e2e.js (dari folder bot)
const fs = require('fs');
const path = require('path');

const BOT_DIR = __dirname;
const TEST_DIR = '/tmp/wa-test-cleanup';

for (const line of fs.readFileSync(path.join(BOT_DIR, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z_]+)="([^"]*)"$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
process.env.WA_BOT_DIR = TEST_DIR;
process.env.CODE_EXEC_ENABLED = '1'; // sama seperti bot live (audit.log membuktikan run_code jalan)
for (const d of ['', 'skills', 'jobs', 'files', 'images']) {
  fs.mkdirSync(path.join(TEST_DIR, d), { recursive: true });
}

const memory = require('./agent/memory');
const { SkillLoader } = require('./agent/skills');
const { ToolRegistry } = require('./agent/registry');
const { JobQueue } = require('./agent/jobs');
const { runAgent } = require('./agent/core');
const { createDelivery } = require('./agent/delivery');
const { registerAll } = require('./tools');

const indexSrc = fs.readFileSync(path.join(BOT_DIR, 'index.js'), 'utf8');
const bpMatch = indexSrc.match(/const BASE_PROMPT = `([\s\S]*?)`;/);
const basePrompt = bpMatch ? bpMatch[1] : 'Kamu asisten. Jawab singkat.';

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('ok   - ' + name); }
  else { fail++; console.log('FAIL - ' + name + (extra ? '\n       ' + String(extra).slice(0, 500) : '')); }
}

async function main() {
  // Dua file landing page tiruan, seperti kondisi di audit.
  fs.writeFileSync(path.join(TEST_DIR, 'files', 'contoh-landing-jasa-digital.html'), '<html>jasa digital</html>');
  fs.writeFileSync(path.join(TEST_DIR, 'files', 'landing-kopi-senja.html'), '<html>kopi senja</html>');

  const registry = new ToolRegistry({ auditLog: path.join(TEST_DIR, 'audit.log') });
  registerAll(registry);
  const skills = new SkillLoader(path.join(BOT_DIR, 'skills')).load();
  const jobs = new JobQueue({ jobsDir: path.join(TEST_DIR, 'jobs'), onComplete: async () => {} });

  const sent = [];
  const delivery = createDelivery({
    filesDir: path.join(TEST_DIR, 'files'),
    logFile: null,
    sendText: async (jid, text, quoted) => {
      sent.push({ kind: 'text', text, quoted: !!quoted });
      return { sent: 1, total: 1, error: null };
    },
    sendImage: async (jid, file, caption, quoted) => {
      sent.push({ kind: 'image', file, quoted: !!quoted });
      return { ok: true };
    },
    sendFile: async (jid, file, caption, quoted) => {
      sent.push({ kind: 'file', file, quoted: !!quoted });
      return { ok: true };
    },
  });

  const deps = {
    registry, skills, memory, jobs,
    basePrompt,
    imagesDir: path.join(TEST_DIR, 'images'), filesDir: path.join(TEST_DIR, 'files'),
    sendMessage: async (t) => { sent.push({ kind: 'text', text: t, quoted: false }); },
    sendImage: null, sendFile: null,
  };

  const a = await runAgent({ userText: 'hapus aja landingpage nya bersihin', jid: 'test-cleanup@lid', deps });
  console.log('answer kind:', a.kind, '| artifacts:', JSON.stringify((a.artifacts || []).map((x) => ({ kind: x.kind, file: x.file ? path.basename(x.file) : undefined }))));
  console.log('answer text:', JSON.stringify((a.text || '').slice(0, 300)));

  const res = await delivery.deliverAgentResult('test-cleanup@lid', a, { quoted: { key: { id: 'MSG-1' } } });
  console.log('delivery:', JSON.stringify({ delivered: res.delivered.length, failed: res.failed.length, fallbacks: res.fallbacks.length }));

  // Pesan progres interim mengikuti jenis model yang kerja, bukan bagian delivery, jangan dihitung.
  const { PROGRESS_MODEL_TEXT, PROGRESS_DEFAULT } = require('./agent/core');
  const isProgress = (t) => Object.values(PROGRESS_MODEL_TEXT).includes(t) || t === PROGRESS_DEFAULT;
  const texts = sent.filter((s) => s.kind === 'text' && !isProgress(s.text));
  const files = sent.filter((s) => s.kind === 'file');
  const allText = texts.map((s) => s.text).join('\n---\n');

  check('file HTML terhapus', !fs.existsSync(path.join(TEST_DIR, 'files', 'contoh-landing-jasa-digital.html'))
    && !fs.existsSync(path.join(TEST_DIR, 'files', 'landing-kopi-senja.html')));
  check('tepat 1 pesan teks', texts.length === 1, JSON.stringify(sent.map((s) => s.kind)));
  check('script cleanup tidak dikirim sebagai file', !files.some((f) => /cleanup/i.test(f.file || '')), JSON.stringify(files));
  check('tanpa em dash', !allText.includes('\u2014'), allText);
  check('tanpa en dash', !allText.includes('\u2013'), allText);
  check('tanpa backtick', !allText.includes('`'), allText);
  check('tanpa kutip nama file', !/"[\w.\-]+\.[A-Za-z0-9]+"/.test(allText), allText);
  check('tanpa perintah kirim ulang', !/kirim ulang/i.test(allText), allText);
  check('tanpa footer duplikat', !/file tidak ditemukan; file tidak ditemukan/.test(allText), allText);
  check('quote tepat sekali', sent.filter((s) => s.quoted).length === 1, JSON.stringify(sent.map((s) => ({ k: s.kind, q: s.quoted }))));
  check('laporan menyebut kedua file terhapus',
    /contoh-landing-jasa-digital\.html/.test(allText) && /landing-kopi-senja\.html/.test(allText), allText);

  console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exit(1); });
