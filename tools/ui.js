// Tool ui_search: cari panduan desain UI/UX dari skill ui-ux-pro-max.
// Menjalankan mesin pencari BM25 skill itu (scripts/search.py) atas data
// lokalnya: 79 style, 192 palet produk, 74 font pairing, 119 guideline UX,
// 105 ikon, 17 preset GSAP, 25 tipe chart, 22 stack.
// Dipakai saat mendesain, membangun, mereview, atau memperbaiki antarmuka:
// pilih style, warna, tipografi, layout, aksesibilitas, animasi, dsb.
// Mengembalikan hasil pencarian sebagai teks (bukan file).
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const SKILL_DIR = path.join(__dirname, '..', 'skills', 'ui-ux-pro-max');
const SCRIPT = path.join(SKILL_DIR, 'scripts', 'search.py');

// Guard: build_landing_page WAJIB didahului ui_search (CLI skill ui-ux-pro-max)
// di chat yang sama, dan tema Kopi Senja DILARANG (sudah ada sebagai situs).
// Disimpan per chat (ctx.jid) supaya tidak bocor antar user.
const uiSearchByChat = new Map();
function markUiSearch(ctx) {
  const key = (ctx && ctx.jid) || 'default';
  uiSearchByChat.set(key, true);
}
function uiSearchDone(ctx) {
  const key = (ctx && ctx.jid) || 'default';
  return uiSearchByChat.get(key) === true;
}
function resetUiSearch(ctx) {
  const key = (ctx && ctx.jid) || 'default';
  uiSearchByChat.delete(key);
}

const ui_search = {
  name: 'ui_search',
  description: 'Cari panduan desain UI/UX dari skill ui-ux-pro-max (style, warna/palet, tipografi/font, guideline UX, ikon, animasi GSAP, chart, stack). Pakai saat mendesain, membangun, mereview, atau memperbaiki antarmuka: sebelum memilih style, warna, font, layout, atau sebelum menilai desain. Beri query yang jelas, mis. "dark dashboard", "landing page fintech", "font pairing elegan", "aksesibilitas form". Mengembalikan hasil pencarian sebagai teks.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Kata kunci pencarian desain, mis. "dark dashboard", "landing page", "button aksesibel"' },
      domain: { type: 'string', description: 'Domain data: style, color, chart, landing, product, ux, typography, google-fonts, icons, gsap, react, web (opsional, kosongkan bila tidak yakin)' },
      stack: { type: 'string', description: 'Stack teknologi: react, nextjs, vue, svelte, astro, swiftui, react-native, flutter, nuxtjs, nuxt-ui, html-tailwind, shadcn, jetpack-compose, threejs, angular, laravel (opsional)' },
      max_results: { type: 'number', description: 'Jumlah hasil (default 3, maks 10)' }
    },
    required: ['query']
  },
  timeout: 60000, permission: 'local', provider: 'local', skill: 'ui-ux-pro-max',
  handler: async (args, ctx) => {
    const query = String(args.query || '').trim();
    if (query.length < 2) return { ok: false, error: 'Query pencarian terlalu pendek.' };
    const maxResults = Math.min(10, Math.max(1, Number(args.max_results) || 3));
    const cmdArgs = [SCRIPT, query, '--max-results', String(maxResults)];
    if (args.domain) cmdArgs.push('--domain', String(args.domain));
    if (args.stack) cmdArgs.push('--stack', String(args.stack));
    const out = await new Promise((resolve) => {
      execFile('python3', cmdArgs, { cwd: path.join(SKILL_DIR, 'scripts'), timeout: 50000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) return resolve({ ok: false, error: (stderr || err.message || 'search.py gagal').slice(0, 500) });
        resolve({ ok: true, text: String(stdout || '').slice(0, 12000) });
      });
    });
    if (!out.ok) return out;
    if (!out.text || !out.text.trim()) return { ok: false, error: 'Tidak ada hasil untuk query itu.' };
    markUiSearch(ctx);
    return { ok: true, kind: 'text', text: out.text };
  }
};

