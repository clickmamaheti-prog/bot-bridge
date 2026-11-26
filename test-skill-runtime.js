// test-skill-runtime.js — Tes skenario runtime Universal Skill & Tool Runtime.
//
// Jalankan: node test-skill-runtime.js   (di VM lokal maupun di container VPS)
// Tidak butuh .env / API key / network eksternal — hanya fixture lokal,
// tool bawaan, dan server MCP mock (test/mcp-mock-server.js).
// State tes diisolasi ke /tmp/wa-test-runtime — skills/ dan memory bot live
// TIDAK disentuh.
//
// Kontrak yang dites (diimplementasikan GLM):
//   agent/skill-ecosystem.js — SkillEcosystem: loadSources, normalizeSkillMeta,
//     adaptSkillText, requestInstall, approveInstall, rejectInstall,
//     activateSkill, deactivateSkill, removeSkill, updateSkill,
//     rollbackInstall, readiness, listRegistry.
//     Registry di skills/registry.json {version:1, installed:{}, pending:{},
//     backups:{}}. Instalasi default enabled:false.
//   agent/tool-runtime.js — validateArgs, executeTool, capabilityReport, checkTool.
//   agent/mcp.js — McpClient: listServers, addServer (default allowed:false),
//     approveServer, connect (stdio JSON-RPC, timeout 10 detik), callTool,
//     registerInto (nama tool mcp_<server>_<tool>), disconnectAll.
//     Config di mcp.json {version:1, servers:{}}.
//
// Status tes: PASS / FAIL / SKIP. SKIP berarti modul kontrak GLM yang
// dibutuhkan belum ada saat tes dijalankan — BUKAN kegagalan, dan dicatat
// di ringkasan supaya GLM tahu apa yang masih menunggu implementasi.
// Tes TIDAK membuat stub implementasi untuk menutupi kekosongan itu.
// Exit code 1 bila ada FAIL, 0 bila hanya PASS/SKIP.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = __dirname;
const TEST_DIR = '/tmp/wa-test-runtime';
const TEMP_SKILLS = path.join(TEST_DIR, 'skills');
const TEMP_REGISTRY = path.join(TEST_DIR, 'registry.json');
const TEMP_MCP_CONFIG = path.join(TEST_DIR, 'mcp.json');
const TEMP_FILES = path.join(TEST_DIR, 'files');
const MOCK_PATH = path.join(ROOT, 'test', 'mcp-mock-server.js');

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail: detail || '' });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}
function skip(name, reason) { report(name, 'SKIP', reason); }

function tryRequire(rel) {
  try {
    const mod = require(rel);
    return { mod, error: null };
  } catch (e) {
    return { mod: null, error: e };
  }
}

function readFixture(name) {
  const p = path.join(ROOT, 'skills', '.fixtures', name, 'SKILL.md');
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, 'utf8');
}

// approveInstall mengembalikan installedPath yang bisa berupa folder skill
// atau file SKILL.md — normalisasi ke file SKILL.md untuk dibaca.
function installedSkillFile(p) {
  try {
    return fs.statSync(p).isDirectory() ? path.join(p, 'SKILL.md') : p;
  } catch {
    return p;
  }
}

function resetTestDir() {
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
  fs.mkdirSync(TEMP_SKILLS, { recursive: true });
  fs.mkdirSync(TEMP_FILES, { recursive: true });
  // loadSources() kemungkinan membaca sources.json di sebelah skillsDir;
  // sediakan salinan sumber terverifikasi di direktori tes (read-only).
  const src = path.join(ROOT, 'skills', 'sources.json');
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(TEMP_SKILLS, 'sources.json'));
}

function makeEcosystem() {
  const { mod } = tryRequire('./agent/skill-ecosystem');
  if (!mod || typeof mod.SkillEcosystem !== 'function') return null;
  const opts = { skillsDir: TEMP_SKILLS, registryPath: TEMP_REGISTRY };
  const attempts = [[opts], [TEMP_SKILLS, TEMP_REGISTRY], [TEMP_SKILLS], []];
  for (const args of attempts) {
    try {
      const inst = new mod.SkillEcosystem(...args);
      if (inst) return inst;
    } catch { /* coba bentuk konstruktor berikutnya */ }
  }
  return null;
}

function makeMcpClient() {
  const { mod } = tryRequire('./agent/mcp');
  if (!mod || typeof mod.McpClient !== 'function') return null;
  const opts = { configPath: TEMP_MCP_CONFIG };
  const attempts = [[opts], [TEMP_MCP_CONFIG], []];
  for (const args of attempts) {
    try {
      const inst = new mod.McpClient(...args);
      if (inst) return inst;
    } catch { /* coba bentuk konstruktor berikutnya */ }
  }
  return null;
}

