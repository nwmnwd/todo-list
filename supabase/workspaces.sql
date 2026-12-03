-- Designer Todo — Ruang kerja bersama (laporan kolaborasi), E2EE
-- Jalankan SETELAH schema.sql: Supabase → SQL Editor → New query → tempel semua → Run. Aman dijalankan ulang.
--
-- Model keamanan:
-- • Tiap ruang kerja punya 1 kunci AES acak (dibuat di browser). Server tidak pernah melihatnya.
-- • Untuk tiap anggota, kunci itu disimpan terenkripsi dengan kunci pribadi anggota tsb (ws_members.key_cipher).
-- • Undangan = link rahasia. Rahasia di link (#join=…) tidak pernah dikirim utuh ke server:
--   dari rahasia itu browser menurunkan (a) "token" untuk membuktikan undangan ke server dan
--   (b) kunci untuk membuka kunci ruang kerja. Server hanya menyimpan hash token → tak bisa membuka isi.
-- • Isi laporan (ws_items.cipher) terenkripsi; RLS membatasi akses hanya untuk anggota, sesuai peran.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.workspaces (
  id         uuid        primary key default gen_random_uuid(),
  owner      uuid        not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.ws_members (
  ws_id      uuid        not null references public.workspaces on delete cascade,
  user_id    uuid        not null references auth.users on delete cascade,
  role       text        not null check (role in ('owner', 'editor', 'viewer')),
  key_cipher text        not null,               -- kunci ruang kerja, terenkripsi dgn kunci pribadi anggota
  key_iv     text        not null,
  joined_at  timestamptz not null default now(),
  primary key (ws_id, user_id)
);

create table if not exists public.ws_invites (
  id          uuid        primary key default gen_random_uuid(),
  ws_id       uuid        not null references public.workspaces on delete cascade,
  role        text        not null check (role in ('editor', 'viewer')),
  token_hash  text        not null,              -- sha256(token); token sendiri hanya ada di link
  key_cipher  text        not null,              -- kunci ruang kerja + nama, terenkripsi dgn kunci dari link
  key_iv      text        not null,
  meta_cipher text        not null default '',   -- label undangan (mis. email), terenkripsi dgn kunci ruang kerja
  meta_iv     text        not null default '',
  created_by  uuid        not null default auth.uid() references auth.users on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '7 days'
);

create table if not exists public.ws_items (
  ws_id      uuid        not null references public.workspaces on delete cascade,
  id         text        not null,
  kind       text        not null,               -- 'ws' | 'member' | 'report' | 'ritem' | 'rcmt'
  cipher     text        not null,
  iv         text        not null,
  updated_at timestamptz not null default now(),
  version    bigint      not null default 1,
  deleted    boolean     not null default false,
  primary key (ws_id, id)
);
create index if not exists ws_items_ws_updated on public.ws_items (ws_id, updated_at);

-- Versi & waktu diisi server (fungsi yang sama dengan tabel items)
drop trigger if exists ws_items_touch on public.ws_items;
create trigger ws_items_touch before insert or update on public.ws_items
  for each row execute function public.items_touch();

-- Peran saya di ruang kerja w (null = bukan anggota). security definer agar tak berputar di RLS.
create or replace function public.ws_role(w uuid) returns text
  language sql stable security definer set search_path = public as $$
  select role from public.ws_members where ws_id = w and user_id = auth.uid()
$$;
create or replace function public.ws_owner(w uuid) returns uuid
  language sql stable security definer set search_path = public as $$
  select owner from public.workspaces where id = w
$$;

alter table public.workspaces enable row level security;
alter table public.ws_members enable row level security;
alter table public.ws_invites enable row level security;
alter table public.ws_items   enable row level security;

-- workspaces: anggota boleh melihat; siapa pun boleh membuat (sebagai pemilik); hanya pemilik yang menghapus.
drop policy if exists ws_select on public.workspaces;
create policy ws_select on public.workspaces for select to authenticated
  using (public.ws_role(id) is not null or owner = auth.uid());
drop policy if exists ws_insert on public.workspaces;
create policy ws_insert on public.workspaces for insert to authenticated with check (owner = auth.uid());
drop policy if exists ws_delete on public.workspaces;
create policy ws_delete on public.workspaces for delete to authenticated using (owner = auth.uid());

-- ws_members: anggota saling melihat. Pemilik menambahkan dirinya sendiri saat membuat ruang kerja
-- (anggota lain masuk lewat accept_invite). Pemilik mengubah peran / mengeluarkan; anggota boleh keluar sendiri.
drop policy if exists wsm_select on public.ws_members;
create policy wsm_select on public.ws_members for select to authenticated
  using (public.ws_role(ws_id) is not null);
drop policy if exists wsm_insert on public.ws_members;
create policy wsm_insert on public.ws_members for insert to authenticated
  with check (user_id = auth.uid() and role = 'owner' and public.ws_owner(ws_id) = auth.uid());
drop policy if exists wsm_update on public.ws_members;
create policy wsm_update on public.ws_members for update to authenticated
  using (public.ws_role(ws_id) = 'owner' and user_id <> auth.uid())
  with check (role in ('editor', 'viewer'));
drop policy if exists wsm_delete on public.ws_members;
create policy wsm_delete on public.ws_members for delete to authenticated
  using ((public.ws_role(ws_id) = 'owner' and user_id <> auth.uid())
         or (user_id = auth.uid() and role <> 'owner'));

-- ws_invites: hanya pemilik ruang kerja. Calon anggota membaca/menerima lewat fungsi di bawah (perlu token).
drop policy if exists wsi_all on public.ws_invites;
create policy wsi_all on public.ws_invites for all to authenticated
  using (public.ws_role(ws_id) = 'owner') with check (public.ws_role(ws_id) = 'owner' and created_by = auth.uid());

-- ws_items: semua anggota membaca; pemilik & editor menulis. Setiap anggota (termasuk pembaca) boleh menulis
-- "kartu anggota"-nya sendiri (id = 'm:<user id>', nama tampilan terenkripsi) dan komentarnya sendiri
-- (kind 'rcmt', id = 'c:<user id>:…' → penulis komentar dijamin asli, tak bisa dipalsukan siapa pun).
-- Pemilik boleh menghapus (bukan mengubah) komentar orang lain.
drop policy if exists wsit_select on public.ws_items;
create policy wsit_select on public.ws_items for select to authenticated
  using (public.ws_role(ws_id) is not null);
drop policy if exists wsit_insert on public.ws_items;
create policy wsit_insert on public.ws_items for insert to authenticated
  with check ((public.ws_role(ws_id) in ('owner', 'editor') and kind <> 'rcmt')
              or (public.ws_role(ws_id) is not null and kind = 'member' and id = 'm:' || auth.uid()::text)
              or (public.ws_role(ws_id) is not null and kind = 'rcmt' and id like 'c:' || auth.uid()::text || ':%'));
drop policy if exists wsit_update on public.ws_items;
create policy wsit_update on public.ws_items for update to authenticated
  using ((public.ws_role(ws_id) in ('owner', 'editor') and kind <> 'rcmt')
         or (public.ws_role(ws_id) is not null and kind = 'member' and id = 'm:' || auth.uid()::text)
         or (public.ws_role(ws_id) is not null and kind = 'rcmt' and id like 'c:' || auth.uid()::text || ':%')
         or (public.ws_role(ws_id) = 'owner' and kind = 'rcmt'))
  with check ((public.ws_role(ws_id) in ('owner', 'editor') and kind <> 'rcmt')
              or (public.ws_role(ws_id) is not null and kind = 'member' and id = 'm:' || auth.uid()::text)
              or (public.ws_role(ws_id) is not null and kind = 'rcmt' and id like 'c:' || auth.uid()::text || ':%')
              or (public.ws_role(ws_id) = 'owner' and kind = 'rcmt' and deleted));

-- Lihat undangan (untuk calon anggota yang memegang link): butuh token yang benar & belum kedaluwarsa.
create or replace function public.get_invite(inv uuid, token text)
  returns table (ws_id uuid, role text, key_cipher text, key_iv text, expired boolean)
  language sql stable security definer set search_path = public, extensions as $$
  select i.ws_id, i.role, i.key_cipher, i.key_iv, i.expires_at < now()
  from public.ws_invites i
  where i.id = inv and i.token_hash = encode(extensions.digest(token, 'sha256'), 'hex')
$$;

-- Terima undangan: jadi anggota dengan kunci yang sudah dienkripsi ulang oleh browser calon anggota.
-- Link hanya bisa dipakai sekali.
create or replace function public.accept_invite(inv uuid, token text, my_key_cipher text, my_key_iv text)
  returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare r public.ws_invites;
begin
  if auth.uid() is null then raise exception 'not_logged_in'; end if;
  select * into r from public.ws_invites
   where id = inv and token_hash = encode(extensions.digest(token, 'sha256'), 'hex') and expires_at > now()
   for update;
  if not found then raise exception 'invalid_invite'; end if;
  insert into public.ws_members (ws_id, user_id, role, key_cipher, key_iv)
    values (r.ws_id, auth.uid(), r.role, my_key_cipher, my_key_iv)
    on conflict (ws_id, user_id) do nothing;
  delete from public.ws_invites where id = inv;
  return r.ws_id;
end $$;

revoke all on function public.get_invite(uuid, text) from public, anon;
revoke all on function public.accept_invite(uuid, text, text, text) from public, anon;
grant execute on function public.get_invite(uuid, text) to authenticated;
grant execute on function public.accept_invite(uuid, text, text, text) to authenticated;

-- Realtime: perubahan laporan & keanggotaan langsung sampai ke anggota lain (tetap mematuhi RLS).
do $$ begin
  alter publication supabase_realtime add table public.ws_items;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.ws_members;
exception when duplicate_object then null; end $$;
