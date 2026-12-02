-- Designer Todo — skema Supabase (E2EE)
-- Jalankan sekali di: Supabase → SQL Editor → New query → tempel semua → Run.
--
-- Semua isi tugas/log/klien disimpan TERENKRIPSI (kolom cipher). Server/pemilik hanya melihat teks acak.
-- RLS memastikan tiap pengguna hanya bisa mengakses barisnya sendiri.

create table if not exists public.items (
  user_id    uuid        not null default auth.uid() references auth.users on delete cascade,
  id         text        not null,                 -- id tugas (uuid) / 'canary' / uuid acak utk log & klien
  kind       text        not null,                 -- 'task' | 'log' | 'client' | 'meta'
  cipher     text        not null,                 -- JSON terenkripsi (AES-256-GCM)
  iv         text        not null,                 -- nonce per baris
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.items enable row level security;

-- Hanya pemilik baris (pengguna yang login) yang bisa membaca/menulis barisnya.
drop policy if exists "items_own" on public.items;
create policy "items_own" on public.items
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Realtime: kirim perubahan ke tab/perangkat lain yang sedang terbuka (aman tetap mematuhi RLS).
-- Aman dijalankan ulang.
do $$ begin
  alter publication supabase_realtime add table public.items;
exception when duplicate_object then null; end $$;

-- Sinkron delta (cache lokal): aplikasi hanya mengambil baris yang berubah sejak sinkron terakhir.
-- 1) Hapus = tandai `deleted` (tombstone) agar perangkat lain ikut tahu saat sinkron delta.
alter table public.items add column if not exists deleted boolean not null default false;
-- 2) Kontrol konkurensi: tiap update menaikkan `version`. Aplikasi menyimpan dengan syarat
--    "versi masih N"; kalau perangkat lain sudah menyimpan duluan, aplikasi mengambil versi terbaru,
--    menerapkan ulang perubahannya, lalu mencoba lagi — tak ada perubahan yang saling menimpa.
alter table public.items add column if not exists version bigint not null default 1;
-- 3) Waktu perubahan diisi server (bukan jam perangkat) supaya urutan delta konsisten; versi dinaikkan di sini.
create or replace function public.items_touch() returns trigger language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  if tg_op = 'UPDATE' then new.version := old.version + 1; end if;
  return new;
end $$;
drop trigger if exists items_touch on public.items;
create trigger items_touch before insert or update on public.items
  for each row execute function public.items_touch();
-- 4) Index agar query "berubah sejak …" tetap cepat.
create index if not exists items_user_updated on public.items (user_id, updated_at);
