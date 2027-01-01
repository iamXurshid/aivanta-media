# Wave 5.3 — Super Admin Control Center xavfsizlik auditi

## 2027-01-01 yakuniy qayta tekshiruv (eng yangi holat)

Ushbu bo‘lim pastdagi oldingi audit yozuvlaridan ustun; pastdagi sanali yozuvlar tarixiy holatni saqlaydi.

- Tekshirilgan PR head: `e001052fcbb9b184ba55c968fa7e810b0dc7f602`; PR #324 hali OPEN va DRAFT, merge qilinmagan.
- PR head uchun 11 ta GitHub check yakunlangan: 10 SUCCESS, 1 NEUTRAL (Pages changed — deploy uchun xato emas). Netlify Deploy Preview muvaffaqiyatli: `https://deploy-preview-324--aivanta-news.netlify.app`.
- Egasi Preview’da loginni qo‘lda sinab, ishlayotganini tasdiqladi. Bu real Preview browser QA dalili; lekin barcha Super Admin bo‘limlari va barcha mutatsiyalar bo‘yicha to‘liq QA deb talqin qilinmasin.
- MFA xulqi yangilangan: `SUPER_ADMIN_REQUIRE_MFA=true` bo‘lsagina MFA talab qilinadi; default holatda email + password yetarli. Bu kod va `scripts/test-super-admin-mfa.js` dagi testlar bilan mos. Oldingi “MFA default majburiy” jumlalari tarixiy bo‘lib, joriy xulqni ifodalamaydi.
- Staging/test loyiha `aivanta-media-test` (`avzwtwbwzbzsbaknpoxm`) ga `super_admin_acl_hardening` migratsiyasi alohida egasi ruxsati bilan qo‘llandi. Migration history’da `20270101145525 / super_admin_acl_hardening` qayd etilgan.
- Staging ACL postcheck PASS: `user_presence` service_role SELECT/INSERT/UPDATE; `super_admin_auth_attempts`, `platform_operational_expenses` va `super_admin_audit_logs` service_role SELECT/INSERT. Ushbu jadvallarda service_role DELETE/TRUNCATE yo‘q. To‘rtta jadvalda RLS yoqilgan; anon SELECT yo‘q; authenticated faqat user_presence SELECT oladi.
- Production loyiha `aivanta-media` (`jmeiqyktdzbrcbbrbdtl`) migration history qayta o‘qildi: unda `super_admin_control_center` ham, `super_admin_acl_hardening` ham yo‘q. Production DB’ga bu ish doirasida migratsiya yuborilmadi.
- Qolgan release gate: PR #324 base branch bilan qayta solishtirilsin/sinxronlashtirilsin (main hozir `fa920230354ed7cee766d00df795afb55c985aed`); eng yangi base ustida CI/Preview qayta tekshirilsin; Super Admin’ning asosiy o‘qish bo‘limlari va ruxsat etilgan admin mutatsiyalari uchun to‘liq authenticated QA qilinsin. Shundan keyingina Draft’dan chiqarish va merge qarori ko‘rib chiqilsin.
- Production Auth metadata, MFA flag yoki Production environment sozlamalari o‘zgartirilmadi.

---

# Wave 5.3 — Super Admin Control Center xavfsizlik auditi

- PR: #324, `feat/super-admin-control-center`. Boshlang‘ich head: `7a83fd172c8ab425ebf0f7a0efc8d5b4defba980`.
- PR **draft** holatida qolishi kerak. Merge yoki production deploy qilinmagan.

## 2027-01-01 current status

