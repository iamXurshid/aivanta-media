# Wave 5.0 — Billing to‘lov provayderlari tayyorligi

Sana: 2026-12-29. Asos: `main` `3f91da71deeeacc2a3d9d6b9b88515d088444b1d`.
Bu tekshiruvda production va staging faqat o‘qish rejimida ko‘rildi. To‘lov, provayder API chaqiruvi, env o‘zgarishi, DB yozuvi, migratsiya yoki deploy bajarilmadi.

## 1. Provayderlar bo‘yicha tayyorlik

| Provayder | Holat | Sabab |
|---|---|---|
| Click (UZS) | **BLOCKED** | 2026-12-28 dagi production brauzer QA’da checkout hech qanday to‘lov provayderi sozlanmaganini ko‘rsatgan. Tasdiqlangan Click merchant hisobi va uning sozlamalari kerak. Sandbox to‘lovi: NOT TESTED. |
| Payme Business (UZS) | **BLOCKED** | O‘sha checkout natijasi. Payme merchant kassasi, endpoint ro‘yxatdan o‘tkazilishi va kalitlar kerak. Sandbox to‘lovi: NOT TESTED. |
| Stripe (USD) | **BLOCKED** | O‘sha checkout natijasi. Kod O‘zbekistonni Stripe uchun qo‘llab-quvvatlanadigan mamlakatlar ro‘yxatiga kiritmaydi. Faqat qo‘llab-quvvatlanadigan mamlakatdagi haqiqiy, qonuniy merchant hisobi bilan ishlaydi. Sandbox to‘lovi: NOT TESTED. |
| Administrator orqali qo‘lda faollashtirish | **NOT TESTED** | `admin-subscription-management` to‘lov chekini administrator o‘zi tekshirgandan keyin obunani faollashtiradi. Asosiy production bazasida uning RPC funksiyasi mavjud. Bu checkout usuli emas. |
| Bank o‘tkazmasi, Uzum, Paynet, PayPal | **BLOCKED** | Alohida checkout yoki callback integratsiyasi yo‘q. Bank o‘tkazmasi faqat administrator pul tushganini mustaqil tekshirgandan keyin qo‘lda faollashtirish orqali hisobga olinishi mumkin. |

Kodda Click, Payme va Stripe bir-biridan mustaqil. To‘lovni boshlash uchun kamida bittasini to‘liq sozlash yetarli. O‘zbekistondagi mijozlar uchun Click yoki Payme eng to‘g‘ridan-to‘g‘ri variant.

## 2. Netlify env o‘zgaruvchilari

Netlify connector orqali `adef6d84-396f-4fcf-900c-7dbf594f539c` sayti tegishli jamoa env ro‘yxati o‘qildi. Ro‘yxat bo‘sh qaytdi. Alohida so‘rovda to‘lov o‘zgaruvchilari ham, `SUPABASE_URL` va `AIVANTA_RUNTIME_CONTEXT` ham topilmadi. Production sayti ishlashi va avvalgi yozuvlarga ko‘ra umumiy runtime sozlamalari mavjudligi sababli, connector javobi saytning barcha env o‘zgaruvchilarini to‘liq ko‘rsatgan deb bo‘lmaydi. Qiymatlar o‘qib chiqarilmadi va yozilmadi.

Quyidagi to‘lov o‘zgaruvchilari qo‘shilishi kerak; asoschi Netlify’da **Project configuration → Environment variables** bo‘limida, ayniqsa **Production** konteksti va **Functions** scope’ida, ularni oldin tekshirsin. Biror o‘zgaruvchi mavjud bo‘lsa-yu noto‘g‘ri kontekst yoki scope’da bo‘lsa, u ham funksiyaga ko‘rinmaydi.

| Maqsad | Qo‘shilishi kerak bo‘lgan env nomlari |
|---|---|
| Click va Payme uchun umumiy | `AIVANTA_USD_UZS_RATE` |
| Click checkout | `CLICK_SERVICE_ID`, `CLICK_MERCHANT_ID`, `CLICK_SECRET_KEY` |
| Click qo‘shimcha holat sinxronlashi | `CLICK_MERCHANT_USER_ID` — checkout uchun shart emas; admin Click holatini sinxronlash va `scripts/payment-env-preflight.js` uchun kerak |
| Payme | `PAYME_MERCHANT_ID`, `PAYME_LOGIN`, `PAYME_KEY` |
| Payme ixtiyoriy | `PAYME_CHECKOUT_BASE_URL` — faqat sandbox uchun; standart qiymat `https://checkout.paycom.uz/` |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` — Stripe Price ID kerak emas |

Preflight jami 10 ta nomni ko‘rib chiqadi; ulardan `CLICK_MERCHANT_USER_ID` checkout uchun shart emas, qolgan 9 tasi esa uchala provayderni checkout’da yoqish uchun kerak. Hammasini bir vaqtda sozlash shart emas.

Umumiy server sozlamalari:

- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `AIVANTA_RUNTIME_CONTEXT` (`production`, `deploy-preview` yoki `branch-deploy`). Connector ularni ko‘rsatmagani yuqoridagi cheklov tufayli ular yo‘q degani emas.
- Ixtiyoriy: `URL`, `DEPLOY_PRIME_URL` — qaytish manzili uchun; bo‘lmasa `https://aivanta-news.netlify.app` ishlatiladi. `URL` ustun turadi, shuning uchun preview’dan qaytish ham asosiy saytga olib borishi mumkin.
- `AIVANTA_ALLOWED_ORIGIN` — ixtiyoriy CORS sozlamasi.
- `PAYMENT_PREFLIGHT_REQUIRED_PROVIDERS` — faqat lokal/CI preflight skripti uchun ixtiyoriy.

