// Test MCP client (Fase 2 perluasan). Jalankan: node test-mcp.js
// Self-contained: mock MCP server stdio ditulis ke /tmp, tanpa network,
// tanpa server MCP sungguhan.
const fs = require('fs');
const path = require('path');

const { McpClient } = require('./agent/mcp');
const { ToolRegistry } = require('./agent/registry');

const MOCK_PATH = '/tmp/mcp-mock-server-test.js';
const MOCK_SRC = `
// Mock MCP server (stdio, JSON-RPC 2.0, NDJSON). Hanya untuk tes.
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === undefined) return; // notifikasi: tanpa balasan
  const send = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\\n');
  if (msg.method === 'initialize') {
    send({ protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'mock', version: '1.0.0' } });
  } else if (msg.method === 'tools/list') {
    send({ tools: [
      { name: 'echo', description: 'Echo teks', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
      { name: 'add', description: 'Jumlahkan dua angka', inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] } }
    ]});
  } else if (msg.method === 'tools/call') {
    const args = (msg.params && msg.params.arguments) || {};
    if (msg.params.name === 'echo') send({ content: [{ type: 'text', text: String(args.text || '') }] });
    else if (msg.params.name === 'add') send({ content: [{ type: 'text', text: String((+args.a || 0) + (+args.b || 0)) }] });
    else send({ content: [{ type: 'text', text: 'unknown tool' }], isError: true });
  } else {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } }) + '\\n');
  }
});
`;

const results = [];
function report(name, status, detail) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
}

async function main() {
  console.log('=== TEST MCP ===');
  fs.writeFileSync(MOCK_PATH, MOCK_SRC);
  const cfgPath = `/tmp/mcp-test-${Date.now()}.json`;
  const mcp = new McpClient({ configPath: cfgPath });

  // 1. addServer: default tidak disetujui.
  try {
    const r = mcp.addServer('mock', { command: 'node', args: [MOCK_PATH], description: 'Mock untuk tes' });
    const saved = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    report('mcp-add-default-denied',
      r.ok && r.allowed === false && saved.servers.mock.allowed === false ? 'PASS' : 'FAIL',
      `allowed=${r.allowed}`);
  } catch (e) { report('mcp-add-default-denied', 'FAIL', e.message); }

  // 2. addServer duplikat + id tidak valid ditolak.
  try {
    const d1 = mcp.addServer('mock', { command: 'node' });
    const d2 = mcp.addServer('BAD ID!', { command: 'node' });
    report('mcp-add-validation',
      !d1.ok && !d2.ok ? 'PASS' : 'FAIL', `duplikat=${d1.error} | id-buruk=${d2.error}`);
  } catch (e) { report('mcp-add-validation', 'FAIL', e.message); }

  // 3. connect sebelum approval: ditolak dengan needsApproval.
  try {
    const r = await mcp.connect('mock');
    report('mcp-connect-needs-approval',
      !r.ok && r.needsApproval === true ? 'PASS' : 'FAIL', r.error || JSON.stringify(r));
  } catch (e) { report('mcp-connect-needs-approval', 'FAIL', e.message); }

  // 4. approve + connect: 2 tool ditemukan.
  try {
    const a = mcp.approveServer('mock');
    const r = await mcp.connect('mock');
    const names = (r.tools || []).map(t => t.name).sort().join(',');
    report('mcp-connect-approved',
      a.ok && r.ok && names === 'add,echo' ? 'PASS' : 'FAIL',
      `tools=${names} err=${r.error || ''}`);
  } catch (e) { report('mcp-connect-approved', 'FAIL', e.message); }

  // 5. callTool echo + add.
  try {
    const e1 = await mcp.callTool('mock', 'echo', { text: 'halo-mcp' });
    const e2 = await mcp.callTool('mock', 'add', { a: 2, b: 3 });
    report('mcp-call-tool',
      e1.ok && e1.text === 'halo-mcp' && e2.ok && e2.text === '5' ? 'PASS' : 'FAIL',
      `echo=${e1.text} add=${e2.text}`);
  } catch (e) { report('mcp-call-tool', 'FAIL', e.message); }

  // 6. registerInto: tool mcp_mock_* masuk registry dan bisa dieksekusi.
  try {
    const reg = new ToolRegistry({ auditLog: null });
    const rr = mcp.registerInto(reg);
    const r = await reg.execute('mcp_mock_add', { a: 10, b: 5 }, {});
    report('mcp-register-into',
      rr.registered === 2 && reg.get('mcp_mock_echo') && r.ok && r.text === '15' ? 'PASS' : 'FAIL',
      `registered=${rr.registered} exec=${r.text} err=${r.error || ''}`);
  } catch (e) { report('mcp-register-into', 'FAIL', e.message); }

  // 7. connect server tidak ada.
  try {
    const r = await mcp.connect('tidak-ada');
    report('mcp-connect-unknown', !r.ok ? 'PASS' : 'FAIL', r.error || '');
  } catch (e) { report('mcp-connect-unknown', 'FAIL', e.message); }

  // 8. disconnectAll: callTool setelah putus gagal jujur.
  try {
    mcp.disconnectAll();
    const r = await mcp.callTool('mock', 'echo', { text: 'x' });
    const servers = mcp.listServers();
    report('mcp-disconnect',
      !r.ok && /tidak terhubung/.test(r.error) && servers[0].connected === false ? 'PASS' : 'FAIL',
      `error=${r.error}`);
  } catch (e) { report('mcp-disconnect', 'FAIL', e.message); }

  // 9. removeServer menghapus dari config.
  try {
    const r = mcp.removeServer('mock');
    const saved = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    report('mcp-remove-server',
      r.ok && !saved.servers.mock ? 'PASS' : 'FAIL', `removed=${r.ok}`);
  } catch (e) { report('mcp-remove-server', 'FAIL', e.message); }

  try { fs.unlinkSync(MOCK_PATH); } catch {}
  try { fs.unlinkSync(cfgPath); } catch {}
  const fail = results.filter(r => r.status === 'FAIL').length;
  console.log(`\n=== HASIL: ${results.length - fail}/${results.length} PASS, ${fail} FAIL ===`);
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
