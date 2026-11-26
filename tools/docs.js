// Tool dokumen: buat dan baca file (teks/markdown/CSV/JSON).
// PDF/DOCX/XLSX belum didukung (butuh dependensi pdf-parse/docx/xlsx —
// belum terpasang; tool menolak dengan pesan jelas bila diminta).
const fs = require('fs');
const path = require('path');

function safeName(name) {
  const base = path.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || 'file.txt';
}

const create_document = {
  name: 'create_document',
  description: 'Buat file dokumen (teks, markdown, atau CSV) dan kirim sebagai lampiran WhatsApp. Pakai untuk membuat draf, laporan, tabel, atau catatan dalam bentuk file. File script .js dibuat di sandbox sementara dan dihapus setelah tugas selesai.',
  parameters: {
    type: 'object',
    properties: {
      filename: { type: 'string', description: 'Nama file, mis. laporan.md atau data.csv' },
      content: { type: 'string', description: 'Isi file' }
    },
    required: ['filename', 'content']
  },
  timeout: 15000, permission: 'write', skill: 'documents',
  handler: async (args, ctx) => {
    const filename = safeName(args.filename);
    const content = String(args.content ?? '');
    if (!content) return { ok: false, error: 'Isi file kosong.' };
    if (content.length > 1000000) return { ok: false, error: 'File terlalu besar (maks 1 MB).' };
    // Script sekali pakai (.js) ditulis ke sandbox sementara, bukan ke
    // folder files, supaya tidak menumpuk di server. Dokumen biasa tetap
    // ke files dan tetap bisa dikirim sebagai lampiran.
    const isScript = /\.js$/i.test(filename);
    const dir = isScript ? (ctx.sandboxDir || ctx.filesDir) : ctx.filesDir;
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, filename);
    fs.writeFileSync(file, content);
    return {
      ok: true, kind: 'file', file,
      caption: `Nih, filenya: ${filename}`,
      mime: filename.endsWith('.csv') ? 'text/csv' : 'text/plain'
    };
  }
};

const read_document = {
  name: 'read_document',
  description: 'Baca file teks/CSV/markdown yang ada di folder files bot. Pakai untuk membaca kembali file yang pernah dibuat.',
  parameters: {
    type: 'object',
    properties: {
      filename: { type: 'string', description: 'Nama file di folder files' }
    },
    required: ['filename']
  },
  timeout: 15000, permission: 'read', skill: 'documents',
  handler: async (args, ctx) => {
    const filename = safeName(args.filename);
    const file = path.join(ctx.filesDir, filename);
    if (!fs.existsSync(file)) return { ok: false, error: `File tidak ditemukan: ${filename}` };
    const stat = fs.statSync(file);
    if (stat.size > 1000000) return { ok: false, error: 'File terlalu besar (maks 1 MB).' };
    if (!/\.(txt|md|csv|json|log)$/i.test(filename)) {
      return { ok: false, error: 'Hanya file teks/CSV/Markdown/JSON yang bisa dibaca dengan tool ini. Untuk PDF pakai read_pdf, untuk XLSX pakai read_xlsx.' };
    }
    const content = fs.readFileSync(file, 'utf8');
    return { ok: true, kind: 'text', text: content.slice(0, 8000), data: { filename, size: stat.size } };
  }
};

const list_files = {
  name: 'list_files',
  description: 'Lihat daftar file yang ada di folder files bot (dokumen yang pernah dibuat). Pakai untuk menemukan file lama saat pengguna minta melanjutkan pekerjaan sebelumnya.',
  parameters: { type: 'object', properties: {} },
  timeout: 5000, permission: 'read', skill: 'documents',
  handler: async (args, ctx) => {
    fs.mkdirSync(ctx.filesDir, { recursive: true });
    const entries = fs.readdirSync(ctx.filesDir)
      .map(f => {
        try {
          const st = fs.statSync(path.join(ctx.filesDir, f));
          return { name: f, size: st.size, mtime: st.mtime.toISOString() };
        } catch { return null; }
      })
      .filter(e => e && e.size > 0)
      .sort((a, b) => b.mtime.localeCompare(a.mtime))
      .slice(0, 20);
    if (!entries.length) return { ok: true, kind: 'text', text: 'Folder files masih kosong.' };
    return {
      ok: true, kind: 'text',
      text: 'File yang tersedia:\n' + entries.map(e =>
        `- ${e.name} (${Math.round(e.size / 1024)} KB, ${e.mtime.slice(0, 10)})`).join('\n')
    };
  }
};

