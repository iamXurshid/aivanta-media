# AIVANTA — Wave 4.10: Final Decision

**Sana (Asia/Tashkent):** 2026-12-28 UTC+5  
**Branch:** `audit/wave4-10-storage-policy-authority-resolution`  
**Asos:** `origin/audit/wave4-9-final-staging-authorization-preflight` @ `796ee538dcb0f29caed89819e43c567cb3d14e12`

## YAKUNIY QAROR: **BLOCKED — NO VERIFIED AUTHORITY PATH**

Sabab: rasmiy Supabase hujjatlari `postgres` `storage.objects` da RLS policy yarata olishini aytadi, lekin policy ifodasi `auth` sxemasidagi `auth.uid()` ga murojaat qilgan holatni tasvirlamaydi. Lokal PG 17.12 + supautils 4.0.1 (Staging bilan bir xil versiya va `policy_grants`) sinovida M1 ning `CREATE POLICY "social media follows post visibility"` bosqichi `permission denied for schema auth` bilan yiqildi. Dashboard → Storage → Policies UI qaysi vakolat bilan ishlashi hujjatlashtirilmagan. Shuning uchun M1 ni to'liq va atomar bajaradigan rasmiy yo'l **tasdiqlanmagan**.

Phase B boshlanmadi. Production va Staging faqat read-only o'qildi.

---

## 1. Xavfsizlik kafolatlari