const build_landing_page = {
  name: 'build_landing_page',
  description: 'Buat landing page HTML dan kirim file + link review-nya. WAJIB: panggil ui_search DULU (menjalankan CLI skill ui-ux-pro-max, scripts/search.py) untuk mendapatkan gaya, palet warna, dan tipografi, lalu tulis HTML berdasarkan hasilnya. DILARANG menulis HTML sebelum ui_search dipanggil (tool ini menolak bila belum). DILARANG memakai tema Kopi Senja (sudah ada sebagai situs); pilih tema lain sesuai permintaan user. Kalau user tidak menyebut tema, tanyakan dulu; kalau maksa langsung dibuat, pakai contoh netral (toko baju, jasa digital, travel), BUKAN kopi. HTML lengkap SATU file, CSS inline di <style>, tanpa file eksternal. Tool ini menyimpan file, membuat link review publik di domain bot, dan mengembalikan file + URL — delivery mengirim KEDUANYA (dokumen WA + link review).',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Nama file tanpa spasi/ekstensi, mis. "landing-kopi-senja", "contoh-toko-baju"' },
      title: { type: 'string', description: 'Judul halaman untuk caption, mis. "Landing Page Kopi Senja"' },
      html: { type: 'string', description: 'Kode HTML LENGKAP satu file (<!DOCTYPE html> sampai </html>), CSS inline di <style>. Wajib lengkap, jangan dipotong.' }
    },
    required: ['name', 'html']
  },
  timeout: 60000, permission: 'external', provider: 'local', skill: 'ui-ux-pro-max',
  handler: async (args, ctx) => {
    // Guard (perintah bos): wajib ui_search dulu di chat ini, dan tema Kopi Senja dilarang.
    if (!uiSearchDone(ctx)) {
      return { ok: false, error: 'DITOLAK: panggil ui_search dulu (CLI skill ui-ux-pro-max) sebelum build_landing_page. Cari panduan desain sesuai brief, baru tulis HTML.' };
    }
    const haystack = `${args.name || ''} ${args.title || ''} ${args.html || ''}`;
    if (/kopi\s*senja/i.test(haystack)) {
      return { ok: false, error: 'DITOLAK: tema Kopi Senja sudah ada sebagai situs. Pilih tema lain sesuai permintaan user.' };
    }
    const name = String(args.name || 'landing-page').replace(/[^a-zA-Z0-9._-]/g, '-').replace(/\.html?$/i, '') || 'landing-page';
    const html = String(args.html || '');
    if (html.length < 100) return { ok: false, error: 'HTML terlalu pendek, kirim kode HTML lengkap.' };
    if (!/<!DOCTYPE html/i.test(html) || !/<\/html>/i.test(html)) return { ok: false, error: 'HTML tidak lengkap (butuh <!DOCTYPE html> sampai </html>).' };
    fs.mkdirSync(ctx.filesDir, { recursive: true });
    const file = path.join(ctx.filesDir, `${name}.html`);
    fs.writeFileSync(file, html, 'utf8');
    let url = null;
    if (ctx.publishFile) {
      const pub = await ctx.publishFile(file);
      if (pub.ok) url = pub.url;
    }
    const title = String(args.title || name).trim();
    resetUiSearch(ctx);
    return {
      ok: true, kind: 'page', file, url,
      caption: `Nih, ${title} sudah jadi.`,
      text: url ? `Nih, ${title} sudah jadi.\n\nBuka buat review di browser HP:\n${url}\n\nFile HTML-nya juga gua kirim sebagai dokumen di atas, tinggal unduh bila mau diedit.` : `Nih, ${title} sudah jadi. File HTML-nya gua kirim sebagai dokumen di atas.`
    };
  }
};

module.exports = { ui_search, build_landing_page };
