---
name: account-connector
version: 1.1.0
description: Hubungkan dan kelola akun eksternal (mulai dengan Facebook) via OAuth resmi. Pakai saat pengguna minta menghubungkan akun, mengecek status koneksi, memverifikasi identitas, membaca akun yang terhubung, atau memutuskan akun. (linking Facebook butuh konfigurasi admin satu kali; saat ini belum aktif)
tools: [facebook_connect, facebook_complete, facebook_status, facebook_me, facebook_feed, facebook_disconnect, list_connectors]
dependencies: []
triggers: [facebook, hubungkan, akun, connect, sambungkan, fb, tautkan, putuskan, disconnect]
enabled: true
---

# Account Connector

Skill ini menghubungkan akun eksternal ke bot lewat OAuth resmi (seperti
mekanisme Facebook CLI pada MuseAI-Skills: authorization URL → user
menyelesaikan otorisasi di browser → token tersimpan aman → status dan
identitas bisa diverifikasi → disconnect/revoke).

Pengalaman linking seperti MuseAI: user cukup meminta, bot mengirim LINK
yang bisa langsung diklik, user login dan memberi izin di browser, lalu
browser menampilkan status berhasil terhubung dan bot mengonfirmasi
otomatis — tanpa user menyalin code dan tanpa konfigurasi developer apa pun.

## Connector yang tersedia
- **Facebook** (Graph API v21.0, OAuth 2.0). Read-only untuk konten (v1):
  profil dan feed/postingan. App credentials dikelola server-side oleh
  administrator (satu kali); user tidak pernah diminta membuat Meta app,
  mencari App ID/Secret, atau mengisi konfigurasi.

## Alur linking Facebook
1. Reza bilang "Hubungkan akun Facebook gua." → panggil `facebook_connect`.
   Tool mengembalikan authorization URL.
2. Kirim URL itu ke Reza. Dia membukanya di browser/HP-nya, login ke
   Facebook, dan memberi izin. Setelah berhasil, browser menampilkan status
   akun berhasil terhubung.
3. Callback otomatis (`/oauth/facebook/callback`) menukar code menjadi token
   long-lived, menyimpan token secara aman (file mode 600), memverifikasi
   identitas, dan bot mengirim konfirmasi ke Reza secara otomatis.
   Reza tidak perlu menyalin apa pun.
4. Setelah terhubung, instruksi natural language ("siapa akun Facebook gua?",
   "tampilkan postingan terbaru gua") dijalankan lewat `facebook_me` dan
   `facebook_feed`. `facebook_status` untuk cek status kapan saja.
5. `facebook_disconnect` hanya bila Reza memintanya secara eksplisit
   (itu persetujuannya). Tool melakukan revoke server-side + hapus token.

## Bila aplikasi platform belum dikonfigurasi
- `facebook_connect` mengembalikan pesan bahwa aplikasi platform perlu
  dikonfigurasi satu kali oleh administrator. Sampaikan itu apa adanya dan
  minta Reza menghubungi administrator (Vector). JANGAN meminta Reza membuat
  Meta app, mencari App ID/Secret, atau mengatur Redirect URI sendiri.
  JANGAN mengarang URL atau berpura-pura terhubung.

## Fallback (hanya bila callback otomatis gagal)
- Bila callback otomatis gagal (mis. sesi kedaluwarsa), Reza bisa menempelkan
  `code` atau URL redirect lengkap, lalu panggil `facebook_complete`.
  Itu jalur darurat, bukan alur utama.

## Aturan mutlak
- JANGAN PERNAH meminta password Facebook lewat WhatsApp.
- JANGAN mengambil cookie atau session browser.
- JANGAN melakukan publikasi, penghapusan, atau perubahan akun tanpa
  persetujuan eksplisit Reza.
- JANGAN mencetak nilai token/API key di jawaban atau log.
- Bila tool mengembalikan error, sampaikan apa adanya dan tawarkan langkah
  berikutnya (mis. minta link baru, ulangi otorisasi).
