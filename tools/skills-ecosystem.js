// Tool pengelolaan Dynamic Skill Ecosystem (Fase 2 + perluasan runtime).
// Semua instalasi skill luar lewat approval gate: install_skill hanya
// membuat permintaan 'pending'; approve_skill_install yang memasang,
// dan skill terpasang SELALU mulai nonaktif. Tidak ada instalasi
// otomatis dari sumber luar tanpa persetujuan admin.
const path = require('path');
const { SkillEcosystem, BUILTIN_SKILLS } = require('../agent/skill-ecosystem');

function ecosystem(ctx) {
  const dir = ctx.skills && ctx.skills.dir
    ? ctx.skills.dir
    : path.join(process.env.WA_BOT_DIR || path.join(__dirname, '..'), 'skills');
  return new SkillEcosystem({ skillsDir: dir });
}

function toolList(ctx) {
  try {
    return (ctx.registry ? ctx.registry.list().map(t => t.name) : []);
  } catch { return []; }
}

const discover_skills = {
  name: 'discover_skills',
  description: 'Lihat sumber skill tepercaya (whitelist) atau daftar skill di satu sumber. Pakai sebelum memasang skill baru.',
  parameters: {
    type: 'object',
    properties: { source: { type: 'string', description: 'ID sumber, mis. anthropic. Kosongkan untuk daftar semua sumber.' } }
  },
  timeout: 15000, permission: 'read', skill: 'memory',
  handler: async (args, ctx) => {
    const eco = ecosystem(ctx);
    if (args.source) {
      const r = await eco.listSourceSkills(String(args.source));
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, kind: 'text', text: `Sumber ${r.source}: ${r.skills.length} skill:\n- ${r.skills.join('\n- ') || '(tidak ada)'}` };
    }
    const d = eco.discoverSources();
    if (!d.sources.length) return { ok: false, error: d.error || 'Tidak ada sumber skill.' };
    return {
      ok: true, kind: 'text',
      text: 'Sumber skill tepercaya:\n' + d.sources.map(s =>
        `- ${s.id} (${s.name}, prioritas ${s.priority}): ${s.repo}${s.allowed ? '' : ' — TIDAK DIIZINKAN'}`).join('\n')
    };
  }
};

const audit_skill = {
  name: 'audit_skill',
  description: 'Periksa keamanan sebuah SKILL.md sebelum dipasang (scan pola berbahaya + validasi). Beri teks SKILL.md langsung, atau sumber + nama skill untuk mengunduhnya.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Isi SKILL.md mentah' },
      source: { type: 'string', description: 'ID sumber whitelist (bila tidak memberi text)' },
      skill: { type: 'string', description: 'Nama/jalur skill di sumber (bila tidak memberi text)' }
    }
  },
  timeout: 15000, permission: 'read', skill: 'memory',
  handler: async (args, ctx) => {
    const eco = ecosystem(ctx);
    let text = args.text || '';
    if (!text && args.source && args.skill) {
      const r = await eco.fetchSkillText(String(args.source), String(args.skill));
      if (!r.ok) return { ok: false, error: r.error };
      text = r.text;
    }
    if (!text) return { ok: false, error: 'Beri text SKILL.md, atau source + skill.' };
    const { scanSkillText } = require('../agent/skill-scan');
    const r = scanSkillText(text);
    const lines = [
      `Hasil audit skill "${r.meta.name || '?'}": ${r.summary}`,
      `Verdict: ${r.verdict}`,
      ...(r.errors || []).length ? [`Error validasi: ${r.errors.join('; ')}`] : [],
      ...(r.findings || []).length ? ['Temuan:', ...r.findings.map(f => `- [${f.level}] ${f.pattern}: ${f.message}`)] : []
    ];
    return { ok: true, kind: 'text', text: lines.join('\n'), data: { verdict: r.verdict, findings: r.findings, errors: r.errors } };
  }
};

const install_skill = {
  name: 'install_skill',
  description: 'Minta pemasangan skill dari sumber tepercaya. HANYA membuat permintaan pending + scan keamanan — TIDAK langsung memasang. Admin harus menyetujui lewat approve_skill_install.',
  parameters: {
    type: 'object',
    properties: {
      source: { type: 'string', description: 'ID sumber whitelist, mis. anthropic' },
      skill: { type: 'string', description: 'Nama/jalur skill di sumber' },
      text: { type: 'string', description: 'Isi SKILL.md (bila sudah diunduh; kosongkan untuk unduh otomatis dari sumber)' }
    },
    required: ['source', 'skill']
  },
  timeout: 20000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    const eco = ecosystem(ctx);
    let text = args.text || '';
    if (!text) {
      const r = await eco.fetchSkillText(String(args.source), String(args.skill));
      if (!r.ok) return { ok: false, error: r.error };
      text = r.text;
    }
    const r = eco.requestInstall({ source: String(args.source), skill: String(args.skill), skillText: text });
    if (!r.ok) return { ok: false, error: r.reason || r.error, data: { id: r.id, verdict: r.verdict } };
    return {
      ok: true, kind: 'text',
      text: `Permintaan instalasi dibuat: ${r.id} (skill "${args.skill}" dari ${args.source}, scan: ${r.verdict}). Status: pending — menunggu persetujuan admin. Setelah disetujui, skill terpasang NONAKTIF.`,
      data: { id: r.id, verdict: r.verdict }
    };
  }
};

