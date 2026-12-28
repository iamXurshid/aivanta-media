-- Rollback for 20261228050000_wave3_real_product_engine.sql
DROP TABLE IF EXISTS public.infrastructure_expense_ledger;
DROP TABLE IF EXISTS public.payment_webhook_events;
DROP TABLE IF EXISTS public.community_inbox_items;
DROP TABLE IF EXISTS public.video_render_jobs;
DROP FUNCTION IF EXISTS public.aivanta_wave3_set_updated_at();
