# AIVANTA 2.0 — Delivery Roadmap

## Product objective
Turn AIVANTA from a set of scheduled content scripts into a measurable media operation: discover credible stories, produce useful editorial assets, distribute each asset safely to connected destinations, grow a real audience, and only then monetize measurable value.

## Current baseline verified in the repository
- Static public newsroom site and Netlify Functions.
- RSS → Gemini → Supabase article workflow (automation/newsroom.mjs), scheduled every two hours.
- Telegram article publisher (automation/telegram-news-publisher.mjs), scheduled every ten minutes.
- Gemini + TTS + FFmpeg short-video pipeline (automation/video-pipeline.mjs), scheduled twice daily.
- Social publisher (automation/social-publish.mjs) for configured destinations, scheduled hourly after PR #42.
- Supabase tables for articles, video jobs/publications, Telegram article publication ledger, and agent observability.
- Uzbek support-group operations report (automation/telegram-support-report.py), scheduled twice daily.
- PR #42 reviewed and merged as commit 826faeb7b0773af26f81f3bd5eb14ef27072f260. Its Actions checks for newsroom and short-video automation completed successfully. This verifies workflow/syntax checks, not successful live uploads to every social platform.

## Guiding rules
1. Never claim a post was published unless the destination API confirms success and a permalink or external ID is stored.
2. Keep generation, review, rendering and publication as separate states.
3. A failure on one destination must not block other destinations.
4. Use idempotency per asset and destination; ambiguous API outcomes require reconciliation, not blind retries.
5. Prefer original article imagery; reject generic placeholders and unrelated logos.
6. Never invent facts, quotes, metrics, audience growth or revenue. Label missing metrics as unavailable.
7. Keep provider secrets server-side. Never print tokens or service-role keys in logs.
8. Keep automation costs bounded with per-run quotas, queue limits and retry ceilings.

## Workstreams and acceptance criteria

### 0. Reliability baseline — first
- [x] Review and merge PR #42: YouTube daily cap is isolated from other platforms; publisher schedule is hourly; Uzbek report includes backlog and failures.
- [ ] Verify actual platform credentials and API permissions from live workflow runs; report each platform as connected / missing / unauthorized / quota-limited.
- [ ] Add repeatable validation for all scheduled scripts and report queries.
- [ ] Reconcile stale publishing / review_required records without creating duplicate posts.

### 1. Newsroom quality
- Normalize source metadata (publisher, canonical URL, published time, fetched time, category).
- Add canonical-URL and semantic duplicate checks, not slug-only checks.
- Score stories by freshness, source quality, impact and category diversity.
- Store article image provenance and reject placeholder logos.
- Add a factuality/attribution gate; send uncertain stories to review rather than auto-publishing.
- Acceptance: every public story has a valid source URL, canonical slug, category, publish timestamp and article-specific image or an explicit no-image state.

### 2. Studio
- Build reusable article-to-script generation with category-aware templates.
- Add subtitle generation, safe-area checks, thumbnail validation and render checks.
- Keep a bounded queue and explicit per-platform media requirements.
- Acceptance: every rendered video has a source article, script, media asset, duration/format metadata and render status.

### 3. Distribution
- Maintain per-destination connection health and token expiry/refresh diagnostics.
- Store attempts, last error, external ID, permalink and retry-after for each destination.
- Retry only definite failures; route ambiguous outcomes to manual reconciliation.
- Use independent platform queues/rate limits; never let one platform cap stop another.
- Acceptance: each asset/destination pair ends in published, retryable failure or review_required.

### 4. Audience growth
- Add first-party campaign/referral tags and track clicks, not just post counts.
- Track Telegram member snapshots over time; current member count alone is not growth.
- Connect Search Console and supported platform insights only when access is granted.
- Build weekly top-content and channel performance reports.
- Acceptance: distinguish reach, impressions, clicks, article views, subscribers and conversions; do not treat them as interchangeable.

### 5. Monetization
- Start with sponsored placements and B2B content/research services, not speculative token rewards.
- Add sponsor disclosure, campaign records, deliverables, invoices and revenue reconciliation.
- Do not attribute revenue to a post without a verifiable source/campaign reference.
- Acceptance: revenue dashboard reconciles only verified events and records currency, gross amount, status and source.

### 6. Intelligence dashboard
- One operational dashboard for article pipeline, video queue, per-platform delivery, channel growth and costs.
- Display last successful run, last error and freshness timestamp per integration.
- Show AI recommendations only when supported by observed metrics.
- Acceptance: every displayed metric has a definition, time window and source table/API.

## Delivery order
1. Reliability and diagnostics (current phase).
2. Newsroom quality and image provenance.
3. Studio quality and queue control.
4. Distribution adapters and recovery.
5. Audience analytics and growth.
6. Monetization and reconciliation.
7. Unified dashboard and alerting.

## Explicit non-goals for the first release
- No automatic paid ads or spending.
- No buying followers, fake engagement or engagement manipulation.
- No public auto-posting of unverified financial advice.
- No user rewards or crypto payouts until legal, anti-fraud, funding and accounting requirements are designed and reviewed.

## Delivery progress — 2026-12-16
- [x] Phase 1 reliability/image-quality foundation merged (PR #43).
- [x] Phase 1.1 read-only integration and OAuth identity diagnostics merged (PR #44).
- [ ] Phase 2 first increment: canonical source URL and normalized-title duplicate detection (PR in progress).
- Live platform publishing permissions remain unverified until the scheduled/manual diagnostics run against repository secrets.
