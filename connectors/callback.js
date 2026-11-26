// OAuth callback server — menerima redirect Facebook setelah user memberi izin.
// Berjalan di proses bot yang sama (Node built-in `http`, tanpa dependensi baru),
// hanya di 127.0.0.1 (tidak bisa diakses langsung dari luar; dijangkau lewat
// nginx proxy /oauth/ -> 127.0.0.1:18086). Setelah code ditukar menjadi token,
// browser menampilkan halaman sukses dan bot mengirim konfirmasi WhatsApp ke owner.
// Tidak ada token yang masuk log atau halaman.
const http = require('http');
const { getDefaultRegistry } = require('./index');

const DEFAULT_PORT = 18086;

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function htmlPage({ title, heading, body }) {
  return '<!DOCTYPE html><html lang="id"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<title>${escapeHtml(title)}</title>`
    + '<style>body{font-family:system-ui,sans-serif;max-width:560px;margin:48px auto;padding:0 20px;color:#111}h1{font-size:22px}.ok{color:#0a7d2c}.err{color:#b00020}.muted{color:#555;font-size:14px}</style>'
    + `</head><body><h1>${escapeHtml(heading)}</h1>${body}</body></html>`;
}

// Handler callback Facebook: tukar code -> token, verifikasi identitas,
// tampilkan halaman sukses/gagal. Mengembalikan { ok, ownerJid, userName }.
// Dipisah dari server HTTP supaya bisa dites tanpa socket.
async function handleFacebookCallback({ code, state, error, errorDescription }) {
  const reg = getDefaultRegistry();
  const c = reg.get('facebook');
  if (!c) return { ok: false, kind: 'error', error: 'Connector Facebook tidak ditemukan.' };
  if (error) {
    return {
      ok: false, kind: 'error',
      error: `Facebook menolak otorisasi${errorDescription ? ': ' + errorDescription : ''}.`
    };
  }
  if (!code) return { ok: false, kind: 'info', error: '' };
  const r = await c.completeOAuth(code, state);
  if (!r.ok) return { ok: false, kind: 'error', error: r.error || 'Gagal menyelesaikan linking.' };
  return {
    ok: true, kind: 'success',
    ownerJid: r.ownerJid || null,
    userName: (r.data && r.data.user_name) || '',
    userId: (r.data && r.data.user_id) || ''
  };
}

function startCallbackServer({ port, onConnected } = {}) {
  const p = parseInt(port || process.env.OAUTH_CALLBACK_PORT || DEFAULT_PORT, 10) || DEFAULT_PORT;
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = u.pathname;
      // Health check.
      if (pathname === '/oauth/health' || pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('OK\n');
        return;
      }
      // Halaman info (root / oauth root).
      if (pathname === '/' || pathname === '/oauth' || pathname === '/oauth/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(htmlPage({
          title: 'Bot Bridge — OAuth',
          heading: 'Bot Bridge — OAuth',
          body: '<p class="muted">Endpoint callback OAuth untuk menghubungkan akun. Minta link dari bot WhatsApp untuk memulai.</p>'
        }));
        return;
      }
      // Callback Facebook.
      if (pathname === '/oauth/facebook/callback' || pathname === '/facebook/callback') {
        const r = await handleFacebookCallback({
          code: u.searchParams.get('code') || '',
          state: u.searchParams.get('state') || '',
          error: u.searchParams.get('error') || '',
          errorDescription: u.searchParams.get('error_description') || ''
        });
        if (r.kind === 'info') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(htmlPage({
            title: 'Bot Bridge — OAuth',
            heading: 'Bot Bridge — OAuth',
            body: '<p>Ini endpoint callback OAuth Facebook. Buka link dari bot WhatsApp untuk menghubungkan akun.</p>'
          }));
          return;
        }
        if (!r.ok) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(htmlPage({
            title: 'Gagal menghubungkan',
            heading: 'Gagal menghubungkan akun Facebook',
            body: `<p class="err">${escapeHtml(r.error)}</p><p>Silakan kembali ke WhatsApp dan minta link baru dengan "Hubungkan akun Facebook gua."</p>`
          }));
          return;
        }
        // Sukses: halaman sukses + notifikasi WhatsApp ke owner.
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(htmlPage({
          title: 'Akun terhubung',
          heading: 'Akun Facebook berhasil terhubung',
          body: `<p class="ok">Akun <b>${escapeHtml(r.userName || 'Facebook')}</b> sudah terhubung ke Bot Bridge.</p><p class="muted">Kamu bisa menutup halaman ini dan kembali ke WhatsApp. Bot akan mengonfirmasi di sana.</p>`
        }));
        if (typeof onConnected === 'function' && r.ownerJid) {
          try {
            await onConnected({ ownerJid: r.ownerJid, userName: r.userName, userId: r.userId });
          } catch (e) {
            console.error('[oauth] gagal kirim konfirmasi WA:', e.message);
          }
        }
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found\n');
    } catch (e) {
      console.error('[oauth] callback error:', e.message);
      try {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(htmlPage({
          title: 'Error',
          heading: 'Terjadi kesalahan',
          body: '<p class="err">Terjadi kesalahan saat memproses callback. Silakan coba lagi dari WhatsApp.</p>'
        }));
      } catch {}
    }
  });
  return new Promise((resolve) => {
    server.once('error', (e) => {
      console.error(`[oauth] callback server gagal start di port ${p}: ${e.message}`);
      resolve(null);
    });
    server.listen(p, '127.0.0.1', () => {
      console.log(`[oauth] callback server jalan di 127.0.0.1:${p}`);
      resolve(server);
    });
  });
}

module.exports = { startCallbackServer, handleFacebookCallback, htmlPage, escapeHtml, DEFAULT_PORT };
