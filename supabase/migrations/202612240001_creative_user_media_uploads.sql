-- Allow authenticated workspace editors to upload their own client media.
-- Files remain private; publication uses short-lived signed URLs after asset approval.

update storage.buckets
set public = false,
    file_size_limit = 1073741824,
    allowed_mime_types = array[
      'image/png','image/jpeg','image/webp','video/mp4',
      'audio/mpeg','audio/wav','audio/x-wav'
    ]
where id = 'aivanta-creative-assets';

drop policy if exists "workspace editors upload creative media" on storage.objects;
create policy "workspace editors upload creative media"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'aivanta-creative-assets'
  and exists (
    select 1
    from public.workspace_clients c
    join public.workspace_members wm on wm.workspace_id = c.workspace_id
    where c.id::text = (storage.foldername(name))[1]
      and wm.user_id = (select auth.uid())
      and wm.role in ('owner','admin','editor')
  )
);
