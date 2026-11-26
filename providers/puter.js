// Provider Puter: chat via Puter.js (400+ model, termasuk Claude) tanpa API key
// Anthropic dan tanpa langganan Claude Pro/Max. Token dibaca dari env
// PUTER_AUTH_TOKEN, PUTER_AUTH_TOKEN_2, _3, ... (dashboard Puter -> Account
// -> API Token -> Create token; satu token per akun Puter). Nilai token tidak
// pernah dicetak. Model default Claude Sonnet 5.5 (bisa diubah lewat env
// PUTER_MODEL). Dukung native tool calling (tools OpenAI); respons
// dinormalisasi ke bentuk OpenAI (message.content + message.tool_calls).
// Pemakaian ditagih ke akun Puter masing-masing (jatah bulanan gratis +
// starter credit). Bila satu token habis (402) atau invalid (401), provider
// otomatis pindah ke token berikutnya; token yang mati tidak dipakai lagi
// sampai bot restart.
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const DEFAULT_MODEL = process.env.PUTER_MODEL || 'anthropic/claude-sonnet-5-5';

const stats = { calls: 0, ok: 0, fail: 0 };

// Kumpulkan semua token dari env: PUTER_AUTH_TOKEN, PUTER_AUTH_TOKEN_2..5.
function getTokens() {
  const tokens = [];
  const t1 = process.env.PUTER_AUTH_TOKEN || '';
  if (t1) tokens.push(t1);
  for (let i = 2; i <= 5; i++) {
    const t = process.env[`PUTER_AUTH_TOKEN_${i}`] || '';
    if (t) tokens.push(t);
  }
  return tokens;
}

const clients = new Map(); // token -> client Puter
const deadTokens = new Set(); // token 402/401, jangan dipakai lagi

function getClient(token) {
  if (!clients.has(token)) {
    const { init } = require('@heyputer/puter.js/src/init.cjs');
    clients.set(token, init(token));
  }
  return clients.get(token);
}

function isOutOfCredit(err) {
  return /402|insufficient_funds|insufficient credit/i.test(String((err && err.message) || err));
}
function isAuthError(err) {
  return /401|unauthorized|invalid token|invalid auth/i.test(String((err && err.message) || err));
}
function isRetryableError(err) {
  return /429|503|overload|UNAVAILABLE|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i
    .test(String((err && err.message) || err));
}

function getStats() {
  return JSON.parse(JSON.stringify({ ...stats, tokens: getTokens().length, deadTokens: deadTokens.size }));
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((p) => {
      if (typeof p === 'string') return p;
      if (p && typeof p.text === 'string') return p.text;
      return '';
    }).join('');
  }
  return '';
}

// chat: messages format OpenAI, tools format OpenAI (opsional).
// Mengembalikan { content, tool_calls, usage, raw } (tool_calls null bila tidak ada).
// Mencoba tiap token berurutan; token 402/401 langsung dilewati ke token berikut.
async function chat({ messages, tools, model }) {
  const tokens = getTokens().filter((t) => !deadTokens.has(t));
  if (!tokens.length) throw new Error('Puter auth token tidak ada (PUTER_AUTH_TOKEN).');
  const m = model || DEFAULT_MODEL;
  let lastErr;
  for (const token of tokens) {
    const puter = getClient(token);
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const opts = { model: m, normalize: true };
        if (Array.isArray(tools) && tools.length) opts.tools = tools;
        const resp = await puter.ai.chat(messages, opts);
        const msg = resp && resp.message;
        if (!msg) throw new Error('Balasan kosong dari Puter.');
        stats.calls++;
        stats.ok++;
        return {
          content: contentToText(msg.content),
          tool_calls: msg.tool_calls || null,
          usage: resp.usage || null,
          raw: resp
        };
      } catch (err) {
        lastErr = err;
        if (isOutOfCredit(err) || isAuthError(err)) {
          deadTokens.add(token);
          break; // pindah ke token berikutnya
        }
        if (attempt < 3 && isRetryableError(err)) { await sleep(attempt * 1000); continue; }
        break; // error lain, coba token berikutnya
      }
    }
  }
  stats.calls++;
  stats.fail++;
  throw lastErr;
}

