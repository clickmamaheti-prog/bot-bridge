'use strict';
// Tes sandbox: script sekali pakai agent tinggal di /tmp, bukan di folder
// files server; dokumen biasa tetap di files; sandbox dibersihkan tiap tugas.
// Jalankan: node test-sandbox.js (dari folder bot, tanpa WA asli)
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CODE_EXEC_ENABLED = '1';
const { SANDBOX_DIR, cleanSandbox } = require('./agent/file-sweeper');
const { create_document, list_files } = require('./tools/docs');
const codeTool = require('./tools/code');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('ok   - ' + name); }
  else { fail++; console.log('FAIL - ' + name + (extra ? '\n       ' + String(extra).slice(0, 300) : '')); }
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-'));
  const filesDir = path.join(tmp, 'files');
  // Pakai SANDBOX_DIR asli supaya cleanSandbox() yang diuji membersihkan
  // folder yang sama dengan yang dipakai ctx.
  const sandboxDir = SANDBOX_DIR;
  fs.mkdirSync(filesDir);
  fs.mkdirSync(sandboxDir, { recursive: true });
  const ctx = { filesDir, sandboxDir };

  // Script .js lewat create_document harus mendarat di sandbox, bukan files.
  const r1 = await create_document.handler({ filename: 'cleanup.js', content: "console.log('halo sandbox');" }, ctx);
  check('script .js dibuat (ok)', r1.ok === true, JSON.stringify(r1));
  check('script .js tinggal di sandbox', r1.file && r1.file.startsWith(sandboxDir), r1.file);
  check('script .js tidak ada di files', !fs.existsSync(path.join(filesDir, 'cleanup.js')));

  // Dokumen biasa tetap di files.
  const r2 = await create_document.handler({ filename: 'laporan.md', content: '# Laporan' }, ctx);
  check('dokumen .md dibuat (ok)', r2.ok === true, JSON.stringify(r2));
  check('dokumen .md tinggal di files', r2.file && r2.file.startsWith(filesDir), r2.file);

  // run_code menemukan script di sandbox dan menjalankannya.
  const r3 = await codeTool.handler({ filename: 'cleanup.js' }, ctx);
  check('run_code jalan dari sandbox', r3.ok === true && /halo sandbox/.test(r3.text || ''), JSON.stringify(r3));

  // run_code fallback ke files bila script tidak ada di sandbox.
  fs.writeFileSync(path.join(filesDir, 'lama.js'), "console.log('dari files');");
  const r4 = await codeTool.handler({ filename: 'lama.js' }, ctx);
  check('run_code fallback ke files', r4.ok === true && /dari files/.test(r4.text || ''), JSON.stringify(r4));

  // list_files tidak menampilkan script sandbox.
  const r5 = await list_files.handler({}, ctx);
  check('list_files tidak menampilkan script sandbox', r5.ok === true && !/cleanup\.js/.test(r5.text || ''), r5.text);

  // cleanSandbox menghapus isi sandbox, files tetap utuh.
  cleanSandbox(() => {});
  check('sandbox kosong setelah dibersihkan', fs.readdirSync(sandboxDir).length === 0);
  check('files utuh setelah sandbox dibersihkan',
    fs.existsSync(path.join(filesDir, 'laporan.md')) && fs.existsSync(path.join(filesDir, 'lama.js')));

  fs.rmSync(tmp, { recursive: true, force: true });
  try { fs.rmdirSync(sandboxDir); } catch {}
  console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exit(1); });
