// Provider Cloudflare Workers AI: chat (OpenAI-compatible) + run (REST /ai/run).
// Multi-akun STRICT primary -> fallback (perintah Reza):
//   Account 1 (account-1) = PRIMARY, selalu dicoba dulu.
//   Account 2 (account-2) = FALLBACK, hanya bila account 1 mengembalikan
//   429 (rate limit) atau 402 (kuota/billing habis). BUKAN load balancing,
//   BUKAN round-robin, BUKAN gabung kuota. Kegagalan 400/403/500 TIDAK
//   memicu fallback (itu gagal permanen / masalah input, bukan kuota).
// Key dibaca dari env CF_ACCOUNT_1_ID/TOKEN dan CF_ACCOUNT_2_ID/TOKEN
// (scoped token Workers AI Read+Write). Nilai key tidak pernah dicetak.
// Penggunaan + kegagalan per akun dicatat di stats (getStats) dan console.
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const BASE = 'https://api.cloudflare.com/client/v4';
const DEFAULT_MODEL = process.env.CF_MODEL || '@cf/mistralai/mistral-small-3.1-24b-instruct';

// Registry model Free yang lolos uji (dibangun dari hasil tes 2026-11-24).
// Dipakai untuk validasi + dokumentasi; chat() menerima Model ID apa pun.
let REGISTRY = null;
try {
  REGISTRY = require('./cloudflare-models.json');
} catch { REGISTRY = { models: [] }; }

const stats = {
  account1: { calls: 0, ok: 0, fail: 0, fallbackFrom: 0 },
  account2: { calls: 0, ok: 0, fail: 0, fallbackTo: 0 }
};

function accounts() {
  const list = [];
  const id1 = process.env.CF_ACCOUNT_1_ID || '';
  const tok1 = process.env.CF_ACCOUNT_1_TOKEN || '';
  const id2 = process.env.CF_ACCOUNT_2_ID || '';
  const tok2 = process.env.CF_ACCOUNT_2_TOKEN || '';
  if (id1 && tok1) list.push({ n: 1, label: 'account-1', id: id1, token: tok1 });
  if (id2 && tok2) list.push({ n: 2, label: 'account-2', id: id2, token: tok2 });
  return list;
}
function isQuotaError(err) {
  return err && (err.status === 429 || err.status === 402);
}
function isRetryableStatus(s) { return s === 503 || s === 429; }
function isRetryableError(err) {
  return /503|429|overload|high demand|UNAVAILABLE|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i
    .test(String((err && err.message) || err));
}
function record(account, ok) {
  const s = account.n === 1 ? stats.account1 : stats.account2;
  s.calls++;
  if (ok) s.ok++; else s.fail++;
}
function getStats() {
  return JSON.parse(JSON.stringify(stats));
}
function listModels() {
  return (REGISTRY.models || []).map(m => ({
    id: m.id, task: m.task, free: m.free,
    account1: m.account1, account2: m.account2,
    chat: m.chat, function_calling: m.function_calling
  }));
}

// Satu panggilan chat ke SATU akun (dengan retry 2x untuk 503/429).
async function chatOne(account, { messages, tools, model }) {
  const m = model || DEFAULT_MODEL;
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const body = { model: m, messages };
      if (Array.isArray(tools) && tools.length) body.tools = tools;
      const res = await fetch(`${BASE}/accounts/${account.id}/ai/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${account.token}` },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = (data.errors && data.errors[0] && data.errors[0].message) || data.error?.message || JSON.stringify(data);
        if (isRetryableStatus(res.status) && attempt < 2) { await sleep(attempt * 1000); continue; }
        const e = new Error(msg); e.status = res.status; throw e;
      }
      const msg = data.choices && data.choices[0] && data.choices[0].message;
      if (!msg) throw new Error('Balasan kosong dari server.');
      record(account, true);
      return { content: msg.content || '', tool_calls: msg.tool_calls || null, raw: data, account: account.n };
    } catch (err) {
      lastErr = err;
      if (attempt < 2 && isRetryableError(err)) { await sleep(attempt * 1000); continue; }
      throw err;
    }
  }
  throw lastErr;
}

