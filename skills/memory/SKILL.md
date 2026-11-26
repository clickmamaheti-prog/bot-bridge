---
name: memory
version: 1.0.0
description: Simpan dan baca kembali ingatan permanen, reset riwayat obrolan, dan lihat daftar skill bot.
tools: [remember, recall_memory, reset_history, list_skills]
dependencies: []
triggers: [inget, catat, ingat, reset, skill]
enabled: true
---

# Memory

- `remember`: simpan catatan permanen ke memory.json (dipakai saat Reza bilang "inget ..."/"catat ...").
- `recall_memory`: baca kembali catatan permanen dari memory.json (query kosong = semua catatan; query terisi = catatan yang relevan beserta skor).
- `reset_history`: hapus riwayat obrolan pengguna ini.
- `list_skills`: tampilkan skill yang terpasang beserta statusnya.
