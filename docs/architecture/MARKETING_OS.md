# AIVANTA Marketing OS — architecture and rollout

## Product boundary

AIVANTA Marketing OS is the multi-client operating layer for social-media agencies and in-house marketing teams. It unifies client workspaces, connected social accounts, content production, approval, scheduling, publishing, AI agents and analytics. AIVANTA Social remains a first-party destination, not a replacement for external platforms.

## Repository baseline (audited 2026-12-18)

Already present:
- Supabase Core: workspaces, workspace_members, ai_agents, agent_runs, content_assets and audit_events.
- Agent Manager UI/API and a scheduled worker for queued Gemini tasks.
- Existing video generation and a platform publisher with per-platform idempotency/reconciliation.
- YouTube OAuth start/callback/status/disconnect endpoints.
- Telegram and X publisher workflows.
- AIVANTA Social creator platform and recommendation/analytics migrations.

Gaps that prevent agency SaaS use:
1. Legacy `video_platform_tokens` is keyed by platform, so it cannot represent many clients' separate accounts on the same platform.
2. Legacy YouTube callback upserts by platform and disconnect deletes by platform; this is a single-connection flow, not a tenant-aware connection flow.
3. `authorize()` in `netlify/functions/_shared/aivanta.js` checks `admin_users`, so it is an admin gate rather than a general workspace-membership authorization layer.
4. Current publishing jobs are newsroom/video oriented; there is no client-scoped content calendar, campaign, approval workflow or publication ledger.
5. Current agent prompts are generic text tasks. They do not yet have a permissioned tool/action layer for scheduling or publishing client content.

## Target domain model

- `workspaces`: agency or business organization boundary.
- `workspace_members`: owner/admin/editor/analyst/viewer membership.
- `workspace_clients`: each brand/customer managed by the workspace; timezone, brand profile and approval policy.
- `social_accounts`: one row per connected client channel; token ciphertext encrypted server-side, never exposed to the browser.
- `marketing_campaigns`: campaign brief, objective, time range and state.
- `marketing_posts`: canonical content plus platform-specific variants and media metadata.
- `marketing_publications`: one destination delivery per post/account; schedule, approval state, idempotency key and confirmed external result.
- `marketing_publication_attempts`: append-only delivery attempt/reconciliation history.
- Existing `ai_agents` and `agent_runs`: reusable agent registry and observability.

The additive schema is introduced in `supabase/migrations/202612180002_marketing_os_core.sql`; per-client bring-your-own-token support is added by `supabase/migrations/202612180003_social_credentials_vault.sql`. It does not modify or remove legacy tables. Client data is scoped through workspace membership. Browser roles receive read-only access; mutations and all token handling go through trusted server functions. Authenticated users cannot select token ciphertext.

### Bring-your-own-credentials flow

Each agency/client obtains credentials from the relevant platform's developer portal and enters the credential bundle in `/marketing-connections.html`. The server validates JSON shape and size, encrypts the complete bundle using AES-256-GCM, and stores only the authenticated ciphertext in `social_accounts.access_token_ciphertext`. The list API returns metadata only, never credential values. `getSocialAccountCredentials(accountId)` in `netlify/functions/_shared/aivanta.js` is the server-only decryption helper intended for platform publishing adapters. The current connection UI stores credentials; it does not yet verify provider scopes or perform a real publish test. Do not paste account passwords, 2FA codes or recovery codes.

Required Netlify server environment: `AIVANTA_TOKEN_ENCRYPTION_KEY` (base64-encoded 32-byte key; generate with `openssl rand -base64 32`). Never expose it to browser build variables or commit it to Git.

## Publishing state machine

```text
draft -> in_review -> approved -> queued -> publishing -> published
                   |                         |-> failed (definite failure; retry policy)
                   |                         |-> review_required (ambiguous external outcome)
                   |-> rejected
queued -> awaiting_approval (when client approval is required)
queued / awaiting_approval -> cancelled
```

Each post may create multiple publication rows, one for each selected connected account. One channel's failure must not block successful delivery to other channels. Use an idempotency key per post and destination. Never blindly retry an ambiguous timeout: reconcile with the platform first.

## AI agent contract

Agents may draft copy, create platform variants, propose a calendar and summarize performance. Publishing is a separate privileged action. The agent must:
- operate only inside its assigned workspace/client;
- use only connected accounts explicitly selected for the task;
- obey client timezone, platform limits and approval_required;
- create a preview and await approval when required;
- publish only through the same idempotent publication service used by manual scheduling;
- record run ID, publication IDs and outcome summaries, never access tokens.

A natural-language instruction such as “plan next week's content” should first create a proposed plan. It must not publish immediately unless the user has explicitly enabled auto-approval/auto-publish for that client and platform.

## Delivery sequence

