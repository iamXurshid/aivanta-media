-- Atomic draft submission: updates marketing_posts and inserts marketing_publications in one transaction.
-- Apply after 202612180002_marketing_os_core.sql and 202612180004_marketing_publishing_engine.sql.

create or replace function public.aivanta_submit_marketing_draft(
  p_post_id uuid,
  p_client_id uuid,
  p_user_id uuid,
  p_title text,
  p_content text,
  p_content_type text,
  p_campaign_id uuid,
  p_media jsonb,
  p_account_ids uuid[],
  p_scheduled_at timestamptz,
  p_needs_approval boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_post public.marketing_posts%rowtype;
  v_accounts_count integer;
  v_unique_count integer;
  v_next_status text;
  v_next_approval text;
  v_pub_status text;
  v_now timestamptz := now();
  v_publications jsonb;
begin
  select * into v_post
  from public.marketing_posts
  where id = p_post_id
    and client_id = p_client_id
    and status = 'draft'
    and approval_status = 'pending'
  for update;

  if not found then
    raise exception 'Editable draft not found.' using errcode = 'P0002';
  end if;

  if p_campaign_id is not null then
    if not exists (
      select 1
      from public.marketing_campaigns
      where id = p_campaign_id
        and client_id = p_client_id
    ) then
      raise exception 'Selected campaign does not belong to this client.' using errcode = '22023';
    end if;
  end if;

  select count(distinct aid) into v_unique_count
  from unnest(coalesce(p_account_ids, array[]::uuid[])) as aid;

  if v_unique_count = 0 then
    raise exception 'Select at least one connected account before submitting this draft.' using errcode = '22023';
  end if;

  select count(*) into v_accounts_count
  from public.social_accounts sa
  where sa.client_id = p_client_id
    and sa.status = 'connected'
    and sa.id = any(p_account_ids);

  if v_accounts_count <> v_unique_count then
    raise exception 'One or more selected accounts are not connected to this client.' using errcode = '22023';
  end if;

  v_next_status := case
    when p_needs_approval then 'in_review'
    when p_scheduled_at is not null then 'scheduled'
    else 'approved'
  end;
  v_next_approval := case when p_needs_approval then 'pending' else 'not_required' end;
  v_pub_status := case when p_needs_approval then 'awaiting_approval' else 'queued' end;

  update public.marketing_posts
  set title = coalesce(p_title, ''),
      content = p_content,
      content_type = p_content_type,
      campaign_id = p_campaign_id,
      media = coalesce(p_media, '[]'::jsonb),
      status = v_next_status,
      approval_status = v_next_approval,
      updated_at = v_now
  where id = p_post_id
    and client_id = p_client_id;

  with inserted as (
    insert into public.marketing_publications (
      client_id, post_id, social_account_id, platform,
      scheduled_at, status, idempotency_key, created_by, created_at, updated_at
    )
    select
      p_client_id, p_post_id, sa.id, sa.platform,
      p_scheduled_at, v_pub_status, p_post_id::text || ':' || sa.id::text, p_user_id, v_now, v_now
    from public.social_accounts sa
    where sa.client_id = p_client_id
      and sa.status = 'connected'
      and sa.id = any(p_account_ids)
    returning id, client_id, post_id, social_account_id, platform, scheduled_at, status,
              external_post_id, permalink, published_at, last_error_code, last_error_message
  )
  select coalesce(jsonb_agg(to_jsonb(inserted)), '[]'::jsonb) into v_publications
  from inserted;

  return jsonb_build_object(
    'post_id', p_post_id,
    'status', v_next_status,
    'approval_status', v_next_approval,
    'publications', v_publications
  );
end;
$$;

revoke all on function public.aivanta_submit_marketing_draft(uuid, uuid, uuid, text, text, text, uuid, jsonb, uuid[], timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.aivanta_submit_marketing_draft(uuid, uuid, uuid, text, text, text, uuid, jsonb, uuid[], timestamptz, boolean) to service_role;
