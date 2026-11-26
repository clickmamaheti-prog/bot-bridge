// Unit test transparansi kemampuan (Fase 0.1).
// Jalankan: node test-transparency.js
// Menguji: coding aktif setelah K1, skill unavailable terlihat + alasan,
// Veo jujur butuh key berbayar, Facebook jujur butuh konfigurasi admin,
// konsistensi skill-vs-tool, instruksi 5 kategori di core.js,
// format daftar skill baru di buildHelpText.
// Memuat .env (hanya nama key; nilai TIDAK PERNAH dicetak) agar status
// skill mencerminkan konfigurasi bot yang sebenarnya.
// Sebagian tes SENGAJA MERAH sebelum Fase 0 (TDD): mereka mendefinisikan
// kontrak yang harus dipenuhi implementasi Fase 0.
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { SkillLoader } = require('./agent/skills');

// Muat .env ke process.env (tanpa menimpa yang sudah ada, tanpa mencetak nilai).
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
}

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}
function check(name, cond, detail) {
  report(name, cond ? 'PASS' : 'FAIL', detail);
}

const skillsDir = path.join(__dirname, 'skills');
const loader = new SkillLoader(skillsDir).load();
const all = loader.list();
const byName = {};
for (const s of all) byName[s.name] = s;

// ---- T1: coding aktif setelah K1 (CODE_EXEC_ENABLED=1 di .env) ----
check('coding-aktif-setelah-K1',
  !!(byName.coding && byName.coding.available === true),
  byName.coding
    ? `coding.available=${byName.coding.available} missingDeps=[${byName.coding.missingDeps.join(', ')}]`
    : 'skill coding tidak ditemukan');

// ---- T2: mekanisme unavailable terlihat (skill + alasan) ----
// Uji dengan skill sintetis ber-dependensi palsu, supaya tidak bergantung
// pada kondisi .env saat ini. Kontrak Fase 0: SkillLoader menyediakan
// unavailableForContext() yang menyebut nama skill + dep yang hilang.
let unfText = null;
let unfErr = null;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-transparency-'));
try {
  const skillDir = path.join(tmpDir, 'skill-uji');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'),
    '---\nname: skill-uji\nversion: 1.0.0\ndescription: Skill uji transparansi.\ntools: [tool_uji]\ndependencies: [DEP_UJI_XYZ]\ntriggers: [uji]\nenabled: true\n---\n\n# Skill Uji\n');
  const tmpLoader = new SkillLoader(tmpDir).load();
  if (typeof tmpLoader.unavailableForContext === 'function') {
    unfText = tmpLoader.unavailableForContext();
  } else {
    unfErr = 'unavailableForContext() belum ada di SkillLoader';
  }
} catch (e) {
  unfErr = `gagal memuat skill uji: ${e.message}`;
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}
check('unavailable-terlihat-dengan-alasan',
  unfText !== null && /skill-uji/.test(unfText) && /DEP_UJI_XYZ/.test(unfText),
  unfErr || `unavailableForContext() = ${JSON.stringify(unfText)}`);

// ---- T3: video-generation jujur (deskripsi menyebut key berbayar) ----
check('video-jujur-key-berbayar',
  !!(byName['video-generation'] && /berbayar/i.test(byName['video-generation'].description)),
  byName['video-generation']
    ? `deskripsi saat ini: ${JSON.stringify(byName['video-generation'].description)}`
    : 'skill video-generation tidak ditemukan');

// ---- T4: account-connector jujur (deskripsi menyebut konfigurasi admin) ----
check('facebook-jujur-konfigurasi-admin',
  !!(byName['account-connector'] && /admin/i.test(byName['account-connector'].description)),
  byName['account-connector']
    ? `deskripsi saat ini: ${JSON.stringify(byName['account-connector'].description)}`
    : 'skill account-connector tidak ditemukan');