- Runtime CI’dan keyingi commitlar faqat ushbu release-gate hujjatini yangiladi; runtime kod o‘zgarmagan.
- 2027-01-01 Supabase read-only tekshiruvi: ulangan loyihalar `aivanta-media-test` (`avzwtwbwzbzsbaknpoxm`) va `aivanta-media` (`jmeiqyktdzbrcbbrbdtl`). Alohida nomlangan staging loyihasi connector ro‘yxatida yo‘q.
- `aivanta-media-test` migration history’da `20261228010000 / super_admin_control_center` bor; unda to‘rtta jadval mavjud va barchasida RLS yoqilgan. Demak test loyiha bu migratsiyani oldindan olgan; ushbu tekshiruvda qo‘llanmagan.
- Production’da ushbu to‘rtta jadval mavjud emas; production migration history’da Super Admin migratsiyasi yo‘q. Hech qanday Production SQL bajarilmadi.
- Test DB ACL: `anon` barcha to‘rtta jadvalda SELECT/INSERT/UPDATE/DELETE/TRUNCATE huquqisiz. `authenticated` faqat `user_presence` uchun SELECT/INSERT/UPDATE olgan; SELECT policy faqat o‘z user_id’sini ko‘rsatadi, INSERT/UPDATE esa o‘z user_id va workspace membership’ni tekshiradi. Qolgan uch jadvalda authenticated policy ham, grant ham yo‘q.
- Least-privilege kamchiligi: `service_role` da `super_admin_auth_attempts`, `platform_operational_expenses` va `user_presence` uchun ortiqcha DELETE/TRUNCATE (va tegishli boshqa) huquqlar bor. Kodda auth attempts va expenses faqat SELECT/INSERT ishlatadi; presence esa SELECT va upsert (INSERT/UPDATE) ishlatadi. `super_admin_audit_logs` allaqachon SELECT/INSERT bilan cheklangan. Bu client exposure emas (service_role server-side bypass rol), ammo keyingi migration’da privilege’larni toraytirish kerak.
- Supabase Security Issues: ikkala loyihada ham critical security finding yo‘q. Warning’lar: 5 ta authenticated role chaqira oladigan SECURITY DEFINER RPC va Auth leaked-password protection o‘chiq. Bular project-wide hardening item’lari; ushbu auditda o‘zgartirilmadi.
- Runtime kod tekshirilgan head: `d79809776bfaac97a6f7c3f5489d2de497dba8a7`.
- GitHub Actions: **8/8 workflow PASS** — Marketing OS, Content Operations, DB governance, shared navigation, product quality, plan usage, Newsroom va publish-worker lease regression.
- Netlify Deploy Preview: **success**, `https://deploy-preview-324--aivanta-news.netlify.app`. Bu Production deploy emas.
- PR #324: Draft, open, mergeable; `main` dan ortda qolmagan. Merge qilinmadi.
- Ushbu tekshiruvda Production yoki Staging bazasiga SQL/migratsiya yuborilmadi; Supabase Auth metadata yoki TOTP faktorlariga o‘zgartirish kiritilmadi.
- Qolgan release gate: `aivanta-media-test` rasmiy Staging sifatida tasdiqlanganmi aniqlash; yuqoridagi service_role grant’larini toraytiruvchi follow-up migration va RLS testlarini tayyorlash (hech qayerga apply qilinmagan); egasining haqiqiy TOTP enrollment/verification’i; Auth metadata bootstrap; Deploy Preview’da autentifikatsiyalangan PC/mobil browser QA. Bular bajarilmaguncha PR Draft qoladi.
- CI va Deploy Preview muvaffaqiyati haqiqiy Supabase Auth/MFA sinovining o‘rnini bosmaydi.

## 2026-12-29 release-gate qayta tekshiruvi

