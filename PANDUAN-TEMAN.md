# Pasang Designer Todo milikmu sendiri

Designer Todo adalah to-do list untuk desainer. Board, kalender, dan log harian ada di satu aplikasi. Jadwal kerja dan deadline otomatis masuk ke **Google Calendar**, dan semua data tersimpan di **Google Sheets** milikmu sendiri.

Kamu akan punya aplikasi pribadi dengan alamat sendiri (misalnya `nama-kamu-todo.vercel.app`). Datamu hanya bisa diakses oleh akun Google dan Vercel milikmu. Semua layanan yang dipakai **gratis**.

⏱ Sekitar 15 menit · Yang dibutuhkan: akun Google, akun GitHub, dan akun Vercel (login Vercel bisa memakai GitHub)
📦 Kode: https://github.com/nwmnwd/todo-list

---

## 1. Google Cloud: buat "akun robot" untuk aplikasi (±8 menit)

1. Buka **https://console.cloud.google.com/projectcreate**, beri nama project (misalnya `designer-todo`), lalu klik **Create**. Pastikan project ini yang terpilih di kiri atas.
   - Kalau muncul banner *"free trial / make a payment"*, **abaikan saja**. Aplikasi ini tidak butuh billing.
2. Aktifkan 2 API. Buka masing-masing link, lalu klik **Enable**:
   - https://console.cloud.google.com/apis/library/sheets.googleapis.com
   - https://console.cloud.google.com/apis/library/calendar-json.googleapis.com
3. Buat service account:
   - Buka **https://console.cloud.google.com/iam-admin/serviceaccounts**, lalu klik **+ Create service account**.
   - Isi nama (misalnya `designer-todo`), klik **Create and continue**, lewati bagian *roles*, lalu klik **Done**.
4. Buat kunci:
   - Klik service account tadi, buka tab **Keys → Add key → Create new key → JSON → Create**. Sebuah file `.json` akan terunduh.
   - **Rahasiakan file ini.** Jangan dibagikan ke orang lain dan jangan diunggah ke GitHub.
5. Buka file JSON itu dengan Notes atau TextEdit, lalu catat dua nilai:
   - `client_email`, misalnya `designer-todo@nama-project.iam.gserviceaccount.com`
   - `private_key`, yaitu teks panjang yang diawali `-----BEGIN PRIVATE KEY-----`. Salin **seluruh isinya di antara tanda kutip**, termasuk tulisan `\n`.

## 2. Spreadsheet & kalender (±3 menit)

1. **Spreadsheet:**
   - Buka **https://sheets.new** dan beri nama bebas, misalnya "Designer Todo".
   - Klik **Share**, tempel `client_email`, pilih **Editor**, hilangkan centang *Notify people*, lalu klik **Share**.
   - Catat **ID spreadsheet**, yaitu bagian link di antara `/d/` dan `/edit`.
   - Isi spreadsheet tidak perlu diubah. Sheet Tasks, Logs, dan Clients akan dibuat otomatis.
2. **Kalender:**
   - Di **calendar.google.com**, klik **+** di samping *Other calendars*, pilih **Create new calendar**, beri nama "Design Work", lalu klik **Create calendar**.
   - Buka **Settings** kalender itu. Di bagian **Share with specific people**, tambahkan `client_email` dengan izin **Make changes and see all event details**.
   - Di bagian **Integrate calendar**, catat **Calendar ID**, misalnya `xxxx@group.calendar.google.com`.

## 3. Buat kode akses

Kode akses berfungsi seperti password aplikasimu. Buat sendiri, minimal 20 karakter acak. Paling mudah, pakai generator password di browser atau password manager.

## 4. Deploy ke Vercel (±3 menit)

1. Buka **https://github.com/nwmnwd/todo-list**, lalu klik **Fork → Create fork**. Ini menyalin kode ke akun GitHub-mu.
2. Buka **https://vercel.com/new** (login dengan GitHub), cari repository hasil fork tadi, lalu klik **Import**.
3. Buka bagian **Environment Variables**, lalu tambahkan 5 isian berikut:

   | Kolom | Isi |
   |---|---|
   | `API_KEY` | kode akses dari langkah 3 |
   | `GOOGLE_CLIENT_EMAIL` | `client_email` dari file JSON |
   | `GOOGLE_PRIVATE_KEY` | `private_key` dari file JSON (seluruhnya, termasuk `\n`) |
   | `SHEET_ID` | ID spreadsheet |
   | `CAL_ID` | Calendar ID "Design Work" |

4. Klik **Deploy**. Setelah selesai, buka alamat aplikasinya, lalu masukkan **kode akses** dari langkah 3.

Kalau zona waktumu bukan WITA, tambahkan Environment Variable `TIMEZONE` di Vercel → Settings → Environment Variables, misalnya `Asia/Jakarta`, lalu deploy ulang.

## Pakai di HP
Buka alamat aplikasi di browser HP, pilih **Share → Add to Home Screen**, lalu masukkan kode akses sekali lagi.

## Kalau ada masalah
| Pesan | Penyebab |
|---|---|
| *Kode akses salah* | Kode yang dimasukkan berbeda dengan `API_KEY` di Vercel |
| *… API has not been used in project …* | API di langkah 1.2 belum di-Enable, atau baru saja di-Enable (tunggu 2 menit) |
| *The caller does not have permission* / *Not Found* | Spreadsheet atau kalender belum di-share ke `client_email`, atau ID-nya salah |
| *Login service account gagal* | `GOOGLE_PRIVATE_KEY` tidak tersalin lengkap |

## Memperbarui aplikasi
Kalau ada versi baru, buka repository hasil fork-mu di GitHub, lalu klik **Sync fork → Update branch**. Vercel akan otomatis men-deploy ulang dalam sekitar 1 menit. Pengaturan dan datamu tetap aman.
