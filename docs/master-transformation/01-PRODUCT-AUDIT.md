# AIVANTA — Full Product & Repository Audit (Phase 1)

**Repository:** `iamXurshid/aivanta-media`  
**Baseline Commit:** `3f91da71` (`main`)  
**Audit Date:** 2026-12-28 (UTC+5, Asia/Tashkent)  
**Environments Verified:** Local repository, Staging Supabase (`avzwtwbwzbzsbaknpoxm`), Read-only Production Supabase (`jmeiqyktdzbrcbbrbdtl`), Read-only Production Netlify (`adef6d84-396f-4fcf-900c-7dbf594f539c`).

---

## 1. Verified Codebase Inventory

| Layer | Verified Count | Key Assets |
|---|---|---|
| **Public HTML Pages** | 23 root HTML files (68 files published to `site-publish/` via allowlist) | `index.html`, `marketing-studio.html`, `creative-studio.html`, `brand-os.html`, `brand-strategy.html`, `marketing-connections.html`, `agents.html`, `social.html`, `pricing.html`, `plans.html`, `subscription.html`, `checkout.html`, `billing.html`, `billing-admin.html`, `reset-password.html`, `platform.html`, `privacy.html`, `terms.html`, `404.html`, plus redirected legacy pages (`article.html`, `admin.html`, `analytics.html`, `upgrade.html`) |
| **Netlify Serverless & Scheduled Functions** | 64 functions + 16 shared modules (`netlify/functions/_shared/`) | Auth/tenant guard (`aivanta.js`, `runtime-supabase-guard.js`), AI Cost Guard (`ai-cost-guard.js`), Usage Limits (`usage-limits.js`), Billing/Payments (`billing-plans.js`, `payment-checkout.js`, `click-payment.js`, `payme-payment.js`, `stripe-webhook.js`, `payment-reconciliation-scheduled.js`, `subscription-lifecycle-scheduled.js`), Creative/Video (`creative-studio.js`, `video-batch-worker.js`, `videos.js`), Social/OAuth (`social-account-manager.js`, `social-ai-crud.js`, `social-media-manager.js`, `marketing-publisher.js`, `marketing-publish-worker.js`, Meta/YouTube/Social OAuth flows) |
| **Supabase Database** | 57 `public` tables, 47 `public` RLS policies, 5 `storage` policies, 78 SQL migrations, 10 rollback scripts | 57/57 tables have RLS enabled; 25 server-only tables isolated to `service_role`; Staging hardened to 0 `TRUNCATE` grants for `anon`/`authenticated` |
| **CI / Automation** | 22 GitHub Actions workflows, 90+ automated Node test scripts | `site-quality.yml`, `plan-usage-quality.yml`, `ai-cost-guard-core.yml`, `ai-cost-guard-postgres-migrations.yml`, `marketing-publish-worker-lease.yml`, `video-batch-worker-quality.yml`, `video-render-worker.yml`, `production-public-acl-audit.yml` |
| **Open PRs & Active Unmerged Branches** | 3 open PRs + 2 unmerged branches | PR #321 (`fix/live-browser-qa-bugs`), PR #323 (`audit/zero-knowledge-full-product`), PR #324 (`feat/super-admin-control-center`, draft), branch `fix/homepage-nav-and-demo-redirects`, branch `fix/staging-acl-hardening-and-idempotency` |

---

## 2. Ten-Category Feature & Risk Classification

### 2.1 Fully Implemented (Code + Verified Tests)
1. **Multi-tenant Workspace & Client Isolation:** `workspaces`, `workspace_members`, `workspace_clients`, RLS across 57/57 tables, cross-tenant denial verified in unit tests and live Staging PostgREST (`qa-staging-bot@aivanta.test` gets 0 rows for other workspaces).
2. **Runtime Supabase Isolation (Fail-Closed):** `runtime-supabase-guard.js` verified across 56 functions (`test-function-runtime-positive.js`); blocks missing/unknown contexts and cross-environment mismatches (Preview → Production or Production → Staging) with HTTP 503 and 0 fetch calls.
3. **Atomic Plan Quota & AI Cost Guard:** Server-side `aivanta_reserve_usage`, `aivanta_create_workspace_client`, `aivanta_get_ai_provider_rate`, `aivanta_reserve_ai_cost`, `aivanta_settle_ai_cost`, `aivanta_release_ai_cost`, and immutable effective-dated rate history.
4. **OAuth Token Encryption & Sanitization:** AES-256-GCM encryption via `credential-crypto.js` / `token-value-crypto.js`, safe error sanitization (`publish-error-sanitizer.js`), strict storage path allowlists.
5. **Draft-First Publishing & Lease-Fenced Workers:** `marketing-publisher.js` + `marketing-publish-worker.js` (1-min schedule) with `aivanta_submit_marketing_draft` row-locking and worker lease fencing.
6. **Public Site Allowlist Build:** `scripts/build-public-site.js` + `scripts/check-publish-output.js` publish exactly 68 allowlisted public files and block internal docs, SQL, scripts, and secrets.
7. **Core Trilingual UI Foundation:** `i18n.js` supports `uz`, `en`, `ru` with account preference sync (`aivanta_user_preferences`) and automated coverage checks (`test-site-i18n-coverage.mjs`).

