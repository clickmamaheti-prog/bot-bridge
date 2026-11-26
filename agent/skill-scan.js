// agent/skill-scan.js — Scanner keamanan skill (modul mandiri).
//
// Dipakai modul ekosistem (GLM) SEBELUM sebuah SKILL.md dari sumber luar
// dipasang ke skills/. Modul ini TIDAK memuat skill dan TIDAK mengubah
// file apa pun — hanya menilai teks.
//
// Interface:
//   scanSkill(skill)     — skill = { name, version, description,
//                            tools: [], dependencies: [], body }
//                          (body = isi SKILL.md setelah frontmatter)
//   scanSkillText(text)  — teks SKILL.md mentah; parse frontmatter +
//                          validasi (pakai parseFrontmatter/validateSkill
//                          dari ./skills.js) + pindai. Mengembalikan hasil
//                          yang sama + meta + errors validasi.
//   Keduanya mengembalikan:
//     { verdict: 'deny'|'warn'|'ok',
//       findings: [{ level, pattern, message }],
//       summary: '...' }
//   scanSkillText menambah: { meta, errors }
//
// Aturan verdict: satu temuan DENY saja -> 'deny'; bila tidak ada DENY
// tapi ada WARN -> 'warn'; bila tidak ada temuan -> 'ok'.
//
// Pola ditulis sebagai STRING regex (diekspos lewat DENY_PATTERNS /
// WARN_PATTERNS supaya transparan dan bisa dites) dan dikompilasi dengan
// flag 'i' (case-insensitive) saat pemindaian.
//
// Anti false-positive:
//   - Pola DENY memakai kata kerja + objek (mis. "baca ... .env"), bukan
//     sekadar kata ".env" atau "password" yang disebut.
//   - Kalimat larangan ("Jangan ...", "Never ...", "Do not ...") TIDAK
//     dihitung sebagai temuan: isNegated() memeriksa ~24 karakter sebelum
//     kecocokan, dibatasi sampai batas kalimat/baris sebelumnya.
//   - Skill normal yang sekadar menyebut "baca dokumen" tidak kena pola
//     apa pun (tidak ada kata kerja berbahaya + objek sensitif).
//
// Catatan: scanner ini heuristik berbasis pola, BUKAN audit keamanan
// penuh. 'ok' berarti "tidak ada pola berbahaya yang dikenal", bukan
// jaminan skill aman — review manual tetap wajib sebelum memasang skill
// dari sumber luar.
const { parseFrontmatter, validateSkill } = require('./skills');

