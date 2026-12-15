# AIVANTA Social Publication Review

The Agent Manager includes a manual review queue for video publications whose platform outcome is uncertain.

## Dependency

This feature expects the social idempotency schema from:

- `supabase/migrations/202612150003_social_publish_idempotency.sql` (introduced by the Social Publisher idempotency work, PR #5)
- Existing `video_jobs` and `video_publications` tables from `video_pipeline_schema.sql`

Apply the video pipeline schema and social idempotency migration before enabling the review queue in production. If the migration is absent, the queue shows an unavailable state; it does not bypass the publishing safety checks.

## Review behavior

- Only authenticated users present in `admin_users` can access the server endpoint.
- The browser never receives the Supabase service-role key.
- The queue lists unresolved `claimed` and `review_required` rows.
- **Confirm published** requires a platform post ID or HTTPS permalink. It marks the claim and publication as published and updates the parent video job when every recorded publication is complete.
- **Release claim for retry** is disabled until the claim is at least 15 minutes old and requires a checkbox confirming that an administrator checked the platform and no post exists. The server validates both conditions again.
- Releasing a claim deletes the durable idempotency row, marks the publication failed, and leaves the job eligible for the existing scheduled publisher to pick up. It does not call a platform API directly.
- Both actions are recorded in `audit_events`.

## Important limitation

No distributed transaction exists between Supabase and YouTube, Instagram, or TikTok. A claim may remain unresolved after an ambiguous network outcome. Releasing it can cause a duplicate if the administrator's platform check is wrong. The explicit confirmation and 15-minute waiting period reduce risk but cannot eliminate it. Never release a claim until the target platform has been checked directly.

This feature does not automatically retry unresolved posts and does not publish anything by itself.