## 3. Kod qanday ishlaydi

### Funksiyalar

- `/.netlify/functions/payment-checkout`: GET mavjud provayderlarni yoki buyurtma holatini qaytaradi; POST buyurtma yaratadi yoki Stripe checkout’ni bekor qiladi. Faqat workspace `owner` yoki `admin` foydalana oladi.
- `/.netlify/functions/click-payment`: Click Prepare (`action=0`) va Complete (`action=1`).
- `/.netlify/functions/payme-payment`: Payme JSON-RPC Merchant API; akkaunt maydoni `order_id`.
- `/.netlify/functions/stripe-webhook`: `checkout.session.completed` va `checkout.session.async_payment_succeeded`.
- `payment-reconciliation-scheduled` har 15 daqiqada, `subscription-lifecycle-scheduled` har soatda ishlaydi, faqat e’lon qilingan deploy’larda.
- `admin-billing-reconciliation`, `admin-payment-statement-import`: solishtirish va CSV dalillarini import qilish; obunani faollashtirmaydi va pul qaytarmaydi.

### Imzo va takroriy callback’lar

- **Click:** MD5 `sign_string`, servis ID va katta-kichik harfni hisobga olmaydigan doimiy vaqtli taqqoslash. Complete’da `merchant_prepare_id` tekshiriladi. Handler `sign_time` yoshini alohida cheklamaydi; takrorlashdan DB himoya qiladi.
- **Payme:** HTTP Basic Auth, doimiy vaqtli taqqoslash. Bu alohida payload HMAC imzosi emas.
- **Stripe:** xom body uchun HMAC-SHA256, 300 soniyalik vaqt oynasi, doimiy vaqtli taqqoslash. Sessiya, buyurtma, summa va valyuta mos kelishi kerak.
- **Idempotentlik:** workspace uchun bitta pending buyurtma; Stripe Checkout sessiyasida `Idempotency-Key`; DB’da provayder tranzaksiyalarining unikal indekslari va qatorlarni qulflovchi RPC’lar. Bir xil tranzaksiya qayta kelsa, obuna ikkinchi marta uzaytirilmaydi.
- Brauzerning provayderdan qaytishi obunani faollashtirmaydi.

### Narxlar

Manba: `netlify/functions/_shared/billing-plans.js`. Summani server hisoblaydi.

| Tarif | Faollashtirish, USD | Oylik, USD | Birinchi to‘lov, USD |
|---|---:|---:|---:|
| FREE | 0 | 0 | — |
| STARTER | 99 | 49 | 148 |
| GROWTH | 199 | 99 | 298 |
| BUSINESS | 399 | 249 | 648 |

- Birinchi to‘lov = faollashtirish + birinchi oy. Keyingi yangilanishlar faqat oylik narxda.
- Stripe: USD sent. Click/Payme: `round(USD × AIVANTA_USD_UZS_RATE)` so‘m, keyin tiyinga aylantiriladi. Kurs buyurtmada saqlanadi.
- Barcha to‘lovlar bir martalik. Avtomatik karta yechish yo‘q. Tarif o‘zgarishi keyingi to‘langan davrda kuchga kiradi.
- `LIVE_PAYMENTS_ENABLED = false` faqat hisob-kitob/preview natijalaridagi `demo_mode` belgisiga ta’sir qiladi; `payment-checkout` uni tekshirmaydi. Shuning uchun provayder env qiymatlari kiritilsa, checkout’ning o‘zi ishlay boshlashi mumkin.

### Provayder sozlanmaganda UI

`checkout.js` uchala provayderni o‘chirilgan tugma sifatida, **Not configured** holatida ko‘rsatadi, to‘lov tugmasini o‘chiradi va quyidagi xabarni chiqaradi: *"No payment provider is configured yet. AIVANTA needs verified merchant credentials before checkout can go live."* Server bunday POST’ga buyurtma yaratmasdan 422 `PROVIDER_NOT_CONFIGURED` qaytaradi. Bu holat crash emas.

