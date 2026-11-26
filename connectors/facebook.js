// Connector Facebook — Graph API v21.0 + OAuth 2.0 resmi.
// Mekanisme setara facebook-cli pada MuseAI-Skills (connect-url,
// status via /me, disconnect/revoke), diimplementasikan langsung terhadap
// Graph API karena bot di VPS tidak punya connector platform Muse.
// READ-ONLY untuk konten (v1): tidak ada posting/komentar/reaksi/Marketplace.
// App credentials (FACEBOOK_APP_ID + FACEBOOK_APP_SECRET) HANYA dibaca dari
// konfigurasi server-side (.env, dikelola administrator). User TIDAK PERNAH
// diminta membuat Meta app, mencari App ID/Secret, atau mengisi konfigurasi.
// Alur linking (platform-managed): bot kirim authorization URL -> user
// menyelesaikan otorisasi di browser/HP-nya -> Facebook mengarahkan ke
// callback server bot (/oauth/facebook/callback) -> bot menukar code menjadi
// token long-lived secara otomatis -> verifikasi identitas -> bot mengirim
// konfirmasi WhatsApp. Tidak ada code yang ditempelkan manual (kecuali
// fallback bila callback gagal).
const crypto = require('crypto');
const store = require('./store');

const GRAPH_VERSION = 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const OAUTH_DIALOG = `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`;
const DEFAULT_REDIRECT_URI = 'https://your-domain.example/oauth/facebook/callback';
const SCOPES = ['public_profile', 'user_posts'];