1. **Foundation (this change):** tenant-aware client/channel/campaign/post/publication schema, per-client BYO credential vault and security boundaries.
2. **Workspace API:** membership-aware auth helper, client CRUD, safe social-account list/connect/disconnect endpoints.
3. **Connectors:** per-client OAuth/token lifecycle for one platform at a time. Start with Telegram bot/channel and YouTube; then Meta (Instagram/Facebook/Threads), TikTok, LinkedIn and X according to app review/scopes.
4. **Calendar + composer:** canonical post, per-platform variants, media, preview, approval and scheduling.
5. **Publishing engine (this change):** composer, per-destination queue, atomic worker leases, approval gates, Telegram photo/video/text delivery and YouTube video upload.
6. **More connectors:** per-client OAuth/token lifecycle and provider adapters for Meta (Instagram/Facebook/Threads), TikTok, LinkedIn and X according to app review/scopes.
7. **Agent tools:** plan, draft, adapt, schedule and publish actions with strict client scope and approval checks.
8. **Analytics + billing:** per-client delivery/engagement reporting, seats, connected-account limits and usage metering.

## Security and operations

- Add `AIVANTA_TOKEN_ENCRYPTION_KEY` (32-byte key, base64 encoded) only to Netlify server environment. Encrypt/decrypt tokens using authenticated encryption (AES-256-GCM) in server code. Never put tokens in browser JS, logs, agent prompts or `agent_runs` output.
- Keep the Supabase service-role key server-side only.
- Require workspace membership and role checks for every client API. Do not rely on client_id supplied by the browser without verifying membership.
- OAuth state must be one-time, expiring and bound to both user and client.
- Validate platform/account identity during OAuth callback before saving a connection.
- Use platform-specific scopes and app-review status; a connected account is not automatically eligible for public publishing.
- Newsroom and article-driven publishing workflows are paused and excluded from the active product. Retain their source only for possible future restoration.

## MVP acceptance criteria

- One agency workspace can manage at least two client brands.
- Each client can connect multiple accounts, including two different Instagram accounts under two different clients.
- No client can read another client's account metadata or content.
- Authenticated browser users cannot read token ciphertext.
- A post can target multiple accounts, with independent delivery states.
- Required approval blocks the publishing worker until approval is recorded.
- Duplicate worker invocations do not create duplicate platform posts.
- An ambiguous external API outcome is held for reconciliation, not blindly retried.


## Publishing engine implementation

The first publishing-engine slice is implemented by:
- `supabase/migrations/202612180004_marketing_publishing_engine.sql`: lease fields and `aivanta_claim_marketing_publications` RPC. The RPC claims due rows atomically with `FOR UPDATE SKIP LOCKED`; expired worker leases are moved to `review_required` because the provider may already have accepted the post.
- `netlify/functions/marketing-publisher.js`: membership-scoped composer API, per-account publication creation, approval/rejection/cancellation and safe retry of definite failures.
- `netlify/functions/marketing-publish-worker.js`: scheduled queue worker. Telegram supports text/photo/video. YouTube supports video uploads from allowlisted HTTPS media hosts; default YouTube privacy is `private`.
- `social-account-manager.js` includes a Verify action: Telegram checks the bot and chat membership/posting permission; YouTube checks the OAuth token against the authenticated channel list.
- `/marketing-studio.html`: client-scoped composer, connected-account selection, approval controls and publication status view.

Apply migration `202612180004_marketing_publishing_engine.sql` after migrations 002 and 003. Keep `AIVANTA_TOKEN_ENCRYPTION_KEY` server-only. For YouTube media, configure `AIVANTA_MEDIA_HOSTS` as a comma-separated list of exact public HTTPS hostnames; the Supabase project hostname is also allowed automatically. The worker only processes approved or not-required posts. A timeout/expired lease becomes `review_required` and is not automatically retried. Definite provider failures may be retried from the Studio UI after the connected account is healthy.

This is not yet a universal connector release: Telegram and YouTube are the first implemented adapters. Other platforms remain stored/queued only until their official provider-specific adapters, OAuth scopes and app reviews are implemented. YouTube upload requires a valid OAuth access token and a public video URL hosted on an allowlisted domain. The first version does not refresh expired provider tokens automatically. Use Verify from the Connections UI before scheduling the first post for Telegram or YouTube.


## Current product direction: replace agency busywork

The active product is not a news publisher or editorial website. It is an affordable AI marketing operating system for individual businesses, creators and agencies. The value proposition is to make repeatable agency work self-serve at a low monthly price while keeping human approval and platform permissions explicit.

### Core customer workflow