- Tekshirilgan PR head: `fff27e02266bdfac1c1b220c0ad020d89b00f994`.
- GitHub Actions: PR head uchun 6/6 workflow muvaffaqiyatli (shared navigation, plan usage enforcement, Newsroom Integration Quality, Marketing OS Quality, product quality, publish worker lease regression).
- Netlify Deploy Preview: `feat/super-admin-control-center` branch uchun deploy `6b3392971b08b9f5ca0b2989` `ready` holatida; bu Production deploy emas.
- PR hali Draft va merge qilinmagan. CI/Preview muvaffaqiyati authenticated browser QA yoki real Supabase Auth/MFA testining o‘rnini bosmaydi.
- Production Auth’da `xurshid@aivanta.com` mavjud va email tasdiqlangan, ammo `app_metadata.super_admin` hali o‘rnatilmagan. Staging’da shu email uchun owner akkaunti topilmadi.
- Netlify env nomlari tekshiruvida `SUPER_ADMIN_EMAIL` mavjud; `SUPER_ADMIN_PASSWORD` va `SUPER_ADMIN_REQUIRE_APP_METADATA` yo‘q. Env qiymatlari log yoki hujjatga chiqarilmadi.
- Qolgan release gate: Staging test owner’ni yaratish; owner TOTP enrollment/verification; Deploy Preview’da autentifikatsiyalangan PC/mobil QA. Owner metadata bootstrap ketma-ketligi quyida ko‘rsatilgan. Bular bajarilmaguncha PR Draft qoladi.
- Supabase connector’da Auth Admin user/factor boshqarish amali mavjud emas. `auth.users` yoki `raw_app_meta_data` ni SQL orqali o‘zgartirish taqiqlangan; service-role sirlarini chatga yubormaslik kerak.

- SQL faqat alohida, vaqtinchalik lokal PostgreSQL 17.12 klasterida bajarildi. Production va Staging bazalariga yozilmadi.
- Hech qanday haqiqiy MFA ulanmadi.

## Xulosa

PR hozircha merge qilishga tayyor emas. Yangi commitdagi CI va Deploy Preview alohida tekshirilishi, egasi tasdiqlashi, Supabase’da TOTP yoqilgani va migratsiya alohida tasdiqdan keyin qo‘llanishi kerak.

## Topilmalar

| # | Daraja | Topilma | Holat |
|---|---|---|---|
| 1 | High | Superadmin faqat parol bilan ochilardi. Parol o‘g‘irlansa, butun platforma boshqaruviga kirish mumkin edi. | Tuzatildi: server `aal2` TOTP talab qiladi. |
| 2 | High | `super-admin-api`, `super-admin-auth` va `user-presence` eksport qilingan handlerlari `withRuntimeGuard` bilan o‘ralmagan edi. Preview va production umumiy env’dan foydalansa, preview so‘rovi production Supabase’ga murojaat qilishi mumkin edi. | Tuzatildi. |
| 3 | Medium | Privileged o‘zgarish audit’dan oldin bajarilardi; audit yozilmasa ham muvaffaqiyat qaytardi. Muvaffaqiyatli o‘qishlar va muvaffaqiyatsiz o‘zgarishlar qayd etilmasdi. | Tuzatildi. |
| 4 | Medium | `user_presence` uchun authenticated rolidan avvalgi default huquqlar olinmagan. `20261226100000` qo‘llanmagan bazada authenticated TRUNCATE ham qila olardi; TRUNCATE RLS’ni chetlab o‘tadi. To‘liq lokal zanjirda bu huquqlar yo‘q edi. | Tuzatildi. |
| 5 | Medium | Foydalanuvchi o‘z presence yozuviga a’zo bo‘lmagan workspace ID’sini yozishi mumkin edi. | Endpoint va RLS’da tuzatildi. |
| 6 | Medium | "Immutable" deb yozilgan audit jadvalini service_role o‘zgartirishi va o‘chirishi mumkin edi. | service_role uchun faqat SELECT va INSERT qoldirildi. |
| 7 | Low | 8 soatlik sessiya token yangilanganda o‘zgaradigan `iat` bo‘yicha hisoblanardi. | `amr` dagi dastlabki autentifikatsiya vaqti ham hisobga olinadi. |
| 8 | Medium | Login cheklovi atomar emas va anonim so‘rovlar audit yozuvlarini ko‘paytirishi mumkin. Email bo‘yicha 5 ta xato egasini 15 daqiqaga vaqtincha to‘sadi. | Qoldiq xavf. |
| 9 | Low | Birinchi ulash xavfi: administrator TOTP ulamaguncha, faqat parolni bilgan odam o‘z autentifikatorini ulashi mumkin. | Relizdan oldin egasi TOTP’ni o‘zi ulashi tavsiya etiladi. |
| 10 | Medium (funksional) | 3 ta o‘qish so‘rovi sxemaga mos kelmasligi mumkin edi. | Statik auditda 2 ta alias/ustun noto‘g‘ri talqin qilingan; `video_generation_batches` so‘rovi `client_id` ga tuzatildi. Staging PostgREST query QA hali release gate. |

