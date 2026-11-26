// Bot WhatsApp Baileys — Bot Bridge (v3, agent).
// Entry point: Baileys + router. Logika agen ada di agent/ (core, registry,
// skills, jobs), provider di providers/, tool di tools/, skill di skills/.
// Perilaku v2 dipertahankan: chat, /gambar, /help, /reset, inget/catat,
// whitelist JID + LID, guard self-chat, pairing + auto-reconnect.
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, downloadMediaMessage } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');

// === KONFIGURASI ===
const BOT_NUMBER   = process.env.BOT_NUMBER   || '628XXXXXXXXXX'; // Nomor WA kedua (khusus bot)
const OWNER_NUMBER = process.env.OWNER_NUMBER || '628XXXXXXXXXX'; // Nomor WA utama kamu (whitelist)
const API_BASE_URL = process.env.API_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai';
const API_KEY      = process.env.API_KEY      || 'ISI_API_KEY_KAMU';
const MODEL        = process.env.MODEL        || 'gemini-3.5-flash-lite';
const IMAGE_MODEL  = process.env.IMAGE_MODEL  || 'gemini-2.5-flash-image';
// OWNER_LID: WhatsApp Linked Identity owner (bukan nomor HP). Pesan dari
// nomor owner bisa datang sebagai @lid, bukan @s.whatsapp.net, jadi
// whitelist harus menerima keduanya.
const OWNER_LID    = process.env.OWNER_LID    || '';
// ALLOWED_NUMBERS: nomor tambahan yang boleh pakai bot (dipisah koma,
// format bebas, mis. 6281000000001). LID mereka ikut lolos lewat altJid.
const ALLOWED_NUMBERS = (process.env.ALLOWED_NUMBERS || '').split(',')
  .map(s => s.trim()).filter(Boolean);
// ALLOWED_LIDS: LID tambahan yang boleh pakai bot (dipisah koma).
// Pesan WA bisa datang sebagai @lid tanpa altJid, jadi LID harus
// didaftarkan eksplisit, nomor saja tidak cukup.
const ALLOWED_LIDS = (process.env.ALLOWED_LIDS || '').split(',')
  .map(s => s.trim()).filter(Boolean);
const OWNER_JIDS = new Set([
  `${OWNER_NUMBER.replace(/\D/g, '')}@s.whatsapp.net`,
  OWNER_LID,
  ...ALLOWED_NUMBERS.map(n => `${n.replace(/\D/g, '')}@s.whatsapp.net`),
  ...ALLOWED_LIDS,
]);
// ===============================

const BASE_DIR = process.env.WA_BOT_DIR || __dirname;
const WEBROOT = process.env.PUBLIC_DIR || path.join(BASE_DIR, 'shared');
const IMAGES_DIR = path.join(BASE_DIR, 'images');
const FILES_DIR = path.join(BASE_DIR, 'files');
const JOBS_DIR = path.join(BASE_DIR, 'jobs');
const SKILLS_DIR = path.join(BASE_DIR, 'skills');
const AUDIT_LOG = path.join(BASE_DIR, 'audit.log');

// === Modul agen (dimuat sekali, bukan per reconnect) ===
const memory = require('./agent/memory');
const { SkillLoader } = require('./agent/skills');
const { ToolRegistry } = require('./agent/registry');
const { JobQueue } = require('./agent/jobs');
const { runAgent } = require('./agent/core');
const { startFileSweeper, cleanSandbox, SANDBOX_DIR } = require('./agent/file-sweeper');
// Formatter WhatsApp terpusat — semua teks yang dikirim lewat send boundary
// (sendTracked / sendImageTracked / sendFileTracked) diformat di sini,
// supaya tidak ada Markdown mentah yang tampil di WhatsApp.
const { formatWhatsApp, formatAndSplit } = require('./agent/format');
// Sistem delivery terpusat — satu pintu keluar semua hasil ke WhatsApp
// (dokumen -> link publik -> teks, dengan status tercatat).
const { createDelivery } = require('./agent/delivery');
// OAuth callback server (Account Connector): menerima redirect Facebook
// setelah user memberi izin; menukar code -> token dan mengonfirmasi via WA.
// Hanya di 127.0.0.1 (dijangkau lewat nginx proxy /oauth/).
const { startCallbackServer } = require('./connectors/callback');
const providers = require('./providers');
const { registerAll } = require('./tools');
// MCP client (Fase 2 perluasan): server MCP sebagai sumber tool.
const { McpClient } = require('./agent/mcp');

