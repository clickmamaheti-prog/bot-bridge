'use strict';
// Tes memory per-user: fakta/catatan tiap JID terpisah, user baru mulai
// BERSIH (default, tidak mewarisi file global), dan kompatibel lama
// (tanpa jid = file global).
// Jalankan: node test-peruser-memory.js (dari folder bot)
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'peruser-mem-'));
process.env.WA_BOT_DIR = tmp;

const memory = require('./agent/memory');
const { remember, recall_memory } = require('./tools/memory');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('ok   - ' + name); }
  else { fail++; console.log('FAIL - ' + name + (extra ? '\n       ' + String(extra).slice(0, 300) : '')); }
}

async function main() {
  const A = '111111@lid';
  const B = '222222@lid';

  // File global lama berisi satu catatan owner.
  fs.writeFileSync(path.join(tmp, 'memory.json'), JSON.stringify({
    facts: ['Gaya ngobrol: bahasa Indonesia santai, jawaban singkat langsung ke inti'],
    notes: ['catatan lama owner'],
  }, null, 2));

  // User baru mulai BERSIH (default), TIDAK mewarisi file global.
  const mA = memory.loadMemory(A);
  check('user baru tidak mewarisi global', !mA.notes.includes('catatan lama owner')
    && mA.notes.length === 0, JSON.stringify(mA.notes));
  check('user baru dapat fakta default',
    mA.facts.includes('Gaya ngobrol: bahasa Indonesia santai, jawaban singkat langsung ke inti'));
  // File per-user terbentuk saat pertama disimpan (bukan saat dibaca).
  memory.saveMemory(A, mA);
  check('file per-user terbentuk', fs.existsSync(path.join(tmp, 'memory-111111@lid.json')));
  const mA2 = memory.loadMemory(A);
  mA2.notes.push('catatan baru A');
  memory.saveMemory(A, mA2);
  check('catatan baru A tersimpan di file A',
    memory.loadMemory(A).notes.includes('catatan baru A'));
  check('file global tidak ikut berubah',
    !JSON.parse(fs.readFileSync(path.join(tmp, 'memory.json'), 'utf8')).notes.includes('catatan baru A'));

  // User B terpisah total.
  const mB = memory.loadMemory(B);
  check('user B mulai bersih', mB.notes.length === 0 && !mB.notes.includes('catatan lama owner'));
  check('user B tidak melihat catatan A', !mB.notes.includes('catatan baru A'));
  mB.notes.push('catatan B saja');
  memory.saveMemory(B, mB);
  check('user A tidak melihat catatan B',
    !memory.loadMemory(A).notes.includes('catatan B saja'));

  // Kompatibel lama: tanpa jid tetap baca/tulis file global.
  const g = memory.loadMemory();
  check('tanpa jid baca global', g.notes.includes('catatan lama owner') && !g.notes.includes('catatan baru A'));
  g.notes.push('catatan global baru');
  memory.saveMemory(g);
  check('tanpa jid tulis global',
    JSON.parse(fs.readFileSync(path.join(tmp, 'memory.json'), 'utf8')).notes.includes('catatan global baru'));
  check('tulis global tidak bocor ke user A',
    !memory.loadMemory(A).notes.includes('catatan global baru'));

  // System prompt per-user.
  const sysA = memory.getSystemPrompt('BASE', A);
  check('prompt A bawa catatan A', sysA.includes('catatan baru A') && !sysA.includes('catatan B saja'), sysA.slice(0, 200));
  const sysB = memory.getSystemPrompt('BASE', B);
  check('prompt B bawa catatan B', sysB.includes('catatan B saja') && !sysB.includes('catatan baru A'));

  // Tool remember/recall pakai jid dari ctx.
  const ctxA = { jid: A, memory, history: memory };
  const r1 = await remember.handler({ text: 'suka kopi tubruk' }, ctxA);
  check('remember tool ok', r1.ok === true, JSON.stringify(r1));
  check('remember tersimpan di file A',
    memory.loadMemory(A).notes.includes('suka kopi tubruk'));
  check('remember tidak bocor ke B',
    !memory.loadMemory(B).notes.includes('suka kopi tubruk'));
  const r2 = await recall_memory.handler({ query: 'kopi' }, ctxA);
  check('recall tool menemukan catatan A', r2.ok === true && /kopi tubruk/.test(r2.text || ''), r2.text);
  const ctxB = { jid: B, memory, history: memory };
  const r3 = await recall_memory.handler({ query: 'kopi' }, ctxB);
  check('recall tool B tidak menemukan catatan A', r3.ok === true && /Tidak ditemukan/.test(r3.text || ''), r3.text);

  // maybeSummarize per-user: ringkasan masuk notes A saja.
  // (saveHistory memangkas ke 40, jadi tulis file riwayat langsung supaya >40.)
  const hist = Array.from({ length: 41 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'pesan ' + i }));
  fs.writeFileSync(memory.historyPathFor(A), JSON.stringify(hist, null, 2));
  const sum = await memory.maybeSummarize(A, async () => 'RINGKASAN TES A');
  check('maybeSummarize jalan', sum === 'RINGKASAN TES A', String(sum));
  check('ringkasan masuk notes A',
    memory.loadMemory(A).notes.some((n) => n.includes('RINGKASAN TES A')));
  check('ringkasan tidak masuk notes B',
    !memory.loadMemory(B).notes.some((n) => n.includes('RINGKASAN TES A')));
  check('riwayat A terpangkas ke 20', memory.loadHistory(A).length === 20);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exit(1); });
