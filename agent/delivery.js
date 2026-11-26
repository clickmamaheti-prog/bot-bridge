// agent/delivery.js — Sistem delivery terpusat Bot WA v4.
//
// SATU pintu keluar untuk semua hasil pekerjaan agent ke WhatsApp.
// Prinsip: agent bukan hanya harus berhasil mengerjakan tugas, tetapi juga
// harus memastikan hasilnya SAMPAI ke pengguna.
//
// Rantai fallback (per jenis hasil):
//   file   : dokumen WA -> link publik (webroot VPS) -> teks bertahap / penjelasan
//   gambar : gambar WA -> dokumen WA -> teks penjelasan
//   teks   : teks bertahap (format+split), retry 1x per chunk yang gagal
//   laporan: file dokumen + link HTML (bila .md) + teks bertahap bila dokumen gagal
//
// Modul ini TIDAK mengimpor Baileys — ia menerima fungsi pengirim dari
// index.js (sendTracked / sendImageTracked / sendFileTracked) yang sudah
// mengembalikan laporan { sent, total, error } / { ok, error } dan TIDAK
// pernah throw. Semua method di sini juga TIDAK PERNAH throw: setiap
// kegagalan dikembalikan sebagai status + dicatat ke delivery-log.jsonl.
//
// Status: 'ok' | 'partial' | 'fallback' | 'failed'
//   ok       = kanal utama berhasil
//   partial  = sebagian chunk teks terkirim
//   fallback = kanal utama gagal, kanal cadangan berhasil (atau teks penjelasan terkirim)
//   failed   = semua kanal gagal (user tetap menerima penjelasan bila teks masih bisa dikirim;
//              bila teks pun gagal, hanya tercatat di log)
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { formatWhatsApp } = require('./format');

const MAX_FILE_BYTES = 1000000; // sama seperti batas tools (1 MB)
const MAX_TEXT_FALLBACK_CHARS = 500000; // isi file teks yang dibaca untuk fallback
const TEXT_EXTS = new Set(['.txt', '.md', '.csv', '.json', '.log', '.html', '.htm']);
const MAX_LOG_LINES = 2000;
const KEEP_LOG_LINES = 1000;
const LOG_PRUNE_BYTES = 512 * 1024;

function safeName(name) {
  const base = path.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || 'file.txt';
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// Konversi Markdown minimal -> HTML (untuk link laporan yang bisa dibaca di browser HP).
// Aman: escape dulu, lalu transformasi per baris. Bukan parser Markdown lengkap.
function markdownToHtml(md) {
  const lines = String(md || '').split('\n');
  const out = [];
  let inList = false;
  let inCode = false;
  const closeList = () => { if (inList) { out.push('</ul>'); inList = false; } };
  const inline = (t) => {
    let s = escapeHtml(t);
    s = s.replace(/`([^`]+?)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, '<em>$1</em>');
    return s;
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (/^\s*```/.test(line)) {
      closeList();
      inCode = !inCode;
      out.push(inCode ? '<pre><code>' : '</code></pre>');
      continue;
    }
    if (inCode) { out.push(escapeHtml(raw)); continue; }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      closeList();
      const lvl = h[1].length;
      out.push(`<h${lvl}>${inline(h[2].trim())}</h${lvl}>`);
      continue;
    }
    const b = line.match(/^\s*[-*+]\s+(.*)$/);
    if (b) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${inline(b[1])}</li>`);
      continue;
    }
    const n = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (n) {
      closeList();
      out.push(`<p>${inline(line.trim())}</p>`);
      continue;
    }
    if (!line.trim()) { closeList(); continue; }
    closeList();
    out.push(`<p>${inline(line.trim())}</p>`);
  }
  closeList();
  if (inCode) out.push('</code></pre>');
  return '<!DOCTYPE html><html lang="id"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<style>body{font-family:system-ui,sans-serif;max-width:680px;margin:32px auto;padding:0 18px;line-height:1.6;color:#111}h1{font-size:24px}h2{font-size:20px}h3{font-size:17px}code{background:#f0f0f0;padding:1px 5px;border-radius:4px}pre{background:#f4f4f4;padding:12px;border-radius:6px;overflow-x:auto}pre code{background:none;padding:0}li{margin:4px 0}</style>'
    + '</head><body>' + out.join('\n') + '</body></html>';
}

