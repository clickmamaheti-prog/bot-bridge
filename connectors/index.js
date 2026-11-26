// Registry Account Connector: antarmuka seragam untuk semua connector.
// Connector baru = tambah satu file di connectors/ + daftarkan di ALL.
// Tidak perlu mengubah Agent Core, skill, atau tool yang sudah ada.
const { createFacebookConnector } = require('./facebook');

function defaultBaseDir() {
  return process.env.WA_BOT_DIR || 'folder bot';
}

function createRegistry({ baseDir } = {}) {
  const dir = baseDir || defaultBaseDir();
  const all = [createFacebookConnector({ baseDir: dir })];
  return {
    baseDir: dir,
    list() {
      return all.map(c => ({
        id: c.id, name: c.name, description: c.description,
        configured: c.configured()
      }));
    },
    get(id) {
      return all.find(c => c.id === id) || null;
    },
    // Status koneksi semua connector (async, cek live bila ada token).
    async statuses() {
      const out = [];
      for (const c of all) {
        try {
          const s = await c.status();
          out.push({ id: c.id, name: c.name, configured: c.configured(), connected: !!s.connected, text: s.text });
        } catch (e) {
          out.push({ id: c.id, name: c.name, configured: c.configured(), connected: false, text: `Gagal cek status: ${e.message}` });
        }
      }
      return out;
    }
  };
}

// Instance default (dipakai tools). baseDir dibaca dari env saat dipakai.
let defaultRegistry = null;
function getDefaultRegistry() {
  if (!defaultRegistry) defaultRegistry = createRegistry({});
  return defaultRegistry;
}

module.exports = { createRegistry, getDefaultRegistry, defaultBaseDir };
