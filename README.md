# Designer Todo

Todo list untuk desainer — Board, List, Kalender, Jadwal, dan tugas rutin dalam satu aplikasi, dengan jadwal kerja & deadline yang otomatis masuk ke **Google Calendar**.

Datanya **terenkripsi ujung-ke-ujung (E2EE)**: isi tugas dikunci di browser dengan master password tiap pengguna, jadi bahkan pemilik server pun hanya melihat teks acak.

**Live:** https://todo-list-eight-chi-70.vercel.app

```
Browser (Vercel, static)  ──E2EE──▶  Supabase (Postgres + Auth, RLS)
         └── per pengguna ──OAuth──▶  Google Calendar (kalender "Design Work")
```

## Fitur
- **Board / List**: status To Do → Proses → Review Klien → Revisi → Selesai, drag & drop, filter per klien, pencarian.
- **Periode bulanan** di Board & List (pemilih ‹ Bulan ›): tugas Selesai masuk bulan tanggal diselesaikan; tugas yang belum selesai tetap di bulannya (bulan dibuat, atau bulan yang sedang dilihat saat ditambahkan — jadi kerjaan bulan depan bisa direncanakan dari sekarang), dengan pengingat "N tugas belum selesai dari bulan sebelumnya". Pencarian mencakup semua bulan. Tidak ada data yang dipindah — bulan hanya filter tampilan.
- **List per status**: tugas dikelompokkan per status (grup bisa dilipat), dengan ikon prioritas & status yang bisa diubah langsung.
- **Panel detail bersih**: properti tersusun label → nilai, dan setiap perubahan **tersimpan otomatis** (hanya field yang diubah yang dikirim).
- **Ruang kerja bersama** (laporan tim): satu ruang kerja per divisi, berisi laporan per periode (Item, Details, Division, PIC, Remark, Progress, status On Going / Pending / Blocked / Complete). Undang anggota lewat link rahasia sekali pakai (berlaku 7 hari, bisa untuk orang yang belum punya akun) sebagai **Editor** atau **Pembaca**. Perubahan langsung terlihat semua anggota; isi tetap terenkripsi end-to-end dengan kunci ruang kerja. Impor dari CSV, **Ekspor CSV** (kolom sama dengan impor sehingga bisa diimpor ulang; mengikuti filter PIC & pencarian; tersedia untuk semua peran; aman dari formula injection), dan buat periode baru dengan membawa item yang belum selesai. Tiap item punya riwayat aktivitas & komentar (pembaca juga bisa berkomentar; penulis komentar dijamin server), dan terlihat siapa yang sedang online / membuka item yang sama (kehadiran live, terenkripsi).
- **Aktivitas & komentar** per tugas: riwayat perubahan (status, prioritas, deadline, jadwal, subtask, dll.) tercatat otomatis beserta nama & waktunya, plus komentar — semuanya ikut terenkripsi di data tugas.
- **Subtask** per tugas yang bisa dicentang satu per satu (dari panel edit atau langsung dari kartu), dengan progres.
- **Banyak link** per tugas dengan label otomatis (Figma, Google Docs/Sheets/Drive, Notion, …).
- **Kalender**: mode Minggu (grid jam) dan Bulan.
- **Urutkan, filter & cari** di toolbar: urutkan Board/List (deadline, prioritas, terbaru, judul, klien); filter prioritas, jenis & deadline (terlambat, hari ini, 7 hari, tanpa deadline) berlaku di Board, List, Kalender & Jadwal. Pilihan diingat di perangkat.
- **Warna folder & proyek**: otomatis dari nama, atau pilih sendiri lewat menu ⋯ (disimpan terenkripsi). Klien yang diketik di tugas disimpan sebagai data klien; klien ganda (dibuat bersamaan di dua perangkat) digabung otomatis.
- **Deadline tidak boleh sebelum tanggal jadwal**: tanggal lebih awal dinonaktifkan; jadwal dipindah melewati deadline → deadline ikut maju.
- **Jadwal kerja & deadline → Google Calendar** (opsional, per pengguna, dari browser).
- **Event dari kalender utama Google** tampil (baca saja) di Kalender & Jadwal; klik event → **Jadikan tugas** (jenis Meeting, jam ikut event). Tugas hasil event tidak dikirim balik ke Google (tidak dobel). Event hanya disimpan di memori tab, tidak ke server.
- **Google di perangkat lain**: izin Google berlaku per browser. Akun yang pernah terhubung ditandai di profil terenkripsi, sehingga perangkat baru menampilkan ajakan **Hubungkan** di Kalender & Jadwal. Bila browser memblokir pengambilan token otomatis (Safari/HP, tab baru), muncul tombol **Sambungkan** — tidak lagi diam tanpa event.
- **Ruang Kerja → Dari Kalender**: Editor/Pemilik bisa memilih event kalender utama Google (per bulan, centang beberapa) untuk dijadikan item laporan — judul, jam/lokasi/deskripsi masuk ke Details, status Complete bila event sudah lewat, selain itu On Going. Event yang sudah masuk laporan ditandai dan tak bisa ditambah dua kali.
- **Tugas rutin** mingguan / bulanan (view Rutin): saat jadwalnya tiba, tugas beserta checklist-nya otomatis dibuat dan tampil di Board, List, Kalender & Jadwal; jadwal berikutnya tampil sebagai pratinjau putus-putus (juga di Board/List bulan berjalan & bulan depan: satu kartu per tugas rutin berisi tanggal-tanggalnya). Kartu di view Rutin menampilkan jejak jadwal: 3 terakhir (selesai / terlewat / berjalan) + 2 berikutnya. Template bisa punya **Attachment** (file & link) yang ikut ke setiap tugas yang dibuat — file dipakai bersama dan baru dihapus dari Storage bila tak dipakai lagi.
- **Creative brief** (kolom pertama di Board + view Brief): satu brief per proyek — klien, tanggal ditambahkan (menentukan bulannya di Board), deliverables, tone & gaya, dan Attachment (file terenkripsi + link referensi + catatan). Berdiri sendiri (tidak membuat tugas).
- **Attachment** di panel tugas: upload file (PDF, AI, PSD, gambar… maks 50 MB) dienkripsi di browser sebelum disimpan di Supabase Storage, plus link Figma/Drive — tampil sebagai kartu dengan Download / Download All.
- **Enkripsi ujung-ke-ujung**: hanya pemegang master password yang bisa membaca datanya.