const read_pdf = {
  name: 'read_pdf',
  description: 'Baca isi teks dari file PDF di folder files bot (maks 1 MB).',
  parameters: {
    type: 'object',
    properties: { filename: { type: 'string', description: 'Nama file PDF di folder files' } },
    required: ['filename']
  },
  timeout: 30000, permission: 'read', skill: 'documents',
  handler: async (args, ctx) => {
    let pdfParse;
    try { pdfParse = require('pdf-parse'); }
    catch { return { ok: false, error: 'Pembaca PDF belum terpasang di bot.' }; }
    const filename = safeName(args.filename);
    const file = path.join(ctx.filesDir, filename);
    if (!fs.existsSync(file)) return { ok: false, error: `File tidak ditemukan: ${filename}` };
    if (fs.statSync(file).size > 1000000) return { ok: false, error: 'File terlalu besar (maks 1 MB).' };
    if (!/\.pdf$/i.test(filename)) return { ok: false, error: 'File harus berekstensi .pdf' };
    try {
      const buf = fs.readFileSync(file);
      let text = '';
      let pages = null;
      if (typeof pdfParse === 'function') {
        // API pdf-parse v1
        const data = await pdfParse(buf);
        text = data.text || '';
        pages = data.numpages || null;
      } else if (pdfParse && typeof pdfParse.PDFParse === 'function') {
        // API pdf-parse v2 (class)
        const parser = new pdfParse.PDFParse({ data: buf });
        const data = await parser.getText();
        text = data.text || '';
        pages = data.numpages || data.total || null;
      } else {
        return { ok: false, error: 'Pembaca PDF tidak dikenali (API berubah).' };
      }
      text = text.trim();
      if (!text) return { ok: false, error: 'PDF tidak mengandung teks yang bisa dibaca.' };
      return { ok: true, kind: 'text', text: text.slice(0, 8000), data: { filename, pages } };
    } catch (e) {
      return { ok: false, error: `Gagal membaca PDF: ${e.message}` };
    }
  }
};