## 1. Autentifikatsiya

- `super-admin-api` OPTIONS’dan tashqari har bir so‘rovda birinchi bo‘lib `requireSuperAdmin` ni chaqiradi.
- `super-admin-auth` GET mavjud sessiyani shu funksiya bilan tekshiradi. POST login parolni Supabase Auth’ga yuboradi va foydalanuvchini yana tekshiradi. Logout va yangi MFA amallari ham serverda tekshiriladi.
- Server Bearer tokenni Supabase `GET /auth/v1/user` orqali tekshiradi. JWT faqat muddatni rad etish uchun oldindan o‘qiladi; `aal` va `amr` faqat shu token Supabase tomonidan tasdiqlangach ishlatiladi.
- Egasi faqat `SUPER_ADMIN_EMAIL` dagi aniq email bilan aniqlanadi; o‘zgaruvchi bo‘lmasa hech kim superadmin sifatida ruxsat olmaydi (fail closed). Email tasdiqlangan bo‘lishi kerak, bloklangan akkaunt rad etiladi. `SUPER_ADMIN_REQUIRE_APP_METADATA=true` bo‘lsa, server boshqaradigan `app_metadata.super_admin` ham talab qilinadi; bu qo‘shimcha tekshiruv default holatda o‘chiq.
- `user_metadata`, so‘rov tanasi yoki UI’dagi bayroq superadmin huquqini bermaydi. Workspace owner yoki legacy `admin_users` a’zosi ham bu tekshiruvdan o‘tmaydi.
- `bootstrap_owner_super_admin` alohida UI tugmasi emas; u faqat himoyalangan API action. Uni ishlatishdan oldin `SUPER_ADMIN_EMAIL` aniq sozlangan, `SUPER_ADMIN_REQUIRE_APP_METADATA` o‘chiq, egasining TOTP faktori verified va sessiyasi `aal2` bo‘lishi shart. Egasi o‘z sessiyasi bilan `POST /.netlify/functions/super-admin-api` ga `{ "action": "bootstrap_owner_super_admin" }` yuboradi; server target user ID’ni token egasidan oladi va mijoz yuborgan `user_id` ni ishlatmaydi. Auth Admin’da `app_metadata.super_admin=true` tasdiqlangandan keyingina `SUPER_ADMIN_REQUIRE_APP_METADATA=true` yoqiladi va egasi qayta autentifikatsiya qilinadi. Flag’ni oldindan yoqish bootstrap action’ni ham bloklaydi.
- `/superadmin.html` statik sahifa bo‘lib, unda himoyalangan ma’lumot yo‘q. Ma’lumot faqat himoyalangan API’dan olinadi.

## 2. MFA

- Default: MFA hamma muhitda majburiy.
- `SUPER_ADMIN_REQUIRE_MFA=false` faqat `AIVANTA_RUNTIME_CONTEXT` qiymati `deploy-preview` yoki `branch-deploy` bo‘lsa MFA’ni o‘chiradi. Production yoki noma’lum kontekstda bu qiymat e’tiborsiz qoladi. O‘zgaruvchi Netlify Functions scope’ida bo‘lishi kerak.
- Shartlar: Supabase tasdiqlagan token, `aal=aal2`, token `sub` foydalanuvchi ID’siga teng, `role=authenticated`, muddati tugamagan, AMR’da TOTP bor va akkauntda tasdiqlangan TOTP faktori bor.
- Paroldan keyingi aal1 token faqat TOTP ulash, tasdiqlash yoki chiqish uchun ishlaydi. Brauzer uni faqat xotirada saqlaydi.
- MFA amallari `super-admin-auth` orqali Supabase Auth’ga foydalanuvchining o‘z tokeni bilan uzatiladi. Shuning uchun browser Supabase sozlamasiga bog‘liq emas.
- Akkauntda tasdiqlangan faktor bo‘lsa, yangi faktor qo‘shib bo‘lmaydi.
- MFA urinishlari 15 daqiqada 5 ta xato bilan cheklanadi; database limiter ishlamasa MFA amali rad etiladi.
- UI UZ, RU va EN tillarida QR kod, qo‘lda kiritish kaliti, kodni tekshirish va chiqishni ko‘rsatadi. QR SVG sifatida `<img>` ichida ko‘rsatiladi.
- Marketing Studio’dan kirgan egasi ham MFA uchun `/superadmin.html` ga yo‘naltiriladi.

