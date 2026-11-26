// Unit + integrasi test sistem delivery terpusat (agent/delivery.js).
// Jalankan di container VPS: node test-delivery.js
// Tidak butuh .env / API key / WhatsApp live — pengirim di-mock.
// Satu-satunya tes yang menyentuh infrastruktur nyata adalah publishFile-verify
// (webroot /var/www/web-ui + GET 127.0.0.1:8080); bila webroot tidak ada
// (mis. dijalankan di luar VPS), tes itu dilewati sebagai INFO.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { createDelivery, markdownToHtml } = require('./agent/delivery');
const { formatAndSplit, MAX_MSG_LEN } = require('./agent/format');

const TEST_DIR = '/tmp/wa-delivery-test';
const FILES_DIR = path.join(TEST_DIR, 'files');
const WEBROOT = path.join(TEST_DIR, 'webroot');
const LOG = path.join(TEST_DIR, 'delivery-log.jsonl');
const REAL_WEBROOT = '/var/www/web-ui/shared';

for (const d of [TEST_DIR, FILES_DIR, WEBROOT]) fs.mkdirSync(d, { recursive: true });
if (fs.existsSync(LOG)) fs.unlinkSync(LOG);

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}
function writeFile(name, content) {
  const f = path.join(FILES_DIR, name);
  fs.writeFileSync(f, content);
  return f;
}

function makeDelivery(overrides = {}) {
  const calls = [];
  const senders = {
    sendText: async (jid, text) => {
      calls.push({ type: 'text', jid, text });
      if (overrides.textThrow) throw new Error(overrides.textThrow);
      if (overrides.textPartial) return overrides.textPartial;
      return { sent: 1, total: 1 };
    },
    sendImage: async (jid, file, caption) => {
      calls.push({ type: 'image', jid, file, caption });
      if (overrides.imageThrow) throw new Error(overrides.imageThrow);
      return { ok: true };
    },
    sendFile: async (jid, file, caption) => {
      calls.push({ type: 'file', jid, file, caption });
      if (typeof overrides.fileThrow === 'function') {
        if (overrides.fileThrow(file)) throw new Error('mock kirim file gagal');
      } else if (overrides.fileThrow) throw new Error('mock kirim file gagal');
      return { ok: true };
    }
  };
  const d = createDelivery({
    ...senders,
    filesDir: FILES_DIR,
    webroot: overrides.webroot || WEBROOT,
    publicBase: 'https://your-domain.example/shared',
    logFile: overrides.logFile === undefined ? LOG : overrides.logFile,
    verifyUrl: overrides.verifyUrl
  });
  return { d, calls };
}

const JID = '6281000000002@s.whatsapp.net';

