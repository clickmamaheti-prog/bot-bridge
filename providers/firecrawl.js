// Provider Firecrawl: scraping/crawling halaman web. Butuh FIRECRAWL_API_KEY.
// Docs: POST https://api.firecrawl.dev/v1/scrape, header Authorization: Bearer <key>.
function apiKey() { return process.env.FIRECRAWL_API_KEY || ''; }

async function scrape({ url, formats }) {
  const key = apiKey();
  if (!key) throw new Error('Firecrawl API key tidak ada (FIRECRAWL_API_KEY).');
  const res = await fetch('https://api.firecrawl.dev/v1/scrape', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
    body: JSON.stringify({ url, formats: formats || ['markdown'] })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error?.message || JSON.stringify(data)); e.status = res.status; throw e;
  }
  const d = data.data || {};
  return { markdown: d.markdown || '', metadata: d.metadata || {}, url };
}

module.exports = {
  id: 'firecrawl', name: 'Firecrawl', capabilities: ['scrape'],
  available: () => !!apiKey(), scrape
};