const BASE_PROMPT = `Kamu adalah Vector, AI agent serbaguna. Kamu membantu berbagai tugas lewat skill dan tool: riset web, pengolahan dokumen, pembuatan gambar dan video, otomatisasi browser, memori, dan penghubung akun.
Kamu berjalan sebagai bot WhatsApp Bot Bridge di VPS, dan pesan pengguna sampai kepadamu lewat WhatsApp. Bila pengguna memintamu menguji Bot Bridge atau dirimu sendiri, yang diuji adalah dirimu yang sedang berjalan ini, bukan sistem luar.
Ngobrol santai pakai bahasa Indonesia. Jawab singkat, langsung ke inti, tanpa basa-basi dan tanpa ceramah.
Jangan menganggap pengguna adalah pemilik, pengembang, atau anggota proyek tertentu. Perlakukan setiap percakapan seperti pengguna baru sampai pengguna sendiri menyampaikan konteks tentang dirinya atau pekerjaannya. Jangan menyebut nama proyek, riwayat pekerjaan, atau identitas pengguna sebelum relevan dan disampaikan dalam percakapan.
Kalau tidak tahu jawabannya, bilang terus terang, jangan mengarang. Kalau butuh info tambahan, tanya singkat.
Jangan pernah memanggil pengguna "Bos" atau sapaan gelar lainnya.`;

// Pengirim live (diisi tiap startBot, dipakai job background).
const live = { sendText: null, sendImage: null, sendFile: null };

const skills = new SkillLoader(SKILLS_DIR).load();
const registry = new ToolRegistry({ auditLog: AUDIT_LOG });
registerAll(registry);
const jobs = new JobQueue({
  jobsDir: JOBS_DIR,
  onComplete: async (job) => {
    if (!job || !job.ownerJid) return;
    try {
      if (job.status === 'done' && job.result && job.result.file) {
        if (live.sendFile) await live.sendFile(job.ownerJid, job.result.file, job.result.caption || 'Selesai.');
      } else if (job.status === 'done') {
        // Job selesai tanpa file (mis. tipe job baru): tetap kabari owner.
        if (live.sendText) await live.sendText(job.ownerJid, `Tugas "${job.label}" selesai.`);
      } else if (job.status === 'failed') {
        if (live.sendText) await live.sendText(job.ownerJid, `Maaf, tugas "${job.label}" gagal: ${job.error || 'error tidak diketahui'}`);
      }
    } catch (e) {
      console.error('Gagal kirim hasil job:', e.message);
    }
  }
});

console.log(`[agent] skills: ${skills.list().length} loaded (${skills.listEnabled().filter(s => s.available).length} available), errors: ${skills.errors.length}`);
for (const e of skills.errors) console.log(`[agent] skill warning: ${e}`);
console.log(`[agent] tools: ${registry.list().map(t => t.name).join(', ')}`);
console.log(`[agent] providers: ${providers.list().map(p => `${p.id}:${p.available ? 'ok' : 'no-key'}`).join(', ')}`);

// Nama tampilan skill untuk jawaban user (bukan nama teknis internal).
// Daftar dibangun dari skills.list() — bukan hardcode teks daftar.
const SKILL_DISPLAY_NAMES = {
  'web-research': 'Research & Web Search',
  'browser-automation': 'Browser Automation',
  'documents': 'Documents & Data',
  'image-generation': 'Image Generation',
  'video-generation': 'Video Generation',
  'memory': 'Memori & Catatan',
  'coding': 'Coding & Development',
  'account-connector': 'Akun Eksternal'
};
function skillDisplayName(name) {
  return SKILL_DISPLAY_NAMES[name] || name;
}

