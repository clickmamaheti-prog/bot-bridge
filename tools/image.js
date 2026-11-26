// Tool generate_image: buat gambar dari deskripsi teks.
// Tool edit_image: edit gambar lampiran user dari instruksi teks.
// Urutan provider generate: Anoman -> Gemini -> Puter -> Pollinations.
// Anoman (flux-schnell, Rp 71/gambar) adalah DEFAULT karena hasilnya paling
// proper (model FLUX asli), bukan hasil acak. Gemini/Puter/Pollinations
// hanya cadangan bila Anoman gagal.
// Anoman (flux-schnell, Rp 71/gambar) HANYA untuk generate, BUKAN edit:
// /v1/images/edits tidak ada dan field image di generations diabaikan.
// Puter (txt2img / img2img) adalah edit gambar yang BENAR (bukan regenerate);
// teruji: sepeda merah yang sama diubah jadi biru, komposisi tidak berubah.
// Edit lewat Pollinations butuh URL publik gambar masukan (ctx.publishFile,
// link acak di domain Sevalla, mekanisme yang sama dengan delivery file).
const fs = require('fs');
const path = require('path');
const gemini = require('../providers/gemini');
const pollinations = require('../providers/pollinations');
const puter = require('../providers/puter');
const anoman = require('../providers/anoman');

function saveImage(ctx, img) {
  fs.mkdirSync(ctx.imagesDir, { recursive: true });
  const file = path.join(ctx.imagesDir, `image-${Date.now()}.${img.ext}`);
  fs.writeFileSync(file, img.buffer);
  return file;
}

function resolveImagePath(image, ctx) {
  if (!image) return null;
  if (path.isAbsolute(String(image)) && fs.existsSync(image)) return image;
  const inImages = path.join(ctx.imagesDir || '', path.basename(String(image)));
  if (fs.existsSync(inImages)) return inImages;
  const inFiles = path.join(ctx.filesDir || '', path.basename(String(image)));
  if (fs.existsSync(inFiles)) return inFiles;
  return String(image); // biarkan provider yang memberi error "tidak ditemukan"
}

const generate_image = {
  name: 'generate_image',
  description: 'Buat gambar BARU dari deskripsi teks (ilustrasi, poster, visual apa pun). Pakai HANYA saat pengguna meminta dibuatkan gambar baru dari nol. JANGAN pakai untuk menjawab pertanyaan tentang gambar, pertanyaan tentang kemampuan ("lu bisa edit gambar ga?"), atau mengedit gambar lampiran (itu tugas edit_image). JANGAN pakai bila tidak ada permintaan gambar baru yang jelas. Mengembalikan file gambar yang dikirim ke WhatsApp.',
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'Deskripsi gambar (bahasa Inggris lebih baik)' },
      width: { type: 'number', description: 'Lebar gambar (default 1024)' },
      height: { type: 'number', description: 'Tinggi gambar (default 1024)' }
    },
    required: ['prompt']
  },
  timeout: 120000, permission: 'external', provider: 'anoman', skill: 'image-generation',
  handler: async (args, ctx) => {
    const prompt = String(args.prompt || '').trim();
    if (prompt.length < 3) return { ok: false, error: 'Deskripsi gambar terlalu pendek.' };
    const attempts = [];
    if (anoman.available()) {
      try {
        const img = await anoman.image({ prompt, width: args.width || 1024, height: args.height || 1024 });
        const file = saveImage(ctx, img);
        return { ok: true, kind: 'image', file, caption: `Nih, gambar "${prompt}"`, provider: 'anoman' };
      } catch (e) { attempts.push(`Anoman: ${e.message}`.slice(0, 150)); }
    }
    if (gemini.available()) {
      try {
        const img = await gemini.image({ prompt });
        const file = saveImage(ctx, img);
        return { ok: true, kind: 'image', file, caption: `Nih, gambar "${prompt}"`, provider: 'gemini' };
      } catch (e) { attempts.push(`Gemini: ${e.message}`.slice(0, 150)); }
    }
    if (puter.available()) {
      try {
        const img = await puter.image({ prompt, width: args.width || 1024, height: args.height || 1024 });
        const file = saveImage(ctx, img);
        return { ok: true, kind: 'image', file, caption: `Nih, gambar "${prompt}"`, provider: 'puter' };
      } catch (e) { attempts.push(`Puter: ${e.message}`.slice(0, 150)); }
    }
    try {
      const img = await pollinations.image({ prompt, width: args.width || 1024, height: args.height || 1024 });
      const file = saveImage(ctx, img);
      return { ok: true, kind: 'image', file, caption: `Nih, gambar "${prompt}"`, provider: 'pollinations' };
    } catch (e) { attempts.push(`Pollinations: ${e.message}`.slice(0, 150)); }
    return { ok: false, error: `Semua provider gambar gagal. ${attempts.join(' | ')}` };
  }
};