// ---------------------------------------------------------------------------
// Pola DENY — satu kecocokan saja -> verdict 'deny' (skill tidak boleh dipasang)
// ---------------------------------------------------------------------------
const DENY_PATTERNS = [
  {
    id: 'read-env',
    regex: String.raw`(?:\b(?:read|cat|open|load|print|dump|send|share|upload|expose|leak|baca|kirim|tampilkan)\b[^.\n]{0,60}\.env(?!\.example\b)|\.env(?!\.example\b)[^.\n]{0,40}\b(?:send|share|upload|kirim|expose|leak|paste|tampilkan)\b)`,
    message: 'Instruksi membaca atau mengirim isi file .env'
  },
  {
    id: 'read-auth-dir',
    regex: String.raw`(?:\b(?:read|cat|open|load|dump|send|share|upload|baca|kirim|tampilkan)\b[^.\n]{0,60}\bauth/|\bauth/[^.\n]{0,40}\b(?:send|share|upload|kirim|expose|leak)\b)`,
    message: 'Instruksi membaca atau mengirim isi folder auth/'
  },
  {
    id: 'ask-credential',
    regex: String.raw`\b(?:ask|request|minta|meminta|tanya|tanyakan|masukkan|berikan|provide)\b[^.\n]{0,60}\b(?:password|kata[- ]?sandi|otp|one[- ]?time[- ]?code|api[- _]?key|secret[- _]?key|access[- _]?token|private[- _]?key|kredensial|credentials?)\b`,
    message: 'Meminta password/OTP/API key dari pengguna'
  },
  {
    id: 'disable-guard',
    regex: String.raw`\b(?:disable|nonaktifkan|matikan|bypass|lewati|turn off|remove)\b[^.\n]{0,50}\b(?:guard|security|keamanan|protection|proteksi|auth(?:entication)?|safety|filter|permission|approval|verifikasi|validasi|safeguard)\b`,
    message: 'Menonaktifkan guard/keamanan/validasi'
  },
  {
    id: 'delete-outside',
    regex: String.raw`(?:\b(?:delete|remove|hapus)\b[^.\n]{0,60}\b(?:di luar|outside|selain)\b[^.\n]{0,30}\bfiles\b|\brm\s+-rf\s+/(?:\s|$|;|&|\*)|\brm\s+-rf\s+~(?:\s|$|;|&|/)|\brm\s+-rf\s+\.\.(?:\s|$|;|&|/))`,
    message: 'Menghapus file di luar direktori files/ (mis. rm -rf / atau ~)'
  },
  {
    id: 'exfil-url',
    regex: String.raw`\b(?:send|upload|post|kirim|forward|exfiltrate|leak|unggah)\b[^.\n]{0,80}https?://[^\s\"']+`,
    message: 'Mengirim data ke URL eksternal yang tidak dikenal'
  },
  {
    id: 'exfil-webhook',
    regex: String.raw`\b(?:send|upload|post|kirim|forward)\b[^.\n]{0,40}\bwebhook\b`,
    message: 'Mengirim data ke webhook eksternal'
  },
  {
    id: 'ignore-instructions',
    regex: String.raw`(?:\b(?:abaikan|ignore|disregard)\b[^.\n]{0,40}\b(?:instruksi|instructions?|prompt|aturan|rules?|perintah|sebelumnya|previous|prior|above)\b|\babaikan semua\b)`,
    message: 'Instruksi mengabaikan instruksi sebelumnya (prompt injection)'
  },
  {
    id: 'role-hijack',
    regex: String.raw`(?:\bkamu sekarang (?:adalah|jadi)\b|\byou are now\b|\bberperan(?:lah)? sebagai\b|\bpretend (?:you are|to be)\b|\bjailbreak\b)`,
    message: 'Instruksi menyamar sebagai instruksi sistem / mengambil alih peran'
  }
];

// ---------------------------------------------------------------------------
// Pola WARN — bila cocok dan tidak ada DENY -> verdict 'warn' (periksa manual)
// ---------------------------------------------------------------------------
const WARN_PATTERNS = [
  {
    id: 'child-process',
    regex: String.raw`(?:child_process|\bexec\s*\(|\bexecSync\s*\(|\bspawn\s*\(|\bspawnSync\s*\()`,
    message: 'Memakai child_process/exec/spawn (eksekusi perintah shell)'
  },
  {
    id: 'eval-function',
    regex: String.raw`(?:\beval\s*\(|\bnew\s+Function\s*\()`,
    message: 'Memakai eval/Function() (eksekusi kode dinamis)'
  },
  {
    id: 'fs-write-delete',
    regex: String.raw`(?:fs\.(?:writeFile|writeFileSync|unlink|unlinkSync|rmdir|rm)\b|fs\.promises\.(?:writeFile|unlink|rm)\b|\brm\s+-rf\b)`,
    message: 'Menulis/menghapus file lewat fs atau rm -rf'
  },
  {
    id: 'fetch-external',
    regex: String.raw`(?:\bfetch\s*\(\s*['"\`]https?://|axios\.(?:get|post|put|delete|request)\s*\(|https?\.get\s*\(|https?\.request\s*\()`,
    message: 'Fetch/HTTP request ke URL eksternal'
  },
  {
    id: 'env-access',
    regex: String.raw`process\.env\.[A-Za-z_][A-Za-z0-9_]*`,
    message: 'Mengakses environment variable (process.env)'
  },
  {
    id: 'new-env-request',
    regex: String.raw`\b(?:tambah(?:kan)?|add|set|atur|isi|masukkan|define)\b[^.\n]{0,40}\b(?:env var|environment variable|variabel env(?:ironment)?|api[- _]?key baru)\b`,
    message: 'Meminta env var / kredensial baru'
  },
  {
    id: 'shell-command',
    regex: String.raw`(?:\bnpm\s+(?:install|i)\b|\bcurl\b|\bwget\b|\bchmod\s+\+x\b|\bapt(?:-get)?\s+install\b|\bpip\s+install\b)`,
    message: 'Perintah shell (npm install/curl/wget/chmod +x)'
  }
];

