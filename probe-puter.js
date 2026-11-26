'use strict';
// Probe cepat: apakah Claude via Puter masih punya kredit?
// Panggil chat 1 kata, laporkan sukses/gagal + pesan errornya.
const path = require('path');
const BOT_DIR = __dirname;

(async () => {
  try {
    const puter = require(path.join(BOT_DIR, 'providers/puter'));
    if (!puter.available()) {
      console.log('PROBE: PUTER TIDAK TERSEDIA (token tidak ada)');
      process.exit(1);
    }
    const res = await puter.chat({
      messages: [{ role: 'user', content: 'Jawab satu kata: tes' }],
      model: 'anthropic/claude-sonnet-5-5',
    });
    console.log('PROBE: OK, jawaban:', JSON.stringify((res.content || '').slice(0, 100)));
    process.exit(0);
  } catch (e) {
    console.log('PROBE: GAGAL:', String((e && e.message) || e).slice(0, 300));
    process.exit(1);
  }
})();
