// Provider Anoman: chat (OpenAI-compatible) via gateway Indonesia (Jakarta).
// Base https://api.anoman.io/v1, model default deepseek-v4-1-flash
// (bisa diubah lewat env ANOMAN_MODEL). Key dibaca dari env ANOMAN_API_KEY.
// Nilai key tidak pernah dicetak. Dukung native tool calling (tools OpenAI).
// Anoman menagih harga list provider (0% markup untuk sebagian besar model);
// respons chat menyertakan usage.cost (USD) — dicatat di stats agar biaya
// per panggilan bisa dilacak. Retry 2x untuk 503/429.
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const BASE = 'https://api.anoman.io/v1';
const DEFAULT_MODEL = process.env.ANOMAN_MODEL || 'deepseek-v4-1-flash';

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

module.exports = {
  id: 'anoman', name: 'Anoman', capabilities: ['chat'],
  available: () => !!apiKey(), chat, getStats,
  defaultModel: DEFAULT_MODEL
};
