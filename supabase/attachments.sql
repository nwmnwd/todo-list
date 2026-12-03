-- Lampiran (attachment) tugas: file disimpan di Supabase Storage, DIENKRIPSI di browser sebelum diunggah
-- (server hanya menyimpan byte acak). Satu folder per pengguna: <user id>/<id file>.
-- Jalankan sekali di Supabase → SQL Editor. Aman dijalankan ulang.

insert into storage.buckets (id, name, public, file_size_limit)
values ('attachments', 'attachments', false, 52428800)          -- privat, maks 50 MB per file
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "attachments: baca milik sendiri" on storage.objects;
drop policy if exists "attachments: unggah ke folder sendiri" on storage.objects;
drop policy if exists "attachments: ubah milik sendiri" on storage.objects;
drop policy if exists "attachments: hapus milik sendiri" on storage.objects;

create policy "attachments: baca milik sendiri" on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "attachments: unggah ke folder sendiri" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "attachments: ubah milik sendiri" on storage.objects for update to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "attachments: hapus milik sendiri" on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
