// Tool Registry: daftar terpadu semua tool.
// Setiap tool: nama unik, deskripsi, skema input (JSON Schema),
// handler, timeout, permission, provider, skill.
// execute() menangani timeout, audit log, dan sanitasi argumen
// (nilai key/token/password tidak pernah masuk log).
const fs = require('fs');

function sanitizeArgs(args) {
  try {
    const s = JSON.stringify(args || {});
    const cleaned = s.replace(/"(api[_-]?key|token|secret|password|passwd)"\s*:\s*"[^"]*"/gi, '"$1":"[REDACTED]"');
    return cleaned.length > 300 ? cleaned.slice(0, 300) + '…' : cleaned;
  } catch {
    return '[unserializable]';
  }
}

class ToolRegistry {
  constructor({ auditLog } = {}) {
    this.tools = new Map();
    this.auditLog = auditLog || null;
  }

  register(tool) {
    if (!tool || !tool.name || typeof tool.handler !== 'function') {
      throw new Error('Tool tidak valid: butuh name + handler');
    }
    if (!/^[a-z0-9_]+$/.test(tool.name)) {
      throw new Error(`Nama tool "${tool.name}" harus huruf kecil/angka/underscore`);
    }
    if (this.tools.has(tool.name)) throw new Error(`Tool duplikat: ${tool.name}`);
    this.tools.set(tool.name, {
      name: tool.name,
      description: tool.description || '',
      parameters: tool.parameters || { type: 'object', properties: {} },
      handler: tool.handler,
      timeout: tool.timeout || 30000,
      permission: tool.permission || 'read',
      provider: tool.provider || null,
      skill: tool.skill || null,
      requiresEnv: tool.requiresEnv || null
    });
    return this;
  }

  get(name) { return this.tools.get(name) || null; }

  list() {
    return [...this.tools.values()].map(t => ({
      name: t.name, description: t.description, permission: t.permission,
      provider: t.provider, skill: t.skill, timeout: t.timeout
    }));
  }

  // Format OpenAI function calling untuk model.
  listForModel() {
    return [...this.tools.values()].map(t => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters }
    }));
  }

  audit(entry) {
    if (!this.auditLog) return;
    try { fs.appendFileSync(this.auditLog, JSON.stringify(entry) + '\n'); } catch {}
  }

  async execute(name, args, ctx) {
    const tool = this.get(name);
    if (!tool) return { ok: false, error: `Tool tidak dikenal: ${name}` };
    const started = Date.now();
    const a = (args && typeof args === 'object') ? args : {};
    let result;
    try {
      result = await Promise.race([
        tool.handler(a, ctx),
        new Promise((_, rej) => setTimeout(
          () => rej(new Error(`Tool ${name} timeout (${tool.timeout}ms)`)), tool.timeout))
      ]);
      if (!result || typeof result !== 'object') result = { ok: true, kind: 'text', text: String(result ?? '') };
      if (result.ok === undefined) result.ok = true;
    } catch (e) {
      result = { ok: false, error: e.message || String(e) };
    }
    this.audit({
      time: new Date().toISOString(),
      jid: ctx && ctx.jid ? String(ctx.jid) : '',
      tool: name, args: sanitizeArgs(a),
      ok: !!result.ok, ms: Date.now() - started, kind: result.kind || null
    });
    return result;
  }
}

module.exports = { ToolRegistry, sanitizeArgs };