## Arsitektur
- **Frontend** `public/` — halaman statis di Vercel, tanpa build step (HTML + CSS + JavaScript biasa). Memakai supabase-js (dari CDN) langsung dari browser; tidak ada server perantara.
- **Database** Supabase Postgres. Tabel tunggal `items` (lihat `supabase/schema.sql`), semua isi tersimpan sebagai `cipher` (AES-256-GCM). RLS membatasi tiap pengguna hanya ke barisnya sendiri.
- **Auth** Supabase Auth (email + password). Master password menurunkan: (a) password login, (b) kunci enkripsi yang tak pernah keluar dari browser.
- **Google Calendar** dibuat dari browser tiap pengguna lewat Google Identity Services (OAuth), bukan dari server.
- **Cache lokal + sinkron delta**: baris terenkripsi disimpan juga di IndexedDB browser, sehingga aplikasi tampil seketika saat dibuka; lalu hanya baris yang berubah sejak sinkron terakhir (`updated_at`, termasuk tanda hapus `deleted`) yang diambil. Cache tetap terenkripsi dan dihapus saat logout.
- **Realtime: trigger database + Broadcast + kanal privat**: setiap perubahan baris memicu trigger yang mengirim sinyal kecil `{id, versi, dihapus}` (tanpa isi terenkripsi) ke kanal privat — `items:<user>` (milik sendiri), `mem:<user>` (keanggotaan ruang kerja), `ws:<ruang kerja>` (item laporan, anggota, Presence). RLS di `realtime.messages` menentukan siapa boleh bergabung. Perangkat mengambil baris yang versinya lebih baru dari miliknya (cache invalidation; sinyal beruntun digabung jadi satu permintaan). Bila `supabase/realtime.sql` belum dijalankan, aplikasi otomatis kembali ke `postgres_changes`.
- **Aman dari race condition**: setiap perubahan dikirim sebagai operasi kecil (mis. "subtask X selesai", "status = Proses") lewat antrean per baris, dan disimpan dengan syarat versi (`update … where version = N`). Bila perangkat lain menyimpan duluan, aplikasi mengambil versi terbaru lalu menerapkan ulang operasinya — perubahan dari dua perangkat tidak saling menimpa. Data masuk hanya dipakai bila versinya lebih baru; hapus selalu menang; event Google Calendar memakai ID deterministik sehingga tak bisa ganda.

