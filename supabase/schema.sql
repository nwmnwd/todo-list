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