// ---- T5: konsistensi skill-vs-tool (coding ada di konteks + run_code di model) ----
let modelTools = [];
let registryErr = null;
try {
  const { ToolRegistry } = require('./agent/registry');
  const { registerAll } = require('./tools');
  const reg = new ToolRegistry();
  registerAll(reg);
  modelTools = reg.listForModel().map((t) => t.function && t.function.name).filter(Boolean);
} catch (e) {
  registryErr = e.message;
}
const ctxDesc = loader.descriptionsForContext();
check('skill-tool-konsisten-coding',
  registryErr === null && modelTools.includes('run_code') && ctxDesc.includes('coding'),
  registryErr
    ? `registry gagal dimuat: ${registryErr}`
    : `run_code di model=${modelTools.includes('run_code')}, coding di konteks=${ctxDesc.includes('coding')}`);

// ---- T6: instruksi jawaban kapabilitas 5 kategori ada di core.js ----
const coreSrc = fs.readFileSync(path.join(__dirname, 'agent/core.js'), 'utf8');
check('instruksi-5-kategori-di-core',
  /Kemampuan inti/.test(coreSrc) &&
  /bisa ditambahkan/.test(coreSrc) &&
  /Jangan jadikan daftar skill/.test(coreSrc),
  'blok instruksi kapabilitas 5 kategori ada di core.js');

// ---- T7: format daftar skill baru di buildHelpText (index.js) ----
const indexSrc = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
check('help-format-baru',
  /KEMAMPUAN AI/.test(indexSrc) && /Butuh kunci/.test(indexSrc),
  'buildHelpText memakai format seksi KEMAMPUAN AI + Butuh kunci');

// ---- T8: penjaga — semua skill tercatat dengan status (data sinkronisasi) ----
check('semua-skill-berstatus',
  all.length === 8 &&
  all.every((s) => typeof s.available === 'boolean' && Array.isArray(s.missingDeps)),
  `skill tercatat: ${all.length} (harusnya 8)`);

// Helper (Fase 0-fix): "Bos" hanya boleh muncul di baris larangan
// eksplisit ("Jangan pernah memanggil ... 'Bos' ..."). Di luar baris
// larangan, kemunculan "Bos" berarti sapaan lama masih hidup — di
// instruksi, di system prompt yang dikirim ke model, atau di riwayat.
function hasBosOutsideBan(text) {
  return String(text || '').split('\n')
    .some((ln) => /\bBos\b/.test(ln) && !/jangan/i.test(ln));
}

// ---- T9: instruksi interaksi ala Freebuff ada di core.js ----
// Adaptasi dari freebuff-source (bukan salinan): base-chat.ts
// ("Be direct and helpful", tanpa template sapaan), base3.ts
// (TURN_ENDING_RULE: jangan akhiri pesan pada rencana; "Size the work
// to the request"), agent-work-style.ts (AGENT_PROGRESS_GUIDANCE:
// update singkat, tugas cepat langsung ke jawaban akhir;
// WORKSPACE_QUESTION_GUIDANCE: jangan tanya konfirmasi untuk
// pekerjaan yang sudah diminta).
// Koreksi 2026-11-23: sapaan "Bos" DIBATALKAN — instruksi interaksi
// tidak lagi menyebut Bos; agent menentukan sendiri kapan menyapa.
check('instruksi-interaksi-freebuff-di-core',
  /Cara berinteraksi/.test(coreSrc) &&
  /menyapa ulang/.test(coreSrc) &&
  /Tentukan sendiri kapan menyapa/.test(coreSrc) &&
  /pemahaman singkat/.test(coreSrc) &&
  !/Panggil dia Bos/.test(coreSrc) &&
  !/Lagi dikerjain, Bos/.test(coreSrc),
  'instruksi interaksi tanpa-Bos ada di core.js (tentukan sendiri kapan menyapa, jangan sapa ulang, pemahaman singkat)');

