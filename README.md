# AIVANTA MVP

Static editorial landing page, ready for Netlify deployment.

## Open source
AIVANTA is released under the MIT License. See the LICENSE file for the full license text.

The MIT License applies to this repository's original project code and documentation. Third-party dependencies, services, trademarks, and externally supplied assets remain subject to their own terms and licenses.

## Deploy
1. Upload the project files to GitHub.
2. Import this repository into Netlify.
3. Build command: leave blank. Publish directory: .

## Supabase
Run supabase_schema.sql in the Supabase SQL Editor to create the articles table. Public visitors can only read published articles. Add trusted writes later through server functions; never expose a service-role key in browser code.

## Current site features
- Published articles are loaded through the Netlify articles function from Supabase.
- Homepage includes a dynamic latest-story hero, article cards, category filtering, and search.
- Article detail pages show article text, hero image when available, and source links.
- Newsletter signup remains a placeholder until a provider is connected.

## SEO setup
- Homepage includes canonical URL, Open Graph, Twitter summary metadata, and NewsMediaOrganization structured data. The canonical host is set at runtime.
- Article pages update title, canonical URL, Open Graph/Twitter metadata, and NewsArticle JSON-LD when an article is loaded.
- /robots.txt and /sitemap.xml are served dynamically by Netlify Functions; the sitemap lists the homepage and published article slugs from Supabase.
- Sitemap generation uses the public anon/publishable key. It never uses the Supabase service-role key.

## Netlify article API configuration
The netlify/functions/articles.js endpoint reads published articles from Supabase using a public anon/publishable key. In Netlify site environment variables, set SUPABASE_URL and SUPABASE_ANON_KEY (or SUPABASE_PUBLISHABLE_KEY). Never set the service-role key for this public read endpoint. The endpoint returns published articles only, ordered newest-first, capped at 50 and cached for 60 seconds.

## RSS Source Monitor history
- Analytics dashboard includes live RSS feed checks and optional 24-hour history (check counts, failures, last success, consecutive failure streak).
- To enable history, run rss_monitor_schema.sql in Supabase SQL Editor. Then configure Netlify server environment variables SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for the RSS monitor function only. The service-role key must remain server-side and never be added to browser code.
- History writes are throttled to one record per feed per minute. Without these server-side variables, live feed checks still work, but history is disabled.

## Telegram RSS alerts
- Alerts fire after three consecutive recorded failures for a feed and send a recovery notification when it returns to healthy.
- Configure Netlify server-side environment variables: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID, alongside the existing Supabase service-role settings.
- Run the updated rss_monitor_schema.sql in Supabase to create the private alert-state table. Keep service-role credentials and Telegram token out of browser code and Git.
- AI diagnosis is not part of this alert implementation yet.

## Newsroom AI quota protection
- The scheduled scout/publish job runs every 2 hours (12 scheduled runs/day), rather than every 5 minutes.
- Push events are disabled to prevent code changes from consuming Gemini quota; use workflow dispatch for manual checks.
- Each run makes at most one request per configured Gemini model. Daily-quota HTTP 429 responses stop AI generation/publishing immediately; transient limits may move to the single fallback model.
- A successful workflow run is not proof of publication. Confirm a Published: log line or a newly published Supabase row.

## Reuters RSS source replacement
- Reuters' legacy feeds.reuters.com RSS endpoint is retired/unavailable. A Google News RSS search restricted to Reuters technology replaces it in both publisher and dashboard monitor.
- The newsroom date parser also accepts dc:date and generic date when they contain a parseable timestamp.

## Follower news submissions & Telegram moderation