## 3. Rollar izolyatsiyasi

- Priviligiyali uchta jadval: `super_admin_audit_logs`, `super_admin_auth_attempts`, `platform_operational_expenses`. Uchchalasida RLS yoqilgan, client policy yo‘q, PUBLIC, anon va authenticated huquqlari olib tashlangan.
- `user_presence`: anon o‘qiy olmaydi. Authenticated faqat o‘z yozuvini o‘qiydi va yozadi. Bu jadvalda authenticated huquqi ataylab qoldirilgan.
- Migratsiya yangi SECURITY DEFINER funksiya yaratmaydi. Lokal to‘liq zanjirdagi 48 ta public SECURITY DEFINER funksiyaning barchasida `search_path` belgilangan.
- `SUPABASE_SERVICE_ROLE_KEY` serverdagi Netlify funksiyalarida ishlatiladi. Superadmin frontend fayllarida service key topilmadi.
- Login: 15 daqiqada 5 ta muvaffaqiyatsiz urinishdan keyin IP yoki identifikator bo‘yicha 429. Database ishlamasa, login limiter faqat joriy instance xotirasiga tayanadi. Haqiqiy Supabase login endpointi to‘g‘ridan-to‘g‘ri ham chaqirilishi mumkin; u yerda Supabase Auth’ning o‘z limitlari ishlaydi.
- Audit: login, logout, rad etilgan kirish, MFA ulash va tasdiqlash, barcha admin o‘qishlari, uchta o‘zgarish va ularning xatolari. O‘zgarishdan oldin `admin.mutation_requested` yoziladi; yozilmasa o‘zgarish bajarilmaydi. Ikki audit ombori ham ishlamasa, o‘qish natijasi qaytarilmaydi.
- O‘zgarish va uning audit yozuvi bitta database tranzaksiyasida emas. Agar o‘zgarishdan keyin yakuniy audit yozilmasa, oldingi intent yozuvi qoladi va API 503 qaytaradi.

## 4. Migratsiya

PR bitta migratsiya qo‘shadi: `supabase/migrations/20261228010000_super_admin_control_center.sql`. U hali qo‘llanmagani uchun xavfsizlik tuzatishlari shu faylning o‘ziga kiritildi. Agar biror muhitda bu faylning eski nusxasi qo‘llangan bo‘lsa, uni qayta ishga tushirishdan oldin katalogni tekshirish kerak.

**Bog‘liqliklar:**
- Migratsiyaning o‘zi: `auth.users`, `auth.uid()`, `public.workspaces` (`202612150001_aivanta_core.sql`) va yangi RLS sharti uchun `public.workspace_members` (o‘sha migratsiya).
- API ma’lumotlari: core, marketing, video va billing migratsiyalari, jumladan `workspace_subscriptions` (`202612220004`), `workspace_subscription_admin_events` (`202612220011`), `aivanta_payment_orders` (`202612220012`) va AI cost jadvallari (`20261225131000`).
- Staging Phase B M1–M3 superadmin migratsiyasi uchun **shart emas**. M2 Staging’dagi legacy billing jadvallarini to‘ldiradi, shuning uchun Staging’da billing ma’lumotlarini to‘liq ko‘rsatish M2’ga bog‘liq bo‘lishi mumkin.
- AI kvota (`20261229090000_release_monthly_ai_requests.sql`) va Storage (`20261229100000_social_media_private_storage.sql`) bilan umumiy jadvallar yoki nomlar topilmadi.

