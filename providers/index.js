// Registry provider: antarmuka seragam untuk semua provider.
// Provider baru = tambah satu file di providers/ + daftarkan di ALL.
// Tidak perlu mengubah Agent Core.
const anoman = require('./anoman');
const gemini = require('./gemini');
const puter = require("./puter");
const moondream = require('./moondream');
const exa = require('./exa');
const firecrawl = require('./firecrawl');
const veo = require('./veo');
const pollinations = require('./pollinations');

// Anoman = provider chat UTAMA (urutan pertama, perintah Reza 2026-11-24).
// Gemini tetap terdaftar kedua sebagai fallback/rollback. JANGAN hapus.
// Cloudflare Workers AI DINONAKTIFKAN dari rantai chat aktif (kuota habis,
// digantikan Anoman) — file providers/cloudflare.js TETAP ADA dan kredensial
// CF di .env TETAP TERSIMPAN; untuk mengaktifkan lagi, require + daftarkan
// kembali di ALL.
const ALL = [anoman, puter, gemini, moondream, exa, firecrawl, veo, pollinations];

function list() {
  return ALL.map(p => ({
    id: p.id, name: p.name, capabilities: p.capabilities,
    available: p.available(), needsKey: !p.available()
  }));
}

function get(id) {
  return ALL.find(p => p.id === id) || null;
}

function chatProviders() {
  return ALL.filter(p => p.capabilities.includes('chat'));
}

// Chat dengan fallback antar provider (Anoman dulu, Puter kedua, Gemini ketiga).
// prefer: id provider yang dicoba dulu bila tersedia (mis. "puter" untuk Claude).
async function chatWithFallback({ messages, tools, model, prefer }) {
  let lastErr;
  const list = chatProviders();
  const ordered = prefer
    ? [...list.filter(p => p.id === prefer), ...list.filter(p => p.id !== prefer)]
    : list;
  for (const p of ordered) {
    if (!p.available()) continue;
    try {
      const r = await p.chat({ messages, tools, model });
      return { provider: p.id, ...r };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Tidak ada provider chat yang tersedia.');
}

module.exports = { list, get, chatProviders, chatWithFallback, ALL };
