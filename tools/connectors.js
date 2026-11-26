// Tool Account Connector: hubungkan dan kelola akun eksternal (Facebook).
// Mekanisme setara facebook-cli pada MuseAI-Skills (connect-url, status via
// /me, disconnect/revoke), diimplementasikan langsung terhadap Facebook
// Graph API. READ-ONLY untuk konten (v1). Tidak pernah meminta password,
// tidak mengambil cookie/session, tidak mempublikasikan apa pun.
const { getDefaultRegistry } = require('../connectors');

function fb() {
  const reg = getDefaultRegistry();
  const c = reg.get('facebook');
  if (!c) throw new Error('Connector Facebook tidak ditemukan.');
  return c;
}

const facebook_connect = {
  name: 'facebook_connect',
  description: 'Mulai menghubungkan akun Facebook Reza via OAuth resmi. Mengembalikan authorization URL yang tinggal diklik Reza di browser/HP-nya; setelah memberi izin, callback otomatis menyelesaikan linking dan bot mengonfirmasi. Pakai saat Reza bilang "Hubungkan akun Facebook gua." atau minta menautkan akun Facebook. Bila aplikasi platform belum dikonfigurasi, mengembalikan pesan bahwa setup satu kali oleh administrator diperlukan (jangan meminta Reza membuat app atau mencari kredensial).',
  parameters: { type: 'object', properties: {} },
  timeout: 15000, permission: 'external', provider: 'facebook', skill: 'account-connector',
  handler: async (args, ctx) => {
    const c = fb();
    const r = c.connectUrl(ctx && ctx.jid ? ctx.jid : '');
    return { ok: true, kind: 'text', text: r.text, data: { configured: r.configured, url: r.url || null } };
  }
};

const facebook_complete = {
  name: 'facebook_complete',
  description: 'Fallback manual: selesaikan linking Facebook dengan menukar `code` yang ditempelkan Reza (atau URL redirect lengkap) menjadi token. Pakai HANYA bila callback otomatis gagal dan Reza menempelkan code. Memverifikasi identitas akun dan menyimpan token secara aman.',
  parameters: {
    type: 'object',
    properties: {
      code: { type: 'string', description: 'Code OAuth atau URL redirect lengkap yang ditempelkan Reza (fallback bila callback otomatis gagal)' }
    },
    required: ['code']
  },
  timeout: 30000, permission: 'external', provider: 'facebook', skill: 'account-connector',
  handler: async (args) => {
    const code = String(args.code || '').trim();
    if (!code) return { ok: false, error: 'Code kosong. Biasanya tidak perlu — buka link dari facebook_connect dan selesaikan otorisasi di browser; callback otomatis yang menyelesaikan. Bila callback gagal, tempelkan code dari URL redirect (atau URL lengkapnya).' };
    const c = fb();
    const r = await c.exchangeCode(code);
    if (!r.ok) return { ok: false, error: r.error || r.text || 'Gagal menyelesaikan linking.' };
    return { ok: true, kind: 'text', text: r.text, data: r.data || {} };
  }
};

const facebook_status = {
  name: 'facebook_status',
  description: 'Cek status koneksi akun Facebook: terhubung atau tidak, nama akun, dan masa berlaku token. Pakai saat Reza bertanya apakah Facebook-nya sudah terhubung atau mengecek status akun.',
  parameters: { type: 'object', properties: {} },
  timeout: 20000, permission: 'read', provider: 'facebook', skill: 'account-connector',
  handler: async () => {
    const c = fb();
    const s = await c.status();
    return { ok: true, kind: 'text', text: s.text, data: { connected: !!s.connected, configured: !!s.configured, ...(s.data || {}) } };
  }
};

const facebook_me = {
  name: 'facebook_me',
  description: 'Verifikasi identitas akun Facebook yang terhubung (nama + ID). Pakai saat Reza bertanya "siapa akun Facebook gua?" atau minta verifikasi identitas akun.',
  parameters: { type: 'object', properties: {} },
  timeout: 20000, permission: 'read', provider: 'facebook', skill: 'account-connector',
  handler: async () => {
    const c = fb();
    const v = await c.verify();
    if (!v.connected) return { ok: false, error: v.text };
    return { ok: true, kind: 'text', text: v.text, data: v.data || {} };
  }
};

const facebook_feed = {
  name: 'facebook_feed',
  description: 'Baca postingan terbaru dari akun Facebook Reza yang terhubung (feed). Pakai saat Reza minta melihat postingan/feed Facebook-nya. Read-only.',
  parameters: {
    type: 'object',
    properties: {
      limit: { type: 'number', description: 'Jumlah postingan (default 5, maks 20)' }
    }
  },
  timeout: 30000, permission: 'read', provider: 'facebook', skill: 'account-connector',
  handler: async (args) => {
    const c = fb();
    const r = await c.readFeed(args.limit);
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, kind: 'text', text: r.text, data: r.data || {} };
  }
};

const facebook_disconnect = {
  name: 'facebook_disconnect',
  description: 'Putuskan akun Facebook dari bot (revoke authorization server-side + hapus token lokal). Pakai HANYA saat Reza secara eksplisit meminta memutuskan/menghapus koneksi Facebook.',
  parameters: { type: 'object', properties: {} },
  timeout: 20000, permission: 'write', provider: 'facebook', skill: 'account-connector',
  handler: async () => {
    const c = fb();
    const r = await c.disconnect();
    return { ok: true, kind: 'text', text: r.text };
  }
};

const list_connectors = {
  name: 'list_connectors',
  description: 'Daftar semua account connector yang tersedia di bot beserta status konfigurasinya (mis. Facebook). Pakai saat Reza bertanya akun apa saja yang bisa dihubungkan atau melihat daftar connector.',
  parameters: { type: 'object', properties: {} },
  timeout: 15000, permission: 'read', provider: null, skill: 'account-connector',
  handler: async () => {
    const reg = getDefaultRegistry();
    const list = reg.list();
    if (!list.length) return { ok: true, kind: 'text', text: 'Belum ada connector yang tersedia.' };
    const text = list.map(c =>
      `- ${c.name} (${c.id}): ${c.description} [${c.configured ? 'terkonfigurasi' : 'butuh setup'}]`).join('\n');
    return { ok: true, kind: 'text', text, data: { connectors: list } };
  }
};

module.exports = {
  facebook_connect, facebook_complete, facebook_status,
  facebook_me, facebook_feed, facebook_disconnect, list_connectors
};
