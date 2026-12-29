# Wave 5.1 — Safe test environment for blocked Deploy Preview pages

Status: PLAN ONLY. No environment variable was set, no deploy was made, and no database was written.

## Problem

On Deploy Previews, these pages show the overlay "Test muhiti sozlanmagan: bu preview production bazasiga ulanmaydi. (missing test Supabase URL or key)":

- /marketing-studio
- /marketing-connections.html
- /creative-studio
- /brand-os
- /brand-strategy

## How the guard works (read from code on main 3f91da71)

Build time — `scripts/write-supabase-preview-config.js` (called by `scripts/build-public-site.js`):

- Runs only when Netlify `CONTEXT` is `deploy-preview` or `branch-deploy`.
- Reads `AIVANTA_TEST_SUPABASE_URL` and `AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY`, plus optional `AIVANTA_TEST_SUPABASE_PROJECT_REF`.
- The URL must be exactly `https://avzwtwbwzbzsbaknpoxm.supabase.co`.
- The key must be a publishable key (`sb_publishable_…`) or a legacy anon JWT whose `role` is `anon` and whose `ref` is `avzwtwbwzbzsbaknpoxm`. `sb_secret_…` and service_role keys are rejected.
- If `AIVANTA_TEST_SUPABASE_PROJECT_REF` is set, it must equal `avzwtwbwzbzsbaknpoxm`.
- If neither value is set, the build continues and writes a config without an override, so the pages fail closed (current preview state).
- If values are set but invalid, or the test project rejects the key (`GET /auth/v1/settings` returns 401/403), the build fails.

Browser — `supabase-config.js`:

- Preview mode = host `deploy-preview-N--…netlify.app`, a branch-deploy host, a build marked preview, or any host that is not the production host `aivanta-news.netlify.app` and not localhost.
- In preview mode it uses `window.AIVANTA_SUPABASE_OVERRIDE` only if the URL is the test project, the key is public, and both `AIVANTA_TEST_PROJECT_REF` and `override.projectRef` equal `avzwtwbwzbzsbaknpoxm`. Otherwise it shows the overlay. It never falls back to production.

Functions — `netlify/functions/_shared/runtime-supabase-guard.js`:

- Uses `AIVANTA_RUNTIME_CONTEXT` (production | deploy-preview | branch-deploy) and `SUPABASE_URL`. Preview contexts must point at the test project; missing context fails closed.
- Functions also use `SUPABASE_SERVICE_ROLE_KEY` server-side (`_shared/aivanta.js`). That key must never be exposed to the browser.

## Recommended option

Configure the test Supabase values only for the Netlify **Deploy Previews** context (and Branch deploys if needed), pointing at the Staging/test project `avzwtwbwzbzsbaknpoxm`:

| Variable | Deploy Previews value | Notes |
|---|---|---|
| AIVANTA_TEST_SUPABASE_URL | https://avzwtwbwzbzsbaknpoxm.supabase.co | public URL |
| AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY | Staging publishable/anon key | public key only; never service_role or sb_secret |
| AIVANTA_TEST_SUPABASE_PROJECT_REF | avzwtwbwzbzsbaknpoxm | optional |

Scope must be Deploy Previews only, not Production. Production keeps its current configuration.

Functions on previews additionally need, scoped to Deploy Previews: `AIVANTA_RUNTIME_CONTEXT=deploy-preview`, `SUPABASE_URL` of the test project, and the test project's server key. Whether these are already set could not be confirmed here (NOT TESTED). Check names only in the Netlify UI; do not copy values into chat or logs.

## Data and functions needed

- A dedicated QA user in the Staging project (not a real customer), owning one workspace, one brand/client, a few drafts, and one Brand OS identity with 2+ versions and assets.
- Page dependencies: marketing-studio (workspace, posts, readiness, analytics functions), marketing-connections (social-account-manager, social-oauth-status, instagram-insights; OAuth start must not be clicked in QA), creative-studio and brand-os (brand-strategy, creative-studio, brand-os functions), brand-strategy (brand-strategy function).
- Do not run paid AI/image/video generation, real publishing, OAuth connection, or payments during preview QA.

## Risks

- Staging Storage bucket `aivanta-social` is public (public=true). Uploaded QA media would be readable by URL. Use non-sensitive test files only, and plan to make the bucket private separately.
- Staging Phase B reconciliation migrations are not applied. Some features that depend on them may fail on Staging; record those as BLOCKED, not as UI bugs.
- A wrong scope (Production context) or a privileged key would be dangerous. The build rejects secret keys, but the owner should still verify the scope before saving.
- Preview QA writes test data into Staging. Use only the dedicated QA user and clean up afterwards with approval.

## Owner steps

1. Netlify → Site configuration → Environment variables. Check, by name only, whether `AIVANTA_TEST_SUPABASE_URL` and `AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY` exist and in which context.
2. Add or edit them with scope **Deploy Previews** only, using the Staging project URL and its publishable/anon key.
3. Check function variables for Deploy Previews: `AIVANTA_RUNTIME_CONTEXT`, `SUPABASE_URL` (test project), server key. Do not change Production values.
4. Re-deploy the Deploy Preview of the PR under test (a new build is needed because the config is generated at build time).
5. Open the 5 pages on the preview. PASS only if the overlay is gone and the page loads with the QA user. Confirm in the browser network panel that requests go to `avzwtwbwzbzsbaknpoxm.supabase.co`, never to the production project.
6. Run the browser QA checklist for those pages on PC, tablet and mobile.
