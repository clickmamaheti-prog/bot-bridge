---
name: image-generation
version: 1.1.0
description: Lihat, buat, dan edit gambar. Pakai saat Reza mengirim gambar dan bertanya tentang isinya, minta gambar dijelaskan, minta gambar dibuat, atau minta gambar diubah.
tools: [generate_image, describe_image, edit_image]
dependencies: []
triggers: [gambar, ilustrasi, poster, visual, buatkan gambar, bikin gambar, jelaskan gambar, apa ini, edit gambar, ubah gambar]
enabled: true
---

# Image Generation & Vision

## Tool
- `describe_image` — LIHAT gambar lampiran (Moondream vision). Tanpa
  pertanyaan: deskripsikan gambar. Dengan pertanyaan: jawab soal gambar.
  Path gambar diambil dari "[Gambar terlampir: ...]" di pesan user.
- `generate_image` — BUAT gambar dari deskripsi teks.
- `edit_image` — EDIT gambar lampiran dari instruksi teks (ubah gaya, ganti
  warna, tambah/hapus objek). Path gambar sama seperti describe_image.

## Provider (urutan coba)
1. Lihat gambar: Moondream (key 1, lalu key 2 cadangan bila key 1 habis).
2. Buat/edit gambar: Gemini (gemini-2.5-flash-image) — kualitas terbaik;
   kuota key gratis saat ini 0 (reset harian ~14:36 WIB).
3. Buat/edit gambar fallback: Pollinations (gratis, tanpa key). Edit lewat
   Pollinations butuh URL publik gambar masukan (publishFile: link acak di
   domain Sevalla, maks 1 MB, mekanisme yang sama dengan delivery file).

## Aturan
- Jangan mengarang isi gambar sebelum memanggil describe_image.
- Prompt gambar/edit sebaiknya bahasa Inggris; terjemahkan deskripsi Reza bila perlu.
- Gambar dikirim sebagai lampiran WhatsApp, bukan link.
- Kalau semua provider gagal, jelaskan singkat kenapa (kuota/key) dan tawarkan alternatif.
