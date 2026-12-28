"use strict";
const assert = require("node:assert/strict");
const l10n = require("../shared/central-asia-localization");

// 1. Default Central Asia market (Uzbekistan / Asia/Tashkent / UZS)
assert.equal(l10n.DEFAULT_COUNTRY, "UZ");
assert.equal(l10n.DEFAULT_LANGUAGE, "uz");
assert.equal(l10n.DEFAULT_TIMEZONE, "Asia/Tashkent");
assert.equal(l10n.DEFAULT_CURRENCY, "UZS");

// 2. Core + Central Asian languages present
const langs = new Map(l10n.listLanguages().map((l) => [l.code, l]));
for (const code of ["uz", "ru", "en", "kk", "ky", "tg"]) {
  assert.ok(langs.has(code), "Expected language: " + code);
}
assert.equal(langs.get("uz").uiCoverage, "full");
assert.equal(langs.get("kk").uiCoverage, "foundation");

// 3. Multi-currency formatting across UZS, KZT, KGS, TJS, TMT, USD
assert.match(l10n.formatCurrency(650000, "UZS", "uz"), /650.*so‘m$/);
assert.match(l10n.formatCurrency(25000, "KZT", "kk"), /25.*₸$/);
assert.match(l10n.formatCurrency(4500, "KGS", "ky"), /4.*сом$/);
assert.match(l10n.formatCurrency(540.5, "TJS", "tg"), /540[.,]50 SM$/);
assert.match(l10n.formatCurrency(175.25, "TMT", "ru"), /175[.,]25 m$/);
assert.equal(l10n.formatCurrency(100, "USD", "en"), "$100.00");
assert.throws(() => l10n.formatCurrency(NaN, "USD", "en"));
assert.throws(() => l10n.formatCurrency(10, "XXX", "en"));

// 4. Market profile resolution by country, timezone, and locale
assert.equal(l10n.resolveMarketProfile().timezone, "Asia/Tashkent");
assert.equal(l10n.resolveMarketProfile({ country: "KZ" }).currency, "KZT");
assert.equal(l10n.resolveMarketProfile({ timezone: "Asia/Bishkek" }).country, "KG");
assert.equal(l10n.resolveMarketProfile({ locale: "tg-TJ" }).currency, "TJS");
assert.equal(l10n.resolveMarketProfile({ country: "INTL" }).currency, "USD");

// 5. Regional payment capability registry (zero fake live claims)
const uzProviders = l10n.getPaymentProvidersForCountry("UZ").map((p) => p.id);
assert.deepEqual(uzProviders, ["click", "payme", "uzum", "stripe"]);
const kzProviders = l10n.getPaymentProvidersForCountry("KZ").map((p) => p.id);
assert.deepEqual(kzProviders, ["kaspi", "stripe"]);
for (const p of l10n.PAYMENT_PROVIDERS) {
  assert.equal(p.status, "planned_external_credentials_required",
    "Providers must not claim live status without verified credentials: " + p.id);
  assert.ok(p.requiredEnvVars.length >= 2, "Each provider must document required env vars: " + p.id);
}

// 6. Extensibility: pluggable language and currency registration
const az = l10n.registerLanguage({ code: "az", nativeName: "Azərbaycan", englishName: "Azerbaijani", intlLocale: "az-Latn-AZ" });
assert.equal(az.code, "az");
const azn = l10n.registerCurrency({ code: "AZN", symbol: "₼", name: "Azerbaijani Manat", decimals: 2, symbolPosition: "suffix" });
assert.equal(azn.code, "AZN");
assert.match(l10n.formatCurrency(85, "AZN", "az"), /85[.,]00 ₼$/);

console.log("Central Asia localization & multi-currency foundation tests passed.");
