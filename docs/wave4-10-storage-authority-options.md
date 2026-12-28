# AIVANTA — Wave 4.10: Storage Policy Authority Options

**Sana (Asia/Tashkent):** 2026-12-28 UTC+5  
**Branch:** `audit/wave4-10-storage-policy-authority-resolution`  
**Asos:** `origin/audit/wave4-9-final-staging-authorization-preflight` @ `796ee538dcb0f29caed89819e43c567cb3d14e12`  
**Qaror:** **BLOCKED — NO VERIFIED AUTHORITY PATH** (batafsil: `docs/wave4-10-final-decision.md`)

Barcha jonli so'rovlar faqat read-only `SELECT` (Supabase MCP `execute_sql`). Staging va Production'da DDL/DML, policy o'zgartirish, GRANT/REVOKE, migration repair bajarilmadi. Secret, parol yoki connection string bu hujjatda yo'q.

Belgilar:
- **FACT** — rasmiy Supabase hujjati, rasmiy Supabase manba kodi yoki jonli read-only dalil bilan tasdiqlangan.
- **LOCAL-EVIDENCE** — izolyatsiyalangan lokal PostgreSQL 17.12 + supautils 4.0.1 sinovi (jonli Staging'da bajarilmagan).
- **UNVERIFIED** — hujjatlashtirilmagan yoki bajarib tekshirilmagan.

---

## 1. Rasmiy hujjatlar topilmalari

| # | Manba | Hujjatdagi mazmun | Tasnif |
|---|---|---|---|
| D1 | https://supabase.com/docs/guides/database/postgres/roles | `postgres`: "The default role you connect as, in the Dashboard and with your database password ... but it isn't a superuser." | FACT |
| D2 | o'sha sahifa | `dashboard_user`: "Queries you run in the Dashboard execute as `postgres`". | FACT |
| D3 | o'sha sahifa | `cli_login_postgres`: CLI vaqtinchalik rol bilan ulanadi va `postgres` ga o'tadi; "Your migrations and queries run as `postgres`". | FACT |
| D4 | o'sha sahifa | "You can't drop or alter the roles that Supabase services depend on, such as `supabase_admin`, `supabase_auth_admin`, and `supabase_storage_admin`, or grant membership in them." | FACT |
| D5 | o'sha sahifa, "Ownership of Supabase schemas" | `storage` jadvallari egasi `supabase_storage_admin`; "`postgres` isn't a member of `supabase_admin`, `supabase_auth_admin`, or `supabase_storage_admin`." | FACT |
| D6 | o'sha sahifa, "Restrictions on the `auth`, `storage`, and `realtime` schemas" | `postgres` storage strukturasini o'zgartira olmaydi, lekin: "You can still: ... Create RLS policies and triggers on the tables you work with, such as `auth.users`, `storage.objects` ...". `supautils.policy_grants` policy yaratish mumkin bo'lgan jadvallar ro'yxatini belgilaydi. `must be owner` xatosi indeks yaratish, jadval o'chirish yoki o'zgartirishda kutiladi. | FACT |
| D7 | https://supabase.com/docs/guides/storage/security/access-control | Policy SQL'ni "SQL Editor in the Supabase Dashboard or with `psql` over a direct connection" orqali bajarish tavsiya etiladi. Namunalar `auth.jwt()` ishlatadi. | FACT |
| D8 | https://supabase.com/docs/guides/storage/quickstart | "To restrict access to your files you can use either the Dashboard or SQL." Dashboard: Storage → Policies → `OBJECTS` jadvalida "Add Policies" → SELECT/INSERT/UPDATE/DELETE → nom → SQL ifoda. | FACT (yaratish) |
| D9 | https://github.com/supabase/supautils (README, "Manage Policies") | `supautils.policy_grants` egasi bo'lmagan rolga policy boshqarishga ruxsat beradi: "This includes `CREATE POLICY`, `ALTER POLICY`, `DROP POLICY` and `COMMENT ON POLICY`." | FACT |
| D10 | https://github.com/supabase/postgres `ansible/files/postgresql_config/supautils.conf.j2` | `supautils.policy_grants` ichida `postgres` uchun `storage.objects` va `storage.buckets` bor. | FACT |
| D11 | https://github.com/supabase/supabase `apps/studio/components/interfaces/Storage/StoragePolicies/StoragePolicies.utils.ts` | Dashboard Storage policy muharriri `CREATE POLICY ... AS PERMISSIVE FOR <command>` va tahrirlashda `BEGIN; ALTER POLICY ...; COMMIT;` SQL'ini hosil qiladi; ifodalardagi bo'sh joylar bitta probelga keltiriladi. | FACT (manba kodi; UI xatti-harakati jonli tekshirilmagan) |
| D12 | https://supabase.com/docs/guides/deployment/database-migrations | "If a migration shows as missing in the remote history table but the schema change is already there (for example, it was applied manually), you can mark it as applied without re-running it: `supabase migration repair --status applied <migration-timestamp> --remote`". "`migration repair` updates the tracking table only — it does not apply or revert any SQL." | FACT |
| D13 | https://supabase.com/docs/guides/storage/buckets/creating-buckets | Bucket Dashboard yoki SQL orqali yaratiladi; mavjud bucket cheklovlari `updateBucket` bilan o'zgartiriladi. Dashboard'da mavjud bucket'ni public/private qilish tugmasi bu sahifada tasvirlanmagan. | FACT / Dashboard toggle: UNVERIFIED |
| D14 | https://github.com/orgs/supabase/discussions/38990 | Hamjamiyat collaborator'i hosted'da Storage UI policy editor orqali update/delete ishlashini yozgan. Bu rasmiy hujjat emas. | UNVERIFIED (rasmiy emas) |

Hujjatlarda **aytilmagan** narsalar (UNVERIFIED / NOT DOCUMENTED):
- Dashboard Storage Policies UI qaysi ma'lumotlar bazasi roli bilan policy DDL bajarishi.
- `CREATE POLICY` ifodasi jadval egasi huquqlari bilan tekshirilishi.
- `storage.objects` policy ifodasi `auth` sxemasidagi funksiyaga murojaat qilganda nima bo'lishi.

## 2. supautils qanday ishlaydi (manba kodi)

supautils 4.0.1 `src/table_grants.c` (commit `d9a7a95211904b2d759637e535089f0f941c4215`): `CREATE POLICY`, `ALTER POLICY`, `DROP POLICY` va `COMMENT ON POLICY` uchun joriy rol grant ro'yxatida bo'lsa, buyruq `RUN_ELEVATED_REL_OWNER(relid, ...)` orqali **jadval egasi** nomidan bajariladi. Demak, policy ifodasidagi obyektlarga (`auth.uid()`) kirish huquqi `postgres` emas, `supabase_storage_admin` bo'yicha tekshiriladi. Bu — manba kodidan olingan FACT; uning jonli Staging'dagi natijasi bajarib tekshirilmagan.

## 3. Jonli read-only dalillar (2026-12-28, MCP `execute_sql`, faqat SELECT)

| Tekshiruv | Staging `avzwtwbwzbzsbaknpoxm` | Production `jmeiqyktdzbrcbbrbdtl` |
|---|---|---|
| `current_user` / `session_user` | `postgres` / `postgres` | `postgres` |
| Server | PostgreSQL 17.12 | PostgreSQL 17.x |
| `rolsuper` | false | — |
| `session_preload_libraries` | `supautils` | `supautils` |
| `supautils.version` | 4.0.1 | 4.0.1 |
| `supautils.policy_grants` | `postgres` → `storage.objects`, `storage.buckets` bor; `pending_restart = false` | — |
| `storage.objects` / `storage.buckets` egasi | `supabase_storage_admin` | `supabase_storage_admin` |
| `postgres` → `supabase_storage_admin` a'zoligi | false | — |
| `has_table_privilege('postgres','storage.buckets','UPDATE')` | true | — |
| `has_schema_privilege('postgres','auth','USAGE')` | true | true |
| `has_schema_privilege('supabase_storage_admin','auth','USAGE')` | **false** | **false** |
| `storage.objects` qatorlari | 0 | — |
| `schema_migrations` | 27 | 28 |
| `aivanta-social.public` | true | false |
| `storage.objects` policy soni | 9 | 5 |

Production `schema_migrations` da `20261226050829 social_private_media_visibility` yozuvi bor va Production'da `social media follows post visibility` policy mavjud. Bu policy Production'da qaysi rol/kanal bilan yaratilgani tarixdan aniqlanmaydi (UNVERIFIED). Bu M1 ifodasi hosted muhitda yaratilishi mumkinligini istisno qilmaydi, lekin qaysi vakolat bilan yaratilgani isbotlanmagan.

### Staging `storage.objects` dagi 9 ta policy (jonli, read-only)

| Policy | Buyruq | Rollar | Bucket |
|---|---|---|---|
| `social media is publicly readable` | SELECT | anon, authenticated | `aivanta-social` (`bucket_id = 'aivanta-social'`) |
| `users delete their own social media` | DELETE | authenticated | `aivanta-social` |
| `users update their own social media` | UPDATE | authenticated | `aivanta-social` |
| `users upload into their own social folder` | INSERT | authenticated | `aivanta-social` |
| `video_renders_delete_member` | DELETE | authenticated | `video-renders` |
| `video_renders_insert_member` | INSERT | authenticated | `video-renders` |
| `video_renders_select_member` | SELECT | authenticated | `video-renders` |
| `video_renders_update_member` | UPDATE | authenticated | `video-renders` |
| `workspace editors upload creative media` | INSERT | authenticated | `aivanta-creative-assets` |

`storage.buckets` da policy yo'q (0).

## 4. Wave 4.9 xulosasini qayta baholash

Wave 4.9 `00-G9` gate'i faqat egalikni tekshiradi (`superuser OR pg_has_role(current_user, owner, 'USAGE')`) va supautils `policy_grants` ni hisobga olmaydi. Wave 4.9 lokal rol simulyatsiyasi supautils'siz PostgreSQL'da bajarilgan. Shuning uchun:
- `STOP[00-G9]` — `postgres` egasi emasligini isbotlaydi (FACT), lekin policy DDL mumkin emasligini isbotlamaydi.
- Lokal `must be owner of relation objects` — supautils yo'q muhit natijasi.

Wave 4.10 lokal sinovi supautils 4.0.1 ni Staging'dagi kabi `session_preload_libraries = 'supautils'` va aynan o'sha `policy_grants` bilan yukladi, Checkpoint B1 nusxasini tikladi va jonli `postgres` rolini takrorladi.

## 5. Lokal sinov (PG 17.12 + supautils 4.0.1, B1 tiklangan nusxa) — LOCAL-EVIDENCE

| Sinov (`postgres`, superuser emas, storage admin a'zosi emas) | Natija |
|---|---|
| supautils'siz `01-m1-exec.sql` | `must be owner of relation objects` (Wave 4.9 bilan bir xil) |
| supautils bilan `00-preflight` | exit 3, `STOP[00-G9]` (gate egalikni tekshiradi) |
| `DROP POLICY IF EXISTS "social media is publicly readable" ON storage.objects` | **o'tdi** |
| `COMMENT ON POLICY` | **o'tdi** |
| `UPDATE storage.buckets SET public = false WHERE id = 'aivanta-social'` | **o'tdi** |
| `CREATE POLICY` — `auth` sxemasiga murojaat qilmaydigan ifoda | **o'tdi** |
| `CREATE POLICY ... USING (owner = (SELECT auth.uid()))` | **yiqildi**: `permission denied for schema auth` |
| M1 to'liq `CREATE POLICY "social media follows post visibility"` | **yiqildi**: `permission denied for schema auth` (M1 49-qator) |
| `01-m1-exec.sql` to'liq wrapper | exit 3; tranzaksiya bekor: `aivanta-social.public` `true` bo'lib qoldi, eski policy saqlandi |
| `CREATE POLICY` `supabase_storage_admin` nomidan | `permission denied for schema auth` |
| `ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY` | `must be owner of table objects` (kutilgan) |
| Faqat lokal diagnostika: `GRANT USAGE ON SCHEMA auth TO supabase_storage_admin` (faqat lokal klaster) | M1 wrapper exit 0, `CREATE POLICY` va `COMMENT` o'tdi |

Xulosa (LOCAL-EVIDENCE): supautils `postgres` ga `storage.objects` policy'larini DROP/CREATE/COMMENT qilish imkonini beradi, **lekin** policy ifodasi `auth` sxemasidagi funksiyaga murojaat qilsa, buyruq jadval egasi nomidan bajarilgani va egasida `auth` USAGE yo'qligi sababli yiqiladi. M1 aynan shunday policy yaratadi. Bu sabab faqat lokal grant bilan tasdiqlandi; jonli Staging'da GRANT taqiqlangan va bajarilmadi.

## 6. Kanallar taqqoslash

| Kanal | Qaysi DB roli (dalil) | `storage.buckets` UPDATE | `storage.objects` DROP POLICY | M1 `CREATE POLICY` (`auth.uid()` bilan) | Holat |
|---|---|---|---|---|---|
| Dashboard → Storage → Policies UI | Hujjatda ko'rsatilmagan (UNVERIFIED). Studio manbasi `CREATE POLICY`/`ALTER POLICY` SQL hosil qiladi (D11) | Yo'q (bucket sozlamasi alohida) | UI delete rasmiy hujjatda tasvirlanmagan (D14 faqat hamjamiyat) | Agar `postgres` yoki egasi nomidan bajarilsa, lokal dalil bo'yicha xuddi shu `auth` xatosi kutiladi (UNVERIFIED) | **Tasdiqlanmagan** |
| Dashboard → SQL Editor | `postgres` (D2) | Ha (privilege true) | Ha (LOCAL-EVIDENCE) | Lokal sinovda `permission denied for schema auth` | **Tasdiqlanmagan / kutilgan xato** |
| Supabase CLI (`db push` / migration) | `postgres` (D3); `db push` taqiqlangan | Ha | Ha (LOCAL-EVIDENCE) | Xuddi shu xato kutiladi | **Tasdiqlanmagan**; `db push` taqiqlangan |
| Supabase MCP `execute_sql` / `apply_migration` | `execute_sql` = `postgres` (Wave 4.9 jonli); `apply_migration` versiyani server vaqti bilan yozadi | Ha | Ha (LOCAL-EVIDENCE) | Xuddi shu xato kutiladi | **Tasdiqlanmagan** |
| To'g'ridan-to'g'ri `psql` (pooler) | `postgres` (Wave 4.9 jonli) | Ha | Ha (LOCAL-EVIDENCE) | Lokal sinovda `permission denied for schema auth` | **Tasdiqlanmagan / kutilgan xato** |
| `supabase_admin` (platforma superuser) | Faqat Supabase platformasi | Ha | Ha | Lokal sinovda superuser egalik/elevatsiya cheklovlariga bog'liq emas; jonli tekshirilmagan | Faqat Supabase Support orqali; bizda kanal yo'q |

## 7. Vakolat tahlili

### `storage.buckets` → `aivanta-social.public = false`
- FACT: `postgres` da `storage.buckets` UPDATE huquqi bor (jonli).
- LOCAL-EVIDENCE: `UPDATE` `postgres` bilan o'tdi.
- Dashboard toggle: rasmiy hujjatda aniq tasvirlanmagan (UNVERIFIED), lekin SQL yo'li yetarli.
- Bu qism **bloklovchi emas**. M1 wrapper ichida bu UPDATE bajariladi, lekin keyingi `CREATE POLICY` xatosi sabab bekor bo'ladi.

### `storage.objects` → `DROP POLICY` / `CREATE POLICY`
- `DROP POLICY IF EXISTS`: supautils orqali `postgres` uchun mumkin (D6, D9, LOCAL-EVIDENCE).
- `CREATE POLICY` (`auth.uid()` bilan): lokal sinovda `permission denied for schema auth`. Rasmiy hujjatlar bu holatni tasvirlamaydi.
- `COMMENT ON POLICY`: lokal sinovda o'tdi.

## 8. Xulosa

M1 ning policy qismini mavjud operator kanallari orqali xavfsiz va to'liq bajarish **rasmiy hujjatlar bilan tasdiqlanmadi**, lokal dalil esa M1 `CREATE POLICY` bosqichi `permission denied for schema auth` bilan yiqilishini ko'rsatdi. Dashboard UI vakolati hujjatlashtirilmagan. Shuning uchun rasmiy yo'l Supabase Support javobiga bog'liq (`docs/wave4-10-supabase-support-request.md`).
