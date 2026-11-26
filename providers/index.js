// Registry provider: antarmuka seragam untuk semua provider.
// Provider baru = tambah satu file di providers/ + daftarkan di ALL.
// Tidak perlu mengubah Agent Core.
const fs = require('fs');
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

// Urutan rantai vision: Moondream dulu (vision khusus, deterministik),
// Anoman kedua (qwen3-vl-8b), Gemini ketiga. Puter TIDAK masuk rantai
// (kredit habis; tambah lagi bila pulih). Cloudflare juga tidak
// (dinonaktifkan dari rantai aktif).
const VISION_ORDER = ['moondream', 'anoman', 'gemini'];

function visionProviders() {
  return VISION_ORDER.map(id => get(id)).filter(p => p && p.capabilities.includes('vision'));
}

// Vision multi-provider: coba tiap provider vision yang tersedia, urut.
// Provider yang limit/mati/down (error apa pun: 401/402/429/5xx/socket)
// dilewati ke berikutnya, persis pola chatWithFallback. File gambar dicek
// dulu sekali di sini: file tidak ada = gagal langsung, bukan limit.
// Mengembalikan { provider, text }.
async function visionWithFallback({ imagePath, question }) {
  if (!imagePath || !fs.existsSync(imagePath)) throw new Error('File gambar tidak ditemukan: ' + (imagePath || ''));
  let lastErr;
  const list = visionProviders();
  for (const p of list) {
    if (!p.available()) continue;
    try {
      const r = await p.vision({ imagePath, question });
      return { provider: p.id, text: r.text };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Tidak ada provider vision yang tersedia.');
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

module.exports = { list, get, chatProviders, chatWithFallback, visionProviders, visionWithFallback, ALL };
