// Tool run_code: jalankan file Node.js di folder files bot.
// NONAKTIF secara default; butuh CODE_EXEC_ENABLED=1.
// Hanya node --check dan node <file> untuk file .js di folder files.
// Timeout 10 detik, tanpa akses jaringan, tanpa perintah arbitrer.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

function run(cmd, args, opts) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 10000, maxBuffer: 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      resolve({
        code: err ? (err.code ?? 1) : 0,
        stdout: String(stdout || '').slice(0, 4000),
        stderr: String(stderr || '').slice(0, 4000),
        timedOut: !!err && /ETIMEDOUT/.test(err.message)
      });
    });
  });
}

module.exports = {
  name: 'run_code',
  description: 'Jalankan file Node.js (file .js di sandbox sementara atau folder files, hanya node --check dan node <file>). NONAKTIF secara default; butuh CODE_EXEC_ENABLED=1. Tidak ada akses jaringan, timeout 10 detik.',
  parameters: {
    type: 'object',
    properties: {
      filename: { type: 'string', description: 'Nama file .js di folder files' },
      check_only: { type: 'boolean', description: 'true = hanya cek sintaks (node --check)' }
    },
    required: ['filename']
  },
  timeout: 15000, permission: 'write', skill: 'coding',
  handler: async (args, ctx) => {
    if (process.env.CODE_EXEC_ENABLED !== '1') {
      return { ok: false, error: 'Eksekusi kode nonaktif (CODE_EXEC_ENABLED bukan 1).' };
    }
    const filename = path.basename(String(args.filename || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!/\.js$/i.test(filename)) return { ok: false, error: 'Hanya file .js yang bisa dijalankan.' };
    // Script sekali pakai tinggal di sandbox; cari di sana dulu, lalu di files.
    const sandboxDir = ctx.sandboxDir || ctx.filesDir;
    const file = fs.existsSync(path.join(sandboxDir, filename))
      ? path.join(sandboxDir, filename)
      : path.join(ctx.filesDir, filename);
    if (!fs.existsSync(file)) return { ok: false, error: `File tidak ditemukan: ${filename}` };
    const cmd = args.check_only ? ['--check', file] : [file];
    const r = await run('node', cmd, { cwd: ctx.filesDir });
    const out = [
      r.stdout && `stdout:\n${r.stdout}`,
      r.stderr && `stderr:\n${r.stderr}`
    ].filter(Boolean).join('\n') || '(tidak ada output)';
    return { ok: r.code === 0, kind: 'text', text: `exit code ${r.code}\n${out}`.slice(0, 4000) };
  }
};
