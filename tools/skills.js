// Tool pengelolaan skill saat runtime (tanpa restart bot).
// reload_skills: muat ulang folder skills/ setelah menambah/mengubah skill.
// enable_skill / disable_skill: aktif/nonaktifkan skill (ditulis ke
// frontmatter SKILL.md supaya bertahan melewati restart).
const reload_skills = {
  name: 'reload_skills',
  description: 'Muat ulang daftar skill dari folder skills/ (dipakai setelah menambah atau mengubah skill tanpa restart bot). Mengembalikan daftar skill yang aktif dan peringatan bila ada.',
  parameters: { type: 'object', properties: {} },
  timeout: 5000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    ctx.skills.reload();
    const list = ctx.skills.list();
    const errs = ctx.skills.errors || [];
    return {
      ok: true, kind: 'text',
      text: `Skill dimuat ulang: ${list.length} skill (${list.filter(s => s.available).length} tersedia).` +
        (errs.length ? '\nPeringatan:\n- ' + errs.join('\n- ') : '')
    };
  }
};

const enable_skill = {
  name: 'enable_skill',
  description: 'Aktifkan sebuah skill (berdasarkan nama). Perubahan disimpan ke SKILL.md.',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string', description: 'Nama skill, mis. web-research' } },
    required: ['name']
  },
  timeout: 5000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    const s = ctx.skills.setEnabled(String(args.name || '').trim(), true);
    if (!s) return { ok: false, error: `Skill tidak ditemukan: ${args.name}` };
    return { ok: true, kind: 'text', text: `Skill ${s.name} v${s.version} diaktifkan.` };
  }
};

const disable_skill = {
  name: 'disable_skill',
  description: 'Nonaktifkan sebuah skill (berdasarkan nama). Perubahan disimpan ke SKILL.md.',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string', description: 'Nama skill, mis. video-generation' } },
    required: ['name']
  },
  timeout: 5000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    const s = ctx.skills.setEnabled(String(args.name || '').trim(), false);
    if (!s) return { ok: false, error: `Skill tidak ditemukan: ${args.name}` };
    return { ok: true, kind: 'text', text: `Skill ${s.name} v${s.version} dinonaktifkan.` };
  }
};

module.exports = { reload_skills, enable_skill, disable_skill };