// ---- Media: gambar & video lewat Puter (txt2img / txt2vid) ----
// Mengembalikan { buffer, ext, mime } seperti provider gemini/pollinations.
async function srcToMedia(src) {
  if (typeof src !== 'string' || !src) throw new Error('Respons media Puter tidak dikenal.');
  if (src.startsWith('data:')) {
    const m = src.match(/^data:([^;]+);base64,([\s\S]*)$/);
    if (!m) throw new Error('Data URI media tidak valid.');
    const mime = m[1] || 'application/octet-stream';
    const ext = (mime.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '') || 'bin';
    return { buffer: Buffer.from(m[2], 'base64'), ext, mime };
  }
  const res = await fetch(src);
  if (!res.ok) throw new Error('Gagal mengunduh media Puter: ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const mime = res.headers.get('content-type') || 'application/octet-stream';
  const ext = (mime.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '') || 'bin';
  return { buffer: buf, ext, mime };
}

function mediaSrc(result) {
  if (!result) return '';
  if (typeof result === 'string') return result;
  return result.src || String(result);
}

// image: buat gambar baru dari teks. Mengembalikan { buffer, ext, mime }.
async function image({ prompt, width, height, model }) {
  const tokens = getTokens().filter((t) => !deadTokens.has(t));
  if (!tokens.length) throw new Error('Puter auth token tidak ada (PUTER_AUTH_TOKEN).');
  let lastErr;
  for (const token of tokens) {
    const puter = getClient(token);
    try {
      const opts = { prompt };
      if (model) opts.model = model;
      if (width) opts.width = width;
      if (height) opts.height = height;
      const img = await puter.ai.txt2img(opts);
      return await srcToMedia(mediaSrc(img));
    } catch (err) {
      lastErr = err;
      if (isOutOfCredit(err) || isAuthError(err)) { deadTokens.add(token); continue; }
    }
  }
  throw lastErr;
}

// editImage: edit gambar dari file + instruksi teks (img2img).
// Mengembalikan { buffer, ext, mime } seperti image().
async function editImage({ imagePath, prompt, width, height, model }) {
  const fs = require('fs');
  if (!imagePath || !fs.existsSync(imagePath)) throw new Error('File gambar tidak ditemukan: ' + (imagePath || ''));
  const tokens = getTokens().filter((t) => !deadTokens.has(t));
  if (!tokens.length) throw new Error('Puter auth token tidak ada (PUTER_AUTH_TOKEN).');
  const ext = (imagePath.split('.').pop() || 'jpg').toLowerCase();
  const mimeType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  const dataUri = `data:${mimeType};base64,` + fs.readFileSync(imagePath).toString('base64');
  let lastErr;
  for (const token of tokens) {
    const puter = getClient(token);
    try {
      const opts = { prompt, input_image: dataUri };
      if (model) opts.model = model;
      if (width) opts.width = width;
      if (height) opts.height = height;
      const img = await puter.ai.txt2img(opts);
      return await srcToMedia(mediaSrc(img));
    } catch (err) {
      lastErr = err;
      if (isOutOfCredit(err) || isAuthError(err)) { deadTokens.add(token); continue; }
    }
  }
  throw lastErr;
}

// video: buat video pendek dari teks. Mengembalikan { buffer, ext, mime }.
async function video({ prompt, model }) {
  const tokens = getTokens().filter((t) => !deadTokens.has(t));
  if (!tokens.length) throw new Error('Puter auth token tidak ada (PUTER_AUTH_TOKEN).');
  let lastErr;
  for (const token of tokens) {
    const puter = getClient(token);
    try {
      const opts = { prompt };
      if (model) opts.model = model;
      const vid = await puter.ai.txt2vid(opts);
      return await srcToMedia(mediaSrc(vid));
    } catch (err) {
      lastErr = err;
      if (isOutOfCredit(err) || isAuthError(err)) { deadTokens.add(token); continue; }
    }
  }
  throw lastErr;
}

module.exports = {
  id: 'puter', name: 'Puter', capabilities: ['chat', 'image', 'video'],
  available: () => getTokens().length > 0, chat, image, editImage, video, getStats,
  defaultModel: DEFAULT_MODEL
};
