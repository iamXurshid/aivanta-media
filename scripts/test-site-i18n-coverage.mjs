import vm from "node:vm";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const htmlFiles = readdirSync(root).filter(name => name.endsWith(".html"));
const i18n = readFileSync(join(root, "i18n.js"), "utf8");
assert.ok(i18n.includes('const SUPPORTED = ["uz", "en", "ru"]'), "Uzbek, English and Russian must remain enabled");

const missing = htmlFiles.filter(file => !readFileSync(join(root, file), "utf8").includes('src="/i18n.js"'));
assert.deepEqual(missing, [], "Every public HTML page must load the shared translation engine");

const required = [
  "Billing (Demo) — AIVANTA", "Pricing (Demo) — AIVANTA", "Plans (Demo) — AIVANTA",
  "Checkout (Demo) — AIVANTA", "Upgrade (Demo) — AIVANTA", "Subscription (Demo) — AIVANTA",
  "Demo / test mode.", "Billing status", "Plans and pricing", "Monthly usage limits",
  "Checkout is disabled", "Subscription status", "This page is a preview."
];
for (const phrase of required) assert.ok(i18n.includes(phrase), "Missing translation source: " + phrase);

console.log("Site-wide i18n coverage: " + htmlFiles.length + " HTML pages load Uzbek, English and Russian translations.");

// These translations were added by PR #321 and must survive subsequent merges.
const preservedTranslations = [
  [
    "Reset password page",
    "Parolni tiklash sahifasi",
    "Страница сброса пароля"
  ],
  [
    "Please sign in to create a post.",
    "Post yaratish uchun avval tizimga kiring.",
    "Войдите, чтобы создать публикацию."
  ],
  [
    "By creating an account, you agree to the",
    "Akkaunt yaratish orqali siz quyidagilarga rozilik bildirasiz:",
    "Создавая аккаунт, вы соглашаетесь с"
  ],
  [
    "AIVANTA · PLANS · DEMO",
    "AIVANTA · TARIFLAR · DEMO",
    "AIVANTA · ТАРИФЫ · ДЕМО"
  ],
  [
    "Secure checkout.",
    "Xavfsiz to‘lov.",
    "Безопасная оплата."
  ],
  [
    "Choose an enabled payment provider at checkout. Click and Payme are available for eligible Uzbekistan merchant accounts; Stripe requires a supported-country business account.",
    "To‘lov sahifasida yoqilgan to‘lov provayderini tanlang. Click va Payme O‘zbekistonning mos biznes hisoblari uchun mavjud; Stripe esa qo‘llab-quvvatlanadigan davlat biznes hisobini talab qiladi.",
    "Выберите активного платёжного провайдера при оформлении. Click и Payme доступны для подходящих бизнес-аккаунтов Узбекистана; Stripe требует бизнес-аккаунт в поддерживаемой стране."
  ],
  [
    "USD reference pricing. Activation is charged on the first invoice; renewals are monthly. Local provider totals are converted using the configured merchant FX quote.",
    "USD bazaviy narxlari. Faollashtirish birinchi hisob-fakturaga qo‘shiladi; yangilanishlar oylik. Mahalliy provayder summalari sozlangan valyuta kursi bo‘yicha hisoblanadi.",
    "Базовые цены в USD. Активация включается в первый счёт; продление ежемесячное. Суммы у локальных провайдеров пересчитываются по настроенному курсу."
  ],
  [
    "/ forever",
    "/ doimiy",
    "/ навсегда"
  ],
  [
    "No activation fee",
    "Faollashtirish to‘lovi yo‘q",
    "Без платы за активацию"
  ]
];
for (const locale of ["uz", "ru", "en"]) {
  const context = {
    window: { dispatchEvent() {} },
    document: { readyState: "loading", addEventListener() {} },
    localStorage: { getItem() { return locale; }, setItem() {} },
    console
  };
  vm.runInNewContext(i18n, context);
  for (const [en, uz, ru] of preservedTranslations) {
    assert.strictEqual(context.window.AIVANTA_I18N.t(en), { en, uz, ru }[locale], `${locale}: ${en}`);
  }
}
console.log("Preserved translations: 9 phrases verified in Uzbek, Russian and English.");
