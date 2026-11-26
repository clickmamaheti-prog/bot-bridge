// agent/mcp.js — MCP client minimal (stdio JSON-RPC 2.0).
//
// Menghubungkan Bot Bridge ke MCP server eksternal sebagai SUMBER TOOL
// (Fase 3 dimulai dari sini, atas perintah perluasan Fase 2 dari Reza).
//
// Aturan keamanan (K3):
//   - Server hanya berasal dari mcp.json yang ditulis admin — BUKAN dari
//     perintah user sembarang. addServer selalu allowed:false.
//   - connect() menolak server yang belum disetujui admin (allowed:false).
//   - Spawn tanpa shell (shell:false), argumen sebagai array; env server
//     hanya dari field env di config (bukan seluruh process.env).
//   - Kunci API server hanya dari config env / .env, tidak pernah dari chat.
//   - Tool MCP didaftarkan dengan prefix mcp_<server>_<tool> supaya tidak
//     bentrok dengan 28 tool bawaan; tool bawaan tidak pernah di-unregister.
//   - Timeout per request 10 detik; proses server dimatikan saat disconnect.
//
// Protokol: newline-delimited JSON-RPC 2.0 di stdio. Mendukung initialize,
// tools/list, tools/call. Tidak ada dependensi baru (child_process bawaan).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const RPC_TIMEOUT_MS = 10000;

class McpClient {
  constructor({ configPath }) {
    if (!configPath) throw new Error('McpClient butuh configPath (mcp.json)');
    this.configPath = configPath;
    this.config = { version: 1, servers: {} };
    this.clients = new Map(); // id -> { proc, buf, pending: Map, nextId, tools }
    try {
      if (fs.existsSync(configPath)) {
        const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        this.config = { version: raw.version || 1, servers: raw.servers || {} };
      }
    } catch {}
  }

