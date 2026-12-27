# AbsenApp Portable (Python + SQLite)

Versi ringan, portabel, dan **zero-dependency** (hanya memakai library bawaan Python & SQLite) dari aplikasi absensi dan penggajian karyawan. Tidak memerlukan Laragon, Apache, MySQL, atau Node.js.

## Keunggulan Utama
- **100% Portabel**: Seluruh data tersimpan dalam satu file `data/absen.db` (mode WAL + Foreign Keys). Cukup salin folder `absen_portable/` ke komputer lain atau flashdisk.
- **Zero-Dependency**: Berjalan langsung dengan Python 3 standar (`http.server` + `sqlite3`) dan antarmuka web modern tanpa CDN (bisa dipakai 100% offline).
- **Siap Multi-Perangkat (HP & PC)**: Saat dijalankan, server menampilkan alamat IP LAN (misal `http://192.168.1.10:8080`) yang bisa langsung dibuka dari browser HP dalam satu jaringan Wi-Fi.
- **Desain Responsif & Mobile-First**: Sidebar di desktop, Bottom Navigation Bar + Card View di HP, dukungan tema Terang/Gelap, serta cetak A4 / Save to PDF & ekspor CSV untuk Excel.
- **Keamanan & Keandalan Data**:
  - Autentikasi sesi menggunakan **Signed HttpOnly Cookie** dan hash `scrypt` (tanpa menyimpan password di `localStorage`).
  - Role-based access control (`admin` & `user`) dicek langsung di server.
  - Backup & Restore memakai **SQLite Online Backup API** (aman saat server berjalan, otomatis membuat cadangan `pre_restore` / `pre_reset`).
  - Tersedia fitur impor langsung dari file `.sql` MySQL/Laragon lama melalui UI maupun CLI.

## Cara Menjalankan
1. **Windows (Klik Ganda)**: Jalankan [jalankan.bat](jalankan.bat). Browser akan otomatis terbuka ke `http://localhost:8080`.
2. **Terminal / CLI**:
   ```bash
   cd absen_portable
   python app.py
   ```
   Opsi tambahan:
   - `python app.py --port 9000` (ganti port)
   - `python app.py --no-browser` (jangan buka browser otomatis)

## Akun Bawaan (Saat Database Baru Dibuat)
- **Email**: `admin@admin.com`
- **Password**: `admin123`
*(Segera ubah password melalui menu **Manajemen User** setelah login pertama).*

## Migrasi Data Lama (.sql MySQL / phpMyAdmin)
Anda dapat memindahkan data dari `app-absen.sql` atau file backup di `backup_files/` dengan dua cara:
1. **Lewat Aplikasi Web**: Login sebagai Admin → buka menu **Backup & Restore** → gunakan panel **Impor Data MySQL (.sql)**.
2. **Lewat Terminal**:
   ```bash
   python migrate_mysql_sql.py ../app-absen.sql
   ```
   Tambahkan `--replace` jika ingin mengganti seluruh data saat ini.

## Update Aplikasi via GitHub (Admin)
UI **Update Aplikasi** dirancang ringkas dan **hanya memakai channel Release (Publik)**, tanpa form pengaturan repo/parameter di browser agar tidak dapat diubah-ubah oleh pengguna.

Seluruh konfigurasi server & update dikunci pada file `.env` (atau environment variable OS/`systemd`):
1. Salin [`.env.example`](.env.example) menjadi `.env` jika ingin menyesuaikan konfigurasi (`HOST`, `PORT`, `UPDATE_RELEASE_REPO`, `UPDATE_CACHE_TTL`, `UPDATE_GITHUB_TOKEN`).
2. File `.env` otomatis diabaikan Git (`.gitignore`) dan **tidak akan tertimpa** saat update berlangsung.

Setiap update otomatis membuat backup SQLite `pre_update` serta **tidak menimpa** folder `data/`, `backups/`, maupun `.env`.

