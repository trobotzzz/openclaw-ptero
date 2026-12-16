# Penyimpanan Cadangan Eksternal

Fitur ini bersifat opsional. Tanpa konfigurasi, OpenClaw tetap memakai penyimpanan server Pterodactyl. Jika diaktifkan, OpenClaw membuat cadangan terenkripsi ke Cloudflare R2 secara terjadwal.

> **Penting:** R2 digunakan sebagai lokasi cadangan di luar panel, bukan sebagai pengganti disk aktif. Database SQLite dan data kerja OpenClaw tetap berada di penyimpanan lokal server. Cara ini menghindari risiko penguncian dan konsistensi database pada filesystem jaringan. Cadangan dapat dipulihkan ke instalasi baru.

## 1. Siapkan Cloudflare R2

1. Masuk ke Dasbor Cloudflare.
2. Buka **R2 Object Storage**, lalu buat bucket privat. Contoh: \`openclaw-backup\`.
3. Salin **Account ID** dari halaman detail R2.
4. Buat token R2 dengan izin **Object Read & Write** dan batasi aksesnya hanya ke bucket yang dibuat.
5. Salin **Access Key ID** dan **Secret Access Key**. Secret Access Key hanya ditampilkan saat pembuatan token.
6. Buat kata sandi enkripsi khusus. Minimal 16 karakter; jangan samakan dengan kata sandi akun Cloudflare.

Jangan gunakan bucket publik. Batasi token hanya untuk bucket cadangan ini.

## 2. Isi file konfigurasi

Buka File Manager Pterodactyl, lalu edit \`external-storage.json\` di direktori utama server.

Contoh:

\`\`\`json
{
  "enabled": true,
  "provider": "cloudflare-r2",
  "accountId": "ISI_ACCOUNT_ID_32_KARAKTER",
  "bucket": "openclaw-backup",
  "prefix": "cadangan-server-saya",
  "jurisdiction": "",
  "accessKeyId": "ISI_ACCESS_KEY_ID",
  "secretAccessKey": "ISI_SECRET_ACCESS_KEY",
  "encryptionPassphrase": "BUAT_KATA_SANDI_ENKRIPSI_MINIMAL_16_KARAKTER",
  "backupInterval": "24h",
  "keepDaily": 7,
  "keepWeekly": 4,
  "keepMonthly": 12
}
\`\`\`

Ganti semua nilai contoh dengan data milikmu. Jangan mengunggah file yang sudah berisi kredensial ke GitHub atau membagikannya kepada orang lain.

### Arti pengaturan

| Kolom | Keterangan |
|---|---|
| \`enabled\` | \`true\` untuk mengaktifkan cadangan R2; \`false\` untuk menonaktifkannya. |
| \`provider\` | Biarkan \`cloudflare-r2\`. |
| \`accountId\` | Account ID Cloudflare, tepat 32 karakter heksadesimal. |
| \`bucket\` | Nama bucket R2 yang sudah dibuat. |
| \`prefix\` | Folder/prefix khusus agar beberapa server tidak memakai lokasi yang sama. |
| \`jurisdiction\` | Kosong untuk lokasi standar; isi \`eu\` atau \`fedramp\` hanya jika bucket dibuat pada wilayah tersebut. |
| \`accessKeyId\` | Access Key ID R2. |
| \`secretAccessKey\` | Secret Access Key R2. |
| \`encryptionPassphrase\` | Kata sandi untuk mengenkripsi isi cadangan sebelum dikirim ke R2. |
| \`backupInterval\` | Jarak antar-cadangan, contoh \`24h\`, \`12h\`, atau \`7d\`. Minimal 1 jam. |
| \`keepDaily\` | Jumlah cadangan harian yang disimpan. |
| \`keepWeekly\` | Jumlah cadangan mingguan yang disimpan. |
| \`keepMonthly\` | Jumlah cadangan bulanan yang disimpan. |

## 3. Jalankan konfigurasi

1. Simpan file.
2. Buka Console.
3. Stop server jika sedang berjalan, lalu tekan **Start**.
4. Perhatikan log. Launcher akan memeriksa konfigurasi, menyimpan kredensial di direktori privat, menguji akses R2, lalu mendaftarkan jadwal cadangan pada Gateway.
5. Setelah berhasil, nilai rahasia pada \`external-storage.json\` akan dikosongkan otomatis. Kredensial disimpan di \`.openclaw-data/private/\` dengan izin file terbatas.

Jadwal bawaan adalah satu kali setiap 24 jam, dengan retensi 7 harian, 4 mingguan, dan 12 bulanan. Pengaturan ini dapat diubah melalui file yang sama.

## 4. Menonaktifkan atau mengganti kredensial

Untuk menonaktifkan, ubah:

\`\`\`json
"enabled": false
\`\`\`

Simpan, lalu Stop dan Start server. Jadwal cadangan terkelola akan dinonaktifkan. Cadangan lama di R2 tidak otomatis dihapus.

Untuk mengganti kredensial, isi kembali kolom \`accessKeyId\`, \`secretAccessKey\`, dan/atau \`encryptionPassphrase\`, lalu Start ulang. Nilai baru akan disimpan privat dan dikosongkan lagi dari file utama.

## 5. Memulihkan cadangan

Cadangan memuat data status OpenClaw, konfigurasi, kredensial channel/penyedia, sesi, database agen, dan ruang kerja yang terdeteksi. Isi cadangan dienkripsi sebelum diunggah.

Simpan tiga hal di tempat aman di luar server:
- Account ID, nama bucket, dan prefix R2.
- Access Key ID serta Secret Access Key yang masih memiliki izin baca.
- Kata sandi enkripsi yang sama persis dengan saat cadangan dibuat.

Tanpa kata sandi enkripsi, isi cadangan tidak dapat dibaca. Untuk pemulihan, instal OpenClaw pada server tujuan, masukkan konfigurasi R2 dan rahasia yang sama, lalu ikuti prosedur pemulihan OpenClaw. Jangan menghapus bucket atau objek penanda lokasi.

## Batasan dan keamanan

- Fitur ini adalah **cadangan/pemulihan eksternal**, bukan penambahan kapasitas disk aktif Pterodactyl. Data yang sedang dipakai tetap berada di disk panel.
- Fitur ini hanya mendukung Cloudflare R2 pada versi wrapper ini. Penyedia lain belum dikonfigurasi.
- Cadangan mencakup informasi sensitif. Gunakan bucket privat, token dengan cakupan minimum, serta kata sandi enkripsi yang kuat.
- Kehilangan kata sandi enkripsi dapat membuat cadangan tidak bisa dipulihkan.
- Kegagalan sementara jaringan atau R2 dapat membuat satu jadwal cadangan gagal. Periksa log dan status cadangan sebelum menganggap data sudah terlindungi.
- Jangan menghapus objek penanda lokasi atau mengganti prefix pada bucket yang sudah berisi cadangan.
