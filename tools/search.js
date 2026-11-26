// Tool web_search: cari informasi di web.
// Utama: Exa (bila EXA_API_KEY ada). Fallback: DuckDuckGo Instant Answer API
// (tanpa key; mengembalikan abstrak + topik terkait).
// Catatan: scraping HTML DuckDuckGo/Bing diblokir dari VPS ini (halaman
// bot-check / hasil tidak relevan), jadi tidak dipakai sebagai fallback.
const exa = require('../providers/exa');

async function ddgInstantAnswer(query) {
  const url = 'https://api.duckduckgo.com/?q=' + encodeURIComponent(query)
    + '&format=json&no_html=1&skip_disambig=1';
  const res = await fetch(url, { headers: { 'User-Agent': 'BotBridge-WA-Bot/1.0' } });
  if (!res.ok) throw new Error(`DuckDuckGo gagal: HTTP ${res.status}`);
  const d = await res.json();
  const results = [];
  if (d.AbstractText) {
    results.push({ title: d.Heading || query, url: d.AbstractURL || '', text: d.AbstractText });
  }
  for (const t of (d.RelatedTopics || [])) {
    if (results.length >= 5) break;
    if (t && t.Text && t.FirstURL) {
      results.push({ title: t.Text.slice(0, 80), url: t.FirstURL, text: t.Text });
    } else if (t && Array.isArray(t.Topics)) {
      for (const s of t.Topics) {
        if (results.length >= 5) break;
        if (s.Text && s.FirstURL) results.push({ title: s.Text.slice(0, 80), url: s.FirstURL, text: s.Text });
      }
    }
  }
  return { results };
}

function formatResults(results) {
  if (!results.length) return 'Tidak ada hasil.';
  return results.map((r, i) =>
    `${i + 1}. ${r.title}\n   ${r.url}${r.text ? '\n   ' + r.text.slice(0, 300) : ''}`).join('\n');
}

module.exports = {
  name: 'web_search',
  description: 'Cari informasi terbaru di web. Pakai untuk pertanyaan tentang hal yang terjadi setelah pengetahuan model, berita, harga, dokumentasi, atau apa pun yang butuh sumber eksternal. Mengembalikan daftar hasil dengan judul, URL, dan cuplikan.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Kata kunci pencarian' },
      num_results: { type: 'number', description: 'Jumlah hasil (default 5)' }
    },
    required: ['query']
  },
  timeout: 30000, permission: 'external', provider: 'exa', skill: 'web-research',
  handler: async (args) => {
    const query = String(args.query || '').trim();
    if (!query) return { ok: false, error: 'Query pencarian kosong.' };
    const n = Math.min(Math.max(parseInt(args.num_results, 10) || 5, 1), 10);
    if (exa.available()) {
      try {
        const r = await exa.search({ query, numResults: n });
        return { ok: true, kind: 'text', text: formatResults(r.results), data: { results: r.results, provider: 'exa' } };
      } catch (e) { /* jatuh ke fallback */ }
    }
    try {
      const r = await ddgInstantAnswer(query);
      if (!r.results.length) return { ok: false, error: 'Pencarian tidak menemukan hasil.' };
      return { ok: true, kind: 'text', text: formatResults(r.results.slice(0, n)), data: { results: r.results, provider: 'duckduckgo-ia' } };
    } catch (e) {
      return { ok: false, error: `Pencarian gagal: ${e.message}` };
    }
  }
};
