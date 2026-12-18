-- AIVANTA Marketing OS publishing engine: atomic queue claiming and lease recovery.
-- Apply after 202612180002 and 202612180003.
alter table public.marketing_publications
  add column if not exists lease_token uuid,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists next_attempt_at timestamptz,
  add column if not exists last_attempt_at timestamptz;

create index if not exists marketing_publications_retry_due_idx
  on public.marketing_publications(status, next_attempt_at, scheduled_at)
  where status in ('queued','publishing');

create or replace function public.aivanta_claim_marketing_publications(batch_size integer default 5)
returns setof jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  item record;
  lease_id uuid;
  attempt_no integer;
begin
  -- A worker may have died after the provider accepted a request. Expired leases are
  -- ambiguous and must be reconciled manually, never blindly re-sent.
  update public.marketing_publications p
    set status = 'review_required',
        lease_token = null,
        lease_expires_at = null,
        last_error_code = 'WORKER_LEASE_EXPIRED',
        last_error_message = 'Worker lease expired; provider outcome is unknown. Reconcile before retrying.',
        updated_at = now()
    where p.status = 'publishing'
      and p.lease_expires_at < now();

  update public.marketing_publication_attempts a
    set outcome = 'ambiguous',
        error_code = 'WORKER_LEASE_EXPIRED',
        error_message = 'Worker lease expired; provider outcome is unknown.',
        finished_at = now()
    where a.outcome = 'started'
      and a.publication_id in (
        select p.id from public.marketing_publications p
        where p.status = 'review_required'
          and p.last_error_code = 'WORKER_LEASE_EXPIRED'
      );

  for item in
    select p.id
    from public.marketing_publications p
    join public.marketing_posts mp on mp.id = p.post_id and mp.client_id = p.client_id
    join public.workspace_clients wc on wc.id = p.client_id
    where (
      (p.status = 'queued' and (p.scheduled_at is null or p.scheduled_at <= now())
        and (p.next_attempt_at is null or p.next_attempt_at <= now()))
    )
    and wc.status = 'active'
    and mp.approval_status in ('approved','not_required')
    and mp.status not in ('rejected','archived')
    order by coalesce(p.scheduled_at, p.created_at), p.created_at
    limit greatest(1, least(coalesce(batch_size, 5), 20))
    for update of p skip locked
  loop
    lease_id := gen_random_uuid();
    update public.marketing_publications
      set status = 'publishing',
          lease_token = lease_id,
          lease_expires_at = now() + interval '4 minutes',
          attempt_count = attempt_count + 1,
          last_attempt_at = now(),
          updated_at = now()
      where id = item.id
      returning attempt_count into attempt_no;

    insert into public.marketing_publication_attempts
      (publication_id, attempt_number, outcome, started_at)
    values (item.id, attempt_no, 'started', now())
    on conflict (publication_id, attempt_number) do nothing;

    return query
      select jsonb_build_object(
        'publication_id', p.id,
        'client_id', p.client_id,
        'post_id', p.post_id,
        'social_account_id', p.social_account_id,
        'platform', p.platform,
        'attempt_number', p.attempt_count,
        'lease_token', p.lease_token,
        'content', mp.content,
        'title', mp.title,
        'content_type', mp.content_type,
        'platform_variant', coalesce(mp.platform_variants -> p.platform, '{}'::jsonb),
        'media', mp.media,
        'external_account_id', sa.external_account_id,
        'account_name', sa.account_name,
        'credentials_ciphertext', sa.access_token_ciphertext
      )
      from public.marketing_publications p
      join public.marketing_posts mp on mp.id = p.post_id and mp.client_id = p.client_id
      join public.social_accounts sa on sa.id = p.social_account_id and sa.client_id = p.client_id
      where p.id = item.id;
  end loop;
end;
$$;

revoke all on function public.aivanta_claim_marketing_publications(integer) from public, anon, authenticated;
grant execute on function public.aivanta_claim_marketing_publications(integer) to service_role;
