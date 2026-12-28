# AIVANTA WAVE 4.3 — DATABASE MIGRATION INTEGRITY & RECONCILIATION AUDIT

- **Sana:** 2026-12-28 (Asia/Tashkent, UTC+5)
- **Audit Branch:** `audit/wave4-migration-integrity` (asos: `feat/wave4-video-worker-production-readiness`, `9fa91ad`)
- **Rejim:** 100% READ-ONLY (`SELECT`-only Production `jmeiqyktdzbrcbbrbdtl` va Staging `avzwtwbwzbzsbaknpoxm`; `supabase/migrations/` fayllariga tegilmagan)
- **Yakuniy Production Qarori:** **NO-GO**

---

## 1. Repo / Production / Staging Migration Taqqoslash Jadvali

| Ko‘rsatkich | Git Repo (`supabase/migrations/`) | Production (`jmeiqyktdzbrcbbrbdtl`) | Staging (`avzwtwbwzbzsbaknpoxm`) |
|---|---:|---:|---:|
| Jami migration fayllari / `schema_migrations` yozuvlari | **83** (81 noyob versiya) | **28** | **27** |
| Versiya formati | 55 ta 12-xonali + 28 ta 14-xonali | 28 ta 14-xonali | 27 ta 14-xonali |
| Dublikat versiya prefikslari | **2 juft** (`202612150003`, `202612160001`) | 0 (PK cheklovi) | 0 (PK cheklovi) |
| Repo bilan **aniq versiya** mosligi | — | **5 / 28** | **1 / 27** (`20261228050000`) |
| Repo bilan **faqat nom** mosligi (versiya drifti) | — | **22 / 28** | **22 / 27** |
| DB’da bor, **Repo’da yo‘q** yozuvlar | — | **1** (`backup_social_tokens_before_encryption_recovery_20261223`) | **4** (`workspace_ai_cost_guard_period_fix`, `ai_cost_settlement_serialization_test`, `creative_user_media_uploads_policy_fix`, `move_btree_gist_to_extensions`) |
| Repo’da bor, DB `schema_migrations`da versiyasi yo‘q | — | **78** (ko‘pi 2026-12-20 dan oldin to‘g‘ridan-to‘g‘ri SQL bilan qo‘llangan yoki versiya driftida) | **82** (ko‘pi direct SQL/psql yoki versiya driftida) |
| `statements = 0` (bo‘sh/manual yozuv) | — | **0** | **1** (`20261228050000_wave3_real_product_engine`) |
| Rollback fayli mavjud migratsiyalar | **13 / 83** (+2 alohida rollback) | — | — |
| Haqiqiy `public` jadvallar / RLS | 83 migratsiyadan kutilgan | **57 / 57** RLS yoqilgan | **66 / 66** RLS yoqilgan |
| Haqiqiy `public` RPC funksiyalar | — | **31** | **44** |

### Tafovutlarning asosiy ildiz sababi
1. **Supabase MCP `apply_migration` server-side UTC timestamp generatsiyasi:** MCP vositasi fayl nomidagi versiya prefiksini emas, bajarilgan soniyadagi 14-xonali UTC timestamp’ni `schema_migrations.version` sifatida yozgan (masalan, Repo: `202612220001_grant_social_posts_media_thumbnail_url.sql` → Prod: `version=20261222072143, name=202612220001_grant_social_posts_media_thumbnail_url`; Repo: `20261228070000_wave4_video_worker_production_readiness.sql` → Staging: `version=20261228101642`).
2. **2026-12-20 dan oldingi migratsiyalar va Staging psql qo‘llashlari:** `schema_migrations` jadvaliga yozilmasdan to‘g‘ridan-to‘g‘ri SQL Editor / `psql` orqali bajarilgan.
3. **DB-only ad-hoc yozuvlar:** Prod’da 1 ta favqulodda backup migratsiyasi, Staging’da 4 ta test/fix migratsiyasi repo’da yo‘q.

---

## 2. Dublikat Prefikslarning To‘liq SQL va Git Tahlili

