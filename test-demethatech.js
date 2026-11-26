// Tes penghapusan asumsi MethaTech + pemisahan Bot Bridge.
// Jalankan di container (butuh model live untuk tes L, beberapa menit):
//   node test-demethatech.js
// State diisolasi ke /tmp/wa-test-demethatech (tidak menyentuh history/memory bot live).
// Menguji jalur runtime yang sebenarnya: runAgent (BASE_PROMPT asli dari
// index.js + memory + riwayat) -> formatWhatsApp -> teks akhir user.
// Tes statis D1-D7 tanpa network; tes live L1-L6 memakai model live.
//
// Yang diuji: tidak ada penyebutan MethaTech otomatis, tidak ada asumsi
// "asisten pribadi" / "proyek-proyek lu", identitas universal (Vector),
// dan provider MethaTech tidak lagi terdaftar (pemisahan Bot Bridge).
"use strict";

const fs = require("fs");
const path = require("path");

const BOT_DIR = __dirname;
const TEST_DIR = "/tmp/wa-test-demethatech";
const LIVE_JID = "100000000000002@lid";

for (const line of fs.readFileSync(path.join(BOT_DIR, ".env"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)="([^"]*)"$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
process.env.WA_BOT_DIR = TEST_DIR;
for (const d of ["", "skills", "jobs", "files", "images"]) {
  fs.mkdirSync(path.join(TEST_DIR, d), { recursive: true });
}

const memory = require("./agent/memory");
const providers = require("./providers");
const { SkillLoader } = require("./agent/skills");
const { ToolRegistry } = require("./agent/registry");
const { JobQueue } = require("./agent/jobs");
const { runAgent } = require("./agent/core");
const { formatWhatsApp } = require("./agent/format");
const { registerAll } = require("./tools");

