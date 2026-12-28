/* AIVANTA Wave 2: Interactive First-Login Tutorial + 10-Step Brand & Workspace Setup Wizard
 * Localized for Central Asia (UZ / RU / EN) with UZ/KZ/KG/TJ/TM markets & UZS/KZT/KGS/TJS/TMT/USD currencies.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.AivantaOnboardingWizard = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const STORAGE_KEYS = Object.freeze({
    TUTORIAL_DONE: "aivanta_wave2_tutorial_done_v1",
    WIZARD_STATE: "aivanta_wave2_onboarding_state_v1",
    WIZARD_DONE: "aivanta_wave2_onboarding_done_v1"
  });

  const CENTRAL_ASIA_MARKETS = Object.freeze([
    { code: "UZ", name: { uz: "O'zbekiston", ru: "Узбекистан", en: "Uzbekistan" }, currency: "UZS", timezone: "Asia/Tashkent" },
    { code: "KZ", name: { uz: "Qozog'iston", ru: "Казахстан", en: "Kazakhstan" }, currency: "KZT", timezone: "Asia/Almaty" },
    { code: "KG", name: { uz: "Qirg'iziston", ru: "Кыргызстан", en: "Kyrgyzstan" }, currency: "KGS", timezone: "Asia/Bishkek" },
    { code: "TJ", name: { uz: "Tojikiston", ru: "Таджикистан", en: "Tajikistan" }, currency: "TJS", timezone: "Asia/Dushanbe" },
    { code: "TM", name: { uz: "Turkmaniston", ru: "Туркменистан", en: "Turkmenistan" }, currency: "TMT", timezone: "Asia/Ashgabat" },
    { code: "GLOBAL", name: { uz: "Xalqaro bozor", ru: "Международный рынок", en: "International" }, currency: "USD", timezone: "UTC" }
  ]);

  const INDUSTRIES = Object.freeze([
    { id: "ecommerce", label: { uz: "E-commerce va do'konlar", ru: "E-commerce и магазины", en: "E-commerce & Retail" } },
    { id: "food_beverage", label: { uz: "Restoran va kafe", ru: "Рестораны и кафе", en: "Food & Beverage" } },
    { id: "education", label: { uz: "Ta'lim va kurslar", ru: "Образование и курсы", en: "Education & Courses" } },
    { id: "beauty_health", label: { uz: "Go'zallik va tibbiyot", ru: "Красота и медицина", en: "Beauty & Healthcare" } },
    { id: "real_estate", label: { uz: "Ko'chmas mulk", ru: "Недвижимость", en: "Real Estate" } },
    { id: "agency_saas", label: { uz: "Agentlik / IT / SaaS", ru: "Агентство / IT / SaaS", en: "Agency / IT / SaaS" } },
    { id: "local_services", label: { uz: "Mahalliy xizmatlar", ru: "Локальные услуги", en: "Local Services" } }
  ]);

  const OBJECTIVES = Object.freeze([
    { id: "brand_awareness", label: { uz: "Brend tanilishi", ru: "Узнаваемость бренда", en: "Brand Awareness" } },
    { id: "lead_generation", label: { uz: "Mijoz (lid) jalb qilish", ru: "Привлечение лидов", en: "Lead Generation" } },
    { id: "sales_conversion", label: { uz: "Sotuvlarni oshirish", ru: "Рост продаж", en: "Sales Growth" } },
    { id: "community_growth", label: { uz: "Obunachilar jamoasi", ru: "Рост сообщества", en: "Community Growth" } }
  ]);

  const ALLOWED_LOGO_TYPES = Object.freeze(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]);
  const MAX_LOGO_BYTES = 2 * 1024 * 1024;

  const COPY = Object.freeze({
    uz: {
      eyebrow: "AIVANTA · TEZKOR SOZLASH",
      next: "Keyingi",
      back: "Orqaga",
      skip: "O'tkazib yuborish",
      finish: "Yakunlash",
      openDashboard: "Bosh sahifani ochish",
      stepOf: function (n, total) { return n + " / " + total + "-bosqich"; },
      steps: [
        { id: "register", title: "1. Hisobingizni tasdiqlang", sub: "Yangi foydalanuvchi sifatida tizimga kiring yoki mavjud hisob bilan davom eting." },
        { id: "workspace", title: "2. Ish maydoni (Workspace) yarating", sub: "Kompaniyangiz yoki agentligingiz nomini va asosiy Markaziy Osiyo bozorini tanlang." },
        { id: "industry", title: "3. Biznes sohangizni tanlang", sub: "AI Marketing Agent kontent va strategiyani sohangizga moslab yaratadi." },
        { id: "brand_info", title: "4. Brend ma'lumotlari", sub: "Brend nomi, shiori, ohangi va qisqacha tavsifini kiriting." },
        { id: "logo", title: "5. Brend logotipini yuklang", sub: "PNG, SVG, WebP yoki JPG (2 MB gacha). Xohlasangiz hozir o'tkazib yuborishingiz mumkin." },
        { id: "colors", title: "6. Brend ranglarini tanlang", sub: "Asosiy, ikkilamchi va urg'u ranglarni belgilang." },
        { id: "audience", title: "7. Maqsadli auditoriya", sub: "Mijozlaringiz yoshi, hududi, tili va asosiy ehtiyojlarini yozing." },
        { id: "social", title: "8. Ijtimoiy tarmoqlarni ulang", sub: "Instagram, TikTok, Telegram, YouTube yoki Facebook akkauntlarini ulang." },
        { id: "objectives", title: "9. Marketing maqsadlari", sub: "Yaqin 30 kun ichida erishmoqchi bo'lgan asosiy natijalarni belgilang." },
        { id: "strategy", title: "10. Dastlabki AI marketing strategiyangiz", sub: "Brendingiz asosida tayyorlangan 7 kunlik kontent va o'sish rejasi." }
      ]
    },
    ru: {
      eyebrow: "AIVANTA · БЫСТРЫЙ СТАРТ",
      next: "Далее",
      back: "Назад",
      skip: "Пропустить",
      finish: "Завершить",
      openDashboard: "Открыть панель",
      stepOf: function (n, total) { return "Шаг " + n + " из " + total; },
      steps: [
        { id: "register", title: "1. Подтвердите аккаунт", sub: "Войдите как новый пользователь или продолжите с текущим аккаунтом." },
        { id: "workspace", title: "2. Создайте рабочее пространство", sub: "Укажите название компании и основной рынок Центральной Азии." },
        { id: "industry", title: "3. Выберите отрасль бизнеса", sub: "AI Маркетинг Агент адаптирует контент и стратегию под вашу нишу." },
        { id: "brand_info", title: "4. Информация о бренде", sub: "Название бренда, слоган, тон голоса и краткое описание." },
        { id: "logo", title: "5. Загрузите логотип бренда", sub: "PNG, SVG, WebP или JPG (до 2 МБ). Можно пропустить и добавить позже." },
        { id: "colors", title: "6. Выберите цвета бренда", sub: "Укажите основной, дополнительный и акцентный цвета." },
        { id: "audience", title: "7. Целевая аудитория", sub: "Возраст, регион, язык и главные боли ваших клиентов." },
        { id: "social", title: "8. Подключите соцсети", sub: "Instagram, TikTok, Telegram, YouTube или Facebook." },
        { id: "objectives", title: "9. Цели маркетинга", sub: "Выберите ключевые результаты на ближайшие 30 дней." },
        { id: "strategy", title: "10. Ваша первая AI-стратегия", sub: "Готовый 7-дневный план контента и роста на основе вашего бренда." }
      ]
    },
    en: {
      eyebrow: "AIVANTA · QUICK SETUP",
      next: "Next",
      back: "Back",
      skip: "Skip",
      finish: "Finish",
      openDashboard: "Open Dashboard",
      stepOf: function (n, total) { return "Step " + n + " of " + total; },
      steps: [
        { id: "register", title: "1. Confirm your account", sub: "Register as a new user or continue with your signed-in account." },
        { id: "workspace", title: "2. Create your workspace", sub: "Name your business or agency and pick your primary Central Asia market." },
        { id: "industry", title: "3. Choose your industry", sub: "Your AI Marketing Agent tailors content and strategy to your industry." },
        { id: "brand_info", title: "4. Add brand information", sub: "Enter your brand name, tagline, voice, and short description." },
        { id: "logo", title: "5. Upload your brand logo", sub: "PNG, SVG, WebP, or JPG up to 2 MB. You can also skip and add it later." },
        { id: "colors", title: "6. Select brand colors", sub: "Choose primary, secondary, and accent colors." },
        { id: "audience", title: "7. Define target audience", sub: "Specify age range, region, language, and key customer pain points." },
        { id: "social", title: "8. Connect social accounts", sub: "Link Instagram, TikTok, Telegram, YouTube, or Facebook." },
        { id: "objectives", title: "9. Select marketing objectives", sub: "Pick the core outcomes you want over the next 30 days." },
        { id: "strategy", title: "10. Your initial AI marketing strategy", sub: "A tailored 7-day content and growth plan built from your brand profile." }
      ]
    }
  });

  function createDefaultState(lang) {
    const code = COPY[lang] ? lang : "uz";
    return {
      step: 1,
      language: code,
      email: "",
      workspaceName: "",
      market: "UZ",
      currency: "UZS",
      industry: "ecommerce",
      brandName: "",
      tagline: "",
      brandVoice: "Professional, friendly, modern",
      brandDescription: "",
      logoMeta: null,
      colors: { primary: "#8b5cf6", secondary: "#0b0b18", accent: "#c4b5fd" },
      audienceAge: "20-40",
      audienceRegion: "Tashkent, Uzbekistan",
      audiencePainPoints: "",
      connectedChannels: ["instagram", "telegram"],
      objectives: ["brand_awareness", "sales_conversion"],
      generatedStrategy: null
    };
  }

  function validateLogoFile(file) {
    if (!file) return { valid: true, skipped: true };
    if (!ALLOWED_LOGO_TYPES.includes(file.type)) {
      return { valid: false, error: "Unsupported logo format. Use PNG, JPG, WebP, or SVG." };
    }
    if (Number(file.size || 0) > MAX_LOGO_BYTES) {
      return { valid: false, error: "Logo file exceeds 2 MB limit." };
    }
    return {
      valid: true,
      meta: {
        name: String(file.name || "brand-logo").slice(0, 120),
        type: file.type,
        size: Number(file.size || 0),
        storage_path: "workspace-logos/" + Date.now() + "-" + String(file.name || "brand-logo").replace(/[^a-zA-Z0-9._-]/g, "_")
      }
    };
  }

  function validateStep(stepNumber, state) {
    if (stepNumber === 2 && !String(state.workspaceName || "").trim()) {
      return { valid: false, error: "Workspace name is required." };
    }
    if (stepNumber === 3 && !String(state.industry || "").trim()) {
      return { valid: false, error: "Please select an industry." };
    }
    if (stepNumber === 4 && !String(state.brandName || "").trim()) {
      return { valid: false, error: "Brand name is required." };
    }
    if (stepNumber === 9 && (!Array.isArray(state.objectives) || state.objectives.length === 0)) {
      return { valid: false, error: "Select at least one marketing objective." };
    }
    return { valid: true };
  }

  function generateInitialStrategy(state) {
    const lang = COPY[state.language] ? state.language : "uz";
    const market = CENTRAL_ASIA_MARKETS.find((m) => m.code === state.market) || CENTRAL_ASIA_MARKETS[0];
    const brand = state.brandName || state.workspaceName || "AIVANTA Brand";
    const channels = (state.connectedChannels && state.connectedChannels.length) ? state.connectedChannels : ["instagram", "telegram"];
    const objectives = (state.objectives && state.objectives.length) ? state.objectives : ["brand_awareness"];

    const summaryByLang = {
      uz: brand + " uchun " + market.name.uz + " bozoriga mos 7 kunlik AI marketing strategiyasi (" + channels.join(", ") + ").",
      ru: "7-дневная AI маркетинг-стратегия для " + brand + " на рынке " + market.name.ru + " (" + channels.join(", ") + ").",
      en: "7-day AI marketing strategy for " + brand + " targeting " + market.name.en + " (" + channels.join(", ") + ")."
    };

    const pillarsByLang = {
      uz: [
        "3 ta qisqa Reels/Video: mahsulot qiymati va mijoz natijalari (" + state.industry + ")",
        "5 ta kundalik Story: sahna orti, so'rovnoma va tezkor CTA",
        "3 ta asosiy Post: ekspert maslahat, mijoz sharhi va maxsus taklif (" + market.currency + ")",
        "Avtonom AI Agent: haftalik kontent jadvali va tasdiqlash oqimi bilan"
      ],
      ru: [
        "3 коротких Reels/Видео: ценность продукта и кейсы клиентов (" + state.industry + ")",
        "5 ежедневных Stories: закулисье, опросы и быстрый CTA",
        "3 ключевых поста: экспертный совет, отзыв и оффер (" + market.currency + ")",
        "Автономный AI Агент: расписание на неделю с подтверждением публикаций"
      ],
      en: [
        "3 short Reels/Videos: product value and customer outcomes (" + state.industry + ")",
        "5 daily Stories: behind-the-scenes, polls, and quick CTA",
        "3 core Posts: expert tip, social proof, and offer (" + market.currency + ")",
        "Autonomous AI Agent: weekly publishing schedule with approval gate"
      ]
    };

    return {
      brand_name: brand,
      market: market.code,
      currency: market.currency,
      timezone: market.timezone,
      channels: channels,
      objectives: objectives,
      summary: summaryByLang[lang],
      weekly_pillars: pillarsByLang[lang],
      recommended_agent_prompt: lang === "ru"
        ? "Создай 3 рилса, 5 сторис и 3 поста на следующую неделю для " + brand + " в " + channels.join(" и ")
        : lang === "en"
          ? "Create 3 Reels, 5 Stories and 3 posts for next week for " + brand + " on " + channels.join(" and ")
          : brand + " uchun kelasi hafta " + channels.join(" va ") + " tarmoqlariga 3 ta reels, 5 ta story va 3 ta post tayyorla",
      generated_at: new Date().toISOString()
    };
  }

  function nextStep(state) {
    const check = validateStep(state.step, state);
    if (!check.valid) return { ok: false, error: check.error, state };
    const next = Math.min(10, Number(state.step || 1) + 1);
    const updated = Object.assign({}, state, { step: next });
    if (next === 10) updated.generatedStrategy = generateInitialStrategy(updated);
    return { ok: true, state: updated };
  }

  function prevStep(state) {
    return Object.assign({}, state, { step: Math.max(1, Number(state.step || 1) - 1) });
  }

  function skipWizard(storage) {
    if (storage && typeof storage.setItem === "function") {
      storage.setItem(STORAGE_KEYS.WIZARD_DONE, "skipped");
      storage.setItem(STORAGE_KEYS.TUTORIAL_DONE, "skipped");
    }
    return { dismissed: true, status: "skipped" };
  }

  function finishWizard(state, storage) {
    const strategy = state.generatedStrategy || generateInitialStrategy(state);
    const finalState = Object.assign({}, state, { step: 10, generatedStrategy: strategy });
    if (storage && typeof storage.setItem === "function") {
      storage.setItem(STORAGE_KEYS.WIZARD_STATE, JSON.stringify(finalState));
      storage.setItem(STORAGE_KEYS.WIZARD_DONE, "completed");
      storage.setItem(STORAGE_KEYS.TUTORIAL_DONE, "completed");
    }
    return { completed: true, state: finalState, strategy };
  }

  // Browser interactive modal controller
  function mountBrowserWizard() {
    if (typeof document === "undefined") return null;
    let backdrop = document.getElementById("av-onboarding-wizard-backdrop");
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.id = "av-onboarding-wizard-backdrop";
      backdrop.className = "av-wiz-backdrop";
      backdrop.setAttribute("role", "dialog");
      backdrop.setAttribute("aria-modal", "true");
      backdrop.setAttribute("aria-label", "AIVANTA Onboarding & Brand Setup Wizard");
      backdrop.hidden = true;
      backdrop.innerHTML = '<div class="av-wiz-modal" id="av-onboarding-wizard-modal"></div>';
      document.body.appendChild(backdrop);
    }

    const detectUiLang = () => {
      const htmlLang = (document.documentElement.lang || "uz").slice(0, 2).toLowerCase();
      return COPY[htmlLang] ? htmlLang : "uz";
    };

    let state = createDefaultState(detectUiLang());
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.WIZARD_STATE);
      if (saved) state = Object.assign(state, JSON.parse(saved));
    } catch (_) {}

    let errorText = "";
    let statusText = "";

    function saveDraft() {
      try { localStorage.setItem(STORAGE_KEYS.WIZARD_STATE, JSON.stringify(state)); } catch (_) {}
    }

    function render() {
      const modal = document.getElementById("av-onboarding-wizard-modal");
      if (!modal) return;
      const lang = COPY[state.language] ? state.language : "uz";
      const t = COPY[lang];
      const stepInfo = t.steps[state.step - 1] || t.steps[0];
      const pct = Math.round((state.step / 10) * 100);

      let bodyHtml = "";
      if (state.step === 1) {
        bodyHtml =
          '<div class="av-wiz-field"><label for="av-wiz-email">Email</label>' +
          '<input id="av-wiz-email" type="email" placeholder="founder@brand.uz" value="' + escapeHtml(state.email) + '"></div>' +
          '<div class="av-wiz-field"><label for="av-wiz-lang">Til / Язык / Language</label>' +
          '<select id="av-wiz-lang"><option value="uz"' + (lang === "uz" ? " selected" : "") + '>O&#39;zbekcha</option>' +
          '<option value="ru"' + (lang === "ru" ? " selected" : "") + '>Русский</option>' +
          '<option value="en"' + (lang === "en" ? " selected" : "") + '>English</option></select></div>';
      } else if (state.step === 2) {
        const marketOpts = CENTRAL_ASIA_MARKETS.map((m) =>
          '<option value="' + m.code + '"' + (state.market === m.code ? " selected" : "") + '>' + escapeHtml(m.name[lang]) + ' (' + m.currency + ')</option>'
        ).join("");
        bodyHtml =
          '<div class="av-wiz-grid">' +
          '<div class="av-wiz-field"><label for="av-wiz-ws">Workspace</label><input id="av-wiz-ws" type="text" placeholder="My Brand Studio" value="' + escapeHtml(state.workspaceName) + '"></div>' +
          '<div class="av-wiz-field"><label for="av-wiz-market">Market / Currency</label><select id="av-wiz-market">' + marketOpts + '</select></div>' +
          '</div>';
      } else if (state.step === 3) {
        bodyHtml = '<div class="av-wiz-chips">' + INDUSTRIES.map((ind) =>
          '<button type="button" class="av-wiz-chip' + (state.industry === ind.id ? " active" : "") + '" data-industry="' + ind.id + '" aria-pressed="' + (state.industry === ind.id) + '">' + escapeHtml(ind.label[lang]) + '</button>'
        ).join("") + '</div>';
      } else if (state.step === 4) {
        bodyHtml =
          '<div class="av-wiz-grid">' +
          '<div class="av-wiz-field"><label for="av-wiz-brand">Brand Name</label><input id="av-wiz-brand" type="text" placeholder="AIVANTA Coffee" value="' + escapeHtml(state.brandName) + '"></div>' +
          '<div class="av-wiz-field"><label for="av-wiz-tagline">Tagline</label><input id="av-wiz-tagline" type="text" placeholder="Fresh every morning" value="' + escapeHtml(state.tagline) + '"></div>' +
          '</div>' +
          '<div class="av-wiz-field"><label for="av-wiz-voice">Brand Voice</label><input id="av-wiz-voice" type="text" value="' + escapeHtml(state.brandVoice) + '"></div>' +
          '<div class="av-wiz-field"><label for="av-wiz-desc">Description</label><textarea id="av-wiz-desc" rows="3">' + escapeHtml(state.brandDescription) + '</textarea></div>';
      } else if (state.step === 5) {
        bodyHtml =
          '<div class="av-wiz-field"><label for="av-wiz-logo">Logo (PNG/SVG/WebP/JPG, max 2MB)</label>' +
          '<input id="av-wiz-logo" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml"></div>' +
          '<div class="av-wiz-logo-preview" id="av-wiz-logo-box">' +
          (state.logoMeta ? '<span>' + escapeHtml(state.logoMeta.name) + ' (' + Math.round(state.logoMeta.size / 1024) + ' KB)</span>' : '<span>Logo tanlanmagan (ixtiyoriy)</span>') +
          '</div>';
      } else if (state.step === 6) {
        bodyHtml =
          '<div class="av-wiz-grid">' +
          '<div class="av-wiz-field"><label for="av-wiz-c1">Primary</label><input id="av-wiz-c1" type="color" value="' + escapeHtml(state.colors.primary) + '"></div>' +
          '<div class="av-wiz-field"><label for="av-wiz-c2">Secondary</label><input id="av-wiz-c2" type="color" value="' + escapeHtml(state.colors.secondary) + '"></div>' +
          '<div class="av-wiz-field"><label for="av-wiz-c3">Accent</label><input id="av-wiz-c3" type="color" value="' + escapeHtml(state.colors.accent) + '"></div>' +
          '</div>';
      } else if (state.step === 7) {
        bodyHtml =
          '<div class="av-wiz-grid">' +
          '<div class="av-wiz-field"><label for="av-wiz-age">Age Range</label><input id="av-wiz-age" type="text" value="' + escapeHtml(state.audienceAge) + '"></div>' +
          '<div class="av-wiz-field"><label for="av-wiz-region">Region</label><input id="av-wiz-region" type="text" value="' + escapeHtml(state.audienceRegion) + '"></div>' +
          '</div>' +
          '<div class="av-wiz-field"><label for="av-wiz-pain">Customer Pain Points</label><textarea id="av-wiz-pain" rows="2">' + escapeHtml(state.audiencePainPoints) + '</textarea></div>';
      } else if (state.step === 8) {
        const chs = ["instagram", "tiktok", "telegram", "youtube", "facebook"];
        bodyHtml =
          '<div class="av-wiz-chips">' + chs.map((c) => {
            const on = state.connectedChannels.includes(c);
            return '<button type="button" class="av-wiz-chip' + (on ? " active" : "") + '" data-channel="' + c + '" aria-pressed="' + on + '">' + c.toUpperCase() + '</button>';
          }).join("") + '</div>' +
          '<p class="av-wiz-sub"><a href="/marketing-connections.html" style="color:#c4b5fd">Open Social Connections →</a></p>';
      } else if (state.step === 9) {
        bodyHtml = '<div class="av-wiz-chips">' + OBJECTIVES.map((obj) => {
          const on = state.objectives.includes(obj.id);
          return '<button type="button" class="av-wiz-chip' + (on ? " active" : "") + '" data-objective="' + obj.id + '" aria-pressed="' + on + '">' + escapeHtml(obj.label[lang]) + '</button>';
        }).join("") + '</div>';
      } else {
        const strat = state.generatedStrategy || generateInitialStrategy(state);
        state.generatedStrategy = strat;
        bodyHtml =
          '<div class="av-wiz-strategy-card">' +
          '<h4>' + escapeHtml(strat.summary) + '</h4>' +
          '<ul>' + strat.weekly_pillars.map((p) => '<li>' + escapeHtml(p) + '</li>').join("") + '</ul>' +
          '<p class="av-wiz-sub" style="margin-top:10px"><strong>AI Agent Prompt:</strong> ' + escapeHtml(strat.recommended_agent_prompt) + '</p>' +
          '</div>';
      }

      modal.innerHTML =
        '<div class="av-wiz-head"><div>' +
        '<div class="av-wiz-eyebrow">' + escapeHtml(t.eyebrow) + '</div>' +
        '<h2 class="av-wiz-title">' + escapeHtml(stepInfo.title) + '</h2>' +
        '<p class="av-wiz-sub">' + escapeHtml(stepInfo.sub) + '</p>' +
        '</div><button type="button" class="av-wiz-close" id="av-wiz-close-btn" aria-label="Close">✕</button></div>' +
        '<div class="av-wiz-progress-wrap"><div class="av-wiz-progress-meta"><span>' + escapeHtml(t.stepOf(state.step, 10)) + '</span><span>' + pct + '%</span></div>' +
        '<div class="av-wiz-progress-track"><div class="av-wiz-progress-fill" style="width:' + pct + '%"></div></div></div>' +
        (errorText ? '<div class="av-wiz-msg error" role="alert">' + escapeHtml(errorText) + '</div>' : '') +
        (statusText ? '<div class="av-wiz-msg success" role="status">' + escapeHtml(statusText) + '</div>' : '') +
        '<div class="av-wiz-body">' + bodyHtml + '</div>' +
        '<div class="av-wiz-foot">' +
        '<div><button type="button" class="av-wiz-btn ghost" id="av-wiz-skip-btn">' + escapeHtml(t.skip) + '</button></div>' +
        '<div style="display:flex;gap:8px">' +
        (state.step > 1 ? '<button type="button" class="av-wiz-btn" id="av-wiz-back-btn">' + escapeHtml(t.back) + '</button>' : '') +
        (state.step < 10
          ? '<button type="button" class="av-wiz-btn primary" id="av-wiz-next-btn">' + escapeHtml(t.next) + '</button>'
          : '<button type="button" class="av-wiz-btn primary" id="av-wiz-finish-btn">' + escapeHtml(t.finish) + '</button>') +
        '</div></div>';

      bindEvents();
    }

    function captureStepInputs() {
      const val = (id) => { const el = document.getElementById(id); return el ? el.value : null; };
      if (state.step === 1) {
        const e = val("av-wiz-email"); if (e !== null) state.email = e.trim();
        const l = val("av-wiz-lang"); if (l && COPY[l]) state.language = l;
      } else if (state.step === 2) {
        const w = val("av-wiz-ws"); if (w !== null) state.workspaceName = w.trim();
        const m = val("av-wiz-market");
        if (m) {
          state.market = m;
          const found = CENTRAL_ASIA_MARKETS.find((x) => x.code === m);
          if (found) state.currency = found.currency;
        }
      } else if (state.step === 4) {
        state.brandName = (val("av-wiz-brand") || "").trim();
        state.tagline = (val("av-wiz-tagline") || "").trim();
        state.brandVoice = (val("av-wiz-voice") || "").trim();
        state.brandDescription = (val("av-wiz-desc") || "").trim();
      } else if (state.step === 6) {
        state.colors = {
          primary: val("av-wiz-c1") || state.colors.primary,
          secondary: val("av-wiz-c2") || state.colors.secondary,
          accent: val("av-wiz-c3") || state.colors.accent
        };
      } else if (state.step === 7) {
        state.audienceAge = (val("av-wiz-age") || "").trim();
        state.audienceRegion = (val("av-wiz-region") || "").trim();
        state.audiencePainPoints = (val("av-wiz-pain") || "").trim();
      }
    }

    function bindEvents() {
      const closeBtn = document.getElementById("av-wiz-close-btn");
      const skipBtn = document.getElementById("av-wiz-skip-btn");
      const backBtn = document.getElementById("av-wiz-back-btn");
      const nextBtn = document.getElementById("av-wiz-next-btn");
      const finishBtn = document.getElementById("av-wiz-finish-btn");
      const langSel = document.getElementById("av-wiz-lang");
      const logoInput = document.getElementById("av-wiz-logo");

      if (closeBtn) closeBtn.onclick = () => { backdrop.hidden = true; };
      if (skipBtn) skipBtn.onclick = () => { skipWizard(window.localStorage); backdrop.hidden = true; };
      if (langSel) langSel.onchange = () => { state.language = langSel.value; saveDraft(); render(); };
      if (logoInput) {
        logoInput.onchange = () => {
          const f = logoInput.files && logoInput.files[0];
          const res = validateLogoFile(f);
          if (!res.valid) { errorText = res.error; render(); return; }
          errorText = "";
          state.logoMeta = res.meta || null;
          saveDraft();
          render();
        };
      }

      document.querySelectorAll("[data-industry]").forEach((btn) => {
        btn.onclick = () => { state.industry = btn.getAttribute("data-industry"); saveDraft(); render(); };
      });
      document.querySelectorAll("[data-channel]").forEach((btn) => {
        btn.onclick = () => {
          const c = btn.getAttribute("data-channel");
          const idx = state.connectedChannels.indexOf(c);
          if (idx >= 0) state.connectedChannels.splice(idx, 1); else state.connectedChannels.push(c);
          saveDraft();
          render();
        };
      });
      document.querySelectorAll("[data-objective]").forEach((btn) => {
        btn.onclick = () => {
          const o = btn.getAttribute("data-objective");
          const idx = state.objectives.indexOf(o);
          if (idx >= 0) state.objectives.splice(idx, 1); else state.objectives.push(o);
          saveDraft();
          render();
        };
      });

      if (backBtn) backBtn.onclick = () => { captureStepInputs(); errorText = ""; state = prevStep(state); saveDraft(); render(); };
      if (nextBtn) nextBtn.onclick = () => {
        captureStepInputs();
        const res = nextStep(state);
        if (!res.ok) { errorText = res.error; render(); return; }
        errorText = "";
        state = res.state;
        saveDraft();
        render();
      };
      if (finishBtn) finishBtn.onclick = () => {
        const done = finishWizard(state, window.localStorage);
        statusText = "Saved!";
        const promptInput = document.getElementById("av-agent-instruction");
        if (promptInput && done.strategy && done.strategy.recommended_agent_prompt) {
          promptInput.value = done.strategy.recommended_agent_prompt;
        }
        backdrop.hidden = true;
      };
    }

    return {
      open: function (startStep) {
        if (startStep && startStep >= 1 && startStep <= 10) state.step = startStep;
        errorText = "";
        statusText = "";
        backdrop.hidden = false;
        render();
      },
      close: function () { backdrop.hidden = true; },
      getState: function () { return Object.assign({}, state); }
    };
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", function () {
      const api = mountBrowserWizard();
      if (!api) return;
      window.AivantaOnboardingWizard.open = api.open;
      window.AivantaOnboardingWizard.close = api.close;
      window.AivantaOnboardingWizard.getState = api.getState;
      document.querySelectorAll("[data-open-onboarding-wizard]").forEach(function (btn) {
        btn.addEventListener("click", function () { api.open(1); });
      });
    });
  }

  return {
    STORAGE_KEYS,
    CENTRAL_ASIA_MARKETS,
    INDUSTRIES,
    OBJECTIVES,
    COPY,
    createDefaultState,
    validateLogoFile,
    validateStep,
    generateInitialStrategy,
    nextStep,
    prevStep,
    skipWizard,
    finishWizard
  };
});