## 4. Production bazasi (faqat metadata)

Production `jmeiqyktdzbrcbbrbdtl` da 8 ta billing jadvali mavjud:
`aivanta_billing_events`, `aivanta_payment_orders`, `aivanta_payment_provider_transactions`, `aivanta_payment_reconciliation_incidents`, `aivanta_payment_statement_lines`, `workspace_billing_notifications`, `workspace_subscription_admin_events`, `workspace_subscriptions`.

- Hammasida RLS yoqilgan, policy’lar yo‘q. `anon` va `authenticated` uchun jadval huquqlari yo‘q. `service_role` o‘qish, yozish va yangilash huquqiga ega.
- To‘lovlarni yakunlash, Click va Payme tranzaksiyalari hamda administrator faollashtirish RPC’lari mavjud. Ular SECURITY DEFINER; `service_role` ularni bajara oladi, `anon` va `authenticated` bajara olmaydi.
- Shaxsiy ma’lumotlar yoki jadval qatorlari o‘qilmadi.
- Staging uchun taklif qilingan billing baseline migratsiyasi M2 avvalgi yozuvlarga ko‘ra hali qo‘llanmagan. Phase B alohida tasdiqsiz bajarilmaydi.

## 5. Asoschi bajarishi kerak bo‘lgan ishlar

1. Qaysi provayderni birinchi yoqishni tanlang. Yuridik shaxs yoki YATT, bank hisobi, soliq va fiskal chek talablarini provayder bilan aniqlang.
2. **Click:** Click merchant hisobini oching, shartnomani imzolang va servis yarating. Service ID, Merchant ID, secret key va kerak bo‘lsa Merchant API user ID ni oling. Prepare va Complete uchun ikkala callback manzilini `https://aivanta-news.netlify.app/.netlify/functions/click-payment` qilib belgilang. Test uchun alohida test servis yoki sandbox so‘rang.
3. **Payme:** Payme Business’da kassa oching va merchant tekshiruvidan o‘ting. Merchant ID va Payme bergan aniq loginni oling; `PAYME_LOGIN` uchun standart qiymatni taxmin qilmang. Merchant API endpoint’ini `https://aivanta-news.netlify.app/.netlify/functions/payme-payment` qiling, akkaunt maydonini `order_id` deb belgilang. Sandbox va production kalitlarini ajrating.
4. **Stripe:** faqat qo‘llab-quvvatlanadigan mamlakatda qonuniy biznes bo‘lsa ishlating. Hisobda charges va payouts yoqilgan bo‘lishi kerak. `https://aivanta-news.netlify.app/.netlify/functions/stripe-webhook` endpoint’ini yarating va `checkout.session.completed`, `checkout.session.async_payment_succeeded` hodisalariga obuna qiling. Har bir endpoint va rejimning signing secret’i alohida.
5. Narxlar, USD/UZS kursi, qaytarish siyosati, foydalanish shartlari va fiskal hujjatlarni tasdiqlang. Kursni yangilab turadigan mas’ul shaxsni belgilang.
6. Staging M2 va sandbox testlarini alohida tasdiqlang. Staging’da test kalitlarini faqat alohida staging sayti yoki izolyatsiyalangan preview konteksti uchun o‘zingiz kiriting.
7. Sandbox muvaffaqiyatli o‘tgach, production kalitlarini Netlify Functions scope’iga o‘zingiz kiriting, secret sifatida belgilang va alohida tasdiq bilan deploy qiling. Kalitlarni chatga yoki repozitoriyga yozmang.
8. Kunlik solishtirish va qo‘lda pul qaytarish uchun administratorni belgilang (`billing-admin.html`, `admin_users`).

## 6. Haqiqiy pulsiz test rejasi

Bu reja hali bajarilmadi: **NOT TESTED**.

