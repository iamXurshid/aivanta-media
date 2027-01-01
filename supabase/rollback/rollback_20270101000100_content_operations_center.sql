-- Rollback for 20270101000100_content_operations_center.sql
-- Safe to run if Content Operations Center 2.0 schema additions need to be reverted.

-- 1. Revert marketing_posts additions (remap new statuses to 'draft' first so old CHECK succeeds)
update public.marketing_posts
set status = 'draft'
where status in ('in_progress', 'failed');

drop index if exists public.marketing_posts_content_plan_idx;
drop index if exists public.marketing_posts_client_status_updated_idx;
drop index if exists public.marketing_posts_client_scheduled_idx;

alter table public.marketing_posts
  drop constraint if exists marketing_posts_content_plan_client_fkey,
  drop constraint if exists marketing_posts_status_check,
  drop column if exists content_plan_id,
  drop column if exists target_platforms,
  drop column if exists hashtags,
  drop column if exists scheduled_at;

alter table public.marketing_posts
  add constraint marketing_posts_status_check
  check (status in ('draft','in_review','approved','scheduled','publishing','published','rejected','archived'));

-- 2. Drop content_plans
drop table if exists public.content_plans;

-- 3. Revert brand_assets additions
drop index if exists public.brand_assets_tags_gin_idx;
drop index if exists public.brand_assets_client_last_used_idx;
drop index if exists public.brand_assets_client_favorite_idx;
drop index if exists public.brand_assets_client_folder_idx;

alter table public.brand_assets
  drop constraint if exists brand_assets_folder_client_fkey,
  drop constraint if exists brand_assets_file_size_nonneg_check,
  drop constraint if exists brand_assets_dimensions_pos_check,
  drop constraint if exists brand_assets_duration_nonneg_check,
  drop column if exists duration_seconds,
  drop column if exists height,
  drop column if exists width,
  drop column if exists mime_type,
  drop column if exists file_size_bytes,
  drop column if exists last_used_at,
  drop column if exists is_favorite,
  drop column if exists tags,
  drop column if exists folder_id;

-- 4. Drop media_folders
drop table if exists public.media_folders;
