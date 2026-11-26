// Test harness bot v4 (Autonomous Agent). Jalankan di container:
//   node test-agent2.js
// State diisolasi ke /tmp/wa-test2 (tidak menyentuh history/memory bot live).
// Key dibaca dari .env bot (tidak pernah dicetak).
const fs = require('fs');
const path = require('path');

const BOT_DIR = __dirname;
const TEST_DIR = '/tmp/wa-test2';
const V4_DIR = __dirname;

for (const line of fs.readFileSync(path.join(BOT_DIR, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)="([^"]*)"$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
process.env.WA_BOT_DIR = TEST_DIR;
for (const d of ['', 'skills', 'jobs', 'files', 'images']) {
  fs.mkdirSync(path.join(TEST_DIR, d), { recursive: true });
}

const memory = require('./agent/memory');
const { SkillLoader } = require('./agent/skills');
const { ToolRegistry } = require('./agent/registry');
const { JobQueue } = require('./agent/jobs');
const { runAgent } = require('./agent/core');
const providers = require('./providers');
const { registerAll } = require('./tools');

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// PDF minimal yang valid (offset xref dihitung) untuk tes read_pdf.
function makeMinimalPdf(text) {
  const safe = String(text).replace(/[()\\]/g, (c) => '\\' + c);
  const content = `BT /F1 24 Tf 100 700 Td (${safe}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = Buffer.byteLength(pdf);
  pdf += 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

async function main() {
  console.log('=== BOT v4 TEST HARNESS (Autonomous Agent) ===');

  const registry = new ToolRegistry({ auditLog: path.join(TEST_DIR, 'audit.log') });
  registerAll(registry);
  const skills = new SkillLoader(path.join(V4_DIR, 'skills')).load();
  const jobs = new JobQueue({ jobsDir: path.join(TEST_DIR, 'jobs'), onComplete: async () => {} });
  const ctx = {
    jid: 'test-user@lid', imagesDir: path.join(TEST_DIR, 'images'),
    filesDir: path.join(TEST_DIR, 'files'), jobs, registry, skills,
    memory, history: memory, sendMessage: null, sendImage: null, sendFile: null
  };
  const agentDeps = {
    registry, skills, memory, jobs,
    basePrompt: 'Kamu asisten. Jawab singkat.',
    imagesDir: path.join(TEST_DIR, 'images'), filesDir: path.join(TEST_DIR, 'files'),
    sendMessage: null, sendImage: null, sendFile: null
  };

  // ---- 1. Skill discovery (7 skill, termasuk browser-automation) ----
  try {
    const names = skills.list().map(s => s.name).sort();
    report('skill-discovery-v4', names.length >= 7 && names.includes('browser-automation') ? 'PASS' : 'FAIL',
      `${names.length} skills: ${names.join(',')}; errors: ${skills.errors.length}`);
    report('registry-tools-v4', registry.list().length >= 21 ? 'PASS' : 'FAIL',
      `${registry.list().length} tools: ${registry.list().map(t => t.name).join(',')}`);
  } catch (e) { report('skill-discovery-v4', 'FAIL', e.message); }

  // ---- 2. Provider matrix (Exa + Firecrawl harus ok) ----
  try {
    const list = providers.list();
    const exa = list.find(p => p.id === 'exa');
    const fc = list.find(p => p.id === 'firecrawl');
    report('provider-matrix-v4', exa && exa.available && fc && fc.available ? 'PASS' : 'FAIL',
      list.map(p => `${p.id}:${p.available ? 'ok' : 'no-key'}`).join(', '));
  } catch (e) { report('provider-matrix-v4', 'FAIL', e.message); }

  // ---- 3. reload_skills + enable/disable ----
  try {
    const tmpSkill = path.join(V4_DIR, 'skills', 'tes-reload');
    fs.mkdirSync(tmpSkill, { recursive: true });
    fs.writeFileSync(path.join(tmpSkill, 'SKILL.md'),
      '---\nname: tes-reload\nversion: 0.1.0\ndescription: Skill tes reload.\ntools: []\ndependencies: []\nenabled: true\n---\n# Tes Reload\n');
    const r1 = await registry.execute('reload_skills', {}, ctx);
    const found = !!skills.get('tes-reload');
    const r2 = await registry.execute('disable_skill', { name: 'tes-reload' }, ctx);
    const disabled = skills.get('tes-reload') && skills.get('tes-reload').enabled === false;
    const r3 = await registry.execute('enable_skill', { name: 'tes-reload' }, ctx);
    const enabled = skills.get('tes-reload') && skills.get('tes-reload').enabled === true;
    fs.rmSync(tmpSkill, { recursive: true, force: true });
    await registry.execute('reload_skills', {}, ctx);
    report('skill-reload-enable-disable', r1.ok && found && r2.ok && disabled && r3.ok && enabled ? 'PASS' : 'FAIL',
      `reload=${r1.ok}, found=${found}, disable=${disabled}, enable=${enabled}`);
  } catch (e) { report('skill-reload-enable-disable', 'FAIL', e.message); }

  // ---- 4. job_status + cancel_job ----
  try {
    const job = jobs.create({ type: 'test', label: 'Tes job', ownerJid: 'test-user@lid', payload: {} });
    const s1 = await registry.execute('job_status', { job_id: job.id }, ctx);
    const s2 = await registry.execute('job_status', {}, ctx);
    const c = await registry.execute('cancel_job', { job_id: job.id }, ctx);
    const after = jobs.get(job.id);
    report('job-status-cancel', s1.ok && s2.ok && c.ok && after.status === 'cancelled' ? 'PASS' : 'FAIL',
      `status=${s1.ok}, list=${s2.ok}, cancel=${c.ok}, final=${after && after.status}`);
  } catch (e) { report('job-status-cancel', 'FAIL', e.message); }

  // ---- 5. list_files ----
  try {
    fs.writeFileSync(path.join(TEST_DIR, 'files', 'daftar-tes.md'), '# Daftar Tes\n');
    const r = await registry.execute('list_files', {}, ctx);
    report('tool-list_files', r.ok && /daftar-tes\.md/.test(r.text || '') ? 'PASS' : 'FAIL',
      r.ok ? r.text.split('\n').slice(0, 3).join(' | ') : r.error);
  } catch (e) { report('tool-list_files', 'FAIL', e.message); }

  // ---- 6. PDF read (PDF minimal buatan harness) ----
  try {
    fs.writeFileSync(path.join(TEST_DIR, 'files', 'tes.pdf'), makeMinimalPdf('Hello PDF World'));
    const r = await registry.execute('read_pdf', { filename: 'tes.pdf' }, ctx);
    report('tool-read_pdf', r.ok && /Hello PDF World/.test(r.text || '') ? 'PASS' : 'FAIL',
      r.ok ? `pages=${r.data.pages}, text=${(r.text || '').slice(0, 60)}` : r.error);
  } catch (e) { report('tool-read_pdf', 'FAIL', e.message); }

  // ---- 7. DOCX round-trip ----
  try {
    const r = await registry.execute('create_docx', { filename: 'tes.docx', content: '# Laporan Tes\nHalo DOCX dunia.' }, ctx);
    const ok = r.ok && r.kind === 'file' && fs.existsSync(r.file);
    const magic = ok ? fs.readFileSync(r.file).slice(0, 2).toString() : '';
    report('tool-create_docx', ok && magic === 'PK' && fs.statSync(r.file).size > 1000 ? 'PASS' : 'FAIL',
      ok ? `${r.file}, ${fs.statSync(r.file).size} bytes, magic=${magic}` : r.error);
  } catch (e) { report('tool-create_docx', 'FAIL', e.message); }

  // ---- 8. XLSX round-trip ----
  try {
    const c = await registry.execute('create_xlsx', { filename: 'tes.xlsx', rows: [['Nama', 'Umur'], ['Reza', 36], ['Mochi', 2]] }, ctx);
    const rd = await registry.execute('read_xlsx', { filename: 'tes.xlsx' }, ctx);
    report('tool-xlsx-roundtrip', c.ok && rd.ok && /Reza/.test(rd.text || '') && /Mochi/.test(rd.text || '') ? 'PASS' : 'FAIL',
      rd.ok ? `isi: ${(rd.text || '').replace(/\n/g, ' | ').slice(0, 100)}` : (c.error || rd.error));
  } catch (e) { report('tool-xlsx-roundtrip', 'FAIL', e.message); }

  // ---- 9. Browser: open_page (Playwright bila Chromium siap, fetch bila belum) ----
  try {
    const r = await registry.execute('open_page', { url: 'https://example.com' }, ctx);
    report('tool-open_page', r.ok && /Example/i.test(r.text || '') ? 'PASS' : 'FAIL',
      r.ok ? `mode=${r.data && r.data.mode}, title=${(r.data && r.data.title) || ''}, ${(r.text || '').length} chars` : r.error);
  } catch (e) { report('tool-open_page', 'FAIL', e.message); }

  // ---- 10. Browser screenshot (hanya bila Chromium siap) ----
  try {
    const r = await registry.execute('open_page', { url: 'https://example.com', screenshot: true }, ctx);
    const ok = r.ok && r.kind === 'image' && fs.existsSync(r.file);
    const png = ok ? fs.readFileSync(r.file).slice(0, 8) : null;
    const isPng = png && png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47;
    report('tool-browser-screenshot', ok && isPng ? 'PASS' : (r.ok ? 'INFO' : 'FAIL'),
      ok ? `${r.file}, ${fs.statSync(r.file).size} bytes, PNG=${isPng}` : (r.error || 'bukan image'));
  } catch (e) { report('tool-browser-screenshot', 'FAIL', e.message); }

  // ---- 11. Agent multi-step end-to-end (nyata): riset -> file laporan ----
  try {
    const answer = await runAgent({
      userText: 'Cari berita AI terbaru, lalu buatkan ringkasannya sebagai file laporan.md',
      jid: 'test-agent-e2e@lid',
      deps: agentDeps
    });
    const f = path.join(TEST_DIR, 'files', 'laporan.md');
    const exists = fs.existsSync(f);
    const content = exists ? fs.readFileSync(f, 'utf8') : '';
    report('agent-e2e-research-to-file',
      answer.kind === 'file' && exists && content.length > 100 ? 'PASS' : 'FAIL',
      `kind=${answer.kind}, file=${exists ? f + ' (' + content.length + ' chars)' : 'TIDAK ADA'}, text=${(answer.text || answer.caption || '').slice(0, 100)}`);
  } catch (e) { report('agent-e2e-research-to-file', 'FAIL', e.message.slice(0, 300)); }

  // ---- 12. Agent bahasa alami tanpa slash: gambar ----
  try {
    const answer = await runAgent({
      userText: 'buatkan gambar kucing oren di pantai',
      jid: 'test-agent-img@lid',
      deps: agentDeps
    });
    const ok = answer.kind === 'image' && fs.existsSync(answer.file);
    report('agent-nl-image', ok ? 'PASS' : 'FAIL',
      `kind=${answer.kind}, file=${ok ? answer.file + ' (' + fs.statSync(answer.file).size + ' bytes)' : '-'}, provider=${answer.provider || '-'}`);
  } catch (e) { report('agent-nl-image', 'FAIL', e.message.slice(0, 300)); }

  // ---- 13. Agent tanya progres job (konteks tugas berjalan) ----
  try {
    const job = jobs.create({ type: 'test', label: 'Video tes progres', ownerJid: 'test-agent-job@lid', payload: {} });
    jobs.update(job.id, { status: 'running', progress: 42 });
    const answer = await runAgent({
      userText: 'gimana progres videonya?',
      jid: 'test-agent-job@lid',
      deps: agentDeps
    });
    const mentions = /42|running|berjalan|progres/i.test(answer.text || '');
    report('agent-job-progress', mentions ? 'PASS' : 'INFO',
      `text=${(answer.text || '').slice(0, 160)}`);
    jobs.update(job.id, { status: 'cancelled', error: 'tes selesai' });
  } catch (e) { report('agent-job-progress', 'FAIL', e.message.slice(0, 300)); }

  // ---- 14. Agent pemulihan kegagalan (query obscure) ----
  try {
    const r = await registry.execute('web_search', { query: 'zxqvkj asdfghjkl nonsense' }, ctx);
    report('tool-web_search-obscure-v4', !r.ok ? 'EXPECTED-FAIL' : 'INFO',
      r.ok ? `provider=${r.data.provider}, ${r.data.results.length} hasil` : r.error);
  } catch (e) { report('tool-web_search-obscure-v4', 'FAIL', e.message); }

  console.log('\n=== RINGKASAN ===');
  const counts = {};
  for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
  console.log(JSON.stringify(counts));
  const failed = results.filter(r => r.status === 'FAIL');
  if (failed.length) console.log('GAGAL:', failed.map(f => f.name).join(', '));
  else console.log('Tidak ada FAIL (EXPECTED-FAIL / NEEDS-KEY / INFO adalah hasil yang diharapkan).');
}

main().catch(e => { console.error('HARNESS ERROR:', e); process.exit(1); });
