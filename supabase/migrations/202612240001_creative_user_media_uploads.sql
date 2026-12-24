-- Allow authenticated workspace editors to upload their own client media.
-- Files remain private; publication uses short-lived signed URLs after asset approval.

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('aivanta-creative-assets','aivanta-creative-assets',false,1073741824,
  array['image/png','image/jpeg','image/webp','video/mp4','audio/mpeg','audio/wav','audio/x-wav'])
on conflict (id) do update set public=false,file_size_limit=1073741824,allowed_mime_types=excluded.allowed_mime_types;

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
    where c.id::text = (storage.foldername(storage.objects.name))[1]
      and wm.user_id = (select auth.uid())
      and wm.role in ('owner','admin','editor')
  )
);
