# AIVANTA — Wave 4.9: Operator Role Verification (Staging, read-only)

**Sana (Asia/Tashkent):** 2026-12-28 UTC+5  
**Branch:** `audit/wave4-9-final-staging-authorization-preflight`  
**Asos:** `origin/audit/wave4-8-staging-execution-runbook` @ `95e75955eb489be01e7bf13c26dc1c9be9da20cb`  
**Natija:** **BLOCKED — M1 uchun bajaruvchi rol huquqi yetarli emas** (ikkala mavjud operator kanalida).

Barcha jonli so'rovlar faqat read-only (`BEGIN READ ONLY ... ROLLBACK` yoki `PGOPTIONS='-c default_transaction_read_only=on'`). Hech qanday `GRANT`, `REVOKE`, DDL yoki DML bajarilmadi. Parol, kalit yoki connection string bu hujjatda yo'q.

---

## 1. Kanallar

| Kanal | Ulanish | `current_user` | `session_user` |
|---|---|---|---|
| A — `psql` (session pooler, port 5432, user `postgres.<staging-ref>`) | Staging `avzwtwbwzbzsbaknpoxm` | `postgres` | `postgres` |
| B — Supabase MCP `execute_sql` (Management API) | Staging `avzwtwbwzbzsbaknpoxm` | `postgres` | `postgres` |

Ikkala kanal **bir xil** `postgres` roli bilan ishlaydi. Server: PostgreSQL 17.12. Kanal A da `transaction_read_only = on` tasdiqlandi.

## 2. `postgres` rol atributlari va a'zoliklari (A va B bir xil)

| Atribut | Qiymat |
|---|---|
| `rolsuper` | **false** |
| `rolbypassrls` | true |
| `rolcreaterole` | true |
| `rolinherit` | true |

`postgres` a'zo bo'lgan rollar (9 ta): `anon`, `authenticated`, `authenticator`, `pg_create_subscription`, `pg_monitor`, `pg_read_all_data`, `pg_signal_backend`, `service_role`, `supabase_privileged_role`.