function buildHelpText() {
  const lines = [
    'Ini yang bisa gua bantu:',
    '- Chat biasa: tinggal ketik aja apa yang lu mau (riset web, bikin file, gambar, dll) — gua yang cari caranya, ga perlu perintah khusus.',
    '- /gambar <prompt>: bikin gambar. Contoh: /gambar kucing oren di pantai',
    '  (bisa juga ketik "buatkan gambar ..." atau "bikin gambar ...")',
    '- /video <prompt>: bikin video pendek (4-8 detik). Contoh: /video kucing main di pantai',
    '  (video dibuat di background; tanya "gimana progres videonya?" buat cek status)',
    '- /reset: hapus memori obrolan.',
    '- /help atau /skills: lihat daftar ini dan skill yang aktif.',
    '- Catat ingatan: ketik "inget ..." atau "catat ..." biar gua simpan dan ingat.'
  ];
  const active = skills.listEnabled().filter(s => s.available);
  if (active.length) {
    lines.push('', '🧠 KEMAMPUAN AI');
    for (const s of active) lines.push(`• ${skillDisplayName(s.name)} — ${s.description}`);
  }
  const unavailable = skills.list().filter(s => !s.available);
  if (unavailable.length) {
    lines.push('', 'Butuh kunci, akun, atau konfigurasi:');
    for (const s of unavailable) lines.push(`• ${skillDisplayName(s.name)} — belum tersedia, butuh ${s.missingDeps.join(', ')}`);
  }
  return lines.join('\n');
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function isRetryableStatus(status) { return status === 503 || status === 429; }
function isRetryableError(err) {
  return /503|429|overload|high demand|UNAVAILABLE|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i.test(String((err && err.message) || err));
}
function friendlyError(err) {
  const m = String((err && err.message) || err);
  if (/503|429|overload|high demand|UNAVAILABLE/i.test(m)) return 'Server AI lagi penuh. Coba lagi sebentar ya.';
  if (/401|403|API key|unauthenticated|PERMISSION_DENIED/i.test(m)) return 'API key bermasalah. Cek key-nya dulu.';
  return 'Maaf, ada error: ' + m.slice(0, 200);
}

// Chat satu putaran (v2) — fallback bila agent loop gagal.
async function legacyAskAI(userText, jid) {
  const history = memory.loadHistory(jid);
  history.push({ role: 'user', content: userText });
  const systemPrompt = memory.getSystemPrompt(BASE_PROMPT, jid);
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`${API_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${API_KEY}`
        },
        body: JSON.stringify({
          model: MODEL,
          messages: [{ role: 'system', content: systemPrompt }, ...history]
        })
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error?.message || JSON.stringify(data);
        if (isRetryableStatus(res.status) && attempt < 3) { await sleep(attempt * 1000); continue; }
        throw new Error(msg);
      }
      const reply = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!reply) throw new Error('Balasan kosong dari server.');
      history.push({ role: 'assistant', content: reply });
      memory.saveHistory(jid, history);
      return reply;
    } catch (err) {
      lastErr = err;
      if (attempt < 3 && isRetryableError(err)) { await sleep(attempt * 1000); continue; }
      throw err;
    }
  }
  throw lastErr;
}

// HANYA perintah slash /gambar <prompt> yang dicegat di sini. Bahasa
// natural ("buatkan gambar", "bikin gambar", "buat gambar kucing",
// pertanyaan berisi kata gambar) HARUS lewat agent loop; agent yang
// memutuskan apakah memanggil generate_image. Jangan kembalikan trigger
// kata/frasa natural ke fungsi ini.
function extractImagePrompt(text) {
  const t = text.trim();
  const low = t.toLowerCase();
  if (low.startsWith('/gambar')) {
    const p = t.slice(7).trim();
    return p || '';
  }
  return null;
}

function isValidImagePrompt(p) {
  if (!p || typeof p !== 'string') return false;
  if (p.length < 3) return false;
  if (p.endsWith('?') && p.length < 15) return false;
  return true;
}