const create_docx = {
  name: 'create_docx',
  description: 'Buat file DOCX (Word) dari teks. Baris diawali "# " jadi judul, "## " jadi subjudul. Kirim sebagai lampiran WhatsApp.',
  parameters: {
    type: 'object',
    properties: {
      filename: { type: 'string', description: 'Nama file, mis. laporan.docx' },
      content: { type: 'string', description: 'Isi dokumen' }
    },
    required: ['filename', 'content']
  },
  timeout: 30000, permission: 'write', skill: 'documents',
  handler: async (args, ctx) => {
    let docx;
    try { docx = require('docx'); }
    catch { return { ok: false, error: 'Pembuat DOCX belum terpasang di bot.' }; }
    const filename = safeName(args.filename);
    const name = /\.docx$/i.test(filename) ? filename : filename.replace(/\.[^.]+$/, '') + '.docx';
    const content = String(args.content ?? '');
    if (!content) return { ok: false, error: 'Isi dokumen kosong.' };
    try {
      const { Document, Packer, Paragraph, HeadingLevel } = docx;
      const children = content.split(/\r?\n/).map(line => {
        const t = line.trim();
        if (/^#\s+/.test(t)) return new Paragraph({ text: t.replace(/^#\s+/, ''), heading: HeadingLevel.HEADING_1 });
        if (/^##\s+/.test(t)) return new Paragraph({ text: t.replace(/^##\s+/, ''), heading: HeadingLevel.HEADING_2 });
        return new Paragraph({ text: line });
      });
      const doc = new Document({ sections: [{ children }] });
      const buf = await Packer.toBuffer(doc);
      fs.mkdirSync(ctx.filesDir, { recursive: true });
      const file = path.join(ctx.filesDir, name);
      fs.writeFileSync(file, buf);
      return {
        ok: true, kind: 'file', file,
        caption: `Nih, filenya: ${name}`,
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      };
    } catch (e) {
      return { ok: false, error: `Gagal membuat DOCX: ${e.message}` };
    }
  }
};

const create_xlsx = {
  name: 'create_xlsx',
  description: 'Buat file XLSX (Excel) dari data baris. Argumen rows berupa array baris (baris pertama = header), mis. [["Nama","Umur"],["Reza",36]]. Kirim sebagai lampiran WhatsApp.',
  parameters: {
    type: 'object',
    properties: {
      filename: { type: 'string', description: 'Nama file, mis. data.xlsx' },
      rows: { type: 'array', description: 'Array baris (array of array)' },
      sheet: { type: 'string', description: 'Nama sheet (default Sheet1)' }
    },
    required: ['filename', 'rows']
  },
  timeout: 30000, permission: 'write', skill: 'documents',
  handler: async (args, ctx) => {
    let XLSX;
    try { XLSX = require('xlsx'); }
    catch { return { ok: false, error: 'Pembuat XLSX belum terpasang di bot.' }; }
    const filename = safeName(args.filename);
    const name = /\.xlsx$/i.test(filename) ? filename : filename.replace(/\.[^.]+$/, '') + '.xlsx';
    const rows = Array.isArray(args.rows) ? args.rows : null;
    if (!rows || !rows.length) return { ok: false, error: 'Data rows kosong.' };
    try {
      const ws = XLSX.utils.aoa_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, String(args.sheet || 'Sheet1').slice(0, 31) || 'Sheet1');
      fs.mkdirSync(ctx.filesDir, { recursive: true });
      const file = path.join(ctx.filesDir, name);
      XLSX.writeFile(wb, file);
      return {
        ok: true, kind: 'file', file,
        caption: `Nih, filenya: ${name}`,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      };
    } catch (e) {
      return { ok: false, error: `Gagal membuat XLSX: ${e.message}` };
    }
  }
};

const read_xlsx = {
  name: 'read_xlsx',
  description: 'Baca isi file XLSX di folder files bot sebagai teks CSV (sheet pertama, maks 1 MB).',
  parameters: {
    type: 'object',
    properties: { filename: { type: 'string', description: 'Nama file XLSX di folder files' } },
    required: ['filename']
  },
  timeout: 30000, permission: 'read', skill: 'documents',
  handler: async (args, ctx) => {
    let XLSX;
    try { XLSX = require('xlsx'); }
    catch { return { ok: false, error: 'Pembaca XLSX belum terpasang di bot.' }; }
    const filename = safeName(args.filename);
    const file = path.join(ctx.filesDir, filename);
    if (!fs.existsSync(file)) return { ok: false, error: `File tidak ditemukan: ${filename}` };
    if (fs.statSync(file).size > 1000000) return { ok: false, error: 'File terlalu besar (maks 1 MB).' };
    if (!/\.xlsx$/i.test(filename)) return { ok: false, error: 'File harus berekstensi .xlsx' };
    try {
      const wb = XLSX.readFile(file);
      const ws = wb.Sheets[wb.SheetNames[0]];
      const text = XLSX.utils.sheet_to_csv(ws);
      return { ok: true, kind: 'text', text: text.slice(0, 8000), data: { filename, sheets: wb.SheetNames } };
    } catch (e) {
      return { ok: false, error: `Gagal membaca XLSX: ${e.message}` };
    }
  }
};

module.exports = { create_document, read_document, list_files, read_pdf, create_docx, create_xlsx, read_xlsx };
