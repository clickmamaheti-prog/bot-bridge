// Provider Moondream: VISION (caption/query) + chat (OpenAI-compatible).
// Dipakai bot untuk MELIHAT gambar (describe_image), BUKAN sebagai chat utama:
// audit 2026-11-24 membuktikan Moondream tidak bisa jadi otak agent (tidak
// bisa tool-call, echo system prompt). Karena itu capabilities hanya
// ['vision'] — chatWithFallback TIDAK akan memakainya sebagai chat.
// Keys: MOONDREAM_API_KEY (utama) + MOONDREAM_API_KEY_2 (cadangan, dari Reza
// 2026-11-24 "jaga jaga klw abis"). Tiap request mencoba key 1; bila
// 401/402/429 (auth/kuota habis) pindah ke key 2. Key tidak pernah dicetak.
const fs = require('fs');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const BASE = 'https://api.moondream.ai/v1';
const MODEL = process.env.MOONDREAM_MODEL || 'moondream3.1-9B-A2B';

function apiKeys() {
  return [process.env.MOONDREAM_API_KEY || '', process.env.MOONDREAM_API_KEY_2 || ''].filter(Boolean);
}
function apiKey() { return apiKeys()[0] || ''; }
function isRetryableStatus(s) { return s === 503 || s === 429; }
function isRetryableError(err) {
  return /503|429|overload|high demand|UNAVAILABLE|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|UND_ERR_SOCKET/i
    .test(String((err && err.message) || err));
}

// Satu POST dengan retry 3x untuk 429/503/socket. Mengembalikan JSON.
async function post(path, body, key) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(BASE + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Moondream-Auth': key },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error?.message || JSON.stringify(data);
        if (isRetryableStatus(res.status) && attempt < 3) { await sleep(attempt * 1000); continue; }
        const e = new Error(msg); e.status = res.status; throw e;
      }
      return data;
    } catch (err) {
      lastErr = err;
      if (attempt < 3 && isRetryableError(err)) { await sleep(attempt * 1000); continue; }
      throw err;
    }
  }
  throw lastErr;
}

// POST dengan rotasi key: key 1 dulu, bila 401/402/429 pindah ke key 2.
async function postWithKeys(path, body) {
  const keys = apiKeys();
  if (!keys.length) throw new Error('Moondream API key tidak ada (MOONDREAM_API_KEY).');
  let lastErr;
  for (const key of keys) {
    try { return await post(path, body, key); }
    catch (e) {
      lastErr = e;
      if (e.status === 401 || e.status === 402 || e.status === 429) continue;
      throw e;
    }
  }
  throw lastErr;
}

function imageDataUrl(imagePath) {
  const buf = fs.readFileSync(imagePath);
  const ext = (imagePath.split('.').pop() || 'jpg').toLowerCase();
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

// caption: deskripsikan gambar. Mengembalikan { caption }.
async function caption({ imagePath, model }) {
  if (!imagePath || !fs.existsSync(imagePath)) throw new Error('File gambar tidak ditemukan: ' + (imagePath || ''));
  const data = await postWithKeys('/caption', { model: model || MODEL, image_url: imageDataUrl(imagePath) });
  if (!data.caption) throw new Error('Moondream tidak mengembalikan caption.');
  return { caption: data.caption, raw: data };
}

// query: jawab pertanyaan tentang gambar. Mengembalikan { answer }.
async function query({ imagePath, question, model }) {
  if (!imagePath || !fs.existsSync(imagePath)) throw new Error('File gambar tidak ditemukan: ' + (imagePath || ''));
  if (!question || !String(question).trim()) throw new Error('Pertanyaan tentang gambar tidak boleh kosong.');
  const data = await postWithKeys('/query', { model: model || MODEL, image_url: imageDataUrl(imagePath), question: String(question).trim() });
  if (!data.answer) throw new Error('Moondream tidak mengembalikan jawaban.');
  return { answer: data.answer, raw: data };
}

// chat: messages format OpenAI, tools format OpenAI (diteruskan; endpoint
// menerimanya tanpa error walau tidak mengembalikan tool_calls native).
// Mengembalikan { content, tool_calls } (tool_calls null bila tidak ada).
// Tersedia untuk pemakaian langsung; BUKAN jalur chatWithFallback.
async function chat({ messages, tools, model }) {
  const m = model || MODEL;
  const body = { model: m, messages };
  if (Array.isArray(tools) && tools.length) body.tools = tools;
  const data = await postWithKeys('/chat/completions', body);
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  if (!msg) throw new Error('Balasan kosong dari server.');
  return { content: msg.content || '', tool_calls: msg.tool_calls || null, raw: data };
}

// vision: antarmuka seragam rantai vision (Moondream -> Anoman -> Gemini).
// Tanpa pertanyaan -> caption; dengan pertanyaan -> query.
// Mengembalikan { text }.
async function vision({ imagePath, question }) {
  const q = String(question || '').trim();
  if (q) {
    const r = await query({ imagePath, question: q });
    return { text: r.answer };
  }
  const r = await caption({ imagePath });
  return { text: r.caption };
}

module.exports = {
  id: 'moondream', name: 'Moondream', capabilities: ['vision'],
  available: () => !!apiKey(), chat, caption, query, vision
};