**Lokal PostgreSQL 17.12:**
- 6 ta legacy sxema + legacy `admin_setup.sql` + main’dagi 78 ta migratsiya: 85/85 PASS.
- Keyin yangilangan superadmin migratsiyasi bitta tranzaksiyada PASS; qayta qo‘llash ham PASS.
- Legacy sxemalsiz faqat `supabase/migrations` ishga tushirilganda 78 tadan 12 tasi FAIL bo‘ldi, sababi mavjud bo‘lmagan eski jadvallar (`video_jobs`, `articles`, `admin_users`). Bu avvaldan bor asosiy sxema bog‘liqligi.
- Superadmin’dan keyin Phase B M1, M2, M3, AI kvota va yangi Storage migratsiyalari lokal bazada PASS. Staging’ning Wave 4.10 dagi `auth` ruxsati muammosi ushbu lokal superuser sinovida qayta yaratilmadi.
- 19 ta RLS/huquq tekshiruvi PASS: anon va authenticated yopiq jadvallarga kira olmadi, foydalanuvchi boshqa foydalanuvchi yoki begona workspace presence yozuvini yoza olmadi, service_role audit yozuvini o‘zgartira olmadi.
- Keng default huquqli alohida lokal bazada ham client huquqlari ko‘zlangan chegarada qoldi.
- Avvalgi statik SELECT auditi 3 ta xato deb belgilagan band qayta ko‘rib chiqildi:
  - `marketing_publications`: `scheduled_for:scheduled_at` va `error_message:last_error_message` PostgREST alias sintaksisi; bu mavjud bo‘lmagan DB ustunlarini so‘rash degani emas.
  - `workspace_subscription_admin_events`: amaldagi API SELECT ro‘yxatida `action` ustuni so‘ralmaydi; oldingi audit noto‘g‘ri talqin qilgan.
  - `video_generation_batches`: jadvalda `workspace_id` emas, `client_id` bor. API so‘rovi `client_id` ni to‘g‘ridan-to‘g‘ri qaytaradigan qilib `a2775e1` commitida tuzatildi; client ID endi workspace ID deb ko‘rsatilmaydi.
- Bu qayta ko‘rib chiqish statik kod tekshiruvidir; real Staging PostgREST schema/query testi hali bajarilmagan. Shu sababli API query’lari uchun Staging QA hanuz release gate hisoblanadi.

**Xavfsiz qo‘llash tartibi** (har bir bosqich faqat alohida egasi tasdig‘i bilan):
1. Backup oling va Staging’dagi haqiqiy migratsiya tarixi hamda default huquqlarni faqat o‘qish rejimida tekshiring. Migratsiyalarni ko‘r-ko‘rona qayta ishlatmang va `supabase db push` qilmang.
2. Staging’da Phase B kerak bo‘lsa, uni o‘z tartibida bajaring: M1 → M2 → M3, har biridan keyin postcheck. M1 Wave 4.10 muammosi sababli hozircha bloklangan.
3. Staging’da `20261228010000` ni `psql --single-transaction -v ON_ERROR_STOP=1` bilan qo‘llang; RLS va huquqlarni tekshiring.
4. AI kvota va Storage migratsiyalari superadmin’dan mustaqil; xronologik tartib uchun ularni superadmin’dan keyin qo‘llash mumkin, lekin biri boshqasini kutishi shart emas.
5. Supabase Auth’da TOTP enrollment va verification yoqilganini tekshiring. Egasi uchun MFA’ni yoqing.
6. Staging’da haqiqiy MFA bilan QA qiling. Production uchun alohida tasdiq bilan backup → superadmin migratsiyasi → kodni chiqarish.

Rollback fayli bu PR’da yo‘q. Jadvallarni o‘chirish audit va moliyaviy ma’lumotlarni yo‘qotadi, shuning uchun faqat backup va alohida ruxsat bilan qilinishi kerak.