| Tekshiruv | Natija |
|---|---|
| `pg_has_role(current_user,'supabase_admin','USAGE')` | **false** |
| `pg_has_role(current_user,'supabase_storage_admin','USAGE')` | **false** |
| `pg_has_role(current_user,'supabase_auth_admin','USAGE')` | **false** |
| `pg_has_role(current_user,'service_role','USAGE')` | true |
| Klasterdagi yagona superuser | `supabase_admin` (bizda bu rolga kirish kanali yo'q) |
| `supabase_privileged_role` superuser / storage admin a'zosi | false / false |

## 3. M1 (`20261229080000` — Private Storage)

| Talab | Jonli Staging natijasi | Holat |
|---|---|---|
| `storage.buckets` egasi | `supabase_storage_admin` | — |
| `storage.objects` egasi | `supabase_storage_admin` | — |
| `postgres` egasi yoki egasining a'zosi (`storage.objects`) | **false** | **YETARLI EMAS** |
| `has_table_privilege(current_user,'storage.buckets','UPDATE')` | true | OK (faqat UPDATE uchun) |
| `has_schema_privilege(current_user,'auth','USAGE')` | true | OK |
| `EXECUTE` on `auth.uid()`, `auth.role()`, `auth.jwt()` | true / true / true | OK |
| `DROP POLICY` / `CREATE POLICY` on `storage.objects` | PostgreSQL faqat jadval egasi, egasining a'zosi yoki superuserga ruxsat beradi | **YETARLI EMAS** |

M1 `UPDATE storage.buckets` ni bajara oladi, lekin 14-qatordagi `DROP POLICY IF EXISTS "social media is publicly readable" ON storage.objects` da to'xtaydi. Wrapper bitta tranzaksiya bo'lgani uchun bucket o'zgarishi ham bekor bo'ladi (izolyatsiyalangan sinovda tasdiqlandi: `aivanta-social.public` `true` bo'lib qoldi, 9 ta policy o'zgarmadi).

## 4. M2 (`20261229081000` — Legacy Billing Baseline) va M3 (`20261229082000` — Rate Limiter)

| Talab | Jonli Staging natijasi | Holat |
|---|---|---|
| `has_schema_privilege(current_user,'public','CREATE')` | true (DB egasi `postgres`, `public` egasi `pg_database_owner`) | OK |
| Jadval, sequence, indeks yaratish; `ENABLE`/`FORCE ROW LEVEL SECURITY` | yaratuvchi egasi bo'ladi | OK |
| `REVOKE`/`GRANT` ... `service_role` | `postgres` `service_role` a'zosi (ADMIN OPTION) | OK |
| `CREATE FUNCTION ... SECURITY DEFINER` | ruxsat etilgan | OK |
| Nom to'qnashuvi: 6 billing jadvali, `aivanta_click_prepare_seq`, 7 RPC, `rate_limit_buckets`, reset indeksi, 2 rate-limiter RPC | **0 ta** to'qnashuv | OK |
| Cost Guard (`workspace_ai_cost_budgets`, `workspace_ai_cost_events`) | mavjud, egasi `postgres` | OK |

Izolyatsiyalangan PG 17.12 da jonli Staging rolini aynan takrorlab (aynan o'sha a'zoliklar, DB egasi `postgres`), `postgres` bilan: M2 exit 0, M3 exit 0. M1 exit 3.

## 5. Jonli Staging'da `00-preflight-and-storage-gate.sql`

Skript avval o'qildi: faqat `SELECT` va read-only `DO` bloki, yozuv yo'q. `default_transaction_read_only=on` bilan ishga tushirildi.

- Inventar: public tables 66, RLS 66, public policies 62, functions 44, triggers 19, sequences 4, indexes 174, constraints 383, `schema_migrations` 27, `storage.objects` **0**, buckets 3.
- Bucketlar: `aivanta-creative-assets=false`, `aivanta-social=true`, `video-renders=false`.
- Qatorlar: workspaces 2, workspace_subscriptions 2, workspace_members 1, ai_provider_model_rates 1, cost budgets 0, cost events 0, social_posts 0.
- **Natija: exit 3 — `ERROR: STOP[00-G9]: role postgres cannot alter policies on storage.objects (owner supabase_storage_admin)`.**

Demak, Wave 4.8 runbook'idagi 00-G9 gate jonli Staging'da to'g'ri ishlaydi va Phase B ni M1 dan oldin to'xtatadi.

## 6. Izolyatsiyalangan PG 17.12 da rol simulyatsiyasi

| Ssenariy | Natija |
|---|---|
| `00-preflight` lokal superuser (`box`) bilan | exit 0, `PASS[00]` |
| `00-preflight` jonli rolga teng `postgres` bilan | exit 3, `STOP[00-G9]` (jonli Staging bilan bir xil) |
| `01-m1-precheck` `postgres` bilan | exit 0, `PASS[M1-PRE]` (precheck rolni tekshirmaydi — quyidagi eslatma) |
| `01-m1-exec` `postgres` bilan | exit 3, `ERROR: must be owner of relation objects` (M1 14-qator), tranzaksiya bekor |
| `02-m2-exec` `postgres` bilan (M1 bajarilmagan holatda, faqat huquq sinovi) | exit 0 |
| `03-m3-exec` `postgres` bilan | exit 0 |

Eslatma (runbook mosligi): `01-m1-precheck.sql` rol huquqini tekshirmaydi; rol gate faqat `00-preflight` dagi 00-G9 da. Shuning uchun Phase B da 00 ni o'tkazib yuborish mumkin emas.

## 7. Xulosa

| Migratsiya | Kanal A (`psql` `postgres`) | Kanal B (MCP `postgres`) |
|---|---|---|
| M1 | **BLOCKED** — `storage.objects` egasi emas | **BLOCKED** — xuddi shu rol |
| M2 | Huquqlar yetarli | Huquqlar yetarli |
| M3 | Huquqlar yetarli | Huquqlar yetarli |

Hech qanday tekshirilgan rasmiy kanal M1 ni xavfsiz bajara olmaydi. Huquq berish (`GRANT supabase_storage_admin TO postgres`) bu vazifada taqiqlangan va bajarilmadi. Blokni ochish uchun inson qarori kerak: masalan, Supabase tomonidan boshqariladigan, `storage.objects` policy o'zgartirish huquqiga ega rasmiy yo'lni aniqlash yoki alohida tasdiqlangan rol o'zgarishi. Bu qaror qabul qilinmaguncha Phase B boshlanmaydi.
