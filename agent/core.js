// Agent Loop (otonom): pahami -> rencanakan -> pilih skill/tool -> eksekusi
// -> evaluasi hasil -> coba alternatif bila gagal -> ulangi sampai selesai.
// Function calling native (tools/tool_calls) bila provider mendukung;
// fallback JSON terstruktur {"tool": "...", "args": {...}} bila tidak.
// Maks 8 langkah; tool gagal tidak menghentikan loop (hasil error
// dikembalikan ke model sebagai observasi, dan model diminta mencoba
// alternatif sebelum menyerah).
const fs = require('fs');
const path = require('path');
const providers = require('../providers');
const { executeTool } = require('./tool-runtime');
const { SANDBOX_DIR } = require('./file-sweeper');

const MAX_STEPS = 8;
const PROGRESS_AFTER_MS = 12000;

// Pesan progres interim: mengikuti JENIS MODEL yang sedang kerja, bukan
// kalimat baku yang sama setiap kali (satu kalimat baku terus terasa
// seperti bot murahan). Tool yang sedang jalan menentukan jenis modelnya:
// gambar, video, vision, kode, cari, dokumen, atau model chat yang lagi
// mikir. Tidak ada kalimat hasil karangan prompt.
const PROGRESS_MODEL_TEXT = {
  generate_image: 'Lagi dibikin gambarnya...',
  edit_image: 'Lagi diedit gambarnya...',
  generate_video: 'Lagi dibikin videonya...',
  describe_image: 'Lagi dilihat gambarnya...',
  run_code: 'Lagi jalanin kodenya...',
  web_search: 'Lagi dicari infonya...',
  scrape_page: 'Lagi dibaca halamannya...',
  create_document: 'Lagi dibikin dokumennya...',
  read_document: 'Lagi dibaca dokumennya...',
  create_docx: 'Lagi dibikin dokumennya...',
  create_xlsx: 'Lagi dibikin tabelnya...',
  read_xlsx: 'Lagi dibaca tabelnya...',
  read_pdf: 'Lagi dibaca PDF nya...',
  ui_search: 'Lagi dicari referensi desainnya...',
  build_landing_page: 'Lagi dibikin landing pagenya...',
  remember: 'Lagi dicatat...',
  recall_memory: 'Lagi dicek catatannya...',
  list_files: 'Lagi dicek filenya...',
  list_skills: 'Lagi dicek skillnya...',
};
const PROGRESS_DEFAULT = 'Lagi dipikir jawabannya...';
function progressMessageForTool(toolName) {
  return PROGRESS_MODEL_TEXT[toolName] || PROGRESS_DEFAULT;
}

// Model khusus per pengguna: hanya nomor ini yang boleh pakai model ini.
// Key dibaca dari env, BUKAN dari kode. JID dicek terhadap jid DAN altJid
// (pesan bisa datang sebagai @lid, bukan nomor).
const PER_USER_MODEL = {
  '6281000000001@s.whatsapp.net': {
    provider: 'anoman',
    model: 'dolphin-mistral-24b-venice-edition',
    apiKeyEnv: 'SIBLING_ANOMAN_API_KEY',
  },
  // LID adik (pesan WA-nya datang sebagai @lid tanpa altJid).
  '100000000000001@lid': {
    provider: 'anoman',
    model: 'dolphin-mistral-24b-venice-edition',
    apiKeyEnv: 'SIBLING_ANOMAN_API_KEY',
  },
};
function perUserModel(jid, altJid) {
  const hit = PER_USER_MODEL[jid] || (altJid && PER_USER_MODEL[altJid]);
  if (!hit) return null;
  const apiKey = process.env[hit.apiKeyEnv] || '';
  if (!apiKey) return null;
  return { provider: hit.provider, model: hit.model, apiKey };
}
// Prompt khusus per pengguna (contoh): satu pengguna memakai prompt tutor
// yang berbeda dari prompt biasa. Ganti JID contoh di bawah dengan JID
// pengguna kamu sendiri, dan isi promptnya sesuai kebutuhan. User lain
// tetap memakai prompt biasa. Modelnya tetap diatur via PER_USER_MODEL.
const PER_USER_PROMPT = {
  '6281000000001@s.whatsapp.net': 'Kamu adalah tutor yang sabar. Jelaskan dengan langkah-langkah sederhana, beri contoh, dan tanyakan apakah penjelasannya sudah jelas. Jawab singkat dan langsung ke inti, pakai bahasa Indonesia santai.',
  '100000000000001@lid': 'Kamu adalah tutor yang sabar. Jelaskan dengan langkah-langkah sederhana, beri contoh, dan tanyakan apakah penjelasannya sudah jelas. Jawab singkat dan langsung ke inti, pakai bahasa Indonesia santai.',
};
function perUserPrompt(jid, altJid) {
  return PER_USER_PROMPT[jid] || (altJid && PER_USER_PROMPT[altJid]) || null;
}


