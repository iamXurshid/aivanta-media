# AIVANTA — Target Autonomous AI Marketing OS Architecture & Roadmap (Phase 3)

**Target Vision:** A single, acquirer-grade Autonomous AI Marketing OS combining Brand Memory, Goal-Driven AI Agents, Creative & Video Studio, Multi-Platform Publishing, Unified Inbox, Analytics, and Central Asia + Global Monetization.

---

## 1. Target System Architecture

```mermaid
flowchart TB
  subgraph Client["Frontend (Netlify CDN — Black & Violet SaaS Shell)"]
    UI["Unified App Shell (UZ/RU/EN/KK/KY/TG)
Home · Campaigns · Content Studio · Video Editor · Calendar · Inbox · Analytics · Billing"]
    Onb["Interactive Onboarding Tour
(Next / Skip / Finish)"]
    AdminUI["Private Superadmin Control Center
(KPIs · Margin · Jobs · Governance)"]
  end

  subgraph Edge["API & Orchestration Layer (Netlify Functions + Edge Guards)"]
    Guard["Runtime Supabase Guard (Fail-Closed)
+ JWT Auth + Rate Limiter + Tenant RBAC"]
    AgentAPI["Autonomous AI Agent Orchestrator
(Strategy -> Copy -> Creative -> Schedule)"]
    StudioAPI["Creative & Video Pipeline API
(Image · Voiceover · Video Scenes · Render Queue)"]
    SocialAPI["Social OAuth, Publisher & Inbox API
(IG · TG · YT · TikTok · FB · LinkedIn)"]
    BillingAPI["Billing & Payment Webhooks
(Click · Payme · Uzum · Kaspi · Stripe)"]
  end

  subgraph Data["Supabase Platform (PostgreSQL 17 + Auth + Storage)"]
    DB[("PostgreSQL 17
57+ Tables · 100% RLS
Least-Privilege ACLs")]
    CostGuard["Atomic Plan Quota & AI Cost Guard
(Effective-Dated Rates · Reserve/Settle)"]
    Storage["Private Workspace Buckets
(Signed URLs · Strict Path Allowlist)"]
  end

  subgraph Workers["Lease-Fenced Background Workers"]
    PubW["Marketing Publish Worker
(1-min cron · retry/backoff)"]
    VidW["Video Batch & FFmpeg Render Worker
(Async scenes · captions · export)"]
    BillW["Payment Reconciliation & Lifecycle Workers
(15-min / hourly cron)"]
  end

  subgraph Providers["External Providers"]
    AI["AI Models
(Gemini · ElevenLabs · Video Gen)"]
    Socials["Social APIs
(Meta · YouTube · Telegram · TikTok · LinkedIn)"]
    Pay["Payment Gateways
(Click · Payme · Uzum · Kaspi · Stripe)"]
  end

  UI & Onb & AdminUI --> Guard
  Guard --> AgentAPI & StudioAPI & SocialAPI & BillingAPI
  AgentAPI & StudioAPI --> CostGuard --> DB
  StudioAPI --> Storage
  SocialAPI & BillingAPI --> DB
  PubW & VidW & BillW --> DB
  AgentAPI & StudioAPI --> AI
  PubW & SocialAPI --> Socials
  BillingAPI & BillW --> Pay
```

---

## 2. Core Data & Security Invariants

1. **Zero Cross-Tenant Leakage:** Every tenant table enforces RLS using `workspace_members` (`auth.uid()`) and server-side `clientAccess()` checks; server-only tables (`ai_provider_model_rates`, `aivanta_payment_*`, `audit_events`) revoke all `anon`/`authenticated` privileges.
2. **Fail-Closed Environment Isolation:** `runtime-supabase-guard.js` guarantees Staging/Deploy Preview can never contact Production Supabase (`jmeiqyktdzbrcbbrbdtl`) and Production can never contact Staging (`avzwtwbwzbzsbaknpoxm`).
3. **Reserve-Before-Spend Economics:** Every paid AI/video request atomically reserves plan quota (`aivanta_reserve_usage`) and USD budget (`aivanta_reserve_ai_cost`) before calling external providers, settling exact token/duration cost afterward or holding uncertain calls for reconciliation.
4. **Reversible Migrations:** Every schema migration is idempotent, tested on isolated PG17, paired with a rollback script in `supabase/rollback/`, and verified on Staging before Production approval.

