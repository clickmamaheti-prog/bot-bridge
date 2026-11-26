// agent/format.js — Centralized WhatsApp message formatter.
//
// Mengonversi Markdown (output Gemini / agent / tools / skill) ke format
// WhatsApp yang valid, supaya tidak ada karakter Markdown mentah (*, **, #,
// backtick, dst.) yang tampil di WhatsApp. Dipakai di send boundary
// (index.js: sendTracked / sendImageTracked / sendFileTracked) — SEMUA teks
// yang dikirim ke WhatsApp lewat sini, termasuk respons Gemini, hasil agent,
// hasil tool/skill, pesan error, notifikasi progres, dan hasil job.
//
// Aturan konversi (Markdown -> WhatsApp):
//   **teks** / __teks__  -> *teks*   (bold)
//   *teks* / _teks_      -> _teks_   (italic)
//   ~~teks~~             -> ~teks~   (strikethrough)
//   `teks`               -> teks     (inline code: backtick dibuang, isi polos)
//   " — " / " – " / " - " -> ", "    (dash berspasi dinormalisasi; hyphen tanpa spasi utuh)
//   "nama-file.ext"      -> nama-file.ext (kutip pembungkus nama file dibuang)
//   ```lang ... ```      -> ``` ... ``` (blok kode, nama bahasa dibuang)
//   # / ## / ###         -> teks biasa (tanpa #, rapi, dipisah baris kosong)
//   - / * / + (bullet)   -> • (konsisten, indent 2 spasi per level)
//   1. / 2. (nomor)      -> dipertahankan (1. 2. 3.)
//   > kutipan            -> │ kutipan
//   Tabel Markdown       -> baris "• Header: nilai | Header: nilai"
//   [teks](url)          -> "teks: url" (WhatsApp menautkan URL otomatis)
//   --- / *** / ___       -> dihapus (baris kosong)
// Marker hasil konversi dijamin BERPASANGAN (pakai placeholder internal),
// jadi tidak ada formatting ganda dan tidak ada marker mentah yang tersisa.
// Formatter ini idempotent untuk output-nya sendiri (tidak mengubah hasil
// yang sudah diformat) bila dipanggil sekali di send boundary.
//
// TIDAK mengubah Agent Core, tools, skills, provider, atau memory —
// modul ini hanya mengubah TEKS saat dikirim, bukan logika agen.

'use strict';

const MAX_MSG_LEN = 60000; // batas aman per pesan (limit platform 65536)

// Placeholder privat (karakter kontrol U+0001 — tidak pernah muncul di teks
// normal). Melindungi isi kode dan menandai hasil konversi agar dijamin
// berpasangan; dipulihkan di akhir, jadi tidak pernah terkirim.
const PH = {
  cb: (i) => `\u0001CB${i}\u0001`, // blok kode
  ic: (i) => `\u0001IC${i}\u0001`, // inline code
  b: (i) => `\u0001B${i}\u0001`,   // bold WA *
  it: (i) => `\u0001I${i}\u0001`,  // italic WA _
  s: (i) => `\u0001S${i}\u0001`,   // strikethrough WA ~
  bi: (i) => `\u0001BI${i}\u0001`  // bold+italic WA *_..._*
};
const PH_RE = /\u0001(CB|IC|B|I|S|BI)(\d+)\u0001/g;

function parseCells(line) {
  // "| a | b |" -> ["a", "b"]
  return line.split('|').slice(1, -1).map((c) => c.trim());
}

function isTableSep(line) {
  const t = line.trim();
  return t.includes('|') && t.includes('-') && /^[\s|:\-]+$/.test(t);
}

function isTableRow(line) {
  return /^\s*\|.*\|\s*$/.test(line);
}

// Konversi satu blok tabel (baris-baris berurutan) menjadi teks biasa.
function convertTableBlock(block) {
  let sepIdx = -1;
  for (let k = 0; k < block.length; k++) {
    if (isTableSep(block[k])) { sepIdx = k; break; }
  }
  const out = [];
  if (sepIdx > 0) {
    const header = parseCells(block[0]);
    for (let r = sepIdx + 1; r < block.length; r++) {
      const cells = parseCells(block[r]);
      const pairs = [];
      for (let c = 0; c < header.length; c++) {
        const v = (cells[c] || '').trim();
        if (v) pairs.push(`${header[c]}: ${v}`);
      }
      if (pairs.length) out.push('• ' + pairs.join(' | '));
      else if (cells.some((c) => c)) out.push('• ' + cells.join(' | '));
    }
  } else {
    for (const row of block) {
      const cells = parseCells(row).filter((c) => c);
      if (cells.length) out.push('• ' + cells.join(' | '));
    }
  }
  return out;
}

