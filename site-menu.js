/* AIVANTA global burger navigation (single source of truth across all devices & pages).
 * Renders one consistent burger button + accessible slide-over drawer on Desktop, Tablet, and Mobile.
 * Menu structure: WORKFLOW (Create, Edit, Description, Social Networks), ACCOUNT (Profile, AI Usage, Settings),
 * BRAND (Branding), and Logout. Auth-only pages (body[data-avm-mode="auth"]) receive a minimal header. */
(() => {
  "use strict";
  if (window.__AIVANTA_MENU__) return;
  window.__AIVANTA_MENU__ = true;

  const ROWS = [
    ["WORKFLOW", "ISH JARAYONI", "РАБОЧИЙ ПРОЦЕСС"],
    ["AIVANTA AI", "AIVANTA AI", "AIVANTA AI"],
    ["CONTENT", "KONTENT", "КОНТЕНТ"],
    ["Calendar", "Kalendar", "Календарь"],
    ["Dashboard posts and drafts", "Boshqaruv panelidagi postlar va qoralamalar", "Публикации и черновики на панели"],
    ["Dashboard schedule and campaigns", "Boshqaruv panelidagi reja va kampaniyalar", "Расписание и кампании на панели"],
    ["Content Calendar", "Kontent kalendari", "Календарь контента"],
    ["Media Library", "Media kutubxona", "Медиатека"],
    ["Content Management", "Kontent boshqaruvi", "Управление контентом"],
    ["Content Planning", "Kontent rejalashtirish", "Планирование контента"],
    ["ACCOUNT", "AKKAUNT", "АККАУНТ"],
    ["BRAND", "BREND", "БРЕНД"],
    ["Create", "Yaratish", "Создать"],
    ["Edit", "Tahrirlash", "Редактировать"],
    ["Description", "Tavsif", "Описание"],
    ["Social Networks", "Ijtimoiy tarmoqlar", "Социальные сети"],
    ["Profile", "Profil", "Профиль"],
    ["AI Usage", "AI foydalanish", "Использование AI"],
    ["Settings", "Sozlamalar", "Настройки"],
    ["Branding", "Brending", "Брендинг"],
    ["Logout", "Chiqish", "Выйти"],
    ["Dashboard", "Boshqaruv paneli", "Панель управления"],
    ["Main menu", "Asosiy menyu", "Основное меню"],
    ["More", "Qo‘shimcha", "Дополнительно"],
    ["Home", "Bosh sahifa", "Главная"],
    ["Content", "Kontent", "Контент"],
    ["Schedule", "Reja", "План"],
    ["Social accounts", "Ijtimoiy tarmoqlar", "Соцсети"],
    ["Results", "Natijalar", "Результаты"],
    ["AI Assistant", "AI yordamchi", "AI-помощник"],
    ["Brand kit", "Brend uslubi", "Фирменный стиль"],
    ["Brand guide", "Brend rejasi", "Бренд-план"],
    ["Subscription", "Obuna", "Подписка"],
    ["Plans & billing", "Tariflar va to‘lovlar", "Тарифы и оплата"],
    ["Replay tutorial", "Qo‘llanmani qayta ko‘rish", "Повторить обучение"],
    ["Menu", "Menyu", "Меню"],
    ["Close menu", "Menyuni yopish", "Закрыть меню"],
    ["Open menu", "Menyuni ochish", "Открыть меню"],
    ["Site menu", "Sayt menyusi", "Меню сайта"],
    ["Main pages", "Asosiy sahifalar", "Основные страницы"],
    ["Pricing & plans", "Narxlar va tariflar", "Цены и тарифы"],
    ["Workspace", "Ish maydoni", "Рабочее пространство"],
    ["Legal", "Huquqiy", "Правовая информация"],
    ["My account", "Mening akkauntim", "Мой аккаунт"],
    ["My social connections", "Mening ijtimoiy tarmoq ulanishlarim", "Мои подключения соцсетей"],
    ["Signed in as", "Kirgan foydalanuvchi:", "Вы вошли как"],
    ["You are not signed in", "Siz tizimga kirmagansiz", "Вы не вошли в систему"],
    ["Sign in", "Kirish", "Войти"],
    ["Sign out", "Chiqish", "Выйти"],
    ["Create account", "Akkaunt yaratish", "Создать аккаунт"],
    ["Language", "Til", "Язык"],
    ["Marketing Studio", "Marketing Studio", "Marketing Studio"],
    ["Platform overview", "Platforma haqida", "Обзор платформы"],
    ["Brand Strategy", "Brend strategiyasi", "Бренд-стратегия"],
    ["Creative Studio", "Creative Studio", "Creative Studio"],
    ["AI Agents", "AI agentlar", "AI-агенты"],
    ["AIVANTA Social", "AIVANTA Social", "AIVANTA Social"],
    ["FAQ", "Savol-javob", "Вопросы и ответы"],
    ["Modules", "Modullar", "Модули"],
    ["Skip to content", "Asosiy qismga o‘tish", "Перейти к содержимому"],
    ["Your account. Your connections.", "Sizning akkauntingiz. Sizning ulanishlaringiz.", "Ваш аккаунт. Ваши подключения."],
    ["Each AIVANTA user signs in to their own workspace and connects their own social accounts. Other users cannot see your accounts.", "Har bir AIVANTA foydalanuvchisi o‘z ish maydoniga kiradi va o‘z ijtimoiy tarmoq akkauntlarini ulaydi. Boshqa foydalanuvchilar sizning akkauntlaringizni ko‘ra olmaydi.", "Каждый пользователь AIVANTA входит в своё рабочее пространство и подключает свои аккаунты в соцсетях. Другие пользователи не видят ваши аккаунты."],
    ["Open my account", "Akkauntimni ochish", "Открыть мой аккаунт"],
    ["Connect my social accounts", "Ijtimoiy tarmoq akkauntlarimni ulash", "Подключить мои аккаунты"],
    ["Sign in to connect your accounts", "Akkauntlaringizni ulash uchun kiring", "Войдите, чтобы подключить аккаунты"]
  ];

  const HOME_ROWS = [
    ["7-day content plan", "7 kunlik kontent rejasi", "Контент-план на 7 дней"],
    ["Scheduled", "Rejalashtirilgan", "Запланировано"],
    ["Approved by you", "Siz tasdiqlaysiz", "Одобрено вами"],
    ["Review before publishing", "Nashrdan oldin ko‘rib chiqish", "Проверка перед публикацией"],
    ["Strategy, content, creative, scheduling, publishing and performance insights — one intelligent workspace for every business. Let AI handle the busywork while you stay in control.", "Strategiya, kontent, kreativ, rejalashtirish, nashr va natijalar tahlili — har bir biznes uchun yagona aqlli ish maydoni. AI kundalik ishlarni bajarsin, nazorat esa sizda qolsin.", "Стратегия, контент, креатив, планирование, публикации и аналитика — единое интеллектуальное пространство для любого бизнеса. Пусть AI берёт рутину на себя, а контроль остаётся у вас."],
    ["connected modules", "bog‘langan modul", "связанных модулей"],
    ["social platforms supported", "qo‘llab-quvvatlanadigan ijtimoiy tarmoqlar", "поддерживаемых соцсетей"],
    ["languages: Uzbek, Russian, English", "til: o‘zbek, rus, ingliz", "языка: узбекский, русский, английский"],
    ["you approve before publishing", "nashrdan oldin siz tasdiqlaysiz", "вы одобряете перед публикацией"],
    ["Brand identity", "Brend identifikatsiyasi", "Айдентика бренда"],
    ["Brand profile, tone of voice, visual direction and brand book assets kept in one place.", "Brend profili, ovoz ohangi, vizual yo‘nalish va brendbuk materiallari bir joyda.", "Профиль бренда, тон общения, визуальное направление и материалы брендбука в одном месте."],
    ["Open Brand Strategy ↗", "Brand Strategy’ni ochish ↗", "Открыть Brand Strategy ↗"],
    ["Open Brand OS ↗", "Brand OS’ni ochish ↗", "Открыть Brand OS ↗"],
    ["Open Marketing Studio ↗", "Marketing Studio’ni ochish ↗", "Открыть Marketing Studio ↗"],
    ["Plan content ↗", "Kontentni rejalashtirish ↗", "Планировать контент ↗"],
    ["Connect accounts ↗", "Akkauntlarni ulash ↗", "Подключить аккаунты ↗"],
    ["See performance ↗", "Natijalarni ko‘rish ↗", "Смотреть результаты ↗"],
    ["Specialized agents for strategy, content, publishing and reporting that work as one team.", "Strategiya, kontent, nashr va hisobot uchun bitta jamoa bo‘lib ishlaydigan maxsus agentlar.", "Специализированные агенты для стратегии, контента, публикации и отчётов, работающие как одна команда."],
    ["Meet the AI agents ↗", "AI agentlar bilan tanishish ↗", "Познакомиться с AI-агентами ↗"],
    ["Platform overview", "Platforma haqida", "Обзор платформы"],
    ["See how the AIVANTA modules fit together and check platform status.", "AIVANTA modullari qanday birlashishini ko‘ring va platforma holatini tekshiring.", "Посмотрите, как связаны модули AIVANTA, и проверьте состояние платформы."],
    ["View platform overview ↗", "Platforma haqida ko‘rish ↗", "Смотреть обзор платформы ↗"],
    ["INSIDE AIVANTA", "AIVANTA ICHIDA", "ВНУТРИ AIVANTA"],
    ["One workspace, six connected modules.", "Bitta ish maydoni, oltita bog‘langan modul.", "Одно рабочее пространство, шесть связанных модулей."],
    ["Each module does one job well, and they share the same brand, clients and content.", "Har bir modul o‘z vazifasini bajaradi va ular bir xil brend, mijozlar va kontentdan foydalanadi.", "Каждый модуль хорошо выполняет свою задачу, и все они используют один бренд, клиентов и контент."],
    ["Audience research, positioning, campaign ideas and a practical content plan for your brand.", "Auditoriyani o‘rganish, pozitsiyalash, kampaniya g‘oyalari va brendingiz uchun amaliy kontent rejasi.", "Исследование аудитории, позиционирование, идеи кампаний и практичный контент-план для вашего бренда."],
    ["Your brand identity: profile, colors, tone of voice and logo concepts you can review and approve.", "Brend identifikatsiyangiz: profil, ranglar, ovoz ohangi va ko‘rib chiqib tasdiqlashingiz mumkin bo‘lgan logotip g‘oyalari.", "Айдентика вашего бренда: профиль, цвета, тон общения и концепции логотипа, которые можно проверить и одобрить."],
    ["Branded images, campaign visuals, video scripts and storyboards ready for your drafts.", "Brendga mos rasmlar, kampaniya vizuallari, video ssenariylari va storibordlar qoralamalaringiz uchun tayyor.", "Фирменные изображения, визуалы кампаний, сценарии видео и раскадровки для ваших черновиков."],
    ["Drafts, approvals, content calendar, publishing queue and analytics in one dashboard.", "Qoralamalar, tasdiqlash, kontent kalendari, nashr navbati va tahlillar bitta panelda.", "Черновики, одобрения, контент-календарь, очередь публикаций и аналитика на одной панели."],
    ["Sign in, create your workspace and connect the social accounts you want to publish to.", "Tizimga kiring, ish maydoningizni yarating va nashr qilmoqchi bo‘lgan ijtimoiy tarmoq akkauntlarini ulang.", "Войдите, создайте рабочее пространство и подключите соцсети, в которые хотите публиковать."],
    ["Manage the AI agents that research, write, schedule and report for your brand.", "Brendingiz uchun izlanish, yozish, rejalashtirish va hisobot beradigan AI agentlarni boshqaring.", "Управляйте AI-агентами, которые исследуют, пишут, планируют и готовят отчёты для вашего бренда."],
    ["SOCIAL PLATFORMS", "IJTIMOIY TARMOQLAR", "СОЦИАЛЬНЫЕ СЕТИ"],
    ["Publish where your audience is.", "Auditoriyangiz bor joyda nashr qiling.", "Публикуйте там, где ваша аудитория."],
    ["Connect accounts once and manage every destination from a single workspace.", "Akkauntlarni bir marta ulang va barcha yo‘nalishlarni bitta ish maydonidan boshqaring.", "Подключите аккаунты один раз и управляйте всеми площадками из одного пространства."],
    ["WHO IT IS FOR", "KIMLAR UCHUN", "ДЛЯ КОГО"],
    ["Built for teams of every size.", "Har qanday hajmdagi jamoalar uchun.", "Для команд любого размера."],
    ["Solo founders", "Yakka asoschilar", "Основатели-одиночки"],
    ["Run marketing without hiring an agency or switching between many tools.", "Agentlik yollamasdan va ko‘p vositalar orasida almashmasdan marketingni yuriting.", "Ведите маркетинг без агентства и без переключения между множеством инструментов."],
    ["Local businesses", "Mahalliy bizneslar", "Местный бизнес"],
    ["Keep a steady presence on social media with planned, on-brand posts.", "Rejalashtirilgan, brendga mos postlar bilan ijtimoiy tarmoqlarda doimiy faol bo‘ling.", "Поддерживайте постоянное присутствие в соцсетях с плановыми постами в стиле бренда."],
    ["Creators", "Kontent yaratuvchilar", "Авторы контента"],
    ["Turn ideas into scripts, captions and visuals, then schedule them ahead of time.", "G‘oyalarni ssenariy, izoh va vizuallarga aylantiring, so‘ng oldindan rejalashtiring.", "Превращайте идеи в сценарии, подписи и визуалы, а затем планируйте их заранее."],
    ["Marketing agencies", "Marketing agentliklari", "Маркетинговые агентства"],
    ["Manage several clients in one workspace with shared brand context.", "Bir nechta mijozni umumiy brend konteksti bilan bitta ish maydonida boshqaring.", "Ведите нескольких клиентов в одном пространстве с общим контекстом бренда."],
    ["Questions, answered.", "Savollarga javoblar.", "Ответы на вопросы."],
    ["Which languages does AIVANTA support?", "AIVANTA qaysi tillarni qo‘llab-quvvatlaydi?", "Какие языки поддерживает AIVANTA?"],
    ["The interface is available in Uzbek, Russian and English. Use the language switcher in the menu to change it.", "Interfeys o‘zbek, rus va ingliz tillarida mavjud. Uni o‘zgartirish uchun menyudagi til tanlagichdan foydalaning.", "Интерфейс доступен на узбекском, русском и английском языках. Чтобы сменить язык, используйте переключатель в меню."],
    ["Does AI publish without my approval?", "AI mening tasdig‘imsiz nashr qiladimi?", "Публикует ли AI без моего одобрения?"],
    ["You choose the approval mode for each client. When approval is required, drafts wait for your review before they are published.", "Har bir mijoz uchun tasdiqlash rejimini o‘zingiz tanlaysiz. Tasdiqlash talab qilinganda qoralamalar nashrdan oldin sizning ko‘rib chiqishingizni kutadi.", "Вы выбираете режим одобрения для каждого клиента. Если требуется одобрение, черновики ждут вашей проверки перед публикацией."],
    ["Which social platforms can I connect?", "Qaysi ijtimoiy tarmoqlarni ulashim mumkin?", "Какие соцсети я могу подключить?"],
    ["AIVANTA supports Instagram, Facebook, Threads, TikTok, YouTube, X and Telegram. Open Connections to see and manage your accounts.", "AIVANTA Instagram, Facebook, Threads, TikTok, YouTube, X va Telegram’ni qo‘llab-quvvatlaydi. Akkauntlaringizni ko‘rish va boshqarish uchun Ulanishlar sahifasini oching.", "AIVANTA поддерживает Instagram, Facebook, Threads, TikTok, YouTube, X и Telegram. Откройте «Подключения», чтобы увидеть свои аккаунты и управлять ими."],
    ["How do I get started?", "Qanday boshlayman?", "Как начать?"],
    ["Create your workspace on the sign-in page, describe your brand, then start with Brand Strategy.", "Kirish sahifasida ish maydoningizni yarating, brendingizni tasvirlang, so‘ng Brand Strategy’dan boshlang.", "Создайте рабочее пространство на странице входа, опишите бренд и начните с Brand Strategy."],
    ["Where is my data handled?", "Ma’lumotlarim qanday boshqariladi?", "Как обрабатываются мои данные?"],
    ["Read the Privacy Policy and Terms to learn how AIVANTA handles your data.", "AIVANTA ma’lumotlaringizni qanday boshqarishini bilish uchun Maxfiylik siyosati va Shartlarni o‘qing.", "Прочитайте Политику конфиденциальности и Условия, чтобы узнать, как AIVANTA обрабатывает ваши данные."],
    ["Can other users see my social accounts?", "Boshqa foydalanuvchilar mening ijtimoiy tarmoq akkauntlarimni ko‘ra oladimi?", "Могут ли другие пользователи видеть мои аккаунты в соцсетях?"],
    ["No. Each user signs in to their own workspace, and connected accounts belong to that workspace and its clients.", "Yo‘q. Har bir foydalanuvchi o‘z ish maydoniga kiradi va ulangan akkauntlar shu ish maydoni va uning mijozlariga tegishli.", "Нет. Каждый пользователь входит в своё рабочее пространство, а подключённые аккаунты принадлежат этому пространству и его клиентам."]
    ["MARKETING WORKSPACE", "MARKETING ISH MAYDONI", "МАРКЕТИНГОВОЕ ПРОСТРАНСТВО"],
    ["From idea to approved publishing", "G‘oyadan tasdiqlangan nashrgacha", "От идеи до публикации с одобрением"],
    ["Audience · positioning · voice", "Auditoriya · pozitsiyalash · ohang", "Аудитория · позиционирование · тон"],
    ["Images · video · brand assets", "Rasmlar · video · brend materiallari", "Изображения · видео · материалы бренда"],
    ["Drafts · calendar · approvals", "Qoralamalar · kalendar · tasdiqlar", "Черновики · календарь · одобрения"],
    ["Instagram · TikTok · Telegram · X", "Instagram · TikTok · Telegram · X", "Instagram · TikTok · Telegram · X"],
    ["PREVIEW", "NAMUNA", "ПРЕДПРОСМОТР"],
    ["YOU STAY IN CONTROL", "NAZORAT SIZDA", "ВЫ СОХРАНЯЕТЕ КОНТРОЛЬ"],
    ["AI Agents · Admin", "AI agentlar · Admin", "AI-агенты · Администратор"],
    ["Platform overview · Admin", "Platforma haqida · Admin", "Обзор платформы · Администратор"],
    ["Billing preview", "To‘lovlar ko‘rib chiqish", "Предпросмотр платежей"]
  ];

  // Single source of truth for the global burger menu structure.
  const NAV_CONFIG = {
    groups: [
      {
        id: "workflow",
        title: "WORKFLOW",
        items: [
          { num: "AI", key: "ai-chat", href: "/ai-chat.html", label: "AIVANTA AI", icon: "sparkles", matches: ["/ai-chat.html"] },
          { num: "1", key: "create", href: "/workflow.html?step=create", label: "Create", icon: "plus", matches: ["/workflow.html?step=create", "/creative-studio.html"] },
          { num: "2", key: "edit", href: "/workflow.html?step=edit", label: "Edit", icon: "layers", matches: ["/workflow.html?step=edit"] },
          { num: "3", key: "description", href: "/workflow.html?step=description", label: "Description", icon: "sparkles", matches: ["/workflow.html?step=description"] },
          { num: "4", key: "social", href: "/workflow.html?step=social", label: "Social Networks", icon: "link", matches: ["/workflow.html?step=social", "/marketing-connections.html"] }
        ]
      },
      {
        id: "account",
        title: "ACCOUNT",
        items: [
          { num: "5", key: "profile", href: "/profile.html", label: "Profile", icon: "user", matches: ["/profile.html"] },
          { num: "6", key: "ai-usage", href: "/ai-usage.html", label: "AI Usage", icon: "chart", matches: ["/ai-usage.html"] },
          { num: "7", key: "settings", href: "/settings.html", label: "Settings", icon: "settings", matches: ["/settings.html"], children: [
            { href: "/plans.html", label: "Plans & billing", matches: ["/plans.html", "/pricing.html", "/checkout.html"] },
            { href: "/subscription.html", label: "Subscription", matches: ["/subscription.html"] }
          ] }
        ]
      },
      {
        id: "brand",
        title: "BRAND",
        items: [
          { num: "8", key: "branding", href: "/brand-os.html", label: "Branding", icon: "palette", matches: ["/brand-os.html", "/brand-strategy.html"] }
        ]
      },
      {
        id: "content",
        title: "CONTENT",
        items: [
          { key: "dashboard", href: "/marketing-studio.html", label: "Dashboard", icon: "grid", matches: ["/marketing-studio.html"], dashboardSection: "overview" },
          { key: "content-calendar", href: "/content-calendar.html", label: "Calendar", icon: "calendar", matches: ["/content-calendar.html"], children: [
            { href: "/marketing-studio.html#calendar", label: "Dashboard schedule and campaigns", dashboardSection: "calendar" }
          ] },
          { key: "media-library", href: "/media-library.html", label: "Media Library", icon: "layers", matches: ["/media-library.html"] },
          { key: "content-manager", href: "/content-manager.html", label: "Content Management", icon: "layers", matches: ["/content-manager.html"], children: [
            { href: "/marketing-studio.html#content", label: "Dashboard posts and drafts", dashboardSection: "content" }
          ] },
          { key: "content-planner", href: "/content-planner.html", label: "Content Planning", icon: "sparkles", matches: ["/content-planner.html"] },
          { key: "ai-assistant", href: "/marketing-studio.html#agents", label: "AI Assistant", icon: "sparkles", dashboardSection: "agents" },
          { key: "social-accounts", href: "/marketing-studio.html#social", label: "Social accounts", icon: "link", dashboardSection: "social" },
          { key: "results", href: "/marketing-studio.html#analytics", label: "Results", icon: "chart", dashboardSection: "analytics" }
        ]
      }
    ],
    logoutItem: { num: "9", key: "logout", label: "Logout", icon: "logout" }
  };

  window.AIVANTA_NAV_CONFIG = NAV_CONFIG;

  const $ = (sel, root = document) => root.querySelector(sel);
  let toggle, panel, overlay, lastFocus = null, isOpen = false;

  function isAuthOnlyPage() {
    return document.body?.dataset?.avmMode === "auth" || /\/reset-password\.html$/i.test(location.pathname);
  }

  function syncHeaderHeightVar() {
    const h = document.querySelector("header");
    if (!h) return;
    const height = Math.ceil(h.getBoundingClientRect().height);
    if (height > 0) document.documentElement.style.setProperty("--av-header-height", height + "px");
  }
  window.addEventListener("resize", syncHeaderHeightVar, { passive: true });

  function registerStrings() {
    if (window.AIVANTA_I18N?.register) window.AIVANTA_I18N.register(ROWS.concat(HOME_ROWS));
  }

  /* Pages with their own dictionary do not load i18n.js, so the menu translates itself there. */
  const ownText = new WeakMap();
  function translateOwnMenu() {
    if (window.AIVANTA_I18N) return;
    const column = { uz: 1, ru: 2 }[document.documentElement.lang] || 0;
    document.querySelectorAll("#avm-panel, .avm-header-controls, .avm-tools").forEach(root => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!ownText.has(node)) ownText.set(node, node.nodeValue);
        const source = ownText.get(node);
        const row = ROWS.find(item => item[0] === source.trim());
        const next = row ? source.replace(source.trim(), row[column]) : source;
        if (row && node.nodeValue !== next) node.nodeValue = next;
      }
    });
  }

  /* Reads only the session this browser stored for itself. Returns null when signed out. */
  function localSessionUser() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !/^sb-.+-auth-token$/.test(key)) continue;
        let raw = localStorage.getItem(key);
        if (!raw) continue;
        if (raw.startsWith("base64-")) {
          try { raw = atob(raw.slice(7)); } catch (_) { continue; }
        }
        let data;
        try { data = JSON.parse(raw); } catch (_) { continue; }
        const session = data?.currentSession || data;
        const user = session?.user;
        if (!user) continue;
        const expires = Number(session.expires_at || 0);
        if (expires && expires * 1000 < Date.now() - 7 * 864e5) continue;
        return {
          id: typeof user.id === "string" ? user.id : "",
          email: typeof user.email === "string" ? user.email : "",
          accessToken: typeof session.access_token === "string" ? session.access_token : "",
          expiresAt: Number.isFinite(expires) ? expires : null
        };
      }
    } catch (_) {}
    return null;
  }

  function findHeader() {
    return $("body > header") || $("body header") || null;
  }

  function el(tag, attrs = {}, html) {
    const node = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
    if (html != null) node.innerHTML = html;
    return node;
  }

  function esc(value) {
    return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function normalizedRoute() {
    const path = (location.pathname.endsWith("/index.html") ? "/" : location.pathname) || "/";
    const params = new URLSearchParams(location.search);
    if (path.endsWith("/workflow.html")) {
      const step = (params.get("step") || "create").toLowerCase();
      return "/workflow.html?step=" + step;
    }
    return path;
  }

  function isItemActive(item) {
    const route = normalizedRoute();
    const path = (location.pathname.endsWith("/index.html") ? "/" : location.pathname) || "/";
    return (item.matches || [item.href]).some(m => {
      if (m.includes("?")) return route === m;
      return path === m || (m !== "/" && path.endsWith(m));
    });
  }

  function isMenuItemActive(item) {
    if (!item.dashboardSection) return isItemActive(item);
    if (!/^\/marketing-studio(?:\.html)?$/.test(location.pathname)) return false;
    const activeDashboard = window.AIVANTA_WORKSPACE_SHELL?.getActive && document.getElementById("av-workspace-shell")
      ? window.AIVANTA_WORKSPACE_SHELL.getActive() : "overview";
    return activeDashboard === item.dashboardSection;
  }

  function syncActive() {
    if (!panel) return;
    panel.querySelectorAll("a.avm-link[data-nav-key]").forEach(a => {
      const key = a.dataset.navKey;
      let matchItem = null;
      for (const g of NAV_CONFIG.groups) {
        const found = g.items.find(it => it.key === key);
        if (found) { matchItem = found; break; }
      }
      if (matchItem && isMenuItemActive(matchItem)) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    panel.querySelectorAll("a[data-nav-sublink]").forEach(a => {
      const children = NAV_CONFIG.groups.flatMap(g => g.items.flatMap(it => it.children || []));
      const child = children.find(c => c.href === a.getAttribute("href"));
      if (child && isMenuItemActive(child)) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
  }

  function linkItem(item) {
    const li = el("li");
    const a = el("a", { class: "avm-link", href: item.href, "data-nav-key": item.key });
    if (item.dashboardSection) a.setAttribute("data-dashboard-section", item.dashboardSection);
    a.innerHTML =
      (item.num ? '<span class="avm-num" aria-hidden="true">' + esc(item.num) + '</span>' : '') +
      '<span class="avm-ico" data-av-icon="' + esc(item.icon) + '" aria-hidden="true"></span>' +
      '<span class="avm-text">' + esc(item.label) + '</span>' +
      '<span class="avm-arrow" aria-hidden="true">›</span>';
    if (isMenuItemActive(item)) a.setAttribute("aria-current", "page");
    li.appendChild(a);
    if (item.children) {
      const sub = el("ul", { class: "avm-sublist" });
      item.children.forEach(child => {
        const childLi = el("li");
        const link = el("a", { class: "avm-sublink", href: child.href, "data-nav-sublink": "" }, esc(child.label));
        if (child.dashboardSection) link.setAttribute("data-dashboard-section", child.dashboardSection);
        if (isMenuItemActive(child)) link.setAttribute("aria-current", "page");
        childLi.appendChild(link);
        sub.appendChild(childLi);
      });
      li.appendChild(sub);
    }
    return li;
  }

  function buildGroup(group) {
    const wrap = el("div", { class: "avm-group", "data-nav-group": group.id });
    const label = el("span", { class: "avm-label" }, esc(group.title));
    const list = el("ul", { class: "avm-list" });
    group.items.forEach(item => list.appendChild(linkItem(item)));
    wrap.append(label, list);
    return wrap;
  }

  function buildAuthMinimalHeader(header) {
    if (!header) return;
    header.classList.add("avm-header", "avm-header-auth");
    requestAnimationFrame(syncHeaderHeightVar);
    header.querySelectorAll(":scope > nav, :scope > .bar-right, :scope > .actions, :scope > .header-actions").forEach(n => n.classList.add("avm-hidden-nav"));
    const tools = el("div", { class: "avm-tools" });
    tools.innerHTML =
      '<div class="avm-tools-langs" role="group" aria-label="Language">' +
      '<button type="button" class="avm-lang" data-lang="uz" lang="uz" aria-pressed="false">UZ</button>' +
      '<button type="button" class="avm-lang" data-lang="ru" lang="ru" aria-pressed="false">RU</button>' +
      '<button type="button" class="avm-lang" data-lang="en" lang="en" aria-pressed="false">EN</button></div>' +
      '<a class="avm-tool-btn" href="/marketing-studio.html">Sign in</a>';
    tools.querySelectorAll(".avm-lang").forEach(btn => btn.addEventListener("click", () => {
      window.AIVANTA_I18N?.setLanguage(btn.dataset.lang);
      syncLanguage();
    }));
    header.appendChild(tools);
    window.addEventListener("aivanta:languagechange", syncLanguage);
    syncLanguage();
    hideFloatingLanguage();
  }

  function build() {
    const header = findHeader();
    if (isAuthOnlyPage()) {
      buildAuthMinimalHeader(header);
      return;
    }

    toggle = el("button", {
      type: "button",
      class: "avm-toggle",
      "aria-expanded": "false",
      "aria-controls": "avm-panel",
      "aria-label": "Open menu"
    });
    toggle.innerHTML =
      '<span class="avm-icon" aria-hidden="true"><span></span><span></span><span></span></span>' +
      '<span class="avm-toggle-label">Menu</span>';

    const tools = el("div", { class: "avm-tools" });
    tools.innerHTML =
      '<div class="avm-tools-langs" role="group" aria-label="Language">' +
      '<button type="button" class="avm-lang" data-lang="uz" lang="uz" aria-pressed="false">UZ</button>' +
      '<button type="button" class="avm-lang" data-lang="ru" lang="ru" aria-pressed="false">RU</button>' +
      '<button type="button" class="avm-lang" data-lang="en" lang="en" aria-pressed="false">EN</button></div>';
    tools.querySelectorAll(".avm-lang").forEach(btn => btn.addEventListener("click", () => {
      window.AIVANTA_I18N?.setLanguage(btn.dataset.lang);
      syncLanguage();
    }));

    if (header) {
      header.classList.add("avm-header");
      requestAnimationFrame(syncHeaderHeightVar);
      header.querySelectorAll(":scope > nav, :scope > .bar-right, :scope > .actions, :scope > .header-actions").forEach(n => n.classList.add("avm-hidden-nav"));
      const controls = el("div", { class: "avm-header-controls" });
      controls.append(tools, toggle);
      header.appendChild(controls);
    } else {
      toggle.classList.add("avm-floating");
      document.body.appendChild(toggle);
    }

    overlay = el("div", { class: "avm-overlay", "aria-hidden": "true" });
    panel = el("aside", {
      id: "avm-panel",
      class: "avm-panel",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Site menu",
      tabindex: "-1"
    });
    panel.innerHTML =
      '<div class="avm-head">' +
        '<a class="avm-brand" href="/marketing-studio.html">AI<span>VANTA</span></a>' +
        '<button type="button" class="avm-close" aria-label="Close menu">×</button>' +
      '</div>' +
      '<div class="avm-body"></div>' +
      '<div class="avm-foot" id="avm-foot"></div>';

    const body = $(".avm-body", panel);
    NAV_CONFIG.groups.forEach(group => body.appendChild(buildGroup(group)));

    const lang = el("div", { class: "avm-group avm-group-meta" });
    lang.innerHTML =
      '<span class="avm-label">Language</span>' +
      '<div class="avm-langs" role="group" aria-label="Language">' +
      '<button type="button" class="avm-lang" data-lang="uz" lang="uz" aria-pressed="false">O‘zbekcha</button>' +
      '<button type="button" class="avm-lang" data-lang="ru" lang="ru" aria-pressed="false">Русский</button>' +
      '<button type="button" class="avm-lang" data-lang="en" lang="en" aria-pressed="false">English</button></div>';
    body.appendChild(lang);

    const account = el("div", { class: "avm-group avm-group-meta", id: "avm-account-group" });
    account.innerHTML = '<div class="avm-account" id="avm-account"></div>';
    body.appendChild(account);

    const sublinks = el("div", { class: "avm-sublinks" });
    sublinks.innerHTML =
      '<a href="/privacy.html">Privacy</a>' +
      '<span aria-hidden="true">·</span>' +
      '<a href="/terms.html">Terms</a>';
    body.appendChild(sublinks);

    document.body.append(overlay, panel);

    toggle.addEventListener("click", () => (isOpen ? close() : open()));
    $(".avm-close", panel).addEventListener("click", () => close());
    overlay.addEventListener("click", () => close());
    panel.addEventListener("click", event => {
      const a = event.target.closest("a[href]");
      if (!a) return;
      const url = new URL(a.href, location.href);
      const dashboardTarget = a.dataset.dashboardSection || "";
      if (dashboardTarget && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey &&
          url.pathname.replace(/\.html$/, "") === location.pathname.replace(/\.html$/, "") &&
          /^\/marketing-studio(?:\.html)?$/.test(location.pathname) &&
          document.getElementById("av-workspace-shell") && window.AIVANTA_WORKSPACE_SHELL?.show) {
        event.preventDefault();
        close(false);
        history.replaceState(null, "", location.pathname + location.search + (dashboardTarget === "overview" ? "" : url.hash));
        window.AIVANTA_WORKSPACE_SHELL.show(dashboardTarget, { scroll: true });
        syncActive();
        toggle.focus({ preventScroll: true });
        return;
      }
      const sameWorkflow = url.pathname.endsWith("/workflow.html") && location.pathname.endsWith("/workflow.html");
      if (sameWorkflow && window.AIVANTA_WORKFLOW?.goToStep) {
        const targetStep = new URLSearchParams(url.search).get("step") || "create";
        event.preventDefault();
        close(false);
        window.AIVANTA_WORKFLOW.goToStep(targetStep);
        syncActive();
        return;
      }
      const samePageHash = url.pathname === location.pathname && url.hash;
      close(false);
      if (samePageHash) {
        const target = document.getElementById(decodeURIComponent(url.hash.slice(1)));
        if (target) {
          event.preventDefault();
          history.pushState(null, "", url.hash);
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
    });
    panel.querySelectorAll(".avm-lang").forEach(btn => btn.addEventListener("click", () => {
      window.AIVANTA_I18N?.setLanguage(btn.dataset.lang);
      syncLanguage();
    }));
    document.addEventListener("keydown", onKey);
    window.addEventListener("aivanta:languagechange", syncLanguage);
    window.addEventListener("storage", renderAccount);
    window.addEventListener("pageshow", () => { renderAccount(); syncActive(); });
    window.addEventListener("popstate", syncActive);
    renderAccount();
    syncLanguage();
    syncActive();
    hideFloatingLanguage();
  }

  function hideFloatingLanguage() {
    const floater = document.getElementById("aivanta-language-switcher");
    if (floater) floater.classList.add("avm-lang-moved");
  }

  function syncLanguage() {
    const current = window.AIVANTA_I18N?.getLanguage?.() || document.documentElement.lang || "uz";
    document.querySelectorAll(".avm-lang").forEach(btn => btn.setAttribute("aria-pressed", String(btn.dataset.lang === current)));
  }

  function logoutLabel() {
    const lang = window.AIVANTA_I18N?.getLanguage?.() || document.documentElement.lang || "uz";
    return lang === "ru" ? "Выйти" : lang === "en" ? "Logout" : "Chiqish";
  }
  window.addEventListener("aivanta:languagechange", () => {
    document.querySelectorAll("[data-avm-logout-label]").forEach(label => { label.textContent = logoutLabel(); });
  });

  function renderAccount() {
    const box = document.getElementById("avm-account");
    const foot = document.getElementById("avm-foot");
    const user = localSessionUser();
    if (box) {
      if (user) {
        const initial = (user.email || "A").trim().charAt(0).toUpperCase();
        box.innerHTML =
          '<div class="avm-account-state"><span class="avm-avatar" aria-hidden="true">' + esc(initial) + '</span><span><small>Signed in as</small><b class="avm-email" data-no-translate>' + esc(user.email || "AIVANTA") + '</b></span></div>' +
          '<div class="avm-plan-usage" id="avm-plan-usage" aria-live="polite"><small>Plan & monthly usage</small><span>Loading your plan…</span></div>';
        loadPlanUsage(user);
      } else {
        box.innerHTML =
          '<div class="avm-account-state"><span class="avm-avatar" aria-hidden="true">?</span><span>You are not signed in</span></div>';
      }
    }
    if (foot) {
      if (user) {
        foot.innerHTML =
          '<button type="button" class="avm-logout-btn" id="avm-signout">' +
            '<span class="avm-num" aria-hidden="true">9</span>' +
            '<span class="avm-ico" data-av-icon="logout" aria-hidden="true"></span>' +
            '<span data-avm-logout-label data-no-translate>' + esc(logoutLabel()) + '</span>' +
          '</button>';
        document.getElementById("avm-signout")?.addEventListener("click", signOut);
      } else {
        foot.innerHTML =
          '<a class="avm-btn primary avm-foot-signin" href="/marketing-studio.html">Sign in</a>';
      }
    }
    renderHomeAccount(user);
  }

  // Perf: renderAccount() runs on startup, pageshow and storage events. Share one
  // in-flight/recent plan-usage request per access token instead of refetching.
  const PLAN_USAGE_TTL_MS = 30000;
  let planUsageCache = null; // { token, at, promise }
  function fetchPlanUsage(token) {
    const now = Date.now();
    if (planUsageCache && planUsageCache.token === token && now - planUsageCache.at < PLAN_USAGE_TTL_MS) return planUsageCache.promise;
    const promise = fetch("/.netlify/functions/plan-usage-summary", {
      headers: { Authorization: "Bearer " + token }
    }).then(async response => ({ ok: response.ok, payload: await response.json() }));
    const entry = { token, at: now, promise };
    planUsageCache = entry;
    promise.then(r => { if (!r.ok && planUsageCache === entry) planUsageCache = null; }, () => { if (planUsageCache === entry) planUsageCache = null; });
    return promise;
  }

  // Pages that name the current plan take it from the same answer as the menu.
  function showCurrentPlan(workspace) {
    document.querySelectorAll("[data-plan-name]").forEach(el => { el.textContent = String(workspace.plan_id || "—").toUpperCase(); });
    document.querySelectorAll("[data-plan-note]").forEach(el => { el.textContent = workspace.status === "active" || workspace.unlimited ? "Active plan" : workspace.status === "trialing" ? "Trial" : "Plan inactive"; });
  }

  async function loadPlanUsage(user) {
    const box = document.getElementById("avm-plan-usage");
    if (!box || !user?.accessToken) return;
    if (user.expiresAt && user.expiresAt * 1000 <= Date.now()) {
      box.innerHTML = '<small>Plan & monthly usage</small><span>Your session has expired. Sign in again to view live usage.</span><a href="/marketing-studio.html">Sign in ↗</a>';
      return;
    }
    box.innerHTML = '<small>Plan & monthly usage</small><span>Loading your plan…</span>';
    try {
      const { ok, payload } = await fetchPlanUsage(user.accessToken);
      if (!ok) throw new Error(payload.error || "Usage unavailable");
      const workspaces = Array.isArray(payload.workspaces) ? payload.workspaces : [];
      if (!workspaces.length) {
        box.innerHTML = '<small>Plan & monthly usage</small><span>No workspace subscription found.</span><a href="/plans.html">View plans ↗</a>';
        return;
      }
      showCurrentPlan(workspaces[0]);
      box.replaceChildren();
      if (workspaces.length > 1) {
        const select = document.createElement("select");
        select.className = "avm-workspace-select";
        workspaces.forEach((workspace, index) => {
          const option = document.createElement("option");
          option.value = String(index);
          option.textContent = workspace.name;
          select.appendChild(option);
        });
        const content = document.createElement("div");
        content.className = "avm-usage-content";
        box.append(select, content);
        const draw = workspace => {
          content.replaceChildren();
          showCurrentPlan(workspace);
          renderWorkspaceInto(workspace, content);
        };
        select.addEventListener("change", () => draw(workspaces[Number(select.value)]));
        draw(workspaces[0]);
      } else {
        renderWorkspaceInto(workspaces[0], box);
      }
    } catch (_) {
      box.innerHTML = '<small>Plan & monthly usage</small><span>Could not load plan usage.</span><a href="/ai-usage.html">AI Usage ↗</a>';
    }
  }

  function renderWorkspaceInto(workspace, box) {
    const heading = document.createElement("small");
    heading.textContent = workspace.name + " · " + String(workspace.plan_id || "no plan").toUpperCase();
    box.appendChild(heading);
    const status = document.createElement("span");
    status.className = "avm-plan-status";
    status.textContent = workspace.status === "active" ? "Active plan" :
      workspace.status === "trialing" ? "Trial" :
      workspace.unlimited ? "Internal workspace · unlimited" : "Plan inactive";
    box.appendChild(status);
    [["monthly_videos", "AI videos"], ["monthly_images", "AI images"], ["monthly_stories", "Stories"], ["monthly_ai_requests", "AI requests"], ["brands", "Brands"]].forEach(([key, label]) => {
      const used = Number(workspace.used?.[key] || 0);
      const limit = workspace.limits?.[key];
      const unlimited = workspace.unlimited === true;
      const validLimit = limit !== null && limit !== undefined && limit !== "" && Number.isFinite(Number(limit)) && Number(limit) >= 0;
      const row = document.createElement("div");
      row.className = "avm-usage-row";
      const top = document.createElement("div");
      top.className = "avm-usage-top";
      const name = document.createElement("span");
      name.textContent = label;
      const count = document.createElement("b");
      count.textContent = unlimited ? used + " · Unlimited" : validLimit ? used + " / " + Number(limit) : "Limit unavailable";
      top.append(name, count);
      row.appendChild(top);
      if (!unlimited && validLimit) {
        const track = document.createElement("span");
        track.className = "avm-usage-track";
        const fill = document.createElement("span");
        fill.style.width = Math.min(100, limit > 0 ? used / limit * 100 : 0) + "%";
        if (limit > 0 && used >= limit) fill.classList.add("is-full");
        track.appendChild(fill);
        row.appendChild(track);
      }
      box.appendChild(row);
    });
    const footer = document.createElement("div");
    footer.className = "avm-plan-footer";
    const link = document.createElement("a");
    link.href = "/ai-usage.html";
    link.textContent = "AI Usage ↗";
    footer.appendChild(link);
    if (workspace.current_period_end) {
      const end = document.createElement("span");
      const i18n = window.AIVANTA_I18N;
      const date = i18n?.formatDate ? i18n.formatDate(workspace.current_period_end, { time: false }) : new Date(workspace.current_period_end).toLocaleDateString();
      end.textContent = i18n?.t ? i18n.t("Resets {date}", { date }) : "Resets " + date;
      footer.appendChild(end);
    }
    box.appendChild(footer);
  }

  /* Homepage account card: same local-session rule, links only to the user's own workspace pages. */
  function renderHomeAccount(user) {
    const card = document.getElementById("home-account");
    if (!card) return;
    const state = card.querySelector("[data-home-account-state]");
    const actions = card.querySelector("[data-home-account-actions]");
    if (!state || !actions) return;
    if (user) {
      state.innerHTML = '<small>Signed in as</small> <b data-no-translate>' + esc(user.email || "AIVANTA") + "</b>";
      actions.innerHTML = '<a class="btn primary" href="/workflow.html?step=create">Create</a><a class="btn" href="/marketing-studio.html">Open my account</a>';
    } else {
      state.textContent = "You are not signed in";
      actions.innerHTML = '<a class="btn primary" href="/marketing-connections.html">Sign in to connect your accounts</a><a class="btn" href="/marketing-connections.html">Create account</a>';
    }
  }

  async function signOut(event) {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      if (window.supabase?.createClient && window.AIVANTA_SUPABASE_URL && window.AIVANTA_SUPABASE_KEY) {
        const client = window.supabase.createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY);
        await client.auth.signOut();
      }
    } catch (_) {}
    try {
      Object.keys(localStorage).filter(k => /^sb-.+-auth-token/.test(k)).forEach(k => localStorage.removeItem(k));
    } catch (_) {}
    location.assign("/marketing-studio.html");
  }

  function focusables() {
    if (!panel) return [];
    return [...panel.querySelectorAll('a[href],button:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(n => n.offsetParent !== null);
  }

  function open() {
    if (isOpen || !panel) return;
    isOpen = true;
    lastFocus = document.activeElement;
    renderAccount();
    syncLanguage();
    syncActive();
    overlay.classList.add("is-open");
    panel.classList.add("is-open");
    toggle.setAttribute("aria-expanded", "true");
    document.body.classList.add("avm-locked");
    // Retry if rendering or a transition temporarily prevents focusing the drawer.
    // Preserve focus if the user has already moved into the drawer.
    const focusDrawer = attempt => {
      if (!isOpen || panel.contains(document.activeElement)) return;
      ($(".avm-close", panel) || panel).focus({ preventScroll: true });
      if (!panel.contains(document.activeElement)) {
        if (attempt < 5) window.setTimeout(() => focusDrawer(attempt + 1), 100);
        else panel.focus({ preventScroll: true });
      }
    };
    window.setTimeout(() => focusDrawer(0), 60);
  }

  function close(restoreFocus = true) {
    if (!isOpen || !panel) return;
    isOpen = false;
    overlay.classList.remove("is-open");
    panel.classList.remove("is-open");
    toggle.setAttribute("aria-expanded", "false");
    document.body.classList.remove("avm-locked");
    if (restoreFocus) (lastFocus && lastFocus.focus ? lastFocus : toggle).focus({ preventScroll: true });
  }

  function onKey(event) {
    if (!isOpen) return;
    if (event.key === "Escape") { event.preventDefault(); close(); return; }
    if (event.key !== "Tab") return;
    const items = focusables();
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (!panel.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
    else if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  window.AIVANTA_MENU = { open, close, syncActive, renderAccount };

  function start() {
    registerStrings();
    build();
    hideFloatingLanguage();
    window.setTimeout(hideFloatingLanguage, 300);
    new MutationObserver(hideFloatingLanguage).observe(document.body, { childList: true });
    if (!window.AIVANTA_I18N) {
      translateOwnMenu();
      new MutationObserver(translateOwnMenu).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
      const ownPanel = document.getElementById("avm-panel");
      if (ownPanel) new MutationObserver(translateOwnMenu).observe(ownPanel, { childList: true, subtree: true });
    }
  }

  syncHeaderHeightVar(); requestAnimationFrame(syncHeaderHeightVar); setTimeout(syncHeaderHeightVar, 200);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
