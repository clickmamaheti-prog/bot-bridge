// Tool browser: buka halaman web dengan Chromium sungguhan (Playwright),
// ambil judul + isi teks, dan (bila diminta) tangkap screenshot.
// Playwright dimuat malas (lazy) supaya bot tetap jalan bila browser
// belum terpasang — dalam hal itu tool memakai fetch biasa (tanpa
// JavaScript/screenshot).
// Browser Chromium disimpan di cache Playwright standar (~/.cache/
// ms-playwright).
const fs = require('fs');
const os = require('os');
const path = require('path');

let pw = null;
let pwTried = false;

function browsersDir() {
  return process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache', 'ms-playwright');
}

// Cari executable Chromium yang sudah diunduh (prefer chrome lengkap,
// fallback ke headless shell). Mengembalikan path atau null.
function findChromiumExecutable() {
  const dir = browsersDir();
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidates = [
        path.join(dir, entry.name, 'chrome-linux64', 'chrome'),
        path.join(dir, entry.name, 'chrome-linux', 'chrome'),
        path.join(dir, entry.name, 'chrome-headless-shell-linux64', 'chrome-headless-shell')
      ];
      for (const p of candidates) {
        if (fs.existsSync(p)) return p;
      }
    }
  } catch {}
  return null;
}

function getPlaywright() {
  if (pwTried) return pw;
  pwTried = true;
  // Env harus diset SEBELUM require — Playwright membaca path browser
  // saat modul pertama kali dimuat.
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = browsersDir();
  }
  try { pw = require('playwright'); } catch { pw = null; }
  return pw;
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim();
}

async function fetchPageText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [null, ''])[1].trim();
  const text = stripHtml(html).slice(0, 4000);
  return { title, text };
}

module.exports = {
  name: 'open_page',
  description: 'Buka halaman web dengan browser sungguhan (Chromium) dan ambil judul + isi teksnya; bila diminta, tangkap screenshot halaman sebagai gambar. Pakai untuk memeriksa tampilan halaman, membaca situs yang butuh JavaScript, atau mengambil screenshot. Jangan submit form, login, belanja, atau hapus data tanpa persetujuan pengguna.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'URL halaman (harus diawali http:// atau https://)' },
      screenshot: { type: 'boolean', description: 'true = kirim screenshot halaman sebagai gambar' }
    },
    required: ['url']
  },
  timeout: 90000, permission: 'external', provider: null, skill: 'browser-automation',
  handler: async (args, ctx) => {
    const url = String(args.url || '').trim();
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'URL harus diawali http:// atau https://' };
    const playwright = getPlaywright();
    if (!playwright) {
      try {
        const t = await fetchPageText(url);
        return { ok: true, kind: 'text', text: `${t.title}\n${t.text}`, data: { url, title: t.title, mode: 'fetch' } };
      } catch (e) {
        return { ok: false, error: `Gagal membuka halaman: ${e.message} (browser Chromium belum terpasang)` };
      }
    }
    let browser = null;
    try {
      const executablePath = findChromiumExecutable();
      browser = await playwright.chromium.launch({
        executablePath: executablePath || undefined,
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
      });
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(1500);
      const title = await page.title();
      const text = (await page.evaluate(() => (document.body ? document.body.innerText : ''))).slice(0, 4000);
      if (args.screenshot) {
        fs.mkdirSync(ctx.imagesDir, { recursive: true });
        const file = path.join(ctx.imagesDir, `shot-${Date.now()}.png`);
        await page.screenshot({ path: file, fullPage: false });
        return { ok: true, kind: 'image', file, caption: `Screenshot ${url} — ${title}`, provider: 'playwright', data: { url, title } };
      }
      return { ok: true, kind: 'text', text: `${title}\n${text}`, data: { url, title, mode: 'playwright' } };
    } catch (e) {
      return { ok: false, error: `Browser gagal: ${e.message}` };
    } finally {
      if (browser) { try { await browser.close(); } catch {} }
    }
  }
};
