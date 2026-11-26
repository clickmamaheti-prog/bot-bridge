---
name: web-research
version: 1.0.0
description: Cari informasi terbaru di web dan baca isi halaman. Pakai saat jawaban butuh sumber eksternal, berita, atau dokumentasi.
tools: [web_search, scrape_page]
dependencies: []
triggers: [cari, riset, berita, harga, dokumentasi, terbaru, google]
enabled: true
---

# Web Research

Skill ini mencari informasi di web dan membaca isi halaman.

## Provider
- Utama: Exa (butuh EXA_API_KEY). Bila key tidak ada, otomatis memakai DuckDuckGo (tanpa key).
- Baca halaman: Firecrawl (butuh FIRECRAWL_API_KEY). Bila key tidak ada, memakai fetch biasa + strip HTML.

## Alur
1. `web_search` dulu untuk menemukan URL yang relevan.
2. `scrape_page` untuk membaca isi halaman yang paling relevan.
3. Jawab dengan menyebutkan sumber (URL).

## Aturan
- Jangan mengarang hasil pencarian. Kalau tidak ada hasil, bilang terus terang.
- Sebutkan sumber (URL) di jawaban.
- Jangan membuka URL yang mencurigakan (file executable, login phishing).