### 2.1. `202612150003` juftligi
| Fayl | SHA-256 (qisqa) | Yaratilgan Commit / Sana | Asosiy SQL Operatsiyalari | Prod / Staging Real Holati |
|---|---|---|---|---|
| `202612150003_social_publish_idempotency.sql` | `a3b5febe02c08592` | `e464bea` (2026-12-15, PR #12) | `CREATE TABLE public.social_publish_claims`, RLS, `CREATE FUNCTION public.aivanta_claim_social_publication` | **QO‘LLANGAN** (Prod & Staging: jadval + RPC mavjud) |
| `202612150003_youtube_oauth.sql` | `0ca00df0dc535262` | `a9c7e5d` (2026-12-15, PR #29) | `CREATE TABLE public.video_platform_tokens`, `ALTER` (`channel_id/title/url/connected_by`), `CREATE TABLE public.youtube_oauth_states` | **QO‘LLANGAN** (Prod & Staging: har ikki jadval va barcha ustunlar mavjud) |

- **Bog‘liqlik:** Ikki fayl bir-biridan mustaqil, ammo ikkalasiga ham `202612160001_social_platform_expansion.sql` hamda `20261222*` xavfsizlik migratsiyalari bevosita bog‘liq.

### 2.2. `202612160001` juftligi
| Fayl | SHA-256 (qisqa) | Yaratilgan Commit / Sana | Asosiy SQL Operatsiyalari | Prod / Staging Real Holati |
|---|---|---|---|---|
| `202612160001_image_intelligence.sql` | `00acd83227bef5ef` | `e325f75` (2026-12-16) | `ALTER TABLE public.articles` (`image_credit`, `image_source_url`, `image_rights_status`, `image_checked_at`) + partial index | **QO‘LLANGAN** (Prod & Staging: barcha 4 ustun mavjud) |
| `202612160001_social_platform_expansion.sql` | `77af8f01845acb36` | `7cc95b9` (2026-12-16, PR #37) | `ALTER TABLE video_publications` (`platform` CHECK ga `'telegram'` qo‘shish), `video_platform_tokens` va `social_publish_claims` CHECK, `aivanta_claim_social_publication` yangilash | **QO‘LLANGAN** (Prod & Staging: `video_publications_platform_check` ichida `'telegram'` mavjud) |

- **Xulosa:** Barcha 4 ta fayl **ham Production’da, ham Staging’da real qo‘llangan**. Ularning birortasini o‘chirish yoki oddiygina rename qilish `supabase_migrations` / Git tarixini buzadi va `supabase db push` da `PRIMARY KEY (version)` to‘qnashuvini keltirib chiqaradi.

---

## 3. Schema Drift Ro‘yxati (Production vs Staging vs Repo)

### 3.1. 9 ta Majburiy Jadval Bo‘yicha Batafsil Drift
| # | Jadval | Production (`jmeiqyktdzbrcbbrbdtl`) | Staging (`avzwtwbwzbzsbaknpoxm`) | Repo Kutilgan Holati | Xavf | Tavsiya etilgan tuzatish |
|---|---|---|---|---|---|---|
| 1 | `workspace_subscriptions` | Mavjud (RLS=true, **15 ustun**) | Mavjud (RLS=true, **19 ustun**: +`last_webhook_event_at`, `last_webhook_idempotency_key`, `refunded_at`, `total_refunded_minor`) | 19 ustun (Wave 4.1 P0-3) | **CRITICAL** | Forward-only reconciliation migratsiya bilan 4 ta ustun va `aivanta_apply_billing_webhook` RPC qo‘shish |
| 2 | `payment_webhook_events` | **MAVJUD EMAS** | Mavjud (RLS=true, 20 ustun, 5 index) | Mavjud (Wave 3 + Wave 4.1) | **CRITICAL** | Forward-only Wave 3/4.1 release paketi bilan yaratish |
| 3 | `workspace_ai_cost_budgets` | **MAVJUD EMAS** | Mavjud (RLS=true, 5 ustun, 1 index) | Mavjud (Cost Guard) | **CRITICAL** | Forward-only AI Cost Guard release paketi bilan yaratish |
| 4 | `workspace_ai_cost_events` | **MAVJUD EMAS** | Mavjud (RLS=true, 16 ustun, 4 index) | Mavjud (Cost Guard + rate versions) | **CRITICAL** | Forward-only AI Cost Guard release paketi bilan yaratish |
| 5 | `video_render_jobs` | **MAVJUD EMAS** | Mavjud (RLS=true, 41 ustun, 5 index, 3 RLS policy, 1 trigger) | Mavjud (Wave 3 + Wave 4.2) | **HIGH** | Forward-only Wave 3 + Wave 4.2 release paketi bilan yaratish |
| 6 | `video_render_job_events` | **MAVJUD EMAS** | Mavjud (RLS=true, 9 ustun, 3 index, 1 RLS policy) | Mavjud (Wave 4.2) | **HIGH** | Forward-only Wave 4.2 release paketi bilan yaratish |
| 7 | `video_worker_heartbeats` | **MAVJUD EMAS** | Mavjud (RLS=true, 11 ustun, 1 index, server-only) | Mavjud (Wave 4.2) | **HIGH** | Forward-only Wave 4.2 release paketi bilan yaratish |
| 8 | `infrastructure_expense_ledger` | **MAVJUD EMAS** | Mavjud (RLS=true, 8 ustun, 2 index, 5 constraint) | Mavjud (Wave 4.1 P0-1 Superadmin) | **HIGH** | Forward-only Wave 4.1 release paketi bilan yaratish |
| 9 | `social_accounts` | Mavjud (RLS=true, 25 ustun, 6 index, 10 constraint, 1 policy) | Mavjud (RLS=true, 25 ustun, 6 index, 10 constraint, 1 policy) | 25 ustun (1:1 mos) | **LOW** | Drift yo‘q (to‘liq mos) |

### 3.2. Qo‘shimcha Global Drift (Jadvallar, RPC, Storage, ACL)
- **Faqat Production’da mavjud 6 ta jadval (Staging’da yo‘q):** `aivanta_billing_events`, `aivanta_payment_orders`, `aivanta_payment_provider_transactions`, `aivanta_payment_reconciliation_incidents`, `aivanta_payment_statement_lines`, `workspace_subscription_admin_events` (+ 7 ta Click/Payme/Admin subscription RPC). **Xavf: HIGH** — Staging Production’ning haqiqiy billing jadvallarini to‘liq aks ettirmaydi!
- **Faqat Staging’da mavjud 15 ta jadval (Prod’da yo‘q):** yuqoridagi 7 ta Wave 3/4 jadvali + `ai_agent_audit_logs`, `ai_agent_runs`, `ai_agent_tasks`, `ai_provider_model_rates`, `community_inbox_items`, `elevenlabs_tts_cost_rates`, `elevenlabs_video_cost_rates`, `video_render_cost_rates` (+ 20 ta AI Cost Guard / Billing Webhook / Video Worker RPC).
- **Storage Bucket & Policy Drift (CRITICAL / HIGH):**
  - `aivanta-social`: Production’da `public: false` (to‘g‘ri, `social media follows post visibility`), lekin **Staging’da `public: true`** (`social media is publicly readable`, ya’ni `20261226050829_social_private_media_visibility.sql` Staging’ga qo‘llanmagan!).
  - `aivanta-videos`: Production’da `public: true`, Staging’da mavjud emas.
  - `video-renders`: Staging’da `public: false` (4 ta member RLS policy), Production’da mavjud emas.
- **Global RLS & ACL (PASS):** Har ikki muhitda `100%` RLS yoqilgan (Prod `57/57`, Staging `66/66`), `0` ta `TRUNCATE` grant, `anon` faqat 6 ta ochiq jadvalga `SELECT` (`articles`, `social_comments`, `social_follows`, `social_likes`, `social_posts`, `social_profiles`).

---

## 4. Risklar Tasnifi (Critical / High / Medium / Low)

- **CRITICAL:**
  1. `supabase_migrations.schema_migrations` versiya drifti (Prod: 22/28, Staging: 22/27 faqat nom bo‘yicha mos; 78/82 repo fayli versiya bo‘yicha yo‘q) — avtomatik `supabase db push` eski migratsiyalarni qayta ishga tushirib Production’ni buzishi mumkin.
  2. Repo’da 2 juft dublikat versiya prefiksi (`202612150003`, `202612160001`) — Supabase CLI `schema_migrations` PK to‘qnashuvi.
  3. Production’da Wave 3 / 4.1 / 4.2 ning 15 ta jadvali va 20 ta RPC’si yo‘q (kod deploy qilinsa Superadmin 2.0, AI Cost Guard, Billing Webhook va Video Worker ishlamaydi).
- **HIGH:**
  1. Staging’da Production’ning 6 ta billing jadvali va 7 ta Click/Payme RPC’si yo‘q (Staging ≠ Prod baseline).
  2. Staging’da `aivanta-social` bucket’i `public: true` (Prod’dagi `20261226050829` maxfiylik tuzatishi Staging’da yo‘q).
  3. Rollback qamrovi past (`13/83` = 15.7%).
- **MEDIUM:**
  1. DB-only yozuvlar (Prod’da 1 ta backup migratsiyasi, Staging’da 4 ta ad-hoc/test migratsiyasi) repo’da hujjatlanmagan.
  2. Staging’da `20261228050000_wave3_real_product_engine` yozuvida `statements = 0`.
  3. Aralash 12-xonali va 14-xonali prefiks formati (55 ta 12-xonali, 28 ta 14-xonali).
- **LOW:**
  1. `social_accounts` jadvali Prod va Staging’da 100% mos (0 drift).
  2. `202612150003_youtube_oauth.sql` da inline RLS bo‘lmagan, ammo keyingi migratsiya bilan RLS yoqilgan (Prod/Staging’da `RLS = true`).

---

## 5. Hech Narsani O‘zgartirmasdan Hal Qilinadigan Muammolar
1. **Avtomatik preflight va checksum monitoringi (ushbu Wave 4.3 da joriy qilindi):** `docs/wave4-migration-checksums.json`, `scripts/lib/migration-integrity-checker.js` va `scripts/test-wave4-migration-integrity.js` orqali yangi dublikat prefikslar, tartib buzilishi, checksum o‘zgarishi va xavfli DDL CI darajasida bloklanadi.
2. **Eski 83 ta migratsiya faylini o‘zgartirmaslik (immutable freeze):** Tarixiy fayllarni rename/delete/squash qilmasdan muzlatib saqlash.
3. **DB-only yozuvlarni inventarda qayd etish:** Prod’dagi `20261223092654` backup va Staging’dagi 4 ta ad-hoc yozuvni baseline manifestda hujjatlashtirish.

---

## 6. Yangi Forward-Only Migration Talab Qiladigan Muammolar
1. **Staging ↔ Production baseline tenglashtirish (avval Staging’da):**
   - Staging’ga `aivanta-social` maxfiylik tuzatishi (`20261226050829`) hamda Prod’dagi 6 ta payment jadvali + 7 ta Click/Payme RPC’sini idempotent forward-only migratsiya orqali keltirish.
2. **Production release paketi (faqat alohida ruxsat + backup + Staging dry-run dan keyin):**
   - `schema_migrations` tarixini `supabase migration repair --status applied` bilan rasmiy baseline holatiga keltirish (eski SQL’larni qayta yurgizmasdan).
   - Barcha Wave 3 / 4.1 / 4.2 o‘zgarishlarini (15 jadval, `workspace_subscriptions` 4 ustuni, 20 RPC, private `video-renders` bucket) yagona tekshirilgan, idempotent forward-only migratsiya zanjiri bilan qo‘llash.

---

## 7. Tavsiya Etilgan Migration Tartibi va Recovery Strategiyasi
1. **Repo tarixini saqlash:** Barcha mavjud 83 ta fayl SHA-256 manifest (`docs/wave4-migration-checksums.json`) bilan muzlatiladi; barcha yangi migratsiyalar faqat **14-xonali UTC** (`YYYYMMDDHHMMSS_<slug>.sql`) va **forward-only idempotent** (`IF NOT EXISTS`, `CREATE OR REPLACE`, inline `ENABLE ROW LEVEL SECURITY`) bo‘ladi.
2. **Dublikat prefikslarni xavfsiz hal qilish:** `202612150003` va `202612160001` fayllari rename/delete qilinmaydi (4 tasi ham Prod/Staging’da qo‘llangan). Kelajakdagi CLI release’da `schema_migrations` baseline checkpoint (yoki `archive/` + fresh baseline snapshot) orqali CLI faqat `>= 20261228080000` yangi migratsiyalarni ko‘radi.
3. **Backup & Restore talabi:** Har qanday Production migratsiyasidan oldin: (a) Supabase PITR / manual logical `pg_dump --schema-only` + to‘liq snapshot backup; (b) Staging’da backup’dan restore qilib dry-run sinov; (c) RPO/RTO va rollback tekshiruvi.
4. **Preflight & Checksum Monitoring:** Har bir PR’da `node scripts/test-wave4-migration-integrity.js` majburiy CI gate sifatida ishlaydi.
5. **Rollback mezonlari:** Rollback faqat ma’lumot yo‘qotmaydigan (non-destructive) va Staging’da `apply → rollback → re-apply` sinovidan o‘tgan migratsiyalar uchun qo‘llanadi; ma’lumotli jadvallarda faqat forward-only hotfix ishlatiladi.

---

## 8. Keyingi Xavfsiz Bajarish Bosqichi
1. **Wave 4.4 (P2 Hardening & UI):** CORS `*` fallback’ni olib tashlash, distributed rate-limiter, CSP qat’iylashtirish, `/plans.html` DEMO yorlig‘i va `/creative-studio.html` tarjimalari.
2. **Staging Baseline Reconciliation (alohida tasdiq bilan):** Staging’ni Production’ning 6 ta billing jadvali va `aivanta-social` private policy’si bilan tenglashtirish, keyin to‘liq E2E dry-run.
3. **Production Go-Live Tayyorgarligi (faqat barcha P1/P2 + tashqi credentials + backup + foydalanuvchi ruxsatidan keyin):** Baseline `schema_migrations` reconciliation → forward-only Wave 3/4 release.

---

## 9. Yakuniy Qaror: **NO-GO**
Production’da **CRITICAL** darajadagi `schema_migrations` versiya drifti (22/28), 2 juft dublikat prefiks, 15 ta yetishmayotgan jadval / 20 ta RPC hamda Staging ↔ Production o‘zaro tafovuti (6 ta Prod-only billing jadvali va `aivanta-social` bucket maxfiylik farqi) mavjudligi sababli **Production migration va deploy qat’iyan NO-GO**. Production va Staging DB’lari ushbu audit davomida **100% read-only** saqlandi.
