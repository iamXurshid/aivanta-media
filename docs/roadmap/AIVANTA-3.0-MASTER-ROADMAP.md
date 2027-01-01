# AIVANTA 3.0 — asosiy rivojlanish rejasi

Sana: 2027-yil 1-yanvar. Repo: `iamXurshid/aivanta-media`. Production branch: `main`.
Strategiya: barcha yo‘nalishlarni qamrab olish; sifat, tezlik va xarajat muvozanati. Joriy holat: [AIVANTA-3.0-STATUS.md](AIVANTA-3.0-STATUS.md).

## 1. Missiya

AIVANTA’ni SMM rejalashtirish platformasidan bizneslar, kreatorlar va agentliklar uchun to‘liq AI Marketing Operating System darajasiga olib chiqish. Har bir modul faqat interfeys yoki demo emas, haqiqiy backend, ma’lumotlar bazasi, xavfsizlik, integratsiya va testlar bilan ishlashi kerak.

Kutilgan tajriba: foydalanuvchi biznesini ulaydi → AI biznesni o‘rganadi → Brand Intelligence shakllanadi → marketing strategiyasi → rasm va videolar → kontent rejasi → foydalanuvchi tasdiqlaydi → rasmiy API orqali nashr → natijalar tahlili → strategiyani yaxshilash.

## 2. Ishlash qoidalari

- Mavjud ishlaydigan funksiyalarni qayta ishlatish va buzmaslik. Yangi arxitektura mavjud Supabase + Netlify’ga mos bo‘lsin; yangi texnologiya faqat zarurat bo‘lsa qo‘shilsin.
- Har bir modul alohida branch’da; o‘zgarishlar kichik, mustaqil va tekshiriladigan PR. Force-push yo‘q, branch’lar saqlanadi, mavjud PR’lar ruxsatsiz yopilmaydi. Merge, deploy va har bir migratsiya faqat alohida ruxsat bilan.
- PR tavsifi: muammo, yechim, o‘zgargan fayllar, DB o‘zgarishlari, xavfsizlik ta’siri, testlar, ma’lum cheklovlar, bog‘liqliklar, rollback.
- Testlarda mock provider ishlatiladi; haqiqiy API integratsiyalari alohida tekshiriladi. Keraksiz pullik chaqiruv va haqiqiy mijozlarga testsiz post yo‘q.
- Soxta statistika real ma’lumot sifatida, lokal yoki mock test esa production tekshiruvi sifatida ko‘rsatilmaydi. Lokal test, CI, Deploy Preview va Production alohida yoziladi. Holatlar: PASS, FAIL, BLOCKED, NOT TESTED. PASS faqat dalil bilan.
- Workspace bo‘yicha izolyatsiya, server-side avtorizatsiya. Maxfiy kalitlar frontendga chiqmaydi, OAuth tokenlari xavfsiz saqlanadi. Har bir xavfsizlik o‘zgarishiga regression test.
- Ishlab chiqarish ma’lumotlari o‘chirilmaydi va o‘zgartirilmaydi. Migratsiyalar: SQL review → izolyatsiyalangan baza testi → ruxsat bilan Staging → alohida ruxsat bilan Production. `supabase db push`, tarixiy migratsiyalarni o‘zgartirish yoki migratsiya tarixini soxtalashtirish taqiqlanadi.
- AI ruxsatsiz reklama budjetini sarflamaydi va tasdiqlanmagan kontentni e’lon qilmaydi; foydalanuvchi yoqadigan avtopilot ham uning aniq ruxsati va chegaralari doirasida ishlaydi.
- Dizayn: qora va binafsha premium uslub, sodda foydalanuvchi nomlari; UZ/RU/EN, asosiy til O‘zbekcha. Barcha qurilmalarda faqat bitta umumiy burger menyu. Newsroom UI qaytarilmaydi, uning backend’i saqlanadi.
- Resurslarni tejash: oldingi natijalarni qayta ishlatish, takroriy audit qilmaslik, faqat o‘zgarishga bog‘liq testlar, har bir bosqich oxirida checkpoint.

