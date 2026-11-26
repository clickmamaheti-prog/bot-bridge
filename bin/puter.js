// Puter CLI untuk VPS bot: pakai provider Puter (multi-token fallback).
// Cara pakai (dari folder bot):
//   node bin/puter.js chat "halo" [--model anthropic/claude-sonnet-5-5]
//   node bin/puter.js image "kucing oren" [--out out.png]
//   node bin/puter.js edit foto.jpg "ubah jadi kartun" [--out hasil.png]
//   node bin/puter.js video "ombak di pantai" [--out out.mp4]
//   node bin/puter.js models [--search claude]
// Token dibaca dari env PUTER_AUTH_TOKEN[_2.._5] (sudah ada di .env bot).
const fs = require('fs');
const path = require('path');
const puter = require('../providers/puter');

function arg(name, def) {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return def;
}
function positional(n) {
  return process.argv.slice(2).filter((a) => !a.startsWith('--'))[n];
}

(async () => {
  const cmd = process.argv[2];
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log('Puter CLI — chat | image | edit | video | models');
    console.log('  chat "teks" [--model <id>]');
    console.log('  image "prompt" [--out file.png]');
    console.log('  edit <file> "instruksi" [--out file.png]');
    console.log('  video "prompt" [--out file.mp4]');
    console.log('  models [--search <kata>]');
    process.exit(0);
  }
  if (!puter.available()) {
    console.error('PUTER_AUTH_TOKEN tidak ada di env.');
    process.exit(1);
  }
  if (cmd === 'chat') {
    const prompt = positional(1) || '';
    const model = arg('--model', undefined);
    const res = await puter.chat({
      messages: [{ role: 'user', content: prompt }],
      model,
    });
    console.log(res.content || '');
    if (res.usage) console.error('usage:', JSON.stringify(res.usage));
    process.exit(0);
  }
  if (cmd === 'image') {
    const prompt = positional(1) || '';
    const out = arg('--out', `puter-image-${Date.now()}.png`);
    const img = await puter.image({ prompt });
    fs.writeFileSync(out, img.buffer);
    console.log('OK', out, img.mime, img.buffer.length, 'bytes');
    process.exit(0);
  }
  if (cmd === 'edit') {
    const file = positional(1) || '';
    const prompt = positional(2) || '';
    const out = arg('--out', `puter-edit-${Date.now()}.png`);
    if (!fs.existsSync(file)) { console.error('File tidak ada:', file); process.exit(1); }
    const img = await puter.editImage({ imagePath: path.resolve(file), prompt });
    fs.writeFileSync(out, img.buffer);
    console.log('OK', out, img.mime, img.buffer.length, 'bytes');
    process.exit(0);
  }
  if (cmd === 'video') {
    const prompt = positional(1) || '';
    const out = arg('--out', `puter-video-${Date.now()}.mp4`);
    const vid = await puter.video({ prompt });
    fs.writeFileSync(out, vid.buffer);
    console.log('OK', out, vid.mime, vid.buffer.length, 'bytes');
    process.exit(0);
  }
  if (cmd === 'models') {
    const q = (arg('--search', '') || '').toLowerCase();
    // listModels lewat SDK langsung (provider tidak mengeksposnya).
    const { init } = require('@heyputer/puter.js/src/init.cjs');
    const tokens = [];
    for (let i = 1; i <= 5; i++) {
      const t = process.env[i === 1 ? 'PUTER_AUTH_TOKEN' : `PUTER_AUTH_TOKEN_${i}`];
      if (t) tokens.push(t);
    }
    const client = init(tokens[0]);
    const models = await client.ai.listModels();
    const list = (models || []).map((m) => (typeof m === 'string' ? m : m.id || m.model || String(m)));
    const filtered = q ? list.filter((m) => m.toLowerCase().includes(q)) : list;
    console.log('count:', filtered.length);
    filtered.slice(0, 200).forEach((m) => console.log(' ', m));
    process.exit(0);
  }
  console.error('Perintah tidak dikenal:', cmd);
  process.exit(1);
})().catch((e) => { console.error('GAGAL:', e?.message || String(e)); process.exit(1); });
