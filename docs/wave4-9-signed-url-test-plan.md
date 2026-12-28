# AIVANTA — Wave 4.9: Post-M1 Signed URL QA Test Plan

**Sana (Asia/Tashkent):** 2026-12-28 UTC+5  
**Holat:** REJA. Jonli QA **NOT TESTED** — M1 bajarilmagan (operator roli blokeri) va Phase B boshlanmagan.  
**Muhit:** faqat Staging `avzwtwbwzbzsbaknpoxm`, faqat M1 post-check PASS bo'lgandan keyin. Production ishlatilmaydi.

Bu hujjatda parol, token yoki kalit yo'q. QA hisobi paroli operator tomonidan muhit o'zgaruvchisidan olinadi va hech qachon chiqarilmaydi.

---

## 1. Asos (repo va jonli Staging, read-only)

- `social.js` (repo ildizi): `socialClient.storage.from('aivanta-social').createSignedUrl(path, 3600)` — 1 soatlik signed URL. Eski `/storage/v1/object/public/aivanta-social/` va `storage://aivanta-social/` qiymatlaridan faqat yo'l ajratib olinadi, public URL ishlatilmaydi.
- Yuklash yo'li: `<auth.uid()>/<uuid>.<ext>` (`social.js`, `mediaPath=state.user.id+'/'+...`).
- Ilova kodida `getPublicUrl(` chaqiruvi: **0** (faqat test faylida matn sifatida uchraydi).
- Worker/backend: `netlify/functions/social-media-manager.js`, `social-ai-crud.js` `_shared/creative-media` dagi `BUCKET = "aivanta-creative-assets"` ni service-role bilan ishlatadi; video worker `video-renders` bilan ishlaydi. Ilova kodida `aivanta-social` ga faqat `social.js` murojaat qiladi.
- M1 dan keyingi policy `social media follows post visibility` (`storage.objects`, SELECT, `anon, authenticated`): obyekt faqat unga bog'langan `social_posts` qatori bo'lsa va so'rovchi muallif bo'lsa, post `published`+`public` bo'lsa, yoki `published`+`followers` va so'rovchi muallifga obuna bo'lsa ko'rinadi.
- O'zgarmaydigan policylar: `users upload into their own social folder` (INSERT, papka = `auth.uid()`), `users update/delete their own social media` (owner = `auth.uid()`).
- **Muhim farq:** `aivanta-social` kirish modeli **foydalanuvchi/post** asosida, workspace asosida emas. "Boshqa workspace" ssenariysi quyida "boshqa foydalanuvchi" sifatida, post ko'rinishi qoidalari bilan tekshiriladi.
- Jonli Staging (read-only): `storage.objects` = 0, `social_posts` = 0, QA hisobi `qa-staging-bot@aivanta.test` mavjud (1), workspace `23939aca-7be2-490c-ad1f-f59157023770` mavjud (1).

## 2. Old shartlar

1. M1 bajarilgan va `01-m1-postcheck.sql` `PASS[M1-POST]` bergan.
2. `storage.objects` M1 dan oldin 0 bo'lgan (00-G4 / M1-PRE-1).
3. QA uchun kamida ikki xil foydalanuvchi kerak: **A** (muallif, `qa-staging-bot@aivanta.test`) va **B** (A ga obuna bo'lmagan boshqa Staging test foydalanuvchisi). B mavjud bo'lmasa, B yaratish alohida ruxsat talab qiladi.
4. QA fixture yozuvlari (test rasm yuklash, test post yaratish) Staging'ga yozuv hisoblanadi va **alohida ruxsat** talab qiladi. Fixture'lar `wave49-qa/` belgisi bilan yaratiladi va keyin faqat ruxsat bilan tozalanadi.
5. Signed URL va tokenlar logga yoki hisobotga to'liq yozilmaydi; faqat HTTP status va natija yoziladi.

## 3. Ssenariylar

### S1 — Authenticated muallif o'z mediasini yuklaydi va o'qiydi
- **Old shart:** A tizimga kirgan; A o'z papkasiga kichik test rasm yuklaydi va uni `media_path` qilib post yaratadi.
- **Qadamlar:** `social.js` orqali post lentasini ochish; brauzer tarmoq jurnalida `POST /storage/v1/object/sign/aivanta-social/<A-uid>/<uuid>` ni ko'rish; qaytgan signed URL ni ochish.
- **Kutilgan:** sign so'rovi 200 va `signedURL`; signed URL GET 200 va to'g'ri `Content-Type`.
- **PASS:** rasm UI da ko'rinadi, URL `/object/sign/` shaklida, `token=` bor, amal qilish muddati ~3600 s.
- **FAIL:** sign 4xx, rasm ko'rinmaydi, yoki UI public URL ishlatadi.

### S2 — Unauthorized / `anon` foydalanuvchi
- **Qadamlar (sessiyasiz, faqat anon kalit bilan):**
  1. `GET /storage/v1/object/public/aivanta-social/<A-uid>/<uuid>`
  2. `GET /storage/v1/object/authenticated/aivanta-social/<A-uid>/<uuid>`
  3. `POST /storage/v1/object/sign/aivanta-social/<A-uid>/<uuid>` (A ning **private** visibility postiga tegishli fayl).
- **Kutilgan:** 1 va 2 → 400/403/404 (rad etilgan, fayl baytlari qaytmaydi). 3 → private post uchun rad etiladi.
- **Eslatma:** `published`+`public` post fayli uchun anon signed URL olishi policy bo'yicha **ruxsat etilgan** (public postlar qisqa muddatli signed URL orqali ko'rinadi). Bu kutilgan xatti-harakat, xato emas.
- **PASS:** hech bir public/authenticated to'g'ridan-to'g'ri so'rov fayl qaytarmaydi; private fayl anon uchun imzolanmaydi.

