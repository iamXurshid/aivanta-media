# AIVANTA Consolidated Release Checklist

- **Last updated:** 2026-12-27 (Asia/Tashkent, UTC+5)
- **Baseline `main`:** `59fa53b6700908d24aa70396330455e9926f59de`
- **Production URL:** https://aivanta-news.netlify.app/
- **Production Supabase:** `jmeiqyktdzbrcbbrbdtl` (STRICTLY READ-ONLY until explicit owner approval)
- **Staging Supabase:** `avzwtwbwzbzsbaknpoxm`

> Status legend: `PASS` (verified with test/runtime evidence), `PARTIAL` (code/local tests ready, awaiting PR merge or prod apply), `FAIL` (verified failing), `BLOCKED` (requires external credentials/approval or owner sign-off), `NOT TESTED`.

---

## Area A — RLS & Database Hardening

| Gate | Status | Evidence / Notes | Branch / PR |
|---|---|---|---|
| A1. Prod vs Staging schema & policy diff | **PASS** | 57 tables both envs; 0 tables without RLS; 6 Prod-only billing tables, 6 Staging-only AI cost tables. | `area-a-evidence/*` |
| A2. 25 `auth_rls_initplan` policy regression tests | **PARTIAL** | 25/25 PASS on local PG 17.12 (owner, non-owner, follower, authenticated, anon, mixed-expression, 2× idempotency, rollback). Awaiting PR CI + owner approval for Prod apply. | `fix/rls-25-policy-regression-and-db-hardening` (`b326695`) |
| A3. Migration history discrepancy (78 repo vs 28 Prod / 25 Staging) | **PASS** | 100% object-verified: 63 live in Prod (5 exact + 22 MCP UTC + 36 pre-history), 15 pending (3 hardening, 7 AI cost, 5 video lease). Safe reconciliation plan documented; zero fabrication. | `fix/pg-default-acl-least-privilege-and-audit` |
| A4. `pg_default_acl` least-privilege audit + regression test + CI | **PARTIAL** | Full 24-row matrix audited; `20261226100000` + rollback verified 5/5 PASS on local PG 17.12 and wired into CI. Pending PR merge + owner approval for Prod/Staging apply. | `fix/pg-default-acl-least-privilege-and-audit` |
| A5. Staging 32 `TRUNCATE` grants root-cause audit | **PASS** | Exact 16 tables × (`anon`, `authenticated`) traced to missing `202612220002` & `20261226050807` in Staging (Prod = 0). | `fix/pg-default-acl-least-privilege-and-audit` |
| A6. `SECURITY DEFINER` audit | **PASS** | `aivanta_client_workspace` restricted; all 5 `authenticated`-callable `SECURITY DEFINER` functions enforce `search_path = ''`. | `area-a-evidence/prod-exposed-secdef-defs.json` |
| A7. Supabase Auth Leaked Password Protection | **BLOCKED** | Disabled in Supabase Auth Security Advisor; requires owner/dashboard action. | Owner approval gate |

## Area B — Backend & Business Logic

| Gate | Status | Evidence / Notes | Branch / PR |
|---|---|---|---|
| B1. Workspace, subscription, plan & usage enforcement | **PARTIAL** | Core unit/runtime tests passing in `area-bd-evidence/`; check parallel backend PR status before merge. | Parallel backend track |
| B2. AI cost tracking & settlement | **PARTIAL** | Implemented & tested in repo/Staging; 7 AI Cost Guard migrations NOT yet applied to Production. | Pending Prod migration gate |
| B3. Video generation, scene jobs & lease fencing | **PARTIAL** | 5 lease-fencing migrations exist in repo; NOT yet applied to Staging or Production. | Pending DB rollout |
| B4. API validation, rate limiting, error redaction & CI test suite | **PARTIAL** | Note: `test-admin-billing-reconciliation.js` failed in `area-bd-evidence/after-fixes-tests.log` — verify fix in backend PR before release. | Parallel backend track |

## Area C — Frontend & UX

| Gate | Status | Evidence / Notes | Branch / PR |
|---|---|---|---|
| C1. Responsive layout (desktop / tablet / mobile) & iOS input zoom | **PARTIAL** | Post-fix browser verification across 23 pages: 0 overflow issues, 0 small inputs on mobile/tablet (`area-c-evidence/post-fix-verification.json`). Awaiting PR merge & CI. | Parallel frontend track |
| C2. Lucide icons, animations, burger menu, navigation & UZ/EN/RU i18n | **PARTIAL** | Verified in parallel frontend track; awaiting PR merge & live smoke test. | Parallel frontend track |

## Area D — External Integrations

