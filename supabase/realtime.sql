-- Designer Todo — Realtime: Broadcast dari trigger database + kanal privat
-- Jalankan SETELAH schema.sql dan workspaces.sql: Supabase → SQL Editor → New query → tempel semua → Run.
-- Aman dijalankan ulang.
--
-- Cara kerja:
-- • Setiap perubahan baris memicu trigger yang mengirim SINYAL kecil lewat Realtime Broadcast:
--     { id, v: versi, d: dihapus, h: hapus permanen }  — isi terenkripsi (cipher) TIDAK ikut dikirim.
--   Aplikasi lalu mengambil baris yang versinya lebih baru dari miliknya (cache invalidation).
-- • Sinyal dikirim ke kanal PRIVAT. Siapa yang boleh bergabung diatur RLS di realtime.messages:
--     items:<user_id>  → hanya pengguna itu sendiri (tugas, klien, log, profil)
--     mem:<user_id>    → hanya pengguna itu sendiri (keanggotaan ruang kerja miliknya berubah)
--     ws:<ws_id>       → hanya anggota ruang kerja (item laporan, anggota, dan Presence "siapa online")
-- • Menggantikan postgres_changes: tabel dikeluarkan dari publikasi supabase_realtime di bagian akhir.
--   Aplikasi versi lama yang masih terbuka perlu di-refresh sekali agar kembali live.

-- 1) Anggota ruang kerja dari nama topik 'ws:<uuid>' (security definer: tidak berputar di RLS ws_members)
create or replace function public.rt_ws_member(topic text) returns boolean
  language plpgsql stable security definer set search_path = '' as $$
begin
  if topic is null or topic !~ '^ws:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  return exists (select 1 from public.ws_members m where m.ws_id = substr(topic, 4)::uuid and m.user_id = auth.uid());
end $$;
revoke all on function public.rt_ws_member(text) from public, anon;
grant execute on function public.rt_ws_member(text) to authenticated;

-- 2) RLS kanal privat
drop policy if exists rt_read on realtime.messages;
create policy rt_read on realtime.messages for select to authenticated using (
  realtime.topic() = 'items:' || auth.uid()::text
  or realtime.topic() = 'mem:' || auth.uid()::text
  or public.rt_ws_member(realtime.topic())
);
-- Klien hanya boleh MENGIRIM Presence (status online) ke ruang kerja tempat ia menjadi anggota.
-- Broadcast hanya dikirim oleh trigger di server.
drop policy if exists rt_presence on realtime.messages;
create policy rt_presence on realtime.messages for insert to authenticated with check (
  realtime.messages.extension = 'presence' and public.rt_ws_member(realtime.topic())
);

-- 3) Trigger: items → 'items:<user_id>'
create or replace function public.rt_items_signal() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  perform realtime.send(
    jsonb_build_object('id', r.id, 'v', case when tg_op = 'DELETE' then null else r.version end,
                       'd', tg_op = 'DELETE' or r.deleted, 'h', tg_op = 'DELETE'),
    'change', 'items:' || r.user_id::text, true);
  return null;
end $$;
drop trigger if exists items_signal on public.items;
create trigger items_signal after insert or update or delete on public.items
  for each row execute function public.rt_items_signal();

-- 4) Trigger: ws_items → 'ws:<ws_id>'
create or replace function public.rt_ws_items_signal() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  perform realtime.send(
    jsonb_build_object('id', r.id, 'v', case when tg_op = 'DELETE' then null else r.version end,
                       'd', tg_op = 'DELETE' or r.deleted, 'h', tg_op = 'DELETE'),
    'change', 'ws:' || r.ws_id::text, true);
  return null;
end $$;
drop trigger if exists ws_items_signal on public.ws_items;
create trigger ws_items_signal after insert or update or delete on public.ws_items
  for each row execute function public.rt_ws_items_signal();

-- 5) Trigger: ws_members → anggota lain ('ws:<ws_id>') + orang yang bersangkutan ('mem:<user_id>')
create or replace function public.rt_ws_members_signal() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  perform realtime.send(jsonb_build_object('u', r.user_id, 'op', lower(tg_op)), 'members', 'ws:' || r.ws_id::text, true);
  perform realtime.send(jsonb_build_object('ws', r.ws_id, 'op', lower(tg_op)), 'membership', 'mem:' || r.user_id::text, true);
  return null;
end $$;
drop trigger if exists ws_members_signal on public.ws_members;
create trigger ws_members_signal after insert or update or delete on public.ws_members
  for each row execute function public.rt_ws_members_signal();

-- 6) postgres_changes tidak dipakai lagi → keluarkan tabel dari publikasi (mengurangi beban server)
do $$ begin alter publication supabase_realtime drop table public.items;      exception when others then null; end $$;
do $$ begin alter publication supabase_realtime drop table public.ws_items;   exception when others then null; end $$;
do $$ begin alter publication supabase_realtime drop table public.ws_members; exception when others then null; end $$;
