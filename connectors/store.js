// Penyimpanan state connector yang aman.
// Setiap connector menyimpan state-nya sebagai file JSON mode 600 di
// connectors/state/. Nilai token TIDAK PERNAH ditulis ke log.
const fs = require('fs');
const path = require('path');

function stateDir(baseDir) {
  const dir = path.join(baseDir, 'connectors', 'state');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch {}
  return dir;
}

function filePath(baseDir, name) {
  return path.join(stateDir(baseDir), `${name}.json`);
}

// Simpan state (objek) sebagai JSON mode 600.
function save(baseDir, name, data) {
  const fp = filePath(baseDir, name);
  fs.writeFileSync(fp, JSON.stringify(data, null, 2), { mode: 0o600 });
  try { fs.chmodSync(fp, 0o600); } catch {}
  return fp;
}

// Muat state; null bila tidak ada / rusak.
function load(baseDir, name) {
  const fp = filePath(baseDir, name);
  try {
    if (!fs.existsSync(fp)) return null;
    return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch {
    return null;
  }
}

// Hapus state; true bila ada yang dihapus.
function remove(baseDir, name) {
  const fp = filePath(baseDir, name);
  try {
    if (!fs.existsSync(fp)) return false;
    fs.unlinkSync(fp);
    return true;
  } catch {
    return false;
  }
}

// Daftar nama state yang tersimpan (tanpa .json).
function list(baseDir) {
  const dir = stateDir(baseDir);
  try {
    return fs.readdirSync(dir)
      .filter(f => f.endsWith('.json'))
      .map(f => f.slice(0, -5));
  } catch {
    return [];
  }
}

module.exports = { stateDir, save, load, remove, list };
