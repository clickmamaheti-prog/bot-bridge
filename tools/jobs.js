// Tool tugas background: lihat status dan batalkan job.
// Dipakai agent saat Reza menanyakan progres atau kelanjutan pekerjaan
// sebelumnya, dan saat Reza minta membatalkan tugas yang sedang berjalan.
// Path file TIDAK PERNAH ditampilkan mentah — user tidak bisa membuka path
// server; yang ditampilkan nama file + cara meminta kirim ulang.
const path = require('path');
const job_status = {
  name: 'job_status',
  description: 'Lihat status tugas background (mis. video yang sedang dibuat): daftar tugas terbaru pengguna ini, atau detail satu job bila diberi job_id. Pakai saat pengguna menanyakan progres, hasil, atau kelanjutan pekerjaan sebelumnya.',
  parameters: {
    type: 'object',
    properties: {
      job_id: { type: 'string', description: 'ID job (opsional; kosong = daftar tugas terbaru)' }
    },
    required: []
  },
  timeout: 5000, permission: 'read', skill: 'memory',
  handler: async (args, ctx) => {
    const mine = ctx.jobs.list().filter(j => j.ownerJid === ctx.jid);
    if (args.job_id) {
      const j = ctx.jobs.get(String(args.job_id));
      if (!j || j.ownerJid !== ctx.jid) return { ok: false, error: 'Job tidak ditemukan.' };
      return {
        ok: true, kind: 'text',
        text: `Job ${j.id}: ${j.label}\nStatus: ${j.status}, progres ${j.progress || 0}%\nDibuat: ${j.createdAt}` +
          (j.error ? `\nError: ${j.error}` : '') +
          (j.result && j.result.file ? `\nFile: ${path.basename(j.result.file)} (ketik: kirim ulang ${path.basename(j.result.file)} bila belum diterima)` : '')
      };
    }
    if (!mine.length) return { ok: true, kind: 'text', text: 'Tidak ada tugas background.' };
    const lines = mine.slice(0, 5).map(j =>
      `- ${j.id} (${j.label}): ${j.status}, ${j.progress || 0}%${j.error ? ' — error: ' + j.error : ''}`);
    return { ok: true, kind: 'text', text: 'Tugas background:\n' + lines.join('\n') };
  }
};

const cancel_job = {
  name: 'cancel_job',
  description: 'Batalkan tugas background yang masih antre/berjalan (mis. video yang tidak jadi dibuat).',
  parameters: {
    type: 'object',
    properties: {
      job_id: { type: 'string', description: 'ID job yang dibatalkan' }
    },
    required: ['job_id']
  },
  timeout: 5000, permission: 'write', skill: 'memory',
  handler: async (args, ctx) => {
    const j = ctx.jobs.get(String(args.job_id || ''));
    if (!j || j.ownerJid !== ctx.jid) return { ok: false, error: 'Job tidak ditemukan.' };
    if (j.status === 'done' || j.status === 'failed' || j.status === 'cancelled') {
      return { ok: false, error: `Job sudah ${j.status}, tidak bisa dibatalkan.` };
    }
    ctx.jobs.update(j.id, { status: 'cancelled', error: 'Dibatalkan oleh pengguna.' });
    return { ok: true, kind: 'text', text: `Job ${j.id} (${j.label}) dibatalkan.` };
  }
};

module.exports = { job_status, cancel_job };
