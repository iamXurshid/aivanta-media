-- PROPOSAL ONLY. Rollback for proposed_aivanta_videos_private.sql.
-- Restores the public bucket. Use only as a last resort: it re-opens permanent public URLs.
begin;
update storage.buckets
   set public = true,
       file_size_limit = null
 where id = 'aivanta-videos';
commit;
