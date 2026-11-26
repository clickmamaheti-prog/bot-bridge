---
name: documents
version: 2.0.0
description: Buat dan baca file dokumen (teks, markdown, CSV, PDF, DOCX, XLSX) lalu kirim sebagai lampiran WhatsApp.
tools: [create_document, read_document, list_files, read_pdf, create_docx, create_xlsx, read_xlsx]
dependencies: []
triggers: [dokumen, file, laporan, tabel, csv, buatkan file, pdf, word, excel, docx, xlsx]
enabled: true
---

# Documents

## Kemampuan
- `create_document`: tulis file teks/markdown/CSV ke folder files, kirim sebagai lampiran.
- `read_document`: baca kembali file teks/CSV/markdown/JSON dari folder files.
- `list_files`: lihat daftar file yang ada di folder files.
- `read_pdf`: baca isi teks file PDF (maks 1 MB).
- `create_docx`: buat file Word (.docx); baris diawali "# " jadi judul, "## " jadi subjudul.
- `create_xlsx`: buat file Excel (.xlsx) dari data baris (baris pertama = header).
- `read_xlsx`: baca isi file XLSX sebagai teks CSV (sheet pertama).

## Batasan
- Maks 1 MB per file saat dibaca.
- PDF hanya bisa dibaca (tidak dibuat); DOCX/XLSX bisa dibuat dan dibaca kembali.