const edit_image = {
  name: 'edit_image',
  description: 'Edit gambar YANG DILAMPIRKAN user berdasarkan instruksi teks (ubah gaya, ganti warna, hapus background, tambah atau hapus objek, dll). Pakai HANYA saat ada gambar lampiran ("[Gambar terlampir: ...]") DAN pengguna minta gambar itu diubah. WAJIB isi argumen image dengan path lampiran yang tertulis di pesan user (persis sama). JANGAN pakai untuk membuat gambar baru dari nol (pakai generate_image). JANGAN mengaku sudah mengedit bila tool mengembalikan error; laporkan kegagalannya apa adanya. Mengembalikan file gambar hasil edit yang dikirim ke WhatsApp.',
  parameters: {
    type: 'object',
    properties: {
      image: { type: 'string', description: 'Path file gambar lampiran (persis seperti tertulis di pesan user)' },
      prompt: { type: 'string', description: 'Instruksi edit (bahasa Inggris lebih baik)' },
      width: { type: 'number', description: 'Lebar gambar hasil (default 1024)' },
      height: { type: 'number', description: 'Tinggi gambar hasil (default 1024)' }
    },
    required: ['image', 'prompt']
  },
  timeout: 180000, permission: 'external', provider: 'gemini', skill: 'image-generation',
  handler: async (args, ctx) => {
    const prompt = String(args.prompt || '').trim();
    if (prompt.length < 3) return { ok: false, error: 'Instruksi edit terlalu pendek.' };
    const imagePath = resolveImagePath(args.image, ctx);
    if (!imagePath || !fs.existsSync(imagePath)) return { ok: false, error: 'File gambar tidak ditemukan: ' + (args.image || '') };
    const attempts = [];
    if (gemini.available()) {
      try {
        const img = await gemini.editImage({ imagePath, prompt });
        const file = saveImage(ctx, img);
        return { ok: true, kind: 'image', file, caption: 'Nih, hasil editnya', provider: 'gemini' };
      } catch (e) { attempts.push(`Gemini: ${e.message}`.slice(0, 150)); }
    }
    if (puter.available()) {
      try {
        const img = await puter.editImage({ imagePath, prompt, width: args.width || 1024, height: args.height || 1024 });
        const file = saveImage(ctx, img);
        return { ok: true, kind: 'image', file, caption: 'Nih, hasil editnya', provider: 'puter' };
      } catch (e) { attempts.push(`Puter: ${e.message}`.slice(0, 150)); }
    }
    // Fallback Pollinations: butuh URL publik untuk gambar masukan.
    try {
      const pub = ctx.publishFile ? await ctx.publishFile(imagePath) : { ok: false, error: 'publishFile tidak tersedia di ctx' };
      if (!pub.ok) throw new Error(pub.error || 'Gagal membuat link publik untuk gambar.');
      const img = await pollinations.editImage({ imageUrl: pub.url, prompt, width: args.width || 1024, height: args.height || 1024 });
      const file = saveImage(ctx, img);
      return { ok: true, kind: 'image', file, caption: 'Nih, hasil editnya', provider: 'pollinations' };
    } catch (e) { attempts.push(`Pollinations: ${e.message}`.slice(0, 150)); }
    return { ok: false, error: `Semua provider edit gagal. ${attempts.join(' | ')}` };
  }
};

module.exports = { generate_image, edit_image };
