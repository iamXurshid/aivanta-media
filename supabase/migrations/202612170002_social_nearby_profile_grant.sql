-- Allow authenticated creators to update only their own optional Nearby fields.
-- Row ownership remains enforced by the existing social_profiles UPDATE RLS policy.
grant update (location_city, discover_nearby)
  on public.social_profiles to authenticated;
