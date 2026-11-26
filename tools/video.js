// Tool generate_video: buat video pendek (4-8 detik) dari teks dengan Veo.
// Prosesnya lama (menitan), jadi tool ini membuat background job dan
// langsung mengembalikan jobId; handler WA tidak diblokir. Hasil dikirim
// saat job selesai (lihat agent/jobs.js + onComplete di index.js).
// Veo TIDAK ada free tier — butuh key Gemini berbayar.
// Bila Veo tidak tersedia, pakai Puter txt2vid (tagihan ke akun Puter).
const fs = require('fs');
const path = require('path');
const veo = require('../providers/veo');
const puter = require('../providers/puter');

module.exports = {
  name: 'generate_video',
  description: 'Buat video pendek (4-8 detik) dari deskripsi TEKS dengan Veo. Tool ini HANYA menerima teks (prompt) — TIDAK bisa membuat video dari gambar lampiran; bila pengguna minta video dari gambar, jelaskan keterbatasan ini dengan jujur dan tawarkan video dari deskripsi teks sebagai alternatif. Butuh key Gemini berbayar (Veo tidak ada free tier); bila tool mengembalikan error karena key tidak tersedia, LAPORKAN apa adanya dan JANGAN mengarang bahwa video sedang dibuat atau sudah selesai. Prosesnya lama (menitan): tool membuat background job dan langsung mengembalikan jobId; hasil dikirim saat selesai. Jangan panggil tool ini dua kali untuk permintaan yang sama.',
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'Deskripsi video' },
      aspect_ratio: { type: 'string', description: '16:9 atau 9:16 (default 16:9)' },
      duration_seconds: { type: 'number', description: '4, 6, atau 8 (default 8)' }
    },
    required: ['prompt']
  },
  timeout: 60000, permission: 'external', provider: 'veo', skill: 'video-generation',
  handler: async (args, ctx) => {
    const prompt = String(args.prompt || '').trim();
    if (prompt.length < 3) return { ok: false, error: 'Deskripsi video terlalu pendek.' };
    if (!veo.available() && !puter.available()) {
      return { ok: false, error: 'Video butuh API key Gemini berbayar (Veo tidak ada free tier) atau token Puter. Belum ada yang tersedia.' };
    }
    const job = ctx.jobs.create({
      type: 'video',
      label: `Video: ${prompt.slice(0, 60)}`,
      ownerJid: ctx.jid,
      payload: { prompt, aspectRatio: args.aspect_ratio || '16:9', durationSeconds: args.duration_seconds || 8 }
    });
    ctx.jobs.run(job.id, async (j, update) => {
      update({ progress: 10 });
      if (!veo.available()) {
        // Puter txt2vid (tidak butuh key Gemini berbayar).
        const vid = await puter.video({ prompt: j.payload.prompt });
        fs.mkdirSync(ctx.filesDir, { recursive: true });
        const file = path.join(ctx.filesDir, `video-${j.id}.${vid.ext || 'mp4'}`);
        fs.writeFileSync(file, vid.buffer);
        return { file, caption: `Nih, videonya: "${j.payload.prompt}"` };
      }
      const { operationName } = await veo.startVideo({
        prompt: j.payload.prompt,
        aspectRatio: j.payload.aspectRatio,
        durationSeconds: j.payload.durationSeconds
      });
      ctx.jobs.update(j.id, { operationName, progress: 20 });
      const deadline = Date.now() + 10 * 60 * 1000;
      let pct = 20;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 10000));
        const cur = ctx.jobs.get(j.id);
        if (cur && cur.status === 'cancelled') throw new Error('Dibatalkan oleh pengguna.');
        const op = await veo.getOperation({ operationName });
        pct = Math.min(90, pct + 5);
        ctx.jobs.update(j.id, { progress: pct });
        if (op.done) {
          if (!op.videoUri) throw new Error('Veo selesai tapi tidak ada video.');
          const vid = await veo.downloadVideo({ videoUri: op.videoUri });
          fs.mkdirSync(ctx.filesDir, { recursive: true });
          const file = path.join(ctx.filesDir, `video-${j.id}.mp4`);
          fs.writeFileSync(file, vid.buffer);
          return { file, caption: `Nih, videonya: "${j.payload.prompt}"` };
        }
      }
      throw new Error('Video timeout (10 menit).');
    });
    return {
      ok: true, kind: 'job', jobId: job.id,
      message: `Siap, videonya lagi dibuat (job ${job.id}). Gua kabarin kalau udah selesai.`
    };
  }
};