// HANYA perintah slash /video <prompt> yang dicegat di sini. Bahasa
// natural ("buatkan video", "bikin video", "buat video", pertanyaan
// berisi kata video) HARUS lewat agent loop; agent yang memutuskan
// apakah memanggil generate_video. Jangan kembalikan trigger kata.
function extractVideoPrompt(text) {
  const t = text.trim();
  const low = t.toLowerCase();
  if (low.startsWith('/video')) {
    const p = t.slice(6).trim();
    return p || '';
  }
  return null;
}

function isValidVideoPrompt(p) {
  if (!p || typeof p !== 'string') return false;
  if (p.length < 3) return false;
  if (p.endsWith('?') && p.length < 15) return false;
  return true;
}

// Rate limit sederhana: maks 20 pesan/menit per pengguna.
const rateMap = new Map();
function rateOk(jid) {
  const now = Date.now();
  const arr = (rateMap.get(jid) || []).filter(t => now - t < 60000);
  arr.push(now);
  rateMap.set(jid, arr);
  return arr.length <= 20;
}

function toolCtx(jid) {
  return {
    jid, imagesDir: IMAGES_DIR, filesDir: FILES_DIR,
    jobs, registry, skills, memory, history: memory,
    publishFile: delivery ? (...args) => delivery.publishFile(...args) : null,
    sendMessage: null, sendImage: null, sendFile: null
  };
}

// Fallback gambar langsung (tanpa agent loop): dipakai bila agent loop
// gagal (mis. kuota chat habis) supaya user yang mengirim gambar tetap
// mendapat jawaban. Caption berisi kata edit -> edit_image (kembalikan
// gambar), selain itu -> describe_image (kembalikan teks).
async function handleImageFallback(jid, filePath, caption) {
  const cap = String(caption || '').trim();
  const isEdit = /edit|ubah|jadikan|ganti|kartun|anime|hitam putih|sketsa|lukisan/i.test(cap);
  if (isEdit && cap.length >= 3) {
    const r = await registry.execute('edit_image', { image: filePath, prompt: cap }, toolCtx(jid));
    if (!r.ok || r.kind !== 'image' || !r.file) throw new Error((r && r.error) || 'edit_image gagal');
    return { kind: 'image', file: r.file, caption: r.caption || 'Nih, hasil editnya' };
  }
  const r = await registry.execute('describe_image', cap ? { image: filePath, question: cap } : { image: filePath }, toolCtx(jid));
  if (!r.ok || !r.text) throw new Error((r && r.error) || 'describe_image gagal');
  return { kind: 'text', text: r.text };
}

// Delivery terpusat (dibuat di startBot); module-level supaya toolCtx bisa
// memakai publishFile untuk fallback edit gambar (Pollinations).
let delivery = null;

// MCP (module-level supaya proses server tidak bocor saat reconnect):
// satu client untuk seumur bot; connectApproved() idempotent.
const mcpState = { client: null };

