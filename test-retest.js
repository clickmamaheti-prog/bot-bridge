// Retest fokus v4: read_pdf + open_page + screenshot setelah perbaikan.
// Jalankan di container: node test-retest.js (dari folder bot).
// Key dibaca dari .env bot (tidak pernah dicetak).
const fs = require('fs');
const path = require('path');

const BOT_DIR = 'folder bot';
const TEST_DIR = '/tmp/wa-test2';
for (const line of fs.readFileSync(path.join(BOT_DIR, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z_]+)="([^"]*)"$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
process.env.WA_BOT_DIR = TEST_DIR;

const { ToolRegistry } = require('./agent/registry');
const { SkillLoader } = require('./agent/skills');
const { JobQueue } = require('./agent/jobs');
const memory = require('./agent/memory');
const { registerAll } = require('./tools');

async function main() {
  console.log('=== RETEST v4 (pdf + browser) ===');
  const registry = new ToolRegistry({ auditLog: path.join(TEST_DIR, 'audit-retest.log') });
  registerAll(registry);
  const skills = new SkillLoader(path.join(BOT_DIR, 'skills')).load();
  const jobs = new JobQueue({ jobsDir: path.join(TEST_DIR, 'jobs'), onComplete: async () => {} });
  const ctx = {
    jid: 'test-user@lid', imagesDir: path.join(TEST_DIR, 'images'),
    filesDir: path.join(TEST_DIR, 'files'), jobs, registry, skills,
    memory, history: memory, sendMessage: null, sendImage: null, sendFile: null
  };

  try {
    const r = await registry.execute('read_pdf', { filename: 'tes.pdf' }, ctx);
    console.log(r.ok && /Hello PDF World/.test(r.text || '') ? '[PASS] tool-read_pdf' : '[FAIL] tool-read_pdf', '—',
      r.ok ? `pages=${r.data.pages}, text=${(r.text || '').slice(0, 60)}` : r.error);
  } catch (e) { console.log('[FAIL] tool-read_pdf —', e.message); }

  try {
    const r = await registry.execute('open_page', { url: 'https://example.com' }, ctx);
    console.log(r.ok && /Example/i.test(r.text || '') ? '[PASS] tool-open_page' : '[FAIL] tool-open_page', '—',
      r.ok ? `mode=${r.data && r.data.mode}, title=${(r.data && r.data.title) || ''}` : r.error);
  } catch (e) { console.log('[FAIL] tool-open_page —', e.message); }

  try {
    const r = await registry.execute('open_page', { url: 'https://example.com', screenshot: true }, ctx);
    const ok = r.ok && r.kind === 'image' && fs.existsSync(r.file);
    const png = ok ? fs.readFileSync(r.file).slice(0, 8) : null;
    const isPng = png && png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47;
    console.log(ok && isPng ? '[PASS] tool-browser-screenshot' : '[FAIL] tool-browser-screenshot', '—',
      ok ? `${r.file}, ${fs.statSync(r.file).size} bytes, PNG=${isPng}` : (r.error || 'bukan image'));
  } catch (e) { console.log('[FAIL] tool-browser-screenshot —', e.message); }
  console.log('=== SELESAI ===');
}

main().catch(e => { console.error('HARNESS ERROR:', e); process.exit(1); });