### 2.2 Partially Implemented
1. **Social Platform Publishing & OAuth:** YouTube private upload/OAuth and Meta/Telegram scaffolding exist, but TikTok, LinkedIn, X/Twitter, Pinterest, and Instagram/Facebook live publishing require verified app reviews, OAuth credentials, and live sandbox E2E runs.
2. **Video Pipeline & Batch Worker:** Scene engine, render queue, lease-fenced `video-batch-worker.js`, and ElevenLabs/FFmpeg cost models exist in schema/code, but an interactive browser timeline video editor (trim/split/captions/music/transitions/brand kit) is not yet built.
3. **Billing & Regional Payments:** `click-payment.js`, `payme-payment.js`, `stripe-webhook.js`, reconciliation scanner, and CSV statement import exist in code, but `LIVE_PAYMENTS_ENABLED = false` until merchant credentials are provisioned; Uzum Bank and Kaspi Pay adapters are not yet built.
4. **Superadmin Control Center:** Draft PR #324 (`feat/super-admin-control-center`) exists unmerged; `billing-admin.html` covers reconciliation/statements only, not full SaaS KPIs (MRR/ARR, active users, AI margin, tenant suspension, audit trail).
5. **Interactive First-Run Onboarding:** `onboarding-tutorial.js` and `marketing-onboarding.js` exist, but require redesign into a consumer-simple guided tour covering workspace setup, brand kit, social connection, post/video creation, AI assistant, and scheduling.
6. **Central Asia Localization:** UZ/RU/EN exist in `i18n.js`; Wave 1 adds `shared/central-asia-localization.js` foundation for KK/KY/TG, multi-currency (UZS/KZT/KGS/TJS/TMT/USD), and regional market profiles, pending full UI string packs for KK/KY/TG.

### 2.3 Broken (Found & Addressed in Wave 1 or Tracked)
1. **Fixed in Wave 1 (Staging Verified):** `public.aivanta_create_personal_workspace(text)` failed with PostgreSQL `42702` (`column reference "id" is ambiguous`) on first workspace creation. Fixed via `20261228030000_fix_create_personal_workspace_ambiguous_id.sql` and proven live on Staging with HTTP 200.
2. **Fixed in Wave 1 (9/9 PASS):** 9 JS test scripts on `main` failed due to CI workflow drift (`plan-usage-quality.yml`), missing `window.addEventListener` / `document.body` in VM harnesses, outdated mock fetches missing quota/AI-cost-guard RPCs, and an 8-byte PNG fixture failing the 12-byte magic-byte check.
3. **Open (Tracked for Wave 2):** `scripts/test-reset-password-page.js` hardcodes port `8842` (`EADDRINUSE` when port is occupied) instead of ephemeral port `0`.

### 2.4 Mock / Demo-Only Functionality
1. **Live Payment Checkout (`checkout.html` / `billing-plans.js`):** `LIVE_PAYMENTS_ENABLED = false`; real charges are intentionally disabled pending merchant onboarding.
2. **AI Video & Image Live Generation in CI:** All CI tests mock Gemini/ElevenLabs endpoints (no live paid API calls in automated tests).
3. **Legacy Newsroom & Social Feed Views:** Newsroom submission/RSS (`rss-monitor.js`, `submit-news.js`, `articles.js`) remains in backend; user requested hiding Newsroom UI while preserving backend functions and data.

