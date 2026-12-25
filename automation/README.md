# Legacy automation documentation — archived

> **Not part of the current AIVANTA Marketing OS release.** The Newsroom and article-driven video scripts documented below are retained as historical/reference code only. The current repository has no scheduled workflow that runs `automation/newsroom.mjs` or `automation/video-pipeline.mjs`, and `netlify.toml` does not schedule them. Do not manually run these scripts or re-enable an external scheduler: they still contain direct Gemini/TTS provider calls outside the shared USD cost guard. Confirm any external cron/automation is disabled before release.
>
> The separate Marketing OS video-render worker in `.github/workflows/video-render-worker.yml` is fail-closed and runs only when `AIVANTA_ENABLE_VIDEO_RENDER_WORKER == 'true'`; keep that variable unset/false until PR #204 is deployed and account-specific rates and budgets are verified.
>
> The remaining sections are preserved for historical recovery context and do not describe active production schedules.

# AIVANTA autonomous agents (free-first)

Legacy Agent 1 (Newsroom) script (not scheduled in the current repository):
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

There is no current AIVANTA Newsroom workflow in this repository. Do not create or invoke a replacement schedule without first adding the shared USD cost guard and an explicit product decision.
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


## Historical: twice-daily YouTube video automation (not active)

The historical video-generation workflow description below is not an active schedule in the current repository. The video-generation workflow formerly ran twice daily (09:00 and 17:00 Tashkent time)
and processes one queued article per run. Each video uses one script-generation
request and one sequential TTS request, then collects editorial/source and
reusable Wikimedia Commons images, renders the 15-second video, and stores it
in Supabase. The pending queue is capped at two jobs to avoid a large Gemini
burst and reduce pressure on the Gemini free-tier TTS quota.

The separate `.github/workflows/video-publisher.yml` workflow runs twice daily
(10:05 and 18:05 Tashkent time) and publishes at most one rendered video per
run. The publisher also enforces a maximum of two confirmed YouTube uploads
per Tashkent calendar day. GitHub scheduled runs can be delayed, and YouTube
may enforce a lower channel-specific upload limit.

When YouTube explicitly rejects an upload-init request with
`uploadLimitExceeded`, the publisher releases that claim because YouTube did
not accept the upload; the job remains retryable on a later scheduled run.
Ambiguous network outcomes remain blocked for manual reconciliation to avoid
duplicate posts.

Gemini's free-tier TTS quota can still be consumed by other applications using
the same API project. If TTS returns HTTP 429, restore quota or use a billing-
enabled project; the video job is retained for retry.


## Facebook Reels publishing

The scheduled publisher can distribute each rendered video to a connected Facebook Page using Meta Graph API Page Video Reels (`/{page_id}/video_reels`). It uses the Page access token and Page ID stored as GitHub Actions secrets, and requires Page `CREATE_CONTENT` task plus `pages_manage_posts`, `pages_read_engagement`, and `pages_show_list` permissions. The upload follows Meta's START -> binary upload -> FINISH flow and marks the generated video as AI-generated. Configure `FACEBOOK_PAGE_ID`, `FACEBOOK_PAGE_ACCESS_TOKEN`, and optionally `META_GRAPH_API_VERSION` before enabling Facebook publication. App Review / Advanced Access may be required when publishing for users outside app roles/testers.


## Telegram channel publishing

The scheduled publisher can send each rendered MP4 to a Telegram channel with the official Bot API `sendVideo` method. Create a bot with @BotFather, add it to the target channel as an administrator with the `can_post_messages` right, then configure GitHub Actions secrets `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` (the public channel username can be supplied as `@channelname`). The publisher sends a video with a short caption and AIVANTA article link. The Bot API currently documents a 50 MB limit for bot video uploads. Keep the bot token private; never paste it into chat or commit it to Git.