1. **Brand onboarding:** business profile, products/services, target audience, location, competitors, brand voice, visual identity, goals and restrictions.
2. **Marketing strategist:** generate positioning, content pillars, campaign ideas, offers, channel mix and a 30-day plan from the brand profile.
3. **Content production:** generate platform-specific posts, captions, hooks, short-video scripts, creative briefs and image/video assets.
4. **Calendar and approvals:** organize content by campaign, date and channel; allow client review, comments, edits and approval.
5. **Distribution:** publish approved variants to the client's own connected accounts, respecting each platform's API capabilities and scopes.
6. **Performance analyst:** summarize reach, engagement, leads and conversions where APIs provide the data; recommend the next actions.
7. **Agency operations:** multi-client dashboard, reusable templates, team roles, client portal, task tracking, reporting and usage-based billing.

### Product principles

- One business owner should be able to onboard a brand and get a useful first marketing plan without hiring an agency.
- AI output is a draft until the user approves it; optional auto-approval is an explicit per-client setting.
- Never claim a social platform is supported until its official OAuth and publishing/analytics adapters are implemented and tested.
- Keep workspaces and client data isolated. Every agent task and tool call carries workspace and client scope.
- Pricing should be accessible to small businesses; expensive model calls and media generation need quotas, transparent usage and lower-cost defaults.
- Build the repeatable agency workflow first. Do not expand into editorial/news publishing in the current roadmap.

### Next implementation milestones

1. Brand onboarding and persistent brand profile, with a guided setup flow.
2. AI Marketing Strategist that converts a brand profile into a campaign and 30-day content calendar.
3. Content Studio with platform variants, brand voice, reusable templates and creative asset generation.
4. Client approval portal, comments and revision requests.
5. Provider-specific OAuth and publishing connectors beyond Telegram/YouTube.
6. Marketing analytics, lead tracking, recurring reports and pricing/usage limits.


## Brand OS implementation (2026-12-18)

- `brand-strategy.html` and `netlify/functions/brand-strategy.js` provide client-scoped business onboarding and versioned AI marketing strategies.
- `brand-os.html` and `netlify/functions/brand-os.js` generate a versioned identity specification: positioning, mission/vision, values, personality, tone of voice, HEX palette, typography directions, logo system, visual language, brand applications, brandbook outline and rebrand migration plan.
- `supabase/migrations/202612180005_marketing_strategy.sql` stores strategy versions; `202612180006_brand_os.sql` stores identity versions and creative asset briefs.
- Logo concepts are currently saved as prompt briefs only. Image generation, font licensing verification, downloadable brandbook export and asset storage integration remain unimplemented. Do not present a prompt brief as a rendered logo.
- AI identity output is saved as a draft. It is not an approved brand system until reviewed by the client.


## Creative Production OS implementation (2026-12-18)