| Gate | Status | Evidence / Notes | Branch / PR |
|---|---|---|---|
| D1. TikTok OAuth & video publishing | **BLOCKED** | Requires external platform app approval / production credentials. | External blocker |
| D2. Meta (Facebook / Instagram / Threads) OAuth & publishing | **BLOCKED** | Requires Meta app review / live credentials; never post to real user accounts. | External blocker |
| D3. X publishing & Telegram bot | **NOT TESTED** | Verify on dedicated test account only after credentials confirmed. | External / test account |
| D4. ElevenLabs & video render pipeline | **NOT TESTED** | Avoid paid provider calls during audit; requires dedicated budget/test run. | External / paid API |

## Area E — Release Readiness & Owner Approval Gates

| Gate | Status | Evidence / Notes |
|---|---|---|
| E1. All PRs opened & GitHub Actions CI green | **PARTIAL** | Open PRs for RLS regression (`b326695`), default ACL hardening (this branch), backend, and frontend; verify all workflows PASS. |
| E2. Production DB backup & rollback plan | **PASS** | Documented in `docs/production-rls-initplan-migration-plan.md` and `docs/database-migration-and-acl-audit.md`; rollback SQL tested on PG 17.12. |
| E3. Production DB hardening apply (OWNER APPROVAL REQUIRED) | **BLOCKED** | Apply `20261226100000`, `20261226120000`, and `20261226150000` to Prod ONLY after PITR/backup checkpoint and explicit owner approval. |
| E4. Production deploy & post-deploy smoke test | **NOT TESTED** | Execute after E1 + E3 complete. |
| E5. Monitoring, logging & alerting check | **NOT TESTED** | Verify Netlify function logs & Supabase Advisors post-deploy (0 `auth_rls_initplan` warnings, 0 `anon`/`authenticated` default ACL leaks). |

## PR #323 translation regression fix — 2026-12-29

- Restored nine Uzbek and Russian translation entries from PR #321 that were lost when syncing PR #323 with `main`. The affected text is still used on social, registration, plans, and pricing pages.
- Local `node scripts/test-site-i18n-coverage.mjs`: **PASS** (9 phrases in Uzbek, Russian, and English). This test runs in CI.
- CI for this fix, Deploy Preview browser QA, and production: **NOT TESTED**. No merge, production deployment, or database change.

## PR #335 CI test fixes — 2027-01-01

- Local branch `fix/pr335-ci-tests`, based on PR #335 commit `d6d175d80701d4e978b34a4abe5261570e442cde`. Test-only changes; the requested burger navigation is unchanged.
- Global icons and global motion: local **PASS** for 27 pages on this branch and 31 pages on `feat/content-operations-center`.
- Billing demo pages: local **PASS**, 39/39, verifying access to plans through Settings and AI Usage.
- YouTube Analytics: the fixed mock token expired at `2027-01-01T00:00:00Z`; the fixture now expires one hour after the test runs. Local **PASS**.
- Local public build and publish-output check: **PASS**, 78 files.
- CI for this fix, Deploy Preview for this fix, and production: **NOT TESTED**. Earlier CI for PR #335 at `d6d175d8` failed in `syntax-and-contract` and `syntax-and-billing-tests`.
- No merge, production deployment, or database change.

## Content Operations Center test fixes — 2027-01-01

- PR #335 at `b700149519ecca7f35c214c254a450fe771a338a`: GitHub Actions CI **PASS**; Netlify Deploy Preview build **PASS**. Deploy Preview browser QA and production are not established by these checks.
- Local branch `fix/content-ops-ci-tests`, based on `feat/content-operations-center` at `df23ff9a0e0a3903c87a194b192c48919b10f49a`.
- Carried over the four test fixes from PR #335. Local **PASS**: billing demo pages (39/39), global icons (31 pages), global motion (31 pages), YouTube Analytics (mocked).
- Updated the AI quota release test so later unrelated migrations do not fail it, while retaining ordering and release-function checks. Local **PASS**: 166 checks, mocked APIs.
- CI for these Content Operations Center fixes, Deploy Preview, and production: **NOT TESTED**. No merge, production deployment, or database change.

## Content Operations Center CI coverage — 2027-01-01

- Added a read-only workflow for Content Operations Center backend, local PostgreSQL migration/RLS/rollback, and mocked browser tests. Existing site regression checks now also run for PRs stacked on `feat/burger-nav-workflow`.
- Made the browser test screenshot directory portable.
- Local public build and publish-output check: **PASS**, 90 files. Local browser E2E with mocked APIs: **PASS**, 6 functional flows and 9 responsive checks.
- Backend and local migration/RLS tests: reused earlier local results for the identical feature code.
- New GitHub CI checks, Deploy Preview, and production: **NOT TESTED**. No merge, production deployment, or remote database change.

## Content Operations Center browser CI fix — 2027-01-01