// Tahap blok: heading, tabel, kutipan, bullet, nomor, hr, setext.
function convertBlocks(text) {
  const lines = text.split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Blok tabel: kumpulkan baris-baris tabel berurutan.
    if (isTableRow(line)) {
      const block = [];
      let j = i;
      while (j < lines.length && isTableRow(lines[j])) { block.push(lines[j]); j++; }
      out.push(...convertTableBlock(block));
      i = j;
      continue;
    }

    // Heading ATX: "# ..." -> teks biasa (tanpa #), dipisah baris kosong.
    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) {
      const t = h[1].trim();
      if (t) {
        if (out.length && out[out.length - 1] !== '') out.push('');
        out.push(t);
        out.push('');
      }
      i++;
      continue;
    }

    // Heading setext: "Judul" diikuti "===" atau "---" -> teks biasa.
    if (i + 1 < lines.length && line.trim() !== '' &&
        !/^\s*[-*+]\s/.test(line) && !/^\s*\d+[.)]\s/.test(line) &&
        !/^\s*>/.test(line) && !isTableRow(line)) {
      const next = lines[i + 1];
      if (/^=+\s*$/.test(next) || /^-+\s*$/.test(next)) {
        if (out.length && out[out.length - 1] !== '') out.push('');
        out.push(line.trim());
        out.push('');
        i += 2;
        continue;
      }
    }

    // Horizontal rule -> baris kosong.
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { out.push(''); i++; continue; }

    // Kutipan: "> ..." -> "│ ..."
    const q = line.match(/^\s*>\s?(.*)$/);
    if (q) { out.push('│ ' + q[1]); i++; continue; }

    // Bullet: "- " / "* " / "+ " -> "• " (indent 2 spasi per level).
    const b = line.match(/^(\s*)[-*+]\s+(.*)$/);
    if (b) {
      const level = Math.floor(b[1].replace(/\t/g, '  ').length / 2);
      out.push('  '.repeat(level) + '• ' + b[2]);
      i++;
      continue;
    }

    // Daftar bernomor: "1) ..." -> "1. ..." (normalisasi).
    const n = line.match(/^(\s*)(\d+)\)\s+(.*)$/);
    if (n) { out.push(`${n[1]}${n[2]}. ${n[3]}`); i++; continue; }

    out.push(line);
    i++;
  }
  return out.join('\n');
}

// ---- Tahap restrukturisasi keterbacaan (Fase 0.2 + perbaikan) ----
// Menata struktur pesan (jarak antar bagian, pisah judul/deskripsi,
// potong paragraf panjang) — BUKAN sekadar konversi Markdown.
// Berlaku untuk daftar bernomor DAN bullet (- / * / + / •).
// Konservatif: tidak pernah mengubah blok kode, tabel, kutipan, atau
// daftar urutan proses (langkah tetap rapat, tanpa baris kosong antar
// langkah). Dipanggil di formatWhatsApp SETELAH perlindungan blok/inline
// code (isinya sudah jadi placeholder) dan SEBELUM convertBlocks.
const PROCESS_WORDS = /\b(langkah|tahap|pertama|kedua|ketiga|keempat|kelima|keenam|lalu|kemudian|selanjutnya|setelah itu)\b/i;
const TECH_NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
const NUMBERED_RE = /^(\s*)(\d+)[.)]\s+(.*)$/;
const LIST_ITEM_RE = /^(\s*)(?:\d+[.)]|[-*+•])\s+(.*)$/;
const SENTENCE_END_RE = /[.!?](?=\s|$)/g;
// Paragraf dipotong bila lebih panjang dari ini (dulu 600).
const LONG_PARA_MAX = 400;