## 5. Testlar

| Tekshiruv | Natija |
|---|---|
| Build va publish output tekshiruvi | PASS |
| `scripts/test-super-admin-security-and-finance.js` | 15/15 PASS; owner fixture endi aal2 |
| `scripts/test-super-admin-mfa.js` | 15/15 PASS |
| `scripts/test-superadmin-i18n.js` | 2765 tekshiruv PASS, har bir tilda 397 kalit |
| Yangi MFA UI, lokal Chrome, mock API | 12/12 PASS: PC 1536 va mobil 360, UZ/RU/EN, ulash va tasdiqlash |
| To‘liq lokal to‘plam | 93 tadan 83 PASS, 10 FAIL |
| Real Supabase MFA | NOT TESTED — haqiqiy egasi TOTP enrollment/verification’i alohida bajarilishi kerak. |
| 2027-01-01 current head CI / Deploy Preview | 8/8 workflow PASS; Deploy Preview success (Production emas). |

To‘liq to‘plamdagi 9 ta FAIL avval `main` da ham bo‘lgan: admin billing reconciliation, creative studio, draft card actions, draft submission, marketing self-signup, onboarding non-admin, payment callback safety, payment statement import, social media brand assets constraint. 10-tasi `test-reset-password-page.js`: lokal 8842 portni parallel jarayon egallagan (EADDRINUSE); qayta tekshiruv ham shu sababdan FAIL. Bu test o‘zgartirilmagan.

Xavfsizlik testi va yangi MFA testi `site-quality.yml` ga qo‘shildi.

### Avvalgi brauzer natijalari

`/workspace/aivanta-wave5-2-qa/superadmin/` dagi 132 ta screenshot va `results.json` saqlab qolindi. Bu natijalar `7a83fd17` dagi til tekshiruviga tegishli; qayta bajarilmadi.
- 9 ta asosiy sinov: PC, mobil 390 va mobil 360 × UZ, RU, EN. Har birida 11 bo‘lim va 4 dialog.
- Hech bir bo‘limda gorizontal toshish, xom kalit yoki `undefined` yo‘q; barcha `issues` ro‘yxatlari bo‘sh.
- Tanlangan til qayta yuklanganda saqlangan va darhol almashgan. Mobil til tugmalari bir qatorda.
- Har bir asosiy sinovda noto‘g‘ri login paytidagi kutilgan 401 konsol yozuvi bor.
- UZ matnlardagi "Audit" so‘zi avtomatik inglizcha filtrga tushgan; bu o‘zbekcha matn.
- Qo‘shimcha 3 ta mobil sinovda to‘liq bo‘lmagan moliyaviy ma’lumotlar `undefined` siz ko‘rsatildi.

## Qoldiq xavflar va tavsiyalar

- Netlify’da `SUPER_ADMIN_EMAIL` ni aniq belgilang va `SUPER_ADMIN_REQUIRE_APP_METADATA=true` qiling.
- CORS endi wildcard fallback bermaydi: `AIVANTA_ALLOWED_ORIGIN` bo‘lmasa ACAO sarlavhasi yuborilmaydi; qiymat berilsa aynan shu origin qaytariladi. Cross-origin frontend uchun Netlify Functions scope’ida aniq production domenini belgilang.
- Login limiter parallel so‘rovlarda limitdan biroz oshishi mumkin. Bloklangan har bir so‘rov ham audit yozuvi qo‘shadi. M3 dagi `rate_limit_buckets` asosida atomar limiter va audit retention qo‘shish mumkin.
- IP aniqlashda Netlify’ning `x-nf-client-connection-ip` sarlavhasi birinchi olinadi; u bo‘lmasa `x-forwarded-for` ishlatiladi.
- Database egasi audit yozuvlarini o‘zgartira oladi; bu database administratori uchun odatiy holat.
- Public Storage bucket muammosi alohida ochiq qolmoqda; ushbu PR uni yopmaydi. Preview Staging’ga hali ulanmasligi kerak.
