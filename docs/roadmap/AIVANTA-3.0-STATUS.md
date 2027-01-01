# AIVANTA 3.0 — joriy holat

Sana: 2027-yil 1-yanvar (Toshkent vaqti). Manbalar: 2027-yil 1-yanvardagi release readiness va Staging checklist hujjatlari hamda shu kungi lokal merge-order integratsiya natijasi. Bu hujjat uchun testlar qayta ishga tushirilmadi. Reja: [AIVANTA-3.0-MASTER-ROADMAP.md](AIVANTA-3.0-MASTER-ROADMAP.md).

## 1. Progressni o‘lchash

- AIVANTA 3.0 progressi = PASS vazifalar / oldindan belgilangan vazifalar soni × 100. Har bir vazifa teng vaznli. PASS faqat dalil bilan beriladi; FAIL, BLOCKED va NOT TESTED bajarilmagan hisoblanadi. NOT TESTED hech qachon PASS emas.
- Stage A (Stabilization) bu yerda **Stage 1** deb olingan. Keyingi bosqichlar boshlanishidan oldin ularning vazifalari ham oldindan belgilanadi.
- **Oldingi alohida baseline:** release readiness **14/20 = 70%** — oldindan belgilangan 20 ta Hardening 2.0 bandi. Bu AIVANTA 3.0 progressiga qo‘shilmaydi va oldingi 55%, 53%, 50% ko‘rsatkichlari bilan taqqoslanmaydi.

### Phase 0

| # | Vazifa | Holat | Dalil |
|---|---|---|---|
| P0-1 | Repository va main holatini qayd etish | PASS | Release readiness: 2027-01-01 dagi main `6308c73a` |
| P0-2 | Ochiq PR’lar holatini qayd etish | PASS | Quyidagi PR jadvali |
| P0-3 | PR bog‘liqliklar grafi | PASS | Quyidagi graf |
| P0-4 | Takroriy va konfliktli o‘zgarishlarni aniqlash | PASS | Lokal integratsiya natijasi, #336 va #349/#351 kesishuvi |
| P0-5 | Xavfsiz merge tartibini belgilash | PASS | Lokal `integration/merge-order-2027-01-01` |
| P0-6 | Migratsiya, Netlify va storage holatini qayd etish | PASS | Release readiness va Staging checklist |
| P0-7 | OAuth, AI providerlar, billing va API xarajatlarini to‘liq qayd etish | NOT TESTED | Faqat qisman ma’lumotlar mavjud |
| P0-8 | Master roadmap hujjatini yaratish | PASS | `docs/roadmap/AIVANTA-3.0-MASTER-ROADMAP.md` |
| P0-9 | Status hujjatini yaratish | PASS | Ushbu fayl |
| P0-10 | Stage 1 uchun birinchi vazifani tanlash | PASS | Quyidagi 6-bo‘lim |

**Phase 0: 9/10 = 90%.**

### Stage 1 — Stabilization

| # | Vazifa | Holat | Dalil yoki shart |
|---|---|---|---|
| S1-1 | 16 PR’ni lokal birlashtirib, konfliktlarni hal qilish | PASS | Lokal integratsiya; GitHub’ga push qilinmagan |
| S1-2 | Konflikt yechimlari va test tuzatishlari bilan bitta release PR ochish | NOT TESTED | Limit yangilangach bajariladi |
| S1-3 | Release PR’da GitHub CI | NOT TESTED | — |
| S1-4 | Deploy Preview’da responsive browser QA | NOT TESTED | Netlify preview kalitlariga bog‘liq |
| S1-5 | Netlify muhitlarini Staging va Production bo‘yicha ajratish | BLOCKED | Foydalanuvchi amali |
| S1-6 | Content Ops `20270101000100` va AI chat `20270101124000` migratsiyalarini Staging’da qo‘llash va RLS’ni tekshirish | BLOCKED | Alohida ruxsat |
| S1-7 | Storage xavfsizligi va leaked password protection’ni qo‘llash | BLOCKED | Alohida ruxsat |
| S1-8 | Foydalanuvchi tomonidan main’ga merge | BLOCKED | Alohida ruxsat |
| S1-9 | Production deploy va qisqa smoke test | BLOCKED | Alohida ruxsat; Production uchun migratsiyalar ham alohida ruxsat bilan |
| S1-10 | Stage 1 yakuniy checkpoint | NOT TESTED | — |

