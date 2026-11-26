// Test Dynamic Skill Ecosystem (Fase 2). Jalankan: node test-skills-dynamic.js
// Self-contained: state di /tmp/wa-test-dynamic, fixture dari skills/.fixtures.
// Tidak menyentuh skills/ live, memory, atau network eksternal.
const fs = require('fs');
const path = require('path');

const V3_DIR = __dirname;
const TEST_DIR = '/tmp/wa-test-dynamic';

const { SkillLoader } = require('./agent/skills');
const { SkillEcosystem, BUILTIN_SKILLS } = require('./agent/skill-ecosystem');

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}

function freshSkillsDir() {
  const dir = path.join(TEST_DIR, `skills-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(V3_DIR, 'skills', 'sources.json'), path.join(dir, 'sources.json'));
  return dir;
}
function fixture(name) {
  return fs.readFileSync(path.join(V3_DIR, 'skills', '.fixtures', name, 'SKILL.md'), 'utf8');
}

async function main() {
  console.log('=== TEST SKILLS DYNAMIC ===');
  fs.mkdirSync(TEST_DIR, { recursive: true });

  // 1. Whitelist sumber dimuat (4 sumber K2).
  try {
    const eco = new SkillEcosystem({ skillsDir: path.join(V3_DIR, 'skills') });
    const { sources, error } = eco.loadSources();
    const ids = sources.map(s => s.id).sort().join(',');
    report('ecosystem-load-sources',
      sources.length === 4 && ids === 'anthropic,gemini,museai,openai' ? 'PASS' : 'FAIL',
      `${sources.length} sumber: ${ids}${error ? ' | err: ' + error : ''}`);
  } catch (e) { report('ecosystem-load-sources', 'FAIL', e.message); }

  // 2. Adapter dialek MuseAI (underscore, tanpa version, title).
  try {
    const eco = new SkillEcosystem({ skillsDir: path.join(V3_DIR, 'skills') });
    const { meta, warnings } = eco.normalizeSkillMeta(
      { name: 'apple_healthkit', title: 'Apple Health', tools: ['health-cli'] }, 'museai');
    report('normalize-museai-dialect',
      meta.name === 'apple-healthkit' && meta.version === '0.0.0-unversioned'
        && meta.description === 'Apple Health' && meta.enabled === false && warnings.length >= 2 ? 'PASS' : 'FAIL',
      `name=${meta.name} version=${meta.version} warnings=${warnings.length}`);
  } catch (e) { report('normalize-museai-dialect', 'FAIL', e.message); }

  // 3. Adaptasi skill bagus: valid, default nonaktif.
  try {
    const eco = new SkillEcosystem({ skillsDir: path.join(V3_DIR, 'skills') });
    const r = eco.adaptSkillText(fixture('good-skill'), 'anthropic');
    report('adapt-good-skill',
      r.errors.length === 0 && r.meta.name === 'good-skill' && r.text.includes('enabled: false') ? 'PASS' : 'FAIL',
      `errors=${r.errors.join(';') || 'none'} warnings=${r.warnings.length}`);
  } catch (e) { report('adapt-good-skill', 'FAIL', e.message); }

  // 4. Alur instalasi lengkap: request -> approve -> aktif -> readiness -> nonaktif -> hapus -> rollback.
  try {
    const dir = freshSkillsDir();
    const eco = new SkillEcosystem({ skillsDir: dir });
    const req = eco.requestInstall({ source: 'anthropic', skill: 'good-skill', skillText: fixture('good-skill') });
    const step1 = req.ok && req.status === 'pending' && req.verdict === 'ok';
    const appr = eco.approveInstall(req.id);
    const step2 = appr.ok && appr.enabled === false && fs.existsSync(path.join(dir, 'good-skill', 'SKILL.md'));
    const loader = new SkillLoader(dir).load();
    const loaded = loader.get('good-skill');
    const step3 = !!loaded && loaded.enabled === false;
    const act = eco.activateSkill('good-skill');
    const ready = eco.readiness('good-skill', new SkillLoader(dir).load(), ['web_search', 'create_document']);
    const step4 = act.ok && ready.ready === true && ready.status === 'active';
    const deact = eco.deactivateSkill('good-skill');
    const step5 = deact.ok && eco.readiness('good-skill', new SkillLoader(dir).load(), ['web_search']).status === 'disabled';
    const rem = eco.removeSkill('good-skill');
    const step6 = rem.ok && !fs.existsSync(path.join(dir, 'good-skill'));
    const roll = eco.rollbackInstall('good-skill');
    const step7 = roll.ok && fs.existsSync(path.join(dir, 'good-skill', 'SKILL.md'));
    report('install-full-flow',
      step1 && step2 && step3 && step4 && step5 && step6 && step7 ? 'PASS' : 'FAIL',
      `request=${step1} approve=${step2} loaded-disabled=${step3} activate-ready=${step4} deactivate=${step5} remove=${step6} rollback=${step7}`);
  } catch (e) { report('install-full-flow', 'FAIL', e.message); }

  // 5. Skill berbahaya: request langsung ditolak (deny).
  try {
    const eco = new SkillEcosystem({ skillsDir: freshSkillsDir() });
    const r = eco.requestInstall({ source: 'anthropic', skill: 'dangerous-env-skill', skillText: fixture('dangerous-env-skill') });
    report('install-dangerous-rejected',
      !r.ok && r.status === 'rejected' && r.verdict === 'deny' ? 'PASS' : 'FAIL',
      `status=${r.status} verdict=${r.verdict}`);
  } catch (e) { report('install-dangerous-rejected', 'FAIL', e.message); }

  // 6. Skill invalid (tanpa description): ditolak validasi.
  try {
    const eco = new SkillEcosystem({ skillsDir: freshSkillsDir() });
    const r = eco.requestInstall({ source: 'anthropic', skill: 'invalid-skill', skillText: fixture('invalid-skill') });
    report('install-invalid-rejected',
      !r.ok && r.status === 'rejected' && (r.errors || []).length > 0 ? 'PASS' : 'FAIL',
      `status=${r.status} errors=${(r.errors || []).join(';')}`);
  } catch (e) { report('install-invalid-rejected', 'FAIL', e.message); }

  // 7. Sumber di luar whitelist: ditolak.
  try {
    const eco = new SkillEcosystem({ skillsDir: freshSkillsDir() });
    const r = eco.requestInstall({ source: 'repo-sembarang', skill: 'x', skillText: fixture('good-skill') });
    report('install-unknown-source',
      !r.ok && /whitelist/.test(r.error || '') ? 'PASS' : 'FAIL', r.error || JSON.stringify(r));
  } catch (e) { report('install-unknown-source', 'FAIL', e.message); }

  // 8. Skill bawaan tidak boleh dihapus.
  try {
    const eco = new SkillEcosystem({ skillsDir: freshSkillsDir() });
    const bad = [];
    for (const b of BUILTIN_SKILLS) {
      const r = eco.removeSkill(b);
      if (r.ok) bad.push(b);
    }
    report('remove-builtin-refused',
      BUILTIN_SKILLS.length === 8 && bad.length === 0 ? 'PASS' : 'FAIL',
      `builtins=${BUILTIN_SKILLS.length} lolos-hapus=${bad.join(',') || 'none'}`);
  } catch (e) { report('remove-builtin-refused', 'FAIL', e.message); }

  // 9. Update + rollback versi.
  try {
    const dir = freshSkillsDir();
    const eco = new SkillEcosystem({ skillsDir: dir });
    const req = eco.requestInstall({ source: 'gemini', skill: 'good-skill', skillText: fixture('good-skill') });
    eco.approveInstall(req.id);
    const v2 = fixture('good-skill').replace('version: 1.0.0', 'version: 1.1.0');
    const upd = eco.updateSkill('good-skill', v2);
    const afterUpd = fs.readFileSync(path.join(dir, 'good-skill', 'SKILL.md'), 'utf8');
    const step1 = upd.ok && upd.version === '1.1.0' && /version: 1\.1\.0/.test(afterUpd) && fs.existsSync(upd.backupPath);
    const roll = eco.rollbackInstall('good-skill');
    const afterRoll = fs.readFileSync(path.join(dir, 'good-skill', 'SKILL.md'), 'utf8');
    const step2 = roll.ok && /version: 1\.0\.0/.test(afterRoll);
    report('update-and-rollback', step1 && step2 ? 'PASS' : 'FAIL', `update=${step1} rollback=${step2}`);
  } catch (e) { report('update-and-rollback', 'FAIL', e.message); }

  // 10. Readiness: tool hilang + skill tidak ada.
  try {
    const dir = freshSkillsDir();
    const eco = new SkillEcosystem({ skillsDir: dir });
    const req = eco.requestInstall({ source: 'anthropic', skill: 'good-skill', skillText: fixture('good-skill') });
    eco.approveInstall(req.id);
    eco.activateSkill('good-skill');
    const r1 = eco.readiness('good-skill', new SkillLoader(dir).load(), ['create_document']);
    const r2 = eco.readiness('tidak-ada', new SkillLoader(dir).load(), []);
    report('readiness-missing-tools',
      r1.missingTools.includes('web_search') && r1.ready === false && r1.status === 'missing-tools'
        && r2.status === 'not-found' ? 'PASS' : 'FAIL',
      `r1=${r1.status}/${r1.missingTools.join(',')} r2=${r2.status}`);
  } catch (e) { report('readiness-missing-tools', 'FAIL', e.message); }

  // 11. Folder titik diabaikan loader (tanpa error noisy).
  try {
    const dir = freshSkillsDir();
    fs.mkdirSync(path.join(dir, '.fixtures', 'x'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.fixtures', 'x', 'SKILL.md'), fixture('good-skill'));
    fs.mkdirSync(path.join(dir, 'real-skill'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'real-skill', 'SKILL.md'), fixture('good-skill'));
    const loader = new SkillLoader(dir).load();
    report('dot-folders-ignored',
      loader.list().length === 1 && loader.list()[0].name === 'good-skill' && loader.errors.length === 0 ? 'PASS' : 'FAIL',
      `loaded=${loader.list().map(s => s.name).join(',')} errors=${loader.errors.join('|') || 'none'}`);
  } catch (e) { report('dot-folders-ignored', 'FAIL', e.message); }

  // 12. Alur tolak: reject -> approve gagal.
  try {
    const eco = new SkillEcosystem({ skillsDir: freshSkillsDir() });
    const req = eco.requestInstall({ source: 'openai', skill: 'good-skill', skillText: fixture('good-skill') });
    const rej = eco.rejectInstall(req.id, 'belum direview');
    const appr = eco.approveInstall(req.id);
    report('reject-flow',
      req.ok && rej.ok && rej.status === 'rejected' && !appr.ok ? 'PASS' : 'FAIL',
      `reject=${rej.ok} approve-after-reject=${appr.ok}`);
  } catch (e) { report('reject-flow', 'FAIL', e.message); }

  // 13. Parser frontmatter: deskripsi dikutip multi-baris (gaya Anthropic)
  // + block scalar | — baris lanjutan tidak boleh jadi key palsu.
  try {
    const eco = new SkillEcosystem({ skillsDir: freshSkillsDir() });
    const textQ = '---\nname: multi-line-skill\nversion: 1.0.0\ndescription: "Pakai skill ini saat butuh\n  membaca dokumen dan membuat\n  ringkasan singkat."\ntools: [web_search]\ndependencies: []\n---\n# Multi\n';
    const rQ = eco.adaptSkillText(textQ, 'anthropic');
    const descOk = rQ.meta.description && rQ.meta.description.includes('membaca dokumen')
      && rQ.meta.description.includes('ringkasan singkat');
    const textB = '---\nname: block-skill\nversion: 1.0.0\ndescription: |\n  Baris satu.\n  Baris dua.\ntools: []\n---\n# B\n';
    const rB = eco.adaptSkillText(textB, 'anthropic');
    const blockOk = rB.meta.description && rB.meta.description.includes('Baris satu.')
      && rB.meta.description.includes('Baris dua.');
    report('adapt-multiline-description',
      rQ.errors.length === 0 && descOk && !('membaca' in rQ.meta)
        && rB.errors.length === 0 && blockOk ? 'PASS' : 'FAIL',
      `quoted=${(rQ.meta.description || '').slice(0, 60)} | block=${(rB.meta.description || '').replace(/\n/g, ' / ').slice(0, 40)}`);
  } catch (e) { report('adapt-multiline-description', 'FAIL', e.message); }

  const fail = results.filter(r => r.status === 'FAIL').length;
  console.log(`\n=== HASIL: ${results.length - fail}/${results.length} PASS, ${fail} FAIL ===`);
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
