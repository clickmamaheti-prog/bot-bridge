// Tes fokus: Exa (web_search) + Firecrawl (scrape_page) setelah key dipasang.
// Jalankan di container: node test-keys.js (dari folder bot).
// Key dibaca dari .env bot (tidak pernah dicetak).
const fs = require('fs');
const path = require('path');

const BOT_DIR = 'folder bot';
for (const line of fs.readFileSync(path.join(BOT_DIR, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z_]+)="([^"]*)"$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}

const exa = require('./providers/exa');
const firecrawl = require('./providers/firecrawl');
const searchTool = require('./tools/search');
const scrapeTool = require('./tools/scrape');

async function main() {
  console.log('=== TES EXA + FIRECRAWL ===');
  console.log('exa.available():', exa.available());
  console.log('firecrawl.available():', firecrawl.available());

  // 1. Exa search langsung (provider).
  try {
    const r = await exa.search({ query: 'Jakarta', numResults: 3 });
    console.log('[PASS] exa-search —', r.results.length, 'hasil; pertama:', (r.results[0] || {}).title, '|', (r.results[0] || {}).url);
  } catch (e) {
    console.log('[FAIL] exa-search —', e.message.slice(0, 300));
  }

  // 2. Firecrawl scrape langsung (provider).
  try {
    const r = await firecrawl.scrape({ url: 'https://example.com' });
    console.log('[PASS] firecrawl-scrape —', (r.markdown || r.text || '').length, 'chars; isi:', (r.markdown || r.text || '').slice(0, 120).replace(/\n/g, ' '));
  } catch (e) {
    console.log('[FAIL] firecrawl-scrape —', e.message.slice(0, 300));
  }

  // 3. Tool web_search (harus memakai Exa sekarang).
  try {
    const r = await searchTool.handler({ query: 'Jakarta' }, {});
    console.log(r.ok ? '[PASS] tool-web_search —' : '[FAIL] tool-web_search —', r.ok ? `provider=${r.data && r.data.provider}, ${(r.data && r.data.results || []).length} hasil` : r.error);
  } catch (e) {
    console.log('[FAIL] tool-web_search —', e.message.slice(0, 300));
  }

  // 4. Tool scrape_page (harus memakai Firecrawl sekarang).
  try {
    const r = await scrapeTool.handler({ url: 'https://example.com' }, {});
    console.log(r.ok ? '[PASS] tool-scrape_page —' : '[FAIL] tool-scrape_page —', r.ok ? `provider=${r.data && r.data.provider}, ${(r.text || '').length} chars` : r.error);
  } catch (e) {
    console.log('[FAIL] tool-scrape_page —', e.message.slice(0, 300));
  }
  console.log('=== SELESAI ===');
}

main().catch(e => { console.error('HARNESS ERROR:', e.message); process.exit(1); });
