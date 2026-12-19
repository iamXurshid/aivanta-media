# AIVANTA — AI Marketing OS

AIVANTA is building an affordable AI-powered marketing workspace that automates the repeatable work of a marketing agency for solo founders, creators, local businesses and agencies.

The current product focus is **marketing operations only**. The public Newsroom ingestion and scheduled publishing pipelines remain paused. The active Marketing Studio now includes a secure import bridge for existing published Newsroom articles; importing creates a draft and never publishes automatically.

## Product direction

AIVANTA brings the marketing workflow into one client-scoped workspace:

- Brand onboarding, audience, offer, positioning and tone of voice.
- AI marketing strategy, campaigns and content plans.
- Social posts, captions, hooks, Reels scripts and creative briefs.
- Content calendar, review and approval.
- Multi-account social publishing with per-destination status.
- Performance analytics and optimization recommendations.
- AI agents that perform repeatable tasks with explicit permissions and approval gates.

## Current implementation

- `/creative-studio.html`: AI image generation, timed video storyboards, individual scene-clip generation and asset review.\n- `/marketing-studio.html`: imports published Newsroom stories into a selected client's Marketing Studio as review-required drafts.\n- `netlify/functions/newsroom-integration.js`: workspace-membership protected, published-only Newsroom reader and idempotent draft importer.\n- `202612190001_newsroom_social_imports.sql`: per-client article import ledger preventing duplicate drafts.
- `netlify/functions/creative-studio.js`: Gemini image generation plus asynchronous ElevenLabs Video API jobs; completed MP4 scene clips are stored privately with signed previews.
- `202612180007_creative_production.sql`: private creative bucket and job ledger.
- `202612180008_video_scene_engine.sql`: provider task IDs, idempotency fields and private MP4 storage support.
- `202612180009_video_render_queue.sql`: final MP4 render queue and 1 GB storage limit.
- `202612180010_video_generation_batches.sql` and `netlify/functions/video-batch-worker.js`: capped batches of 1–10 clips; Netlify Scheduled Function submits one paid clip every two minutes on published deploys and supports pause/resume.

Image model defaults to `gemini-3.1-flash-image` (`AIVANTA_IMAGE_MODEL` can override it). Text generation defaults to `gemini-3.8-flash` (`AIVANTA_STRATEGY_MODEL` can override it). Scene video generation uses `veo-3.1-fast-generate-001` through ElevenLabs; configure `ELEVENLABS_API_KEY` and optionally `AIVANTA_VIDEO_MODEL` server-side. Each batch requires explicit confirmation and caps the number of paid clips at 1–10; one scene is submitted every two minutes. This is a clip-count ceiling, not a fixed dollar cap. Long storyboards expand into exact 4/8-second shots; generation is intentionally dispatched in user-confirmed batches of up to 10 paid clips (one submission every two minutes), rather than silently generating every scene. After all clips are approved, final MP4 assembly supports AI narration, timed/burned subtitles, approved background music, independently offset voiceover/subtitle/music tracks, trim/fade edits and saved shot ordering. Render duration is calculated from the trimmed source clips.

## Current implementation

- `/brand-strategy.html`: business profile and AI-generated 30-day marketing strategy.
- `/brand-os.html`: versioned brand identity system (positioning, voice, palette, typography, logo direction, visual language, brandbook outline and rebrand plan). Logo prompts are stored as briefs; actual image rendering and brandbook export are not yet connected.
- `netlify/functions/brand-os.js`: membership-scoped Gemini identity generation and saved asset briefs.
- `supabase/migrations/202612180005_marketing_strategy.sql`: saved strategy versions.
- `supabase/migrations/202612180006_brand_os.sql`: versioned identity and brand asset registry.

## Current implementation

- `/marketing-connections.html`: workspace/client setup and social account connections.
- `/marketing-studio.html`: client-scoped composer, connected-account selection, scheduling, approvals and delivery status.
- `netlify/functions/social-account-manager.js`: workspace-scoped social account management and first provider verification.
- `netlify/functions/marketing-publisher.js`: post creation, approval, cancellation and safe retry.
- `netlify/functions/marketing-publish-worker.js`: scheduled delivery worker.
- `supabase/migrations/202612180002_marketing_os_core.sql`: tenant-aware Marketing OS schema.
- `supabase/migrations/202612180003_social_credentials_vault.sql`: credential metadata and vault fields.
- `supabase/migrations/202612180004_marketing_publishing_engine.sql`: queue, leases and publication attempts.

## First publishing adapters