| Savol | Javob |
|---|---|
| Production `jmeiqyktdzbrcbbrbdtl` | Faqat read-only `SELECT` (rol huquqlari, policy ro'yxati, `schema_migrations` = 28) |
| Staging `avzwtwbwzbzsbaknpoxm` | Faqat read-only `SELECT` (`schema_migrations` = 27, `storage.objects` = 0, `aivanta-social.public` = true, 9 policy) |
| DDL/DML, policy yaratish/o'chirish, GRANT/REVOKE | Jonli bazalarda **yo'q**. Lokal diagnostika grant faqat bir martalik lokal klasterda bo'ldi va klaster o'chirildi |
| `migration repair`, `db push`, `apply_migration`, migratsiya ijrosi | **Yo'q** |
| Merge / deploy / force-push / PR | **Yo'q** |
| Secret chiqarildimi | **Yo'q** |

## 2. Asosiy dalillar

1. **FACT (hujjat):** `postgres` Dashboard va parol ulanishlarida standart rol, superuser emas; Dashboard so'rovlari `postgres` bilan bajariladi; CLI migratsiyalari `postgres` bilan bajariladi (https://supabase.com/docs/guides/database/postgres/roles).
2. **FACT (hujjat):** `postgres` cheklangan `storage` sxemasida ham "Create RLS policies ... on ... `storage.objects`" qila oladi (o'sha sahifa).
3. **FACT (supautils README):** `policy_grants` `CREATE POLICY`, `ALTER POLICY`, `DROP POLICY`, `COMMENT ON POLICY` ni qamrab oladi.
4. **FACT (supautils manba kodi 4.0.1):** bu buyruqlar `RUN_ELEVATED_REL_OWNER` orqali jadval egasi nomidan bajariladi.
5. **FACT (jonli read-only):** Staging va Production'da `supabase_storage_admin` da `auth` sxemasiga `USAGE` **yo'q**; `postgres` da bor.
6. **LOCAL-EVIDENCE:** `postgres` bilan `DROP POLICY`, `COMMENT ON POLICY`, bucket `UPDATE` va `auth` ga murojaat qilmaydigan `CREATE POLICY` o'tdi; `auth.uid()` ishlatadigan M1 `CREATE POLICY` `permission denied for schema auth` bilan yiqildi va tranzaksiya bekor bo'ldi.
7. **UNVERIFIED:** Dashboard Storage Policies UI ning DB roli; jonli Staging'da M1 `CREATE POLICY` natijasi (bajarish taqiqlangan).
8. **Qarshi dalil, tushuntirilmagan:** Production'da `20261226050829 social_private_media_visibility` migratsiyasi tarixda bor va `social media follows post visibility` policy mavjud. U qaysi vakolat bilan yaratilgani aniqlanmadi. Bu hosted muhitda yo'l yo'qligini isbotlamaydi, lekin mavjud operator kanallari uchun ishlaydigan yo'lni ham isbotlamaydi.

Wave 4.9 dagi "`postgres` `storage.objects` policy'larini o'zgartira olmaydi" xulosasi to'liq emas: `DROP POLICY` supautils orqali mumkin. Lekin M1 blokeri yo'qolmadi — u `CREATE POLICY` bosqichida `auth` sxemasi huquqiga ko'chdi.

## 3. M1 qayta tekshiruvi

| Xususiyat | Natija |
|---|---|
| Fayl | `supabase/migrations/20261229080000_reconcile_staging_social_private_storage.sql`, SHA-256 `bd8b9d0e7fdbb2e910765390fce6004513d73af3f7dec1f7f440bf789a182e9e`, o'zgarmagan |
| Tranzaksiya | Faylning o'zida `BEGIN`/`COMMIT` yo'q. `scripts/runbooks/wave4-8/01-m1-exec.sql` uni bitta `BEGIN; ... COMMIT;` ichida bajaradi. Xatoda atomar bekor (lokal sinovda: bucket `true` bo'lib qoldi, eski policy saqlandi) |
| Dashboard UI bilan bo'linsa | Har bir UI amali alohida; atomar emas. Qisman bajarish taqiqlanadi |
| Statementlar | `UPDATE storage.buckets` (`aivanta-social`, `public = false`); `DROP POLICY IF EXISTS "social media is publicly readable"`; `DROP POLICY IF EXISTS "social media follows post visibility"`; `CREATE POLICY "social media follows post visibility" ... FOR SELECT TO anon, authenticated`; `COMMENT ON POLICY` |
| Mavjud policy'lar | Staging'da 9 ta. M1 faqat eski public-read policy'ni almashtiradi. Qolgan 8 tasi (`users delete/update/upload ... social ...`, 4 ta `video_renders_*`, `workspace editors upload creative media`) o'zgartirilmaydi |
| `storage.buckets` vakolati | `postgres` UPDATE huquqiga ega (jonli true); lokal sinovda o'tdi. Bloklovchi emas |

## 4. `schema_migrations` ni rasmiy moslashtirish rejasi (kelajak, bajarilmagan)

Manba: https://supabase.com/docs/guides/deployment/database-migrations — `migration repair` faqat kuzatuv jadvalini yangilaydi, SQL bajarmaydi.

1. M1 vakolat blokeri Supabase Support javobi va inson qarori bilan hal qilinadi.
2. M1 alohida Phase B tasdig'i bilan bajariladi.
3. `01-m1-postcheck.sql` `PASS[M1-POST]` beradi va 8 ta boshqa policy o'zgarmagani tekshiriladi.
4. Faqat shundan keyin, **alohida tasdiq bilan**: `supabase migration repair --status applied 20261229080000 --remote=<staging-ref>`.
5. Read-only `SELECT` bilan `20261229080000` yozuvi paydo bo'lgani va tarix 27 → 28 bo'lgani tekshiriladi.
6. M2 va M3 uchun xuddi shu tartib, har biri faqat o'z post-check PASS bo'lgandan keyin.

Taqiqlangan: bajarilmagan migratsiyani applied deb belgilash, qo'lda `INSERT`, `supabase db push`. Wave 4.10 da tarixga hech narsa yozilmadi. Hozir bu reja M1 bajarilmagani uchun qo'llanmaydi.

## 5. Qo'shimcha protsedura eslatmasi

Wave 4.8 `00-G9` gate'i faqat egalikni tekshiradi va supautils `policy_grants` ni hisobga olmaydi. U kelajakda ham `postgres` uchun `STOP[00-G9]` beradi. Bu gate Wave 4.10 da o'zgartirilmadi (himoyalangan fayl). Uni o'zgartirish alohida ko'rib chiqilishi kerak, va u `auth` sxemasi xatosini hal qilmaydi.

## 6. Fayllar

- `docs/wave4-10-storage-authority-options.md`
- `docs/wave4-10-dashboard-policy-procedure.md` (DO NOT EXECUTE YET)
- `docs/wave4-10-supabase-support-request.md` (yuborilmagan qoralama)
- `docs/wave4-10-final-decision.md`
- `scripts/test-wave4-10-storage-authority.js`

## 7. Ochiq risklar

1. M1 `CREATE POLICY` uchun rasmiy yo'l tasdiqlanmagan — Supabase Support javobi kerak.
2. Dashboard UI vakolati hujjatlashtirilmagan.
3. Production'dagi policy qanday yaratilgani noma'lum.
4. `storage.objects` = 0 Phase B oldidan qayta tekshiriladi.
5. Signed URL jonli QA: NOT TESTED.
6. Production relizi: NO-GO.

## 8. Keyingi qadam

Support qoralamasini yuborish yoki yubormaslik — foydalanuvchi qarori. Javob kelmaguncha va alohida Phase B tasdig'i bo'lmaguncha Staging'ga hech narsa qo'llanmaydi.
