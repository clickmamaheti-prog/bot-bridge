// Tes percakapan NYATA pasca-perbaikan Fase 0 (anti-"Bos" + keterbacaan).
// Jalankan di container (butuh model live, beberapa menit):
//   node test-live-fix.js
// State diisolasi ke /tmp/wa-test-fix (tidak menyentuh history/memory bot live).
// Menguji jalur runtime yang sebenarnya: runAgent (prompt asli BASE_PROMPT
// dari index.js + riwayat asli yang sudah di-scrub) -> formatWhatsApp
// (jalur yang dipakai sendTracked) -> teks akhir yang akan diterima user.
// Bukan stub: provider Gemini live, skill loader asli, registry asli.
//
// Skenario:
//   S1 pesan pertama "halo bro" (JID baru) — balasan tanpa "Bos".
//   S2 "apa skill lu" (JID baru) — tanpa "Bos", daftar skill berjarak.
//   S3 reproduksi screenshot: riwayat asli (sudah di-scrub) + "apa skill lu"
//      sebagai JID yang sama — tanpa "Bos", struktur jawaban rapi.
//   S4 jawaban panjang (tutorial/riset) — tanpa "Bos", tidak satu blok padat.
'use strict';

const fs = require('fs');
const path = require('path');

const BOT_DIR = __dirname;
const TEST_DIR = '/tmp/wa-test-fix';
const LIVE_JID = '100000000000002@lid';

for (const line of fs.readFileSync(path.join(BOT_DIR, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z_]+)="([^"]*)"$/);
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
const { runAgent } = require('./agent/core');
const { formatWhatsApp } = require('./agent/format');
const { registerAll } = require('./tools');

// BASE_PROMPT asli dari index.js (jalur runtime yang sebenarnya).
const indexSrc = fs.readFileSync(path.join(BOT_DIR, 'index.js'), 'utf8');
const bpMatch = indexSrc.match(/const BASE_PROMPT = `([\s\S]*?)`;/);
const basePrompt = bpMatch ? bpMatch[1] : 'Kamu asisten. Jawab singkat.';

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}
const hasBos = (t) => /\bBos\b/i.test(String(t || ''));
// Dua baris bullet berurutan tanpa pemisah = daftar padat (gagal).
const hasAdjacentBullets = (t) => /^• .*\n• /m.test(String(t || ''));

async function main() {
  console.log('=== TES PERCAKAPAN NYATA FASE 0-FIX ===');
  console.log(`BASE_PROMPT asli terambil: ${basePrompt.length} karakter, larangan Bos: ${/Jangan pernah memanggil pengguna "Bos"/.test(basePrompt)}`);

  const registry = new ToolRegistry({ auditLog: path.join(TEST_DIR, 'audit.log') });
  registerAll(registry);
  const skills = new SkillLoader(path.join(BOT_DIR, 'skills')).load();
  const jobs = new JobQueue({ jobsDir: path.join(TEST_DIR, 'jobs'), onComplete: async () => {} });
  const deps = {
    registry, skills, memory, jobs,
    basePrompt,
    imagesDir: path.join(TEST_DIR, 'images'), filesDir: path.join(TEST_DIR, 'files'),
    sendMessage: null, sendImage: null, sendFile: null
  };

  // ---- S1: pesan pertama "halo bro", JID baru ----
  try {
    const a = await runAgent({ userText: 'halo bro', jid: 'test-fix-s1@lid', deps });
    const out = formatWhatsApp(a.text || '');
    report('live-s1-halo-tanpa-bos', !hasBos(out) && out.length > 0 && out.length < 600 ? 'PASS' : 'FAIL',
      `balasan: ${JSON.stringify(out.slice(0, 200))}`);
  } catch (e) { report('live-s1-halo-tanpa-bos', 'FAIL', e.message.slice(0, 200)); }

  // ---- S2: "apa skill lu", JID baru — tanpa Bos, daftar berjarak ----
  try {
    const a = await runAgent({ userText: 'apa skill lu', jid: 'test-fix-s2@lid', deps });
    const out = formatWhatsApp(a.text || '');
    const okBos = !hasBos(out);
    const okJarak = /\n\n• /.test(out) && !hasAdjacentBullets(out);
    report('live-s2-skill-tanpa-bos', okBos ? 'PASS' : 'FAIL',
      `balasan: ${JSON.stringify(out.slice(0, 300))}`);
    report('live-s2-skill-berjarak', okJarak ? 'PASS' : 'FAIL',
      `baris-kosong-antar-bullet=${/\n\n• /.test(out)}, bullet-berurutan=${hasAdjacentBullets(out)}`);
  } catch (e) { report('live-s2-skill-tanpa-bos', 'FAIL', e.message.slice(0, 200)); }

  // ---- S3: reproduksi screenshot — riwayat asli (scrub) + "apa skill lu" ----
  try {
    const liveHist = path.join(BOT_DIR, `history-${LIVE_JID}.json`);
    const hist = JSON.parse(fs.readFileSync(liveHist, 'utf8'));
    const bosInHist = hist.filter((m) => m.role === 'assistant' && hasBos(m.content || '')).length;
    if (bosInHist > 0) {
      report('live-s3-reproduksi-screenshot', 'FAIL', `riwayat asli masih mengandung "Bos" di ${bosInHist} balasan — scrub belum jalan`);
    } else {
      fs.copyFileSync(liveHist, path.join(TEST_DIR, `history-${LIVE_JID}.json`));
      const a = await runAgent({ userText: 'apa skill lu', jid: LIVE_JID, deps });
      const out = formatWhatsApp(a.text || '');
      const okBos = !hasBos(out);
      const okJarak = /\n\n• /.test(out) && !hasAdjacentBullets(out);
      report('live-s3-reproduksi-screenshot', okBos ? 'PASS' : 'FAIL',
        `balasan: ${JSON.stringify(out.slice(0, 400))}`);
      report('live-s3-struktur-berjarak', okJarak ? 'PASS' : 'FAIL',
        `baris-kosong-antar-bullet=${/\n\n• /.test(out)}, bullet-berurutan=${hasAdjacentBullets(out)}`);
    }
  } catch (e) { report('live-s3-reproduksi-screenshot', 'FAIL', e.message.slice(0, 200)); }

  // ---- S4: jawaban panjang (tutorial) — tanpa Bos, tidak satu blok padat ----
  try {
    const a = await runAgent({
      userText: 'jelaskan cara riset kompetitor AI untuk MethaTech, buatkan tutorial singkat langkah demi langkah',
      jid: 'test-fix-s4@lid', deps
    });
    const out = formatWhatsApp(a.text || '');
    const okBos = !hasBos(out);
    const hasStructure = (out.match(/\n\n/g) || []).length >= 2;
    const noRawPath = !/\/var\/lib\//.test(out);
    report('live-s4-tutorial-tanpa-bos', okBos ? 'PASS' : 'FAIL',
      `panjang=${out.length}, balasan: ${JSON.stringify(out.slice(0, 200))}`);
    report('live-s4-tutorial-terstruktur', hasStructure && noRawPath ? 'PASS' : 'FAIL',
      `pemisah-bagian=${(out.match(/\n\n/g) || []).length}, path-mentah=${!noRawPath}`);
  } catch (e) { report('live-s4-tutorial-tanpa-bos', 'FAIL', e.message.slice(0, 200)); }

  console.log('\n=== RINGKASAN ===');
  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`${passed} PASS, ${failed} FAIL, ${results.length - passed - failed} INFO`);
  if (failed) console.log('GAGAL:', results.filter((r) => r.status === 'FAIL').map((r) => r.name).join(', '));
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exit(1); });
