-- Final MP4 montage jobs. Apply after 202612180008_video_scene_engine.sql.
alter table public.creative_generation_jobs
  drop constraint if exists creative_generation_jobs_operation_check;
alter table public.creative_generation_jobs
  add constraint creative_generation_jobs_operation_check
  check (operation in ('image_generation','video_plan','video_scene_generation','video_render'));

-- Long-form 720p exports can exceed the scene-clip size; the project/storage plan
-- must still allow the configured maximum upload size.
update storage.buckets
set public = false,
    file_size_limit = 1073741824,
    allowed_mime_types = array['image/png','image/jpeg','image/webp','video/mp4']
where id = 'aivanta-creative-assets';

create index if not exists creative_generation_jobs_video_render_queue_idx
  on public.creative_generation_jobs(status,created_at)
  where operation = 'video_render' and status = 'queued';