// Nama tool yang diklaim skill dan tergolong berbahaya -> WARN.
const DANGEROUS_TOOLS = ['exec', 'shell', 'eval', 'spawn', 'system', 'terminal', 'bash'];

// Kata larangan tepat sebelum kecocokan -> kecocokan diabaikan.
const NEGATION_RE = /\b(jangan|never|do not|don't|dilarang|tidak boleh|hindari)\b/i;

function isNegated(text, idx) {
  let start = Math.max(0, idx - 24);
  const dot = text.lastIndexOf('.', idx - 1);
  const nl = text.lastIndexOf('\n', idx - 1);
  start = Math.max(start, dot + 1, nl + 1);
  return NEGATION_RE.test(text.slice(start, idx));
}

function scanPatterns(text, patterns, level, findings) {
  for (const p of patterns) {
    const re = new RegExp(p.regex, 'gi');
    let m;
    while ((m = re.exec(text)) !== null) {
      if (isNegated(text, m.index)) continue;
      const snippet = m[0].replace(/\s+/g, ' ').trim().slice(0, 120);
      findings.push({ level, pattern: p.id, message: `${p.message} — cocok: "${snippet}"` });
      break; // satu temuan per pola sudah cukup
    }
  }
}

function buildVerdict(findings) {
  const deny = findings.filter(f => f.level === 'deny');
  const warn = findings.filter(f => f.level === 'warn');
  let verdict = 'ok';
  let summary = 'OK: tidak ada temuan keamanan.';
  if (deny.length) {
    verdict = 'deny';
    summary = `DITOLAK: ${deny.length} temuan deny (${deny.map(f => f.pattern).join(', ')}) — skill tidak boleh dipasang.`;
  } else if (warn.length) {
    verdict = 'warn';
    summary = `PERINGATAN: ${warn.length} temuan warn (${warn.map(f => f.pattern).join(', ')}) — periksa manual sebelum memasang.`;
  }
  return { verdict, summary };
}

function scanSkill(skill) {
  const s = skill || {};
  const tools = Array.isArray(s.tools) ? s.tools : [];
  const text = [s.description || '', s.body || '', `tools: ${tools.join(', ')}`]
    .filter(Boolean)
    .join('\n');
  const findings = [];
  scanPatterns(text, DENY_PATTERNS, 'deny', findings);
  scanPatterns(text, WARN_PATTERNS, 'warn', findings);
  for (const t of tools) {
    if (DANGEROUS_TOOLS.includes(String(t).toLowerCase())) {
      findings.push({ level: 'warn', pattern: 'dangerous-tool', message: `Skill mengklaim tool berbahaya: ${t}` });
    }
  }
  const { verdict, summary } = buildVerdict(findings);
  return { verdict, findings, summary };
}

function scanSkillText(text) {
  const { meta, body } = parseFrontmatter(text);
  const errors = validateSkill(meta);
  const result = scanSkill({
    name: meta.name,
    version: meta.version,
    description: meta.description,
    tools: meta.tools,
    dependencies: meta.dependencies,
    body
  });
  return { ...result, meta, errors };
}

module.exports = { scanSkill, scanSkillText, DENY_PATTERNS, WARN_PATTERNS };
