# AIVANTA autonomous agents (free-first)

Agent 1 (Newsroom) runs on a GitHub Actions 5-minute schedule:
RSS discovery -> dedupe -> Gemini editorial -> Supabase publish.

Required GitHub repository Actions secrets:
- GEMINI_API_KEY
- SUPABASE_URL
- SUPABASE_SERVICE_ROLE_KEY

The service-role key is only used in GitHub Actions server environment; never put it in client-side website files.

Run the schema migration in Supabase SQL Editor:
```sql
alter table public.articles add column if not exists image_url text;
```

First workflow run is available via Actions > AIVANTA Newsroom AI > Run workflow.
Scheduled workflows can be delayed by GitHub and may run less frequently during inactivity. The pipeline only considers RSS items in the last 6 hours, picks up to 3 candidates per cycle, asks the model to publish at most one, and skips duplicate slugs.


## Video automation recovery

Before enabling scheduled social publication, apply
`supabase/migrations/202612150003_social_publish_idempotency.sql`
in the Supabase SQL Editor. This creates the durable social-publication
claim table and the atomic `aivanta_claim_social_publication` RPC used to
prevent duplicate posts. After applying it, refresh the PostgREST schema
cache with:

```sql
NOTIFY pgrst, 'reload schema';
```

The publisher now has a direct atomic-table fallback if PostgREST temporarily
cannot resolve the RPC, but the migration (including the claim table) is still
required.

For YouTube publishing, connect the channel in AIVANTA Admin so its refresh
token is stored in `video_platform_tokens`, or configure the GitHub Actions
secrets `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, and
`YOUTUBE_REFRESH_TOKEN`. The workflow cannot create or recover an OAuth
refresh token by itself; reconnect the channel if the cached token is absent
or revoked. Never commit credentials to the repository.

Gemini free-tier quota errors (HTTP 429) and temporary provider outages
(HTTP 5xx/timeouts) now return the current video job to `queued` rather than
permanently marking it failed. To resume generation promptly, restore Gemini
quota (wait for reset or enable billing/use a key with sufficient quota).


## Hourly five-video production and staggered publishing

The short-video workflow runs once per hour and creates no more than five new
jobs from recent published articles. The pending queue is capped at five jobs,
so it does not backfill the full article archive or create a large Gemini burst.

Each hourly batch runs in stages:
1. One Gemini request generates scripts for up to five articles.
2. Narration is synthesized one video at a time.
3. Editorial/source and reusable Wikimedia Commons images are collected.
4. The five videos are rendered and stored in Supabase.

The separate `.github/workflows/video-publisher.yml` workflow checks every
12 minutes and publishes at most one rendered video per run to YouTube. This
spreads five uploads across an hour instead of publishing them together.
The publisher safety cap is 120 uploads per day. GitHub scheduled runs can be
delayed, and YouTube's own API/account limits still apply.
