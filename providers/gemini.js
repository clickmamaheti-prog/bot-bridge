// Provider Gemini: chat (OpenAI-compatible) + image (native generateContent).
// Key dibaca dari env API_KEY. Nilai key tidak pernah dicetak.
const fs = require('fs');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const BASE = 'https://generativelanguage.googleapis.com';
const OPENAI_BASE = process.env.API_BASE_URL || `${BASE}/v1beta/openai`;
const MODEL = process.env.MODEL || 'gemini-3.5-flash-lite';
const IMAGE_MODEL = process.env.IMAGE_MODEL || 'gemini-2.5-flash-image';
const VISION_MODEL = process.env.GEMINI_VISION_MODEL || MODEL;

function apiKey() { return process.env.API_KEY || ''; }
function isRetryableStatus(s) { return s === 503 || s === 429; }
function isRetryableError(err) {
  return /503|429|overload|high demand|UNAVAILABLE|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i
    .test(String((err && err.message) || err));
}

// chat: messages format OpenAI, tools format OpenAI (opsional).
// Mengembalikan { content, tool_calls } (tool_calls null bila tidak ada).
async function chat({ messages, tools, model }) {
  const key = apiKey();
  if (!key) throw new Error('Gemini API key tidak ada (API_KEY).');
  const m = model || MODEL;
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const body = { model: m, messages };
      if (Array.isArray(tools) && tools.length) body.tools = tools;
      const res = await fetch(`${OPENAI_BASE}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error?.message || JSON.stringify(data);
        if (isRetryableStatus(res.status) && attempt < 3) { await sleep(attempt * 1000); continue; }
        const e = new Error(msg); e.status = res.status; throw e;
      }
      const msg = data.choices && data.choices[0] && data.choices[0].message;
      if (!msg) throw new Error('Balasan kosong dari server.');
      return { content: msg.content || '', tool_calls: msg.tool_calls || null, raw: data };
    } catch (err) {
      lastErr = err;
      if (attempt < 3 && isRetryableError(err)) { await sleep(attempt * 1000); continue; }
      throw err;
    }
  }
  throw lastErr;
}

// image: generateContent native. Mengembalikan { buffer, ext, mime }.
async function image({ prompt, model }) {
  const key = apiKey();
  if (!key) throw new Error('Gemini API key tidak ada (API_KEY).');
  const m = model || IMAGE_MODEL;
  const url = `${BASE}/v1beta/models/${m}:generateContent`;
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ['TEXT', 'IMAGE'] }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error?.message || JSON.stringify(data);
        if (isRetryableStatus(res.status) && attempt < 2) { await sleep(2000); continue; }
        const e = new Error(msg); e.status = res.status; throw e;
      }
      const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
      const img = parts.find(p => p.inlineData && p.inlineData.data);
      if (!img) throw new Error('Model tidak mengembalikan gambar.');
      const buf = Buffer.from(img.inlineData.data, 'base64');
      const ext = ((img.inlineData.mimeType || 'image/png').split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') || 'png';
      return { buffer: buf, ext, mime: img.inlineData.mimeType || 'image/png' };
    } catch (err) {
      lastErr = err;
      if (attempt < 2 && isRetryableError(err)) { await sleep(2000); continue; }
      throw err;
    }
  }
  throw lastErr;
}

// editImage: edit gambar dari file + instruksi teks (gemini-2.5-flash-image).
// Mengembalikan { buffer, ext, mime } seperti image().
// Format request terverifikasi diterima server (saat kuota 0 balik 429, bukan 400).
async function editImage({ imagePath, prompt, model }) {
  const key = apiKey();
  if (!key) throw new Error('Gemini API key tidak ada (API_KEY).');
  if (!imagePath || !fs.existsSync(imagePath)) throw new Error('File gambar tidak ditemukan: ' + (imagePath || ''));
  const p = String(prompt || '').trim();
  if (p.length < 3) throw new Error('Instruksi edit terlalu pendek.');
  const m = model || IMAGE_MODEL;
  const url = `${BASE}/v1beta/models/${m}:generateContent`;
  const ext = (imagePath.split('.').pop() || 'jpg').toLowerCase();
  const mimeType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  const data64 = fs.readFileSync(imagePath).toString('base64');
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: p }, { inlineData: { mimeType, data: data64 } }] }],
          generationConfig: { responseModalities: ['TEXT', 'IMAGE'] }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error?.message || JSON.stringify(data);
        if (isRetryableStatus(res.status) && attempt < 2) { await sleep(2000); continue; }
        const e = new Error(msg); e.status = res.status; throw e;
      }
      const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
      const img = parts.find(x => x.inlineData && x.inlineData.data);
      if (!img) throw new Error('Model tidak mengembalikan gambar hasil edit.');
      const buf = Buffer.from(img.inlineData.data, 'base64');
      const outExt = ((img.inlineData.mimeType || 'image/png').split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') || 'png';
      return { buffer: buf, ext: outExt, mime: img.inlineData.mimeType || 'image/png' };
    } catch (err) {
      lastErr = err;
      if (attempt < 2 && isRetryableError(err)) { await sleep(2000); continue; }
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
  if (!out) throw new Error('Gemini vision tidak mengembalikan deskripsi.');
  return { text: out };
}

module.exports = {
  id: 'gemini', name: 'Gemini', capabilities: ['chat', 'image', 'vision'],
  available: () => !!apiKey(), chat, image, editImage, vision
};