function isRestructureSkippable(line) {
  const t = line.trim();
  if (!t) return true;
  if (t.startsWith('|')) return true; // baris tabel
  if (t.startsWith('>')) return true; // kutipan
  if (/^#{1,6}\s/.test(t)) return true; // heading
  if (t.startsWith('```')) return true; // pagar kode
  if (/^\u0001/.test(t)) return true; // placeholder (blok/inline code)
  return false;
}

// Baris paragraf biasa: bukan kosong, heading, tabel, kutipan, kode,
// daftar, atau garis pemisah.
function isParagraphLine(line) {
  const t = line.trim();
  if (!t) return false;
  if (isRestructureSkippable(t)) return false;
  if (LIST_ITEM_RE.test(t)) return false;
  if (/^(\*\*\*|---|___)\s*$/.test(t)) return false; // hr
  return true;
}

function splitLongParagraph(line, maxLen = LONG_PARA_MAX) {
  if (line.length <= maxLen) return [line];
  const parts = [];
  let rest = line;
  while (rest.length > maxLen) {
    const ends = [];
    let m;
    SENTENCE_END_RE.lastIndex = 0;
    while ((m = SENTENCE_END_RE.exec(rest)) !== null) ends.push(m.index);
    if (!ends.length) break;
    let cut = -1;
    for (const idx of ends) {
      if (idx + 1 <= maxLen && idx + 1 >= 100) cut = idx + 1;
      else if (idx + 1 > maxLen) break;
    }
    if (cut === -1) {
      const after = ends.find((idx) => idx + 1 > maxLen);
      if (after === undefined) break;
      cut = after + 1;
    }
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function restructureForReadability(input) {
  if (input === null || input === undefined) return '';
  const text = String(input);
  if (!text.trim()) return text;
  const lines = text.split('\n');
  const isList = (ln) => LIST_ITEM_RE.test(ln);
  // Apakah run ini urutan proses (langkah)? Dicek dari 2 baris sebelum
  // run (intro seperti "Langkah-langkahnya:") dan dari AWAL tiap item
  // (3 kata pertama) — kata proses di tengah deskripsi item (mis.
  // "lalu" atau "pertama" di kalimat penjelasan) TIDAK menandai run
  // sebagai proses, supaya daftar biasa tidak kehilangan jarak.
  const runIsProcess = (arr, start, end) => {
    const from = Math.max(0, start - 2);
    for (let k = from; k < start; k++) {
      if (PROCESS_WORDS.test(arr[k])) return true;
    }
    for (let k = start; k < end; k++) {
      if (!isList(arr[k])) continue;
      const content = arr[k].replace(LIST_ITEM_RE, '$2').replace(/[*_`]/g, '').trim();
      const first3 = content.split(/\s+/).slice(0, 3).join(' ');
      if (PROCESS_WORDS.test(first3)) return true;
    }
    return false;
  };

  // ---------- Pass 1: pisah judul/deskripsi ----------
  // Aturan (hanya untuk run BUKAN urutan proses):
  //  A. "marker Judul (nama-teknis): deskripsi panjang" (lama).
  //  B. "marker **Judul** –/—/: deskripsi panjang" (judul tebal).
  // Judul polos dengan dash ("Judul – deskripsi") SENGAJA tidak dipisah:
  // dash di tengah kalimat tidak bisa dibedakan dari pemisah judul.
  // Baris deskripsi hasil pisah dicatat di descLines supaya pass
  // berikutnya tahu baris itu milik itemnya.
  const descLines = new Set();
  const pass1 = [];
  let i = 0;
  while (i < lines.length) {
    if (isList(lines[i])) {
      let j = i;
      while (j < lines.length && (isList(lines[j]) || lines[j].trim() === '')) j++;
      const isProcess = runIsProcess(lines, i, j);
      while (i < j) {
        const ln = lines[i];
        if (!isProcess && ln.trim() !== '') {
          // Aturan A: "Judul (nama-teknis): deskripsi".
          const mA = ln.match(/^(\s*)((?:\d+[.)])|[-*+•])\s+([^(:]+?)\s*\(([^)]+)\):\s*(.+)$/);
          if (mA && TECH_NAME_RE.test(mA[4].trim()) && mA[5].trim().length > 40) {
            const title = mA[3].trim().replace(/\*\*/g, '');
            pass1.push(`${mA[1]}${mA[2]} **${title}**`);
            pass1.push(mA[5].trim());
            descLines.add(pass1.length - 1);
            i++;
            continue;
          }
          // Aturan B: "**Judul** –/—/: deskripsi" atau "**Judul**
          // deskripsi" (judul tebal di awal item, pemisah boleh hanya
          // spasi — pola umum output model untuk daftar).
          const mB = ln.match(/^(\s*)((?:\d+[.)])|[-*+•])\s+\*\*([^*]+?)\*\*\s*(?:[–—:\-]\s*)?(.+)$/);
          if (mB && mB[4].trim().length > 40) {
            pass1.push(`${mB[1]}${mB[2]} **${mB[3].trim()}**`);
            pass1.push(mB[4].trim());
            descLines.add(pass1.length - 1);
            i++;
            continue;
          }
        }
        pass1.push(ln);
        i++;
      }
    } else {
      pass1.push(lines[i]);
      i++;
    }
  }

  // ---------- Pass 2+3: struktur daftar ----------
  // Kelompokkan baris menjadi run daftar. Satu item = baris marker +
  // baris lanjutan: deskripsi hasil Pass 1, atau baris sambungan yang
  // kalimatnya belum selesai (baris item tidak diakhiri . ! ?).
  // Paragraf penutup setelah item terakhir BUKAN lanjutan — dipisah
  // dengan baris kosong (Pass 3), bukan diserap jadi milik item.
  const itemText = (it) => {
    const first = pass1[it.start].replace(LIST_ITEM_RE, '$2').trim();
    const rest = [];
    for (let q = it.start + 1; q < it.end; q++) rest.push(pass1[q].trim());
    return [first, ...rest].join(' ').trim();
  };
  const parseRuns = () => {
    const runs = [];
    let k = 0;
    while (k < pass1.length) {
      if (!isList(pass1[k])) { k++; continue; }
      const runStart = k;
      const items = [];
      let cur = null;
      while (k < pass1.length) {
        const ln = pass1[k];
        if (isList(ln)) {
          if (cur) items.push(cur);
          cur = { start: k, end: k + 1 };
          k++;
        } else if (ln.trim() === '') {
          break;
        } else if (cur && (descLines.has(k) || !/[.!?]\s*$/.test(pass1[k - 1].trim()))) {
          cur.end = k + 1;
          k++;
        } else {
          break;
        }
      }
      if (cur) items.push(cur);
      runs.push({ start: runStart, end: k, items });
    }
    return runs;
  };

  const runs = parseRuns();
  const runByStart = new Map(runs.map((r) => [r.start, r]));
  const out = [];
  let idx = 0;
  while (idx < pass1.length) {
    const run = runByStart.get(idx);
    if (!run) {
      out.push(pass1[idx]);
      idx++;
      continue;
    }
    // Batas awal run: pisahkan dari paragraf sebelumnya.
    if (out.length && isParagraphLine(out[out.length - 1])) out.push('');
    const isProcess = runIsProcess(pass1, run.start, run.end);
    // Baris kosong antar item bila run punya >= 3 item, bukan urutan
    // proses, dan ada item yang substansial (> 40 karakter). Syarat
    // lama (TIAP item > 60 karakter) terlalu ketat: satu item pendek
    // membatalkan jarak untuk seluruh daftar (live-s2/s3 di
    // test-live-fix.js gagal karenanya). Ambang 40 sejajar dengan
    // ambang pisah judul/deskripsi; daftar kata pendek dan bullet
    // bersarang (tiap item < 10 karakter) tetap rapat.
    const dense = run.items.length >= 3 && !isProcess &&
      run.items.some((it) => itemText(it).length > 40);
    for (let q = 0; q < run.items.length; q++) {
      if (q > 0 && dense && out.length && out[out.length - 1] !== '') out.push('');
      for (let l = run.items[q].start; l < run.items[q].end; l++) out.push(pass1[l]);
    }
    idx = run.end;
    // Batas akhir run: pisahkan dari paragraf sesudahnya.
    if (idx < pass1.length && isParagraphLine(pass1[idx]) &&
        out.length && out[out.length - 1] !== '') out.push('');
  }

  // ---------- Pass 4: potong paragraf panjang ----------
  // Bukan baris daftar, tabel, kutipan, heading, atau placeholder.
  const finalOut = [];
  for (const ln of out) {
    if (ln.trim() === '' || isRestructureSkippable(ln) || isList(ln)) {
      finalOut.push(ln);
    } else {
      const parts = splitLongParagraph(ln);
      for (let k = 0; k < parts.length; k++) {
        if (k > 0) finalOut.push('');
        finalOut.push(parts[k]);
      }
    }
  }
  return finalOut.join('\n');
}

// Konversi Markdown -> format WhatsApp. Input boleh null/undefined.
function formatWhatsApp(input) {
  if (input === null || input === undefined) return '';
  let text = String(input);
  if (!text.trim()) return text;

  const codeBlocks = [];
  const inlineCodes = [];
  const waBold = [];
  const waItalic = [];
  const waStrike = [];
  const waBoldItalic = [];

  // 1. Lindungi blok kode (```...```) — isinya tidak diproses.
  text = text.replace(/```[^\n`]*\n?([\s\S]*?)```/g, (m, body) => {
    codeBlocks.push(body.replace(/\n$/, ''));
    return PH.cb(codeBlocks.length - 1);
  });
  // 2. Lindungi inline code (`...`) — isinya tidak diproses.
  text = text.replace(/`([^`\n]+?)`/g, (m, body) => {
    inlineCodes.push(body);
    return PH.ic(inlineCodes.length - 1);
  });

  // 2b. Tahap restrukturisasi (Fase 0.2): tata struktur pesan — baris kosong
  //     antar item daftar padat, pisah judul/deskripsi, potong paragraf
  //     panjang. Blok/inline code sudah jadi placeholder, jadi aman.
  text = restructureForReadability(text);

  // 3. Tahap blok (heading, tabel, kutipan, bullet, nomor, hr).
  text = convertBlocks(text);

  // 4. Bold+italic: ***teks*** / ___teks___ -> *_teks_* (placeholder).
  text = text.replace(/\*\*\*([^*]+?)\*\*\*/g, (m, inner) => {
    waBoldItalic.push(inner);
    return PH.bi(waBoldItalic.length - 1);
  });
  text = text.replace(/___([^_]+?)___/g, (m, inner) => {
    waBoldItalic.push(inner);
    return PH.bi(waBoldItalic.length - 1);
  });

  // 5. Italic: *teks* (bukan bagian dari **) -> _teks_ (placeholder).
  //    _teks_ (Markdown italic) -> _teks_ (WA italic, placeholder agar
  //    tidak dihapus pembersihan dan dijamin berpasangan). Underscore di
  //    tengah kata (snake_case) tidak disentuh.
  text = text.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, (m, inner) => {
    waItalic.push(inner);
    return PH.it(waItalic.length - 1);
  });
  text = text.replace(/(?<![\w])_([^_\n]+?)_(?![\w])/g, (m, inner) => {
    waItalic.push(inner);
    return PH.it(waItalic.length - 1);
  });

  // 6. Bold: **teks** / __teks__ -> *teks* (placeholder).
  text = text.replace(/\*\*([^*]+?)\*\*/g, (m, inner) => {
    waBold.push(inner);
    return PH.b(waBold.length - 1);
  });
  text = text.replace(/__([^_]+?)__/g, (m, inner) => {
    waBold.push(inner);
    return PH.b(waBold.length - 1);
  });

  // 7. Strikethrough: ~~teks~~ -> ~teks~ (placeholder).
  text = text.replace(/~~([^~]+?)~~/g, (m, inner) => {
    waStrike.push(inner);
    return PH.s(waStrike.length - 1);
  });

  // 8. Link: [teks](url) -> "teks: url"; gambar ![alt](url) -> "alt: url".
  text = text.replace(/!\[([^\]]*?)\]\(([^)\s]+?)(?:\s+"[^"]*")?\)/g, (m, alt, url) =>
    (alt ? `${alt}: ${url}` : url));
  text = text.replace(/\[([^\]]+?)\]\(([^)\s]+?)(?:\s+"[^"]*")?\)/g, (m, label, url) =>
    `${label}: ${url}`);
  // Autolink: <https://...> -> https://...
  text = text.replace(/<((?:https?|ftp):\/\/[^>\s]+)>/g, '$1');

  // 9. Bersihkan sisa karakter Markdown mentah (yang tidak membentuk
  //     pasangan valid). Marker WA hasil konversi dan isi kode masih berupa
  //     placeholder, jadi aman dari pembersihan ini.
  //     * yang menempel kata (bukan " * " perkalian) -> hapus.
  text = text.replace(/(?<!\s)\*|\*(?!\s)/g, '');
  //     _ yang menempel di batas kata (bukan snake_case) -> hapus.
  text = text.replace(/(?<!\S)_|_(?!\S)/g, '');
  //     backtick sisa (tidak berpasangan) -> hapus.
  text = text.replace(/`/g, '');
  //     # di awal baris diikuti spasi (heading yang lolos) -> hapus # nya.
  text = text.replace(/^#+\s+/gm, '');

  // 10. Pulihkan kode (blok + inline). Blok kode tanpa nama bahasa.
  //     Dilakukan SETELAH pembersihan supaya backtick kode tidak terhapus.
  text = text.replace(PH_RE, (m, type, idx) => {
    const n = Number(idx);
    if (type === 'CB') return '```\n' + (codeBlocks[n] || '') + '\n```';
    if (type === 'IC') return inlineCodes[n] || '';
    return m; // placeholder WA — dipulihkan di tahap 11
  });

  // 11. Pulihkan marker WA hasil konversi (dijamin berpasangan).
  text = text.replace(PH_RE, (m, type, idx) => {
    const n = Number(idx);
    if (type === 'B') return `*${waBold[n] || ''}*`;
    if (type === 'I') return `_${waItalic[n] || ''}_`;
    if (type === 'S') return `~${waStrike[n] || ''}~`;
    if (type === 'BI') return `*_${waBoldItalic[n] || ''}_*`;
    return m;
  });
  // Pertahanan: placeholder yang tersisa karena bug -> hapus (jangan
  // sampai karakter kontrol terkirim ke WhatsApp).
  text = text.replace(/\u0001[A-Z]+\d+\u0001/g, '');

  // 11b. Bersihkan dash pemisah dan kutip pembungkus nama file. Blok kode
  //      (```) dilewati supaya tetap apa adanya; hyphen tanpa spasi tidak disentuh.
  text = text.split(/(```[\s\S]*?```)/g).map((seg, k) => {
    if (k % 2 === 1) return seg; // blok kode: utuh
    return seg
      .replace(/(?<=\S)[ \t]+[—–-][ \t]+(?=\S)/g, ', ')
      .replace(/["“”]([A-Za-z0-9_][\w.\-]*\.[A-Za-z][A-Za-z0-9]{0,7})["“”]/g, '$1');
  }).join('');

  // 12. Rapikan: maksimal 2 baris kosong berurutan, trim ujung.
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  return text;
}

// Pecah pesan panjang di batas aman (batas paragraf/baris) tanpa merusak
// struktur: tidak memotong di tengah blok kode (tutup lalu buka lagi),
// dan tidak memotong di tengah kata bila memungkinkan.
function splitMessage(text, maxLen = MAX_MSG_LEN) {
  if (!text) return [''];
  if (text.length <= maxLen) return [text];
  const lines = text.split('\n');
  const chunks = [];
  let cur = '';
  let inFence = false;
  const flush = () => {
    if (!cur) return;
    let chunk = cur;
    if (inFence) chunk += '\n```'; // tutup fence di akhir chunk
    chunks.push(chunk);
    cur = inFence ? '```' : ''; // buka lagi di awal chunk berikut
  };
  for (const line of lines) {
    const isFenceLine = line.trim().startsWith('```');
    let next = cur ? cur + '\n' + line : line;
    if (next.length > maxLen && cur) {
      flush();
      // Baris tunggal masih terlalu panjang -> pecah per kata.
      if (line.length > maxLen && !isFenceLine) {
        const words = line.split(' ');
        let wcur = cur;
        for (const w of words) {
          const wn = wcur ? wcur + ' ' + w : w;
          if (wn.length > maxLen && wcur) { chunks.push(wcur); wcur = w; }
          else wcur = wn;
        }
        cur = wcur;
        continue;
      }
      next = cur ? cur + '\n' + line : line;
    }
    cur = next;
    if (isFenceLine) inFence = !inFence;
  }
  if (cur) {
    let chunk = cur;
    if (inFence) chunk += '\n```';
    chunks.push(chunk);
  }
  return chunks.filter((c) => c.length > 0);
}

// Format lalu pecah (dipakai send boundary).
function formatAndSplit(input, maxLen = MAX_MSG_LEN) {
  return splitMessage(formatWhatsApp(input), maxLen);
}

module.exports = { formatWhatsApp, splitMessage, formatAndSplit, MAX_MSG_LEN, restructureForReadability };