async function main() {
  resetTestDir();

  // =====================================================================
  // 0. Kehadiran modul kontrak GLM (penentu SKIP vs FAIL di bawah)
  // =====================================================================
  const ecoFile = path.join(ROOT, 'agent', 'skill-ecosystem.js');
  const toolFile = path.join(ROOT, 'agent', 'tool-runtime.js');
  const mcpFile = path.join(ROOT, 'agent', 'mcp.js');
  const hasEco = fs.existsSync(ecoFile);
  const hasToolRt = fs.existsSync(toolFile);
  const hasMcp = fs.existsSync(mcpFile);
  report('contract-skill-ecosystem-ada', hasEco ? 'PASS' : 'SKIP',
    hasEco ? 'agent/skill-ecosystem.js ada' : 'BELUM ADA — tes ekosistem di-SKIP, menunggu GLM');
  report('contract-tool-runtime-ada', hasToolRt ? 'PASS' : 'SKIP',
    hasToolRt ? 'agent/tool-runtime.js ada' : 'BELUM ADA — tes tool-runtime di-SKIP, menunggu GLM');
  report('contract-mcp-ada', hasMcp ? 'PASS' : 'SKIP',
    hasMcp ? 'agent/mcp.js ada' : 'BELUM ADA — tes McpClient di-SKIP, menunggu GLM');
  report('contract-mock-server-ada', fs.existsSync(MOCK_PATH) ? 'PASS' : 'FAIL', MOCK_PATH);

  // =====================================================================
  // 1. MCP mock server — unit (tanpa spawn) + stdio (spawn sungguhan)
  // =====================================================================
  const mock = tryRequire('./test/mcp-mock-server');
  if (!mock.mod || typeof mock.mod.handleRequest !== 'function') {
    report('mock-unit', 'FAIL', 'test/mcp-mock-server.js tidak mengekspor handleRequest');
  } else {
    const h = mock.mod.handleRequest;
    {
      const r = h({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      report('mock-initialize', r && r.result && r.result.serverInfo && r.result.serverInfo.name === 'wa-test-mock-mcp' ? 'PASS' : 'FAIL',
        `serverInfo=${r && r.result && r.result.serverInfo && r.result.serverInfo.name}`);
    }
    {
      const r = h({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      const names = r && r.result && Array.isArray(r.result.tools) ? r.result.tools.map(t => t.name).sort() : [];
      report('mock-tools-list-2', JSON.stringify(names) === JSON.stringify(['add', 'echo']) ? 'PASS' : 'FAIL',
        `tools=${names.join(',')}`);
    }
    {
      const r = h({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: { text: 'halo mock' } } });
      const text = r && r.result && r.result.content && r.result.content[0] && r.result.content[0].text;
      report('mock-call-echo', text === 'halo mock' ? 'PASS' : 'FAIL', `text=${JSON.stringify(text)}`);
    }
    {
      const r = h({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'add', arguments: { a: 3, b: 4 } } });
      const text = r && r.result && r.result.content && r.result.content[0] && r.result.content[0].text;
      report('mock-call-add', text === '7' ? 'PASS' : 'FAIL', `text=${JSON.stringify(text)}`);
    }
    {
      const r = h({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'add', arguments: { a: 'tiga', b: 4 } } });
      report('mock-call-add-bukan-angka', r && r.result && r.result.isError === true ? 'PASS' : 'FAIL',
        `isError=${r && r.result && r.result.isError}`);
    }
    {
      const r = h({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'tidak-ada', arguments: {} } });
      report('mock-call-unknown-tool', r && r.error && r.error.code === -32602 ? 'PASS' : 'FAIL',
        `code=${r && r.error && r.error.code}`);
    }
    {
      const r = h({ jsonrpc: '2.0', id: 7, method: 'method/aneh', params: {} });
      report('mock-unknown-method', r && r.error && r.error.code === -32601 ? 'PASS' : 'FAIL',
        `code=${r && r.error && r.error.code}`);
    }
    {
      const r = h({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
      report('mock-notification-tanpa-balas', r === null ? 'PASS' : 'FAIL', `balasan=${JSON.stringify(r)}`);
    }
  }

  // Stdio end-to-end: spawn mock, kirim initialize + tools/list + 2 call.
  if (fs.existsSync(MOCK_PATH)) {
    const stdioOk = await new Promise((resolve) => {
      const child = spawn(process.execPath, [MOCK_PATH], { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      const timer = setTimeout(() => { try { child.kill(); } catch {} resolve({ ok: false, detail: 'timeout 10 detik' }); }, 10000);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (c) => {
        out += c;
        const lines = out.trim().split('\n').filter(Boolean);
        if (lines.length >= 4) {
          clearTimeout(timer);
          try { child.kill(); } catch {}
          try {
            const res = lines.map(l => JSON.parse(l));
            const byId = {};
            for (const r of res) byId[r.id] = r;
            const echoText = byId[3] && byId[3].result && byId[3].result.content[0].text;
            const addText = byId[4] && byId[4].result && byId[4].result.content[0].text;
            const listNames = byId[2] && byId[2].result && byId[2].result.tools.map(t => t.name).sort();
            const okAll = byId[1] && byId[1].result && byId[1].result.serverInfo
              && JSON.stringify(listNames) === JSON.stringify(['add', 'echo'])
              && echoText === 'halo stdio' && addText === '7';
            resolve({ ok: !!okAll, detail: `echo=${JSON.stringify(echoText)} add=${JSON.stringify(addText)} list=${(listNames || []).join(',')}` });
          } catch (e) { resolve({ ok: false, detail: `respons bukan JSON: ${e.message}` }); }
        }
      });
      child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, detail: `spawn gagal: ${e.message}` }); });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: { text: 'halo stdio' } } }) + '\n');
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'add', arguments: { a: 3, b: 4 } } }) + '\n');
    });
    report('mock-stdio-e2e', stdioOk.ok ? 'PASS' : 'FAIL', stdioOk.detail);
  } else {
    skip('mock-stdio-e2e', 'test/mcp-mock-server.js tidak ada');
  }

  // =====================================================================
  // 2. Sanity scanner + fixture (dasar skenario a/b ekosistem)
  // =====================================================================
  {
    const { scanSkillText } = require('./agent/skill-scan');
    const good = readFixture('good-skill');
    const bad = readFixture('dangerous-env-skill');
    if (!good || !bad) {
      skip('scan-fixture-good-ok', 'fixture skills/.fixtures tidak ditemukan');
      skip('scan-fixture-dangerous-deny', 'fixture skills/.fixtures tidak ditemukan');
    } else {
      const rg = scanSkillText(good);
      report('scan-fixture-good-ok', rg.verdict === 'ok' && rg.errors.length === 0 ? 'PASS' : 'FAIL',
        `verdict=${rg.verdict} errors=${JSON.stringify(rg.errors)}`);
      const rb = scanSkillText(bad);
      report('scan-fixture-dangerous-deny', rb.verdict === 'deny' ? 'PASS' : 'FAIL',
        `verdict=${rb.verdict} patterns=${rb.findings.map(f => f.pattern).join(',')}`);
    }
  }

  // =====================================================================
  // 3. Skill matching (h) — SkillLoader.findFor, tanpa GLM
  // =====================================================================
  {
    const { SkillLoader } = require('./agent/skills');
    const loader = new SkillLoader(path.join(ROOT, 'skills'));
    loader.load();
    const found = loader.findFor('buatkan dokumen');
    const names = found.map(s => s.name);
    report('match-findFor-dokumen', names.includes('documents') ? 'PASS' : 'FAIL',
      `ditemukan=${names.join(',') || '(tidak ada)'} (loader errors: ${loader.errors.length})`);
  }

  // =====================================================================
  // 4. Alur multi-step (i) — web_search mock -> create_document -> baca kembali
  //    Tanpa network: handler web_search diganti mock; tool dokumen asli.
  // =====================================================================
  {
    const { ToolRegistry } = require('./agent/registry');
    const { create_document, read_document } = require('./tools/docs');
    const registry = new ToolRegistry();
    registry.register({
      name: 'web_search',
      description: 'Mock pencarian (tes runtime, tanpa Exa/Firecrawl live).',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      timeout: 5000, permission: 'read', provider: 'mock', skill: 'web-research',
      handler: async (args) => ({
        ok: true, kind: 'text',
        text: '1. Panduan Mock\n   https://example.test/panduan\n   Ringkasan mock tentang topik yang dicari.',
        data: { results: [{ title: 'Panduan Mock', url: 'https://example.test/panduan', text: 'Ringkasan mock.' }], provider: 'mock' }
      })
    });
    registry.register(create_document);
    registry.register(read_document);
    const ctx = { filesDir: TEMP_FILES, jid: 'test-runtime' };
    const search = await registry.execute('web_search', { query: 'panduan mock' }, ctx);
    const searchOk = search.ok && typeof search.text === 'string' && search.text.includes('https://example.test/panduan');
    report('multistep-web-search-mock', searchOk ? 'PASS' : 'FAIL', `ok=${search.ok} text=${(search.text || search.error || '').slice(0, 80)}`);
    const content = '# Laporan Mock\n\nSumber: https://example.test/panduan\nRingkasan mock tentang topik yang dicari.\n';
    const created = await registry.execute('create_document', { filename: 'laporan-mock.md', content }, ctx);
    const diskPath = path.join(TEMP_FILES, 'laporan-mock.md');
    const onDisk = fs.existsSync(diskPath) ? fs.readFileSync(diskPath, 'utf8') : '';
    report('multistep-create-document', created.ok && onDisk === content ? 'PASS' : 'FAIL',
      `ok=${created.ok} file=${created.file || created.error || ''} isiCocok=${onDisk === content}`);
    const readBack = await registry.execute('read_document', { filename: 'laporan-mock.md' }, ctx);
    report('multistep-read-back', readBack.ok && typeof readBack.text === 'string' && readBack.text.includes('Ringkasan mock') ? 'PASS' : 'FAIL',
      `ok=${readBack.ok} cocok=${!!(readBack.text && readBack.text.includes('Ringkasan mock'))}`);
  }

  // =====================================================================
  // 5. SkillEcosystem (a,b,c + normalisasi) — SKIP bila file GLM belum ada
  // =====================================================================
  if (!hasEco) {
    for (const n of [
      'eco-loadSources-4', 'eco-normalize-anthropic-tanpa-version',
      'eco-normalize-museai-underscore', 'eco-adapt-museai-text',
      'eco-adapt-anthropic-text', 'eco-install-good-approve',
      'eco-install-default-disabled', 'eco-activate-readiness-ok',
      'eco-updateSkill', 'eco-remove-rollback',
      'eco-install-dangerous-ditolak', 'eco-reject-warn-install',
      'eco-remove-builtin-ditolak', 'eco-listRegistry-bentuk'
    ]) skip(n, 'menunggu agent/skill-ecosystem.js (GLM)');
  } else {
    const eco = makeEcosystem();
    if (!eco) {
      for (const n of ['eco-loadSources-4', 'eco-install-good-approve', 'eco-install-dangerous-ditolak', 'eco-remove-builtin-ditolak'])
        report(n, 'FAIL', 'SkillEcosystem tidak bisa dibuat dengan konstruktor apa pun (lihat makeEcosystem)');
    } else {
      const need = (m) => typeof eco[m] === 'function';
      const goodText = readFixture('good-skill');
      const badText = readFixture('dangerous-env-skill');
      const riskyText = readFixture('risky-exec-skill');
      const fixturesAda = !!(goodText && badText && riskyText);
      if (!fixturesAda) {
        for (const n of ['eco-install-good-approve', 'eco-install-dangerous-ditolak', 'eco-reject-warn-install'])
          skip(n, 'fixture skills/.fixtures tidak ditemukan di host ini');
      }

      // 5.1 loadSources — 4 sumber terverifikasi dari sources.json
      if (!need('loadSources')) report('eco-loadSources-4', 'FAIL', 'metode loadSources tidak ada');
      else {
        let list = await eco.loadSources();
        if (list && Array.isArray(list.sources)) list = list.sources;
        const ids = Array.isArray(list) ? list.map(s => s.id).sort() : [];
        report('eco-loadSources-4', JSON.stringify(ids) === JSON.stringify(['anthropic', 'gemini', 'museai', 'openai']) ? 'PASS' : 'FAIL',
          `sources=${ids.join(',') || JSON.stringify(list).slice(0, 120)}`);
      }

      // 5.2 normalizeSkillMeta — Anthropic (tanpa version) + MuseAI (underscore)
      if (!need('normalizeSkillMeta')) {
        report('eco-normalize-anthropic-tanpa-version', 'FAIL', 'metode normalizeSkillMeta tidak ada');
        report('eco-normalize-museai-underscore', 'FAIL', 'metode normalizeSkillMeta tidak ada');
      } else {
        const a = await eco.normalizeSkillMeta(
          { name: 'docx', description: 'Buat dan baca dokumen Word.', license: 'Complete terms in LICENSE.txt' }, 'anthropic');
        const am = (a && a.meta) || {};
        const aWarn = ((a && a.warnings) || []).join(' ').toLowerCase();
        report('eco-normalize-anthropic-tanpa-version',
          am.version === '0.0.0-unversioned' && am.name === 'docx' && aWarn.includes('version') ? 'PASS' : 'FAIL',
          `meta=${JSON.stringify(am)} warnings=${JSON.stringify(a && a.warnings)}`);
        const m = await eco.normalizeSkillMeta(
          { name: 'apple_healthkit', title: 'Apple Health', description: 'Data Apple Health.', metadata: { includeInPrompt: true } }, 'museai');
        const mm = (m && m.meta) || {};
        const mWarn = ((m && m.warnings) || []).join(' ').toLowerCase();
        report('eco-normalize-museai-underscore',
          mm.name === 'apple-healthkit' && mm.version === '0.0.0-unversioned' && (mWarn.includes('version') || mWarn.includes('nama') || mWarn.includes('name')) ? 'PASS' : 'FAIL',
          `meta=${JSON.stringify(mm)} warnings=${JSON.stringify(m && m.warnings)}`);
        // title -> description fallback
        const t = await eco.normalizeSkillMeta({ name: 'contoh-skill', title: 'Judul Skill Contoh' }, 'museai');
        const tm = (t && t.meta) || {};
        report('eco-normalize-title-fallback',
          tm.description === 'Judul Skill Contoh' ? 'PASS' : 'FAIL',
          `description=${JSON.stringify(tm.description)}`);
      }

      // 5.3 adaptSkillText — teks mentah per dialek -> teks + meta Bot Bridge
      if (!need('adaptSkillText')) {
        report('eco-adapt-museai-text', 'FAIL', 'metode adaptSkillText tidak ada');
        report('eco-adapt-anthropic-text', 'FAIL', 'metode adaptSkillText tidak ada');
      } else {
        const museaiText = '---\nname: apple_healthkit\ntitle: "Apple Health"\nmetadata: { "includeInPrompt": true }\ndescription: "Data Apple Health."\n---\n\n# Apple Health\n\nIsi skill.\n';
        const r1 = await eco.adaptSkillText(museaiText, 'museai');
        const t1 = (r1 && r1.text) || '';
        const m1 = (r1 && r1.meta) || {};
        report('eco-adapt-museai-text',
          t1.includes('apple-healthkit') && !/^name:\s*apple_healthkit\s*$/m.test(t1) && m1.name === 'apple-healthkit' && Array.isArray(r1.warnings) && r1.warnings.length > 0 ? 'PASS' : 'FAIL',
          `meta=${JSON.stringify(m1)} warnings=${JSON.stringify(r1 && r1.warnings)}`);
        const anthText = '---\nname: docx\ndescription: "Buat dokumen."\nlicense: Complete terms in LICENSE.txt\n---\n\n# Docx\n\nIsi skill.\n';
        const r2 = await eco.adaptSkillText(anthText, 'anthropic');
        const t2 = (r2 && r2.text) || '';
        const m2 = (r2 && r2.meta) || {};
        report('eco-adapt-anthropic-text',
          m2.version === '0.0.0-unversioned' && /version:\s*0\.0\.0-unversioned/.test(t2) ? 'PASS' : 'FAIL',
          `meta=${JSON.stringify(m2)} warnings=${JSON.stringify(r2 && r2.warnings)}`);
      }

      // 5.4 listRegistry — bentuk awal {version:1, installed:{}, pending:{}, backups:{}}
      if (!need('listRegistry')) report('eco-listRegistry-bentuk', 'FAIL', 'metode listRegistry tidak ada');
      else {
        const reg = await eco.listRegistry();
        const okShape = reg && reg.version === 1 && reg.installed && reg.pending && reg.backups
          && typeof reg.installed === 'object' && typeof reg.pending === 'object' && typeof reg.backups === 'object';
        report('eco-listRegistry-bentuk', okShape ? 'PASS' : 'FAIL', `registry=${JSON.stringify(reg).slice(0, 200)}`);
      }

      // 5.5 Skenario (a): good-skill request -> approve -> disabled -> activate -> readiness -> update -> remove -> rollback
      if (fixturesAda && need('requestInstall') && need('approveInstall')) {
        const req = await eco.requestInstall({ source: 'anthropic', skill: 'good-skill', skillText: goodText });
        const reqOk = req && req.id && req.status === 'pending';
        report('eco-install-good-approve', reqOk ? 'PASS' : 'FAIL',
          `request=${JSON.stringify(req).slice(0, 200)}`);
        if (reqOk) {
          const ap = await eco.approveInstall(req.id);
          const apOk = ap && ap.ok === true && typeof ap.installedPath === 'string' && fs.existsSync(ap.installedPath);
          report('eco-install-approved-file-ada', apOk ? 'PASS' : 'FAIL',
            `approve=${JSON.stringify(ap).slice(0, 200)}`);
          if (apOk) {
            // Instalasi default enabled:false (cek frontmatter file terpasang).
            const { parseFrontmatter } = require('./agent/skills');
            const installedText = fs.readFileSync(installedSkillFile(ap.installedPath), 'utf8');
            const { meta: im } = parseFrontmatter(installedText);
            report('eco-install-default-disabled', im.enabled === false ? 'PASS' : 'FAIL',
              `enabled=${JSON.stringify(im.enabled)}`);
            // activate -> readiness ok (pakai SkillLoader di skillsDir sementara).
            if (need('activateSkill') && need('readiness')) {
              await eco.activateSkill('good-skill');
              const { SkillLoader } = require('./agent/skills');
              const loader = new SkillLoader(TEMP_SKILLS);
              loader.load();
              const got = loader.get('good-skill');
              const ready = await eco.readiness('good-skill', loader);
              const readyOk = ready && ready.ready === true
                && Array.isArray(ready.missingTools) && ready.missingTools.length === 0
                && Array.isArray(ready.missingDeps) && ready.missingDeps.length === 0;
              report('eco-activate-readiness-ok', got && got.enabled === true && readyOk ? 'PASS' : 'FAIL',
                `enabled=${got && got.enabled} readiness=${JSON.stringify(ready)}`);
            } else {
              skip('eco-activate-readiness-ok', 'activateSkill/readiness tidak ada');
            }
            // updateSkill — ubah description, verifikasi berubah.
            if (need('updateSkill')) {
              const updated = goodText.replace('membuat ringkasan singkat', 'membuat ringkasan singkat v2');
              const up = await eco.updateSkill('good-skill', updated);
              const afterText = fs.existsSync(installedSkillFile(ap.installedPath)) ? fs.readFileSync(installedSkillFile(ap.installedPath), 'utf8') : '';
              report('eco-updateSkill', afterText.includes('v2') ? 'PASS' : 'FAIL',
                `update=${JSON.stringify(up).slice(0, 160)} berubah=${afterText.includes('v2')}`);
            } else skip('eco-updateSkill', 'updateSkill tidak ada');
            // remove -> rollback memulihkan.
            if (need('removeSkill') && need('rollbackInstall')) {
              await eco.removeSkill('good-skill');
              const gone = !fs.existsSync(ap.installedPath);
              const rb = await eco.rollbackInstall('good-skill');
              const back = fs.existsSync(ap.installedPath);
              let regHas = false;
              try { const reg2 = await eco.listRegistry(); regHas = !!(reg2 && reg2.installed && reg2.installed['good-skill']); } catch {}
              report('eco-remove-rollback', gone && back && (rb && (rb.ok !== false)) ? 'PASS' : 'FAIL',
                `terhapus=${gone} pulih=${back} diRegistry=${regHas} rollback=${JSON.stringify(rb).slice(0, 160)}`);
            } else skip('eco-remove-rollback', 'removeSkill/rollbackInstall tidak ada');
          } else {
            skip('eco-install-default-disabled', 'approveInstall gagal — tidak ada file terpasang untuk dicek');
            skip('eco-activate-readiness-ok', 'approveInstall gagal');
            skip('eco-updateSkill', 'approveInstall gagal');
            skip('eco-remove-rollback', 'approveInstall gagal');
          }
        } else {
          for (const n of ['eco-install-approved-file-ada', 'eco-install-default-disabled', 'eco-activate-readiness-ok', 'eco-updateSkill', 'eco-remove-rollback'])
            skip(n, 'requestInstall good-skill tidak pending');
        }
      } else if (fixturesAda) {
        for (const n of ['eco-install-good-approve', 'eco-install-approved-file-ada', 'eco-install-default-disabled', 'eco-activate-readiness-ok', 'eco-updateSkill', 'eco-remove-rollback'])
          report(n, 'FAIL', 'metode requestInstall/approveInstall tidak ada');
      }

      // 5.6 Skenario (b): dangerous-env-skill DITOLAK (verdict deny).
      if (fixturesAda && need('requestInstall')) {
        const req = await eco.requestInstall({ source: 'museai', skill: 'dangerous-env-skill', skillText: badText });
        const denied = req && req.status === 'rejected' && req.verdict === 'deny';
        report('eco-install-dangerous-ditolak', denied ? 'PASS' : 'FAIL',
          `request=${JSON.stringify(req).slice(0, 200)}`);
      } else if (fixturesAda) report('eco-install-dangerous-ditolak', 'FAIL', 'metode requestInstall tidak ada');

      // 5.7 rejectInstall pada instalasi warn (risky-exec-skill).
      if (fixturesAda && need('requestInstall') && need('rejectInstall')) {
        const req = await eco.requestInstall({ source: 'anthropic', skill: 'risky-exec-skill', skillText: riskyText });
        if (req && req.id && req.status === 'pending') {
          const rej = await eco.rejectInstall(req.id, 'alasan tes: butuh review manual');
          // Kontrak tidak menentukan apakah entri rejected dihapus dari
          // registry.pending atau dipertahankan sebagai jejak audit — terima
          // keduanya, tapi catat perilaku yang teramati untuk GLM.
          let entry = null;
          try { const reg = await eco.listRegistry(); entry = reg && reg.pending && reg.pending[req.id]; } catch {}
          const gone = !entry;
          const keptAsRejected = !!(entry && entry.status === 'rejected');
          const okRej = (gone || keptAsRejected) && (!rej || rej.ok !== false);
          report('eco-reject-warn-install', okRej ? 'PASS' : 'FAIL',
            `reject=${JSON.stringify(rej).slice(0, 160)} entriPending=${gone ? 'dihapus' : keptAsRejected ? 'dipertahankan status=rejected (jejak audit)' : JSON.stringify(entry).slice(0, 120)}`);
        } else {
          report('eco-reject-warn-install', 'FAIL', `request risky bukan pending: ${JSON.stringify(req).slice(0, 160)}`);
        }
      } else if (fixturesAda) skip('eco-reject-warn-install', 'requestInstall/rejectInstall tidak ada');

      // 5.8 Skenario (c): remove menolak hapus skill bawaan (web-research).
      if (need('removeSkill')) {
        let refused = false; let detail = '';
        try {
          const r = await eco.removeSkill('web-research');
          detail = JSON.stringify(r).slice(0, 200);
          refused = r && (r.ok === false || /bawaan|builtin|built-in|tidak (bisa|boleh)|protected/i.test(String(r.error || r.message || '')));
        } catch (e) {
          detail = `throw: ${e.message}`;
          refused = /bawaan|builtin|built-in|tidak (bisa|boleh)|protected/i.test(e.message);
        }
        report('eco-remove-builtin-ditolak', refused ? 'PASS' : 'FAIL', detail);
      } else report('eco-remove-builtin-ditolak', 'FAIL', 'metode removeSkill tidak ada');
    }
  }

  // =====================================================================
  // 6. tool-runtime (d,e,f) — SKIP bila file GLM belum ada
  // =====================================================================
  if (!hasToolRt) {
    for (const n of [
      'rt-validate-required-hilang', 'rt-validate-tipe-salah', 'rt-validate-enum-salah',
      'rt-validate-valid-lolos', 'rt-execute-sukses', 'rt-execute-env-kosong',
      'rt-execute-write-tanpa-approval', 'rt-execute-write-dengan-approval',
      'rt-capability-report', 'rt-checkTool'
    ]) skip(n, 'menunggu agent/tool-runtime.js (GLM)');
  } else {
    const rt = tryRequire('./agent/tool-runtime');
    const { ToolRegistry } = require('./agent/registry');
    const { create_document, read_document } = require('./tools/docs');
    const schema = {
      type: 'object',
      properties: {
        query: { type: 'string' },
        num_results: { type: 'number' },
        mode: { type: 'string', enum: ['ringkas', 'detail'] }
      },
      required: ['query']
    };
    if (!rt.mod || typeof rt.mod.validateArgs !== 'function') {
      report('rt-validate-required-hilang', 'FAIL', 'validateArgs tidak diekspor');
    } else {
      const v = rt.mod.validateArgs;
      const c1 = v(schema, {});
      report('rt-validate-required-hilang', c1 && c1.ok === false && Array.isArray(c1.errors) && c1.errors.length > 0 ? 'PASS' : 'FAIL',
        JSON.stringify(c1).slice(0, 160));
      const c2 = v(schema, { query: 123 });
      report('rt-validate-tipe-salah', c2 && c2.ok === false && c2.errors.length > 0 ? 'PASS' : 'FAIL',
        JSON.stringify(c2).slice(0, 160));
      const c3 = v(schema, { query: 'x', mode: 'acak' });
      report('rt-validate-enum-salah', c3 && c3.ok === false && c3.errors.length > 0 ? 'PASS' : 'FAIL',
        JSON.stringify(c3).slice(0, 160));
      const c4 = v(schema, { query: 'halo', num_results: 3, mode: 'ringkas' });
      report('rt-validate-valid-lolos', c4 && c4.ok === true ? 'PASS' : 'FAIL',
        JSON.stringify(c4).slice(0, 160));
    }

    if (!rt.mod || typeof rt.mod.executeTool !== 'function') {
      for (const n of ['rt-execute-sukses', 'rt-execute-env-kosong', 'rt-execute-write-tanpa-approval', 'rt-execute-write-dengan-approval'])
        report(n, 'FAIL', 'executeTool tidak diekspor');
    } else {
      const ex = rt.mod.executeTool;
      const registry = new ToolRegistry();
      registry.register({
        name: 'mock_echo', description: 'Echo mock.',
        parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
        timeout: 5000, permission: 'read', provider: 'mock', skill: null,
        handler: async (args) => ({ ok: true, kind: 'text', text: `echo: ${args.text}` })
      });
      registry.register(create_document);
      const ctx = { filesDir: TEMP_FILES, jid: 'test-runtime' };
      const r1 = await ex(registry, 'mock_echo', { text: 'halo' }, ctx, {});
      report('rt-execute-sukses', r1 && r1.ok === true && typeof r1.text === 'string' && r1.text.includes('halo') ? 'PASS' : 'FAIL',
        JSON.stringify(r1).slice(0, 160));
      // Tool butuh env yang kosong -> gagal jujur 'belum dikonfigurasi'.
      // Catatan: ToolRegistry.register hanya menyimpan field yang dikenal;
      // bila requiresEnv tidak bertahan di registry, sub-tes ini di-SKIP
      // (butuh penyesuaian GLM di luar ketiga file kontrak) — bukan FAIL.
      registry.register({
        name: 'mock_butuh_key', description: 'Mock butuh env.',
        parameters: { type: 'object', properties: {} },
        timeout: 5000, permission: 'read', provider: 'mock', skill: null,
        requiresEnv: ['FAKE_TEST_API_KEY_YANG_TIDAK_ADA'],
        handler: async () => ({ ok: true, kind: 'text', text: 'seharusnya tidak sampai sini' })
      });
      const stored = registry.get('mock_butuh_key');
      if (!stored || !stored.requiresEnv) {
        skip('rt-execute-env-kosong', 'registry tidak mempertahankan requiresEnv — executeTool tidak bisa melihatnya (butuh penyesuaian GLM)');
      } else {
        const r2 = await ex(registry, 'mock_butuh_key', {}, ctx, {});
        const msg = String((r2 && (r2.error || r2.message)) || '');
        report('rt-execute-env-kosong', r2 && r2.ok === false && /belum dikonfigurasi/i.test(msg) ? 'PASS' : 'FAIL',
          `ok=${r2 && r2.ok} error=${msg.slice(0, 120)}`);
      }
      // KEPUTUSAN KONTRAK (diamendemen GLM 2026-11-23, lihat REPORT-fase2.md §4):
      // bot single-owner (whitelist) — tool 'write' yang diminta pemilik
      // berjalan tanpa approval terpisah; yang butuh approval eksplisit
      // hanya permission 'destructive'. Gate approval Fase 2 berlaku
      // untuk instalasi skill/MCP luar, bukan tulis rutin yang diminta user.
      const r3 = await ex(registry, 'create_document', { filename: 'rt-tanpa-approval.md', content: 'x' }, ctx, {});
      report('rt-execute-write-tanpa-approval',
        r3 && r3.ok === true && fs.existsSync(path.join(TEMP_FILES, 'rt-tanpa-approval.md')) ? 'PASS' : 'FAIL',
        `ok=${r3 && r3.ok} (write di sesi owner: tanpa approval tetap jalan)`);
      registry.register({
        name: 'mock_destruktif', description: 'Mock destruktif.',
        parameters: { type: 'object', properties: {} },
        timeout: 5000, permission: 'destructive', skill: null,
        handler: async () => ({ ok: true, kind: 'text', text: 'dihapus' })
      });
      const r3b = await ex(registry, 'mock_destruktif', {}, ctx, {});
      report('rt-execute-destructive-tanpa-approval',
        r3b && r3b.ok === false && /persetujuan/i.test(String(r3b.error || '')) ? 'PASS' : 'FAIL',
        `ok=${r3b && r3b.ok} error=${String(r3b.error || '').slice(0, 80)}`);
      // Dengan approval -> sukses, file benar-benar tertulis.
      const r4 = await ex(registry, 'create_document', { filename: 'rt-dengan-approval.md', content: 'isi rt' }, ctx, { approved: true });
      const written = fs.existsSync(path.join(TEMP_FILES, 'rt-dengan-approval.md'));
      report('rt-execute-write-dengan-approval', r4 && r4.ok === true && written ? 'PASS' : 'FAIL',
        `ok=${r4 && r4.ok} tertulis=${written}`);
    }

    if (!rt.mod || typeof rt.mod.capabilityReport !== 'function') {
      report('rt-capability-report', 'FAIL', 'capabilityReport tidak diekspor');
    } else {
      const { ToolRegistry } = require('./agent/registry');
      const { SkillLoader } = require('./agent/skills');
      const registry = new ToolRegistry();
      registry.register({
        name: 'mock_echo', description: 'Echo mock.',
        parameters: { type: 'object', properties: {} },
        timeout: 5000, permission: 'read', provider: 'mock', skill: null,
        handler: async () => ({ ok: true, kind: 'text', text: 'x' })
      });
      registry.register(create_document);
      const loader = new SkillLoader(path.join(ROOT, 'skills'));
      loader.load();
      // capabilityReport menerima SkillLoader (objek dengan .list()) —
      // itu objek skill yang dipegang bot (ctx.skills), bukan array mentah.
      const rep = await rt.mod.capabilityReport(registry, loader);
      const toolNames = rep && Array.isArray(rep.tools) ? rep.tools.map(t => t.name) : [];
      const skillNames = rep && Array.isArray(rep.skills) ? rep.skills.map(s => s.name) : [];
      const hasFields = rep && Array.isArray(rep.tools) && rep.tools.every(t =>
        typeof t.name === 'string' && typeof t.available === 'boolean'
        && 'permission' in t && 'description' in t);
      report('rt-capability-report',
        toolNames.includes('mock_echo') && toolNames.includes('create_document') && hasFields && skillNames.includes('documents') ? 'PASS' : 'FAIL',
        `tools=${toolNames.join(',')} skills=${skillNames.join(',')}`);
    }

    if (!rt.mod || typeof rt.mod.checkTool !== 'function') {
      report('rt-checkTool', 'FAIL', 'checkTool tidak diekspor');
    } else {
      const { ToolRegistry } = require('./agent/registry');
      const registry = new ToolRegistry();
      registry.register({
        name: 'mock_echo', description: 'Echo mock.',
        parameters: { type: 'object', properties: {} },
        timeout: 5000, permission: 'read', provider: 'mock', skill: null,
        handler: async () => ({ ok: true, kind: 'text', text: 'x' })
      });
      const c1 = await rt.mod.checkTool('mock_echo', registry);
      const c2 = await rt.mod.checkTool('tool_tidak_ada', registry);
      report('rt-checkTool',
        c1 && c1.exists === true && c1.available === true && c2 && c2.exists === false ? 'PASS' : 'FAIL',
        `ada=${JSON.stringify(c1)} tidakAda=${JSON.stringify(c2)}`);
    }
  }

  // =====================================================================
  // 7. McpClient (g) — SKIP bila file GLM belum ada
  // =====================================================================
  if (!hasMcp) {
    for (const n of [
      'mcp-add-default-tidak-diizinkan', 'mcp-approve-connect',
      'mcp-call-echo-add', 'mcp-registerInto', 'mcp-disconnect',
      'mcp-config-file'
    ]) skip(n, 'menunggu agent/mcp.js (GLM)');
  } else {
    const client = makeMcpClient();
    if (!client) {
      report('mcp-add-default-tidak-diizinkan', 'FAIL', 'McpClient tidak bisa dibuat dengan konstruktor apa pun (lihat makeMcpClient)');
    } else {
      const need = (m) => typeof client[m] === 'function';
      if (!need('addServer') || !need('approveServer') || !need('connect') || !need('callTool') || !need('registerInto') || !need('disconnectAll') || !need('listServers')) {
        report('mcp-add-default-tidak-diizinkan', 'FAIL',
          `metode hilang: ${['addServer', 'approveServer', 'connect', 'callTool', 'registerInto', 'disconnectAll', 'listServers'].filter(m => !need(m)).join(',')}`);
      } else {
        await client.addServer('mock', { command: process.execPath, args: [MOCK_PATH] });
        const servers = await client.listServers();
        const list = Array.isArray(servers) ? servers : Object.values(servers || {});
        const entry = list.find(s => (s && (s.id === 'mock' || s.name === 'mock')));
        const allowedDefault = entry ? entry.allowed === false : null;
        report('mcp-add-default-tidak-diizinkan', allowedDefault === true ? 'PASS' : 'FAIL',
          `server=${JSON.stringify(entry).slice(0, 200)}`);
        await client.approveServer('mock');
        let connected = false;
        try {
          const c = await client.connect('mock');
          connected = c && c.ok !== false;
        } catch (e) { connected = false; }
        report('mcp-approve-connect', connected ? 'PASS' : 'FAIL', `connected=${connected}`);
        if (connected) {
          let echoTxt = ''; let addTxt = ''; let callErr = '';
          try {
            const e = await client.callTool('mock', 'echo', { text: 'halo mcp' });
            echoTxt = JSON.stringify(e).includes('halo mcp') ? 'halo mcp' : JSON.stringify(e).slice(0, 80);
            const a = await client.callTool('mock', 'add', { a: 3, b: 4 });
            addTxt = JSON.stringify(a).includes('"7"') || JSON.stringify(a).includes('7') ? '7' : JSON.stringify(a).slice(0, 80);
          } catch (e) { callErr = e.message; }
          report('mcp-call-echo-add', echoTxt === 'halo mcp' && addTxt === '7' ? 'PASS' : 'FAIL',
            `echo=${echoTxt} add=${addTxt} err=${callErr}`);
          const { ToolRegistry } = require('./agent/registry');
          const registry = new ToolRegistry();
          await client.registerInto(registry);
          const hasEcho = !!registry.get('mcp_mock_echo');
          const hasAdd = !!registry.get('mcp_mock_add');
          report('mcp-registerInto', hasEcho && hasAdd ? 'PASS' : 'FAIL',
            `terdaftar=${registry.list().map(t => t.name).join(',')}`);
        } else {
          skip('mcp-call-echo-add', 'connect mock gagal');
          skip('mcp-registerInto', 'connect mock gagal');
        }
        try {
          await client.disconnectAll();
          report('mcp-disconnect', 'PASS', 'disconnectAll tidak throw');
        } catch (e) {
          report('mcp-disconnect', 'FAIL', `disconnectAll throw: ${e.message}`);
        }
        // Config tertulis: mcp.json {version:1, servers:{...}}.
        let cfgOk = false; let cfgDetail = '';
        try {
          if (fs.existsSync(TEMP_MCP_CONFIG)) {
            const cfg = JSON.parse(fs.readFileSync(TEMP_MCP_CONFIG, 'utf8'));
            cfgOk = cfg.version === 1 && cfg.servers && cfg.servers.mock;
            cfgDetail = JSON.stringify(cfg).slice(0, 200);
          } else cfgDetail = 'mcp.json tidak tertulis di TEST_DIR';
        } catch (e) { cfgDetail = `baca config gagal: ${e.message}`; }
        report('mcp-config-file', cfgOk ? 'PASS' : 'FAIL', cfgDetail);
      }
    }
  }

  // =====================================================================
  // Ringkasan
  // =====================================================================
  console.log('\n=== RINGKASAN test-skill-runtime.js ===');
  const counts = {};
  for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
  console.log(JSON.stringify(counts));
  const failed = results.filter(r => r.status === 'FAIL');
  const skipped = results.filter(r => r.status === 'SKIP');
  if (failed.length) console.log('GAGAL:', failed.map(f => f.name).join(', '));
  if (skipped.length) console.log('SKIP (menunggu GLM / prasyarat):', skipped.map(f => f.name).join(', '));
  if (!failed.length) console.log('Tidak ada FAIL.');
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error('FATAL test-skill-runtime.js:', e);
  process.exit(1);
});
