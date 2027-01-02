/* AIVANTA 9-Step Interactive First-Login Onboarding Tutorial */
(() => {
  "use strict";
  if (window.AIVANTA_ONBOARDING) return;

  const STORAGE_PREFIX = "aivanta_onboarding_v1:";
  const NEW_SIGNUP_KEY = "aivanta_new_signup_uid";
  const TOTAL_STEPS = 9;

  const COPY = {
    uz: {
      stepOf: (n, t) => n + " / " + t,
      back: "Orqaga",
      next: "Keyingisi",
      skip: "O‘tkazib yuborish",
      finish: "AIVANTA’dan foydalanishni boshlash",
      close: "Yopish",
      steps: [
        {
          id: "welcome",
          icon: "rocket",
          title: "AIVANTA’ga xush kelibsiz!",
          body: "AIVANTA — ijtimoiy tarmoqlaringizni bitta joydan boshqarish uchun sodda va qulay ilova. Post yaratish, rejalashtirish va natijalarni kuzatish endi bir necha daqiqa oladi."
        },
        {
          id: "home",
          icon: "home",
          title: "Bosh sahifa — kundalik markazingiz",
          body: "Bu yerda bugungi vazifalaringiz, ulangan sahifalar holati va keyingi foydali qadamlar bir qarashda ko‘rinadi."
        },
        {
          id: "brand",
          icon: "palette",
          title: "Brendingizni tasvirlang",
          body: "Birinchi qadam: brendingiz haqidagi 5 ta qisqa savolga javob bering. AI matnlarni shu javoblarga qarab yozadi."
        },
        {
          id: "ai",
          icon: "sparkles",
          title: "Birinchi AI post",
          body: "Ikkinchi qadam: maqsad va tarmoqni tanlang, AI matn va xeshteglarni yozib beradi. Bepul tarifda oyiga 10 ta AI matn bor."
        },
        {
          id: "create",
          icon: "plus",
          title: "Tahrirlash va media",
          body: "Matnni o‘zgartiring, rasm yoki video qo‘shing. Tanlangan tarmoqqa mos o‘lcham oldindan belgilanadi."
        },
        {
          id: "social",
          icon: "link",
          title: "Ijtimoiy tarmoqni ulash",
          body: "Uchinchi qadam: post chiqadigan akkauntni ulang. Ulanadigan tarmoqlar Ulanishlar sahifasida ko‘rinadi."
        },
        {
          id: "schedule",
          icon: "calendar",
          title: "Rejalashtirish yoki nashr",
          body: "To‘rtinchi qadam: postni tasdiqlab, vaqtini tanlang yoki darhol nashr qiling. Nashr Growth tarifidan boshlanadi."
        },
        {
          id: "results",
          icon: "chart",
          title: "Natijalar",
          body: "Oxirgi qadam: birinchi nashrdan keyin ko‘rishlar va faollikni shu yerda kuzatasiz."
        },
        {
          id: "finish",
          icon: "checkCircle",
          title: "Endi boshlaymiz",
          body: "Birinchi qadam brend haqidagi 5 ta savol. Bu qo‘llanmani Bosh sahifa yoki Sozlamalardan istalgan vaqtda qayta ochishingiz mumkin."
        }
      ]
    },
    ru: {
      stepOf: (n, t) => n + " / " + t,
      back: "Назад",
      next: "Далее",
      skip: "Пропустить",
      finish: "Начать работу с AIVANTA",
      close: "Закрыть",
      steps: [
        {
          id: "welcome",
          icon: "rocket",
          title: "Добро пожаловать в AIVANTA!",
          body: "AIVANTA помогает просто и быстро управлять вашими соцсетями из одного окна: создавать посты, планировать выход и следить за результатами."
        },
        {
          id: "home",
          icon: "home",
          title: "Главная — обзор дня",
          body: "Здесь собраны ваши текущие задачи, статус подключённых страниц и простые следующие шаги для быстрого старта."
        },
        {
          id: "brand",
          icon: "palette",
          title: "Опишите свой бренд",
          body: "Первый шаг: ответьте на 5 коротких вопросов о бренде. AI пишет тексты по этим ответам."
        },
        {
          id: "ai",
          icon: "sparkles",
          title: "Первый AI-пост",
          body: "Второй шаг: выберите цель и соцсеть, AI напишет текст и хэштеги. В бесплатном тарифе 10 AI-текстов в месяц."
        },
        {
          id: "create",
          icon: "plus",
          title: "Правки и медиа",
          body: "Измените текст, добавьте изображение или видео. Размер под выбранную соцсеть уже будет выбран."
        },
        {
          id: "social",
          icon: "link",
          title: "Подключение соцсети",
          body: "Третий шаг: подключите аккаунт, где должен выйти пост. Доступные соцсети видны на странице «Подключения»."
        },
        {
          id: "schedule",
          icon: "calendar",
          title: "Расписание или публикация",
          body: "Четвёртый шаг: одобрите пост и выберите время или опубликуйте сразу. Публикация доступна с тарифа Growth."
        },
        {
          id: "results",
          icon: "chart",
          title: "Результаты",
          body: "Последний шаг: после первой публикации здесь видны просмотры и активность."
        },
        {
          id: "finish",
          icon: "checkCircle",
          title: "Начнём",
          body: "Первый шаг — 5 вопросов о бренде. Это руководство всегда можно открыть снова на Главной или в Настройках."
        }
      ]
    },
    en: {
      stepOf: (n, t) => n + " / " + t,
      back: "Back",
      next: "Next",
      skip: "Skip",
      finish: "Start using AIVANTA",
      close: "Close",
      steps: [
        {
          id: "welcome",
          icon: "rocket",
          title: "Welcome to AIVANTA!",
          body: "AIVANTA makes managing your social media simple and fast. Create posts, schedule ahead, and track your results from one clean workspace."
        },
        {
          id: "home",
          icon: "home",
          title: "Home — your daily overview",
          body: "See today’s work, connected accounts, and clear next steps at a glance so you always know what to do next."
        },
        {
          id: "brand",
          icon: "palette",
          title: "Describe your brand",
          body: "Step one: answer 5 short questions about your brand. AI writes the texts from these answers."
        },
        {
          id: "ai",
          icon: "sparkles",
          title: "Your first AI post",
          body: "Step two: choose a goal and a network, and AI writes the text and hashtags. The Free plan has 10 AI texts a month."
        },
        {
          id: "create",
          icon: "plus",
          title: "Edit and media",
          body: "Change the text, add an image or a video. The size for the chosen network is already selected."
        },
        {
          id: "social",
          icon: "link",
          title: "Connect a social network",
          body: "Step three: connect the account where the post should appear. The Connections page shows which networks are open."
        },
        {
          id: "schedule",
          icon: "calendar",
          title: "Schedule or publish",
          body: "Step four: approve the post and choose the time, or publish it at once. Publishing starts with the Growth plan."
        },
        {
          id: "results",
          icon: "chart",
          title: "Results",
          body: "Last step: after the first publication you see views and engagement here."
        },
        {
          id: "finish",
          icon: "checkCircle",
          title: "Let’s start",
          body: "The first step is 5 questions about your brand. You can open this guide again from Home or Settings at any time."
        }
      ]
    }
  };

  // Real UI selectors to spotlight for each step (falls back to centered modal if not visible)
  const STEP_TARGETS = [
    null, // 1. Welcome (centered)
    ["#av-getting-started", '[data-workspace-tab="overview"]', ".av-overview-kpis"], // 2. Home
    ['[data-gs-step="brand"]', "#av-getting-started"], // 3. Brand
    ['[data-gs-step="create"]', '#marketing-quick-actions .primary-action'], // 4. First AI post
    ['[data-workspace-tab="content"]', '#marketing-quick-actions .primary-action'], // 5. Edit and media
    ['[data-workspace-tab="social"]', 'a[href="/marketing-connections.html"]'], // 6. Social network
    ['[data-workspace-tab="calendar"]', '#calendar', 'a[href="/marketing-studio.html#calendar"]'], // 7. Schedule or publish
    ['[data-workspace-tab="analytics"]', 'a[href="/marketing-studio.html#analytics"]'], // 8. Results
    null // 9. Finish (centered)
  ];

  let activeUser = null;
  let activeDb = null;
  let currentStep = 0;
  let isOpen = false;
  let backdropEl = null;
  let spotlightEl = null;
  let cardEl = null;
  let lastFocus = null;

  function getLang() {
    const raw = window.AIVANTA_I18N?.getLanguage?.() || document.documentElement.lang || "uz";
    const code = String(raw).toLowerCase().slice(0, 2);
    return COPY[code] ? code : "uz";
  }

  function storageKey(userId) {
    return STORAGE_PREFIX + (userId || "anon");
  }

  function readLocalState(userId) {
    try {
      const raw = localStorage.getItem(storageKey(userId));
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function writeLocalState(userId, state) {
    try {
      localStorage.setItem(storageKey(userId), JSON.stringify(state));
    } catch (_) {}
  }

  function readUserMetaState(user) {
    const meta = user?.user_metadata?.aivanta_onboarding_v1;
    return meta && typeof meta === "object" ? meta : null;
  }

  function getMergedState(user) {
    const uid = user?.id || "anon";
    const meta = readUserMetaState(user);
    const local = readLocalState(uid);
    if (meta && (meta.status === "completed" || meta.status === "skipped")) return meta;
    if (local && (local.status === "completed" || local.status === "skipped")) return local;
    return local || meta || null;
  }

  function persistState(status, step) {
    const uid = activeUser?.id || "anon";
    const state = { status, step, version: 1, updatedAt: new Date().toISOString() };
    writeLocalState(uid, state);
    if (status === "completed" || status === "skipped") {
      try { localStorage.removeItem(NEW_SIGNUP_KEY); } catch (_) {}
    }
    if (activeDb?.auth?.updateUser && activeUser?.id) {
      Promise.resolve(activeDb.auth.updateUser({ data: { aivanta_onboarding_v1: state } })).catch(() => {});
    }
    return state;
  }

  function markNewSignup(userId) {
    try {
      localStorage.setItem(NEW_SIGNUP_KEY, String(userId || "pending"));
    } catch (_) {}
  }

  function isMarkedNewSignup(userId) {
    try {
      const marked = localStorage.getItem(NEW_SIGNUP_KEY);
      return Boolean(marked && (marked === "pending" || marked === String(userId)));
    } catch (_) {
      return false;
    }
  }

  function shouldAutoOpen({ user, accounts = [], posts = [] } = {}) {
    if (!user) return false;
    const params = new URLSearchParams(location.search);
    if (params.get("tutorial") === "1") return true;

    const saved = getMergedState(user);
    if (saved && (saved.status === "completed" || saved.status === "skipped")) return false;
    if (saved && saved.status === "in_progress") return true;

    if (isMarkedNewSignup(user.id)) return true;

    // Newly created account (within 24h) with no existing posts/accounts yet
    const createdMs = user.created_at ? Date.parse(user.created_at) : NaN;
    const isFreshAccount = Number.isFinite(createdMs) && (Date.now() - createdMs) < 24 * 60 * 60 * 1000;
    const hasExistingData = (accounts?.length || 0) > 0 || (posts?.length || 0) > 0;
    return isFreshAccount && !hasExistingData;
  }

  function isVisible(el) {
    if (!el) return false;
    if (el.closest && el.closest(".av-workspace-nav") && window.innerWidth <= 760) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    if (vw > 0 && (rect.right <= 4 || rect.left >= vw - 4)) return false;
    return true;
  }

  function findTarget(stepIndex) {
    const selectors = STEP_TARGETS[stepIndex];
    if (!selectors) return null;
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (isVisible(el)) return el;
    }
    return null;
  }

  function iconHtml(name) {
    if (window.AIVANTA_ICONS?.svg) return window.AIVANTA_ICONS.svg(name, { size: 16 });
    return "";
  }

  function ensureDom() {
    if (cardEl) return;
    backdropEl = document.createElement("div");
    backdropEl.className = "avo-backdrop";
    backdropEl.id = "avo-backdrop";

    spotlightEl = document.createElement("div");
    spotlightEl.className = "avo-spotlight";
    spotlightEl.id = "avo-spotlight";
    spotlightEl.setAttribute("aria-hidden", "true");

    cardEl = document.createElement("div");
    cardEl.className = "avo-card";
    cardEl.id = "avo-tutorial-card";
    cardEl.setAttribute("role", "dialog");
    cardEl.setAttribute("aria-modal", "true");
    cardEl.setAttribute("aria-labelledby", "avo-title");
    cardEl.setAttribute("data-no-translate", "");
    cardEl.tabIndex = -1;

    document.body.append(backdropEl, spotlightEl, cardEl);

    cardEl.addEventListener("click", event => {
      const btn = event.target.closest("[data-avo-action]");
      if (!btn) return;
      const action = btn.dataset.avoAction;
      if (action === "next") next();
      else if (action === "back") back();
      else if (action === "skip") skip();
      else if (action === "finish") finish();
    });

    backdropEl.addEventListener("click", () => skip());
  }

  function positionCard(target) {
    if (!cardEl || !spotlightEl || !backdropEl) return;
    if (!target || !isVisible(target)) {
      backdropEl.classList.remove("has-spotlight");
      spotlightEl.classList.remove("is-visible");
      cardEl.classList.add("is-centered");
      cardEl.style.top = "";
      cardEl.style.left = "";
      return;
    }

    const rect = target.getBoundingClientRect();
    const pad = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const topPos = Math.max(4, Math.min(vh - 12, rect.top - pad));
    const leftPos = Math.max(4, Math.min(vw - 12, rect.left - pad));
    const maxW = Math.max(8, vw - leftPos - 4);
    const maxH = Math.max(8, vh - topPos - 4);

    backdropEl.classList.add("has-spotlight");
    spotlightEl.style.top = Math.round(topPos) + "px";
    spotlightEl.style.left = Math.round(leftPos) + "px";
    spotlightEl.style.width = Math.round(Math.min(maxW, rect.width + pad * 2)) + "px";
    spotlightEl.style.height = Math.round(Math.min(maxH, rect.height + pad * 2)) + "px";
    spotlightEl.classList.add("is-visible");

    cardEl.classList.remove("is-centered");
    if (vw <= 640) {
      cardEl.style.top = "";
      cardEl.style.left = "";
      return;
    }

    const cardRect = cardEl.getBoundingClientRect();
    const cardW = cardRect.width || 400;
    const cardH = cardRect.height || 260;
    const gap = 16;

    let top = rect.bottom + gap;
    let left = rect.left;

    // If not enough room below, try above; else place to the right or center
    if (top + cardH > vh - 14) {
      if (rect.top - gap - cardH >= 14) {
        top = rect.top - gap - cardH;
      } else if (rect.right + gap + cardW <= vw - 14) {
        top = Math.max(14, Math.min(vh - cardH - 14, rect.top));
        left = rect.right + gap;
      } else {
        top = Math.max(14, (vh - cardH) / 2);
        left = Math.max(14, (vw - cardW) / 2);
      }
    }

    left = Math.max(14, Math.min(vw - cardW - 14, left));
    top = Math.max(14, Math.min(vh - cardH - 14, top));

    cardEl.style.top = Math.round(top) + "px";
    cardEl.style.left = Math.round(left) + "px";
  }

  function render() {
    if (!isOpen || !cardEl) return;
    const t = COPY[getLang()];
    const step = t.steps[currentStep] || t.steps[0];
    const pct = Math.round(((currentStep + 1) / TOTAL_STEPS) * 100);
    const isFirst = currentStep === 0;
    const isLast = currentStep === TOTAL_STEPS - 1;

    const dots = Array.from({ length: TOTAL_STEPS }, (_, idx) => {
      const cls = idx < currentStep ? "is-done" : idx === currentStep ? "is-active" : "";
      return '<span class="avo-dot ' + cls + '"></span>';
    }).join("");

    cardEl.innerHTML =
      '<div class="avo-top">' +
        '<span class="avo-badge"><span class="avo-badge-icon" aria-hidden="true">' + iconHtml(step.icon) + '</span><span>' + t.stepOf(currentStep + 1, TOTAL_STEPS) + '</span></span>' +
        '<button type="button" class="avo-close" data-avo-action="skip" aria-label="' + t.close + '">' + (iconHtml("close") || "×") + '</button>' +
      '</div>' +
      '<div class="avo-progress-track" role="progressbar" aria-valuemin="1" aria-valuemax="' + TOTAL_STEPS + '" aria-valuenow="' + (currentStep + 1) + '"><div class="avo-progress-fill" style="width:' + pct + '%"></div></div>' +
      '<div class="avo-dots" aria-hidden="true">' + dots + '</div>' +
      '<h3 class="avo-title" id="avo-title">' + step.title + '</h3>' +
      '<p class="avo-body">' + step.body + '</p>' +
      '<div class="avo-actions">' +
        (isLast ? '<span></span>' : '<button type="button" class="avo-btn is-ghost" data-avo-action="skip">' + t.skip + '</button>') +
        '<div class="avo-actions-right">' +
          (!isFirst ? '<button type="button" class="avo-btn is-secondary" data-avo-action="back">' + iconHtml("arrowLeft") + '<span>' + t.back + '</span></button>' : '') +
          (isLast
            ? '<button type="button" class="avo-btn is-primary" data-avo-action="finish"><span>' + t.finish + '</span>' + iconHtml("check") + '</button>'
            : '<button type="button" class="avo-btn is-primary" data-avo-action="next"><span>' + t.next + '</span>' + iconHtml("arrowRight") + '</button>') +
        '</div>' +
      '</div>';

    const target = findTarget(currentStep);
    if (target) {
      try { target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" }); } catch (_) {}
      requestAnimationFrame(() => { if (isOpen) positionCard(target); });
      setTimeout(() => { if (isOpen) positionCard(target); }, 160);
      setTimeout(() => { if (isOpen) positionCard(target); }, 420);
    }
    positionCard(target);
  }

  function onKey(event) {
    if (!isOpen) return;
    if (event.key === "Escape") { event.preventDefault(); skip(); }
    else if (event.key === "ArrowRight") { event.preventDefault(); currentStep === TOTAL_STEPS - 1 ? finish() : next(); }
    else if (event.key === "ArrowLeft" && currentStep > 0) { event.preventDefault(); back(); }
  }

  function onResizeOrScroll() {
    if (!isOpen) return;
    positionCard(findTarget(currentStep));
  }

  function open(options = {}) {
    ensureDom();
    if (options.user) activeUser = options.user;
    if (options.db) activeDb = options.db;
    const saved = options.manual ? null : getMergedState(activeUser);
    currentStep = typeof options.step === "number"
      ? Math.max(0, Math.min(TOTAL_STEPS - 1, options.step))
      : (saved?.status === "in_progress" && typeof saved.step === "number" ? Math.max(0, Math.min(TOTAL_STEPS - 1, saved.step)) : 0);

    lastFocus = document.activeElement;
    isOpen = true;
    if (!options.manual) persistState("in_progress", currentStep);

    backdropEl.hidden = false;
    spotlightEl.hidden = false;
    cardEl.hidden = false;

    render();
    requestAnimationFrame(() => {
      backdropEl.classList.add("is-open");
      cardEl.classList.add("is-open");
      cardEl.focus({ preventScroll: true });
    });

    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);
    window.addEventListener("aivanta:languagechange", render);

    // Strip ?tutorial=1 from URL cleanly if present
    try {
      const url = new URL(location.href);
      if (url.searchParams.has("tutorial")) {
        url.searchParams.delete("tutorial");
        history.replaceState(null, "", url.pathname + url.search + url.hash);
      }
    } catch (_) {}
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    backdropEl?.classList.remove("is-open", "has-spotlight");
    spotlightEl?.classList.remove("is-visible");
    cardEl?.classList.remove("is-open");
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", onResizeOrScroll);
    window.removeEventListener("scroll", onResizeOrScroll, true);
    window.removeEventListener("aivanta:languagechange", render);
    setTimeout(() => {
      if (!isOpen) {
        if (backdropEl) backdropEl.hidden = true;
        if (spotlightEl) spotlightEl.hidden = true;
        if (cardEl) cardEl.hidden = true;
      }
    }, 260);
    if (lastFocus?.focus) {
      try { lastFocus.focus({ preventScroll: true }); } catch (_) {}
    }
  }

  function next() {
    if (currentStep < TOTAL_STEPS - 1) {
      currentStep += 1;
      persistState("in_progress", currentStep);
      render();
    } else {
      finish();
    }
  }

  function back() {
    if (currentStep > 0) {
      currentStep -= 1;
      persistState("in_progress", currentStep);
      render();
    }
  }

  function skip() {
    persistState("skipped", currentStep);
    close();
  }

  function finish() {
    persistState("completed", TOTAL_STEPS - 1);
    close();
  }

  function maybeStart({ user, db, accounts = [], posts = [] } = {}) {
    activeUser = user || null;
    activeDb = db || null;
    if (shouldAutoOpen({ user, accounts, posts })) {
      open({ user, db });
      return true;
    }
    return false;
  }

  window.AIVANTA_ONBOARDING = {
    TOTAL_STEPS,
    open,
    close,
    next,
    back,
    skip,
    finish,
    maybeStart,
    shouldAutoOpen,
    markNewSignup,
    getState: user => getMergedState(user || activeUser),
    getCurrentStep: () => currentStep,
    isOpen: () => isOpen
  };
})();
