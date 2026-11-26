// Provider Exa: pencarian web semantik. Butuh EXA_API_KEY.
// Docs: POST https://api.exa.ai/search, header x-api-key.
function apiKey() { return process.env.EXA_API_KEY || ''; }

async function search({ query, numResults = 5 }) {
  const key = apiKey();
  if (!key) throw new Error('Exa API key tidak ada (EXA_API_KEY).');
  const res = await fetch('https://api.exa.ai/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key },
    body: JSON.stringify({ query, numResults, type: 'auto', contents: { text: true } })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error?.message || JSON.stringify(data)); e.status = res.status; throw e;
  }
  return {
    results: (data.results || []).map(r => ({
      title: r.title || '',
      url: r.url || '',
      text: (r.text || '').slice(0, 2000),
      score: r.score
    }))
  };
}

module.exports = {
  id: 'exa', name: 'Exa', capabilities: ['search'],
  available: () => !!apiKey(), search
};
