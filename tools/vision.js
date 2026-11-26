// Tool describe_image: agen MELIHAT gambar lewat Moondream (vision).
// Tanpa pertanyaan -> caption (deskripsi gambar). Dengan pertanyaan -> query
// (jawab pertanyaan itu berdasarkan gambar). Gambar dibaca dari file lokal
// (path lampiran pesan user). Key Moondream 1 + 2 di-rotate otomatis provider.
const fs = require('fs');
const path = require('path');
const moondream = require('../providers/moondream');

function resolveImagePath(image, ctx) {
  if (!image) return null;
  if (path.isAbsolute(String(image)) && fs.existsSync(image)) return image;
  const inImages = path.join(ctx.imagesDir || '', path.basename(String(image)));
  if (fs.existsSync(inImages)) return inImages;
  const inFiles = path.join(ctx.filesDir || '', path.basename(String(image)));
  if (fs.existsSync(inFiles)) return inFiles;
  return String(image); // biarkan provider yang memberi error "tidak ditemukan"
}

module.exports = {
  name: 'describe_image',
  description: 'Lihat dan pahami gambar yang dilampirkan user. Pakai saat user mengirim gambar dan bertanya tentang isinya, atau minta gambar dijelaskan. Tanpa pertanyaan: deskripsikan gambar. Dengan pertanyaan: jawab pertanyaan itu berdasarkan gambar. Path gambar diambil dari "[Gambar terlampir: ...]" di pesan user (persis sama); jangan mengarang path dan jangan menjawab tentang gambar tanpa memanggil tool ini dulu.',
  parameters: {
    type: 'object',
    properties: {
      image: { type: 'string', description: 'Path file gambar lampiran (persis seperti tertulis di pesan user)' },
      question: { type: 'string', description: 'Pertanyaan tentang gambar (opsional; kosongkan bila user hanya minta dijelaskan)' }
    },
    required: ['image']
  },
  timeout: 90000, permission: 'external', provider: 'moondream', skill: 'image-generation',
  handler: async (args, ctx) => {
    const imagePath = resolveImagePath(args.image, ctx);
    if (!imagePath) return { ok: false, error: 'Path gambar tidak diberikan.' };
    if (!moondream.available()) return { ok: false, error: 'Moondream belum dikonfigurasi (MOONDREAM_API_KEY).' };
    try {
      const q = String(args.question || '').trim();
      if (q) {
        const r = await moondream.query({ imagePath, question: q });
        return { ok: true, text: r.answer };
      }
      const r = await moondream.caption({ imagePath });
      return { ok: true, text: r.caption };
    } catch (e) {
      return { ok: false, error: (e.message || String(e)).slice(0, 300) };
    }
  }
};
