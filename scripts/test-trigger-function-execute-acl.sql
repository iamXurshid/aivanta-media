-- PostgreSQL 17 regression for trigger-only function EXECUTE ACLs.
-- Uses a disposable CI database and rolls back every object/role.
\set ON_ERROR_STOP on
BEGIN;

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;

CREATE TABLE public.social_posts_acl_fixture (id integer primary key, updated_at timestamptz);
CREATE TABLE public.social_profiles_acl_fixture (id integer primary key, updated_at timestamptz);
CREATE TABLE public.ai_agent_runs_acl_fixture (id integer primary key, updated_at timestamptz);
CREATE TABLE public.ai_agent_tasks_acl_fixture (id integer primary key, updated_at timestamptz);
CREATE TABLE public.community_inbox_items_acl_fixture (id integer primary key, updated_at timestamptz);
CREATE TABLE public.video_render_jobs_acl_fixture (id integer primary key, updated_at timestamptz);

CREATE FUNCTION public.aivanta_social_touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE FUNCTION public.aivanta_touch_ai_agent_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE FUNCTION public.aivanta_wave3_set_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

GRANT EXECUTE ON FUNCTION public.aivanta_social_touch_updated_at() TO service_role;
GRANT EXECUTE ON FUNCTION public.aivanta_touch_ai_agent_updated_at() TO service_role;
GRANT EXECUTE ON FUNCTION public.aivanta_wave3_set_updated_at() TO service_role;

CREATE TRIGGER social_posts_touch BEFORE UPDATE ON public.social_posts_acl_fixture
FOR EACH ROW EXECUTE FUNCTION public.aivanta_social_touch_updated_at();
CREATE TRIGGER social_profiles_touch BEFORE UPDATE ON public.social_profiles_acl_fixture
FOR EACH ROW EXECUTE FUNCTION public.aivanta_social_touch_updated_at();
CREATE TRIGGER agent_runs_touch BEFORE UPDATE ON public.ai_agent_runs_acl_fixture
FOR EACH ROW EXECUTE FUNCTION public.aivanta_touch_ai_agent_updated_at();
CREATE TRIGGER agent_tasks_touch BEFORE UPDATE ON public.ai_agent_tasks_acl_fixture
FOR EACH ROW EXECUTE FUNCTION public.aivanta_touch_ai_agent_updated_at();
CREATE TRIGGER inbox_items_touch BEFORE UPDATE ON public.community_inbox_items_acl_fixture
FOR EACH ROW EXECUTE FUNCTION public.aivanta_wave3_set_updated_at();
CREATE TRIGGER video_jobs_touch BEFORE UPDATE ON public.video_render_jobs_acl_fixture
FOR EACH ROW EXECUTE FUNCTION public.aivanta_wave3_set_updated_at();

INSERT INTO public.social_posts_acl_fixture VALUES (1, '2000-01-01');
INSERT INTO public.social_profiles_acl_fixture VALUES (1, '2000-01-01');
INSERT INTO public.ai_agent_runs_acl_fixture VALUES (1, '2000-01-01');
INSERT INTO public.ai_agent_tasks_acl_fixture VALUES (1, '2000-01-01');
INSERT INTO public.community_inbox_items_acl_fixture VALUES (1, '2000-01-01');
INSERT INTO public.video_render_jobs_acl_fixture VALUES (1, '2000-01-01');

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, UPDATE ON public.social_posts_acl_fixture, public.social_profiles_acl_fixture,
  public.ai_agent_runs_acl_fixture, public.ai_agent_tasks_acl_fixture,
  public.community_inbox_items_acl_fixture, public.video_render_jobs_acl_fixture
TO authenticated;

-- Apply the exact production migration after trigger creation.
\ir ../supabase/migrations/20270102084218_restrict_trigger_function_execute.sql

DO $$
DECLARE fn regprocedure;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.aivanta_social_touch_updated_at()'::regprocedure,
    'public.aivanta_touch_ai_agent_updated_at()'::regprocedure,
    'public.aivanta_wave3_set_updated_at()'::regprocedure
  ] LOOP
    IF has_function_privilege('public', fn, 'EXECUTE')
       OR has_function_privilege('anon', fn, 'EXECUTE')
       OR has_function_privilege('authenticated', fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'Client/PUBLIC EXECUTE remains on %', fn;
    END IF;
    IF NOT has_function_privilege('service_role', fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'service_role grant unexpectedly removed from %', fn;
    END IF;
  END LOOP;
END
$$;

-- Trigger execution must still work for authenticated DML despite no direct
-- EXECUTE grant on the trigger functions.
SET ROLE authenticated;
UPDATE public.social_posts_acl_fixture SET id = id WHERE id = 1;
UPDATE public.social_profiles_acl_fixture SET id = id WHERE id = 1;
UPDATE public.ai_agent_runs_acl_fixture SET id = id WHERE id = 1;
UPDATE public.ai_agent_tasks_acl_fixture SET id = id WHERE id = 1;
UPDATE public.community_inbox_items_acl_fixture SET id = id WHERE id = 1;
UPDATE public.video_render_jobs_acl_fixture SET id = id WHERE id = 1;
RESET ROLE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (
      SELECT updated_at FROM public.social_posts_acl_fixture
      UNION ALL SELECT updated_at FROM public.social_profiles_acl_fixture
      UNION ALL SELECT updated_at FROM public.ai_agent_runs_acl_fixture
      UNION ALL SELECT updated_at FROM public.ai_agent_tasks_acl_fixture
      UNION ALL SELECT updated_at FROM public.community_inbox_items_acl_fixture
      UNION ALL SELECT updated_at FROM public.video_render_jobs_acl_fixture
    ) changed WHERE updated_at <= '2000-01-01'::timestamptz
  ) THEN
    RAISE EXCEPTION 'A trigger failed to update updated_at after client EXECUTE was revoked';
  END IF;
END
$$;

ROLLBACK;