- `/creative-studio.html` provides a client-scoped image generator, timed video storyboard builder, scene review, capped batch controls and final MP4 rendering.
- `netlify/functions/creative-studio.js` generates still images with Gemini, stores them in the private `aivanta-creative-assets` bucket, and provides short-lived signed previews.
- Individual 8-second scene clips use the ElevenLabs Image & Video API with Veo 3.1 Fast. The provider task ID is stored and polled asynchronously. Completed MP4 clips are copied to private Supabase Storage and remain in review until approved.
- A user can queue a batch of 1–10 new clips. `netlify/functions/video-batch-worker.js` submits at most one clip every two minutes, stops at the confirmed batch limit, and supports pause/resume. Each batch requires an explicit user confirmation because it may consume paid provider credits. This is a clip-count ceiling, not a guaranteed USD ceiling; actual cost depends on model and settings.
- The batch worker is a Netlify Scheduled Function (every two minutes, UTC) and requires server-only `ELEVENLABS_API_KEY`. Netlify scheduled functions only execute on published deploys, have a 30-second execution ceiling, and are not automatically run by an open PR or Deploy Preview. The worker's provider request timeout is kept below that ceiling. The provider API requires an eligible Pro-or-higher workspace and Image & Video/Flows permission. Configure optional `AIVANTA_VIDEO_MODEL` server-side.
- `202612180007_creative_production.sql` creates the private media bucket and generation ledger. `202612180008_video_scene_engine.sql` extends it for asynchronous provider tasks. `202612180009_video_render_queue.sql` enables final render jobs. `202612180010_video_generation_batches.sql` adds capped batch records and links scene jobs. Apply these in order after any preceding migrations.
- After every scene has an approved clip, the API queues a final montage. `automation/video-render-worker.mjs` uses FFmpeg to concatenate/re-encode approved clips and upload a private MP4 for review. `.github/workflows/video-render-worker.yml` runs every 10 minutes and requires GitHub Actions secrets `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
- Long-form storyboards are expanded into exact 4/8-second shots. Users choose the number of shots to generate per batch; the final MP4 duration is calculated from approved clip metadata. AI voiceover, timed subtitle burn-in and approved background music mixing are implemented in final assembly. Brandbook PDF export remains future work.
- Default text model: `gemini-3.8-flash`; default image model: `gemini-3.1-flash-image`. Override via server-only Netlify variables `AIVANTA_STRATEGY_MODEL` and `AIVANTA_IMAGE_MODEL`. Verify model access/quota in the Gemini account before production generation.


### Long-form video shot expansion

Creative Studio now keeps the AI-generated storyboard compact (up to 40 narrative scenes) and deterministically expands it into provider-sized shots. Each shot is 8 seconds, with a final 4-second shot when needed, so requested runtimes from 1 to 60 minutes map to an exact clip timeline (for example, 50 minutes = 375 shots). Shot metadata includes sequential shot number, source narrative scene, shot index and exact timeline boundaries. Direct generation and capped batches use each shot's 4/8-second duration; final render duration is calculated from approved clip metadata. The UI previews the first 20 timeline shots to avoid rendering hundreds of scene cards at once. The batch remains capped at 10 paid shots and dispatches one shot every two minutes.


### Video post-production: narration, captions and soundtrack

Final FFmpeg assembly can generate narration from the storyboard script using ElevenLabs TTS, create and burn timed SRT captions, and optionally mix a client-approved MP3/WAV music asset at the user-selected background volume. Creative Studio saves timeline order for the first 20 visible shots, per-shot narration and subtitle text, and soundtrack level. Clip trimming and per-shot fade-to-black effects are applied during render. A no-cost in-browser preview plays approved clips in saved timeline order without another provider job; the first 20 shots support drag-and-drop reordering and individual shot preview; low-resolution FFmpeg preview and full-quality final render remain separate. Creative Studio's timeline editor persists shot order (first 20 visible shots), per-shot narration and subtitle text, and soundtrack level. Reordering affects final assembly; the provider-generated visual clips are not regenerated by text edits. Clip trimming and per-shot fade-to-black effects are applied during render. A no-cost in-browser preview plays approved clips in saved timeline order without another provider job; low-resolution FFmpeg preview and full-quality final render remain separate. Configure GitHub Actions secrets `ELEVENLABS_API_KEY` and `AIVANTA_VOICE_ID`; optional model override `AIVANTA_TTS_MODEL`. Background music can be uploaded from Creative Studio (MP3/WAV, max 3 MB), is saved privately and must be approved before use. The migration `202612180012_audio_assets.sql` expands allowed bucket MIME types.


### Multi-track editor and render hardening

- Creative Studio exposes separate VIDEO, VOICEOVER, SUBTITLES and MUSIC lanes. Voiceover, subtitle and music offsets are persisted in `video_plan.track_settings`; offsets are validated against the project runtime and soundtrack level remains independently adjustable.
- Saving edits increments `video_plan.edit_revision`; each final/preview render uses a revision-aware idempotency key, and output assets retain the revision that produced them. A fresh final export is offered after edits change.
- The browser timeline preview uses a player scoped to each plan and applies per-shot trim-in/trim-out during playback.
- The worker probes source clips, normalizes all scenes to a common 30 fps H.264 / AAC stereo profile, adds a silent audio stream when a source clip has none, and preserves original scene audio while mixing offset voiceover and looping/offset music. Subtitle offsets are applied before SRT burn-in.
- Shorts/Reels/TikTok render portrait 1080×1920; other long-form formats render landscape 1920×1080. Large final MP4s stream from disk to private Storage.
- `automation/video-render-smoke-test.mjs` creates mixed-dimension clips (with and without audio), then validates normalization, original audio + voiceover + music mixing, subtitle burn-in and output streams. The PR workflow runs it with FFmpeg installed.
- A successful smoke test validates the local FFmpeg pipeline contract only. A real provider-to-storage end-to-end render still requires configured secrets, deployed workers, applied migrations and approved generated clips.


## Newsroom Integration (Stage 5)

- The Newsroom RSS ingestion/publishing pipeline remains paused; this bridge does not restart scheduled ingestion.
- Marketing Studio reads only rows where `articles.status = 'published'`, after validating the caller's workspace membership for the selected client.
- Search and category filters are supported. Article image URLs are accepted only as HTTPS URLs without embedded credentials.
- Import creates a `marketing_posts` row with `content_type='article'`, `status='draft'`, and `approval_status='pending'`. The source article ID, category, source URLs and source path are retained in `platform_variants.newsroom`.
- `newsroom_social_imports` enforces one import per article per client and one mapping per marketing draft. The API checks the ledger before creating a draft and reconciles a concurrent duplicate insert.
- No social account is selected, no publication is queued, and no external platform is called by the import action. A human must review/adapt the draft and use the existing Marketing Studio approval/publishing flow.
- Apply `202612190001_newsroom_social_imports.sql` after the Newsroom `articles` table and Marketing OS `marketing_posts` table exist. It has been added to the repository but has not been applied.