### 2.5 Missing (Target AI Marketing OS Gaps)
1. **Unified Consumer-Grade App Shell & Sidebar Navigation:** Current frontend consists of 23 separate multi-page HTML files with technical labels ("Marketing OS", "Brand OS", "Creative Studio", "AI Agents") rather than a simple, cohesive black-and-violet SaaS workspace.
2. **Autonomous Goal-Driven AI Marketing Agent:** Prompt-to-campaign orchestration (goal → brand-aware 30-day calendar → visuals/videos → approval queue → scheduled publishing → performance feedback loop).
3. **Built-in Browser Video Editor & Auto-Captions:** Timeline trim/cut, Uzbek/Russian/English auto-subtitles, 9:16/1:1/16:9 reframe, brand intro/outro templates, and background music mixer.
4. **Unified Social Inbox & Comment Automation:** Cross-platform comments/DMs inbox with sentiment triage and approval-gated AI replies.
5. **Cross-Platform Analytics Dashboard:** Normalized reach, engagement, follower growth, best-time-to-post heatmap, and exportable client PDF/CSV reports.
6. **Public Developer API & Webhooks:** API key management, scoped OAuth/PAT access, and outbound webhooks for agencies/enterprise.

### 2.6 Duplicate Implementations
1. **Overlapping Pricing/Plan Pages:** `pricing.html`, `plans.html`, `upgrade.html`, `subscription.html`, `billing.html`, `checkout.html` fragment the billing journey across 6 HTML pages.
2. **Overlapping Brand Pages:** `brand-os.html` and `brand-strategy.html` split brand identity and strategy into separate entrypoints.
3. **Legacy Root SQL Files:** `supabase_schema.sql`, `admin_setup.sql`, `article-views-schema.sql`, `follower-submissions-schema.sql`, `rss_monitor_schema.sql` duplicate/predate `supabase/migrations/` and must be archived or documented as legacy.

### 2.7 Security Vulnerabilities
1. **Resolved on Staging (Pending Production Approval):** 16 tables had `TRUNCATE` grants for `anon`/`authenticated` (32 → 0 on Staging); `aivanta_user_preferences` and `social_creator_preferences` had full `anon` grants (reduced to 0 on Staging).
2. **Resolved in Wave 1 (Repo):** `netlify.toml` lacked `Strict-Transport-Security`, `X-Frame-Options`, and `Permissions-Policy` (added in Wave 1 with contract test).
3. **Open (High):** `aivanta-social` storage bucket is currently `public: true` (`20261226050829_social_private_media_visibility.sql` blocked pending explicit approval).
4. **Open (Medium):** 54/64 Netlify functions lack direct per-IP/per-user rate limiting; no strict `Content-Security-Policy` header yet (needs inline-script audit before enforcement); 5 `SECURITY DEFINER` RPCs flagged by Supabase Advisor.

### 2.8 Performance Problems
1. **Multi-Page Full Reloads:** Navigating between Studio, Brand, Connections, Creative, and Billing triggers full HTML/JS/CSS reloads and repeated Supabase `getSession()` calls.
2. **Unbundled Vanilla JS/CSS Assets:** No minification, tree-shaking, or content-hashed asset fingerprinting in `scripts/build-public-site.js`.
3. **Serverless Cold Starts:** 64 separate Netlify Functions without shared edge caching for read-heavy public config/catalog endpoints.

### 2.9 Architectural Limitations
1. **Netlify Function 10s–26s Execution Ceiling:** Long-running video generation, FFmpeg rendering, and multi-channel batch publishing cannot run synchronously in standard Netlify Functions; they require dedicated background workers (GitHub Actions / external queue worker) with lease fencing.
2. **Netlify Starter Plan Env Scopes:** Starter plan cannot restrict environment variable scopes per-function, requiring strict discipline via `runtime-supabase-guard.js`.
3. **Migration History Drift:** Staging tracks 25 applied migrations and Production tracks 28, whereas `supabase/migrations/` contains 78 SQL files — requiring careful manifest reconciliation before any Production migration.

### 2.10 Production Deployment Risks
1. **Unreconciled Production ACLs:** Production (`jmeiqyktdzbrcbbrbdtl`) remains read-only until backup verification, migration manifest reconciliation, and explicit owner approval.
2. **Unmerged Security & Feature PRs:** `fix/staging-acl-hardening-and-idempotency`, PR #321, PR #323, PR #324, and Wave 1 must be reviewed, tested on Deploy Preview, and merged in controlled sequence.
3. **Payment Activation Risk:** Enabling `LIVE_PAYMENTS_ENABLED` without live webhook signature testing and reconciliation alerting could cause uncredited subscriptions or double activations.
