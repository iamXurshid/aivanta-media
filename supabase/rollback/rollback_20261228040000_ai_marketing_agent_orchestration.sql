-- Rollback for 20261228040000_ai_marketing_agent_orchestration.sql
DROP TABLE IF EXISTS public.ai_agent_audit_logs CASCADE;
DROP TABLE IF EXISTS public.ai_agent_tasks CASCADE;
DROP TABLE IF EXISTS public.ai_agent_runs CASCADE;
DROP FUNCTION IF EXISTS public.aivanta_touch_ai_agent_updated_at();