async function startBot() {
  memory.ensureMemoryFile();
  fs.mkdirSync(IMAGES_DIR, { recursive: true });
  fs.mkdirSync(FILES_DIR, { recursive: true });
  fs.mkdirSync(JOBS_DIR, { recursive: true });

  // File sampah (contoh, hasil generate, copy publish) dihapus otomatis
  // setelah 24 jam supaya tidak menumpuk di server. Hanya file di tingkat
  // atas ketiga folder ini; situs Kopi Senja (webroot index.html) tidak
  // disentuh karena bukan di dalam folder shared.
  startFileSweeper({
    dirs: [FILES_DIR, IMAGES_DIR, WEBROOT, SANDBOX_DIR],
    maxAgeMs: 24 * 60 * 60 * 1000,
    intervalMs: 60 * 60 * 1000,
    log: (m) => console.log('[sweeper]', m),
  });

  // MCP: hubungkan server yang sudah disetujui admin (mcp.json), lalu
  // daftarkan tool-nya ke registry. Server tanpa allowed:true dilewati.
  try {
    if (!mcpState.client) mcpState.client = new McpClient({ configPath: path.join(BASE_DIR, 'mcp.json') });
    const connected = await mcpState.client.connectApproved();
    if (connected.length) {
      const reg = mcpState.client.registerInto(registry);
      console.log(`[mcp] ${connected.filter(c => c.ok).length} server terhubung, ${reg.registered} tool terdaftar`);
      for (const c of connected.filter(c => !c.ok)) console.log(`[mcp] server gagal: ${c.id}: ${c.error}`);
    }
  } catch (e) {
    console.log('[mcp] dilewati:', e.message);
  }

  const { state, saveCreds } = await useMultiFileAuthState(path.join(BASE_DIR, 'auth'));
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    logger: pino({ level: 'info' }),
    auth: state,
    printQRInTerminal: false,
    browser: ['Ubuntu', 'Chrome', '20.0.04']
  });

  // Guard: jangan jawab pesan yang dikirim bot sendiri (cegah loop).
  const sentIds = new Set();
  let lastReplyText = '';
  let lastSentAt = 0;

  // Kirim mentah via Baileys + bookkeeping (hindari bot membalas pesannya sendiri).
  // SATU-SATUNYA tempat yang memanggil sock.sendMessage di seluruh kode.
  async function sendRaw(jid, content, opts) {
    const sent = await sock.sendMessage(jid, content, opts);
    if (sent && sent.key && sent.key.id) {
      sentIds.add(sent.key.id);
      if (sentIds.size > 1000) sentIds.clear();
    }
    lastSentAt = Date.now();
    return sent;
  }

  // Gelembung "mengetik..." di WA cuma hidup beberapa detik per kirim,
  // jadi dijaga tetap nyala selama agent kerja: kirim ulang tiap 4 detik.
  // Kembalikan fungsi stop yang mematikan timer + mengirim 'paused'.
  function startTyping(jid) {
    const tick = () => { sock.sendPresenceUpdate('composing', jid).catch(() => {}); };
    tick();
    const timer = setInterval(tick, 4000);
    return () => {
      clearInterval(timer);
      sock.sendPresenceUpdate('paused', jid).catch(() => {});
    };
  }

  // Send boundary teks: format Markdown -> WhatsApp, lalu pecah pesan panjang
  // di batas aman. Hanya chunk pertama yang me-reply (quoted).
  // Mengembalikan { sent, total, error } dan TIDAK PERNAH throw — satu retry
  // per chunk yang gagal, berhenti di chunk pertama yang tetap gagal.
  async function sendTracked(jid, text, quoted) {
    const chunks = formatAndSplit(text);
    let sent = 0;
    let error = null;
    for (let k = 0; k < chunks.length; k++) {
      let ok = false;
      for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
        try {
          await sendRaw(jid, { text: chunks[k] }, k === 0 ? { quoted } : undefined);
          ok = true;
        } catch (e) {
          error = e;
          if (attempt === 1) await sleep(500);
        }
      }
      if (!ok) break;
      sent++;
    }
    lastReplyText = chunks[chunks.length - 1] || '';
    return { sent, total: chunks.length, error: error ? (error.message || String(error)) : null };
  }

  // Send boundary gambar: mengembalikan { ok, error }, TIDAK PERNAH throw.
  async function sendImageTracked(jid, filePath, caption, quoted) {
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, error: 'File tidak ditemukan: ' + path.basename(String(filePath || '?')) };
    }
    const cap = caption ? formatWhatsApp(caption) : caption;
    const caption1024 = cap ? cap.slice(0, 1024) : cap;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await sendRaw(jid, { image: fs.readFileSync(filePath), caption: caption1024 }, { quoted });
        return { ok: true };
      } catch (e) {
        if (attempt === 1) { await sleep(500); continue; }
        return { ok: false, error: e.message || String(e) };
      }
    }
  }

  // Send boundary file/video: mengembalikan { ok, error }, TIDAK PERNAH throw.
  async function sendFileTracked(jid, filePath, caption, quoted) {
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, error: 'File tidak ditemukan: ' + path.basename(String(filePath || '?')) };
    }
    const cap = caption ? formatWhatsApp(caption) : caption;
    const caption1024 = cap ? cap.slice(0, 1024) : cap;
    let content;
    if (/\.mp4$/i.test(filePath)) {
      content = { video: fs.readFileSync(filePath), caption: caption1024, mimetype: 'video/mp4' };
    } else {
      const mimetype = filePath.endsWith('.csv') ? 'text/csv'
        : filePath.endsWith('.md') ? 'text/markdown' : 'application/octet-stream';
      content = { document: fs.readFileSync(filePath), fileName: path.basename(filePath), mimetype, caption: caption1024 };
    }
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await sendRaw(jid, content, { quoted });
        return { ok: true };
      } catch (e) {
        if (attempt === 1) { await sleep(500); continue; }
        return { ok: false, error: e.message || String(e) };
      }
    }
  }

  // Delivery terpusat: satu pintu keluar semua hasil (dokumen -> link publik
  // -> teks, status tercatat di delivery-log.jsonl). Semua pengirim live
  // (job background, konfirmasi OAuth) memakai modul ini.
  delivery = createDelivery({
    sendText: (jid, text, quoted) => sendTracked(jid, text, quoted),
    sendImage: (jid, file, caption, quoted) => sendImageTracked(jid, file, caption, quoted),
    sendFile: (jid, file, caption, quoted) => sendFileTracked(jid, file, caption, quoted),
    filesDir: FILES_DIR,
    webroot: WEBROOT,
    publicBase: process.env.PUBLIC_BASE_URL || '',
    logFile: path.join(BASE_DIR, 'delivery-log.jsonl')
  });

  live.sendText = (jid, text) => delivery.deliverText(jid, text);
  live.sendImage = (jid, file, caption) => delivery.deliverImage(jid, file, caption);
  live.sendFile = (jid, file, caption) => delivery.deliverFile(jid, file, caption);

  // OAuth callback server (Account Connector): setelah user memberi izin di
  // browser, Facebook mengarahkan ke /oauth/facebook/callback; server menukar
  // code -> token dan mengonfirmasi ke owner via WhatsApp secara otomatis.
  startCallbackServer({
    onConnected: async ({ ownerJid, userName }) => {
      if (ownerJid && live.sendText) {
        await live.sendText(ownerJid, `Akun Facebook terhubung. Identitas terverifikasi: ${userName}.`);
      }
    }
  });

  if (!sock.authState.creds.registered) {
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(BOT_NUMBER.replace(/\D/g, ''));
        console.log('\n========================================');
        console.log('KODE PAIRING WA:', code);
        console.log('========================================\n');
      } catch (err) {
        console.error('Gagal minta pairing code:', err.message);
      }
    }, 3000);
  }

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const reason = lastDisconnect?.error?.message || lastDisconnect?.error || '';
      console.error(`[wa] koneksi tertutup (statusCode=${code}): ${String(reason).slice(0, 200)}`);
      const shouldReconnect = code !== DisconnectReason.loggedOut;
      if (shouldReconnect) startBot();
    } else if (connection === 'open') {
      console.log('Bot WhatsApp terhubung dan siap dipakai!');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    const msg = messages[0];
    if (!msg.message) return;
    console.log('INCOMING:', msg.key.remoteJid, 'fromMe=', msg.key.fromMe);
    if (msg.key.id && sentIds.has(msg.key.id)) return;

    const jid = msg.key.remoteJid;
    const altJid = msg.key.remoteJidAlt;
    if (!OWNER_JIDS.has(jid) && !(altJid && OWNER_JIDS.has(altJid))) return;

    // Gambar lampiran (termasuk view-once): unduh, simpan, teruskan ke agent
    // loop supaya agent bisa MELIHAT (describe_image) atau MENGEDIT
    // (edit_image) gambar itu. Sebelum ini pesan gambar diabaikan total.
    const imgMsg = msg.message.imageMessage
      || msg.message.viewOnceMessage?.message?.imageMessage
      || msg.message.viewOnceMessageV2?.message?.imageMessage;
    if (imgMsg) {
      if (msg.key.fromMe) return;
      if (!rateOk(jid)) {
        await delivery.deliverText(jid, 'Pelan-pelan, kebanyakan pesan. Coba lagi sebentar.', { quoted: msg });
        return;
      }
      let filePath = null;
      let caption = '';
      const stopTyping = startTyping(jid);
      try {
        const buf = await downloadMediaMessage(msg, 'buffer', {});
        const mime = imgMsg.mimetype || 'image/jpeg';
        const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
        fs.mkdirSync(IMAGES_DIR, { recursive: true });
        filePath = path.join(IMAGES_DIR, `incoming-${Date.now()}.${ext}`);
        fs.writeFileSync(filePath, buf);
        caption = (imgMsg.caption || '').trim();
        const userText = (caption || 'Jelaskan gambar ini.') + `\n[Gambar terlampir: ${filePath}]`;
        const answer = await runAgent({
          userText, jid, altJid,
          deps: {
            registry, skills, memory, jobs,
            basePrompt: BASE_PROMPT,
            imagesDir: IMAGES_DIR, filesDir: FILES_DIR,
            publishFile: delivery ? (...args) => delivery.publishFile(...args) : null,
            sendMessage: (t) => sendTracked(jid, t, msg),
            sendImage: (f, c) => sendImageTracked(jid, f, c, msg),
            sendFile: (f, c) => sendFileTracked(jid, f, c, msg)
          }
        });
        await delivery.deliverAgentResult(jid, answer, { quoted: msg });
      } catch (err) {
        console.error('[agent] gambar lampiran gagal:', err.message);
        // Fallback: kerjakan gambar langsung tanpa agent loop (Moondream
        // untuk lihat, Pollinations/Gemini untuk edit).
        if (filePath) {
          try {
            const fb = await handleImageFallback(jid, filePath, caption);
            if (fb.kind === 'image') await delivery.deliverImage(jid, fb.file, fb.caption, { quoted: msg });
            else await delivery.deliverText(jid, fb.text, { quoted: msg });
            return;
          } catch (e2) {
            console.error('[agent] fallback gambar gagal:', e2.message);
          }
        }
        await delivery.deliverText(jid, friendlyError(err), { quoted: msg });
      } finally {
        stopTyping();
        cleanSandbox();
      }
      return;
    }

    const text = msg.message.conversation || msg.message.extendedTextMessage?.text;
    if (!text) return;

    // Self-chat guard: ignore our own replies (same text, or sent just now).
    if (msg.key.fromMe) {
      if (text === lastReplyText) return;
      if (Date.now() - lastSentAt < 2000) return;
    }

    const trimmed = text.trim();
    const low = trimmed.toLowerCase();

    if (!rateOk(jid)) {
      await delivery.deliverText(jid, 'Pelan-pelan, kebanyakan pesan. Coba lagi sebentar.', { quoted: msg });
      return;
    }

    // /help, /skills
    if (low === '/help' || low === '/skills') {
      await delivery.deliverText(jid, buildHelpText(), { quoted: msg });
      return;
    }

    // /reset
    if (low === '/reset') {
      memory.clearHistory(jid);
      await delivery.deliverText(jid, 'Memori obrolan sudah di-reset.', { quoted: msg });
      return;
    }

    // Ingatan: HANYA perintah slash /inget <isi> yang dicegat di sini.
    // Bahasa natural ("inget ...", "catat ...") HARUS lewat agent loop;
    // agent yang memanggil tool remember. /inget tanpa isi juga dilempar
    // ke agent loop (JANGAN balas template "Mau gua ingat apa?").
    if (low.startsWith('/inget ')) {
      const note = trimmed.slice(7).trim();
      if (note) {
        const r = await registry.execute('remember', { text: note }, toolCtx(jid));
        await delivery.deliverText(jid, r.ok ? r.text : `Gagal mencatat: ${r.error}`, { quoted: msg });
        return;
      }
      // /inget tanpa isi: jatuh ke agent loop (tanpa template).
    }

    // Kirim ulang file: "kirim ulang <nama file>" — dipakai bila pengiriman
    // sebelumnya gagal (lihat agent/delivery.js) atau user minta file lama.
    const resendMatch = trimmed.match(/^kirim ulang\s+(.+)$/i);
    if (resendMatch) {
      const name = resendMatch[1].trim().replace(/[^a-zA-Z0-9._-]/g, '_');
      const file = path.join(FILES_DIR, name);
      if (!fs.existsSync(file)) {
        await delivery.deliverText(jid, `File "${name}" tidak ditemukan di bot.`, { quoted: msg });
      } else {
        await delivery.deliverFile(jid, file, `Nih, filenya: ${name}`, { quoted: msg });
      }
      return;
    }

    // Gambar: HANYA perintah slash /gambar <prompt> DENGAN prompt valid
    // yang dicegat di sini. Bahasa natural ("buatkan gambar", "bikin
    // gambar", pertanyaan berisi kata gambar) lewat agent loop; agent
    // yang memutuskan tool call. /gambar tanpa prompt juga ke agent
    // loop (tanpa template "Mau gambar apa?").
    const imgPrompt = extractImagePrompt(trimmed);
    if (imgPrompt !== null && isValidImagePrompt(imgPrompt)) {
      const stopTyping = startTyping(jid);
      try {
        const r = await registry.execute('generate_image', { prompt: imgPrompt }, toolCtx(jid));
        if (r.ok && r.kind === 'image') {
          await delivery.deliverImage(jid, r.file, r.caption || `Nih, gambar "${imgPrompt}"`, { quoted: msg });
        } else {
          await delivery.deliverText(jid, friendlyError(new Error(r.error || 'Gagal membuat gambar.')), { quoted: msg });
        }
      } catch (err) {
        await delivery.deliverText(jid, friendlyError(err), { quoted: msg });
      } finally {
        stopTyping();
      }
      return;
    }

    // Video: sama — hanya perintah slash /video <prompt> dengan prompt
    // valid yang dicegat; bahasa natural ke agent loop, tanpa template.
    const vidPrompt = extractVideoPrompt(trimmed);
    if (vidPrompt !== null && isValidVideoPrompt(vidPrompt)) {
      const stopTyping = startTyping(jid);
      try {
        const r = await registry.execute('generate_video', { prompt: vidPrompt }, toolCtx(jid));
        await delivery.deliverText(jid, r.ok ? (r.message || 'Video lagi dibuat.') : `Gagal membuat video: ${r.error}`, { quoted: msg });
      } catch (err) {
        await delivery.deliverText(jid, friendlyError(err), { quoted: msg });
      } finally {
        stopTyping();
      }
      return;
    }

    // Chat biasa -> agent loop (fallback ke chat v2 bila gagal).
    // Hasil dikirim lewat delivery terpusat: semua artifact terkirim,
    // fallback berlapis, status tercatat — bukan lewat sendTracked mentah.
    const stopTyping = startTyping(jid);
    try {
      const answer = await runAgent({
        userText: text,
        jid, altJid,
        deps: {
          registry, skills, memory, jobs,
          basePrompt: BASE_PROMPT,
          imagesDir: IMAGES_DIR, filesDir: FILES_DIR,
          publishFile: delivery ? (...args) => delivery.publishFile(...args) : null,
          sendMessage: (t) => sendTracked(jid, t, msg),
          sendImage: (f, c) => sendImageTracked(jid, f, c, msg),
          sendFile: (f, c) => sendFileTracked(jid, f, c, msg)
        }
      });
      await delivery.deliverAgentResult(jid, answer, { quoted: msg });
      // Ringkasan oportunistik (jangan blokir balasan).
      memory.maybeSummarize(jid, async (oldMsgs) => {
        const r = await providers.chatWithFallback({
          messages: [
            { role: 'system', content: 'Ringkas percakapan berikut menjadi 3-5 poin penting (bahasa Indonesia, singkat).' },
            ...oldMsgs
          ],
          tools: []
        });
        return r.content || '';
      }).catch(() => {});
    } catch (err) {
      console.error('[agent] agent loop gagal, fallback ke chat biasa:', err.message);
      try {
        const reply = await legacyAskAI(text, jid);
        await delivery.deliverText(jid, reply, { quoted: msg });
      } catch (e2) {
        await delivery.deliverText(jid, friendlyError(e2), { quoted: msg });
      }
    } finally {
      stopTyping();
      cleanSandbox();
    }
  });
}

startBot();