  _save() {
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2));
    return true;
  }

  listServers() {
    return Object.entries(this.config.servers).map(([id, s]) => ({
      id, command: s.command, args: s.args || [], description: s.description || '',
      permission: s.permission || 'external', allowed: !!s.allowed,
      connected: this.clients.has(id),
      tools: this.clients.has(id) ? this.clients.get(id).tools.map(t => t.name) : []
    }));
  }

  getServer(id) { return this.config.servers[id] || null; }

  addServer(id, cfg) {
    if (!/^[a-z0-9-]+$/.test(String(id || ''))) {
      return { ok: false, error: 'id server harus huruf kecil/angka/dash' };
    }
    if (this.config.servers[id]) return { ok: false, error: `Server sudah ada: ${id}` };
    if (!cfg || !cfg.command || typeof cfg.command !== 'string') {
      return { ok: false, error: 'butuh command (path executable server MCP)' };
    }
    this.config.servers[id] = {
      command: cfg.command,
      args: Array.isArray(cfg.args) ? cfg.args : [],
      env: (cfg.env && typeof cfg.env === 'object') ? cfg.env : {},
      description: cfg.description || '',
      permission: cfg.permission || 'external',
      allowed: false
    };
    this._save();
    return { ok: true, id, allowed: false, note: 'Server tercatat tapi BELUM disetujui — pakai approveServer setelah review admin.' };
  }

  approveServer(id) {
    const s = this.config.servers[id];
    if (!s) return { ok: false, error: `Server tidak ditemukan: ${id}` };
    s.allowed = true;
    this._save();
    return { ok: true, id, allowed: true };
  }

  removeServer(id) {
    this.disconnect(id);
    if (!this.config.servers[id]) return { ok: false, error: `Server tidak ditemukan: ${id}` };
    delete this.config.servers[id];
    this._save();
    return { ok: true, id };
  }

  _request(client, method, params) {
    return new Promise((resolve, reject) => {
      const reqId = ++client.nextId;
      const timer = setTimeout(() => {
        client.pending.delete(reqId);
        reject(new Error(`MCP request timeout (${method}, ${RPC_TIMEOUT_MS}ms)`));
      }, RPC_TIMEOUT_MS);
      client.pending.set(reqId, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); }
      });
      try {
        client.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: reqId, method, params: params || {} }) + '\n');
      } catch (e) {
        client.pending.delete(reqId);
        clearTimeout(timer);
        reject(e);
      }
    });
  }

  _handleLine(client, line) {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id !== undefined && client.pending.has(msg.id)) {
      const p = client.pending.get(msg.id);
      client.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`MCP error: ${msg.error.message || JSON.stringify(msg.error)}`));
      else p.resolve(msg.result);
    }
  }

  async connect(id) {
    const s = this.config.servers[id];
    if (!s) return { ok: false, error: `Server tidak ditemukan: ${id}` };
    if (!s.allowed) {
      return { ok: false, error: `Server ${id} belum disetujui admin (allowed:false).`, needsApproval: true };
    }
    if (this.clients.has(id)) {
      return { ok: true, id, tools: this.clients.get(id).tools };
    }
    let proc;
    try {
      proc = spawn(s.command, s.args, {
        env: { ...process.env, ...(s.env || {}) },
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe']
      });
    } catch (e) {
      return { ok: false, error: `Gagal menjalankan server ${id}: ${e.message}` };
    }
    const client = { proc, buf: '', pending: new Map(), nextId: 0, tools: [] };
    this.clients.set(id, client);
    const failAll = (err) => {
      for (const p of client.pending.values()) p.reject(err);
      client.pending.clear();
    };
    proc.stdout.on('data', (chunk) => {
      client.buf += chunk.toString();
      let idx;
      while ((idx = client.buf.indexOf('\n')) !== -1) {
        const line = client.buf.slice(0, idx);
        client.buf = client.buf.slice(idx + 1);
        this._handleLine(client, line);
      }
    });
    proc.stderr.on('data', () => {}); // stderr server dicatat tidak ke log bot
    proc.on('error', (e) => { this.clients.delete(id); failAll(e); });
    proc.on('exit', () => { this.clients.delete(id); failAll(new Error(`Server MCP ${id} berhenti`)); });
    try {
      await this._request(client, 'initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'bot-bridge', version: '1.0.0' }
      });
      try {
        proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      } catch {}
      const listed = await this._request(client, 'tools/list', {});
      client.tools = Array.isArray(listed && listed.tools) ? listed.tools : [];
      return { ok: true, id, tools: client.tools };
    } catch (e) {
      this.disconnect(id);
      return { ok: false, error: `Gagal terhubung ke server ${id}: ${e.message}` };
    }
  }

  async connectApproved() {
    const results = [];
    for (const id of Object.keys(this.config.servers)) {
      if (!this.config.servers[id].allowed) continue;
      const r = await this.connect(id);
      results.push({ id, ...r });
    }
    return results;
  }

  async callTool(serverId, toolName, args) {
    const client = this.clients.get(serverId);
    if (!client) return { ok: false, error: `Server MCP tidak terhubung: ${serverId}` };
    try {
      const result = await this._request(client, 'tools/call', {
        name: toolName,
        arguments: (args && typeof args === 'object') ? args : {}
      });
      const content = (result && result.content) || [];
      const text = content.map(c => (c && c.text) || '').filter(Boolean).join('\n');
      if (result && result.isError) return { ok: false, error: text || 'MCP tool mengembalikan error' };
      return { ok: true, kind: 'text', text: text || JSON.stringify(result || {}).slice(0, 4000), data: result };
    } catch (e) {
      return { ok: false, error: `Panggilan MCP ${serverId}/${toolName} gagal: ${e.message}` };
    }
  }

  // Daftarkan tool dari semua server yang terhubung ke registry.
  registerInto(registry) {
    let count = 0;
    const skipped = [];
    for (const [serverId, client] of this.clients.entries()) {
      const server = this.config.servers[serverId] || {};
      for (const t of client.tools) {
        const name = `mcp_${serverId}_${String(t.name).replace(/[^a-z0-9_]/gi, '_').toLowerCase()}`;
        if (registry.get(name)) { skipped.push(name); continue; }
        try {
          registry.register({
            name,
            description: `[MCP ${serverId}] ${t.description || t.name}`,
            parameters: (t.inputSchema && t.inputSchema.type === 'object') ? t.inputSchema : { type: 'object', properties: {} },
            timeout: 15000,
            permission: server.permission || 'external',
            provider: `mcp:${serverId}`,
            skill: null,
            handler: async (args) => this.callTool(serverId, t.name, args)
          });
          count++;
        } catch { skipped.push(name); }
      }
    }
    return { registered: count, skipped };
  }

  disconnect(id) {
    const client = this.clients.get(id);
    if (!client) return false;
    try { client.proc.kill(); } catch {}
    this.clients.delete(id);
    return true;
  }

  disconnectAll() {
    for (const id of [...this.clients.keys()]) this.disconnect(id);
  }
}

module.exports = { McpClient };