function createFacebookConnector({ baseDir }) {
  // Baca env secara lazy (tiap panggilan) supaya perubahan env setelah
  // startup (mis. key baru ditambahkan) langsung terbaca tanpa restart modul.
  function cfg() {
    return {
      appId: (process.env.FACEBOOK_APP_ID || '').trim(),
      appSecret: (process.env.FACEBOOK_APP_SECRET || '').trim(),
      redirectUri: (process.env.FACEBOOK_REDIRECT_URI || DEFAULT_REDIRECT_URI).trim()
    };
  }

  function configured() {
    const { appId, appSecret } = cfg();
    return !!(appId && appSecret);
  }

  // Pesan untuk USER bila aplikasi platform belum dikonfigurasi.
  // JANGAN meminta user membuat Meta app / mencari App ID-Secret / mengisi
  // konfigurasi. Setup aplikasi platform adalah tugas SATU KALI administrator,
  // bukan user.
  function setupInstructions() {
    return [
      'Akun Facebook belum bisa dihubungkan.',
      'Aplikasi platform Facebook perlu dikonfigurasi satu kali oleh administrator.',
      'Minta administrator (Vector) mengaktifkan Facebook, lalu bilang',
      '"Hubungkan akun Facebook gua." lagi.'
    ].join('\n');
  }

  // Langkah setup untuk ADMINISTRATOR (bukan user). Dipakai Vector saat
  // mengaktifkan Facebook satu kali; tidak pernah dikirim ke user.
  function adminSetupInstructions() {
    const { redirectUri } = cfg();
    return [
      'Setup aplikasi platform Facebook (SATU KALI, oleh administrator):',
      '1. Buat SATU Meta developer app di developers.facebook.com (tipe Consumer/Business), dapatkan App ID + App Secret.',
      '2. Di app: tambah produk "Facebook Login"; isi Valid OAuth Redirect URI dengan:',
      `   ${redirectUri}`,
      '3. Aktifkan permission public_profile + user_posts (mode development cukup untuk akun sendiri).',
      '4. Tambahkan FACEBOOK_APP_ID dan FACEBOOK_APP_SECRET ke .env bot (server-side, mode 600) lalu restart bot.',
      '5. Setelah itu user cukup bilang "Hubungkan akun Facebook gua." — bot mengirim link, user otorisasi di browser, callback otomatis menyelesaikan linking.'
    ].join('\n');
  }

  // Panggilan Graph API terautentikasi (GET). Melempar Error ramah bila gagal.
  async function graphGet(path, params, token) {
    const qs = new URLSearchParams({ ...(params || {}), access_token: token });
    let res;
    try {
      res = await fetch(`${GRAPH_BASE}${path}?${qs.toString()}`, {
        headers: { 'User-Agent': 'BotBridge-WA-Bot/1.0' }
      });
    } catch (e) {
      throw new Error(`Tidak bisa menghubungi Facebook: ${e.message}`);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = data.error || {};
      throw new Error(err.message || `Facebook HTTP ${res.status}`);
    }
    return data;
  }

  // Buat URL otorisasi + simpan sesi pending (state CSRF + JID owner untuk
  // notifikasi konfirmasi otomatis setelah callback selesai).
  function connectUrl(ownerJid) {
    if (!configured()) return { ok: false, configured: false, text: setupInstructions() };
    const { appId, redirectUri } = cfg();
    const state = crypto.randomBytes(16).toString('hex');
    store.save(baseDir, 'facebook-pending', {
      state,
      ownerJid: ownerJid ? String(ownerJid) : '',
      created_at: new Date().toISOString()
    });
    const url = `${OAUTH_DIALOG}?client_id=${encodeURIComponent(appId)}`
      + `&redirect_uri=${encodeURIComponent(redirectUri)}`
      + `&state=${state}`
      + `&scope=${encodeURIComponent(SCOPES.join(','))}`;
    return {
      ok: true,
      configured: true,
      url,
      text: [
        'Untuk menghubungkan akun Facebook, buka link ini di browser/HP:',
        url,
        '',
        'Login ke Facebook lalu beri izin. Setelah berhasil, browser akan',
        'menampilkan status akun berhasil terhubung, dan gua akan mengonfirmasi',
        'di sini secara otomatis. Tidak perlu menyalin apa pun.'
      ].join('\n')
    };
  }

  // Ambil code (+ state bila ada) dari input user: URL lengkap atau code mentah.
  function parseCodeInput(input) {
    const t = String(input || '').trim();
    if (!t) return { code: '', state: '' };
    const urlMatch = t.match(/https?:\/\/[^\s]+/);
    if (urlMatch) {
      try {
        const u = new URL(urlMatch[0]);
        return { code: u.searchParams.get('code') || '', state: u.searchParams.get('state') || '' };
      } catch {
        return { code: '', state: '' };
      }
    }
    // Code mentah (tanpa karakter aneh).
    if (/^[A-Za-z0-9_-]{10,}$/.test(t)) return { code: t, state: '' };
    return { code: '', state: '' };
  }

  // Inti penukaran code -> token long-lived + verifikasi identitas.
  // Dipakai jalur callback otomatis (completeOAuth) dan fallback manual
  // (exchangeCode). Mengembalikan ownerJid dari sesi pending supaya callback
  // bisa mengirim konfirmasi WhatsApp.
  async function doExchange(code, state) {
    const { appId, appSecret, redirectUri } = cfg();
    const pending = store.load(baseDir, 'facebook-pending');
    if (state && pending && pending.state && state !== pending.state) {
      return { ok: false, error: 'State tidak cocok (kemungkinan tautan dari sesi lain). Minta link baru dengan "Hubungkan akun Facebook gua." lalu ulangi.' };
    }
    const ownerJid = (pending && pending.ownerJid) || '';
    // Tukar code -> short-lived token.
    let short;
    try {
      const qs = new URLSearchParams({
        client_id: appId, redirect_uri: redirectUri,
        client_secret: appSecret, code
      });
      const res = await fetch(`${GRAPH_BASE}/oauth/access_token?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data.error && data.error.message) || `HTTP ${res.status}`);
      short = data;
    } catch (e) {
      return { ok: false, error: `Gagal menukar code: ${e.message}. Code mungkin sudah dipakai/kedaluwarsa — minta link baru dan ulangi.` };
    }
    if (!short || !short.access_token) {
      return { ok: false, error: 'Facebook tidak mengembalikan token. Coba minta link baru dan ulangi.' };
    }
    // Tukar short-lived -> long-lived (60 hari). Bila gagal, pakai short-lived.
    let token = short.access_token;
    let expiresIn = short.expires_in || 3600;
    try {
      const qs = new URLSearchParams({
        grant_type: 'fb_exchange_token',
        client_id: appId, client_secret: appSecret,
        fb_exchange_token: short.access_token
      });
      const res = await fetch(`${GRAPH_BASE}/oauth/access_token?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.access_token) {
        token = data.access_token;
        expiresIn = data.expires_in || expiresIn;
      }
    } catch {}
    // Verifikasi identitas.
    let me;
    try {
      me = await graphGet('/me', { fields: 'id,name' }, token);
    } catch (e) {
      return { ok: false, error: `Token didapat tapi verifikasi identitas gagal: ${e.message}` };
    }
    const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
    store.save(baseDir, 'facebook', {
      access_token: token,
      token_type: 'Bearer',
      expires_at: expiresAt,
      user_id: me.id,
      user_name: me.name,
      scopes: SCOPES.join(','),
      obtained_at: new Date().toISOString()
    });
    store.remove(baseDir, 'facebook-pending');
    return {
      ok: true,
      text: `Akun Facebook terhubung. Identitas terverifikasi: ${me.name}. Token berlaku sampai ${new Date(expiresAt).toLocaleString('id-ID')}.`,
      data: { user_id: me.id, user_name: me.name, expires_at: expiresAt },
      ownerJid
    };
  }

  // Jalur callback otomatis: dipanggil server callback setelah Facebook
  // mengarahkan user ke /oauth/facebook/callback?code=...&state=...
  async function completeOAuth(code, state) {
    if (!configured()) return { ok: false, configured: false, text: setupInstructions() };
    const c = String(code || '').trim();
    if (!c) return { ok: false, error: 'Code tidak ditemukan di callback.' };
    return doExchange(c, state || '');
  }

  // Fallback manual: tukar code yang ditempelkan user (atau URL redirect
  // lengkap) menjadi token. Dipakai hanya bila callback otomatis gagal.
  async function exchangeCode(input) {
    if (!configured()) return { ok: false, configured: false, text: setupInstructions() };
    const { code, state } = parseCodeInput(input);
    if (!code) {
      return { ok: false, error: 'Code tidak ditemukan. Tempelkan `code` dari URL redirect (atau URL lengkapnya) setelah menyelesaikan otorisasi di browser.' };
    }
    return doExchange(code, state);
  }

  // Status koneksi. Bila ada token, verifikasi live via /me.
  async function status() {
    const saved = store.load(baseDir, 'facebook');
    if (!saved || !saved.access_token) {
      return { ok: true, connected: false, configured: configured(), text: configured()
        ? 'Akun Facebook belum terhubung. Bilang "Hubungkan akun Facebook gua." untuk memulai.'
        : setupInstructions() };
    }
    try {
      const me = await graphGet('/me', { fields: 'id,name' }, saved.access_token);
      return {
        ok: true, connected: true, configured: true,
        text: `Akun Facebook terhubung: ${me.name}. Token berlaku sampai ${saved.expires_at ? new Date(saved.expires_at).toLocaleString('id-ID') : 'tidak diketahui'}.`,
        data: { user_id: me.id, user_name: me.name, expires_at: saved.expires_at }
      };
    } catch (e) {
      return {
        ok: true, connected: false, configured: true,
        text: `Token Facebook tersimpan tapi tidak valid/kedaluwarsa (${e.message}). Bilang "Hubungkan akun Facebook gua." untuk menautkan ulang.`,
        data: { tokenInvalid: true }
      };
    }
  }

  // Verifikasi identitas (paksa cek live).
  async function verify() {
    const s = await status();
    if (!s.connected) return s;
    return {
      ok: true, connected: true, configured: true,
      text: `Identitas terverifikasi: ${s.data.user_name} (Facebook).`,
      data: s.data
    };
  }

  // Baca feed/post user (read-only).
  async function readFeed(limit) {
    const saved = store.load(baseDir, 'facebook');
    if (!saved || !saved.access_token) {
      return { ok: false, error: 'Akun Facebook belum terhubung. Bilang "Hubungkan akun Facebook gua." dulu.' };
    }
    const n = Math.min(Math.max(parseInt(limit, 10) || 5, 1), 20);
    try {
      const d = await graphGet('/me/feed', {
        fields: 'id,message,created_time,permalink_url', limit: String(n)
      }, saved.access_token);
      const posts = (d.data || []).map(p => ({
        id: p.id, message: p.message || '', created_time: p.created_time || '',
        url: p.permalink_url || ''
      }));
      if (!posts.length) return { ok: true, kind: 'text', text: 'Tidak ada postingan di feed.', data: { posts: [] } };
      const text = posts.map((p, i) =>
        `${i + 1}. ${p.created_time ? new Date(p.created_time).toLocaleString('id-ID') : ''}\n   ${p.message ? p.message.slice(0, 300) : '(tanpa teks)'}${p.url ? '\n   ' + p.url : ''}`).join('\n');
      return { ok: true, kind: 'text', text, data: { posts } };
    } catch (e) {
      return { ok: false, error: `Gagal membaca feed Facebook: ${e.message}` };
    }
  }

  // Disconnect: revoke server-side + hapus token lokal.
  async function disconnect() {
    const saved = store.load(baseDir, 'facebook');
    if (!saved || !saved.access_token) {
      store.remove(baseDir, 'facebook');
      return { ok: true, text: 'Akun Facebook memang belum terhubung — tidak ada yang perlu diputuskan.' };
    }
    try {
      await fetch(`${GRAPH_BASE}/me/permissions?access_token=${encodeURIComponent(saved.access_token)}`, { method: 'DELETE' });
    } catch {}
    store.remove(baseDir, 'facebook');
    store.remove(baseDir, 'facebook-pending');
    return { ok: true, text: 'Akun Facebook sudah diputuskan. Token dicabut dan dihapus dari bot. Bilang "Hubungkan akun Facebook gua." kalau mau menautkan lagi.' };
  }

  return {
    id: 'facebook',
    name: 'Facebook',
    description: 'Hubungkan akun Facebook via OAuth resmi (Graph API). Baca profil dan postingan; linking via authorization URL + callback otomatis, token tersimpan aman, bisa disconnect/revoke.',
    configured, setupInstructions, adminSetupInstructions, connectUrl, completeOAuth, exchangeCode, status, verify, readFeed, disconnect
  };
}

module.exports = { createFacebookConnector, GRAPH_VERSION, SCOPES };
