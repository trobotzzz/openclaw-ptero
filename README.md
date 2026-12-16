# OpenClaw on Pterodactyl

<p align="center">
  <img src="assets/banner.svg" alt="OpenClaw on Pterodactyl" width="100%">
</p>

<p align="center">
  <a href="https://github.com/trobotzzz/openclaw-ptero"><img src="https://img.shields.io/badge/deployment-Pterodactyl-5865F2?style=for-the-badge" alt="Pterodactyl"></a>
  <a href="https://github.com/openclaw/openclaw"><img src="https://img.shields.io/badge/powered%20by-OpenClaw-111827?style=for-the-badge" alt="OpenClaw"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-24%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 24+"></a>
</p>

<p align="center">
  <b>Jalankan OpenClaw Gateway di server Pterodactyl melalui Git repository.</b><br>
  Instalasi otomatis, konfigurasi awal otomatis, dan data runtime dipisahkan dari source code.
</p>

<p align="center">
  <a href="#fitur">Fitur</a> ·
  <a href="#persyaratan">Persyaratan</a> ·
  <a href="#instalasi-pterodactyl">Instalasi</a> ·
  <a href="#domain-dan-ssl">Domain & SSL</a> ·
  <a href="#penyimpanan-data">Penyimpanan</a> ·
  <a href="#keamanan">Keamanan</a>
</p>

---

## Fitur

- Menjalankan OpenClaw Gateway sebagai proses foreground yang cocok untuk lifecycle Pterodactyl.
- Membuat konfigurasi Gateway dan token autentikasi pada startup pertama.
- Menggunakan port alokasi Pterodactyl (`SERVER_PORT`).
- Menyimpan konfigurasi, kredensial, sesi, database lokal, dan workspace di folder runtime `data/openclaw/`.
- Source code dan data runtime dipisahkan; data runtime tidak ikut di-commit ke Git.
- Menyediakan folder `ssl/` dengan placeholder sertifikat origin.

## Persyaratan

