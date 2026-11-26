// Tool scrape_page: baca isi halaman web dari URL.
// Utama: Firecrawl (bila FIRECRAWL_API_KEY ada). Fallback: fetch biasa + strip HTML.
const firecrawl = require('../providers/firecrawl');

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

module.exports = {
  name: 'scrape_page',
  description: 'Baca isi sebuah halaman web dari URL. Pakai untuk mengambil isi artikel, dokumentasi, atau halaman yang ditemukan lewat web_search. Mengembalikan teks halaman (dipotong bila terlalu panjang).',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'URL halaman yang dibaca' }
    },
    required: ['url']
  },
  timeout: 45000, permission: 'external', provider: 'firecrawl', skill: 'web-research',
  handler: async (args) => {
    const url = String(args.url || '').trim();
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'URL tidak valid (harus http/https).' };
    if (firecrawl.available()) {
      try {
        const r = await firecrawl.scrape({ url });
        const md = (r.markdown || '').slice(0, 8000);
        if (md) return { ok: true, kind: 'text', text: md, data: { url, provider: 'firecrawl' } };
      } catch (e) { /* jatuh ke fallback */ }
    }
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' }
      });
      if (!res.ok) return { ok: false, error: `Gagal membuka halaman: HTTP ${res.status}` };
      const ct = res.headers.get('content-type') || '';
      if (!/text|html|json/.test(ct)) return { ok: false, error: `Tipe konten tidak didukung: ${ct}` };
      const text = await res.text();
      const clean = /json/.test(ct) ? text.slice(0, 8000) : stripHtml(text).slice(0, 8000);
      if (!clean) return { ok: false, error: 'Halaman kosong atau tidak bisa dibaca.' };
      return { ok: true, kind: 'text', text: clean, data: { url, provider: 'fetch' } };
    } catch (e) {
      return { ok: false, error: `Gagal membaca halaman: ${e.message}` };
    }
  }
};