async function main() {
  console.log('=== DELIVERY TEST ===');

  // ---- 1. deliverText ok ----
  {
    const { d, calls } = makeDelivery();
    const r = await d.deliverText(JID, 'Halo Bos.');
    report('deliverText-ok', r.status === 'ok' && calls.length === 1 ? 'PASS' : 'FAIL', JSON.stringify(r));
  }

  // ---- 2. deliverText partial (mock lapor 2/5 chunk) ----
  {
    const { d } = makeDelivery({ textPartial: { sent: 2, total: 5, error: 'chunk 3 gagal' } });
    const r = await d.deliverText(JID, 'Pesan panjang.');
    report('deliverText-partial', r.status === 'partial' && r.sent === 2 && r.total === 5 ? 'PASS' : 'FAIL', JSON.stringify(r));
  }

  // ---- 3. Laporan panjang dipecah rapi (formatAndSplit, sudah ada) ----
  {
    const long = '# Laporan Riset\n\n' + ('Paragraf panjang berisi kalimat yang tidak boleh terpotong di tengah. '.repeat(2000));
    const chunks = formatAndSplit(long);
    const okLen = chunks.every((c) => c.length <= MAX_MSG_LEN);
    const fencesOk = chunks.every((c) => (c.match(/```/g) || []).length % 2 === 0);
    report('long-report-split', chunks.length >= 3 && okLen && fencesOk ? 'PASS' : 'FAIL',
      `chunks=${chunks.length} maxLenOk=${okLen} fencesOk=${fencesOk}`);
  }

  // ---- 4. deliverFile ok (dokumen WA) ----
  {
    const f = writeFile('laporan.md', '# Laporan\n\nIsi laporan.');
    const { d, calls } = makeDelivery();
    const r = await d.deliverFile(JID, f, 'Nih Bos, laporannya.');
    const sentDoc = calls.some((c) => c.type === 'file' && c.file === f);
    report('deliverFile-ok', r.status === 'ok' && r.channel === 'document' && sentDoc ? 'PASS' : 'FAIL', JSON.stringify(r));
  }

  // ---- 5. Attachment gagal -> link publik (verify override true) ----
  {
    const f = writeFile('riset.md', '# Riset\n\nHasil riset lengkap.');
    const { d, calls } = makeDelivery({ fileThrow: true, verifyUrl: async () => true });
    const r = await d.deliverFile(JID, f, 'Laporan riset.');
    const linkText = calls.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const hasUrl = /https:\/\/your-domain\.example\/shared\/[0-9a-f]{16}-riset\.html/.test(linkText);
    report('deliverFile-attachment-fail-link-ok',
      r.status === 'fallback' && r.channel === 'link' && hasUrl ? 'PASS' : 'FAIL',
      JSON.stringify(r) + ' | urlInText=' + hasUrl);
  }

  // ---- 6. Semua kanal gagal, file teks -> isi sebagai teks (bukan hanya kesimpulan) ----
  {
    const body = '# Laporan Lengkap\n\n' + 'ISI-PENTING-12345 '.repeat(200);
    const f = writeFile('lengkap.md', body);
    const { d, calls } = makeDelivery({ fileThrow: true, verifyUrl: async () => false });
    const r = await d.deliverFile(JID, f, 'Laporan lengkap.');
    const text = calls.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    report('deliverFile-all-fail-text',
      r.status === 'fallback' && r.channel === 'text' && text.includes('ISI-PENTING-12345') ? 'PASS' : 'FAIL',
      JSON.stringify(r) + ' | isiTerkirim=' + text.includes('ISI-PENTING-12345'));
  }

  // ---- 7. File biner + semua gagal -> penjelasan + cara minta ulang ----
  {
    const f = writeFile('data.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02]));
    const { d, calls } = makeDelivery({ fileThrow: true, verifyUrl: async () => false });
    const r = await d.deliverFile(JID, f, 'Data excel.');
    const text = calls.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    report('deliverFile-binary-all-fail',
      (r.status === 'fallback' || r.status === 'failed') && text.includes('kirim ulang data.xlsx') ? 'PASS' : 'FAIL',
      JSON.stringify(r));
  }

  // ---- 8. Gambar gagal -> dokumen ----
  {
    const f = writeFile('gambar.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const { d, calls } = makeDelivery({ imageThrow: 'mock kirim gambar gagal' });
    const r = await d.deliverImage(JID, f, 'Nih gambarnya.');
    const sentDoc = calls.some((c) => c.type === 'file' && c.file === f);
    report('deliverImage-fallback-document',
      r.status === 'fallback' && r.channel === 'document' && sentDoc ? 'PASS' : 'FAIL', JSON.stringify(r));
  }

  // ---- 9. deliverAgentResult multi-artifact (file + gambar) ----
  {
    const f1 = writeFile('doc.md', '# Doc\n\nIsi.');
    const f2 = writeFile('img.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const { d, calls } = makeDelivery();
    const r = await d.deliverAgentResult(JID, {
      kind: 'file', file: f1, caption: 'Dokumen.',
      artifacts: [
        { kind: 'file', file: f1, caption: 'Dokumen.' },
        { kind: 'image', file: f2, caption: 'Gambar.' }
      ],
      text: 'Selesai, Bos. Ini dokumen dan gambarnya.'
    });
    const gotBoth = calls.some((c) => c.type === 'file' && c.file === f1)
      && calls.some((c) => c.type === 'image' && c.file === f2);
    report('deliverAgentResult-multi',
      r.delivered.length === 2 && r.failed.length === 0 && gotBoth ? 'PASS' : 'FAIL', JSON.stringify(r));
  }

  // ---- 10. deliverAgentResult partial: artifact ke-2 gagal semua kanal ----
  {
    const f1 = writeFile('ok.md', '# OK\n\nIsi.');
    const f2 = writeFile('gagal.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    const { d, calls } = makeDelivery({
      fileThrow: (file) => String(file).includes('gagal.xlsx'),
      imageThrow: null,
      verifyUrl: async () => false
    });
    const r = await d.deliverAgentResult(JID, {
      kind: 'file', file: f1, caption: 'Dokumen.',
      artifacts: [
        { kind: 'file', file: f1, caption: 'Dokumen.' },
        { kind: 'file', file: f2, caption: 'Data.' }
      ],
      text: 'Selesai, Bos.'
    });
    const finalText = calls.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    report('deliverAgentResult-partial',
      r.failed.length === 1 && /Catatan:.*gagal\.xlsx.*gagal terkirim/.test(finalText) ? 'PASS' : 'FAIL',
      JSON.stringify(r) + ' | catatan=' + /Catatan:/.test(finalText));
  }

  // ---- 11. Delivery log mencatat status tiap skenario ----
  {
    const entries = JSON.parse('[' + fs.readFileSync(LOG, 'utf8').trim().split('\n').join(',') + ']');
    const statuses = new Set(entries.map((e) => e.status));
    report('delivery-log', entries.length >= 10 && statuses.has('ok') && statuses.has('fallback') && statuses.has('partial')
      ? 'PASS' : 'FAIL', `entries=${entries.length} statuses=${[...statuses].join(',')}`);
  }

  // ---- 12. publishFile: nama berkarakter aneh disanitasi, tetap di dalam webroot ----
  {
    const src = writeFile('laporan (final) #1.md', '# X\n\nY.');
    const { d } = makeDelivery({ verifyUrl: async () => true });
    const r = await d.publishFile(src);
    const inside = r.ok && r.file && r.file.startsWith(WEBROOT + path.sep);
    const clean = r.ok && !/[\s()#]/.test(path.basename(r.file));
    report('publishFile-unsafe-name', inside && clean ? 'PASS' : 'FAIL', JSON.stringify(r));
  }

  // ---- 13. markdownToHtml dasar ----
  {
    const html = markdownToHtml('# Judul\n\nTeks **tebal** dan daftar:\n\n- satu\n- dua\n\n```js\nconst x = 1;\n```');
    const ok = html.includes('<h1>Judul</h1>') && html.includes('<strong>tebal</strong>')
      && html.includes('<li>satu</li>') && html.includes('<pre><code>');
    report('markdownToHtml', ok ? 'PASS' : 'FAIL', html.slice(0, 200));
  }

  // ---- 14. publishFile nyata (webroot VPS + GET 127.0.0.1:8080) ----
  {
    if (!fs.existsSync('/var/www/web-ui')) {
      report('publishFile-verify', 'INFO', 'webroot VPS tidak ada di mesin ini — dilewati');
    } else {
      const f = writeFile('tes-delivery.md', '# Tes Delivery\n\nFile tes link publik — hapus setelah verifikasi.');
      const d = createDelivery({
        sendText: async () => ({ sent: 1, total: 1 }),
        sendImage: async () => ({ ok: true }),
        sendFile: async () => ({ ok: true }),
        filesDir: FILES_DIR, webroot: REAL_WEBROOT,
        publicBase: 'https://your-domain.example/shared',
        logFile: LOG
      });
      const r = await d.publishFile(f);
      let httpCode = 0;
      if (r.ok) {
        // Cek lewat HTTP lokal (bukan HTTPS publik) — verifikasi nyata bahwa nginx menyajikan file.
        // Cek URL publik dilakukan terpisah dari VM Muse (curl) karena egress VPS tidak selalu bisa HTTPS keluar.
        const urlPath = new URL(r.url).pathname;
        httpCode = await new Promise((resolve) => {
          http.get({ host: '127.0.0.1', port: 8080, path: urlPath, timeout: 5000 }, (res) => { res.resume(); resolve(res.statusCode); })
            .on('error', () => resolve(0));
        });
      }
      // Bersihkan file tes dari webroot.
      try { if (r.ok && r.file) fs.unlinkSync(r.file); } catch {}
      try {
        const htmlTwin = r.ok ? r.file.replace(/\.md$/, '.html') : null;
        if (htmlTwin && fs.existsSync(htmlTwin)) fs.unlinkSync(htmlTwin);
      } catch {}
      report('publishFile-verify', r.ok && httpCode === 200 ? 'PASS' : 'FAIL',
        `publishOk=${r.ok} http=${httpCode} url=${r.url || r.error || ''}`);
    }
  }

  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const info = results.filter((r) => r.status === 'INFO').length;
  console.log(`\n=== RINGKASAN: ${pass} PASS, ${fail} FAIL, ${info} INFO ===`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