## 3. Umumiy platforma bosqichlari

| Phase | Mazmun |
|---|---|
| 0 — Audit va integratsiya | Ochiq PR’lar, main, bog‘liqliklar, konfliktlar, Supabase Production/Staging migratsiyalari, Netlify sozlamalari, OAuth, AI providerlar, storage, testlar, billing va API xarajatlari. Natijalar STATUS hujjatida. |
| 1 — Core platforma | Individual, Business va Agency workspace; bir nechta mijoz va jamoa a’zosi; workspace almashtirish va izolyatsiya. Rollar: Owner, Admin, Manager, Editor, Designer, Analyst, Viewer, Client approver. Umumiy backend, markaziy autentifikatsiya, rate limit, background job, retry, idempotency, audit log, xatolarni kuzatish, provider abstraction. Mavjud: #335, #342, #337, #338, #340, #341, #344, #347, #350, #351. |
| 16 — Admin Control Center | Foydalanuvchilar, workspace’lar, agentliklar, obunalar, to‘lovlar, AI providerlar, API, xarajatlar, feature flag, tizim holati, navbatlar, xatolar, audit va abuse monitoring. Super Admin faqat server-side tekshiruv bilan. #324 (to‘xtatilgan, tegilmaydi) shu yo‘nalishga tegishli. |
| 17 — Xavfsizlik va ishonchlilik | OWASP ASVS 5.0.0 va OWASP AI Security Verification Standard asosida autentifikatsiya, RLS, CSRF, XSS, inyeksiyalar, SSRF, CORS, OAuth, token shifrlash, upload, signed URL, webhook, prompt injection, AI vositalari ruxsatlari, xarajat suiiste’moli va audit. Mavjud: #337, #338, #341, #347; tasdiqlash uchun #344, #350. |
| 18 — Sifat va unumdorlik | Har bir sahifada loading, empty, error holatlari, retry, accessibility, UZ/RU/EN; 360, 390, 768, 1024, 1440 px. Lazy loading, pagination, birlashtirilgan so‘rovlar, optimallashtirilgan rasmlar. Mavjud: #345, #346, #348. |
| 19 — Observability | Strukturaviy log, xatolar, API latency, job, provider, navbat, DB diagnostikasi, xarajat anomalialari; loglarda secret va shaxsiy ma’lumot yo‘q. Mavjud: #339. |

## 4. 16 modul

Quyidagi PR’lar ochiq; ularning mavjudligi production’da ishlayotganini anglatmaydi. "Tasdiqlanmagan" — mavjud yozuvlarda ushbu modul uchun dalil topilmagan, bu funksiya umuman yo‘q degani emas.

