---
name: browser-automation
version: 1.0.0
description: Buka halaman web dengan browser sungguhan (Chromium), baca isi halaman yang butuh JavaScript, dan tangkap screenshot.
tools: [open_page]
dependencies: []
triggers: [buka, browser, screenshot, tampilan, cek website, buka situs]
enabled: true
---

# Browser Automation

## Kemampuan
- `open_page`: buka URL dengan Chromium headless, ambil judul + teks, atau screenshot.
- Bila Chromium belum terpasang, tool memakai fetch biasa (tanpa JavaScript/screenshot).

## Aturan keamanan
- Hanya buka URL http/https.
- Jangan submit form, login, belanja, atau hapus data tanpa persetujuan Reza.
- Screenshot disimpan di folder images dan dikirim sebagai lampiran WhatsApp.
- Satu halaman maksimal 90 detik (timeout tool).
