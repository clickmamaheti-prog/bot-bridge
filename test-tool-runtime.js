// Test Universal Tool Runtime (Fase 2 perluasan). Jalankan: node test-tool-runtime.js
// Self-contained: registry + tool mock lokal, tanpa network dan tanpa .env.
const { ToolRegistry } = require('./agent/registry');
const { validateArgs, checkTool, executeTool, capabilityReport } = require('./agent/tool-runtime');
const { SkillLoader } = require('./agent/skills');
const { runAgent, parseJsonToolCall } = require('./agent/core');
const path = require('path');
const fs = require('fs');

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}

function mockRegistry() {
  const reg = new ToolRegistry({ auditLog: null });
  reg.register({
    name: 'mock_add',
    description: 'Jumlahkan dua angka (mock).',
    parameters: {
      type: 'object',
      properties: { a: { type: 'integer' }, b: { type: 'integer' }, mode: { type: 'string', enum: ['sum', 'diff'] } },
      required: ['a', 'b']
    },
    timeout: 5000, permission: 'read', skill: null,
    handler: async (args) => ({ ok: true, kind: 'text', text: String(args.mode === 'diff' ? args.a - args.b : args.a + args.b) })
  });
  reg.register({
    name: 'mock_danger',
    description: 'Tool destruktif (mock).',
    parameters: { type: 'object', properties: {} },
    timeout: 5000, permission: 'destructive', skill: null,
    handler: async () => ({ ok: true, kind: 'text', text: 'dihapus' })
  });
  reg.register({
    name: 'mock_needs_key',
    description: 'Tool butuh key (mock).',
    parameters: { type: 'object', properties: {} },
    timeout: 5000, permission: 'read', skill: null, requiresEnv: ['TES_KEY_YANG_TIDAK_ADA_XYZ'],
    handler: async () => ({ ok: true, kind: 'text', text: 'harusnya tidak sampai sini' })
  });
  reg.register({
    name: 'mock_slow',
    description: 'Tool lambat (mock, untuk timeout).',
    parameters: { type: 'object', properties: {} },
    timeout: 50, permission: 'read', skill: null,
    handler: async () => { await new Promise(r => setTimeout(r, 500)); return { ok: true, kind: 'text', text: 'telat' }; }
  });
  return reg;
}

