// Memory + per-user history untuk bot WA.
// Fakta/catatan (memory-<jid>.json) dan riwayat (history-<jid>.json)
// dipisah per pengguna agar tidak tercampur. memory.json / history.json
// global dipertahankan HANYA sebagai fallback bila fungsi dipanggil
// tanpa jid (kompatibel tes lama) — TIDAK LAGI dipakai sebagai sumber
// migrasi untuk user baru, supaya data user lama tidak bocor ke user
// baru (insiden 2026-11-24: file adik berisi pesan + nama Reza karena
// migrasi global).
const fs = require('fs');
const path = require('path');

const BASE_DIR = process.env.WA_BOT_DIR || path.join(__dirname, '..');
const MEMORY_FILE = path.join(BASE_DIR, 'memory.json');
const HISTORY_FILE = path.join(BASE_DIR, 'history.json');

const DEFAULT_MEMORY = {
  facts: [
    "Gaya ngobrol: bahasa Indonesia santai, jawaban singkat langsung ke inti",
    "Zona waktu: Asia/Jakarta (WIB)"
  ],
  notes: []
};

function safeJid(jid) {
  return String(jid || '').replace(/[^a-zA-Z0-9@._-]/g, '_');
}

function memoryPathFor(jid) {
  if (!jid) return MEMORY_FILE; // legacy global, tanpa jid
  return path.join(BASE_DIR, `memory-${safeJid(jid)}.json`);
}

function normalizeMemory(m) {
  if (!m || typeof m !== 'object') m = {};
  if (!Array.isArray(m.facts)) m.facts = DEFAULT_MEMORY.facts.slice();
  if (!Array.isArray(m.notes)) m.notes = [];
  return m;
}

function loadMemory(jid) {
  const p = memoryPathFor(jid);
  try {
    return normalizeMemory(JSON.parse(fs.readFileSync(p, 'utf8')));
  } catch {}
  // User baru: default bersih, TIDAK mewarisi file global (milik user lama).
  return { facts: DEFAULT_MEMORY.facts.slice(), notes: [] };
}

function saveMemory(jid, mem) {
  // Kompatibel lama: saveMemory(mem) tanpa jid tulis ke file global.
  if (mem === undefined) { mem = jid; jid = undefined; }
  fs.writeFileSync(memoryPathFor(jid), JSON.stringify(mem, null, 2));
}

function ensureMemoryFile() {
  if (!fs.existsSync(MEMORY_FILE)) saveMemory({ facts: DEFAULT_MEMORY.facts.slice(), notes: [] });
}

function getSystemPrompt(basePrompt, jid) {
  const mem = loadMemory(jid);
  let p = basePrompt;
  if (mem.facts.length) p += '\n\nFakta tentang pengguna:\n- ' + mem.facts.join('\n- ');
  if (mem.notes.length) p += '\n\nCatatan yang pengguna minta diingat:\n- ' + mem.notes.join('\n- ');
  return p;
}

function historyPathFor(jid) {
  return path.join(BASE_DIR, `history-${safeJid(jid)}.json`);
}

function loadHistory(jid) {
  const p = historyPathFor(jid);
  try {
    const h = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (Array.isArray(h)) return h;
  } catch {}
  // User baru: riwayat kosong, TIDAK mewarisi history.json global.
  return [];
}

function saveHistory(jid, hist) {
  fs.writeFileSync(historyPathFor(jid), JSON.stringify(hist.slice(-40), null, 2));
}

function clearHistory(jid) {
  saveHistory(jid, []);
}

// Retrieval sederhana: cocokkan kata kunci pesan dengan fakta/notes.
function retrieveRelevant(mem, text) {
  const words = String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 3);
  if (!words.length) return [];
  const items = [
    ...(mem.facts || []).map(f => ({ kind: 'fact', text: f })),
    ...(mem.notes || []).map(n => ({ kind: 'note', text: n }))
  ];
  return items
    .map(it => {
      const low = it.text.toLowerCase();
      const score = words.reduce((s, w) => s + (low.includes(w) ? 1 : 0), 0);
      return { ...it, score };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

// Ringkas riwayat lama bila sudah terlalu panjang (>40 pesan):
// 20 pesan tertua diringkas jadi satu catatan di memory per-user.
async function maybeSummarize(jid, chatFn) {
  const hist = loadHistory(jid);
  if (hist.length <= 40) return null;
  const old = hist.slice(0, hist.length - 20);
  const rest = hist.slice(hist.length - 20);
  try {
    const summary = await chatFn(old);
    if (!summary) return null;
    const mem = loadMemory(jid);
    mem.notes.push(`Ringkasan obrolan lama: ${String(summary).slice(0, 1000)}`);
    saveMemory(jid, mem);
    saveHistory(jid, rest);
    return summary;
  } catch {
    return null;
  }
}

module.exports = {
  BASE_DIR, MEMORY_FILE, HISTORY_FILE, DEFAULT_MEMORY,
  loadMemory, saveMemory, ensureMemoryFile, getSystemPrompt,
  memoryPathFor, historyPathFor, loadHistory, saveHistory, clearHistory,
  retrieveRelevant, maybeSummarize
};
