# Designer Todo

Todo list dan log harian pribadi untuk pekerjaan desain, tersambung ke Google Calendar.

- **Tampilan**: `public/index.html`, di-hosting di **Vercel**.
- **API**: `api/index.js`, fungsi serverless di Vercel. API membaca dan menulis **Google Sheets** serta **Google Calendar** memakai *service account*, tanpa library tambahan.
- **Data** tetap di Google Sheets dan Google Calendar milik Anda.

```
Browser ──POST /api + kode akses──▶ Vercel (api/index.js) ──service account──▶ Google Sheets + Google Calendar
```

## Fitur
- **Board / List**: status Brief → Proses → Review Klien → Revisi → Selesai, drag & drop, filter per klien, dan pencarian.
- **Kalender**: mode Minggu (grid jam) dan Bulan. Meeting dari kalender utama ikut tampil kalau `MEETING_CAL_ID` diisi.
- **Jadwal kerja**: tugas yang punya tanggal + jam menjadi event di kalender **"Design Work"**. Tugas baru otomatis diisi tanggal hari ini dan jam berikutnya.
- **Deadline**: menjadi acara seharian "⚑ Deadline: …" di kalender yang sama.
- **Log Harian**: per tanggal dan per klien.
- **Cepat**: data terakhir disimpan di browser dan langsung tampil saat dibuka. Simpan dan hapus langsung tampil di layar, lalu sinkron ke server dalam sekitar 1–1,5 detik.

## Struktur
```
public/index.html   tampilan
api/index.js        API (Vercel Serverless Function)
vercel.json         pengaturan Vercel (folder public/ + api/)
apps-script/        versi lama berbasis Apps Script — tidak dipakai lagi
```

## Setup (sekali)
1. **Google Cloud** (project service account): aktifkan **Google Sheets API** dan **Google Calendar API**.
2. Buat **service account**, lalu unduh kuncinya dalam format JSON. **Jangan** simpan file ini di folder project.
3. **Share** ke email service account:
   - Spreadsheet "Designer Todo — Data" sebagai **Editor**
   - Kalender "Design Work" dengan izin **Make changes and see all event details**
   - *(Opsional)* kalender utama dengan izin **See all event details**, supaya meeting tampil di aplikasi
4. **Vercel → Settings → Environment Variables** (Production):

   | Nama | Isi |
   |---|---|
   | `API_KEY` | kode akses aplikasi (string acak) |
   | `GOOGLE_CLIENT_EMAIL` | `client_email` dari file JSON |
   | `GOOGLE_PRIVATE_KEY` | `private_key` dari file JSON |
   | `SHEET_ID` | ID spreadsheet (bagian URL di antara `/d/` dan `/edit`) |
   | `CAL_ID` | Calendar ID "Design Work" (Settings → Integrate calendar) |
   | `MEETING_CAL_ID` | *(opsional)* Calendar ID kalender utama, biasanya alamat Gmail |
   | `TIMEZONE` | *(opsional)* default `Asia/Makassar` |

5. Deploy: `npx vercel --prod`. Buka alamat Vercel, lalu masukkan **kode akses** (`API_KEY`) sekali di setiap perangkat.

## Ingin memakainya sendiri?
Ikuti **[PANDUAN-TEMAN.md](PANDUAN-TEMAN.md)**. Kamu akan punya aplikasi pribadi lengkap dengan Google Cloud, Vercel, Sheets, dan Calendar milikmu sendiri, dalam sekitar 15 menit dan gratis.

## Menambah pengguna di aplikasi yang sama (opsional)
Cara lain kalau teman tidak ingin men-deploy sendiri. Setiap pengguna memakai alamat aplikasi yang sama, tapi punya **kode akses**, **spreadsheet**, dan **kalender** sendiri. Data tiap pengguna tidak saling terlihat di aplikasi.

1. Teman membuat **Google Spreadsheet kosong** (nama bebas), lalu share ke email service account sebagai **Editor**. Sheet Tasks, Logs, dan Clients dibuat otomatis saat pertama dipakai.
2. Teman membuat **kalender baru** di Google Calendar (misalnya "Design Work"), lalu share ke email service account dengan izin **Make changes and see all event details**.
3. Teman mengirim **ID spreadsheet** dan **Calendar ID**.
4. Pemilik menambahkan teman ke Environment Variable **`USERS`** di Vercel (format JSON), lalu deploy ulang:
   ```json
   {
     "kode-akses-acak-budi": { "name": "Budi", "sheetId": "ID_SPREADSHEET_BUDI", "calId": "xxx@group.calendar.google.com" }
   }
   ```
5. Teman membuka alamat aplikasi dan memasukkan kodenya.

Untuk menghapus akses seorang teman, hapus entrinya dari `USERS`, lalu deploy ulang.

> Catatan: karena service account dimiliki pemilik, secara teknis pemilik bisa mengakses data teman. Kalau teman butuh privasi penuh, ia sebaiknya men-deploy salinannya sendiri.

## Mengubah kode
Edit `public/index.html` atau `api/index.js`, lalu jalankan `npx vercel --prod`. Kalau Environment Variables diubah, deploy ulang supaya perubahannya terpakai.

## Struktur data (Google Sheets)
- **Tasks**: id, title, client, type, status, priority, deadline, link, notes, date, start, end, eventId, createdAt, doneAt, deadlineEventId
- **Logs**: date, done, blockers, tomorrow, updatedAt, client (kosong = log umum)
- **Clients**: name, createdAt

## Keamanan
- Kunci service account hanya tersimpan di Environment Variables Vercel, tidak pernah dikirim ke browser.
- Browser hanya menyimpan kode akses (`API_KEY`) di perangkat masing-masing. Untuk mengganti kode, ubah `API_KEY` di Vercel, deploy ulang, lalu masukkan kode baru di setiap perangkat.
- Service account hanya bisa mengakses spreadsheet dan kalender yang Anda share kepadanya.
