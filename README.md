<div align="center">
  <img src="assets/banner.svg" alt="OpenClaw di Pterodactyl" width="100%">

  <p>
    <a href="https://github.com/trobotzzz/openclaw-ptero"><img src="https://img.shields.io/badge/Pterodactyl-Penerapan%20Client-5865F2?style=for-the-badge" alt="Pterodactyl"></a>
    <a href="https://github.com/openclaw/openclaw"><img src="https://img.shields.io/badge/OpenClaw-Runtime%20Resmi-111827?style=for-the-badge" alt="OpenClaw"></a>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-24.16%2B%20%7C%2026.1%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js"></a>
  </p>

  <h3>Jalankan OpenClaw melalui Pterodactyl</h3>
  <p>Clone GitHub otomatis · Pemasangan runtime · Data persisten · Proxy HTTPS internal · Cadangan R2 opsional</p>

  <p>
    <a href="#mulai">Mulai</a> ·
    <a href="#kompatibilitas-egg">Kompatibilitas Egg</a> ·
    <a href="#domain-dan-https">Domain & HTTPS</a> ·
    <a href="#data-dan-cadangan">Data & Cadangan</a> ·
    <a href="#pemecahan-masalah">Pemecahan Masalah</a>
  </p>
</div>

---

## Tentang proyek

Repository ini adalah wrapper penerapan untuk paket resmi OpenClaw. Tujuannya agar pengguna Pterodactyl dengan akses Client dapat memasang dan menjalankan OpenClaw tanpa mengunggah source code, arsip ZIP, atau dependensi secara manual.