### S3 — Muddati o'tgan yoki buzilgan signed URL
- **Qadamlar:** S1 dagi signed URL dan nusxa olish; testda qisqa TTL bilan (`createSignedUrl(path, 5)`) URL yaratish va 5 s dan keyin ochish; tokenning bir belgisini o'zgartirib ochish.
- **Kutilgan:** muddati o'tgan → 400 (`InvalidJWT` / "exp" claim) yoki 403; buzilgan token → 400/403.
- **PASS:** ikkala holatda ham fayl qaytmaydi.

### S4 — Boshqa foydalanuvchi / boshqa workspace izolyatsiyasi
- **Old shart:** B tizimga kirgan, A ga obuna emas.
- **Qadamlar:**
  1. A ning `private` visibility post fayli uchun B `createSignedUrl` chaqiradi.
  2. A ning `followers` post fayli uchun B (obuna emas) `createSignedUrl` chaqiradi.
  3. A ning `published`+`public` post fayli uchun B `createSignedUrl` chaqiradi.
  4. B, A papkasiga (`<A-uid>/...`) yuklashga urinadi.
- **Kutilgan:** 1 → rad (policy mos kelmaydi, Storage 400/404); 2 → rad; 3 → ruxsat (public post); 4 → RLS `with check` rad (403).
- **PASS:** 1, 2, 4 rad etiladi; 3 muvaffaqiyatli.
- **Eslatma:** izolyatsiya workspace a'zoligi bilan emas, post muallifi/ko'rinishi/obuna bilan belgilanadi.

### S5 — Private bucket tekshiruvi
- **Qadamlar (read-only SQL):** `SELECT id, public FROM storage.buckets ORDER BY id;` va `SELECT policyname FROM pg_policies WHERE schemaname='storage' AND tablename='objects' ORDER BY 1;`; repo bo'yicha `rg -n "getPublicUrl\(" ` (ilova kodi).
- **Kutilgan:** `aivanta-social=false`, `aivanta-creative-assets=false`, `video-renders=false`; `social media follows post visibility` bor, `social media is publicly readable` yo'q; jami 9 policy; ilova kodida `getPublicUrl(` = 0.
- **PASS:** barcha shartlar bajarilgan.

### S6 — Worker / service-role kirishi
- **Qadamlar:** service-role bilan ishlaydigan backend yo'llari (`aivanta-creative-assets`, `video-renders`) Staging test oqimida ishlashini tekshirish; agar kelajakda `aivanta-social` obyektini server tomondan o'qish kerak bo'lsa, service-role `GET /storage/v1/object/aivanta-social/<path>` yoki server `createSignedUrl` ishlatilishini tekshirish.
- **Kutilgan:** service-role RLS ni chetlab o'tadi (`rolbypassrls = true`), private bucket public URL talab qilmaydi; creative/video oqimlari o'zgarmaydi.
- **PASS:** worker oqimlarida xato yo'q va public URL ishlatilmaydi.
- **Hozirgi holat:** joriy kodda worker `aivanta-social` ni ishlatmaydi; S6 asosan regressiya tekshiruvi.

## 4. Natija jadvali (operator to'ldiradi)

| Ssenariy | Kutilgan | Haqiqiy HTTP / natija | PASS/FAIL | Izoh |
|---|---|---|---|---|
| S1 Authenticated muallif | 200 / 200 | | NOT TESTED | |
| S2 Anon public/authenticated/sign | rad 400/403/404 | | NOT TESTED | |
| S3 Expired / buzilgan token | rad 400/403 | | NOT TESTED | |
| S4 Boshqa foydalanuvchi | private/followers rad, public ruxsat, begona papkaga upload rad | | NOT TESTED | |
| S5 Private bucket | 3 bucket private, policy almashtirilgan | | NOT TESTED | |
| S6 Worker / service-role | regressiya yo'q | | NOT TESTED | |

Har qanday FAIL → keyingi migratsiyaga (M2) o'tilmaydi; bucket public holatga qaytarilmaydi.