---

## 3. Five-Wave Execution Roadmap (Mapping Phases 1–12)

| Wave | Mapped Phases | Concrete Deliverables | Verification Gate |
|---|---|---|---|
| **Wave 1 (Completed)** | Phases 1–3, 5/10/11 Foundation | 4 Acquisition/Audit/Architecture/Competitor docs; Staging `aivanta_create_personal_workspace` `42702` fix + live proof; 9/9 failing JS tests fixed; `netlify.toml` security headers; `shared/central-asia-localization.js` (6 languages, 6 currencies, 8 markets, payment registry) | 100% unit/contract tests PASS; Staging live RPC HTTP 200; Production untouched |
| **Wave 2 (Next)** | Phases 4 & 6 (UI/UX Redesign + Onboarding + AI Agent) | Consumer-simple Black & Violet navigation & page consolidation (hide Newsroom UI without deleting backend/data); interactive first-login onboarding tour (Next/Skip/Finish); Goal-to-Campaign Autonomous AI Agent workflow; fix `test-reset-password-page.js` ephemeral port | Chromium Desktop + Mobile QA (0 overflow), UZ/RU/EN coverage PASS, E2E onboarding & agent tests |
| **Wave 3** | Phase 8 (Content Studio & Browser Video Editor) | Unified Creative Studio + browser timeline video editor (trim, split, UZ/RU/EN auto-captions, 9:16/1:1/16:9 presets, brand kit watermark, audio mix); FFmpeg render worker E2E on Staging | Isolated render job E2E PASS; private bucket signed-URL verification |
| **Wave 4** | Phases 7 & 9a (Social Integrations, Unified Inbox, Analytics) | Live OAuth & sandbox publishing for Telegram, YouTube, Meta (IG/FB), TikTok, LinkedIn; unified comment inbox with approval-gated AI replies; real analytics dashboard + PDF/CSV export | Dedicated test-account publish PASS; IDOR & token-encryption checks PASS |
| **Wave 5** | Phases 9b, 10, 11, 12 (Billing, Superadmin, Security, Launch) | Merge & harden Superadmin Control Center (MRR/ARR, AI margin, failed jobs, tenant controls); rate limiting & CSP enforcement; activate Click/Payme/Uzum/Kaspi/Stripe once merchant credentials exist; Production backup + ACL migration approval + launch checklist | Full E2E matrix PASS; zero Critical/High open findings; Production cutover sign-off |

---

## 4. External Dependency Register (Non-Blocking Tracking)

| Dependency | Required For | Required Credentials / Approvals | Current Status |
|---|---|---|---|
| **Click.uz Merchant** | Uzbekistan UZS billing | `CLICK_MERCHANT_ID`, `CLICK_SERVICE_ID`, `CLICK_SECRET_KEY` | Adapter in repo; credentials pending |
| **Payme.uz Merchant** | Uzbekistan UZS billing | `PAYME_MERCHANT_ID`, `PAYME_SECRET_KEY` | Adapter in repo; credentials pending |
| **Uzum Bank Merchant** | Uzbekistan UZS billing | `UZUM_MERCHANT_ID`, `UZUM_API_KEY`, `UZUM_WEBHOOK_SECRET` | Pending merchant contract & adapter |
| **Kaspi Pay Merchant** | Kazakhstan KZT billing | `KASPI_MERCHANT_ID`, `KASPI_API_TOKEN`, `KASPI_WEBHOOK_SECRET` | Pending KZ legal entity & API partner |
| **Stripe Live Account** | Global USD billing | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Adapter in repo; credentials pending |
| **Meta App Review** | IG/FB live publishing & inbox | Meta Business Verification + `instagram_content_publish`, `pages_manage_posts` | OAuth code present; App Review pending |
| **TikTok / LinkedIn Apps** | TikTok & LinkedIn publishing | Approved OAuth client ID/secret + Content Posting API scope | Pending developer app approval |
| **Owner Production Sign-Off** | Production DB ACLs & Storage | Explicit approval after Staging QA & Production `pg_dump` backup | Production strictly read-only |
