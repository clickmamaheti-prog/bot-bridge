// Provider Anoman: chat (OpenAI-compatible) via gateway Indonesia (Jakarta).
// Base https://api.anoman.io/v1, model default deepseek-v4-1-flash
// (bisa diubah lewat env ANOMAN_MODEL). Key dibaca dari env ANOMAN_API_KEY.
// Nilai key tidak pernah dicetak. Dukung native tool calling (tools OpenAI).
// Anoman menagih harga list provider (0% markup untuk sebagian besar model);
// respons chat menyertakan usage.cost (USD) — dicatat di stats agar biaya
// per panggilan bisa dilacak. Retry 2x untuk 503/429.
// Vision: model qwen3-vl-8b-instruct (bisa diubah lewat ANOMAN_VISION_MODEL)
// dipakai rantai vision sebagai cadangan Moondream.
const fs = require('fs');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const BASE = 'https://api.anoman.io/v1';
const DEFAULT_MODEL = process.env.ANOMAN_MODEL || 'deepseek-v4-1-flash';
const VISION_MODEL = process.env.ANOMAN_VISION_MODEL || 'qwen3-vl-8b-instruct';

const stats = { calls: 0, ok: 0, fail: 0, totalCostUsd: 0, lastCostUsd: 0 };

function apiKey() { return process.env.ANOMAN_API_KEY || ''; }
function isRetryableStatus(s) { return s === 503 || s === 429; }
function isRetryableError(err) {
  return /503|429|overload|high demand|UNAVAILABLE|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i
    .test(String((err && err.message) || err));
}
function getStats() {
  return JSON.parse(JSON.stringify(stats));
}

// chat: messages format OpenAI, tools format OpenAI (opsional).
// Mengembalikan { content, tool_calls, usage, raw } (tool_calls null bila tidak ada).
async function chat({ messages, tools, model, apiKey }) {
  const key = apiKey || process.env.ANOMAN_API_KEY || '';
  if (!key) throw new Error('Anoman API key tidak ada (ANOMAN_API_KEY).');
  const m = model || DEFAULT_MODEL;
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const body = { model: m, messages };
      if (Array.isArray(tools) && tools.length) body.tools = tools;
      const res = await fetch(`${BASE}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = (data.error && (data.error.message || data.error)) || JSON.stringify(data);
        if (isRetryableStatus(res.status) && attempt < 3) { await sleep(attempt * 1000); continue; }
        const e = new Error(msg); e.status = res.status; throw e;
      }
      const msg = data.choices && data.choices[0] && data.choices[0].message;
      if (!msg) throw new Error('Balasan kosong dari server.');
      stats.calls++;
      stats.ok++;
      const cost = data.usage && typeof data.usage.cost === 'number' ? data.usage.cost : 0;
      stats.lastCostUsd = cost;
      stats.totalCostUsd += cost;
      return { content: msg.content || '', tool_calls: msg.tool_calls || null, usage: data.usage || null, raw: data };
    } catch (err) {
      lastErr = err;
      if (attempt < 3 && isRetryableError(err)) { await sleep(attempt * 1000); continue; }
      stats.calls++;
      stats.fail++;
      throw err;
    }
  }
  throw lastErr;
}

function imageDataUrl(imagePath) {
  const buf = fs.readFileSync(imagePath);
  const ext = (imagePath.split('.').pop() || 'jpg').toLowerCase();
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

// vision: antarmuka seragam rantai vision. Tanpa pertanyaan -> deskripsi
// singkat; dengan pertanyaan -> jawab pertanyaan itu berdasarkan gambar.
// Mengembalikan { text }.
async function vision({ imagePath, question }) {
  if (!imagePath || !fs.existsSync(imagePath)) throw new Error('File gambar tidak ditemukan: ' + (imagePath || ''));
  const q = String(question || '').trim();
  const text = q || 'Describe this image briefly.';
  const r = await chat({
    model: VISION_MODEL,
    messages: [{ role: 'user', content: [
      { type: 'text', text },
      { type: 'image_url', image_url: { url: imageDataUrl(imagePath) } }
    ] }]
  });
  const out = String(r.content || '').trim();
  if (!out) throw new Error('Anoman vision tidak mengembalikan deskripsi.');
  return { text: out };
}

module.exports = {
  id: 'anoman', name: 'Anoman', capabilities: ['chat', 'vision'],
  available: () => !!apiKey(), chat, vision, getStats,
  defaultModel: DEFAULT_MODEL, visionModel: VISION_MODEL
};
