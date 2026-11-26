// Tool memori: simpan ingatan, reset riwayat, daftar skill.
const remember = {
  name: 'remember',
  description: 'Simpan ingatan permanen tentang pengguna (fakta/catatan). Pakai saat pengguna bilang "inget ..." atau "catat ...".',
  parameters: {
    type: 'object',
    properties: { text: { type: 'string', description: 'Isi yang disimpan' } },
    required: ['text']
  },
  timeout: 5000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    const text = String(args.text || '').trim();
    if (!text) return { ok: false, error: 'Tidak ada yang disimpan.' };
    const mem = ctx.memory.loadMemory(ctx.jid);
    mem.notes.push(text);
    ctx.memory.saveMemory(ctx.jid, mem);
    return { ok: true, kind: 'text', text: `Siap, udah gua catat: "${text}"` };
  }
};

const recall_memory = {
  name: 'recall_memory',
  description: 'Baca kembali catatan permanen yang tersimpan di memory (fakta/catatan). Pakai saat pengguna minta mengingat kembali apa yang pernah dicatat ("apa yang gua suruh inget", "inget apa aja", "cari di memory"). Query kosong = tampilkan semua catatan.',
  parameters: {
    type: 'object',
    properties: { query: { type: 'string', description: 'Kata kunci yang dicari di memory. Kosongkan untuk menampilkan semua catatan.' } },
    required: []
  },
  timeout: 5000, permission: 'read', skill: 'memory',
  handler: async (args, ctx) => {
    const query = String(args.query || '').trim();
    const mem = ctx.memory.loadMemory(ctx.jid);
    if (!query) {
      const items = [
        ...(mem.facts || []).map(f => ({ kind: 'fact', text: f })),
        ...(mem.notes || []).map(n => ({ kind: 'note', text: n }))
      ];
      if (!items.length) return { ok: true, kind: 'text', text: 'Belum ada catatan tersimpan di memory.' };
      return { ok: true, kind: 'text', text: `Catatan tersimpan (${items.length}):\n` + items.map(it => `- [${it.kind}] ${it.text}`).join('\n') };
    }
    const rel = ctx.memory.retrieveRelevant(mem, query);
    if (!rel.length) return { ok: true, kind: 'text', text: `Tidak ditemukan catatan yang cocok dengan "${query}" di memory.` };
    return { ok: true, kind: 'text', text: `Ditemukan ${rel.length} catatan untuk "${query}":\n` + rel.map(r => `- [${r.kind}, skor ${r.score}] ${r.text}`).join('\n') };
  }
};

const reset_history = {
  name: 'reset_history',
  description: 'Hapus riwayat obrolan pengguna ini.',
  parameters: { type: 'object', properties: {} },
  timeout: 5000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    ctx.history.clearHistory(ctx.jid);
    return { ok: true, kind: 'text', text: 'Memori obrolan sudah di-reset.' };
  }
};

const list_skills = {
  name: 'list_skills',
  description: 'Lihat daftar skill yang terpasang di bot beserta statusnya (aktif/tidak, tersedia/tidak).',
  parameters: { type: 'object', properties: {} },
  timeout: 5000, permission: 'read', skill: 'memory',
  handler: async (args, ctx) => {
    const list = ctx.skills.list();
    if (!list.length) return { ok: true, kind: 'text', text: 'Belum ada skill yang terpasang.' };
    const text = list.map(s =>
      `- ${s.name} v${s.version}: ${s.description}\n  status: ${s.enabled ? 'aktif' : 'nonaktif'}${s.available ? '' : ` (tidak tersedia — butuh ${s.missingDeps.join(', ')})`} [tools: ${s.tools.join(', ') || '-'}]`
    ).join('\n');
    return { ok: true, kind: 'text', text };
  }
};

module.exports = { remember, recall_memory, reset_history, list_skills };
