---
name: coding
version: 1.0.0
description: Jalankan file Node.js di folder files bot (cek sintaks atau eksekusi). Nonaktif secara default.
tools: [run_code]
dependencies: [CODE_EXEC_ENABLED]
triggers: [jalankan, eksekusi, cek kode, node]
enabled: true
---

# Coding

## Aturan keamanan
- Tool `run_code` NONAKTIF kecuali env CODE_EXEC_ENABLED=1.
- Hanya file .js di folder files yang boleh dijalankan (node --check atau node <file>).
- Timeout 10 detik, tanpa akses jaringan.
- Jangan jalankan perintah arbitrer di VPS. Perubahan destruktif dan deploy wajib persetujuan Reza.
