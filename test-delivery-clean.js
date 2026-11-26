'use strict';
// Tes F2: delivery dua file hilang jadi tepat SATU pesan, tanpa duplikasi
// alasan, tanpa perintah kirim ulang, quote sekali. Plus: deliverFile
// langsung (kirim ulang) tetap memberi tahu user, dan file asli tetap
// terkirim sebagai dokumen.
// Jalankan: node test-delivery-clean.js (dari folder bot)

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDelivery } = require('./agent/delivery');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('ok   - ' + name); }
  else { fail++; console.log('FAIL - ' + name + (extra ? '\n       ' + String(extra).slice(0, 400) : '')); }
}

const FAKE_MSG = { key: { id: 'MSG-1' } };
const JID = 'test@lid';

function makeDelivery(sent) {
  return createDelivery({
    filesDir: os.tmpdir(),
    logFile: null,
    sendText: async (jid, text, quoted) => {
      sent.push({ kind: 'text', text, quoted: !!quoted });
      return { sent: 1, total: 1, error: null };
    },
    sendImage: async (jid, file, caption, quoted) => {
      sent.push({ kind: 'image', file, quoted: !!quoted });
      return { ok: true };
    },
    sendFile: async (jid, file, caption, quoted) => {
      sent.push({ kind: 'file', file, quoted: !!quoted });
      return { ok: true };
    },
  });
}

(async () => {
  // ---- Skenario audit: dua file hilang (cleanup.js, cleanup2.js) ----
  const sent1 = [];
  const d1 = makeDelivery(sent1);
  const res1 = await d1.deliverAgentResult(JID, {
    kind: 'text',
    text: 'Bersih. Kedua landing page udah kehapus.',
    artifacts: [
      { kind: 'file', file: '/tmp/tidak-ada-dir/cleanup.js' },
      { kind: 'file', file: '/tmp/tidak-ada-dir/cleanup2.js' },
    ],
  }, { quoted: FAKE_MSG });

  check('dua file hilang: tepat 1 pesan', sent1.length === 1, JSON.stringify(sent1));
  check('dua file hilang: pesan berupa teks', sent1[0] && sent1[0].kind === 'text', JSON.stringify(sent1));
  check('dua file hilang: teks akhir utuh', sent1[0] && sent1[0].text.includes('Bersih. Kedua landing page udah kehapus.'), sent1[0] && sent1[0].text);
  check('dua file hilang: footer sekali, alasan tidak duplikat',
    sent1[0] && sent1[0].text.includes('Catatan: cleanup.js, cleanup2.js gagal terkirim (file tidak ditemukan).'),
    sent1[0] && sent1[0].text);
  check('dua file hilang: tanpa perintah kirim ulang',
    sent1[0] && !/kirim ulang/i.test(sent1[0].text), sent1[0] && sent1[0].text);
  check('dua file hilang: tanpa kutip ganda nama file',
    sent1[0] && !/"/.test(sent1[0].text), sent1[0] && sent1[0].text);
  check('dua file hilang: quote tepat sekali', sent1.filter((s) => s.quoted).length === 1, JSON.stringify(sent1));
  check('dua file hilang: status failed tercatat', res1.failed.length === 2, JSON.stringify(res1.failed));

  // ---- deliverFile langsung (jalur kirim ulang): user tetap diberi tahu ----
  const sent2 = [];
  const d2 = makeDelivery(sent2);
  const res2 = await d2.deliverFile(JID, '/tmp/tidak-ada-laporan.md', '', { quoted: FAKE_MSG });
  check('kirim ulang file hilang: tetap 1 pesan pemberitahuan', sent2.length === 1, JSON.stringify(sent2));
  check('kirim ulang file hilang: isi pemberitahuan benar',
    sent2[0] && sent2[0].text.includes('file tidak-ada-laporan.md tidak ditemukan di bot'), sent2[0] && sent2[0].text);
  check('kirim ulang file hilang: status fallback (pemberitahuan terkirim)', res2.status === 'fallback', JSON.stringify(res2));

  // ---- File asli tetap terkirim + teks akhir, quote sekali ----
  const tmpFile = path.join(os.tmpdir(), 'tes-delivery-clean-' + Date.now() + '.md');
  fs.writeFileSync(tmpFile, '# Laporan tes\n\nIsi laporan.\n');
  const sent3 = [];
  const d3 = makeDelivery(sent3);
  const res3 = await d3.deliverAgentResult(JID, {
    kind: 'text',
    text: 'Nih laporannya.',
    artifacts: [{ kind: 'file', file: tmpFile }],
  }, { quoted: FAKE_MSG });
  check('file asli: dokumen terkirim', sent3.some((s) => s.kind === 'file' && s.file === tmpFile), JSON.stringify(sent3));
  check('file asli: teks akhir terkirim', sent3.some((s) => s.kind === 'text' && s.text === 'Nih laporannya.'), JSON.stringify(sent3));
  check('file asli: tanpa footer kegagalan', !sent3.some((s) => s.kind === 'text' && /gagal terkirim/.test(s.text)), JSON.stringify(sent3));
  check('file asli: quote tepat sekali', sent3.filter((s) => s.quoted).length === 1, JSON.stringify(sent3));
  check('file asli: status ok', res3.failed.length === 0, JSON.stringify(res3.failed));
  fs.unlinkSync(tmpFile);

  console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR:', e); process.exit(1); });
