-- Track the explicit public release of a previously private YouTube test upload.
alter table public.youtube_private_test_uploads
  drop constraint if exists youtube_private_test_uploads_status_check;

alter table public.youtube_private_test_uploads
  add constraint youtube_private_test_uploads_status_check
  check (status in ('queued','uploading','uploaded','published','failed'));

alter table public.youtube_private_test_uploads
  add column if not exists published_at timestamptz;