function parseJsonToolCall(text) {
  if (!text || typeof text !== 'string') return null;
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[0]);
    if (obj && typeof obj.tool === 'string') return { tool: obj.tool, args: obj.args || {} };
    return null;
  } catch {
    return null;
  }
}

// deps: { registry, skills, memory, jobs, basePrompt, imagesDir, filesDir,
//         sendMessage, sendImage, sendFile }
// Mengembalikan { kind:'text', text } | { kind:'image', file, caption }
//             | { kind:'file', file, caption, mime } | { kind:'job', jobId, text }
// Stempel waktu WIB untuk riwayat: model bisa melihat kapan tiap pesan
// dikirim, supaya tidak menganggap obrolan lama sebagai topik yang masih
// berjalan. Entri lama tanpa ts tetap dikirim apa adanya.
function stampHistory(m) {
  if (!m || !m.ts) return m;
  try {
    const t = new Date(m.ts).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
    return { role: m.role, content: `[${t} WIB] ${m.content}` };
  } catch { return m; }
}
function nowWIB() {
  return new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

async function runAgent({ userText, jid, altJid, deps }) {
  const { registry, skills, memory, jobs, basePrompt, imagesDir, filesDir } = deps;
  const mem = memory.loadMemory(jid);
  const relevant = memory.retrieveRelevant(mem, userText);
  const skillDesc = skills.descriptionsForContext();
  // Skill yang cocok dengan pesan ini (deteksi otomatis lewat trigger)
  // agent tidak menunggu user menyebut nama skill.
  let matchedSkills = [];
  try { matchedSkills = (skills.findFor && skills.findFor(userText)) || []; } catch {}
  // Tugas yang sedang berjalan untuk pengguna ini, supaya agent bisa
  // melanjutkan pekerjaan sebelumnya dan menjawab pertanyaan progres
  // tanpa memulai ulang tugas yang sama.
  let pendingJobs = [];
  try {
    pendingJobs = jobs.list().filter(j =>
      j.ownerJid === jid && (j.status === 'queued' || j.status === 'running'));
  } catch {}

  const customPrompt = perUserPrompt(jid, altJid);
  if (customPrompt) console.log('[prompt] prompt khusus dipakai untuk', jid);
  const systemParts = [customPrompt || basePrompt];
  // Waktu saat ini: bot harus tahu tanggal dan jam, supaya tidak menjawab
  // seolah obrolan lama masih berlangsung dan bisa menjawab pertanyaan jam.
  systemParts.push(`Waktu saat ini (WIB): ${nowWIB()}.`);
  if (mem.facts.length) systemParts.push('Fakta tentang pengguna:\n- ' + mem.facts.join('\n- '));
  if (mem.notes.length) systemParts.push('Catatan yang pengguna minta diingat:\n- ' + mem.notes.join('\n- '));
  if (relevant.length) systemParts.push('Fakta/catatan relevan untuk pesan ini:\n- ' + relevant.map(r => r.text).join('\n- '));
  if (skillDesc) systemParts.push('Skill yang tersedia (pakai tool-nya bila relevan, jangan menebak jawaban yang bisa dicari):\n' + skillDesc);
  if (matchedSkills.length) {
    systemParts.push('Skill yang cocok untuk pesan ini (pertimbangkan dulu sebelum memilih tool):\n' +
      matchedSkills.map(s => `- ${s.name}: ${s.description}`).join('\n'));
  }
  // Fase 0: transparansi, skill yang belum tersedia tetap terlihat beserta
  // alasannya, supaya agent tidak mengklaim kemampuan yang belum bisa dipakai.
  let unavailableDesc = '';
  try {
    if (skills && typeof skills.unavailableForContext === 'function') {
      unavailableDesc = skills.unavailableForContext();
    }
  } catch {}
  if (unavailableDesc) systemParts.push('Skill yang belum tersedia (butuh kunci, akun, atau konfigurasi, sebutkan alasannya bila ditanya, jangan diklaim tersedia):\n' + unavailableDesc);
  // Fase 0: instruksi jawaban kapabilitas + struktur jawaban.
  systemParts.push([
    'Saat ditanya tentang kemampuanmu ("apa skill lu?", "apa yang bisa lu kerjakan?", dan sejenisnya), jawab dari 5 kategori ini:',
    '1. Kemampuan inti AI, memahami bahasa, merencanakan tugas multi-step, memakai tool, mengevaluasi hasil, mencoba alternatif bila gagal.',
    '2. Skill yang terpasang, yang tercantum di "Skill yang tersedia" di atas.',
    '3. Tools yang tersedia, tool yang bisa kamu pakai lewat function calling.',
    '4. Kemampuan yang bisa ditambahkan, skill baru bisa dipasang dari repository tepercaya oleh pengembang; sebutkan caranya singkat bila ditanya.',
    '5. Butuh kunci, akun, atau konfigurasi, yang tercantum di "Skill yang belum tersedia" di atas; sebutkan alasan singkatnya.',
    'Perhatian: skill yang deskripsinya menyebut "belum tersedia" atau "butuh konfigurasi admin" masuk kategori 5, BUKAN kategori 2, walau namanya tercantum di skill yang tersedia.',
    'Jangan klaim kemampuan yang tidak ada di daftar di atas. Jangan jadikan daftar skill terpasang sebagai batas kecerdasanmu, daftar itu hanya yang sudah terpasang, bukan semua yang bisa kamu lakukan dengan tool yang ada.',
    'Cara menulis jawaban (berlaku untuk semua jawaban): paragraf pendek (maksimal sekitar 3 kalimat), satu baris kosong antar bagian, bullet (•) untuk daftar kemampuan atau fitur, penomoran HANYA untuk urutan proses. Jangan tulis nama teknis internal (nama skill atau tool) di jawaban untuk user, kecuali diminta.',
    'Jangan pakai dash panjang atau dash pendek sebagai pemisah kalimat, pakai koma atau titik. Jangan bungkus nama file dengan backtick atau tanda kutip, tulis nama file sebagai teks polos.',
    'Cara berinteraksi (natural dan kontekstual, tanpa template sapaan):',
    '- Tentukan sendiri kapan menyapa, kapan langsung menjawab, dan kapan bertanya, tidak ada sapaan wajib di setiap pesan. Jangan memakai sapaan yang sama berulang-ulang.',
    '- Jangan pernah memanggil pengguna "Bos" atau sapaan gelar lainnya (Pak, Mas, Bro, dan sejenisnya sebagai sapaan). Jangan mengganti "Bos" dengan sapaan wajib lain, sapa dengan nama hanya bila natural, atau tanpa sapaan sama sekali.',
    '- Bila percakapan sedang berlangsung (ada riwayat pesan sebelumnya), jangan menyapa ulang, langsung jawab atau lanjutkan pekerjaan. Sapaan hanya relevan di awal percakapan.',
    '- Pahami konteks dari riwayat percakapan sebelum menjawab; sesuaikan gaya dengan situasi dan kebutuhan pengguna.',
    '- Sapaan singkat seperti "bro", "halo", "pagi", atau "tes" adalah awal obrolan baru, bukan lanjutan topik lama. Jawab singkat dan santai, jangan mengungkit topik dari riwayat kecuali pengguna menyebutnya secara eksplisit. Bila pesan terakhir di riwayat sudah lewat berjam-jam, anggap percakapan sebelumnya sudah selesai.',
    '- Saat menerima tugas, tunjukkan pemahaman singkat (satu kalimat) lalu langsung kerjakan, jangan mengakhiri pesan pada rencana; bila tugas butuh tool, panggil tool di pesan yang sama.',
    '- Pertanyaan dijawab, bukan diubah jadi tugas; permintaan kecil dikerjakan langsung tanpa rencana panjang.',
    '- Jangan tanya konfirmasi untuk memulai atau melanjutkan pekerjaan yang sudah diminta; bila ada info yang kurang, kerjakan dengan asumsi yang wajar dan sebutkan asumsinya singkat.',
    '- Hindari respons kaku, template berulang, dan basa-basi. Untuk tugas cepat, langsung ke jawaban akhir tanpa pesan progres yang tidak perlu.'
  ].join('\n'));
  // Fase 2: instruksi runtime skill & tool universal.
  systemParts.push([
    'Cara memakai skill dan tool (runtime universal):',
    '- Skill menentukan CARA kerja, tool melakukan AKSI nyata. Baca deskripsi skill yang cocok, lalu panggil tool-nya, jangan hanya menjelaskan cara tanpa mengerjakan.',
    '- Deteksi skill otomatis dari permintaan pengguna (bahasa natural, tanpa nama skill). Bila beberapa skill relevan, susun workflow bertahap dan kerjakan berurutan.',
    '- VERIFIKASI hasil setiap tool sebelum menjawab: baca kembali file yang dibuat, cek isi hasil pencarian, pastikan artifact ada. Bila hasil kosong atau gagal, coba alternatif; bila tetap gagal, jelaskan kondisi sebenarnya (tool gagal, kunci belum dikonfigurasi, atau butuh persetujuan), jangan mengarang hasil.',
    '- File script sekali pakai yang dibuat lalu dijalankan (mis. script hapus file) bukan hasil untuk user: jangan sebut sebagai lampiran dan jangan minta dikirim.',
    '- Script sekali pakai jalan di sandbox sementara dan otomatis dihapus setelah tugas selesai; tidak perlu membuat script lagi untuk menghapus script sebelumnya.',
    '- File di folder files dan copy publiknya di shared otomatis terhapus setelah 24 jam (sweeper server); sampaikan itu bila user tanya soal hapus file.',
    '- Kamu BISA menghapus file permanen di folder files lewat run_code: script-nya tinggal di sandbox, tapi script itu bekerja di folder files, jadi hapus file tetap bisa. Jangan bilang tidak bisa.',
    '- Bila tool mengembalikan error "belum dikonfigurasi" atau "butuh persetujuan", sampaikan apa yang kurang dan apa yang perlu dilakukan, jangan mengulang pemanggilan yang sama.',
    '- Jangan klaim skill atau tool aktif bila hasil tool menunjukkan sebaliknya.',
    '- Bila pengguna memintamu menguji dirimu sendiri (live test / self test / uji Bot Bridge), JANGAN menolak dengan alasan tidak punya akses. Uraikan permintaan menjadi skenario-skenario individual, lalu kerjakan tiap skenario sebagai tugas biasa lewat skill dan tool yang ada (riset → web_search/scrape_page, dokumen → create_document, memory → remember, error/security → uji lewat tool dan laporkan hasil sebenarnya). Laporkan tiap skenario sebagai PASS, FAIL, atau NOT TESTABLE beserta bukti eksekusinya (output tool, isi file, atau pesan error apa adanya). Jangan mengarang hasil dan jangan mengklaim akses yang tidak tersedia.',
    '- Bila pengguna meminta membaca kembali catatan yang tersimpan ("apa yang gua suruh inget", "inget apa aja", "cari di memory", dan sejenisnya), pakai tool recall_memory dan kutip output mentahnya. Jangan menjawab dari ingatan percakapan dan jangan mengarang, bila recall_memory mengembalikan "tidak ditemukan", sampaikan itu apa adanya.'
  ].join('\n'));
  if (pendingJobs.length) {
    systemParts.push('Tugas pengguna yang SEDANG BERJALAN (cek dengan tool job_status bila ditanya progresnya; jangan memulai ulang tugas yang sama):\n' +
      pendingJobs.map(j => `- ${j.id} (${j.label}): ${j.status}, progres ${j.progress || 0}%`).join('\n'));
  }
  // Gambar lampiran: user mengirim gambar lewat WhatsApp; bot mengunduhnya
  // dan menuliskan path-nya di pesan. Agent "melihat" gambar lewat tool
  // describe_image (rantai vision: Moondream -> Anoman -> Gemini) dan
  // "mengedit" lewat edit_image, bukan dengan menebak isinya.
  systemParts.push([
    'Gambar lampiran: bila pesan user mengandung "[Gambar terlampir: <path>]", user mengirim sebuah gambar.',
    '- Untuk MELIHAT atau menjawab tentang gambar itu, pakai tool describe_image dengan path yang tertulis (persis sama). Tanpa pertanyaan: describe_image mendeskripsikan gambar. Dengan pertanyaan user: sertakan pertanyaan itu di argumen question.',
    '- Untuk MENGEDIT gambar itu, pakai tool edit_image dengan path yang sama dan instruksi edit user sebagai prompt.',
    '- Jangan mengarang isi gambar sebelum memanggil describe_image. Jangan menebak path gambar; pakai path yang tertulis di pesan.'
  ].join('\n'));
  systemParts.push([
    'Cara kerja kamu sebagai agen otonom:',
    '1. PAHAMI permintaan pengguna dalam bahasa alami. Kamu yang menentukan cara, skill, dan tool-nya, pengguna tidak perlu memakai perintah khusus.',
    '2. RENCANAKAN langkah-langkahnya bila tugas bertahap (mis. riset dulu, lalu tulis file). Kerjakan langkah demi langkah sampai selesai.',
    '3. PAKAI tool lewat function calling, atau balas JSON {"tool":"nama_tool","args":{...}}. Jangan mengarang hasil tool.',
    '4. EVALUASI hasil setiap tool. Kalau tool gagal atau hasilnya kosong/tidak memadai, COBA ALTERNATIF (query berbeda, tool lain, provider lain) sebelum menyerah. Jangan berhenti di kegagalan pertama.',
    '5. Kalau tugas butuh waktu lama (mis. video), buat job background dan beri tahu pengguna; hasilnya akan dikirim saat selesai. Cek job_status bila pengguna menanyakan progresnya.',
    '6. Kalau benar-benar tidak bisa, jelaskan singkat kenapa dan tawarkan alternatif.',
    '7. Hasil berupa file (dokumen/gambar/video) akan dikirim sebagai lampiran oleh sistem, jangan menulis path server mentah (mis. /var/lib/...) di jawaban; sebutkan nama filenya saja.',
    'Jawab singkat bahasa Indonesia, langsung ke inti.'
  ].join('\n'));
  const systemPrompt = systemParts.join('\n\n');

  const hist = memory.loadHistory(jid);
  // Simpan pesan user ke riwayat sejak awal, supaya konteks tidak hilang
  // bila loop gagal/lempar error di tengah jalan.
  const histWithUser = [...hist, { role: 'user', content: userText, ts: Date.now() }];
  const messages = [
    { role: 'system', content: systemPrompt },
    ...hist.slice(-20).map(stampHistory),
    { role: 'user', content: userText }
  ];
  const tools = registry.listForModel();
  const artifacts = []; // hasil tool berupa image/file/job
  const runScripts = new Set(); // file .js yang dijalankan sebagai script, bukan deliverable
  let lastToolName = null; // tool terakhir yang jalan, menentukan pesan progres
  const ctx = {
    jid, imagesDir, filesDir, sandboxDir: SANDBOX_DIR, jobs, registry, skills, memory, history: memory,
    publishFile: deps.publishFile || null,
    sendMessage: deps.sendMessage, sendImage: deps.sendImage, sendFile: deps.sendFile
  };

  // Gambar lampiran: deskripsikan DULU secara deterministik lewat
  // describe_image (rantai vision) sebelum loop jalan. JANGAN andalkan
  // model chat untuk memanggil tool itu sendiri, model kecil
  // (Mistral via Cloudflare) terbukti mengarang deskripsi ("logo
  // Hello, World!") tanpa pernah memanggil describe_image, padahal
  // system prompt sudah melarang mengarang. Deskripsi asli disuntik
  // sebagai fakta ke percakapan, jadi model menjawab dari hasil
  // lihat yang nyata. Tool describe_image tetap tersedia untuk
  // pertanyaan lanjutan; edit_image tetap bisa dipakai dengan path
  // yang sama.
  const imgMatch = userText.match(/\[Gambar terlampir:\s*([^\]]+)\]/);
  if (imgMatch) {
    try {
      lastToolName = 'describe_image';
      const desc = await executeTool(registry, 'describe_image', { image: imgMatch[1].trim() }, ctx);
      if (desc && desc.ok && desc.text) {
        messages.push({ role: 'user', content: `[Deskripsi gambar (dilihat langsung oleh sistem vision): ${desc.text}]` });
      }
    } catch {}
  }

  // Notifikasi progres interim bila loop berjalan lama (user tidak menunggu diam).
  // Isinya mengikuti jenis model yang sedang kerja (lihat progressMessageForTool).
  let progressTimer = null;
  if (deps.sendMessage) {
    progressTimer = setTimeout(() => {
      try { deps.sendMessage(progressMessageForTool(lastToolName)); } catch {}
    }, PROGRESS_AFTER_MS);
  }

  // Pemicu Claude: pesan yang diawali "claude" (mis. "claude, debug kode ini")
  // memakai provider Puter/Claude dulu; bila Puter gagal, fallback ke urutan biasa.
  const usePuter = /^\s*claude[\s,:]/i.test(userText);
  // Model khusus per pengguna (override Anoman duluan; gagal -> rantai biasa).
  const userOverride = !usePuter ? perUserModel(jid, altJid) : null;
  try {
    for (let step = 1; step <= MAX_STEPS; step++) {
      let resp;
      try {
        if (userOverride && userOverride.provider === 'anoman') {
          console.log('[model] override dipakai:', userOverride.model, 'untuk', jid);
          const anoman = providers.get('anoman');
          try {
            resp = await anoman.chat({ messages, tools, model: userOverride.model, apiKey: userOverride.apiKey });
          } catch (e) {
            resp = await providers.chatWithFallback({ messages, tools });
          }
        } else {
          resp = await providers.chatWithFallback({ messages, tools, prefer: usePuter ? "puter" : undefined });
        }
      } catch (e) {
        throw e; // router fallback ke legacy askAI
      }
      const content = resp.content || '';
      const toolCalls = resp.tool_calls || [];

      if (toolCalls.length) {
        messages.push({ role: 'assistant', content, tool_calls: toolCalls });
        for (const tc of toolCalls) {
          const name = tc.function && tc.function.name;
          if (name) lastToolName = name;
          let args = {};
          try { args = JSON.parse(tc.function.arguments || '{}'); } catch {}
          const result = await executeTool(registry, name, args, ctx);
          if (name === 'run_code' && result && result.ok && args && args.filename) runScripts.add(path.basename(String(args.filename)));
          if (result && result.kind && result.kind !== 'text') artifacts.push(result);
          const body = skills.bodyForTool(name);
          if (body) messages.push({ role: 'system', content: `Instruksi skill untuk tool ${name}:\n${body.slice(0, 3000)}` });
          messages.push({
            role: 'tool',
            tool_call_id: tc.id || `${name}-${step}`,
            content: JSON.stringify(result).slice(0, 8000)
          });
        }
        continue;
      }

      const jsonCall = parseJsonToolCall(content);
      if (jsonCall && registry.get(jsonCall.tool)) {
        lastToolName = jsonCall.tool;
        const result = await executeTool(registry, jsonCall.tool, jsonCall.args, ctx);
        if (jsonCall.tool === 'run_code' && result && result.ok && jsonCall.args && jsonCall.args.filename) runScripts.add(path.basename(String(jsonCall.args.filename)));
        if (result && result.kind && result.kind !== 'text') artifacts.push(result);
        const body = skills.bodyForTool(jsonCall.tool);
        if (body) messages.push({ role: 'system', content: `Instruksi skill untuk tool ${jsonCall.tool}:\n${body.slice(0, 3000)}` });
        messages.push({ role: 'assistant', content });
        messages.push({
          role: 'tool',
          tool_call_id: `json-${step}`,
          content: JSON.stringify(result).slice(0, 8000)
        });
        continue;
      }

      // Jawaban akhir.
      const finalText = content.trim();
      // Saring artifact: script sekali pakai yang sudah dijalankan dan file
      // yang sudah tidak ada bukan deliverable, jangan coba dikirim.
      const usableArtifacts = artifacts.filter((a) => {
        if (!a || !a.file || (a.kind !== 'file' && a.kind !== 'image' && a.kind !== 'page')) return true;
        if (runScripts.has(path.basename(String(a.file)))) return false;
        try { return fs.existsSync(String(a.file)); } catch { return false; }
      });
      artifacts.length = 0;
      artifacts.push(...usableArtifacts);
      if (!finalText && artifacts.length === 0) throw new Error('Balasan kosong dari server.');
      histWithUser.push({ role: 'assistant', content: finalText, ts: Date.now() });
      memory.saveHistory(jid, histWithUser);
      // Kembalikan SEMUA artifact (bukan hanya yang terakhir) supaya delivery
      // terpusat bisa mengirim semuanya, artifact yang dibuang di sini
      // sebelumnya hilang diam-diam tanpa pernah sampai ke pengguna.
      const primary = artifacts[artifacts.length - 1];
      if (primary) {
        if (primary.kind === 'image') return { kind: 'image', file: primary.file, caption: finalText || primary.caption || '', provider: primary.provider, artifacts };
        if (primary.kind === 'file') return { kind: 'file', file: primary.file, caption: finalText || primary.caption || '', mime: primary.mime, artifacts };
        if (primary.kind === 'job') return { kind: 'job', jobId: primary.jobId, text: finalText || primary.message || '', artifacts };
        if (primary.kind === 'page') return { kind: 'page', file: primary.file, url: primary.url, caption: finalText || primary.caption || '', artifacts };
      }
      return { kind: 'text', text: finalText };
    }
    throw new Error('Agent mencapai batas langkah (8) tanpa jawaban akhir.');
  } catch (e) {
    // Simpan pesan user (tanpa balasan asisten) supaya konteks tidak hilang.
    try { memory.saveHistory(jid, histWithUser); } catch {}
    throw e;
  } finally {
    if (progressTimer) clearTimeout(progressTimer);
  }
}

module.exports = { runAgent, MAX_STEPS, parseJsonToolCall, progressMessageForTool, PROGRESS_MODEL_TEXT, PROGRESS_DEFAULT, perUserModel, perUserPrompt };
