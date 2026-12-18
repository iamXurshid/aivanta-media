-- AIVANTA Creator Analytics: respect the selected reporting window in top posts.
-- Apply after 202612170005_creator_analytics_v2.sql.
create or replace function public.get_creator_analytics(p_days integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_days integer := greatest(7, least(coalesce(p_days, 30), 90));
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  select jsonb_build_object(
    'impressions', coalesce((
      select count(*) from public.social_recommendation_events e
      join public.social_posts p on p.id = e.post_id
      where p.author_id = v_user_id and p.status = 'published'
        and e.event_type = 'impression'
        and e.created_at >= now() - make_interval(days => v_days)
    ), 0),
    'views_3s', coalesce((
      select count(*) from public.social_recommendation_events e
      join public.social_posts p on p.id = e.post_id
      where p.author_id = v_user_id and p.status = 'published'
        and e.event_type = 'view_3s'
        and e.created_at >= now() - make_interval(days => v_days)
    ), 0),
    'reach', coalesce((
      select count(distinct e.user_id) from public.social_recommendation_events e
      join public.social_posts p on p.id = e.post_id
      where p.author_id = v_user_id and p.status = 'published'
        and e.event_type = 'view_3s'
        and e.created_at >= now() - make_interval(days => v_days)
    ), 0),
    'watch_95', coalesce((
      select count(*) from public.social_recommendation_events e
      join public.social_posts p on p.id = e.post_id
      where p.author_id = v_user_id and p.status = 'published'
        and e.event_type = 'watch_95'
        and e.created_at >= now() - make_interval(days => v_days)
    ), 0),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', to_char(days.day, 'YYYY-MM-DD'), 'views', days.views) order by days.day)
      from (
        select calendar.day::date as day, count(e.id) as views
        from generate_series(current_date - (v_days - 1), current_date, interval '1 day') as calendar(day)
        left join public.social_recommendation_events e
          on e.created_at >= calendar.day
         and e.created_at < calendar.day + interval '1 day'
         and e.event_type = 'view_3s'
        left join public.social_posts p
          on p.id = e.post_id and p.author_id = v_user_id and p.status = 'published'
        where e.id is null or p.id is not null
        group by calendar.day
      ) days
    ), '[]'::jsonb),
    'top_posts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ranked.id,
        'title', ranked.title,
        'post_type', ranked.post_type,
        'views_3s', ranked.views_3s,
        'reach', ranked.reach
      ) order by ranked.views_3s desc, ranked.reach desc)
      from (
        select p.id, p.title, p.post_type,
          count(e.id) filter (where e.event_type = 'view_3s') as views_3s,
          count(distinct e.user_id) filter (where e.event_type = 'view_3s') as reach
        from public.social_posts p
        left join public.social_recommendation_events e
          on e.post_id = p.id
         and e.created_at >= now() - make_interval(days => v_days)
        where p.author_id = v_user_id and p.status = 'published'
        group by p.id, p.title, p.post_type
        order by views_3s desc, reach desc
        limit 5
      ) ranked
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_creator_analytics(integer) from public;
grant execute on function public.get_creator_analytics(integer) to authenticated;
