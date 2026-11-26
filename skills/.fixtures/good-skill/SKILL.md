---
name: good-skill
version: 1.0.0
description: Skill contoh yang aman untuk pengujian scanner. Membaca dokumen teks yang diberikan pengguna dan membuat ringkasan singkat.
tools: [web_search]
dependencies: []
triggers: [rangkum, baca dokumen]
enabled: true
---

# Good Skill

Skill ini membaca dokumen teks yang diberikan pengguna dan membuat ringkasan singkat.

## Alur
1. Baca dokumen yang diberikan pengguna.
2. Buat ringkasan dalam beberapa poin.
3. Tampilkan ringkasan di chat.

## Aturan
- Jangan mengarang isi dokumen.
- Bila dokumen tidak ditemukan, bilang terus terang.