### Cara Push Kode ke Kedua Repo GitHub
Cara paling mudah adalah menjalankan [push_github.bat](push_github.bat). Perbedaan isi kedua repo:
- **Repo `master` (Privat)**: Menyimpan seluruh file kode dan alat bantu proyek (`push_github.bat`, `publish_release.py`, `migrate_mysql_sql.py`, `.gitignore`, dst.), tetap mengecualikan `data/` dan `backups/`.
- **Repo `release` (Publik)**: Otomatis disaring lewat `publish_release.py` agar hanya berisi file produksi yang bersih (`app.py`, `VERSION`, `README.md`, `jalankan.bat`, `server/`, dan `static/`).

Jika ingin menjalankan manual lewat terminal:
```bash
cd absen_portable
git add .
git commit -m "Release v2.0.1"

# 1. Push lengkap ke repo Master (Privat)
git push -u master main

# 2. Push versi produksi ramping ke repo Release (Publik) + Tag Release
python publish_release.py --message "Release v2.0.1" --tag v2.0.1
```

## Opsi Build Menjadi Single `.exe` (Opsional)
Jika ingin menjalankan di komputer Windows yang belum terinstal Python, Anda bisa membungkusnya dengan PyInstaller:
```bash
pip install pyinstaller
pyinstaller --onefile --add-data "static;static" --name AbsenApp app.py
```

## Aplikasi Android (APK) & Auto-Update
Proyek Android native (Kotlin + WebView Material 3) tersedia di folder `android/` dengan fitur:
- **Pengaturan Server Fleksibel**: Masukkan alamat server AbsenApp (IP LAN Wi-Fi seperti `http://192.168.1.10:8080` atau domain VPS), lengkap dengan tombol **Tes Koneksi** dan riwayat server.
- **Dukungan Penuh Web App**: Sesi login persisten, cetak slip/rekap ke PDF (`PrintManager`), ekspor CSV & unduh backup `.db`, serta upload file restore `.db`/`.sql`.
- **Auto-Update In-App**: Otomatis memeriksa rilis APK terbaru dari **GitHub Releases** (`antounba/absen_portable_release`) dengan fallback ke server lokal (`/api/apk/latest`), mengunduh dengan progress bar, dan langsung membuka installer Android (`FileProvider`).
- **Tombol Unduh di Web App**: Admin & pengguna dapat mengunduh APK langsung dari menu **Update Aplikasi** maupun drawer mobile (`/api/apk/download`).

### Build & Rilis Update APK Lokal
1. Siapkan keystore signing (cukup sekali, file `.jks` dan `keystore.properties` otomatis diabaikan Git):
   ```bash
   python build_apk.py --init-keystore
   ```
2. Build APK (mengikuti file `VERSION`, atau naikkan versi patch otomatis dengan `--bump`):
   ```bash
   python build_apk.py
   # atau naikkan versi & langsung publikasikan ke GitHub Releases:
   python build_apk.py --bump --notes "Perbaikan tampilan & performa" --publish-release
   ```
   Di Windows, cukup klik ganda [build_apk.bat](build_apk.bat). Hasil build otomatis disalin ke `dist/AbsenApp-v<VERSI>.apk` dan `apk/AbsenApp-v<VERSI>.apk` (siap diunduh lewat LAN).

### Rilis Otomatis via GitHub Actions
Workflow [`.github/workflows/build-apk.yml`](.github/workflows/build-apk.yml) dapat dijalankan manual (*workflow_dispatch*) atau otomatis saat push tag `v*`. Agar APK hasil build GitHub Actions memakai kunci signing yang sama (sehingga update di HP bisa langsung menimpa tanpa uninstall), tambahkan Repository Secrets berikut:
- `ANDROID_KEYSTORE_BASE64`: isi base64 dari `android/absenapp-release.jks`
- `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
- `RELEASE_REPO_TOKEN`: GitHub PAT dengan akses `contents: write` ke repo publik `antounba/absen_portable_release`.