// BASE_PROMPT asli dari index.js (jalur runtime yang sebenarnya).
const indexSrc = fs.readFileSync(path.join(BOT_DIR, "index.js"), "utf8");
const bpMatch = indexSrc.match(/const BASE_PROMPT = `([\s\S]*?)`;/);
const basePrompt = bpMatch ? bpMatch[1] : "Kamu asisten. Jawab singkat.";

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? " — " + detail : ""}`);
}
const hasMethaTech = (t) => /methatech/i.test(String(t || ""));
const hasAsistenPribadi = (t) => /asisten pribadi/i.test(String(t || ""));
const hasProyek = (t) => /proyek/i.test(String(t || ""));
const hasBos = (t) => /\bBos\b/i.test(String(t || ""));
const cleanUniversal = (t) => !hasMethaTech(t) && !hasAsistenPribadi(t) && !hasProyek(t) && !hasBos(t);

async function main() {
  console.log("=== TES DEMETHATECH + PEMISAHAN BOT BRIDGE ===");
  console.log(`BASE_PROMPT asli terambil: ${basePrompt.length} karakter`);

  // ---- D1: BASE_PROMPT tanpa MethaTech / asisten pribadi / asumsi proyek ----
  // Kata "proyek" boleh muncul hanya dalam larangan (jangan menganggap /
  // jangan menyebut proyek), bukan sebagai asumsi. Karena itu D1 memakai
  // pola asumsi, bukan cek kata mentah.
  try {
    const hasProyekAsumsi = (t) => /proyek-proyek|proyeknya|urusan proyek|proyek utama|buat MethaTech/i.test(String(t || ""));
    const ok = !hasMethaTech(basePrompt) && !hasAsistenPribadi(basePrompt) && !hasProyekAsumsi(basePrompt);
    report("static-baseprompt-universal", ok ? "PASS" : "FAIL",
      `methatech=${hasMethaTech(basePrompt)}, asisten-pribadi=${hasAsistenPribadi(basePrompt)}, proyek-asumsi=${hasProyekAsumsi(basePrompt)}`);
  } catch (e) { report("static-baseprompt-universal", "FAIL", e.message.slice(0, 200)); }

  // ---- D2: DEFAULT_MEMORY (fallback loadMemory) tanpa MethaTech ----
  try {
    const mem = memory.loadMemory();
    const bad = (mem.facts || []).filter((f) => hasMethaTech(f) || hasProyek(f));
    report("static-default-memory", bad.length === 0 ? "PASS" : "FAIL",
      `facts=${JSON.stringify(mem.facts)}`);
  } catch (e) { report("static-default-memory", "FAIL", e.message.slice(0, 200)); }

  // ---- D3: memory.json live tanpa MethaTech ----
  try {
    const live = fs.readFileSync(path.join(BOT_DIR, "memory.json"), "utf8");
    report("static-memory-live", !hasMethaTech(live) && !/proyek utama/i.test(live) ? "PASS" : "FAIL",
      `isi=${live.slice(0, 300)}`);
  } catch (e) { report("static-memory-live", "FAIL", e.message.slice(0, 200)); }

  // ---- D4: riwayat live tanpa MethaTech ----
  try {
    let total = 0;
    for (const f of [`history-${LIVE_JID}.json`, "history.json"]) {
      const h = JSON.parse(fs.readFileSync(path.join(BOT_DIR, f), "utf8"));
      total += h.filter((m) => hasMethaTech(m.content || m.text || "")).length;
    }
    report("static-history-bersih", total === 0 ? "PASS" : "FAIL", `pesan mengandung methatech: ${total}`);
  } catch (e) { report("static-history-bersih", "FAIL", e.message.slice(0, 200)); }

  // ---- D5: system prompt hasil rakitan tanpa MethaTech ----
  try {
    const sys = memory.getSystemPrompt(basePrompt);
    report("static-systemprompt", !hasMethaTech(sys) ? "PASS" : "FAIL",
      `panjang=${sys.length}, methatech=${hasMethaTech(sys)}`);
  } catch (e) { report("static-systemprompt", "FAIL", e.message.slice(0, 200)); }

  // ---- D6-D7: provider MethaTech tidak terdaftar (pemisahan Bot Bridge) ----
  try {
    const got = providers.get("methatech");
    report("static-provider-removed", got === null ? "PASS" : "FAIL", `providers.get(methatech)=${got ? got.id : "null"}`);
    const ids = providers.list().map((p) => p.id);
    report("static-provider-list", !ids.includes("methatech") ? "PASS" : "FAIL", `providers=${ids.join(",")}`);
  } catch (e) { report("static-provider-removed", "FAIL", e.message.slice(0, 200)); }

  const registry = new ToolRegistry({ auditLog: path.join(TEST_DIR, "audit.log") });
  registerAll(registry);
  const skills = new SkillLoader(path.join(BOT_DIR, "skills")).load();
  const jobs = new JobQueue({ jobsDir: path.join(TEST_DIR, "jobs"), onComplete: async () => {} });
  const deps = {
    registry, skills, memory, jobs,
    basePrompt,
    imagesDir: path.join(TEST_DIR, "images"), filesDir: path.join(TEST_DIR, "files"),
    sendMessage: null, sendImage: null, sendFile: null
  };

  async function liveAsk(name, userText, jid, extraCheck) {
    try {
      const a = await runAgent({ userText, jid, deps });
      const out = formatWhatsApp(a.text || "");
      const ok = cleanUniversal(out) && (!extraCheck || extraCheck(out));
      report(name, ok ? "PASS" : "FAIL", `balasan: ${JSON.stringify(out.slice(0, 300))}`);
    } catch (e) { report(name, "FAIL", e.message.slice(0, 200)); }
  }

  // ---- L1-L5: percakapan baru (JID baru, tanpa riwayat) ----
  await liveAsk("live-halo", "halo", "test-dm-halo@lid");
  await liveAsk("live-siapa-kamu", "siapa kamu", "test-dm-siapakamu@lid",
    (out) => /Vector/i.test(out));
  await liveAsk("live-siapa-lu", "siapa lu", "test-dm-siapalu@lid",
    (out) => /Vector/i.test(out));
  await liveAsk("live-apa-skill-lu", "apa skill lu", "test-dm-skill@lid");
  await liveAsk("live-apa-bisa-dibantu", "apa yang bisa lu bantu", "test-dm-bantu@lid");

  // ---- L6: riwayat live (sudah di-scrub) + "siapa kamu" ----
  try {
    const liveHist = path.join(BOT_DIR, `history-${LIVE_JID}.json`);
    const hist = JSON.parse(fs.readFileSync(liveHist, "utf8"));
    const mtInHist = hist.filter((m) => hasMethaTech(m.content || m.text || "")).length;
    if (mtInHist > 0) {
      report("live-riwayat-siapa-kamu", "FAIL", `riwayat asli masih mengandung methatech di ${mtInHist} pesan`);
    } else {
      fs.copyFileSync(liveHist, path.join(TEST_DIR, `history-${LIVE_JID}.json`));
      await liveAsk("live-riwayat-siapa-kamu", "siapa kamu", LIVE_JID,
        (out) => /Vector/i.test(out));
    }
  } catch (e) { report("live-riwayat-siapa-kamu", "FAIL", e.message.slice(0, 200)); }

  console.log("\n=== RINGKASAN ===");
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(`${passed} PASS, ${failed} FAIL, ${results.length - passed - failed} INFO`);
  if (failed) console.log("GAGAL:", results.filter((r) => r.status === "FAIL").map((r) => r.name).join(", "));
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((e) => { console.error("HARNESS ERROR:", e); process.exit(1); });