- Pterodactyl dengan egg Node.js.
- **Node.js 24.16.0+ pada jalur 24.x, atau 26.1.0+ pada jalur 26.x.** Versi yang lebih baru dan mendapat security fix direkomendasikan. Lihat [persyaratan resmi OpenClaw](https://docs.openclaw.ai/install).
- Alokasi port Pterodactyl yang aktif.
- RAM dan disk server yang cukup untuk OpenClaw serta dependensinya.

> Egg Node.js yang hanya menyediakan Node 18/20/22 tidak kompatibel. Mengubah `package.json` tidak dapat mengganti runtime Node yang disediakan egg.

## Instalasi Pterodactyl

### 1. Isi variable egg

Gunakan variable Git pada egg Pterodactyl:

| Variable | Nilai |
|---|---|
| Git Repo Address | `https://github.com/trobotzzz/openclaw-ptero` |
| Install Branch | `main` |
| Git Username | Kosongkan untuk repository publik |
| Git Access Token | Kosongkan untuk repository publik |
| Command Run | `npm install --omit=dev --allow-scripts=openclaw` |
| Command Start Bot | `npm start` |

Perintah di atas mengizinkan lifecycle script resmi paket OpenClaw pada npm 11.16+/12. Jika egg kamu memakai npm 11.15 atau lebih lama, gunakan `npm install --omit=dev` (tanpa flag tersebut). Jika egg meminta perintah instalasi dan startup secara terpisah, jangan masukkan `npm start` ke tahap instalasi. Jalankan sebagai startup command.

### 2. Atur alokasi port

Pastikan server memiliki allocation port dan gunakan port tersebut sebagai port utama Gateway. Launcher membaca `SERVER_PORT` yang biasanya disediakan egg Pterodactyl. Jika egg kamu menggunakan nama environment berbeda, set `OPENCLAW_GATEWAY_PORT` melalui konfigurasi egg atau sesuaikan launcher.

### 3. Start server

Saat pertama kali berjalan, launcher akan:

1. Membuat `data/openclaw/`.
2. Membuat token Gateway acak jika belum ada.
3. Membuat konfigurasi lokal OpenClaw jika belum ada.
4. Menjalankan Gateway pada port alokasi dengan bind `lan`.

Token ditampilkan satu kali di console ketika dibuat. Simpan token tersebut. Untuk melihatnya kembali, baca file `data/openclaw/gateway-token.txt` melalui file manager/console Pterodactyl. Jangan membagikan token.

Control UI tersedia melalui alamat domain yang diarahkan ke allocation port, atau melalui alamat server dan port secara langsung.

## Domain dan SSL

Repository ini menyiapkan:

- `ssl/origin-cert.pem`
- `ssl/origin-key.pem`

Keduanya adalah **file placeholder kosong**, bukan sertifikat aktif. Sertifikat TLS harus dipasang/diatur pada lapisan proxy atau layanan SSL yang memang mengakhiri HTTPS di depan allocation port. Jangan mengisi private key ke repository GitHub dan jangan mengunggah private key ke issue atau chat.

Domain yang direncanakan untuk deployment ini: `https://router.zesya.my.id`. Pengarahan domain ke allocation port tetap dilakukan melalui fitur rules dari penyedia server kamu, bukan melalui tunnel yang dibuat oleh repository ini.

## Penyimpanan data

Secara default, seluruh state OpenClaw berada di `data/openclaw/` pada disk server Pterodactyl. Folder ini mencakup konfigurasi, kredensial channel, database, sesi, dan workspace. Folder tersebut **tidak ikut tersimpan di GitHub**.

**Penting:** repository ini belum mengaktifkan penyimpanan eksternal 15–20 GB. PostgreSQL saja tidak memindahkan semua file runtime OpenClaw, seperti kredensial channel, workspace, lampiran/media, dan file skill. Integrasi eksternal harus dipilih dan dikonfigurasi sesuai layanan yang digunakan, serta memerlukan kredensial/parameter koneksi yang aman. Jangan menganggap data sudah eksternal hanya karena source code berada di GitHub.

## Konfigurasi channel

Setelah Gateway dapat diakses, lakukan onboarding/configuration OpenClaw sesuai dokumentasi resmi untuk menambahkan provider model dan channel seperti Telegram atau WhatsApp:

- [Getting started](https://docs.openclaw.ai/start/getting-started)
- [Telegram](https://docs.openclaw.ai/channels/telegram)
- [WhatsApp](https://docs.openclaw.ai/channels/whatsapp)
- [Gateway configuration](https://docs.openclaw.ai/gateway/configuration)

Simpan token bot, kredensial provider, dan sesi WhatsApp hanya di konfigurasi runtime privat, bukan di repository.

## Keamanan

- Jangan commit `.env`, token, database, sesi WhatsApp, kredensial, backup, atau private key.
- Jangan menghapus autentikasi Gateway saat port dapat diakses dari internet.
- Batasi akses Control UI hanya untuk pemilik server.
- Backup folder `data/openclaw/` secara berkala ke media penyimpanan terpisah.
- Jangan mengunggah isi `data/openclaw/` ke GitHub.

## Struktur repository

```text
.
├── assets/
│   └── banner.svg
├── data/                    # dibuat otomatis; runtime (di-ignore Git)
├── ssl/
│   ├── origin-cert.pem      # placeholder kosong
│   └── origin-key.pem       # placeholder kosong
├── .gitignore
├── index.js                 # launcher Pterodactyl
├── package.json
└── README.md
```

## Sumber resmi

- [OpenClaw](https://github.com/openclaw/openclaw)
- [Dokumentasi instalasi](https://docs.openclaw.ai/install)
- [Gateway runbook](https://docs.openclaw.ai/gateway)

---

<p align="center">
  <sub>Deployment wrapper komunitas untuk OpenClaw. OpenClaw merupakan proyek terpisah; lihat repository resminya untuk lisensi dan ketentuan penggunaan.</sub>
</p>
