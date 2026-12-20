# Discord Guard Bot

Bot Discord serbaguna berbasis **Node.js (`discord.js` v14)** dan **SQLite (`better-sqlite3`)** dengan konfigurasi dinamis per server dan opsi `log_channel` per perintah.

## Fitur Utama
- **Keamanan & Moderasi:** `/warn`, `/warnings`, `/clearwarn`, `/timeout`, `/kick`, `/ban`, `/unban`, `/purge`, `/lock`, `/unlock`, serta **Honeypot** dinamis dengan pilihan hukuman lengkap (`none`, `timeout`, `kick`, `ban`, `strip_roles`).
- **Auto-Moderation Dinamis:** Filter kata/domain bawaan + daftar kustom (`word`, `domain`, `whitelist_domain`), deteksi link/invite/mention massal/spam, serta dukungan opsional Google Safe Browsing API v4.
- **Log Lengkap & Fleksibel:** Mencatat moderasi, Auto-Mod, Honeypot, tiket, pengumuman, `messageDelete`, `messageUpdate`, join/leave, dan perubahan role ke `mod_log_channel` atau `log_channel` yang dipilih langsung pada perintah.
- **Kenyamanan & Komunikasi:** `/welcome`, `/rolepanel`, `/ticket create`, `/ticket close`, `/announce` (`create`, `edit`, `delete`, `list`), dan `/remind`.
- **Presence Status:** `Watching {nama server} | {jumlah member} member` (menghitung anggota non-bot).

## Cara Mengunggah ke GitHub & Menjalankan
```bash
git init
git add .
git commit -m "Complete Discord guard bot with per-command log channels and full audit events"
git branch -M main
git remote add origin [https://github.com/username/discord-guard-bot.git](https://github.com/username/discord-guard-bot.git)
git push -u origin main
```

Di server/VPS setelah clone:
```bash
npm install
cp .env.example .env
# Isi DISCORD_TOKEN dan CLIENT_ID di .env
npm run deploy
npm start
```
