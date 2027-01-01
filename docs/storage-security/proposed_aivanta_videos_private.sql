-- PROPOSAL ONLY. Not a migration. Do NOT apply without the owner's separate explicit approval.
-- Phase 4: make the Production bucket aivanta-videos private.
-- Precheck (read-only):
--   select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'aivanta-videos';
--   select count(*) from storage.objects where bucket_id = 'aivanta-videos';
begin;
do $$
begin
  if not exists (select 1 from storage.buckets where id = 'aivanta-videos') then
    raise exception 'aivanta-videos bucket not found; nothing to change';
  end if;
end $$;
update storage.buckets
   set public = false,
       file_size_limit = coalesce(file_size_limit, 67108864)  -- 64 MB, equals server MAX_VIDEO_BYTES
 where id = 'aivanta-videos';
-- No SELECT policy is added: browsers and YouTube publishing already read through
-- server-side service-role signed URLs / authenticated downloads.
commit;
-- Postcheck: select id, public, file_size_limit from storage.buckets where id = 'aivanta-videos';
-- Anonymous GET /storage/v1/object/public/aivanta-videos/<known path> must fail (400/404).
