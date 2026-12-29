insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ductledger-drawings', 'ductledger-drawings', false, 50000000, array['application/gzip']);

create policy dl_drawings_add on storage.objects for insert to authenticated
with check (
  bucket_id = 'ductledger-drawings'
  and (storage.foldername(name)) = array[(select auth.uid())::text]
  and storage.filename(name) ~ '^[a-zA-Z0-9_-]+[.]gz$'
  and owner_id = (select auth.uid())::text
);

create policy dl_drawings_read on storage.objects for select to authenticated
using (
  bucket_id = 'ductledger-drawings'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and owner_id = (select auth.uid())::text
);

create policy dl_drawings_remove on storage.objects for delete to authenticated
using (
  bucket_id = 'ductledger-drawings'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and owner_id = (select auth.uid())::text
);
