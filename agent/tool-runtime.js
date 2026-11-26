// agent/tool-runtime.js — Universal Tool Runtime.
//
// Lapisan eksekusi tool yang dipakai agent loop (agent/core.js) dan tool
// pengelolaan skill. Tanggung jawabnya:
//   1. Validasi argumen terhadap JSON Schema tool (required, tipe, enum)
//      SEBELUM handler dipanggil — argumen salah dikembalikan sebagai
//      observasi jujur ke model, bukan crash di handler.
//   2. Permission: tool 'destructive' butuh persetujuan eksplisit
//      (opts.approved / ctx.approved). Tool 'write'/'external'/'read'
//      diizinkan dalam sesi owner (bot ini single-owner, whitelist).
//   3. Kredensial: tool yang terikat provider tanpa key (atau
//      requiresEnv yang kosong) gagal dengan pesan JUJUR 'belum
//      dikonfigurasi' — bukan gagal diam-diam, bukan klaim tersedia.
//   4. Eksekusi lewat registry.execute (timeout + audit log tetap di
//      sana) + metadata durasi.
//   5. Laporan kapabilitas: daftar tool + skill beserta status
//      ketersediaan yang sebenarnya.
//
// Skill vs tool: SKILL menentukan workflow/kemampuan (instruksi di
// SKILL.md); TOOL melakukan aksi nyata (kode JS). Runtime ini tidak
// mengubah perbedaan itu — ia hanya membuat eksekusi tool bisa
// divalidasi, diaudit, dan dilaporkan dengan jujur.
const providers = require('../providers');

// Provider -> env var yang menandakan ketersediaan (dipakai bila tool
// tidak mendeklarasikan requiresEnv sendiri). Provider tanpa key yang
// relevan (pollinations) dianggap selalu tersedia.
const PROVIDER_ENV = {
  exa: 'EXA_API_KEY',
  firecrawl: 'FIRECRAWL_API_KEY',
  gemini: 'API_KEY',
  veo: 'API_KEY'
};

function validateArgs(schema, args) {
  const errors = [];
  const a = (args && typeof args === 'object' && !Array.isArray(args)) ? args : {};
  const s = schema || {};
  const props = s.properties || {};
  for (const req of (s.required || [])) {
    if (a[req] === undefined || a[req] === null || a[req] === '') {
      errors.push(`parameter wajib "${req}" tidak diisi`);
    }
  }
  for (const [key, val] of Object.entries(a)) {
    const spec = props[key];
    if (!spec) continue;
    if (spec.type) {
      const t = spec.type;
      const okType = t === 'integer' ? Number.isInteger(val)
        : t === 'number' ? typeof val === 'number'
        : t === 'string' ? typeof val === 'string'
        : t === 'boolean' ? typeof val === 'boolean'
        : t === 'array' ? Array.isArray(val)
        : t === 'object' ? (val !== null && typeof val === 'object' && !Array.isArray(val))
        : true;
      if (!okType) errors.push(`parameter "${key}" harus bertipe ${t}`);
    }
    if (Array.isArray(spec.enum) && !spec.enum.includes(val)) {
      errors.push(`parameter "${key}" harus salah satu dari: ${spec.enum.join(', ')}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

function providerStatus(tool) {
  if (Array.isArray(tool.requiresEnv) && tool.requiresEnv.length) {
    const missing = tool.requiresEnv.filter(k => !process.env[k]);
    return { available: missing.length === 0, missingEnv: missing };
  }
  if (tool.provider) {
    try {
      const p = providers.get(tool.provider);
      if (p) {
        const avail = p.available();
        if (avail) return { available: true, missingEnv: [] };
        const envKey = PROVIDER_ENV[p.id];
        return { available: false, missingEnv: envKey ? [envKey] : [`provider ${p.id}`] };
      }
    } catch {}
  }
  return { available: true, missingEnv: [] };
}

function checkTool(name, registry) {
  const tool = registry.get(name);
  if (!tool) return { name, exists: false, available: false, missingEnv: [] };
  const st = providerStatus(tool);
  return {
    name, exists: true, available: st.available, missingEnv: st.missingEnv,
    description: tool.description, permission: tool.permission,
    provider: tool.provider, skill: tool.skill
  };
}

async function executeTool(registry, name, args, ctx, opts = {}) {
  const tool = registry.get(name);
  if (!tool) return { ok: false, error: `Tool tidak dikenal: ${name}` };
  const v = validateArgs(tool.parameters, args);
  if (!v.ok) {
    return {
      ok: false,
      error: `Argumen tool ${name} tidak valid: ${v.errors.join('; ')}`,
      validationErrors: v.errors
    };
  }
  if (tool.permission === 'destructive' && !opts.approved && !(ctx && ctx.approved)) {
    return {
      ok: false,
      error: `Tool ${name} butuh persetujuan admin sebelum dijalankan (permission: destructive).`,
      needsApproval: true
    };
  }
  const st = providerStatus(tool);
  if (!st.available) {
    return {
      ok: false,
      error: `Tool ${name} belum dikonfigurasi (butuh ${st.missingEnv.join(', ')}).`,
      needsKey: st.missingEnv
    };
  }
  const started = Date.now();
  const result = await registry.execute(name, args, ctx);
  if (result && typeof result === 'object') {
    result.meta = { tool: name, ms: Date.now() - started };
  }
  return result;
}

function capabilityReport(registry, skills) {
  const tools = registry.list().map(t => {
    const st = providerStatus(registry.get(t.name));
    return { ...t, available: st.available, missingEnv: st.missingEnv };
  });
  let skillList = [];
  try {
    skillList = (skills && typeof skills.list === 'function' ? skills.list() : [])
      .map(s => ({
        name: s.name, version: s.version, description: s.description,
        tools: s.tools || [], enabled: !!s.enabled, available: !!s.available,
        missingDeps: s.missingDeps || [],
        status: !s.enabled ? 'disabled' : !s.available ? 'needs-key' : 'active'
      }));
  } catch {}
  return {
    tools,
    skills: skillList,
    counts: {
      totalTools: tools.length,
      availableTools: tools.filter(t => t.available).length,
      totalSkills: skillList.length,
      activeSkills: skillList.filter(s => s.status === 'active').length
    }
  };
}

module.exports = { validateArgs, providerStatus, checkTool, executeTool, capabilityReport };
