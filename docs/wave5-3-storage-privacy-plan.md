# AIVANTA — Wave 5.3: aivanta-social Storage maxfiyligi rejasi

**Sana:** 2026-12-29 (Asia/Tashkent)
**Branch:** `fix/wave5-3-social-storage-privacy` (asos: production `main` `3f91da71`)
**Holat:** faqat tayyorlangan. Hech qanday bucket, policy, grant, auth sozlamasi yoki migratsiya Production yoki Staging'da o'zgartirilmadi. Jonli tekshiruvlar faqat `SELECT` (Supabase connector).

## 1. Muammo va root cause

**Muammo (P1, yashirilmaydi):** Staging `avzwtwbwzbzsbaknpoxm` da `aivanta-social` bucket **public = true** va `social media is publicly readable` SELECT policy (anon, authenticated, `bucket_id = 'aivanta-social'`) anon foydalanuvchiga butun bucket ro'yxatini va fayllarni ochiq URL orqali olish imkonini beradi. Hozir Staging bucket'da 0 ta obyekt bor, shuning uchun hozircha sizib chiqqan fayl yo'q, lekin birinchi yuklashdanoq xavf paydo bo'ladi.

**Root cause:**
1. `202612160004_social_creator_platform.sql` bucket'ni `public = true` qilib yaratgan va butun bucket uchun ochiq o'qish policy'sini qo'shgan.
2. Production'da bu `20261226050829_social_private_media_visibility.sql` bilan tuzatilgan (bucket private, o'qish post ko'rinishiga bog'liq). Bu migratsiya Staging'ga qo'llanmagan.
3. Staging uchun tayyorlangan M1 `20261229080000_reconcile_staging_social_private_storage.sql` policy ichida `auth.uid()` ishlatadi. supautils storage policy DDL'ni jadval egasi `supabase_storage_admin` nomidan bajaradi, bu rolda esa `auth` sxemasiga USAGE yo'q, shuning uchun `CREATE POLICY` `permission denied for schema auth` bilan yiqiladi (Wave 4.10; bu ishda lokal simulyatsiyada yana tasdiqlandi). `(select auth.uid())` varianti ham xuddi shunday yiqiladi.
4. `social.js` media faylni post qatori yaratilishidan **oldin** yuklaydi. Composer Everyone / Followers / Only me tanlovini beradi. Bucket public bo'lgani uchun Followers va Only me postlarining rasmlari, videolari va reel cover'lari ham ochiq URL orqali o'qiladi.

## 2. Production va Staging farqi (read-only, 2026-12-29)

