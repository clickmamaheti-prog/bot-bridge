'use strict';
// Tes gelembung mengetik: startTyping menjaga 'composing' tetap nyala
// selama agent kerja, lalu berhenti + 'paused' saat selesai.
// Jalankan: node test-typing.js (dari folder bot, tanpa WA asli)
const fs = require('fs');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('ok   - ' + name); }
  else { fail++; console.log('FAIL - ' + name + (extra ? '\n       ' + String(extra).slice(0, 300) : '')); }
}

const src = fs.readFileSync('./index.js', 'utf8');

check('helper startTyping ada', /function startTyping\(jid\)/.test(src));
check('composing dikirim ulang tiap 4 detik', /setInterval\(tick, 4000\)/.test(src));
check('stop mematikan timer', /clearInterval\(timer\)/.test(src));
check('stop mengirim paused', /sendPresenceUpdate\('paused', jid\)/.test(src));
check('tidak ada lagi composing sekali kirim tanpa penjaga',
  !/await sock\.sendPresenceUpdate\('composing', jid\);/.test(src),
  (src.match(/sendPresenceUpdate\('composing'[^)]*\)/g) || []).join(', '));
check('4 jalur panjang memakai startTyping',
  (src.match(/const stopTyping = startTyping\(jid\);/g) || []).length === 4,
  'ketemu ' + ((src.match(/const stopTyping = startTyping\(jid\);/g) || []).length));
check('4 finally memanggil stopTyping',
  (src.match(/finally \{\s*\n\s*stopTyping\(\);/g) || []).length === 4,
  'ketemu ' + ((src.match(/finally \{\s*\n\s*stopTyping\(\);/g) || []).length));

// Simulasi perilaku helper (tanpa WA): tiru logika startTyping dengan
// sock palsu, pastikan composing berulang lalu berhenti setelah stop.
async function simulate() {
  const calls = [];
  const fakeSock = { sendPresenceUpdate: async (s) => { calls.push(s); } };
  const tick = () => { fakeSock.sendPresenceUpdate('composing', 'jid').catch(() => {}); };
  tick();
  const timer = setInterval(tick, 50);
  const stop = () => { clearInterval(timer); fakeSock.sendPresenceUpdate('paused', 'jid').catch(() => {}); };
  await new Promise((r) => setTimeout(r, 130));
  stop();
  await new Promise((r) => setTimeout(r, 120));
  const composing = calls.filter((c) => c === 'composing').length;
  check('composing berulang selama kerja', composing >= 2, 'composing=' + composing);
  check('paused dikirim sekali saat stop', calls.filter((c) => c === 'paused').length === 1, calls.join(','));
  check('tidak ada composing setelah stop', calls[calls.length - 1] === 'paused', calls.join(','));
}

simulate().then(() => {
  console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
  process.exit(fail ? 1 : 0);
});