// ---- T11: audit — tidak ada sapaan "Bos" di sumber instruksi/output bot ----
// Koreksi 2026-11-23: "Bos" dihapus dari BASE_PROMPT, core.js, delivery,
// tools, connectors, providers, memory, dan deskripsi skill. File dokumen
// historis (AUDIT/PLAN/REPORT lama) dikecualikan — itu catatan, bukan
// instruksi yang dibaca bot.
// Perbaikan Fase 0-fix: larangan eksplisit ("Jangan pernah memanggil ...
// "Bos" ...") BOLEH menyebut kata "Bos" — yang dilarang adalah "Bos"
// sebagai sapaan. Baris yang berisi larangan (mengandung "Jangan")
// dikecualikan dari pemindaian.
const bosFiles = [];
function scanBos(p, label) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    if (path.basename(p) === 'node_modules') return;
    for (const e of fs.readdirSync(p)) scanBos(path.join(p, e), `${label}/${e}`);
  } else if (/\.(js|md)$/.test(p)) {
    const bad = fs.readFileSync(p, 'utf8').split('\n')
      .filter((ln) => /\bBos\b/.test(ln) && !/jangan/i.test(ln));
    if (bad.length) bosFiles.push(`${label} (${bad.length} baris)`);
  }
}
scanBos(path.join(__dirname, 'index.js'), 'index.js');
for (const d of ['agent', 'tools', 'skills', 'providers', 'connectors']) {
  scanBos(path.join(__dirname, d), d);
}
check('tanpa-sapaan-bos',
  bosFiles.length === 0,
  bosFiles.length ? `masih ada "Bos" di: ${bosFiles.join(', ')}` : 'tidak ada "Bos" di sumber instruksi/output bot (di luar baris larangan)');

// ---- T13: riwayat percakapan tidak lagi mengandung sapaan "Bos" ----
// Penyebab utama live 20:15/20:16 WIB: history-*.json berisi balasan
// asisten lama penuh "Bos" yang dikirim ulang ke model di setiap panggilan
// (imitasi riwayat). Riwayat sudah di-scrub (backup .pre-scrub-bos.bak).
// Tes ini memastikan tidak ada "Bos" tersisa di balasan asisten.
const bosHistory = [];
const historyFiles = fs.readdirSync(__dirname).filter((x) => /^history(-.*)?\.json$/.test(x));
for (const f of historyFiles) {
  try {
    const hist = JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'));
    const n = hist.filter((m) => m.role === 'assistant' && /\bBos\b/i.test(m.content || '')).length;
    if (n) bosHistory.push(`${f} (${n} balasan)`);
  } catch {}
}
check('riwayat-tanpa-bos',
  historyFiles.length > 0 && bosHistory.length === 0,
  historyFiles.length === 0
    ? 'tidak ada file history ditemukan'
    : (bosHistory.length ? `masih ada "Bos" di riwayat: ${bosHistory.join(', ')}` : 'riwayat asisten bersih dari "Bos"'));

// ---- T14: larangan eksplisit sapaan "Bos" ada di instruksi ----
// Instruksi "tentukan sendiri kapan menyapa" saja tidak cukup: melawan
// ~20 contoh "Bos" di riwayat, model tetap memakai pola lama. Larangan
// eksplisit harus ada di DUA jalur: core.js (agent loop) dan BASE_PROMPT
// di index.js (jalur fallback legacyAskAI).
check('larangan-bos-eksplisit',
  /Jangan pernah memanggil pengguna "Bos"/.test(coreSrc) &&
  /Jangan pernah memanggil pengguna "Bos"/.test(indexSrc),
  'larangan "Bos" ada di core.js dan BASE_PROMPT');

