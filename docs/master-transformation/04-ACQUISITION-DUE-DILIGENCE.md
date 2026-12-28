# AIVANTA — Acquisition Due Diligence & Unit Economics Pack (Phase 11)

**Prepared:** 2026-12-28  
**Valuation Ambition:** $10,000,000 (100% strategic acquisition target)  
**Disclosure Policy:** Zero fabricated metrics. All financial numbers below are **modeled unit economics** derived from verified 2026 API/infrastructure rates and AIVANTA's server-side plan limits. AIVANTA does not claim active paying customer counts or historical ARR in this technical model.

---

## 1. Modeled Unit Economics & Gross Margin Analysis

### 1.1 Verified 2026 Variable Cost Assumptions (Modeled)
- **LLM Text / Strategy / Captions (Gemini 2.5 Flash class):** ~$0.0005–$0.002 per request (1k–3k tokens).
- **AI Image Generation (Gemini Imagen / Flash Image):** ~$0.02–$0.04 per image.
- **Voiceover / TTS (Gemini TTS / ElevenLabs):** ~$0.01–$0.05 per 30–60s voiceover.
- **Short AI Video Generation + FFmpeg Render:** ~$0.15–$0.45 per 5–15s rendered clip (multi-model routing + runner time).
- **Storage / Bandwidth / DB (Supabase + Netlify):** ~$1.50–$4.00 amortized per active paid workspace/month at scale.
- **Payment Processing Fees (2026 Verified):** Payme 1.0–1.5%, Click 1.0–2.0%, Uzum Pay 0.5–1.0%, Kaspi Pay 0.95%, Stripe ~2.9% + $0.30.

### 1.2 Target Commercial Subscription Matrix (Modeled)

> *Note: Existing `billing-plans.js` defines Free ($0), Starter ($49/mo), Growth ($99/mo), Agency/Scale tiers. Below is the target $50/$100/$200/Enterprise commercial tier structure with Central Asia regional pricing framework (indicative FX, configurable per market without code hardcoding).*

| Tier | Target USD/mo | Indicative UZS/mo | Indicative KZT/mo | Brands | Monthly AI Req | Monthly Images | Monthly Videos | Modeled Max Variable COGS (at 60% avg utilization) | Modeled Gross Margin |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Starter** | $50 | 640,000 so‘m | 25,000 ₸ | 1 | 150 | 50 | 10 | ~$6.50 | **~87%** |
| **Pro** | $100 | 1,280,000 so‘m | 50,000 ₸ | 3 | 500 | 150 | 30 | ~$15.50 | **~84.5%** |
| **Business** | $200 | 2,560,000 so‘m | 100,000 ₸ | 10 | 1,500 | 400 | 80 | ~$36.00 | **~82%** |
| **Enterprise** | Custom ($500+) | Custom | Custom | Unlimited | Custom | Custom | Custom | Cap-enforced by AI Cost Guard | **>80%** |

**Margin Protection Mechanism:** Unlike competitors offering "unlimited" AI video, AIVANTA enforces hard server-side USD budgets via `workspace_ai_cost_budgets` and `aivanta_reserve_ai_cost` — guaranteeing gross margin cannot collapse under abuse.

### 1.3 Path to $10M Strategic Valuation (2026 M&A Benchmarks)
Live 2026 SaaS/AI M&A benchmarks indicate profitable vertical AI SaaS businesses with >80% gross margins, clean IP, and strong regional distribution trade at **4x–8x ARR** (higher for strategic category/regional consolidation):
- At **5x ARR**, a $10M valuation requires **$2.0M ARR** (~$167k MRR = ~1,670 workspaces at $100 blended ARPA).
- At **7x ARR** (strategic regional AI Marketing OS premium), a $10M valuation requires **~$1.43M ARR** (~$119k MRR = ~1,190 workspaces at $100 blended ARPA).

---

## 2. Central Asia Payment Provider Evaluation (Live 2026 Research)

| Provider | Primary Market | Currency | 2026 Typical Merchant Fee | API / Webhook Readiness | Integration Status in AIVANTA |
|---|---|---|---|---|---|
| **Click.uz** | Uzbekistan | UZS | 1.0%–2.0% | Mature Prepare/Complete HTTP webhooks (1–2 wk onboarding) | Adapter in repo (`click-payment.js`); awaiting live merchant credentials |
| **Payme.uz** | Uzbekistan | UZS | 1.0%–1.5% | Mature JSON-RPC Merchant API (1–2 wk onboarding) | Adapter in repo (`payme-payment.js`); awaiting live merchant credentials |
| **Uzum Bank / Pay** | Uzbekistan | UZS | 0.5%–1.0% | Public Merchant API (`developer.uzumbank.uz/merchant`) | Registered in `shared/central-asia-localization.js`; adapter planned in Wave 5 |
| **Kaspi Pay** | Kazakhstan | KZT | 0.95% (Kaspi QR / Gold) | Official QR/invoice API + certified REST middleware | Registered in `shared/central-asia-localization.js`; requires KZ merchant entity |
| **Stripe** | Global / Export | USD | ~2.9% + $0.30 | Industry-standard Checkout + Webhooks | Adapter in repo (`stripe-webhook.js`); awaiting live credentials |