```
public/
  index.html          kerangka halaman (markup, ikon, dialog) + urutan script
  css/app.css         semua gaya (tema terang/gelap)
  js/core.js          konstanta, state UI, helper umum
  js/crypto.js        klien Supabase + enkripsi E2EE
  js/sync.js          data lokal, cache IndexedDB, mesin sinkron, Realtime
  js/auth.js          login / daftar / buka kunci / logout
  js/gcal.js          Google Calendar
  js/ui.js            navigasi, sidebar, tema, filter
  js/render.js        Board, List, Kalender, Jadwal + drag & drop
  js/tasks.js         aksi tugas + buka/tutup form
  js/links.js         banyak link per tugas
  js/subtasks.js      subtask (form + popover kartu)
  js/forms.js         simpan form, klien, hapus tugas
  js/recur.js         tugas rutin mingguan/bulanan (template → tugas otomatis)
  js/brief.js         creative brief (objek mandiri: deliverables, tone & gaya, referensi)
  js/picker.js        date/time picker & combobox
  js/ws.js            ruang kerja bersama: kunci, undangan, mesin sinkron (tabel ws_items), impor/ekspor CSV
  js/ws-ui.js         ruang kerja bersama: sidebar, tabel laporan, panel item, dialog anggota
  js/main.js          skeleton + boot (dijalankan paling akhir)
supabase/schema.sql   skema tabel + RLS
supabase/workspaces.sql  tabel ruang kerja bersama + RLS per peran + RPC undangan
supabase/attachments.sql bucket Storage lampiran (file terenkripsi, folder per pengguna)
supabase/realtime.sql    trigger Broadcast + RLS kanal privat (realtime.messages)
vercel.json           Vercel menyajikan folder public/
```

File JS dimuat sebagai skrip biasa secara berurutan (lihat akhir `index.html`) dan berbagi satu scope global, sehingga handler `onclick="…"` di HTML tetap jalan. **Urutan penting**: kode yang langsung dijalankan saat dimuat hanya boleh memakai file sebelumnya; fungsi yang dipanggil belakangan (klik, boot) bebas memakai file mana pun.

## Setup (untuk pemilik deployment)
1. **Supabase**: buat project, jalankan `supabase/schema.sql`, `supabase/workspaces.sql`, `supabase/attachments.sql`, lalu `supabase/realtime.sql` di SQL Editor, lalu matikan **Confirm email** di Authentication. Salin **Project URL** dan **publishable key** ke `SB_URL`/`SB_KEY` di `public/js/crypto.js`.
2. **Google Calendar (opsional)**: di Google Cloud, aktifkan Google Calendar API, atur OAuth consent screen (External, mode Testing + daftar test user), buat **OAuth Client ID** tipe Web dengan Authorized JavaScript origin = URL Vercel, lalu isi `GOOGLE_CLIENT_ID` di `public/js/crypto.js`.
3. **Deploy**: `npx vercel --prod`.

Nilai `SB_URL`, `SB_KEY`, dan `GOOGLE_CLIENT_ID` semuanya **publik/aman** diletakkan di frontend — keamanan data dijaga oleh enkripsi, RLS, dan login.

## Memakai aplikasinya
Buka alamat Vercel, lalu **Daftar akun** dengan email + master password.

⚠️ **Master password tidak bisa dipulihkan.** Kalau lupa, data (yang ada di database) hilang permanen — ini konsekuensi dari enkripsi ujung-ke-ujung. Jadwal yang sudah masuk Google Calendar tetap ada sebagai cadangan.

Untuk mengajak orang lain, lihat [PANDUAN-TEMAN.md](PANDUAN-TEMAN.md).

## Mengubah kode
Edit file di `public/` (lihat peta file di atas), cek lokal dengan `python3 -m http.server -d public`, lalu `npx vercel --prod`. Fitur baru yang mengubah data harus lewat `mutate(kind, id, op)` di `js/sync.js` — jangan menulis objek utuh ke database (untuk ruang kerja bersama: `wsMutate(ws, kind, id, op)` di `js/ws.js`).
