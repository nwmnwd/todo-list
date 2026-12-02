# Designer Todo

Todo list dan log harian untuk desainer — Board, Kalender, dan Log Harian dalam satu aplikasi, dengan jadwal kerja & deadline yang otomatis masuk ke **Google Calendar**.

Datanya **terenkripsi ujung-ke-ujung (E2EE)**: isi tugas dikunci di browser dengan master password tiap pengguna, jadi bahkan pemilik server pun hanya melihat teks acak.

**Live:** https://todo-list-eight-chi-70.vercel.app

```
Browser (Vercel, static)  ──E2EE──▶  Supabase (Postgres + Auth, RLS)
         └── per pengguna ──OAuth──▶  Google Calendar (kalender "Design Work")
```

## Fitur
- **Board / List**: status Brief → Proses → Review Klien → Revisi → Selesai, drag & drop, filter per klien, pencarian.
- **Subtask** per tugas yang bisa dicentang satu per satu (dari panel edit atau langsung dari kartu), dengan progres.
- **Banyak link** per tugas dengan label otomatis (Figma, Google Docs/Sheets/Drive, Notion, …).
- **Kalender**: mode Minggu (grid jam) dan Bulan.
- **Jadwal kerja & deadline → Google Calendar** (opsional, per pengguna, dari browser).
- **Log Harian** per tanggal dan per klien.
- **Enkripsi ujung-ke-ujung**: hanya pemegang master password yang bisa membaca datanya.

## Arsitektur
- **Frontend** `public/index.html` — satu halaman statis di Vercel. Memakai supabase-js (dari CDN) langsung dari browser; tidak ada server perantara.
- **Database** Supabase Postgres. Tabel tunggal `items` (lihat `supabase/schema.sql`), semua isi tersimpan sebagai `cipher` (AES-256-GCM). RLS membatasi tiap pengguna hanya ke barisnya sendiri.
- **Auth** Supabase Auth (email + password). Master password menurunkan: (a) password login, (b) kunci enkripsi yang tak pernah keluar dari browser.
- **Google Calendar** dibuat dari browser tiap pengguna lewat Google Identity Services (OAuth), bukan dari server.
- **Cache lokal + sinkron delta**: baris terenkripsi disimpan juga di IndexedDB browser, sehingga aplikasi tampil seketika saat dibuka; lalu hanya baris yang berubah sejak sinkron terakhir (`updated_at`, termasuk tanda hapus `deleted`) yang diambil. Perubahan langsung dari perangkat lain masuk lewat Supabase Realtime. Cache tetap terenkripsi dan dihapus saat logout.
- **Aman dari race condition**: setiap perubahan dikirim sebagai operasi kecil (mis. "subtask X selesai", "status = Proses") lewat antrean per baris, dan disimpan dengan syarat versi (`update … where version = N`). Bila perangkat lain menyimpan duluan, aplikasi mengambil versi terbaru lalu menerapkan ulang operasinya — perubahan dari dua perangkat tidak saling menimpa. Data masuk hanya dipakai bila versinya lebih baru; hapus selalu menang; event Google Calendar memakai ID deterministik sehingga tak bisa ganda.

```
public/index.html     seluruh aplikasi (frontend)
supabase/schema.sql   skema tabel + RLS
vercel.json           Vercel menyajikan folder public/
```

## Setup (untuk pemilik deployment)
1. **Supabase**: buat project, jalankan `supabase/schema.sql` di SQL Editor, lalu matikan **Confirm email** di Authentication. Salin **Project URL** dan **publishable key** ke `SB_URL`/`SB_KEY` di `public/index.html`.
2. **Google Calendar (opsional)**: di Google Cloud, aktifkan Google Calendar API, atur OAuth consent screen (External, mode Testing + daftar test user), buat **OAuth Client ID** tipe Web dengan Authorized JavaScript origin = URL Vercel, lalu isi `GOOGLE_CLIENT_ID` di `public/index.html`.
3. **Deploy**: `npx vercel --prod`.

Nilai `SB_URL`, `SB_KEY`, dan `GOOGLE_CLIENT_ID` semuanya **publik/aman** diletakkan di frontend — keamanan data dijaga oleh enkripsi, RLS, dan login.

## Memakai aplikasinya
Buka alamat Vercel, lalu **Daftar akun** dengan email + master password.

⚠️ **Master password tidak bisa dipulihkan.** Kalau lupa, data (yang ada di database) hilang permanen — ini konsekuensi dari enkripsi ujung-ke-ujung. Jadwal yang sudah masuk Google Calendar tetap ada sebagai cadangan.

Untuk mengajak orang lain, lihat [PANDUAN-TEMAN.md](PANDUAN-TEMAN.md).

## Mengubah kode
Edit `public/index.html`, lalu `npx vercel --prod`.