| # | Modul (Phase) | Rejalashtirilgan funksiyalar | Mavjud asos | Bog‘liqligi |
|---:|---|---|---|---|
| 1 | AI Marketing Manager (`feat/ai-marketing-manager`, 2) | Biznes onboarding, toifa va auditoriya tahlili, maqsadlar, kontent strategiyasi, haftalik va oylik reja, kampaniya g‘oyalari, kontent yaratish, natijalarni tahlil qilish va tavsiyalar | #349 AI Chat; #343 Content Ops | Phase 1; Brand Intelligence bilan kengayadi |
| 2 | AI Chat va Autopilot (2 bilan bog‘liq) | Foydalanuvchi o‘zi yuklab joylaydi yoki AI bilan maslahatlashib buyruq beradi | #349: qo‘lda va AI rejimlari, media yuklash, tasdiqlash kartalari; avtopilot standart holatda o‘chiq; trendlar namuna ma’lumot; migratsiya `20270101124000` qo‘llanmagan. #350 tasdiqni tiklash | Phase 1, navigatsiya #335 |
| 3 | Brand Intelligence (`feat/brand-intelligence`, 3) | Brand Kit: logotip, ranglar, shriftlar, brandbook, ohang, auditoriya, mahsulotlar, taqiqlangan so‘zlar, kontent qoidalari; brendlar aro izolyatsiyalangan AI xotira | Navigatsiyada Branding bo‘limi (#335); #348 bosh sahifasida uning taqdimoti | Phase 1 |
| 4 | AI Image Studio (`feat/creative-studio-v2`, 4) | Text-to-image, image-to-image, mahsulot fotografiyasi, fonni olib tashlash va almashtirish, sifatni yaxshilash, o‘lchamlar, brendga mos dizayn, variantlar | Creative Studio; media yuklash #351 va #349; storage #341 | Phase 1, Brand Intelligence, xarajat nazorati |
| 5 | AI Video Studio (`feat/creative-studio-v2`, 4) | Text-to-video, image-to-video, storyboard, sahnalar, ovoz, subtitr, montaj, kesish, muqova, platformaga mos render; Audio Studio: ko‘p tilli ovoz, litsenziyali musiqa, sinxronlash | Mavjud `video-batch-worker.js` (qo‘llanmagan video lease migratsiyalariga bog‘liq), #351, #341 | Phase 1, Brand Intelligence, xarajat nazorati |
| 6 | Social Media Management (5) | Instagram, Facebook, Threads, TikTok, YouTube, X, Telegram: OAuth, akkauntlar, token yangilash, media tekshiruvi, nashr, rejalashtirish, holat, retry, xatolar, analitika | Mavjud marketing publisher; #343–#346 Content Ops; #350 approval reset | Phase 1; platforma API’lari |
| 7 | Social Listening (`feat/social-listening`, 6) | Brend va kalit so‘zlarni kuzatish, izohlar kayfiyati, mijoz fikri, shikoyatlar, javob takliflari, obro‘ paneli; faqat ruxsat etilgan manbalar, aks holda Sample mode | Tasdiqlanmagan | Phase 1, Social Media Management |
| 8 | Competitor Intelligence (`feat/competitor-intelligence`, 7) | Raqobatchilarning ochiq kontent chastotasi, toifalari, engagement’i va formatlari; taqqoslash, imkoniyatlar, kontent bo‘shliqlari, tavsiyalar | Tasdiqlanmagan | Phase 1, Brand Intelligence |
| 9 | Smart Analytics (`feat/smart-analytics-v2`, 8) | Postlar holati, reach, impressions, engagement, auditoriya o‘sishi, platformalar taqqoslash, eng yaxshi kontent; faqat haqiqiy ma’lumotdan AI izohi | Mavjud YouTube analytics testi; bosh sahifada natijalar bo‘limi (#348) | Social Media Management |
| 10 | Agency Workspace (`feat/agency-workspace`, 9) | Mijozlar, jamoa, alohida brend, akkaunt va kalendar, mijoz tasdig‘i, hisobotlar. Draft → Internal Review → Client Approval → Scheduled → Published; audit log | #344 Content Approval RBAC, #350; Agency bo‘yicha biznes qarorlari ochiq | Phase 1 |
| 11 | White Label (`feat/white-label`, 10) | Agency rejasi uchun maxsus nom, logotip, rang, domen, mijoz portali va email; alohida tarif, domen xavfsiz tekshiriladi | Tasdiqlanmagan | Agency Workspace, Billing |
| 12 | Automation Builder (`feat/automation-builder`, 11) | Vizual trigger, action, condition, delay, branch, retry, tarix, xatolar, limitlar; cheksiz sikl va nazoratsiz AI amallari yo‘q | #349 Avtopilot (cheklangan qoidalar bilan) | Phase 1, AI Marketing Manager, Social Media Management |
| 13 | AI Campaign Manager (`feat/ai-campaign-manager`, 12) | Brief, maqsadlar, auditoriya, kreativ va matn, budjet rejasi, kuzatuv, hisobot; avval rejalashtirish, keyin rasmiy reklama API’lari | #349 kontent rejalari qisman asos | Creative Studio, Smart Analytics, Billing |
| 14 | Mobile Experience (`feat/mobile-experience`, 15) | Avval mobile-first web; keyin mavjud API bilan iOS/Android: dashboard, AI chat, tasdiqlash, push, upload, kalendar, nashr holati, analitika | #335, #342 yagona burger menyu; #348 premium bosh sahifa | Phase 1, Phase 18 |
| 15 | Billing & Cost Intelligence (`feat/billing-intelligence`, 13) | Konfiguratsiyadagi tariflar: Free $0, Starter $49, Professional $99, Agency $249. Xarajatlar jurnali (haqiqiy va taxminiy xarajat alohida), foydalanish hisobi, obuna, limitlar, to‘lovlar, invoice, grace period | Mavjud billing, `usage-limits`, `ai-cost-guard`; #342 billing navigatsiyasi | Phase 1; mavjud to‘lov tizimi saqlanadi |
| 16 | Template Marketplace (`feat/template-marketplace`, 14) | Post, Story, Reels, kampaniya, caption va brend shablonlari; avval bepul ichki shablonlar, keyin kreator shablonlari, pullik shablonlar, daromad ulashish va reyting | Tasdiqlanmagan | Brand Intelligence, Creative Studio; pullik qismi Billing |

Creative Studio (4 va 5-modullar) uchun barcha generatsiya xarajatlari qayd etiladi; holatlar: Queued → Processing → Completed / Failed. Pullik providerlarda spending limit va timeout bo‘ladi.

## 5. Har bir modul uchun natijalar nazorati

Har bir modul alohida quyidagi 10 banddan o‘tadi. Migratsiya faqat zarur bo‘lsa yoziladi; kerak bo‘lmasa, sababi qayd etiladi.
Darajalar: S — spetsifikatsiya, BE — backend, FE — frontend, M — migratsiya, R — RLS/RBAC, T — unit va integration testlar, QA — responsive browser QA, CI, D — hujjatlar, RB — rollback rejasi. Hammasi modul darajasida qayta dalillanmaguncha **NOT TESTED**.

| Modul | S | BE | FE | M | R | T | QA | CI | D | RB |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 AI Marketing Manager | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 2 AI Chat va Autopilot | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 3 Brand Intelligence | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 4 AI Image Studio | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 5 AI Video Studio | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 6 Social Media Management | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 7 Social Listening | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 8 Competitor Intelligence | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 9 Smart Analytics | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 10 Agency Workspace | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 11 White Label | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 12 Automation Builder | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 13 AI Campaign Manager | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 14 Mobile Experience | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 15 Billing & Cost Intelligence | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| 16 Template Marketplace | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |

## 6. Bajarish bosqichlari

Har bir bosqich mustaqil yakunlanadi.

| Bosqich | Tarkibi | Bog‘liqligi |
|---|---|---|
| Stage A — Stabilization (1-bosqich) | PR audit, PR integratsiya, xavfsizlik tuzatishlari, asosiy navigatsiya, Content Operations, upload, AI chat, bosh sahifa | Phase 0 |
| Stage B — Core AI | AI Marketing Manager, Brand Intelligence, Creative Studio 2.0, Smart Analytics | Stage A, Phase 1 |
| Stage C — Business Platform | Agency Workspace, Billing Intelligence, Automation Builder, Competitor Intelligence | Stage B |
| Stage D — Advanced Platform | Social Listening, AI Campaign Manager, White Label, Template Marketplace, mobil ilova | Stage C |
| Stage E — Production Excellence | Xavfsizlik auditi, unumdorlik auditi, end-to-end testlar, haqiqiy provider integratsiyalari, Staging tekshiruvi, production tayyorligi | Oldingi bosqichlar |

Security, RLS, testlar va release shartlari Stage E’ni kutmaydi: har bir modul va har bir release’da tekshiriladi.

## 7. Release shartlari va hisobot

Release oldidan 12 shart: CI, build, regression, security testlar, workspace izolyatsiyasi, RLS, responsive browser QA, OAuth testlari, haqiqiy provider integratsiyasi dalili, Staging tekshiruvi, migratsiya review va rollback rejasi.

Har bir bosqich oxirida: Stage, Completed, Open PRs, Merged PRs, Tests, Failed tests, Security, Database, Production status, Remaining risks, Next task, Estimated effort. Progress oldindan belgilangan vazifalar soni bo‘yicha hisoblanadi.