| Tekshiruv | Production `jmeiqyktdzbrcbbrbdtl` | Staging `avzwtwbwzbzsbaknpoxm` |
|---|---|---|
| `aivanta-social.public` | **false** | **true** |
| Bucket limit / MIME | 100 MB; jpeg, png, webp, gif, mp4, webm, quicktime | bir xil |
| Boshqa bucketlar | `aivanta-creative-assets` private, `aivanta-videos` public | `aivanta-creative-assets` private, `video-renders` private |
| `aivanta-social` SELECT policy | `social media follows post visibility` (anon, authenticated; post muallifi / published+public / published+followers+follow) | `social media is publicly readable` (anon, authenticated; butun bucket) |
| INSERT policy | `users upload into their own social folder`: folder[1] = `auth.uid()` | bir xil |
| UPDATE / DELETE policy | owner = `auth.uid()` | bir xil |
| `storage.objects` jami | 31 (aivanta-social: 4, aivanta-videos: 25, creative: 2) | 0 |
| `storage.objects` RLS | yoqilgan | yoqilgan |
| `supabase_storage_admin` → `auth` USAGE | false | false |
| supautils | 4.0.1, policy_grants ichida storage.objects | bir xil |
| `social_posts` | 4 (3 public published media bilan, 1 private media'siz) | 0 |
| `social_posts` SELECT policy | public published / author / followers | bir xil (faqat initplan yozilishi farq qiladi) |

Production'dagi 3 ta media'li postda `media_url` eski to'liq **public URL** (`/storage/v1/object/public/aivanta-social/<path>`) bo'lib saqlangan va u `media_path` bilan mos. 1 ta `media_thumbnail_url` ham eski public URL. Barcha 4 ta aivanta-social obyekt muallif papkasida, postga bog'lanmagan (orphan) obyekt yo'q. `anon` `social_posts.media_path`, `media_url`, `media_thumbnail_url` ustunlarini o'qiy oladi, lekin faqat RLS ruxsat bergan qatorlarni.

## 3. Kod yo'llari

| Joy | Amal | URL turi |
|---|---|---|
| `social.js` composer (`postForm` submit) | `<uid>/<uuid>.<ext>` va reel cover `<uid>/<uuid>-cover.jpg` yuklaydi, keyin `social_posts` insert qiladi; xato bo'lsa fayllarni o'chiradi | yozish |
| `social.js` `hydratePosts` (feed, reels/moments, profil, saqlanganlar, `?p=` havola) | `media_path` bo'yicha `createSignedUrl(path, 3600)`; cover `storage://aivanta-social/` yoki eski public URL'dan path ajratib signed URL | signed URL |
| `social.js` `postCard` | `media_url` va `media_thumbnail_url` ni `<img>` / `<video poster>` ga qo'yadi | hydrate qilingan signed URL |
| Netlify functions (`social-media-manager`, `social-ai-crud`) | `aivanta-creative-assets` bucket bilan ishlaydi | `aivanta-social` ga tegmaydi |

`getPublicUrl` hech qayerda ishlatilmaydi. DB'da: `social_posts.media_path` = path; `media_url` yangi postlarda `null`, eski Production qatorlarida to'liq public URL; `media_thumbnail_url` = `storage://aivanta-social/<path>` yoki eski public URL.

**Muhim cheklov:** client signed URL ishlatishi public bucket'ni himoya qilmaydi. Bucket public bo'lsa, `/storage/v1/object/public/aivanta-social/<path>` manzili policy'dan qat'i nazar ishlaydi va path'ni `media_path` ustunidan yoki bucket ro'yxatidan olish mumkin. Shuning uchun haqiqiy tuzatish — bucket'ni private qilish va ochiq SELECT policy'ni almashtirish.

## 4. Dizayn

1. **Private bucket.** `aivanta-social.public = false`. Everyone postlar ham signed URL orqali beriladi (hozirgi client allaqachon shunday qiladi), shuning uchun ochiq postlar ishlashda davom etadi.
2. **Ko'rinishga bog'liq o'qish.** Yangi SELECT policy `auth` sxemasiga murojaat qilmaydi: u `public.social_posts` da shu obyektga ishora qiluvchi qator bor-yo'qligini tekshiradi. Bu subquery so'rov yuborgan rol (anon/authenticated) huquqi bilan va `social_posts` RLS'i ostida bajariladi, demak mavjud post ko'rinishi qoidasi (Everyone / Followers + follow / Only me = muallif) media'ga ham qo'llanadi.
3. **Egalik bog'lash.** Obyekt post muallifining papkasida bo'lishi shart (`(storage.foldername(name))[1] = p.author_id::text`). Bu Production policy'sida yo'q qo'shimcha himoya: boshqa foydalanuvchi birovning private fayl yo'lini o'zining public postiga yozib, uni ochib qo'ya olmaydi.
4. **Yozish policy'lari** allaqachon egalikka asoslangan (INSERT: o'z papkasi; UPDATE/DELETE: owner). Ular o'zgartirilmaydi.
5. **Pending upload.** Alohida `pending/` papka kerak emas: post hali yaratilmagan faylga hech bir post ishora qilmaydi, shuning uchun uni anon, boshqa user va hatto egasi ham API orqali o'qiy olmaydi (simulyatsiyada tekshirildi). Composer preview lokal blob orqali ishlaydi. Insert xato bo'lsa, client faylni o'chiradi.
6. **Eski URL'lar.** Policy eski public URL, signed URL va `storage://` ko'rinishidagi `media_url` / `media_thumbnail_url` qiymatlarini path'ga aylantirib solishtiradi. Client va server moduli ham shu qiymatlarni path'ga aylantiradi va faqat signed URL qaytaradi.
7. **Server funksiyasi (ixtiyoriy).** `netlify/functions/social-media-url.js` postni service role bilan o'qiydi, ko'rinishni o'zi tekshiradi va 5 daqiqalik signed URL qaytaradi. Anonim faqat published Everyone post media'sini oladi. Ko'rinmaydigan va mavjud bo'lmagan post uchun bir xil 404. Default holatda `social.js` uni chaqirmaydi (`window.AIVANTA_SOCIAL_MEDIA_SERVER_SIGNING === true` bo'lgandagina); server javob bermasa, mavjud client signed URL yo'liga qaytadi. Bu public va private bucket bilan ishlaydi, lekin public bucket'dagi ochiq URL muammosini hal qilmaydi.

## 5. Migratsiya va rollback

- Migratsiya: `supabase/migrations/20261229100000_social_media_private_storage.sql`
- Rollback: `supabase/rollback/rollback_20261229100000_social_media_private_storage.sql` (Staging'ni oldingi public holatga qaytaradi — bu ochiq saqlash muammosini qayta ochadi, faqat oxirgi chora; Production'da ishlatilmaydi)
- Lokal simulyatsiya: `scripts/test-wave5-3-storage-privacy-migration.js` — PostgreSQL 17.12 + supautils 4.0.1, Staging Checkpoint B1 nusxasi, non-superuser `postgres`. Natija: 18/18 PASS.

**Migratsiya sifatida bajariladigan qismlar (postgres):** bucket UPDATE, eski policy DROP, yangi policy CREATE, COMMENT. Lokal simulyatsiyada hammasi o'tdi.
**Dashboard yoki Support kerak bo'lishi mumkin bo'lgan holat:** agar hosted Staging'da yangi `CREATE POLICY` baribir rad etilsa (lokal model hosted muhitdan farq qilsa), tranzaksiya to'liq bekor bo'ladi va bucket public bo'lib qoladi. Bunda variantlar: (a) xuddi shu policy SQL'ini Dashboard → Storage → Policies orqali yaratish (Dashboard qaysi rol bilan bajarishi hujjatlashtirilmagan, UNVERIFIED); (b) Supabase Support'dan policy'ni platforma roli bilan yaratishni so'rash. `GRANT USAGE ON SCHEMA auth` yechim emas va taqiqlangan.

## 6. Bosqichma-bosqich rollout (avval Staging)

Har bir gate uchun egasining **alohida aniq tasdig'i** kerak. Phase B tasdig'i hali berilmagan.

| Bosqich | Ish | Gate |
|---|---|---|
| 0 | Kod (client compatibility + server funksiyasi) PR orqali ko'rib chiqiladi | merge faqat egasi ruxsati bilan |
| 1 | Staging precheck (quyidagi so'rovlar), Checkpoint backup | o'qish, tasdiq shart emas |
| 2 | Staging'da `20261229100000` ni bitta tranzaksiyada qo'llash | **egasining alohida Phase B / M1 tasdig'i** |
| 3 | Staging postcheck + signed URL QA (Everyone anon, Followers follower/non-follower, Only me owner/boshqa) test akkauntlar bilan | QA PASS bo'lishi shart |
| 4 | Migration history: faqat postcheck PASS bo'lsa, alohida tasdiq bilan repair | alohida tasdiq |
| 5 | Production: hozir private va policy bor. Production policy'siga egalik bog'lashni qo'shish alohida qaror | **alohida Production tasdig'i**; bu migratsiya Production uchun mo'ljallanmagan |

Oldingi M1 `20261229080000` bu revision bilan almashtiriladi; ikkalasini ham qo'llash kerak emas.

## 7. Signup xavfsizligi rejasi (alohida)

Hozirgi holat (oldingi auditdan): Staging'da signup ochiq, email tasdiqlash talab qilinadi, faqat email provider. Ochiq signup begona odamga akkaunt ochib, o'z papkasiga fayl yuklash imkonini beradi.

| Variant | Afzalligi | Kamchiligi | Egasining qadamlari |
|---|---|---|---|
| Staging'da signup'ni yopish | Eng oddiy, begona ro'yxatdan o'tolmaydi | Yangi test user yaratish uchun Dashboard kerak | Supabase Dashboard → Staging → Authentication → Sign In / Providers → "Allow new users to sign up" ni o'chirish. Faqat Staging'da. |
| Invite yoki allowlist | Nazoratli test userlar | Qo'shimcha kod yoki Auth hook kerak | Allowlist'ni Before User Created hook yoki server tekshiruvi bilan joriy qilish; alohida PR |
| Deploy Preview'larni parol bilan himoyalash | Preview URL'ini bilgan begona kira olmaydi | Netlify pullik reja talab qilishi mumkin; QA uchun parol ulashish | Netlify → Site configuration → Access & security → Visitor access → password |
| Production signup uchun rate limit / captcha | Bot va ommaviy ro'yxatdan o'tishni kamaytiradi | Foydalanuvchiga qo'shimcha qadam; captcha kalitlari kerak | Supabase Dashboard → Production → Authentication → Attack Protection → CAPTCHA (Turnstile/hCaptcha) yoqish; Rate Limits bo'limida signup limitini kamaytirish |

Hech biri bu ishda bajarilmadi. Auth sozlamalari faqat egasining tasdig'i bilan o'zgartiriladi.

## 8. Tasdiqdan keyin tekshiruv so'rovlari (faqat SELECT)

```sql
-- bucket private bo'lishi kerak
select id, public from storage.buckets where id = 'aivanta-social';

-- ochiq policy yo'q, visibility policy bor
select policyname, cmd, roles, qual from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;

-- yangi policy auth sxemasiga murojaat qilmaydi va egalik bog'lashni o'z ichiga oladi
select policyname,
       qual ilike '%auth.%' as references_auth,
       qual ilike '%foldername%' as owner_folder_bound
from pg_policies
where schemaname = 'storage' and policyname = 'social media follows post visibility';

-- yozish policy'lari o'zgarmagan
select policyname, cmd, qual, with_check from pg_policies
where schemaname = 'storage'
  and policyname in ('users upload into their own social folder',
                     'users update their own social media',
                     'users delete their own social media');

-- postga bog'lanmagan aivanta-social obyektlari (pending yoki leftover)
select count(*) as unreferenced_objects
from storage.objects o
where o.bucket_id = 'aivanta-social'
  and not exists (
    select 1 from public.social_posts p
    where p.media_path = o.name
       or split_part(split_part(coalesce(p.media_url, ''), '?', 1), '/storage/v1/object/public/aivanta-social/', 2) = o.name
       or split_part(coalesce(p.media_thumbnail_url, ''), 'storage://aivanta-social/', 2) = o.name
       or split_part(split_part(coalesce(p.media_thumbnail_url, ''), '?', 1), '/storage/v1/object/public/aivanta-social/', 2) = o.name
  );

-- muallif papkasidan tashqaridagi media'ga ishora qiluvchi postlar
select count(*) as foreign_folder_refs
from public.social_posts p
where p.media_path is not null
  and split_part(p.media_path, '/', 1) <> p.author_id::text;
```

Signed URL QA (test akkauntlar, real publish yo'q): anonim `/object/public/aivanta-social/...` so'rovi private bucket'da rad etilishi kerak; anonim Followers/Only me obyekt uchun signed URL ololmasligi kerak; follower Followers media uchun signed URL olishi kerak; muallif Only me media uchun signed URL olishi kerak.

## 9. Qolgan xavflar

- Hosted Staging'da yangi policy yaratilishi jonli tekshirilmagan (faqat lokal simulyatsiya). Jonli: **NOT TESTED**.
- Path'lar URL-encoded bo'lsa, policy solishtiruvi mos kelmasligi mumkin; joriy yo'llar `<uuid>/<uuid>.<ext>` bo'lgani uchun bu kutilmaydi.
- Signed URL muddati tugaguncha ulashilgan havola ishlaydi (client 3600 s, server 300 s).
- Production policy'sida egalik bog'lash yo'q; Production bucket private, lekin begona path'ni public postga bog'lash nazariy jihatdan mumkin. Alohida qaror talab qiladi.
- Staging bucket hozircha **public** bo'lib qolmoqda, chunki migratsiya tasdiqsiz qo'llanmaydi.