function createDelivery(opts) {
  const sendText = opts.sendText;     // async (jid, text, quoted) -> { sent, total, error }
  const sendImage = opts.sendImage;   // async (jid, file, caption, quoted) -> { ok, error }
  const sendFile = opts.sendFile;     // async (jid, file, caption, quoted) -> { ok, error }
  const filesDir = opts.filesDir || '';
  const webroot = opts.webroot || path.join(__dirname, '..', 'shared');
  const publicBase = (opts.publicBase || '').replace(/\/$/, '');
  const logFile = opts.logFile || null;
  const verifyUrlOverride = opts.verifyUrl || null; // untuk tes: ganti cek HTTP nyata

  function log(entry) {
    if (!logFile) return;
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
      try {
        if (fs.statSync(logFile).size > LOG_PRUNE_BYTES) {
          const lines = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
          if (lines.length > MAX_LOG_LINES) {
            fs.writeFileSync(logFile, lines.slice(-KEEP_LOG_LINES).join('\n') + '\n');
          }
        }
      } catch {}
    } catch (e) {
      console.error('[delivery] gagal menulis log:', e.message);
    }
  }

  function readLog(limit = 50) {
    try {
      if (!logFile || !fs.existsSync(logFile)) return [];
      const lines = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
      return lines.slice(-limit).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } catch { return []; }
  }

  function lastStatusForFile(fileName) {
    const entries = readLog(200).reverse();
    const base = path.basename(String(fileName || ''));
    for (const e of entries) {
      if (e.file && path.basename(e.file) === base) return e;
    }
    return null;
  }

  async function safeSend(fn, what) {
    try {
      const r = await fn();
      return r && typeof r === 'object' ? r : { ok: true };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e), _what: what };
    }
  }

  // Verifikasi link publik benar-benar bisa dibuka (GET lokal ke nginx).
  function verifyUrl(urlPath) {
    return new Promise((resolve) => {
      const req = http.get({ host: '127.0.0.1', port: 8080, path: urlPath, timeout: 5000 }, (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      });
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.on('error', () => resolve(false));
    });
  }

  // Salin file hasil ke webroot publik + verifikasi. Kembalikan { ok, url }.
  async function publishFile(filePath) {
    try {
      if (!fs.existsSync(filePath)) return { ok: false, error: 'File tidak ditemukan: ' + path.basename(filePath) };
      const stat = fs.statSync(filePath);
      if (stat.size > MAX_FILE_BYTES) return { ok: false, error: 'File terlalu besar untuk link publik (maks 1 MB).' };
      fs.mkdirSync(webroot, { recursive: true });
      const name = safeName(path.basename(filePath));
      const token = crypto.randomBytes(8).toString('hex');
      const pubName = `${token}-${name}`;
      const dest = path.join(webroot, pubName);
      fs.copyFileSync(filePath, dest);
      let url = `${publicBase}/${pubName}`;
      // Bila file Markdown, sediakan juga versi HTML agar enak dibaca di browser HP.
      if (/\.md$/i.test(name)) {
        try {
          const html = markdownToHtml(fs.readFileSync(filePath, 'utf8'));
          const htmlName = pubName.replace(/\.md$/i, '.html');
          fs.writeFileSync(path.join(webroot, htmlName), html);
          const okHtml = await (verifyUrlOverride || verifyUrl)(`/shared/${htmlName}`);
          if (okHtml) url = `${publicBase}/${htmlName}`;
        } catch {}
      }
      const ok = await (verifyUrlOverride || verifyUrl)(`/shared/${pubName}`);
      if (!ok) return { ok: false, error: 'File tersalin tapi link tidak menjawab (nginx).' };
      return { ok: true, url, file: dest };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  }

  // Teks: kirim lewat sendText (sudah format+split di dalamnya).
  async function deliverText(jid, text, { quoted } = {}) {
    const r = await safeSend(() => sendText(jid, text, quoted), 'text');
    const sent = typeof r.sent === 'number' ? r.sent : (r.ok === false ? 0 : 1);
    const total = typeof r.total === 'number' ? r.total : 1;
    const status = sent === 0 ? 'failed' : sent < total ? 'partial' : 'ok';
    log({ kind: 'text', jid, channel: 'text', status, chunks: `${sent}/${total}`, error: r.error || undefined });
    return { status, sent, total, error: r.error || null };
  }

  // File: dokumen WA -> link publik -> teks bertahap / penjelasan.
  async function deliverFile(jid, filePath, caption, { quoted, silent } = {}) {
    const name = path.basename(String(filePath || ''));
    if (!filePath || !fs.existsSync(filePath)) {
      log({ kind: 'file', file: name, jid, channel: 'text', status: 'failed', error: 'file tidak ditemukan' });
      if (silent) return { status: 'failed', channel: 'text', contentDelivered: false, error: 'file tidak ditemukan' };
      const msg = `Maaf, file ${name || '?'} tidak ditemukan di bot, jadi tidak bisa dikirim. Coba minta dibuat ulang.`;
      const t = await deliverText(jid, msg, { quoted });
      log({ kind: 'file', file: name, jid, channel: 'text', status: t.status === 'ok' ? 'fallback' : 'failed', error: 'file tidak ditemukan' });
      return { status: t.status === 'ok' ? 'fallback' : 'failed', channel: 'text', contentDelivered: false, error: 'file tidak ditemukan' };
    }
    const size = fs.statSync(filePath).size;
    if (size > MAX_FILE_BYTES) {
      log({ kind: 'file', file: name, jid, channel: 'text', status: 'failed', error: 'file terlalu besar' });
      if (silent) return { status: 'failed', channel: 'text', contentDelivered: false, error: 'file terlalu besar' };
      const msg = `Maaf, file ${name} terlalu besar (${Math.round(size / 1024)} KB, maks 1 MB) jadi tidak bisa dikirim lewat WhatsApp.`;
      const t = await deliverText(jid, msg, { quoted });
      log({ kind: 'file', file: name, jid, channel: 'text', status: t.status === 'ok' ? 'fallback' : 'failed', error: 'file terlalu besar' });
      return { status: t.status === 'ok' ? 'fallback' : 'failed', channel: 'text', contentDelivered: false, error: 'file terlalu besar' };
    }

    // 1. Dokumen WhatsApp (kanal utama).
    const r1 = await safeSend(() => sendFile(jid, filePath, caption, quoted), 'file');
    if (r1.ok !== false && !r1.error) {
      log({ kind: 'file', file: name, jid, channel: 'document', status: 'ok' });
      return { status: 'ok', channel: 'document', contentDelivered: true };
    }
    const err1 = r1.error || 'gagal kirim dokumen';

    // 2. Link publik (kanal cadangan).
    const pub = await publishFile(filePath);
    if (pub.ok) {
      const linkText = `${caption ? formatWhatsApp(caption) + '\n' : ''}Dokumen gagal terkirim sebagai lampiran (${err1}), tapi bisa dibuka di sini:\n${pub.url}`;
      const t = await deliverText(jid, linkText, { quoted });
      if (t.status === 'ok' || t.status === 'partial') {
        log({ kind: 'file', file: name, jid, channel: 'link', status: 'fallback', error: err1, url: pub.url });
        return { status: 'fallback', channel: 'link', url: pub.url, contentDelivered: true, error: err1 };
      }
    }
    const err2 = pub.ok ? 'gagal kirim teks link' : pub.error;

    // 3. Teks bertahap (isi file bila teks) atau penjelasan.
    if (TEXT_EXTS.has(path.extname(name).toLowerCase())) {
      try {
        const content = fs.readFileSync(filePath, 'utf8');
        const head = `${caption ? caption + '\n\n' : ''}Lampiran "${name}" gagal terkirim (${err1}), jadi isinya gua kirim sebagai teks:\n\n`;
        const t = await deliverText(jid, head + content.slice(0, MAX_TEXT_FALLBACK_CHARS), { quoted });
        const st = t.status === 'ok' ? 'fallback' : t.status;
        log({ kind: 'file', file: name, jid, channel: 'text', status: st, error: `${err1} | ${err2}` });
        return { status: st, channel: 'text', contentDelivered: true, error: `${err1} | ${err2}` };
      } catch (e) {
        // jatuh ke penjelasan di bawah
      }
    }
    log({ kind: 'file', file: name, jid, channel: 'text', status: 'failed', error: `${err1} | ${err2}` });
    if (silent) return { status: 'failed', channel: 'text', contentDelivered: false, error: `${err1} | ${err2}` };
    const explain = `Maaf, file ${name} gagal terkirim. Lampiran WhatsApp gagal (${err1}) dan link publik juga gagal (${err2}). Ketik: kirim ulang ${name} untuk mencoba lagi.`;
    const t = await deliverText(jid, explain, { quoted });
    const st = t.status === 'ok' ? 'fallback' : 'failed';
    log({ kind: 'file', file: name, jid, channel: 'text', status: st, error: `${err1} | ${err2}` });
    return { status: st, channel: 'text', contentDelivered: false, error: `${err1} | ${err2}` };
  }

  // Gambar: gambar WA -> dokumen WA -> teks penjelasan.
  async function deliverImage(jid, filePath, caption, { quoted, silent } = {}) {
    const name = path.basename(String(filePath || ''));
    if (!filePath || !fs.existsSync(filePath)) {
      log({ kind: 'image', file: name, jid, channel: 'text', status: 'failed', error: 'file tidak ditemukan' });
      if (silent) return { status: 'failed', channel: 'text', contentDelivered: false, error: 'file tidak ditemukan' };
      const t = await deliverText(jid, `Maaf, gambar ${name || '?'} tidak ditemukan di bot.`, { quoted });
      log({ kind: 'image', file: name, jid, channel: 'text', status: t.status === 'ok' ? 'fallback' : 'failed', error: 'file tidak ditemukan' });
      return { status: t.status === 'ok' ? 'fallback' : 'failed', channel: 'text', contentDelivered: false, error: 'file tidak ditemukan' };
    }
    const r1 = await safeSend(() => sendImage(jid, filePath, caption, quoted), 'image');
    if (r1.ok !== false && !r1.error) {
      log({ kind: 'image', file: name, jid, channel: 'image', status: 'ok' });
      return { status: 'ok', channel: 'image', contentDelivered: true };
    }
    const err1 = r1.error || 'gagal kirim gambar';
    const r2 = await safeSend(() => sendFile(jid, filePath, caption, quoted), 'file');
    if (r2.ok !== false && !r2.error) {
      log({ kind: 'image', file: name, jid, channel: 'document', status: 'fallback', error: err1 });
      return { status: 'fallback', channel: 'document', contentDelivered: true, error: err1 };
    }
    const err2 = r2.error || 'gagal kirim dokumen';
    if (silent) {
      log({ kind: 'image', file: name, jid, channel: 'text', status: 'failed', error: `${err1} | ${err2}` });
      return { status: 'failed', channel: 'text', contentDelivered: false, error: `${err1} | ${err2}` };
    }
    const t = await deliverText(jid, `Maaf, gambar ${name} gagal terkirim (${err1}; sebagai dokumen juga gagal: ${err2}). Coba minta dibuat ulang.`, { quoted });
    const st = t.status === 'ok' ? 'fallback' : 'failed';
    log({ kind: 'image', file: name, jid, channel: 'text', status: st, error: `${err1} | ${err2}` });
    return { status: st, channel: 'text', contentDelivered: false, error: `${err1} | ${err2}` };
  }

  // Halaman web (landing page): kirim file HTML sebagai dokumen WA DAN
  // link review publik (bukan link-sebagai-fallback saja). Pola ini sama
  // seperti chat MethaTech: user dapat file-nya sekaligus bisa buka dan
  // review hasilnya langsung di browser HP.
  async function deliverPage(jid, filePath, url, caption, { quoted, silent } = {}) {
    const name = path.basename(String(filePath || ''));
    const r = await deliverFile(jid, filePath, caption || '', { quoted, silent });
    if (!url) return r;
    const linkText = `Buka buat review di browser HP:\n${url}`;
    const t = await deliverText(jid, linkText, {});
    if (t.status === 'ok' || t.status === 'partial') {
      log({ kind: 'page', file: name, jid, channel: 'link', status: 'ok', url });
      return { status: r.status === 'ok' ? 'ok' : r.status, channel: 'document+link', contentDelivered: true, url };
    }
    log({ kind: 'page', file: name, jid, channel: 'link', status: 'failed', error: t.error || 'gagal kirim teks link', url });
    return { status: r.status, channel: r.channel || 'document', contentDelivered: r.contentDelivered, url, error: t.error || 'link review gagal terkirim' };
  }

  // Hasil akhir agent: kirim SEMUA artifact berurutan, lalu teks akhir.
  // answer: { kind:'text'|'image'|'file'|'job', text?, file?, caption?, artifacts? }
  async function deliverAgentResult(jid, answer, { quoted } = {}) {
    const delivered = [];
    const failed = [];
    const fallbacks = [];
    // Quote hanya di pesan pertama yang benar-benar terkirim dalam satu
    // giliran delivery. Artifact yang gagal diam-diam (silent) tidak
    // menghabiskan quote, jadi teks akhir tetap bisa me-reply pesan user.
    let sentAnything = false;
    let artifactIndex = 0;
    // 'failed' = konten artifact TIDAK sampai ke user (meski penjelasan
    // kegagalan sudah terkirim sebagai teks). 'fallback' = konten sampai
    // lewat kanal cadangan (link / teks isi / dokumen). Inilah yang membuat
    // agent tidak bisa mengklaim "selesai" untuk artifact yang gagal.
    const note = (r) => {
      if (r.status === 'ok') delivered.push(r);
      else if (r.status === 'fallback' && r.contentDelivered !== false) { fallbacks.push(r); delivered.push(r); }
      else failed.push(r);
    };
    if (!answer) {
      const t = await deliverText(jid, 'Maaf, tidak ada hasil yang bisa dikirim.', { quoted });
      return { delivered, failed: [{ kind: 'text', error: 'jawaban kosong' }], fallbacks, textStatus: t.status };
    }
    // Kumpulkan semua artifact (bukan hanya yang terakhir).
    const artifacts = Array.isArray(answer.artifacts) && answer.artifacts.length
      ? answer.artifacts
      : (answer.kind === 'image' || answer.kind === 'file' || answer.kind === 'job' || answer.kind === 'page')
        ? [answer] : [];
    for (const a of artifacts) {
      if (a.kind === 'job') {
        // Job background: hasilnya menyusul lewat onComplete; cukup catat.
        delivered.push({ kind: 'job', jobId: a.jobId || a.id, status: 'ok', channel: 'deferred' });
        continue;
      }
      const q = artifactIndex === 0 ? { quoted } : {};
      artifactIndex++;
      let r;
      if (a.kind === 'image') r = await deliverImage(jid, a.file, a.caption || '', { ...q, silent: true });
      else if (a.kind === 'file') r = await deliverFile(jid, a.file, a.caption || '', { ...q, silent: true });
      else if (a.kind === 'page') r = await deliverPage(jid, a.file, a.url || '', a.caption || '', { ...q, silent: true });
      else continue;
      r.kind = a.kind;
      r.file = a.file;
      note(r);
      if (r.status === 'ok' || (r.status === 'fallback' && r.contentDelivered !== false)) sentAnything = true;
    }
    // Teks akhir (jawaban / ringkasan). Bila ada artifact gagal, tambahkan
    // catatan kegagalan — JANGAN klaim selesai untuk yang gagal terkirim.
    let finalText = answer.text || answer.caption || '';
    if (failed.length) {
      const names = failed.map((f) => path.basename(String(f.file || '?'))).join(', ');
      const reasons = [...new Set(failed.map((f) => f.error || 'gagal terkirim'))].join('; ');
      finalText = (finalText ? finalText + '\n\n' : '')
        + `Catatan: ${names} gagal terkirim (${reasons}).`;
    }
    let textStatus = 'ok';
    if (finalText) {
      const t = await deliverText(jid, finalText, sentAnything ? {} : { quoted });
      textStatus = t.status;
      if (t.status === 'failed') failed.push({ kind: 'text', error: t.error || 'gagal kirim teks' });
    } else if (!artifacts.length) {
      textStatus = 'failed';
      failed.push({ kind: 'text', error: 'jawaban kosong' });
    }
    return { delivered, failed, fallbacks, textStatus };
  }

  return {
    deliverText, deliverFile, deliverImage, deliverPage, deliverAgentResult,
    publishFile, markdownToHtml, log, readLog, lastStatusForFile, safeName
  };
}

module.exports = { createDelivery, markdownToHtml, safeName };