1. Run follower-submissions-schema.sql in Supabase SQL Editor (adds source_label and private news_submissions queue table).
2. Set Netlify server-only environment variables: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (moderation group chat ID), TELEGRAM_ADMIN_IDS (comma-separated numeric Telegram user IDs allowed to approve/cancel), TELEGRAM_WEBHOOK_SECRET (random 32+ character token), GEMINI_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and AIVANTA_SITE_URL (set to https://gregarious-sable-1fb7d9.netlify.app). Never expose the bot token, webhook secret, Gemini key, or service-role key in frontend files.
3. After Netlify deploy, set the Telegram webhook to https://gregarious-sable-1fb7d9.netlify.app/.netlify/functions/telegram-moderation, using Telegram Bot API setWebhook with secret_token equal to the configured webhook secret and allowed updates callback_query. Example (replace the placeholders; do not commit the token): https://api.telegram.org/botYOUR_BOT_TOKEN/setWebhook?url=https://gregarious-sable-1fb7d9.netlify.app/.netlify/functions/telegram-moderation&secret_token=YOUR_WEBHOOK_SECRET&allowed_updates=%5B%22callback_query%22%5D.
4. Public homepage includes Submit News. Submission is saved and sent to Telegram with ACCEPT/CANCEL buttons. Only IDs listed in TELEGRAM_ADMIN_IDS can act on them. ACCEPT invokes Gemini, publishes immediately, and labels the article With Follower; CANCEL prevents publishing.

Security note: The webhook rejects requests without a matching secret token. Keep news_submissions without public RLS policies; Netlify functions access it via service role.


## Automatic 15-second social video pipeline

The video pipeline is added in `automation/video-pipeline.mjs` and `automation/social-publish.mjs`. It scans published articles, creates one private queue record per article, generates an English 15-second script with Gemini, creates narration with Google Cloud Text-to-Speech, renders a vertical MP4 with FFmpeg, stores it in Supabase Storage, and independently attempts publication to YouTube, Instagram and TikTok.

### One-time Supabase setup

1. Run `video_pipeline_schema.sql` in the Supabase SQL Editor.
2. Run `video_platform_tokens.sql` in the Supabase SQL Editor.
3. Create a Storage bucket named `aivanta-videos` and make it public so Instagram can fetch the video URL. Do not store credentials or private source material in this bucket.
4. Keep Row Level Security enabled on the two video tables. They intentionally have no public policies.

### GitHub Actions secrets

Required for video generation:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `GEMINI_API_KEY`
- `GOOGLE_TTS_API_KEY` (enable the Google Cloud Text-to-Speech API)

Optional platform credentials; a platform is skipped until its credentials are present:
- YouTube: `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN`. Enable YouTube Data API v3 and authorize the channel with the `youtube.upload` OAuth scope.
- Instagram: `INSTAGRAM_USER_ID`, `INSTAGRAM_ACCESS_TOKEN`. The account must be an Instagram professional account with publishing permissions and the appropriate Meta app setup. The video must be publicly reachable.
- TikTok: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `TIKTOK_ACCESS_TOKEN`, `TIKTOK_REFRESH_TOKEN`. The TikTok app needs Content Posting API and approved `video.publish` scope. The account must authorize the app.

Optional GitHub Actions variable:
- `META_GRAPH_API_VERSION` (for example, the currently supported Graph API version for your Meta app).

### How it runs

- `.github/workflows/video-automation.yml` checks every 10 minutes and can also be run manually.
- Each article is queued once; platform results are stored independently in `video_publications`.
- Failed platform posts do not undo successful posts on the other platforms. A failed platform can retry up to five times.
- YouTube uploads use public privacy settings. Instagram publishes as a Reel. TikTok requests `PUBLIC_TO_EVERYONE`.
- If the TikTok app has not passed the required audit, TikTok may restrict posts to private or reject public posting. Public TikTok posting is not considered active until the app and scope are approved.
- The current renderer uses the article hero image when available, otherwise a branded dark motion background. It does not download copyrighted news footage.

### Enablement checklist

1. Merge the video-pipeline branch into the default branch after reviewing the changes.
2. Apply both SQL files and create the public Storage bucket.
3. Add the required GitHub Actions secrets and platform OAuth credentials.
4. Run the workflow manually with one test article and verify each platform result in `video_publications`.
5. Confirm TikTok's app audit and public-posting permission before treating TikTok as fully public.


### Agent Manager integration
- The social publisher now registers a managed `Social Media Distributor` agent in the AIVANTA workspace and records each distribution invocation in `agent_runs`.
- Pausing this agent in the Agent Manager skips the next scheduled social publication run.
- This integration depends on the Core and Agent Manager migrations and owner bootstrap from PR #3. Apply those before running the social publishing workflow if you want unified agent monitoring and pause controls.


## AIVANTA Full Ecosystem Foundation

- Platform Control Center: `/platform.html`
- AI Agent Manager: `/agents.html`
- Architecture: `docs/architecture/ECOSYSTEM.md`
- Environment and rollout checklist: `docs/operations/ENVIRONMENT.md`
- Additive Core migration: `supabase/migrations/202612150001_aivanta_core.sql`
- Agent Manager migration: `supabase/migrations/202612150002_agent_manager.sql`
- Health endpoint: `/.netlify/functions/health`

The Core migration creates workspace, membership, agent, run, content-asset, revenue, reward-ledger and audit foundations. The Agent Manager migration adds retry/usage fields and the service-role-only atomic queue claim function. Apply migrations only after reviewing the target Supabase project.

The owner bootstrap script creates the initial AIVANTA workspace and owner membership. Before running it, create the intended Supabase Auth user and replace the placeholder administrator email in `supabase/bootstrap_owner.sql` with the confirmed account email.

The Agent Manager requires server-side Netlify variables `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `GEMINI_API_KEY`. Optionally set `AIVANTA_ALLOWED_ORIGIN` to the exact deployed origin. Never expose service-role or provider secrets in browser code.

Manual agent tasks are queued and processed by a scheduled Netlify worker (up to three tasks per invocation). Cost estimates remain unset unless per-million-token rates are configured for each agent.


## Video narration without cloud TTS billing
The scheduled short-video workflow uses eSpeak NG installed on its GitHub Actions runner for local narration. It does not require a Google Cloud billing account or `GOOGLE_TTS_API_KEY`. The voice is functional but more synthetic/robotic than premium neural TTS services. Gemini script generation still uses `GEMINI_API_KEY`.


## AIVANTA Social — creator platform MVP

The social experience is available at `/social.html` and shares the existing AIVANTA Supabase project without replacing the editorial newsroom.

- One creator account and profile per authenticated user.
- Unified posts: text, photos, Reels/short video, long video and articles.
- For You, Following and Latest feed modes; a dedicated Reels view.
- Creator discovery and public profiles, follow/unfollow, likes, comments, bookmarks and notifications.
- User media uploads to the `aivanta-social` Storage bucket.
- RLS policies scope user writes, private bookmarks, notifications and media uploads.

### Social database setup

Apply the Social migrations in filename order in the Supabase SQL Editor:

1. `supabase/migrations/202612160004_social_creator_platform.sql` — profiles, posts, follows, likes, comments, bookmarks, notifications and RLS.
2. `supabase/migrations/202612170003_recommendation_engine_v2.sql` — first-party recommendation events and privacy-scoped event policies.
3. `supabase/migrations/202612170005_creator_analytics_v2.sql` — Creator Studio analytics RPC.
4. `supabase/migrations/202612180001_creator_analytics_period_fix.sql` — ensures Top Posts obeys the selected 7–90 day reporting window.

Enable Supabase Auth email sign-up and configure the intended redirect URLs, deploy the web branch through Netlify, then open `/social.html`. Test with two separate user accounts before public launch. The For You feed ranks a bounded recent candidate set using first-party engagement signals, freshness, popularity, creator affinity, followed accounts and creator diversity. Its ranked candidate snapshot is held while the user pages through that feed, preventing newly published posts from shifting later pages.

The Social MVP supports original media uploads up to 100 MB. It does not yet include adaptive video transcoding, automated content moderation, direct messages, live streaming or a trained machine-learning recommendation model. The recommendation engine is a client-side, rules-based ranking system; it should not be described as an Instagram-scale ML model. The existing Newsroom and scheduled publishing workflows are unchanged.


## AIVANTA Marketing OS — multi-client foundation

The additive Marketing OS schema is introduced in `supabase/migrations/202612180002_marketing_os_core.sql`. Apply it after the Core migration (`202612150001_aivanta_core.sql`). It adds agency-managed client brands, per-client social account records, campaigns, canonical posts, per-destination publication jobs and an append-only attempt history.

- Architecture and delivery plan: `docs/architecture/MARKETING_OS.md`
- Each client belongs to a workspace; membership-scoped RLS prevents cross-workspace reads.
- Social account access/refresh tokens are represented only as encrypted ciphertext fields. The application must encrypt tokens server-side with an environment-held key before writing them; browser roles cannot select those columns.
- Browser access is read-only in this foundation. Mutations, OAuth token handling and publishing must go through authenticated server APIs.
- This migration does not change the legacy `video_platform_tokens` or existing Newsroom/Social publishing workflows. Tenant-aware OAuth and the client-scoped publishing worker are subsequent implementation phases.


### Per-client social credentials (BYO token)

Apply `supabase/migrations/202612180003_social_credentials_vault.sql` after the Marketing OS core migration. Open `/marketing-connections.html` to create client brands and store each client's own platform credential bundle. The Netlify Function encrypts credentials with AES-256-GCM; the browser only receives account metadata.

Before using the credential vault, set the server-only Netlify environment variable `AIVANTA_TOKEN_ENCRYPTION_KEY` to a fresh base64-encoded 32-byte key (generate with `openssl rand -base64 32`). Never expose this key to client-side variables or commit it. The server helper `getSocialAccountCredentials(accountId)` decrypts credentials for trusted platform adapters. The first publishing-engine slice supports Telegram text/photo/video and YouTube video uploads. Provider scopes and token validity still need platform-specific verification; other platforms remain queued until their adapters are added.


### Marketing Studio and Publishing Engine

Apply `supabase/migrations/202612180004_marketing_publishing_engine.sql` after migrations 002 and 003. Open `/marketing-studio.html` to create a post, select one or more connected accounts, schedule it and review each destination's status.

Use the Verify action in Connections before publishing: Telegram checks the bot token and channel posting permission; YouTube checks the OAuth token and selected channel. The scheduled Netlify worker at `netlify/functions/marketing-publish-worker.js` claims due publications atomically. Telegram supports bot-token delivery of text, photos and videos. YouTube supports video uploads using an OAuth access token; uploaded videos default to **private**. Set `AIVANTA_MEDIA_HOSTS` to a comma-separated allowlist of exact public HTTPS hostnames for YouTube source videos (the configured Supabase project hostname is allowed automatically). Keep `AIVANTA_TOKEN_ENCRYPTION_KEY` and `SUPABASE_SERVICE_ROLE_KEY` server-side only.

Client approval is enforced before the worker can claim a publication. Definite provider failures can be retried from the Studio. Ambiguous timeouts and expired worker leases are held in `review_required` to avoid accidental duplicate posts. Expired OAuth tokens are not refreshed automatically in this first slice; reconnect the account when its status changes to `reauthorization_required`.

Only Telegram and YouTube have publishing adapters in this release. Instagram, Facebook, Threads, TikTok, LinkedIn and X require their own official OAuth scopes, app permissions and publishing adapters before live publishing is available.