- Telegram: text, photo and video.
- YouTube: video upload from an allowlisted public HTTPS media host; uploads default to private.
- Instagram, Facebook, Threads, TikTok, LinkedIn and X are not yet live in this Marketing OS. Each requires its own official OAuth scopes, app permissions and provider adapter.

## Required setup

Apply migrations in order, after the existing AIVANTA core migration:

1. `202612180002_marketing_os_core.sql`
2. `202612180003_social_credentials_vault.sql`
3. `202612180004_marketing_publishing_engine.sql`
4. `202612180005_marketing_strategy.sql`
5. `202612180006_brand_os.sql`
6. `202612180007_creative_production.sql`
7. `202612180008_video_scene_engine.sql`
8. `202612180009_video_render_queue.sql`
9. `202612180010_video_generation_batches.sql`
10. `202612180012_audio_assets.sql`

Server-only Netlify variables:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `AIVANTA_TOKEN_ENCRYPTION_KEY` — base64-encoded 32-byte key; generate with `openssl rand -base64 32`.
- `AIVANTA_MEDIA_HOSTS` — comma-separated exact HTTPS hostnames allowed for YouTube source video downloads.
- `GEMINI_API_KEY` — server-side Gemini access for strategy, brand and image generation.
- `ELEVENLABS_API_KEY` — optional, required for paid scene video generation (eligible Pro+ workspace with Image & Video/Flows permissions).
- `AIVANTA_VIDEO_MODEL` — optional; defaults to `veo-3.1-fast-generate-001`.

Never expose service-role, provider or encryption keys in browser code or commit them to Git.

## Safety model

- Workspace and client membership are checked server-side.
- Client credentials are encrypted at rest and never returned by account-list APIs.
- Approval requirements are enforced before queue delivery.
- A worker timeout or expired lease is marked for reconciliation rather than blindly retried.
- Provider-specific capabilities are only advertised after the relevant adapter and scopes are implemented.

## Deployment status

A pull request is the current delivery vehicle. Do not treat the Marketing OS as deployed until the PR is merged, Netlify has deployed it, migrations have been applied, and real test accounts have passed connection and publishing tests.


### Long-form video shot expansion

Creative Studio now keeps the AI-generated storyboard compact (up to 40 narrative scenes) and deterministically expands it into provider-sized shots. Each shot is 8 seconds, with a final 4-second shot when needed, so requested runtimes from 1 to 60 minutes map to an exact clip timeline (for example, 50 minutes = 375 shots). Shot metadata includes sequential shot number, source narrative scene, shot index and exact timeline boundaries. Direct generation and capped batches use each shot's 4/8-second duration; final render duration is calculated from approved clip metadata. The UI previews the first 20 timeline shots to avoid rendering hundreds of scene cards at once. The batch remains capped at 10 paid shots and dispatches one shot every two minutes.


### Video post-production: narration, captions and soundtrack

Final FFmpeg assembly can generate narration from the storyboard script using ElevenLabs TTS, create and burn timed SRT captions, and optionally mix a client-approved MP3/WAV music asset at the user-selected background volume. Creative Studio saves timeline order for the first 20 visible shots, per-shot narration and subtitle text, and soundtrack level. The timeline editor saves the order of the first 20 visible shots, narration, subtitle text, trim-in/trim-out, per-shot fade and music level. A no-cost in-browser timeline preview plays approved clips in saved order without creating another provider job. Editors can drag-and-drop the first 20 shots, retain numeric order controls, and preview an individual approved shot. Low-resolution FFmpeg preview and full-quality final render are separate modes. Configure GitHub Actions secrets `ELEVENLABS_API_KEY` and `AIVANTA_VOICE_ID`; optional model override `AIVANTA_TTS_MODEL`. Background music can be uploaded from Creative Studio (MP3/WAV, max 3 MB), is saved privately and must be approved before use. The migration `202612180012_audio_assets.sql` expands allowed bucket MIME types.


### Video editor completion scope

The timeline has VIDEO, VOICEOVER, SUBTITLES and MUSIC lanes. Voiceover, subtitle and music start offsets are independently editable and checked against the project runtime; music volume is independently adjustable. Shot trim-in/trim-out, fade-to-black, first-20-shot drag ordering, numeric order fallback, individual shot preview and sequential browser preview are supported. The browser preview honors shot trim points. Final export normalizes all clips to a consistent 30 fps H.264/AAC stereo stream (including silent audio for clips without an audio stream), preserves original scene audio, and mixes voiceover/music. Shorts/Reels/TikTok export at 1080×1920; long-form exports at 1920×1080. Render outputs are revisioned so saving edits enables a fresh render. The FFmpeg smoke test runs in pull-request CI; it does not replace a live provider/Supabase end-to-end test.
