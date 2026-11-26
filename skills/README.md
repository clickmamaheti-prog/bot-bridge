# Sistem Skill — Bot Bridge

Skill = instruksi + workflow (teks di `SKILL.md`). Tool = aksi nyata (kode
JS di `tools/`). Skill menentukan CARA kerja; tool yang mengeksekusi.
Keduanya dibedakan dengan sengaja: memasang SKILL.md tidak pernah
menambah kemampuan eksekusi baru — tool baru tetap butuh kode + registrasi.

## Skill bawaan (8, jangan dihapus)

| Skill | Tool | Keterangan |
|---|---|---|
| web-research | web_search, scrape_page | Exa (bila key ada) / DuckDuckGo fallback; Firecrawl / fetch biasa |
| browser-automation | open_page | Playwright, butuh persetujuan untuk aksi tulis |
| documents | create_document, read_document, list_files, read_pdf, create_docx, create_xlsx, read_xlsx | File di folder `files/` bot |
| image-generation | generate_image | Pollinations / Gemini image |
| video-generation | generate_video | Veo — butuh key berbayar, saat ini belum tersedia |
| memory | remember, reset_history, list_skills | Memori + catatan pengguna |
| coding | run_code | Hanya file `.js` di `files/`, tanpa jaringan, timeout 10 detik (K1) |
| account-connector | facebook_* , list_connectors | Facebook — butuh konfigurasi admin |

## Format SKILL.md

Frontmatter wajib: `name` (huruf kecil/angka/dash), `version`, `description`.
Opsional: `tools` (daftar nama tool yang dipakai skill ini), `dependencies`
(env var yang dibutuhkan), `triggers` (kata kunci deteksi otomatis),
`enabled` (default true). Hanya `description` yang masuk konteks percakapan;
isi penuh dimuat saat tool skill itu dipanggil (lazy loading).

Folder berawalan titik diabaikan loader (`.fixtures`, `.backups`, `.trash`,
`.staging`) — bukan skill.

## Skill dinamis (Fase 2)

- Sumber tepercaya ada di `sources.json` (whitelist K2): Anthropic Skills,
  OpenAI Skills, Google Gemini Skills, MuseAI-Skills. Di luar whitelist:
  DITOLAK.
- Alur: `discover_skills` → `audit_skill` (scan keamanan) →
  `install_skill` (membuat permintaan **pending**) →
  `approve_skill_install` (admin; terpasang **NONAKTIF**) →
  `enable_skill` (aktivasi terpisah). `reject_skill_install` untuk menolak.
- `update_skill` (backup otomatis) / `remove_skill` (pindah ke `.trash`) /
  `rollback_skill_install` (pulihkan backup terakhir).
- Status: `skills/registry.json` (installed, pending, backups).
- `skill_status` menunjukkan kesiapan: active / disabled / needs-key /
  missing-tools / not-found — lengkap dengan kunci dan tool yang kurang.

## Adapter format luar

Skill dari repo luar dinormalisasi sebelum dipasang
(`agent/skill-ecosystem.js` → `normalizeSkillMeta` / `adaptSkillText`):
nama underscore → dash, `version` hilang → `0.0.0-unversioned`,
`description` hilang → diambil dari `title`, `enabled` selalu false.
Tool vendor yang tidak dikenal dicatat sebagai peringatan, bukan dihapus
diam-diam. Skrip pendamping (`scripts/`, `references/`) TIDAK ikut
disalin — hanya SKILL.md yang dinilai dan dipasang; skrip butuh review
manual terpisah.

## Batasan yang jujur

- SKILL.md hanya instruksi teks. Skill baru yang HANYA memakai tool
  generik yang sudah ada (web_search, scrape_page, open_page,
  create_document, generate_image, run_code) langsung jalan setelah
  instalasi. Skill yang butuh TOOL BARU (kode JS baru) tetap butuh
  penulisan tool + registrasi — tidak bisa dipasang hanya dengan
  menyalin SKILL.md.
- Skill yang mengasumsikan tooling vendor (MCP server vendor, SDK, CLI)
  tidak akan jalan sebelum pemetaan/penolakan eksplisit di modul ekosistem.
- Scanner keamanan (`agent/skill-scan.js`) adalah heuristik pola, bukan
  audit penuh. Verdict `ok` berarti "tidak ada pola berbahaya yang
  dikenal" — review manual tetap wajib sebelum mengaktifkan skill luar.
- Sandbox eksekusi tetap K1: hanya file `.js` di `files/`, tanpa
  jaringan, timeout 10 detik. Perluasan sandbox (Fase 2.4) belum diputuskan.