// ---- T10 + T12: perilaku — riwayat + instruksi terkirim ke model ----
// Stub providers.chatWithFallback (tanpa network): tangkap messages yang
// diterima model, jawab teks tetap. Riwayat di-seed supaya model bisa tahu
// percakapan sedang berlangsung (tidak menyapa ulang).
async function runBehaviorTests() {
  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-greeting-'));
  for (const d of ['', 'skills', 'jobs', 'files', 'images']) {
    fs.mkdirSync(path.join(testDir, d), { recursive: true });
  }
  process.env.WA_BOT_DIR = testDir;
  const memory = require('./agent/memory');
  const { runAgent } = require('./agent/core');
  const providers = require('./providers');
  const { ToolRegistry } = require('./agent/registry');
  const { JobQueue } = require('./agent/jobs');
  const reg = new ToolRegistry();
  const jobs = new JobQueue({ jobsDir: path.join(testDir, 'jobs') });
  async function captureRun(jid, userText, seed) {
    if (seed) memory.saveHistory(jid, seed);
    let captured = null;
    const orig = providers.chatWithFallback;
    providers.chatWithFallback = async ({ messages }) => {
      captured = messages;
      return { content: 'Siap, langsung dikerjain.', tool_calls: [] };
    };
    let answer = null;
    try {
      answer = await runAgent({
        userText, jid,
        deps: {
          registry: reg, skills: loader, memory, jobs,
          basePrompt: 'Kamu asisten. Jawab singkat.',
          imagesDir: path.join(testDir, 'images'), filesDir: path.join(testDir, 'files'),
          sendMessage: null, sendImage: null, sendFile: null,
        },
      });
    } finally {
      providers.chatWithFallback = orig;
    }
    return { captured, answer };
  }
  const seed = [
    { role: 'user', content: 'Halo, tolong ingat saya suka kopi' },
    { role: 'assistant', content: 'Siap, dicatat.' },
  ];
  // T10: follow-up tugas — riwayat + instruksi interaksi terkirim ke model.
  const r10 = await captureRun('test-greeting@lid', 'Lanjutkan, buatkan daftar belanja.', seed);
  const sys10 = r10.captured && r10.captured[0] && r10.captured[0].role === 'system' ? r10.captured[0].content : '';
  check('greeting-riwayat-terkirim-ke-model',
    /Cara berinteraksi/.test(sys10) && /menyapa ulang/.test(sys10) &&
    !hasBosOutsideBan(sys10) &&
    r10.captured.some((m) => m.role === 'user' && /suka kopi/.test(m.content || '')) &&
    r10.captured.some((m) => m.role === 'user' && /daftar belanja/.test(m.content || '')) &&
    r10.answer && r10.answer.kind === 'text',
    `sysHasGreeting=${/Cara berinteraksi/.test(sys10)}, sysAdaBos=${hasBosOutsideBan(sys10)}, captured=${r10.captured ? r10.captured.length : 0} pesan`);
  // T12: matriks variasi — pesan pertama vs lanjutan, tugas vs sapaan.
  // Yang diuji: apa yang DITERIMA model (system prompt + riwayat) di tiap
  // situasi, supaya model bisa menentukan sendiri kapan menyapa.
  // Kata-kata jawaban model sendiri hanya bisa diuji live via WhatsApp.
  const v1 = await captureRun('test-var-pertama@lid', 'halo', null);
  const v2 = await captureRun('test-var-tugas@lid', 'buatkan daftar belanja', seed);
  const v3 = await captureRun('test-var-sapaan@lid', 'halo lagi', seed);
  const sysOk = (c) => c && c[0] && c[0].role === 'system' &&
    /Cara berinteraksi/.test(c[0].content) && !hasBosOutsideBan(c[0].content);
  const v1ok = v1.captured.length === 2 && sysOk(v1.captured) && v1.answer.kind === 'text';
  const v2ok = v2.captured.length === 4 && sysOk(v2.captured) && v2.answer.kind === 'text';
  const v3ok = v3.captured.length === 4 && sysOk(v3.captured) && v3.answer.kind === 'text';
  check('variasi-percakapan-natural',
    v1ok && v2ok && v3ok,
    `pertama(2 pesan)=${v1ok}, tugas-lanjutan(4)=${v2ok}, sapaan-lanjutan(4)=${v3ok}`);
  try { fs.rmSync(testDir, { recursive: true, force: true }); } catch {}
}

// ---- Ringkasan (setelah tes async selesai) ----
runBehaviorTests().then(() => {
  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`\n=== RINGKASAN: ${passed} PASS, ${failed} FAIL, ${results.length - passed - failed} INFO ===`);
  process.exitCode = failed > 0 ? 1 : 0;
}).catch((e) => {
  console.error('Tes perilaku gagal tak terduga:', e);
  process.exitCode = 1;
});
