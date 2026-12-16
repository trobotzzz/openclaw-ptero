# Loader Awal Universal (Khusus Pengelola Hosting)

Dokumen ini ditujukan kepada pengelola hosting Pterodactyl. Pengguna Client tidak perlu memasang loader ini sendiri.

## Fungsi

Loader dijalankan sebelum entrypoint aplikasi. Loader akan:

1. Membaca empat variabel GitHub dan mencari cabang bawaan jika kolom cabang dikosongkan.
2. Mengutamakan clone dangkal melalui Git.
3. Beralih ke GitHub Archive API jika Git tidak tersedia.
4. Memastikan repository memiliki \`package.json\` dan \`index.js\` di direktori utama.
5. Memasang kode dari direktori staging dan mempertahankan konfigurasi pengguna, sertifikat SSL, file \`external-storage.json\`, serta data OpenClaw.
6. Menjalankan launcher di proses utama dan meneruskan sinyal Stop.

Loader baru dapat mengambil repository setelah proses loader dimulai. Karena itu, loader ini tidak dapat memperbaiki Startup Command yang gagal sebelum loader dipanggil.

## Pemasangan satu kali oleh pengelola hosting

1. Simpan \`universal-startup-loader.js\` di dalam image container pada lokasi yang dapat dibaca, misalnya \`/opt/pterodactyl/universal-startup-loader.js\`. Lokasi ini hanya contoh.
2. Pastikan image menyediakan Node.js 22 atau lebih baru untuk menjalankan loader. Launcher OpenClaw tetap memerlukan Node.js 24.16+ pada jalur 24.x atau 26.1+ pada jalur 26.x.
3. Atur template Startup Egg agar menjalankan loader setelah direktori \`/home/container\` tersedia:

   \`\`\`sh
   node /opt/pterodactyl/universal-startup-loader.js
   \`\`\`

4. Pastikan tidak ada perintah \`npm start\`, \`node index.js\`, atau pemeriksaan \`package.json\` yang berjalan sebelum loader. Jika Egg melakukan pemeriksaan awal, pindahkan pemeriksaan tersebut setelah loader atau gunakan template Egg yang memanggil loader lebih dahulu.
5. Pastikan empat variabel Git tersedia di lingkungan container.
6. Pastikan port alokasi diteruskan sebagai \`SERVER_PORT\` atau alias yang dikenali launcher.

Setelah pengaturan satu kali tersebut, pengguna biasa cukup mengisi variabel Git dan menekan Start.

## Variabel pengguna

| Variabel | Contoh |
|---|---|
| Git Repo Address | \`https://github.com/trobotzzz/openclaw-ptero\` |
| Install Branch | \`main\` atau kosong untuk cabang bawaan |
| Git Username | Kosong untuk repository publik |
| Git Access Token | Kosong untuk repository publik |

Untuk repository privat, gunakan token baca-saja dengan izin membaca isi repository. Loader mengirim token melalui Git askpass atau GitHub API. Token tidak dimasukkan ke URL clone dan tidak sengaja ditulis ke log atau konfigurasi Git. Proses dengan hak istimewa di host tetap dapat membaca lingkungan proses container.

## Batas kompatibilitas

Loader ini tidak dapat melewati:

- Startup Command yang tidak pernah memanggil loader.
- Pemeriksaan Egg yang gagal sebelum loader dijalankan.
- Container yang hanya-baca atau tidak mengizinkan Node.js berjalan.
- Image yang tidak memiliki Node.js 22+ untuk loader atau runtime OpenClaw yang memenuhi syarat.
- Kebijakan jaringan yang memblokir GitHub API dan arsip GitHub.

Pengguna Client tidak dapat memasang loader ke image bersama atau mengubah Startup Command yang dikunci oleh provider.

## Catatan operasional

- Unduhan dilakukan di direktori sementara dan diperiksa sebelum dipasang.
- Ekstraksi menolak jalur absolut dan traversal, melewati symlink/perangkat khusus, serta membatasi ukuran dan jumlah file.
- Kode lama tidak dihapus sebelum unduhan dan pemeriksaan kode baru berhasil.
- \`openclaw-ptero.json\`, \`external-storage.json\`, file sertifikat, dan data persisten pengguna dipertahankan.
- Jika clone Git gagal, loader mencoba GitHub Archive.
- Runtime OpenClaw dan data persisten disimpan terpisah dari source repository.

## Status pengujian

Pengujian unit mencakup helper loader dan pemeriksaan kompatibilitas. Urutan startup Egg, pemasangan container, autentikasi repository privat, serta akses jaringan harus diuji pada image dan Egg milik provider.