async function main() {
  console.log('=== TEST TOOL RUNTIME ===');

  // 1. validateArgs.
  try {
    const schema = { type: 'object', properties: { q: { type: 'string' }, n: { type: 'integer' }, m: { type: 'string', enum: ['a', 'b'] } }, required: ['q'] };
    const c1 = validateArgs(schema, {});
    const c2 = validateArgs(schema, { q: 1 });
    const c3 = validateArgs(schema, { q: 'x', m: 'z' });
    const c4 = validateArgs(schema, { q: 'x', n: 2, m: 'a' });
    report('validate-args',
      !c1.ok && c1.errors.some(e => /"q"/.test(e))
        && !c2.ok && c2.errors.some(e => /string/.test(e))
        && !c3.ok && c3.errors.some(e => /salah satu/.test(e))
        && c4.ok ? 'PASS' : 'FAIL',
      `missing=${c1.errors.join(';')} | type=${c2.errors.join(';')} | enum=${c3.errors.join(';')} | valid=${c4.ok}`);
  } catch (e) { report('validate-args', 'FAIL', e.message); }

  // 2. executeTool sukses + meta durasi.
  try {
    const reg = mockRegistry();
    const r = await executeTool(reg, 'mock_add', { a: 2, b: 3 }, {});
    report('execute-success',
      r.ok && r.text === '5' && r.meta && r.meta.tool === 'mock_add' && typeof r.meta.ms === 'number' ? 'PASS' : 'FAIL',
      `text=${r.text} meta=${JSON.stringify(r.meta)}`);
  } catch (e) { report('execute-success', 'FAIL', e.message); }

  // 3. Tool tidak dikenal.
  try {
    const reg = mockRegistry();
    const r = await executeTool(reg, 'tidak_ada', {}, {});
    report('execute-unknown-tool', !r.ok && /tidak dikenal/.test(r.error) ? 'PASS' : 'FAIL', r.error || '');
  } catch (e) { report('execute-unknown-tool', 'FAIL', e.message); }

  // 4. Argumen tidak valid -> gagal jujur + validationErrors.
  try {
    const reg = mockRegistry();
    const r = await executeTool(reg, 'mock_add', { a: 'dua' }, {});
    report('execute-validation-fail',
      !r.ok && Array.isArray(r.validationErrors) && r.validationErrors.length >= 2 ? 'PASS' : 'FAIL',
      `error=${r.error}`);
  } catch (e) { report('execute-validation-fail', 'FAIL', e.message); }

  // 5. Permission destructive: tanpa approval gagal, dengan approval jalan.
  try {
    const reg = mockRegistry();
    const r1 = await executeTool(reg, 'mock_danger', {}, {});
    const r2 = await executeTool(reg, 'mock_danger', {}, {}, { approved: true });
    report('execute-permission-gate',
      !r1.ok && r1.needsApproval === true && r2.ok && r2.text === 'dihapus' ? 'PASS' : 'FAIL',
      `tanpa-approval=${r1.error} | dengan-approval ok=${r2.ok}`);
  } catch (e) { report('execute-permission-gate', 'FAIL', e.message); }

  // 6. Kredensial hilang: gagal jujur, handler tidak dipanggil.
  try {
    const reg = mockRegistry();
    const r = await executeTool(reg, 'mock_needs_key', {}, {});
    report('execute-needs-key',
      !r.ok && Array.isArray(r.needsKey) && r.needsKey.includes('TES_KEY_YANG_TIDAK_ADA_XYZ')
        && /belum dikonfigurasi/.test(r.error) ? 'PASS' : 'FAIL',
      `error=${r.error}`);
  } catch (e) { report('execute-needs-key', 'FAIL', e.message); }

  // 7. checkTool.
  try {
    const reg = mockRegistry();
    const c1 = checkTool('mock_add', reg);
    const c2 = checkTool('mock_needs_key', reg);
    const c3 = checkTool('tidak_ada', reg);
    report('check-tool',
      c1.exists && c1.available && !c2.available && c2.missingEnv.length === 1 && !c3.exists ? 'PASS' : 'FAIL',
      `add=${c1.available} needs-key=${c2.available}/${c2.missingEnv} unknown=${c3.exists}`);
  } catch (e) { report('check-tool', 'FAIL', e.message); }

  // 8. Timeout tool lambat.
  try {
    const reg = mockRegistry();
    const r = await executeTool(reg, 'mock_slow', {}, {});
    report('execute-timeout', !r.ok && /timeout/i.test(r.error || '') ? 'PASS' : 'FAIL', `error=${r.error}`);
  } catch (e) { report('execute-timeout', 'FAIL', e.message); }

  // 9. capabilityReport: tool + skill + hitungan.
  try {
    const reg = mockRegistry();
    const tmpDir = path.join('/tmp/wa-test-runtime-cap', 'skills');
    fs.mkdirSync(tmpDir, { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 's1'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 's1', 'SKILL.md'),
      '---\nname: s1\nversion: 1.0.0\ndescription: Skill tes.\ntools: [mock_add]\ndependencies: []\nenabled: true\n---\n# S1\n');
    const loader = new SkillLoader(tmpDir).load();
    const rep = capabilityReport(reg, loader);
    report('capability-report',
      rep.counts.totalTools === 4 && rep.counts.totalSkills === 1
        && rep.tools.find(t => t.name === 'mock_needs_key').available === false
        && rep.skills[0].status === 'active' ? 'PASS' : 'FAIL',
      `tools=${rep.counts.totalTools} skills=${rep.counts.totalSkills} s1=${rep.skills[0] && rep.skills[0].status}`);
  } catch (e) { report('capability-report', 'FAIL', e.message); }

  // 10. Core loop memakai runtime: runAgent + parseJsonToolCall tersedia, parser benar.
  try {
    const p1 = parseJsonToolCall('Baik.\n{"tool":"mock_add","args":{"a":1,"b":2}}');
    const p2 = parseJsonToolCall('Halo, apa kabar?');
    report('core-wiring',
      typeof runAgent === 'function' && p1 && p1.tool === 'mock_add' && !p2 ? 'PASS' : 'FAIL',
      `runAgent=${typeof runAgent} p1=${JSON.stringify(p1)}`);
  } catch (e) { report('core-wiring', 'FAIL', e.message); }

  const fail = results.filter(r => r.status === 'FAIL').length;
  console.log(`\n=== HASIL: ${results.length - fail}/${results.length} PASS, ${fail} FAIL ===`);
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