File \`package.json\` di direktori utama merupakan manifest kompatibilitas untuk Egg. Paket OpenClaw dipasang terpisah ke direktori runtime sementara, sedangkan konfigurasi, kredensial, sesi, dan ruang kerja pengguna disimpan di direktori data persisten.

### Yang dilakukan saat Start pertama

1. Egg harus lebih dahulu mengambil repository ini ke \`/home/container\`. Jika Egg tidak dapat melakukan clone sebelum pemeriksaan \`package.json\`, diperlukan penyesuaian satu kali oleh pengelola hosting.
2. Launcher memeriksa versi Node.js, npm, dan izin tulis direktori.
3. Launcher membuat file konfigurasi awal serta placeholder sertifikat jika belum tersedia.
4. Paket OpenClaw resmi dipasang ke direktori runtime sementara.
5. Konfigurasi Gateway dibuat dengan autentikasi token.
6. Gateway dijalankan pada loopback. Setelah sertifikat valid tersedia, proxy HTTPS dan WebSocket dibuka pada port alokasi Pterodactyl.

Jika sertifikat belum diisi, Gateway tetap hanya mendengarkan di loopback. Akses publik tidak dibuka melalui HTTP biasa.

## Mulai

### Persyaratan

- Egg Node.js Pterodactyl yang mengambil repository sebelum menjalankan perintah aplikasi.
- Node.js **24.16.0 atau lebih baru pada jalur 24.x**, atau **26.1.0 atau lebih baru pada jalur 26.x**.
- npm tersedia pada \`PATH\`.
- Port alokasi diteruskan ke container sebagai \`SERVER_PORT\` atau salah satu alias yang didukung.
- RAM dan ruang disk yang cukup untuk menjalankan OpenClaw.

Node.js 22, 23, 25, dan versi mayor yang belum diuji tidak diterima oleh kebijakan kompatibilitas versi ini.

### Variabel GitHub

Isi variabel yang tersedia pada Egg:

| Variabel | Nilai |
|---|---|
| Git Repo Address | \`https://github.com/trobotzzz/openclaw-ptero\` |
| Install Branch | \`main\` |
| Git Username | Kosongkan untuk repository publik |
| Git Access Token | Kosongkan untuk repository publik |

Untuk repository publik ini, username dan token tidak diperlukan. Jangan menaruh token GitHub di file konfigurasi atau repository.

### File bootstrap pertama kali (penting)

Pada Egg yang memeriksa `package.json` sebelum menjalankan aplikasi, buat satu file kecil terlebih dahulu melalui **Files → Create File**:

- Nama: `package.json`
- Lokasi: direktori utama server (`/home/container/package.json`)
- Isi: salin seluruh isi dari [bootstrap-package.json](bootstrap-package.json) pada repository ini.

Jangan gunakan manifest contoh yang hanya berisi `"start": "node index.js"`. File itu akan gagal karena `index.js` belum diunduh, seperti error `Cannot find module '/home/container/index.js'`.

File bootstrap ini memiliki tahap `prestart`. Saat `npm start` dipanggil, tahap tersebut mengambil repository GitHub ke direktori server terlebih dahulu, mempertahankan konfigurasi/data yang sudah ada, lalu npm menjalankan `node index.js`. Git digunakan sebagai jalur utama; jika Git tidak tersedia atau clone gagal, bootstrap mencoba arsip GitHub dan memerlukan utilitas `tar`.

**Urutan pertama kali:**
1. Buat `/home/container/package.json` dan isi dengan konten `bootstrap-package.json` dari repository.
2. Isi variabel GitHub di Startup.
3. Pastikan **Command Start Bot** bernilai `npm start`.
4. Tekan Start dan tunggu pesan `[BOOTSTRAP] Repository berhasil disiapkan`.
5. Setelah proses berjalan, file aplikasi seperti `index.js`, manifest utama, dan konfigurasi akan tersedia di File Manager.

Bootstrap awal hanya perlu dibuat sekali. Setelah repository berhasil diambil, file `package.json` utama dari repository menggantikan manifest bootstrap. Untuk pemasangan berikutnya, proses Start memakai file repository tersebut.

### Perintah Egg

Jika Egg menyediakan kolom perintah instalasi dan perintah mulai, gunakan:

| Kolom | Perintah |
|---|---|
| Command Run | \`npm install --ignore-scripts --no-audit --no-fund\` |
| Command Start Bot | \`npm start\` |

Manifest utama menjalankan \`node index.js\`. Perintah langsung \`node index.js\` juga dapat digunakan pada Egg yang mendukung entrypoint tersebut.

### Jalankan pertama kali

1. Simpan variabel GitHub dan perintah Egg.
2. Buka Console, lalu tekan **Start**.
3. Tunggu sampai tahap pemasangan OpenClaw selesai.
4. Buka File Manager. Launcher akan menyediakan:
   - \`openclaw-ptero.json\` untuk domain dan jalur file.
   - \`ssl/origin-cert.pem\` untuk sertifikat PEM.
   - \`ssl/origin-key.pem\` untuk private key PEM.
   - \`external-storage.json\` untuk pengaturan cadangan eksternal opsional.
5. Isi domain, sertifikat, dan private key yang cocok.
6. Stop server, lalu Start kembali.

Jangan membagikan private key, token Gateway, kredensial channel, atau kredensial penyimpanan eksternal.

## Domain dan HTTPS

Launcher menggunakan modul HTTPS/HTTP bawaan Node.js. Nginx, tunnel, Cloudflare API, Git, curl, dan unzip tidak diperlukan oleh proxy internal.

### Pengaturan domain

File \`openclaw-ptero.json\`:

\`\`\`json
{
  "openclawVersion": "2026.12.13",
  "domain": "domain-anda.example",
  "publicUrl": "https://domain-anda.example",
  "runtimeDirectory": "auto",
  "stateDirectory": ".openclaw-data",
  "certificateFile": "ssl/origin-cert.pem",
  "privateKeyFile": "ssl/origin-key.pem"
}
\`\`\`

Ganti \`domain\` dan \`publicUrl\` dengan domain milikmu. \`publicUrl\` harus berupa origin HTTPS tanpa path, query, username, atau password.

### Pemeriksaan sertifikat

Setiap Start, launcher memeriksa:

- Format PEM sertifikat dan private key.
- Kecocokan pasangan public key.
- Nama domain pada sertifikat.
- Masa berlaku sertifikat.
- Kemampuan Node.js membuat konteks TLS.

Gunakan sertifikat yang dipercaya browser jika koneksi HTTPS dibuka langsung ke browser. Sertifikat self-signed dapat menampilkan peringatan keamanan.

### Aturan domain dan port

Atur DNS serta fitur penerusan domain/port pada penyedia hosting agar domain mengarah ke port alokasi server Pterodactyl. Launcher hanya memakai port alokasi yang diberikan Egg; port tidak ditebak.

Penerusan harus mempertahankan koneksi TLS sampai listener HTTPS di container. Jika penyedia hosting mengakhiri TLS lebih dahulu dan meneruskan HTTP biasa, mode proxy perlu disesuaikan dengan cara kerja penyedia tersebut.

Tidak ada Cloudflare Tunnel yang dibuat atau diwajibkan.

## Data dan cadangan

### Penyimpanan utama

Data aktif OpenClaw disimpan pada \`.openclaw-data/\`, termasuk konfigurasi Gateway, kredensial, sesi, database agen, dan ruang kerja. Token Gateway disimpan di file privat dengan izin terbatas.

Runtime paket OpenClaw berada di \`/tmp/openclaw-ptero-runtime\` dan dapat dipasang ulang saat direktori sementara dibersihkan. Data pengguna tidak ikut dihapus.

### Cadangan eksternal opsional

Secara bawaan, OpenClaw menggunakan penyimpanan server Pterodactyl. Jika ingin memiliki salinan data di luar panel, isi file \`external-storage.json\` dan aktifkan Cloudflare R2.

Fitur ini menggunakan perintah cadangan resmi OpenClaw. Isi cadangan dienkripsi sebelum dikirim ke bucket R2. Setelah pemeriksaan R2 berhasil, launcher mencoba membuat cadangan awal satu kali dan selanjutnya jadwal cadangan dikelola oleh Gateway.

**Batasan penting:** R2 menjadi lokasi cadangan/pemulihan, bukan disk aktif pengganti panel. Database SQLite dan data yang sedang digunakan tetap berada di penyimpanan lokal server. OpenClaw menyarankan database SQLite tetap di filesystem lokal karena filesystem jaringan dapat mengganggu koordinasi dan penguncian database.

Panduan pembuatan bucket, token R2, pengisian file, jadwal, dan pemulihan tersedia di [Panduan Cadangan Eksternal](docs/penyimpanan-eksternal.md).

## Kompatibilitas Egg

Tidak semua Egg memiliki urutan startup yang sama.

### A. Dapat digunakan dengan akses Client

- Egg mengambil repository sebelum menjalankan pemeriksaan \`package.json\`.
- Manifest root sudah tersedia sebelum \`npm start\` dijalankan.
- Egg menjalankan \`npm start\` atau \`node index.js\` setelah proses clone.
- Container menyediakan Node.js, npm, dan port alokasi.

### B. Memerlukan penyesuaian satu kali oleh pengelola hosting

- Startup Command mengarah ke entrypoint lain.
- Egg melakukan pemeriksaan \`package.json\` sebelum proses clone repository.
- Egg tidak meneruskan port alokasi dengan nama variabel yang dikenali.

Pengelola hosting dapat memasang [Universal Startup Loader](admin/README.md) ke image atau menyesuaikan template Startup Egg agar loader dijalankan sebelum pemeriksaan manifest. Pengguna Client tidak dapat memasang loader tersebut ke image bersama atau mengubah Startup Command yang dikunci provider.

### C. Tidak dapat diatasi dari repository Client saja

- Startup/preflight berhenti sebelum repository atau kode bootstrap tersedia.
- Provider tidak memberi jalur untuk menjalankan entrypoint.
- Container hanya-baca atau tidak dapat menulis direktori runtime/data.
- Node.js atau npm yang dibutuhkan tidak tersedia.
- Provider tidak meneruskan port eksternal ke alokasi server.

Repository tidak dapat menjalankan kode sebelum proses yang memanggilnya dimulai. Pada kondisi tersebut, provider harus menyediakan urutan startup yang sesuai.

## Pengujian dan status

Jalankan pengujian lokal:

\`\`\`bash
npm test
node --check index.js
\`\`\`

CI memeriksa kebijakan versi Node.js, helper variabel Egg, port alokasi, loader GitHub, validasi konfigurasi penyimpanan eksternal, dan pemeriksaan sintaks.

Pengujian integrasi yang tetap memerlukan Egg/provider nyata:

| Skenario | Status |
|---|---|
| Pengujian helper dan validasi konfigurasi | Otomatis melalui \`npm test\` |
| Pemeriksaan sintaks | Otomatis melalui CI |
| Urutan clone dan preflight Egg | Perlu diuji pada Egg provider |
| Clone repository privat | Perlu kredensial dan Egg nyata |
| Stop, Start, serta penghapusan direktori sementara | Perlu container Pterodactyl |
| Domain, sertifikat, dan port alokasi nyata | Perlu domain dan server uji |
| Uji bucket R2 | Perlu akun R2 dan kredensial pengguna |
| Pemulihan cadangan di server baru | Perlu uji pemulihan terpisah |

Skenario yang membutuhkan hosting nyata tidak dinyatakan lulus hanya berdasarkan pengujian GitHub Actions.

## Pemecahan masalah

**\`package.json\` tidak ditemukan sebelum Start**  
Egg melakukan pemeriksaan sebelum repository di-clone. Pengelola hosting perlu menyesuaikan urutan startup. File dalam repository tidak dapat membuat dirinya tersedia sebelum proses clone dimulai.

**Versi Node.js tidak didukung**  
Gunakan Node.js 24.16+ pada jalur 24.x atau 26.1+ pada jalur 26.x.

**npm tidak ditemukan**  
Image Egg harus menyediakan npm pada \`PATH\`.

**Port alokasi tidak ditemukan**  
Egg perlu meneruskan port alokasi sebagai \`SERVER_PORT\` atau alias yang didukung.

**Sertifikat belum diisi**  
Isi kedua file PEM, pastikan pasangan sertifikat dan private key cocok, kemudian Stop dan Start server.

**Cadangan R2 gagal**  
Periksa Account ID, bucket, token Object Read & Write, kata sandi enkripsi, dan koneksi R2. Jangan menghapus objek penanda lokasi. Lihat [panduan cadangan eksternal](docs/penyimpanan-eksternal.md).

## Referensi resmi

- [Repository OpenClaw](https://github.com/openclaw/openclaw)
- [Persyaratan instalasi OpenClaw](https://docs.openclaw.ai/install)
- [Keamanan Gateway](https://docs.openclaw.ai/gateway/security/network-exposure)
- [Konfigurasi Gateway](https://docs.openclaw.ai/gateway/config-gateway)
- [Pencadangan OpenClaw](https://docs.openclaw.ai/cli/backup)
- [Lokasi penyimpanan OpenClaw](https://docs.openclaw.ai/concepts/storage-locations)
- [Plugin Cloudflare R2](https://docs.openclaw.ai/plugins/cloudflare)

---

<div align="center">
  <sub>Wrapper komunitas untuk penerapan. OpenClaw merupakan proyek terpisah dan memiliki lisensi serta merek dagangnya sendiri.</sub>
</div>
