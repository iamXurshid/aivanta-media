-- AIVANTA Social: optional city-level discovery (no GPS coordinates stored)
alter table public.social_profiles
  add column if not exists location_city text,
  add column if not exists discover_nearby boolean not null default false;

create index if not exists social_profiles_nearby_city_idx
  on public.social_profiles (location_city)
  where discover_nearby = true and location_city is not null;

comment on column public.social_profiles.location_city is
  'Optional city/area entered by the creator for local discovery; not precise GPS.';
comment on column public.social_profiles.discover_nearby is
  'Creator opt-in to appear in city-level Nearby discovery.';