---

## 3. Intellectual Property & Third-Party Dependency Inventory

### 3.1 Owned IP
- **Repository:** `iamXurshid/aivanta-media` (all frontend HTML/CSS/JS, 64 Netlify Functions, 16 shared backend security/billing/AI modules, 78+ PostgreSQL migrations, 90+ automated tests, 22 CI workflows).
- **Proprietary Moats:** Atomic PostgreSQL AI Cost Guard & effective-dated rate ledger, fail-closed multi-environment Supabase runtime guard, lease-fenced video/publishing workers, Central Asia multi-currency/localization engine.

### 3.2 Third-Party Infrastructure & API Dependencies
| Vendor | Purpose | Lock-In / Portability Risk | Mitigation |
|---|---|---|---|
| **Supabase (PostgreSQL 17, Auth, Storage)** | Primary DB, Auth, RLS, Storage | Low–Medium (standard Postgres 17 + SQL migrations) | Full `pg_dump --format=custom` backups verified with standalone PG17 restore |
| **Netlify** | CDN hosting, Serverless Functions, Scheduled Crons | Low (standard Node.js handlers + static `site-publish/`) | Zero proprietary framework lock-in; portable to Cloudflare/AWS/Docker |
| **Google Gemini API** | Text, strategy, image generation | Low | Abstracted behind `ai-cost-guard.js` and provider rate table |
| **ElevenLabs** | Voiceover / video generation | Low–Medium | Pluggable rate catalog; can route to Gemini TTS or alternative video APIs |
| **GitHub Actions** | CI quality gates & async render workflows | Low | Standard Node scripts runnable on any CI/runner |

---

## 4. Operational Runbooks & Disaster Recovery Summary

1. **Database Backup & Restore (Verified on Staging 2026-12-28):**
   - Command: `pg_dump --format=custom` against pooler/direct Postgres with `PGSSLMODE=require`.
   - Verification: `pg_restore --list` + restore into isolated temporary PostgreSQL 17 cluster verifying table count (57/57), RLS count (57/57), policy count (47/47), and function count (38/38), plus SHA-256 checksum logging.
2. **Rollback Procedure:**
   - Every new migration ships with a matching `supabase/rollback/rollback_<timestamp>_*.sql` script tested on isolated PG17 before Staging apply.
   - Netlify atomic deploys allow instant 1-click rollback to prior immutable deploy ID (current Production deploy: `6b31e17ff0ac577e72f44f65`).
3. **Incident Response:**
   - Payment discrepancies: `payment-reconciliation-scheduled.js` runs every 15 minutes (read-only incident logging, never auto-refunds or auto-activates without audit).
   - AI cost anomalies: `ai-cost-guard.js` blocks unpriced models (HTTP 503) and holds uncertain settlements for admin reconciliation.

---

## 5. $10M Acquisition Due Diligence Checklist

| Category | Due Diligence Requirement | Current Status |
|---|---|---|
| **Code & Architecture** | Complete architecture docs, API inventory, clean git history, automated tests | **IN PROGRESS** (Wave 1 docs + 9/9 test fixes complete) |
| **Database & Security** | 100% RLS, least-privilege ACLs, encrypted OAuth tokens, tested backups & DR | **STAGING PASS** (Production ACL apply pending owner approval) |
| **HTTP & Edge Security** | HSTS, X-Frame-Options, X-Content-Type-Options, Permissions-Policy, fail-closed env guard | **PASS** (CSP & per-endpoint rate limiting scheduled for Wave 5) |
| **Unit Economics** | Server-enforced AI cost budgets, verified provider rate ledger, >80% modeled gross margin | **PASS (Technical Control)** |
| **Product Completeness** | Redesigned consumer UX, Autonomous AI Agent, Video Editor, Live Social OAuth, Superadmin | **ROADMAPPED** (Waves 2–5) |
| **Commercial & Legal** | Live payment gateways, Terms/Privacy, clean IP assignment, verified recurring revenue | **PENDING** (External merchant onboarding + customer acquisition) |