const approve_skill_install = {
  name: 'approve_skill_install',
  description: 'Setujui permintaan instalasi skill (pending). Skill terpasang dalam keadaan NONAKTIF — aktifkan terpisah dengan enable_skill.',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string', description: 'ID permintaan, mis. req-...' } },
    required: ['id']
  },
  timeout: 10000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    const eco = ecosystem(ctx);
    const r = eco.approveInstall(String(args.id || ''));
    if (!r.ok) return { ok: false, error: r.error };
    try { ctx.skills.reload(); } catch {}
    return {
      ok: true, kind: 'text',
      text: `Skill ${r.skill} v${r.version} terpasang (NONAKTIF).${r.warnings && r.warnings.length ? '\nPeringatan adaptasi:\n- ' + r.warnings.join('\n- ') : ''}\nAktifkan dengan enable_skill bila sudah direview.`
    };
  }
};

const reject_skill_install = {
  name: 'reject_skill_install',
  description: 'Tolak permintaan instalasi skill (pending) dengan alasan.',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'ID permintaan' },
      reason: { type: 'string', description: 'Alasan penolakan' }
    },
    required: ['id']
  },
  timeout: 5000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    const r = ecosystem(ctx).rejectInstall(String(args.id || ''), String(args.reason || ''));
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, kind: 'text', text: `Permintaan ${r.id} ditolak.` };
  }
};

const list_skill_sources = {
  name: 'list_skill_sources',
  description: 'Lihat daftar sumber skill tepercaya beserta prioritas dan catatannya.',
  parameters: { type: 'object', properties: {} },
  timeout: 5000, permission: 'read', skill: 'memory',
  handler: async (args, ctx) => {
    const d = ecosystem(ctx).discoverSources();
    if (!d.sources.length) return { ok: false, error: d.error || 'Tidak ada sumber skill.' };
    return {
      ok: true, kind: 'text',
      text: d.sources.map(s => `- ${s.id}: ${s.name} (${s.repo}, prioritas ${s.priority})${s.notes ? '\n  Catatan: ' + s.notes.slice(0, 300) : ''}`).join('\n')
    };
  }
};

const remove_skill = {
  name: 'remove_skill',
  description: 'Hapus skill yang terpasang (dipindah ke .trash, bisa dipulihkan). Skill bawaan tidak boleh dihapus.',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string', description: 'Nama skill' } },
    required: ['name']
  },
  timeout: 10000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    const name = String(args.name || '').trim();
    const r = ecosystem(ctx).removeSkill(name);
    if (!r.ok) return { ok: false, error: r.error };
    try { ctx.skills.reload(); } catch {}
    return { ok: true, kind: 'text', text: `Skill ${name} dihapus (dipindah ke trash, bisa dipulihkan dengan rollback_skill_install).` };
  }
};

const update_skill = {
  name: 'update_skill',
  description: 'Perbarui skill terpasang dengan isi SKILL.md baru (scan dulu; versi lama dibackup dan bisa dipulihkan).',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Nama skill' },
      text: { type: 'string', description: 'Isi SKILL.md baru' }
    },
    required: ['name', 'text']
  },
  timeout: 10000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    const r = ecosystem(ctx).updateSkill(String(args.name || '').trim(), String(args.text || ''));
    if (!r.ok) return { ok: false, error: r.error, data: r.findings ? { findings: r.findings } : undefined };
    try { ctx.skills.reload(); } catch {}
    return { ok: true, kind: 'text', text: `Skill ${r.skill} diperbarui ke v${r.version} (scan: ${r.scanVerdict}). Backup tersimpan dan bisa dipulihkan.` };
  }
};

const rollback_skill_install = {
  name: 'rollback_skill_install',
  description: 'Pulihkan skill dari backup terakhir (setelah update bermasalah atau penghapusan).',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string', description: 'Nama skill' } },
    required: ['name']
  },
  timeout: 10000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    const r = ecosystem(ctx).rollbackInstall(String(args.name || '').trim());
    if (!r.ok) return { ok: false, error: r.error };
    try { ctx.skills.reload(); } catch {}
    return { ok: true, kind: 'text', text: `Skill ${r.skill} dipulihkan dari ${r.restoredFrom}.` };
  }
};

const skill_status = {
  name: 'skill_status',
  description: 'Lihat kesiapan skill: aktif/nonaktif, butuh kunci, tool yang hilang. Kosongkan nama untuk semua skill.',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string', description: 'Nama skill (opsional)' } }
  },
  timeout: 5000, permission: 'read', skill: 'memory',
  handler: async (args, ctx) => {
    const eco = ecosystem(ctx);
    const tools = toolList(ctx);
    const name = String(args.name || '').trim();
    if (name) {
      const r = eco.readiness(name, ctx.skills, tools);
      if (!r.exists) return { ok: false, error: `Skill tidak ditemukan: ${name}` };
      return {
        ok: true, kind: 'text',
        text: `Skill ${r.name} v${r.version}: status ${r.status} (enabled: ${r.enabled}, tersedia: ${r.available})` +
          (r.missingDeps.length ? `\nButuh kunci/env: ${r.missingDeps.join(', ')}` : '') +
          (r.missingTools.length ? `\nTool belum tersedia: ${r.missingTools.join(', ')}` : ''),
        data: r
      };
    }
    const list = ctx.skills.list();
    const lines = list.map(s => {
      const r = eco.readiness(s.name, ctx.skills, tools);
      return `- ${s.name} v${s.version}: ${r.status}` +
        (r.missingDeps.length ? ` (butuh ${r.missingDeps.join(', ')})` : '') +
        (r.missingTools.length ? ` (tool hilang: ${r.missingTools.join(', ')})` : '');
    });
    return { ok: true, kind: 'text', text: `Status skill (${list.length}):\n${lines.join('\n')}` };
  }
};

module.exports = {
  discover_skills, audit_skill, install_skill, approve_skill_install,
  reject_skill_install, list_skill_sources, remove_skill, update_skill,
  rollback_skill_install, skill_status, BUILTIN_SKILLS
};
