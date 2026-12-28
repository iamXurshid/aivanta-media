(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.AIVANTA_CENTRAL_ASIA_L10N = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DEFAULT_COUNTRY = "UZ";
  const DEFAULT_LANGUAGE = "uz";
  const DEFAULT_TIMEZONE = "Asia/Tashkent";
  const DEFAULT_CURRENCY = "UZS";

  const LANGUAGES = new Map([
    ["uz", { code: "uz", nativeName: "O‘zbekcha", englishName: "Uzbek (Latin)", script: "Latn", dir: "ltr", intlLocale: "uz-Latn-UZ", uiCoverage: "full", core: true }],
    ["ru", { code: "ru", nativeName: "Русский", englishName: "Russian", script: "Cyrl", dir: "ltr", intlLocale: "ru-RU", uiCoverage: "full", core: true }],
    ["en", { code: "en", nativeName: "English", englishName: "English", script: "Latn", dir: "ltr", intlLocale: "en-US", uiCoverage: "full", core: true }],
    ["kk", { code: "kk", nativeName: "Қазақша", englishName: "Kazakh", script: "Cyrl", dir: "ltr", intlLocale: "kk-KZ", uiCoverage: "foundation", core: false }],
    ["ky", { code: "ky", nativeName: "Кыргызча", englishName: "Kyrgyz", script: "Cyrl", dir: "ltr", intlLocale: "ky-KG", uiCoverage: "foundation", core: false }],
    ["tg", { code: "tg", nativeName: "Тоҷикӣ", englishName: "Tajik", script: "Cyrl", dir: "ltr", intlLocale: "tg-TJ", uiCoverage: "foundation", core: false }]
  ]);

  const CURRENCIES = new Map([
    ["UZS", { code: "UZS", symbol: "so‘m", name: "Uzbekistani Som", decimals: 0, symbolPosition: "suffix" }],
    ["KZT", { code: "KZT", symbol: "₸", name: "Kazakhstani Tenge", decimals: 0, symbolPosition: "suffix" }],
    ["KGS", { code: "KGS", symbol: "сом", name: "Kyrgyzstani Som", decimals: 0, symbolPosition: "suffix" }],
    ["TJS", { code: "TJS", symbol: "SM", name: "Tajikistani Somoni", decimals: 2, symbolPosition: "suffix" }],
    ["TMT", { code: "TMT", symbol: "m", name: "Turkmenistani Manat", decimals: 2, symbolPosition: "suffix" }],
    ["USD", { code: "USD", symbol: "$", name: "US Dollar", decimals: 2, symbolPosition: "prefix" }]
  ]);

  const MARKET_PROFILES = new Map([
    ["UZ", { country: "UZ", name: "Uzbekistan", defaultLanguage: "uz", supportedLanguages: ["uz", "ru", "en"], currency: "UZS", timezone: "Asia/Tashkent", region: "central_asia" }],
    ["KZ", { country: "KZ", name: "Kazakhstan", defaultLanguage: "kk", supportedLanguages: ["kk", "ru", "en"], currency: "KZT", timezone: "Asia/Almaty", region: "central_asia" }],
    ["KG", { country: "KG", name: "Kyrgyzstan", defaultLanguage: "ky", supportedLanguages: ["ky", "ru", "en"], currency: "KGS", timezone: "Asia/Bishkek", region: "central_asia" }],
    ["TJ", { country: "TJ", name: "Tajikistan", defaultLanguage: "tg", supportedLanguages: ["tg", "ru", "en"], currency: "TJS", timezone: "Asia/Dushanbe", region: "central_asia" }],
    ["TM", { country: "TM", name: "Turkmenistan", defaultLanguage: "ru", supportedLanguages: ["ru", "en", "uz"], currency: "TMT", timezone: "Asia/Ashgabat", region: "central_asia" }],
    ["AZ", { country: "AZ", name: "Azerbaijan", defaultLanguage: "ru", supportedLanguages: ["ru", "en"], currency: "USD", timezone: "Asia/Baku", region: "caucasus" }],
    ["TR", { country: "TR", name: "Turkey", defaultLanguage: "en", supportedLanguages: ["en", "ru"], currency: "USD", timezone: "Europe/Istanbul", region: "mena_eurasia" }],
    ["INTL", { country: "INTL", name: "International", defaultLanguage: "en", supportedLanguages: ["en", "ru", "uz"], currency: "USD", timezone: "UTC", region: "global" }]
  ]);

  // Explicit capability registry: distinguishes code-ready adapters from live merchant credentials.
  // Never claim a payment provider is live until merchant credentials & webhooks are verified.
  const PAYMENT_PROVIDERS = Object.freeze([
    Object.freeze({
      id: "click",
      name: "Click",
      countries: Object.freeze(["UZ"]),
      currencies: Object.freeze(["UZS"]),
      status: "planned_external_credentials_required",
      adapterImplementedInRepo: true,
      requiredEnvVars: Object.freeze(["CLICK_MERCHANT_ID", "CLICK_SERVICE_ID", "CLICK_SECRET_KEY"])
    }),
    Object.freeze({
      id: "payme",
      name: "Payme",
      countries: Object.freeze(["UZ"]),
      currencies: Object.freeze(["UZS"]),
      status: "planned_external_credentials_required",
      adapterImplementedInRepo: true,
      requiredEnvVars: Object.freeze(["PAYME_MERCHANT_ID", "PAYME_SECRET_KEY"])
    }),
    Object.freeze({
      id: "uzum",
      name: "Uzum Bank / Uzum Nasiya",
      countries: Object.freeze(["UZ"]),
      currencies: Object.freeze(["UZS"]),
      status: "planned_external_credentials_required",
      adapterImplementedInRepo: false,
      requiredEnvVars: Object.freeze(["UZUM_MERCHANT_ID", "UZUM_API_KEY", "UZUM_WEBHOOK_SECRET"])
    }),
    Object.freeze({
      id: "kaspi",
      name: "Kaspi Pay",
      countries: Object.freeze(["KZ"]),
      currencies: Object.freeze(["KZT"]),
      status: "planned_external_credentials_required",
      adapterImplementedInRepo: false,
      requiredEnvVars: Object.freeze(["KASPI_MERCHANT_ID", "KASPI_API_TOKEN", "KASPI_WEBHOOK_SECRET"])
    }),
    Object.freeze({
      id: "stripe",
      name: "Stripe",
      countries: Object.freeze(["INTL", "UZ", "KZ", "KG", "TJ", "TM", "AZ", "TR"]),
      currencies: Object.freeze(["USD"]),
      status: "planned_external_credentials_required",
      adapterImplementedInRepo: true,
      requiredEnvVars: Object.freeze(["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"])
    })
  ]);

  function normalizeCode(value, fallback) {
    const clean = String(value || "").trim();
    return clean || fallback;
  }

  function registerLanguage(spec) {
    if (!spec || typeof spec.code !== "string" || !/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(spec.code.trim())) {
      throw new Error("Valid ISO language code is required.");
    }
    const code = spec.code.trim().toLowerCase();
    const record = {
      code,
      nativeName: String(spec.nativeName || code).trim(),
      englishName: String(spec.englishName || spec.nativeName || code).trim(),
      script: String(spec.script || "Latn").trim(),
      dir: spec.dir === "rtl" ? "rtl" : "ltr",
      intlLocale: String(spec.intlLocale || code).trim(),
      uiCoverage: String(spec.uiCoverage || "custom").trim(),
      core: Boolean(spec.core)
    };
    LANGUAGES.set(code, record);
    return { ...record };
  }

  function registerCurrency(spec) {
    if (!spec || typeof spec.code !== "string" || !/^[A-Z]{3}$/.test(spec.code.trim().toUpperCase())) {
      throw new Error("Valid 3-letter ISO currency code is required.");
    }
    const code = spec.code.trim().toUpperCase();
    const record = {
      code,
      symbol: String(spec.symbol || code).trim(),
      name: String(spec.name || code).trim(),
      decimals: Number.isInteger(spec.decimals) && spec.decimals >= 0 && spec.decimals <= 4 ? spec.decimals : 2,
      symbolPosition: spec.symbolPosition === "prefix" ? "prefix" : "suffix"
    };
    CURRENCIES.set(code, record);
    return { ...record };
  }

  function listLanguages() {
    return Array.from(LANGUAGES.values()).map((item) => ({ ...item }));
  }

  function listCurrencies() {
    return Array.from(CURRENCIES.values()).map((item) => ({ ...item }));
  }

  function listMarketProfiles() {
    return Array.from(MARKET_PROFILES.values()).map((item) => ({
      ...item,
      supportedLanguages: [...item.supportedLanguages]
    }));
  }

  function resolveMarketProfile(options) {
    const opts = options && typeof options === "object" ? options : {};
    const countryKey = normalizeCode(opts.country, "").toUpperCase();
    if (countryKey && MARKET_PROFILES.has(countryKey)) {
      return { ...MARKET_PROFILES.get(countryKey), supportedLanguages: [...MARKET_PROFILES.get(countryKey).supportedLanguages] };
    }
    const tz = normalizeCode(opts.timezone, "");
    if (tz) {
      for (const profile of MARKET_PROFILES.values()) {
        if (profile.timezone === tz) {
          return { ...profile, supportedLanguages: [...profile.supportedLanguages] };
        }
      }
    }
    const lang = normalizeCode(opts.locale, "").toLowerCase().split(/[-_]/)[0];
    if (lang === "kk") return { ...MARKET_PROFILES.get("KZ"), supportedLanguages: [...MARKET_PROFILES.get("KZ").supportedLanguages] };
    if (lang === "ky") return { ...MARKET_PROFILES.get("KG"), supportedLanguages: [...MARKET_PROFILES.get("KG").supportedLanguages] };
    if (lang === "tg") return { ...MARKET_PROFILES.get("TJ"), supportedLanguages: [...MARKET_PROFILES.get("TJ").supportedLanguages] };
    const def = MARKET_PROFILES.get(DEFAULT_COUNTRY);
    return { ...def, supportedLanguages: [...def.supportedLanguages] };
  }

  function formatCurrency(amount, currencyCode, localeCode) {
    const num = Number(amount);
    if (!Number.isFinite(num)) {
      throw new Error("formatCurrency requires a finite numeric amount.");
    }
    const code = normalizeCode(currencyCode, DEFAULT_CURRENCY).toUpperCase();
    const spec = CURRENCIES.get(code);
    if (!spec) {
      throw new Error("Unsupported currency code: " + code);
    }
    const lang = LANGUAGES.get(normalizeCode(localeCode, DEFAULT_LANGUAGE).toLowerCase());
    const intlLocale = lang ? lang.intlLocale : "en-US";
    const formattedNumber = new Intl.NumberFormat(intlLocale, {
      minimumFractionDigits: spec.decimals,
      maximumFractionDigits: spec.decimals
    }).format(num);
    return spec.symbolPosition === "prefix"
      ? spec.symbol + formattedNumber
      : formattedNumber + " " + spec.symbol;
  }

  function getPaymentProvidersForCountry(countryCode) {
    const code = normalizeCode(countryCode, DEFAULT_COUNTRY).toUpperCase();
    return PAYMENT_PROVIDERS
      .filter((provider) => provider.countries.includes(code))
      .map((provider) => ({
        ...provider,
        countries: [...provider.countries],
        currencies: [...provider.currencies],
        requiredEnvVars: [...provider.requiredEnvVars]
      }));
  }

  return Object.freeze({
    DEFAULT_COUNTRY,
    DEFAULT_LANGUAGE,
    DEFAULT_TIMEZONE,
    DEFAULT_CURRENCY,
    PAYMENT_PROVIDERS,
    listLanguages,
    listCurrencies,
    listMarketProfiles,
    registerLanguage,
    registerCurrency,
    resolveMarketProfile,
    formatCurrency,
    getPaymentProvidersForCountry
  });
});