**Stage 1: 1/10 = 10%. Jami: 10/20 = 50%.**

## 2. Ochiq PR’lar

Quyidagi PR’lar oxirgi ma’lum holat bo‘yicha ochiq. CI ustuni avval qayd etilgan natijalar; integratsiyadan keyingi CI alohida kerak.

| PR | Mazmuni | Asosi | CI (oxirgi ma’lum) | Integratsiya |
|---|---|---|---|---|
| #335 | Global Navigation & Workflow | main | PASS | Toza |
| #336 | Eski Content Operations Center | #335 branch’i | PASS | Alohida merge qilinmaydi; #343 almashtiradi. Ochiq qoladi |
| #337 | Service Role Key Security | main | PASS | Toza |
| #338 | CORS Security | main | PASS | Konflikt |
| #339 | Observability | main | PASS | Konflikt |
| #340 | DB Governance | main | PASS | Toza |
| #341 | Storage Security | main | PASS | Konflikt |
| #342 | Billing Navigation | #335 | NOT TESTED | Toza |
| #343 | Content Operations Center | #342 | NOT TESTED | Toza |
| #344 | Content Approval RBAC | #343 | NOT TESTED | Toza |
| #345 | Core Pages Performance | #343 | NOT TESTED | Toza |
| #346 | Content Ops Performance | #343 | NOT TESTED | Toza |
| #347 | Environment Isolation | #337 | NOT TESTED | Konflikt |
| #348 | Premium Homepage | #335 | PASS | Konflikt |
| #349 | AI Chat & Autopilot | #335 | NOT TESTED | Konflikt |
| #350 | Approval Reset on Edit | main | PASS | Toza |
| #351 | Creative Media Upload | main | NOT TESTED | Toza |

#324 (Super Admin Control Center) to‘xtatilgan va bu release’ga kirmaydi. Ko‘p stacked PR’larda CI faqat base `main` ga o‘tganda ishlaydi. Main’dagi eski YouTube analytics testidagi token muddati o‘tgan; #335 (va alohida ba’zi PR’lar) buni tuzatgan.

```mermaid
flowchart TD
  main --> p335["#335"]
  p335 --> p342["#342"] --> p343["#343"]
  p343 --> p344["#344"]
  p343 --> p345["#345"]
  p343 --> p346["#346"]
  p335 --> p348["#348"]
  p335 --> p349["#349"]
  p335 -.-> p336["#336"]
  p336 -. "#343 almashtiradi" .-> p343
  main --> p337["#337"] --> p347["#347"]
  main --> p338["#338"]
  main --> p339["#339"]
  main --> p341["#341"]
  main --> p340["#340"]
  main --> p350["#350"]
  main --> p351["#351"]
```

Tartib bog‘liqliklari: #337 va #347 → #338; #339 → #341; #343 va #344 production’ga birga chiqishi shart (RBAC’siz editor o‘z kontentini tasdiqlashi mumkin). #349 va #351 media yuklashda kesishadi, #351 kodi #349 dan olingan va ular ziddiyatsiz birlashadi.

## 3. Lokal merge-order integratsiya natijasi

Lokal branch: `integration/merge-order-2027-01-01`. GitHub’ga push qilinmagan.

- **Toza (10):** #335, #351, #350, #342, #343, #344, #345, #346, #337, #340.
- **Konflikt (6), barchasi lokal hal qilindi:**

| PR | Konflikt fayllari |
|---|---|
| #348 | `home.css`, `home.js`, `index.html` (burger-only qoidasi saqlandi) |
| #349 | `site-menu.js`, `build-public-site.js` |
| #347 | `build-public-site.js` |
| #338 | `site-quality.yml`, `runtime-supabase-guard.js` |
| #339 | `marketing-publish-worker.js`, `marketing-publisher.js`, `build-public-site.js` |
| #341 | `creative-studio.js` |

