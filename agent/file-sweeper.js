'use strict';
// Sapu file sampah: contoh, hasil generate, dan copy publish yang sudah
// lebih tua dari batas umur dihapus otomatis supaya tidak menumpuk di server.
// Hanya file di tingkat atas folder yang didaftar; subfolder tidak disentuh,
// folder yang tidak ada dilewati tanpa error.
const fs = require('fs');
const path = require('path');

const DAY_MS = 24 * 60 * 60 * 1000;

// Sandbox sementara untuk kerja sekali pakai agent (mis. script .js).
// Berada di /tmp VPS, bukan di disk persisten, jadi contoh dan file tmp
// tidak menumpuk di server. Dibersihkan tiap tugas selesai + disapu
// berkala sebagai backstop.
const SANDBOX_DIR = '/tmp/wa-sandbox';

// Hapus semua file di sandbox (dipakai setelah tugas agent selesai).
function cleanSandbox(log = () => {}) {
  return sweepOldFiles({ dirs: [SANDBOX_DIR], maxAgeMs: 0, log });
}

function sweepOldFiles({ dirs, maxAgeMs = DAY_MS, now = Date.now(), log = () => {} }) {
  const deleted = [];
  const errors = [];
  const cutoff = now - maxAgeMs;
  for (const dir of dirs) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue; // folder belum ada / tidak bisa dibaca: lewati
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const file = path.join(dir, entry.name);
      let mtime;
      try {
        mtime = fs.statSync(file).mtimeMs;
      } catch {
        continue;
      }
      if (mtime >= cutoff) continue;
      try {
        fs.unlinkSync(file);
        deleted.push({ dir, file: entry.name, ageMs: now - mtime });
        log(`hapus ${entry.name} (${dir})`);
      } catch (e) {
        errors.push({ dir, file: entry.name, error: e.message });
      }
    }
  }
  return { deleted, errors };
}

function startFileSweeper({ dirs, maxAgeMs = DAY_MS, intervalMs = 60 * 60 * 1000, log = () => {} }) {
  const run = () => {
    try {
      const { deleted, errors } = sweepOldFiles({ dirs, maxAgeMs, log });
      if (deleted.length) log(`${deleted.length} file dihapus (lebih dari ${Math.round(maxAgeMs / 3600000)} jam)`);
      for (const e of errors) log(`gagal hapus ${e.file}: ${e.error}`);
    } catch (e) {
      log(`sweeper gagal: ${e.message}`);
    }
  };
  run();
  const timer = setInterval(run, intervalMs);
  return () => clearInterval(timer);
}

module.exports = { sweepOldFiles, startFileSweeper, cleanSandbox, SANDBOX_DIR, DAY_MS };