// chat: messages format OpenAI, tools format OpenAI (opsional).
// Mengembalikan { content, tool_calls } (tool_calls null bila tidak ada).
// Primary account 1; fallback ke account 2 HANYA bila 429/402.
async function chat({ messages, tools, model }) {
  const list = accounts();
  if (!list.length) throw new Error('Cloudflare Workers AI belum dikonfigurasi (CF_ACCOUNT_1_TOKEN).');
  let lastErr;
  for (let i = 0; i < list.length; i++) {
    const account = list[i];
    try {
      const r = await chatOne(account, { messages, tools, model });
      if (i > 0) {
        // Sampai di fallback: catat.
        stats.account1.fallbackFrom++;
        stats.account2.fallbackTo++;
        console.log(`[cloudflare] fallback: account 1 gagal (${lastErr && lastErr.status}), dilayani account 2 (${account.label})`);
      }
      return r;
    } catch (err) {
      lastErr = err;
      record(account, false);
      // Hanya 429/402 yang memicu pindah akun. Error lain = gagal permanen.
      if (!isQuotaError(err)) throw err;
      if (i + 1 >= list.length) throw err;
      console.log(`[cloudflare] account ${account.n} (${account.label}) ${err.status} (kuota/limit), pindah ke account ${list[i + 1].n}`);
    }
  }
  throw lastErr || new Error('Tidak ada akun Cloudflare yang tersedia.');
}

// run: inference generik via REST /ai/run untuk model apa pun (embeddings,
// image, audio, translation, dll). Input = objek JSON (atau {binary, contentType}).
// Mengembalikan hasil mentah (data.result) + akun yang melayani.
async function run({ model, input, binary, contentType }) {
  const list = accounts();
  if (!list.length) throw new Error('Cloudflare Workers AI belum dikonfigurasi (CF_ACCOUNT_1_TOKEN).');
  if (!model) throw new Error('Model ID tidak diberikan.');
  let lastErr;
  for (let i = 0; i < list.length; i++) {
    const account = list[i];
    try {
      const headers = { Authorization: `Bearer ${account.token}` };
      let body;
      if (binary) { headers['Content-Type'] = contentType || 'application/octet-stream'; body = binary; }
      else { headers['Content-Type'] = 'application/json'; body = JSON.stringify(input || {}); }
      const res = await fetch(`${BASE}/accounts/${account.id}/ai/run/${model}`, {
        method: 'POST', headers, body
      });
      const ct = res.headers.get('content-type') || '';
      const buf = Buffer.from(await res.arrayBuffer());
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        if (/json/.test(ct)) { try { const d = JSON.parse(buf.toString('utf8')); msg = (d.errors && d.errors[0] && d.errors[0].message) || msg; } catch {} }
        const e = new Error(msg); e.status = res.status; throw e;
      }
      record(account, true);
      if (i > 0) {
        // Sampai di fallback: catat (sama seperti chat()).
        stats.account1.fallbackFrom++;
        stats.account2.fallbackTo++;
        console.log(`[cloudflare] run fallback: account 1 gagal (${lastErr && lastErr.status}), dilayani account 2 (${account.label})`);
      }
      if (/json/.test(ct)) {
        const data = JSON.parse(buf.toString('utf8'));
        return { result: data.result, raw: data, account: account.n, contentType: ct };
      }
      return { result: buf, raw: null, account: account.n, contentType: ct };
    } catch (err) {
      lastErr = err;
      record(account, false);
      if (!isQuotaError(err)) throw err;
      if (i + 1 >= list.length) throw err;
    }
  }
  throw lastErr || new Error('Tidak ada akun Cloudflare yang tersedia.');
}

module.exports = {
  id: 'cloudflare', name: 'Cloudflare Workers AI', capabilities: ['chat'],
  available: () => accounts().length > 0,
  chat, run, getStats, listModels,
  defaultModel: DEFAULT_MODEL
};