- Lokal testlar: 6 ta test faylini tuzatish kerak bo‘ldi. Yakuniy natija **119/120 PASS**; qolgan reconcile testi `--fixtures` bilan **PASS**.
- #350 tasdiq tuzatishi Content Ops’da ham ishlaydi. AI chat’da mavjud postni tahrirlash yo‘li topilmadi.
- Birlashtirilgan kodda GitHub CI, Deploy Preview va Production: **NOT TESTED**.

## 4. Merge tartibi va usuli

Afzal yo‘l: tekshirilgan bitta release PR. Alohida merge qilinsa, avval #335, #351 va #350 (ochiq bo‘lgan mustaqil muhim tuzatishlar) hamda bog‘liqliklarga rioya qilinadi. Oldin tavsiya etilgan tartib: #335 → #342 → #343 → #344 / #345 / #346 → #337 → #347 → #338 → #339 → #341 → #340; #350 va #351 production’dagi muhim tuzatishlar sifatida birinchi qatorda bo‘lishi mumkin.

Stacked PR’lar (**#342, #343, #344, #345, #346, #347, #348, #349**) va ularning ota PR’lari **Create a merge commit** bilan merge qilinsin. #335 squash qilinsa, #342 da **9 ta faylda** konflikt chiqadi.

## 5. Ruxsat talab qiladigan to‘siqlar

| To‘siq | Holat |
|---|---|
| Content Ops migratsiyasi `20270101000100` | BLOCKED: Production va Staging’da qo‘llanmagan. Avval Staging. Rollback ma’lumotni o‘chiradi, backup shart |
| AI chat migratsiyasi `20270101124000` | BLOCKED: qo‘llanmagan; avtopilot sozlamalari saqlanmaydi |
| Netlify preview kalitlari | BLOCKED: deploy-preview va branch-deploy’da Staging service kaliti bo‘sh, funksiyalar 503. `dev` va `dev-server` da Production sozlamalari bor |
| Storage bucketlar | BLOCKED: Production `aivanta-social` uchun owner binding; `aivanta-videos` ni private qilish |
| Supabase Leaked Password Protection | BLOCKED: ikkala loyihada o‘chiq |

Boshqa ochiq xavflar: migratsiya tarixi mos emas (Production 23, Staging 21 versiya); video batch 5 ta qo‘llanmagan migratsiyaga bog‘liq; brauzerda haqiqiy CLS o‘lchanmagan; bulk amallarda qisman xatolarni boshqarish qolgan. #324 ga tegishli auth/TOTP migratsiyalari bu release’dan tashqarida.

## 6. Stage 1 uchun tanlangan birinchi vazifa

**Barcha 16 ta ochiq PR’ni (#336 va #324 dan tashqari) konflikt yechimlari va 6 ta test tuzatishi bilan birlashtirgan, tekshirilgan bitta release PR’ni `main` ga ochish.** Ish limit yangilangandan keyin boshlanadi (2027-yil 3-yanvar, 18:12 Toshkent). Merge va deploy faqat foydalanuvchining alohida ruxsati bilan.

## Yangilanish — 2027-01-01 14:18 (Toshkent)

| Element | Holat | Dalil |
|---|---|---|
| Release PR #353 (`release/aivanta-2027-01-01`, `3c104528`) | CI PASS | 18 tekshiruv: 17 success, 1 neutral (Pages changed), 0 fail |
| Staging migratsiya `20270101000100_content_operations_center` | Qo‘llandi (Staging) | History versiyasi `20270101091713`; RLS, policy, anon ruxsatlari tekshiruvi PASS |
| Staging migratsiya `20270101124000_ai_chat_and_autopilot` | Qo‘llandi (Staging) | History versiyasi `20270101091720`; RLS, policy, anon ruxsatlari tekshiruvi PASS |
| Production migratsiyalar | Qo‘llanmagan | Alohida ruxsat kerak |
| Staging brauzer QA (Content Ops, AI chat) | NOT TESTED | Deploy Preview’da `SUPABASE_SERVICE_ROLE_KEY` bo‘sh (503) |

Eslatma: Staging history versiyalari fayl timestamp’laridan farq qiladi (MCP qo‘llangan vaqtni yozgan); moslashtirish faqat ruxsat bilan.

Keyingi qadamlar: #353 merge (egasi), Netlify preview’ga Staging kaliti (egasi), so‘ng Staging brauzer QA.
