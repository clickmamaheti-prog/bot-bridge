---
name: puter
version: 1.0.0
description: Pakai Puter (puter.com) — Claude Sonnet 5.5 dan 900+ model AI lain, buat/edit gambar, buat video. Pakai saat diminta model Claude, gambar/video dari Puter, atau daftar model Puter.
tools: [generate_image, edit_image, generate_video]
dependencies: []
triggers: [claude, puter, model puter, daftar model, edit gambar puter, buat video puter]
enabled: true
---

# Puter

Puter (puter.com) memberi akses ke 900+ model AI lewat satu akun, tanpa API key per provider. Tagihan ke akun Puter (jatah bulanan gratis + starter credit). Bot memakai 3 akun Puter (token 1, 2, 3) dengan fallback otomatis — token yang 402/401 dilewati sampai restart.

## Model chat
- Default: Claude Sonnet 5.5 (anthropic/claude-sonnet-5-5).
- Pesan diawali "claude" + spasi/koma/titik dua memakai Puter/Claude dulu.
- Pesan biasa tetap Anoman dulu, Puter cadangan kedua, Gemini cadangan ketiga.

## Gambar & video (lewat tool yang sudah ada)
- generate_image: Gemini dulu, lalu Puter, lalu Pollinations.
- edit_image: Gemini dulu, lalu Puter (edit BENAR — gambar asli dipertahankan, bukan regenerate), lalu Pollinations.
- generate_video: Veo dulu (butuh key berbayar), lalu Puter txt2vid.

## CLI (di VPS, dari folder bot)
- node bin/puter.js chat "teks" [--model <id>]
- node bin/puter.js image "prompt" [--out file.png]
- node bin/puter.js edit <file> "instruksi" [--out file.png]
- node bin/puter.js video "prompt" [--out file.mp4]
- node bin/puter.js models [--search <kata>]

## Aturan
- Jangan sebut Claude sebagai "otak utama" bot — Claude hanya salah satu model Puter, dan hanya dipakai saat diminta (prefix "claude") atau sebagai cadangan chat. Bot tetap agen umum.
- Jangan mengarang daftar model; cek lewat `node bin/puter.js models --search <kata>` bila ragu.