- PR #336 at `682e3130`: 7 of 8 GitHub checks **PASS**. `content-ops` **FAIL**: Chrome CDP did not start within approximately 6 seconds. The remaining steps of that job passed.
- Browser test now uses an isolated temporary Chrome profile and an automatically assigned debugging port, waits up to 30 seconds, and reports Chrome startup errors.
- Local build and publish-output check: **PASS**, 90 files. Local mocked browser E2E with a cached Supabase library: **PASS**, normal startup and startup delayed by 8 seconds; each run covered 6 functional flows and 9 responsive checks. Simulated Chrome startup failure: **PASS**, the test failed immediately and reported the diagnostic output.
- GitHub CI for this fix, Deploy Preview, and production: **NOT TESTED**. No merge, deployment, or database change.

## Content Operations Center single-burger navigation — 2027-01-01

- Local branch `fix/content-ops-nav-unify` combines `120f9c65` with `fix/nav-billing-unify` (`f8e18f63`). Content Operations pages use one shared burger menu group after BRAND; permanent Content Operations cross-page link groups were removed.
- Local build and publish-output check: **PASS**, 90 files. Global navigation contract: **PASS**, 31 pages. Billing: **PASS**, 41/41.
- Content Operations backend: **PASS**, 9/9 groups; isolated fresh PostgreSQL migration/RLS/rollback: **PASS**; E2E: **PASS**, 6 functional flows and 9 responsive checks; PR #335 regressions: **PASS**; AI quota wiring: **PASS**.
- Local headless browser matrix with mocked sessions: **PASS**, 93/93 (31 pages × 1440/768/390), plus 3/3 for a newly added page.
- GitHub CI, Deploy Preview, and production: **NOT TESTED**. No GitHub merge, deployment, or remote database change. Content Operations migration remains unapplied.

## Production status addendum — 2027-01-02 (Asia/Tashkent)

This addendum supersedes older statements above wherever they describe the current production state. The historical entries are retained as an audit trail; do not use their old branch/PR statuses as current release evidence.

- Current `main`: `ddaddeb88a2dc83b99f8417373924dbc4d03002c`.
- Production Supabase project: `jmeiqyktdzbrcbbrbdtl`. Production database changes were explicitly authorized and applied during the Jan 1–2 release-hardening work; the old header's “STRICTLY READ-ONLY” statement is no longer current.
- RLS hardening: the 25 legacy policy initplan optimizations were applied to production; the follow-up Advisor check reported 0 `auth_rls_initplan` warnings. Existing SECURITY DEFINER functions were reviewed; do not broadly revoke them without dependency review.
- AI cost guard: production migrations and Gemini runtime-rate seed were applied. Workspace budgets and provider rates remain explicit controls; missing or ambiguous rates must fail closed.
- Video worker lease/fencing and private render storage infrastructure were applied. This is infrastructure readiness only, not evidence of a completed render.
- Super Admin: AIVANTA's custom TOTP/2FA flow was removed at the owner's request. Password login, rate limiting, audit and session expiry remain. Supabase Auth account-level MFA, if separately enforced, is outside that custom-flow change.
- Payments: checkout now requires `AIVANTA_LIVE_PAYMENTS_ENABLED=true`; the default is disabled. Production has no live payment-provider credentials and the flag is not enabled. No real payment order or checkout has been verified.
- Media upload: browser and server enforce a 4 MiB limit before Base64 request encoding; the Social Media Manager preflight checks PNG/JPEG/WebP/MP4 MIME types. This is a transport-size safeguard, not a claim that every platform accepts every media format.
- Social publishing: scheduled worker endpoint health is not a successful publication. Production YouTube/TikTok connections previously showed reauthorization/decryption errors; Meta accounts were not connected. A real test publication remains owner verification.
- Video rendering: production currently has no `video_render_jobs`, no worker heartbeat and no configured `video_render_cost_rates`. The GitHub scheduled render workflow run on Jan 1 was `skipped`; no live render is proven. Keep the workflow gated until provider credentials, voice/model/runner configuration and verified rates exist.
- Monitoring: the sampled Netlify window returned 85 requests with HTTP 200 and no 5xx logs; `marketing-publish-worker` accounted for 58 invocations with zero observed function errors. This is availability evidence only, not end-to-end business success.
- CI evidence: GitHub Actions run `53212305761` passed on parent commit `a130c740da07224d9e67287c962af1a0d769c13e`. No push-triggered workflow run was returned for current `ddaddeb88a2dc83b99f8417373924dbc4d03002c`; do not label that exact commit CI-verified until a run is recorded.

### Remaining release blockers

1. Verify one real post on each provider the owner intends to launch with; capture provider post IDs and final status.
2. Complete paid video configuration only after account-specific provider rates and budget are entered; then run one controlled render and reconcile actual costs.
3. Keep live payments disabled until merchant sandbox/production credentials, callbacks, reconciliation and owner approval are complete.
4. Run a final authenticated browser smoke test for signup/login, workspace isolation, brand strategy, creative asset handoff, scheduling, admin access and billing gates.
5. Refresh this checklist after each verified production change; never convert code presence or HTTP 200 into a PASS for an external integration.