1. Alohida tasdiqdan keyin staging bazasini tayyorlang. Preview hech qachon production Supabase’ga ulanmasin. Production merchant kalitlarini staging’ga qo‘ymang.
2. Staging’da faqat sandbox ma’lumotlari bilan `node scripts/payment-env-preflight.js` ni ishga tushiring. Provayder kabinetidagi test callback manzillarini staging funksiyalariga ulang.
3. Test workspace egasi, oddiy a’zo va begona foydalanuvchi yarating. Faqat egasi yoki admin buyurtma yarata olishini tekshiring.
4. **Click:** Click bergan test muhitida Prepare va Complete bajaring. Duplicate Complete, noto‘g‘ri imzo, noto‘g‘ri summa, bekor qilish va to‘lovdan keyingi manfiy callback’ni tekshiring.
5. **Payme:** Payme test kaliti va Payme bergan sandbox checkout manzilidan foydalaning. `CheckPerformTransaction`, `CreateTransaction`, `PerformTransaction`, `CheckTransaction`, `CancelTransaction`, `GetStatement` ni sinang.
6. **Stripe:** faqat test mode kaliti va Stripe’ning test kartalari bilan muvaffaqiyatli va rad etilgan to‘lovni sinang. Test webhook’ni qayta yuboring; noto‘g‘ri imzo, 300 soniyadan eski imzo va boshqa sessiya ID rad etilishini tekshiring.
7. Har bir provayderda birinchi to‘lov, yangilanish, muddati o‘tgan buyurtma va ikkinchi pending buyurtmani tekshiring. Brauzer qaytishining o‘zi obunani faollashtirmasligini tasdiqlang.
8. Noto‘g‘ri summa yoki takroriy callback’da ikkinchi billing eventi paydo bo‘lmasligini tekshiring. Reconciliation va CSV import faqat dalil yozishini tasdiqlang.
9. PC, planshet va telefonda, UZ/RU/EN tillarida checkout’ni ko‘ring. Natijalarni maxfiy kalitlarsiz yozib qo‘ying.

## 7. Topilgan xatolar va tuzatishlar

- **Checkout kodi:** Stripe `STRIPE_SECRET_KEY` mavjud va hisob mos bo‘lsa, `STRIPE_WEBHOOK_SECRET` bo‘lmasa ham foydalanuvchiga ochiq ko‘rinardi. Foydalanuvchi pul to‘lashi mumkin edi, webhook esa 503 qaytarib obunani faollashtirmasdi. Endi Stripe faqat webhook secreti ham bo‘lganda ochiladi. Yangi test: `scripts/test-billing-checkout-readiness.js`.
- **Uchta avvaldan yiqilgan test:** `test-payment-callback-safety`, `test-payment-statement-import` va `test-admin-billing-reconciliation`. Uchalasining to‘lov kodiga oid tekshiruvlari o‘tgan va oxirgi CI konfiguratsiyasi tekshiruvida to‘xtagan. `.github/workflows/plan-usage-quality.yml` da bu testlarni ishga tushirish qadamlari yo‘q edi. Bu lokal muhit xatosi ham, to‘lovni hisoblash xatosi ham emas; CI’ga ulanmagan testlar sabab bo‘lgan. Testlar o‘zgartirilmadi: CI’ga ishga tushirish qadamlari, sintaksis tekshiruvlari va tegishli pull request yo‘llari qo‘shildi. Asosiy callback testi `test-payment-handler-integration.js` ni ham ishga tushiradi.

## 8. Xavflar

- Stripe async to‘lovi yoki kechikkan webhook buyurtma muddati tugagandan keyin kelsa, DB to‘lovni rad etishi mumkin: pul olinadi, obuna faollashmaydi va qo‘lda solishtirish kerak bo‘ladi.
- Click Complete paytida DB xatosi yoki solishtirish muammosi bo‘lsa, handler Click’ka Success qaytarishi mumkin. Summa mos kelmasa buyurtma metadata’siga belgi qo‘yiladi, ammo DB butunlay ishlamasa bu belgi ham yozilmaydi. Administrator reconciliation natijalarini kuzatishi kerak.
- Stripe hisobini tekshirish so‘rovi tarmoq xatosi bilan tugasa, Click yoki Payme sozlangan bo‘lsa ham checkout ro‘yxati 503 qaytaradi.
- `AIVANTA_USD_UZS_RATE` qo‘lda kiritiladi. Eski yoki noto‘g‘ri kurs noto‘g‘ri summaga olib keladi.
- Test va live kalitlar aralashsa, webhook imzolari mos kelmaydi yoki haqiqiy pul yechiladi.
- Avtomatik pul qaytarish, chargeback/dispute webhook’lari va avtomatik yangilash yo‘q.
- Bazada schema mavjudligi end-to-end to‘lov ishlashini isbotlamaydi.
- Staging M2 hali alohida tasdiq kutadi; unisiz izolyatsiyalangan to‘liq sandbox testi bajarilmaydi.

## 9. Lokal tekshiruv natijalari

- Build: **PASS**.
- Yangi `test-billing-checkout-readiness`: tuzatishdan oldin **FAIL**, tuzatishdan keyin **PASS**.
- Uchta avval yiqilgan billing testi: **PASS**.
- To‘liq to‘plam (`scripts/test-*.js`): **90 tadan 83 PASS, 7 FAIL**. Main baseline: **89 tadan 79 PASS, 10 FAIL**. Farq: +4 PASS, −3 FAIL, +1 yangi test. Yangi muvaffaqiyatsizlik yo‘q; qolgan 7 ta FAIL avvaldan mavjud va billing’dan tashqari.
- CI, Deploy Preview, provider sandbox va production to‘lovi: **NOT TESTED**.
