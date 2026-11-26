---
name: video-generation
version: 1.0.0
description: Buat video pendek (4-8 detik) dari deskripsi teks dengan Veo. Proses lama, hasil dikirim saat selesai. (butuh key Gemini berbayar; saat ini belum tersedia)
tools: [generate_video]
dependencies: [API_KEY]
triggers: [video, buatkan video, bikin video]
enabled: true
---

# Video Generation

## Provider
- Veo 3.1 via Gemini API (`veo-3.1-generate-preview:predictLongRunning`).
- Veo TIDAK ada free tier — butuh key Gemini berbayar. Key gratis saat ini hampir pasti ditolak (kuota 0).

## Alur
1. `generate_video` memulai job dan langsung mengembalikan jobId.
2. Bot membalas bahwa video sedang dibuat (jangan blokir chat).
3. Job memantau operasi Veo (poll 10 detik) lalu mengunduh MP4 dan mengirimnya ke WhatsApp saat selesai.

## Aturan
- Durasi 4, 6, atau 8 detik; rasio 16:9 atau 9:16.
- Jangan panggil tool dua kali untuk permintaan yang sama.
