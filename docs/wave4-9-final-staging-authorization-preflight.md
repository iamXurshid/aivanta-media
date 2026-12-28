# AIVANTA — Wave 4.9: Final Staging Migration Authorization Preflight

**Sana (Asia/Tashkent):** 2026-12-28 UTC+5  
**Branch:** `audit/wave4-9-final-staging-authorization-preflight`  
**Asos:** `origin/audit/wave4-8-staging-execution-runbook` @ `95e75955eb489be01e7bf13c26dc1c9be9da20cb`

## YAKUNIY QAROR: **BLOCKED — OPERATOR ROLE / MIGRATION HISTORY / RECOVERY**

Asosiy sabab: jonli Staging'da mavjud ikkala operator kanali ham `postgres` roli bilan ishlaydi; bu rol `storage.objects` egasi (`supabase_storage_admin`) emas va superuser emas. M1 `DROP POLICY`/`CREATE POLICY` da `must be owner of relation objects` bilan to'xtaydi. Jonli `00-preflight` exit 3, `STOP[00-G9]`. Migratsiya tarixini rasmiy yo'l bilan yozish M1 muvaffaqiyatli bajarilishiga bog'liq, shuning uchun u ham bloklangan. Checkpoint B1 recovery **PASS** (recovery blokeri yo'q).

Phase B **boshlanmadi**. Alohida, aniq inson tasdig'i kutilmoqda; bundan tashqari M1 rol blokeri hal qilinishi kerak.

---

## 1. Xavfsizlik kafolatlari

| Savol | Javob |
|---|---|
| Production (`jmeiqyktdzbrcbbrbdtl`) tegilmadimi? | **HA** — faqat read-only `SELECT` (rol, `schema_migrations` = 28) |
| Staging (`avzwtwbwzbzsbaknpoxm`) tegilmadimi? | **HA** — faqat read-only `SELECT` / read-only `DO`; `schema_migrations` = 27, public tables = 66, `storage.objects` = 0, `aivanta-social.public` = true |
| DDL/DML, GRANT/REVOKE, migratsiya, `db push`? | **Yo'q** |
| Migratsiyalar faqat lokal simulyatsiya qilindimi? | **HA** — faqat `/tmp/wave49-pg-*`, Unix socket, chiqishda o'chirildi |
| Merge / deploy / force-push? | **Yo'q** |
| Secret/kalit chiqarildimi? | **Yo'q** |

## 2. Vazifalar bo'yicha natijalar

| # | Vazifa | Natija |
|---|---|---|
| 1 | Bajaruvchi rol va huquqlar | **BLOCKED (M1)** — `docs/wave4-9-operator-role-verification.md` |
| 2 | `schema_migrations` tarixi | **BLOCKED (M1 ga bog'liq)** — `docs/wave4-9-migration-history-resolution.md` |
| 3 | Signed URL QA rejasi | Tayyor, jonli QA **NOT TESTED** — `docs/wave4-9-signed-url-test-plan.md` |
| 4 | Checkpoint B1 | **PASS** |
| 5 | SQL / runbook mosligi | **PASS**, bitta eslatma bilan (quyida) |
| 6 | Yangi PG 17.12 simulyatsiyasi | **PASS** (superuser bilan); jonli rol bilan M1 **FAIL** (kutilgan bloker) |
| 8 | Checksumlar | **PASS** |

## 3. Task 1 — rol xulosasi

| Tekshiruv | psql `postgres` | MCP `execute_sql` |
|---|---|---|
| `current_user` / `session_user` | `postgres` / `postgres` | `postgres` / `postgres` |
| `rolsuper` | false | false |
| `supabase_storage_admin` a'zosi | false | false |
| `storage.objects` / `storage.buckets` egasi | `supabase_storage_admin` | `supabase_storage_admin` |
| `storage.buckets` UPDATE | true | true |
| `auth` USAGE, `auth.uid/role/jwt` EXECUTE | true | true |
| `public` CREATE | true | true |
| M1 | BLOCKED | BLOCKED |
| M2 / M3 | huquq yetarli | huquq yetarli |

## 4. Task 4 — Checkpoint B1 qayta tekshiruvi

| Artefakt | Bayt | Mode | Ciphertext SHA-256 | Plaintext SHA-256 | GCM round-trip |
|---|---:|---|---|---|---|
| `checkpoint-b1-...-full.dump.gcm` | 690,010 | 0600 | `c947bc494c26f623649f74faad1526ebf8175d8288352ffcc378d78708954c8b` | `42833f076cb8f7df3276e84dad363a703b6addbb1fc8c8e7139d40de6b6ac95a` | PASS |
| `checkpoint-b1-...-roles.sql.gcm` | 6,148 | 0600 | `a5676152d976faa3fc0b097443030baf2961d36ebb2393681d9dcf6ae1ecb29c` | `956dbac2cb19eb15e859813833a74f04671883b13a7e278377ffc38f9e4b6ea2` | PASS |

- Katalog `/workspace/aivanta-staging-backups` 0700; manifest 0600, SHA-256 `7cf053af648636d71271f23357e4bb361bfd6a422980a7b9103c9b1e0d6d47e9`.
- Kalit `/home/box/.aivanta-staging-b1-gcm-key` mavjud, 0600, Git'dan tashqarida; qiymati chiqarilmadi.
- 1 baytlik buzilish GCM autentifikatsiyasidan o'tmadi (Wave 4.9 testida).
- Jonli Staging B1 dan beri o'zgarmagan: `schema_migrations` 27, public tables 66, `storage.objects` 0.
- Git'da tracked yoki untracked backup/kalit fayl: 0.
- Eslatma: DB backup Storage binar fayllarini o'z ichiga olmaydi; hozir `storage.objects` = 0.

## 5. Task 5 — SQL va runbook mosligi

- Tartib: `00` → `01-precheck` → `01-exec` → `01-postcheck` → `02-...` → `03-...`. Mos.
- Uchala `*-exec.sql`: `\set ON_ERROR_STOP on`, `BEGIN;`, `\ir ../../../supabase/migrations/<fayl>` (yagona manba), `COMMIT;`. Mos.
- Pre/post/preflight skriptlar read-only va `STOP[...]` gate'lariga ega. Mos.
- Idempotentlik: uchala wrapper qayta ishga tushirilganda exit 0.
- **Eslatma 1:** post-checklar bosqichga xos. `01-m1-postcheck` public tables = 66, `02-m2-postcheck` = 72 kutadi. Ularni keyingi migratsiyadan keyin qayta ishga tushirish `STOP[M1-POST-7]` / `STOP[M2-POST-13]` beradi. Bu xato emas, lekin operator har post-checkni faqat o'z migratsiyasidan keyin, keyingisidan oldin ishga tushirishi kerak. Yakuniy holat uchun `03-m3-postcheck` ishlatiladi (qayta ishga tushirishdan keyin ham PASS).
- **Eslatma 2:** `01-m1-precheck` rolni tekshirmaydi; rol gate faqat `00` dagi 00-G9. 00-G9 jonli Staging rolini to'g'ri rad etdi.
- **Eslatma 3:** Wave 4.8 runbook M1 uchun `supabase_storage_admin` a'zoligiga ega `postgres` kerakligini yozgan. Jonli tekshiruv Staging `postgres` da bu a'zolik **yo'qligini** ko'rsatdi.

## 6. Task 6 — izolyatsiyalangan PostgreSQL 17.12 simulyatsiyasi

- Yangi klaster `/tmp/wave49-pg-*`, Unix socket only, PostgreSQL 17.12.
- B1 GCM deshifrlash va tiklash: 66 public tables; `pg_restore` faqat kutilgan `schema "public" already exists` xatosini berdi.
- Rollar fayli: `GRANTED BY supabase_admin` a'zolik grantlari lokal bootstrap foydalanuvchida bajarilmadi (Wave 4.8 da hujjatlashtirilgan). Jonli rolni takrorlash uchun a'zoliklar lokal superuser tomonidan `GRANTED BY` siz qayta qo'llandi va DB egasi `postgres` qilindi (faqat lokal).
- Superuser bilan 10/10 runbook skripti exit 0.
- Yakuniy holat: public tables 73, RLS 73, functions 53, triggers 19, `schema_migrations` 27, `storage.objects` 0, uchala bucket private; `social media follows post visibility` o'rnatilgan.
- Yangi 7 jadvalda anon/authenticated uchun SELECT/INSERT/UPDATE/DELETE rad: 14/14; RLS yoqilgan 7/7; FORCE RLS 1 (rate_limit_buckets).
- 7 billing RPC + 2 rate-limiter RPC: `SECURITY DEFINER`, belgilangan `search_path`, anon/authenticated EXECUTE yo'q, service_role bor.
- Mavjud qatorlar: workspaces 2, workspace_subscriptions 2, workspace_members 1, ai_provider_model_rates 1 — o'zgarmagan.
- Rate limiter: 20 parallel chaqiruv, `p_limit=5`, `p_window_ms=600000` → **5 ruxsat / 15 rad**. (`p_window_ms=60` bilan oyna chegarasi kesib o'tilgani uchun 10/10 chiqdi — bu test parametri, mahsulot xatosi emas.) 513 baytlik kalit rad etildi; anon EXECUTE rad etildi.
- Jonli rolga teng `postgres`: `00` exit 3 (`STOP[00-G9]`); `01-m1-precheck` exit 0; `01-m1-exec` exit 3 (`must be owner of relation objects`), holat o'zgarmadi; `02-m2-exec` exit 0; `03-m3-exec` exit 0.
- Vaqtinchalik ochiq fayllar `shred` qilindi, klaster to'xtatildi va o'chirildi.

## 7. Bajarilgan asosiy buyruqlar

- `git fetch origin`; `git checkout -b audit/wave4-9-final-staging-authorization-preflight origin/audit/wave4-8-staging-execution-runbook`
- Staging psql: `BEGIN READ ONLY; ... ROLLBACK;` rol/huquq/tarix so'rovlari; `PGOPTIONS='-c default_transaction_read_only=on' psql ... -f scripts/runbooks/wave4-8/00-preflight-and-storage-gate.sql`
- Supabase MCP `execute_sql` (faqat SELECT) Staging va Production; `list_migrations` Staging va Production
- `npx -y supabase@3.8.0 --version`, `migration repair --help`, `db push --help` (faqat yordam matni)
- Lokal: GCM deshifrlash (Node crypto), `initdb`, `pg_ctl`, `pg_restore`, 10 runbook skripti, rol simulyatsiyasi, concurrency
- Testlar: 8-bo'lim

## 8. Testlar

| Buyruq | Natija | Exit |
|---|---|---|
| `node scripts/test-wave4-9-authorization-preflight.js` | **9/9 PASS** | 0 |
| `node scripts/test-wave4-8-staging-execution-runbook.js` | **9/9 PASS** | 0 |
| `node scripts/test-wave4-7-staging-reconciliation.js` | **11/11 PASS** | 0 |
| To'liq repo regressiyasi (`scripts/test-*.js`) | **107/107 PASS, 0 FAIL** | 0 |
| `node scripts/build-public-site.js` | **PASS** (74 public fayl) | 0 |

Barcha testlar lokal/izolyatsiyalangan. Wave 4.9 testining PASS bo'lishi Phase B ga tayyorlikni bildirmaydi: test jonli rol bilan M1 ning **muvaffaqiyatsiz bo'lishini** kutilgan natija sifatida tekshiradi.

## 9. Ochiq risklar va inson qarori talab qiladigan masalalar

1. **M1 bajaruvchi roli (BLOCKED):** Staging `postgres` `storage.objects` policy'larini o'zgartira olmaydi. Yechim faqat inson qarori bilan: rasmiy, huquqi yetarli bajarish yo'lini aniqlash yoki alohida tasdiqlangan rol o'zgarishi. Avtomatik GRANT qilinmaydi.
2. **Migratsiya tarixi (BLOCKED, 1-ga bog'liq):** rasmiy yo'l — har bir migratsiya post-check PASS bo'lgandan keyin `supabase migration repair --status applied <fayl versiyasi>`. MCP `apply_migration` server vaqtli versiya yozadi. Hech qachon bajarilmagan migratsiya belgilanmaydi.
3. **Signed URL jonli QA:** NOT TESTED; M1 dan keyin va fixture yozuvlari uchun alohida ruxsat bilan.
4. **Storage gate:** Phase B oldidan `storage.objects` = 0 qayta tekshiriladi; > 0 bo'lsa yopiq binar eksport + SHA-256 manifest kerak.
5. **Production:** NO-GO bo'lib qoladi.
