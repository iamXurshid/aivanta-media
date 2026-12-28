(() => {
  "use strict";

  const STORAGE_KEY = "aivanta.locale.v1";
  const SUPPORTED = ["uz", "en", "ru"];
  const LABELS = { uz: "O‘zbekcha", en: "English", ru: "Русский" };

  let preferenceClient = null;
  let preferenceUserId = null;
  let preferenceReady = false;
  let preferenceSyncSequence = 0;

  function initializeAccountPreferenceSync() {
    if (preferenceClient) return;
    if (!window.supabase?.createClient || !window.AIVANTA_SUPABASE_URL || !window.AIVANTA_SUPABASE_KEY) {
      window.addEventListener("aivanta:supabase-ready", initializeAccountPreferenceSync, { once: true });
      return;
    }
    try {
      preferenceClient = window.supabase.createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY);
      preferenceClient.auth.getSession().then(({ data, error }) => {
        if (!error) syncAccountPreference(data.session);
      }).catch(() => {});
      preferenceClient.auth.onAuthStateChange((_event, session) => {
        window.setTimeout(() => syncAccountPreference(session), 0);
      });
    } catch (_) {
      preferenceClient = null;
    }
  }

  async function syncAccountPreference(session) {
    const sequence = ++preferenceSyncSequence;
    preferenceReady = false;
    preferenceUserId = session?.user?.id || null;
    if (!preferenceUserId || !preferenceClient) return;
    try {
      const { data, error } = await preferenceClient
        .from("aivanta_user_preferences")
        .select("locale")
        .eq("user_id", preferenceUserId)
        .maybeSingle();
      if (error || sequence !== preferenceSyncSequence || !preferenceUserId) return;
      if (SUPPORTED.includes(data?.locale)) {
        setLanguage(data.locale, { persist: false });
      } else {
        await persistAccountPreference(preferenceUserId);
      }
      if (sequence === preferenceSyncSequence) preferenceReady = true;
    } catch (_) {
      // Keep the local preference working when the account preference service is unavailable.
    }
  }

  async function persistAccountPreference(userId = preferenceUserId) {
    if (!preferenceClient || !userId) return;
    try {
      await preferenceClient.from("aivanta_user_preferences").upsert({
        user_id: userId,
        locale: language,
        updated_at: new Date().toISOString()
      }, { onConflict: "user_id" });
    } catch (_) {
      // Local storage remains the fallback if account sync is unavailable.
    }
  }

  // Add translations here as the product grows. English remains the source language.
  const ROWS = [
    ["AIVANTA — Your AI Marketing Team","AIVANTA — Sizning AI marketing jamoangiz","AIVANTA — Ваша AI-маркетинговая команда"],
    ["Your AI Marketing Team","Sizning AI marketing jamoangiz","Ваша AI-маркетинговая команда"],
    ["The work of a marketing agency. Powered by AI. Accessible to every business.","Marketing agentligi ishi. AI yordamida. Har bir biznes uchun.","Работа маркетингового агентства на базе ИИ — доступная каждому бизнесу."],
    ["Your channels.","Kanallaringiz.","Ваши каналы."],
    ["Your credentials.","Hisob ma’lumotlaringiz.","Ваши учётные данные."],
    ["One post.","Bitta post.","Один пост."],
    ["Every channel.","Barcha kanallarda.","Для всех каналов."],
    ["Know your brand.","Brendingizni biling.","Знайте свой бренд."],
    ["Own your growth.","O‘sishingizni boshqaring.","Управляйте своим ростом."],
    ["Build a brand.","Brend yarating.","Создайте бренд."],
    ["Not just a logo.","Shunchaki logotip emas.","Не просто логотип."],
    ["Make every idea","Har bir g‘oyani","Превратите каждую идею"],
    ["production-ready.","Ishlab chiqarishga tayyor qiling.","в готовый продукт."],
    ["Everything you want to share.","Ulashmoqchi bo‘lgan hamma narsangiz.","Всё, чем вы хотите поделиться."],
    ["All in one place.","Hammasi bir joyda.","Всё в одном месте."],
    ["A home for your ideas, updates, photos and videos — made by you.","G‘oyalaringiz, yangiliklaringiz, suratlaringiz va videolaringiz uchun o‘z makoningiz.","Ваше пространство для идей, обновлений, фото и видео."],
    ["Home","Bosh sahifa","Главная"],
    ["Moments","Lahzalar","Моменты"],
    ["Discover","Kashf etish","Обзор"],
    ["Library","Kutubxona","Библиотека"],
    ["Messages","Xabarlar","Сообщения"],
    ["My profile","Profilim","Мой профиль"],
    ["Creator Studio","Ijodkor studiyasi","Студия автора"],
    ["Marketing Studio","Marketing studiyasi","Маркетинговая студия"],
    ["AI Agents","AI agentlar","AI-агенты"],
    ["Platform overview","Platforma sharhi","Обзор платформы"],
    ["Platform control","Platformani boshqarish","Управление платформой"],
    ["Create","Yaratish","Создать"],
    ["For you","Siz uchun","Для вас"],
    ["For You","Siz uchun","Для вас"],
    ["Following","Kuzatilayotganlar","Подписки"],
    ["Latest","Eng so‘nggi","Новое"],
    ["Nearby","Yaqin atrofda","Рядом"],
    ["Log in","Kirish","Войти"],
    ["Join AIVANTA","AIVANTA'ga qo‘shilish","Присоединиться к AIVANTA"],
    ["Sign in","Kirish","Войти"],
  ["New here? Create an account","Yangi foydalanuvchimisiz? Akkaunt yarating","Впервые здесь? Создайте аккаунт"],
  ["Connect your social accounts in a few simple steps. Sign in with the platform you use — AIVANTA takes care of the secure connection.","Ijtimoiy tarmoq akkauntlaringizni bir necha oddiy qadamda ulang. O‘zingiz foydalanadigan platforma orqali kiring — AIVANTA xavfsiz ulanishni o‘zi ta’minlaydi.","Подключите свои соцсети за пару простых шагов. Войдите через нужную платформу — AIVANTA обеспечит безопасное подключение."],
  ["Home","Bosh sahifa","Главная"],
  ["Content","Kontent","Контент"],
  ["Schedule","Reja","План"],
  ["Create","Yaratish","Создать"],
  ["Social accounts","Ijtimoiy tarmoqlar","Соцсети"],
  ["Results","Natijalar","Результаты"],
  ["AI Assistant","AI yordamchi","AI-помощник"],
  ["Settings","Sozlamalar","Настройки"],
  ["Brand kit","Brend uslubi","Фирменный стиль"],
  ["Brand guide","Brend rejasi","Бренд-план"],
  ["AIVANTA · SOCIAL MEDIA WORKSPACE","AIVANTA · IJTIMOIY TARMOQLAR ISH MAYDONI","AIVANTA · РАБОЧЕЕ ПРОСТРАНСТВО"],
  ["AIVANTA · SOCIAL ACCOUNTS","AIVANTA · IJTIMOIY TARMOQLAR","AIVANTA · СОЦСЕТИ"],
  ["MAIN MENU","ASOSIY MENYU","ОСНОВНОЕ МЕНЮ"],
  ["HOME","BOSH SAHIFA","ГЛАВНАЯ"],
  ["CONTENT","KONTENT","КОНТЕНТ"],
  ["SCHEDULE","REJA","ПЛАН"],
  ["AI ASSISTANT","AI YORDAMCHI","AI-ПОМОЩНИК"],
  ["SOCIAL ACCOUNTS","IJTIMOIY TARMOQLAR","СОЦСЕТИ"],
  ["RESULTS","NATIJALAR","РЕЗУЛЬТАТЫ"],
  ["SETTINGS","SOZLAMALAR","НАСТРОЙКИ"],
  ["QUICK START","TEZ BOSHLASH","БЫСТРЫЙ СТАРТ"],
  ["POST PLANS","POST REJALARI","ПЛАНЫ ПУБЛИКАЦИЙ"],
  ["Today’s overview","Bugungi umumiy holat","Обзор на сегодня"],
  ["Select a brand to see today’s posts, accounts, and next steps.","Bugungi postlar, ulangan akkauntlar va keyingi qadamlarni ko‘rish uchun brendni tanlang.","Выберите бренд, чтобы увидеть сегодняшние посты, аккаунты и следующие шаги."],
  ["Getting started with AIVANTA","AIVANTA bilan boshlash","С чего начать в AIVANTA"],
  ["Complete these 4 simple steps to launch your social media workflow.","Ijtimoiy tarmoqlaringizni ishga tushirish uchun ushbu 4 ta oddiy qadamni bajaring.","Выполните эти 4 простых шага, чтобы запустить работу с соцсетями."],
  ["Connect a social account","Ijtimoiy tarmoqni ulang","Подключите соцсеть"],
  ["Link Instagram, TikTok, Facebook, YouTube, or Telegram.","Instagram, TikTok, Facebook, YouTube yoki Telegram akkauntingizni bog‘lang.","Привяжите Instagram, TikTok, Facebook, YouTube или Telegram."],
  ["Connect","Ulash","Подключить"],
  ["Create your first content","Birinchi kontentingizni yarating","Создайте первый контент"],
  ["Write a post, story, or upload a video for your audience.","Auditoryangiz uchun post, story yozing yoki video yuklang.","Напишите пост, сторис или загрузите видео для вашей аудитории."],
  ["Create post","Post yaratish","Создать пост"],
  ["Set a publish time","Nashr vaqtini belgilang","Задайте время публикации"],
  ["Pick a date and time so AIVANTA publishes automatically.","Sana va vaqtni tanlang — AIVANTA avtomatik joylashtiradi.","Выберите дату и время, и AIVANTA опубликует пост автоматически."],
  ["Open schedule","Rejani ochish","Открыть план"],
  ["Track your results","Natijalaringizni kuzating","Следите за результатами"],
  ["Review views, engagement, and what performs best.","Ko‘rishlar, faollik va eng yaxshi ishlagan postlarni ko‘ring.","Смотрите просмотры, вовлечённость и лучшие публикации."],
  ["View results","Natijalarni ko‘rish","Смотреть результаты"],
  ["All setup steps completed","Barcha boshlang‘ich qadamlar bajarildi","Все стартовые шаги выполнены"],
  ["Show","Ko‘rsatish","Показать"],
  ["Minimize","Yig‘ish","Свернуть"],
  ["Replay tutorial","Qo‘llanmani qayta ko‘rish","Повторить обучение"],
  ["Posts, stories & drafts","Postlar, story’lar va qoralamalar","Посты, сторис и черновики"],
  ["Create new content, review drafts, and manage your publishing queue.","Yangi kontent yarating, qoralamalarni ko‘rib chiqing va nashr navbatini boshqaring.","Создавайте контент, проверяйте черновики и управляйте очередью публикаций."],
  ["Content schedule","Kontent rejasi","План публикаций"],
  ["Plan your upcoming posts by date, status, and platform.","Kelgusi postlaringizni sana, holat va platforma bo‘yicha rejalashtiring.","Планируйте будущие посты по дате, статусу и площадке."],
  ["Your AI helper","Sizning AI yordamchingiz","Ваш AI-помощник"],
  ["Connected platforms","Ulangan platformalar","Подключённые площадки"],
  ["Connect account","Akkaunt ulash","Подключить аккаунт"],
  ["Views & engagement","Ko‘rishlar va faollik","Просмотры и вовлечённость"],
  ["Track how your published posts perform across every connected platform.","Joylashtirilgan postlaringiz har bir platformada qanday natija berayotganini kuzating.","Отслеживайте результаты публикаций на всех подключённых площадках."],
  ["Your workspace","Sizning ish maydoningiz","Ваше рабочее пространство"],
  ["Post plans","Post rejalari","Планы публикаций"],
  ["Group your posts around a launch, promotion, or weekly theme.","Postlaringizni aksiya, yangilik yoki haftalik mavzu bo‘yicha jamlang.","Объединяйте посты по акциям, запускам или темам недели."],
  ["Create plan","Reja yaratish","Создать план"],
  ["Generate with AI","AI bilan yaratish","Создать с AI"],
  ["Get AI ideas","AI g‘oyalarini olish","Получить идеи AI"],
  ["More AI tools","Qo‘shimcha AI vositalar","Дополнительные AI-инструменты"],
  ["Manage social accounts","Ijtimoiy tarmoqlarni boshqarish","Управление соцсетями"],
  ["Your posts & drafts","Postlaringiz va qoralamalar","Ваши посты и черновики"],
  ["Search schedule…","Rejadan qidirish…","Поиск по плану…"],
  ["Posts & drafts","Postlar va qoralamalar","Посты и черновики"],
  ["Active plans","Faol rejalar","Активные планы"],
  ["Total publishes","Jami nashrlar","Всего публикаций"],
  ["NEXT SCHEDULED POST","KEYINGI REJALASHTIRILGAN POST","СЛЕДУЮЩИЙ ПОСТ"],
  ["UPCOMING POSTS","KELGUSI POSTLAR","ПРЕДСТОЯЩИЕ ПОСТЫ"],
  ["No scheduled post yet","Hozircha rejalashtirilgan post yo‘q","Запланированных постов пока нет"],
  ["Schedule a post to see your next publish slot right here.","Keyingi nashr vaqtini bu yerda ko‘rish uchun postni rejalashtiring.","Запланируйте пост, чтобы увидеть время выхода здесь."],
  ["Recent AI activity","So‘nggi AI yordamlari","Последняя активность AI"],
  ["Workspace settings & guide","Ish maydoni sozlamalari va qo‘llanma","Настройки и руководство"],
  ["Manage your brand kit, subscription, or replay the interactive AIVANTA tutorial anytime.","Brend uslubi, obunangizni boshqaring yoki AIVANTA qo‘llanmasini istalgan vaqtda qayta ko‘ring.","Управляйте фирменным стилем, подпиской или повторите интерактивное обучение AIVANTA в любой момент."],
  ["Your results.","Sizning natijalaringiz.","Ваши результаты."],
  ["View your social media performance, views, and engagement inside your workspace Results tab.","Ijtimoiy tarmoqlaringizdagi ko‘rishlar, faollik va natijalarni ish maydoningizdagi Natijalar bo‘limida ko‘ring.","Смотрите просмотры, вовлечённость и статистику в разделе «Результаты» вашего рабочего пространства."],
  ["Upload image or video","Rasm yoki video yuklash","Загрузить фото или видео"],
  ["Upload music","Musiqa yuklash","Загрузить музыку"],
    ["Sign out","Chiqish","Выйти"],
    ["Administrator sign in","Administrator sifatida kirish","Вход администратора"],
    ["Use the authorized AIVANTA Supabase account.","Ruxsat berilgan AIVANTA Supabase akkauntidan foydalaning.","Используйте авторизованную учётную запись AIVANTA Supabase."],
    ["Email","Elektron pochta","Электронная почта"],
    ["Email address","Elektron pochta manzili","Адрес электронной почты"],
    ["Password","Parol","Пароль"],
    ["Name","Ism","Имя"],
    ["At least 8 characters","Kamida 8 ta belgi","Не менее 8 символов"],
    ["Your display name","Ko‘rinadigan ismingiz","Ваше отображаемое имя"],
    ["Create account","Akkaunt yaratish","Создать аккаунт"],
    ["Creating your account…","Akkaunt yaratilmoqda…","Создание аккаунта…"],
    ["Signing you in…","Tizimga kirilmoqda…","Выполняется вход…"],
    ["Account created. Check your email to confirm it, then log in here.","Akkaunt yaratildi. Tasdiqlash uchun emailingizni tekshiring, so‘ng bu yerga kiring.","Аккаунт создан. Подтвердите его по электронной почте, затем войдите здесь."],
    ["Could not authenticate.","Autentifikatsiyadan o‘tib bo‘lmadi.","Не удалось выполнить аутентификацию."],
    ["Workspace","Ish maydoni","Рабочее пространство"],
    ["Client / brand","Mijoz / brend","Клиент / бренд"],
    ["Clients","Mijozlar","Клиенты"],
    ["New client / brand","Yangi mijoz / brend","Новый клиент / бренд"],
    ["New brand","Yangi brend","Новый бренд"],
    ["Add client","Mijoz qo‘shish","Добавить клиента"],
    ["Client created.","Mijoz yaratildi.","Клиент создан."],
    ["Select a client.","Mijozni tanlang.","Выберите клиента."],
    ["No connected accounts for this client yet.","Bu mijoz uchun hali ulangan akkauntlar yo‘q.","Для этого клиента пока нет подключённых аккаунтов."],
    ["Refresh","Yangilash","Обновить"],
    ["Refresh data","Ma’lumotlarni yangilash","Обновить данные"],
    ["Loading…","Yuklanmoqda…","Загрузка…"],
    ["Loading your feed…","Lenta yuklanmoqda…","Загрузка ленты…"],
    ["Loading articles…","Maqolalar yuklanmoqda…","Загрузка статей…"],
    ["Request failed","So‘rov bajarilmadi","Запрос не выполнен"],
    ["Please sign in again.","Iltimos, qayta tizimga kiring.","Пожалуйста, войдите снова."],
    ["Marketing workspace","Marketing ish maydoni","Маркетинговое пространство"],
    ["MARKETING OS · CLIENT CONNECTIONS","MARKETING OS · MIJOZ ULANISHLARI","MARKETING OS · ПОДКЛЮЧЕНИЯ КЛИЕНТОВ"],
    ["MARKETING OS · PUBLISHING ENGINE","MARKETING OS · NASHR QILISH TIZIMI","MARKETING OS · СИСТЕМА ПУБЛИКАЦИИ"],
    ["MARKETING OS · BRAND INTELLIGENCE","MARKETING OS · BREND TAHLILI","MARKETING OS · АНАЛИТИКА БРЕНДА"],
    ["MARKETING OS · BRAND IDENTITY","MARKETING OS · BREND IDENTIKASI","MARKETING OS · ИДЕНТИЧНОСТЬ БРЕНДА"],
    ["CLIENT PORTFOLIO","MIJOZLAR PORTFELI","ПОРТФЕЛЬ КЛИЕНТОВ"],
    ["CONNECTED DESTINATIONS","ULANGAN PLATFORMALAR","ПОДКЛЮЧЁННЫЕ ПЛАТФОРМЫ"],
    ["BRING YOUR OWN TOKEN","O‘Z TOKENINGIZNI ULANG","ПОДКЛЮЧИТЕ СВОЙ ТОКЕН"],
    ["Connect a platform","Platformani ulash","Подключить платформу"],
    ["Connect each client's own social accounts. Credentials are encrypted on the server and are never displayed again after saving.","Har bir mijozning ijtimoiy tarmoq akkauntlarini ulang. Hisob ma’lumotlari serverda shifrlanadi va saqlangandan keyin qayta ko‘rsatilmaydi.","Подключайте социальные аккаунты каждого клиента. Данные шифруются на сервере и не отображаются повторно после сохранения."],
    ["The client obtains its own API token or OAuth credential from the platform's developer portal, then enters it here. Never paste account passwords, recovery codes or 2FA codes.","Mijoz API tokeni yoki OAuth ma’lumotini platformaning dasturchilar portalidan oladi va shu yerga kiritadi. Akkaunt paroli, tiklash kodi yoki 2FA kodini kiritmang.","Клиент получает API-токен или OAuth-данные на портале разработчиков платформы и вводит их здесь. Не вставляйте пароли, коды восстановления или 2FA."],
    ["Account / channel name","Akkaunt / kanal nomi","Название аккаунта / канала"],
    ["Platform account ID or handle","Platforma akkaunti ID yoki username","ID аккаунта или имя пользователя платформы"],
    ["Account URL (optional)","Akkaunt havolasi (ixtiyoriy)","Ссылка на аккаунт (необязательно)"],
    ["Credentials JSON","Hisob ma’lumotlari JSON","Учётные данные JSON"],
    ["Granted scopes (optional)","Berilgan ruxsatlar (ixtiyoriy)","Предоставленные разрешения (необязательно)"],
    ["Require approval before AI agents publish for this client","AI agentlar bu mijoz nomidan nashr qilishidan oldin tasdiq talab qilinsin","Требовать подтверждение перед публикацией AI-агентами для этого клиента"],
    ["Encrypt & connect account ↗","Shifrlash va akkauntni ulash ↗","Зашифровать и подключить аккаунт ↗"],
    ["Encrypting credentials and saving…","Hisob ma’lumotlari shifrlanib saqlanmoqda…","Шифрование и сохранение данных…"],
    ["Credentials must be valid JSON.","Hisob ma’lumotlari to‘g‘ri JSON bo‘lishi kerak.","Учётные данные должны быть корректным JSON."],
    ["Credentials saved securely.","Hisob ma’lumotlari xavfsiz saqlandi.","Учётные данные безопасно сохранены."],
    ["Security:","Xavfsizlik:","Безопасность:"],
    ["Connect each client's own social accounts.","Har bir mijozning ijtimoiy tarmoq akkauntlarini ulang.","Подключайте социальные аккаунты каждого клиента."],
    ["One post. Every channel.","Bitta post. Barcha kanallarda.","Один пост. На всех каналах."],
    ["Create platform-ready content, select the client's connected accounts, submit for approval and schedule distribution from one workspace.","Platformalarga mos kontent yarating, mijozning ulangan akkauntlarini tanlang, tasdiqqa yuboring va tarqatishni bitta ish maydonidan rejalashtiring.","Создавайте контент для платформ, выбирайте подключённые аккаунты клиента, отправляйте на утверждение и планируйте публикации из одного пространства."],
    ["Import an editorial story into this client as a draft. Nothing is published automatically.","Tahririyat maqolasini ushbu mijozga qoralama sifatida import qiling. Hech narsa avtomatik nashr qilinmaydi.","Импортируйте редакционную статью клиенту как черновик. Ничего не публикуется автоматически."],
    ["Refresh stories","Maqolalarni yangilash","Обновить материалы"],
    ["Search published stories","Nashr qilingan maqolalarni qidirish","Поиск опубликованных материалов"],
    ["All categories","Barcha toifalar","Все категории"],
    ["Choose a client to load published stories.","Nashr qilingan maqolalarni yuklash uchun mijozni tanlang.","Выберите клиента, чтобы загрузить опубликованные материалы."],
    ["CONTENT COMPOSER","KONTENT MUHARRIRI","РЕДАКТОР КОНТЕНТА"],
    ["Create a post","Post yaratish","Создать публикацию"],
    ["Post title","Post sarlavhasi","Заголовок публикации"],
    ["Campaign title","Kampaniya sarlavhasi","Название кампании"],
    ["Content type","Kontent turi","Тип контента"],
    ["Post","Post","Публикация"],
    ["Story","Hikoya","История"],
    ["Reel","Reels","Reels"],
    ["Short","Short","Short"],
    ["Video","Video","Видео"],
    ["Carousel","Karusel","Карусель"],
    ["Article","Maqola","Статья"],
    ["Schedule (optional)","Rejalashtirish (ixtiyoriy)","Запланировать (необязательно)"],
    ["Caption / content","Izoh / kontent","Подпись / содержание"],
    ["Write the post copy…","Post matnini yozing…","Напишите текст публикации…"],
    ["Public media URL (optional)","Ochiq media URL (ixtiyoriy)","Публичная ссылка на медиа (необязательно)"],
    ["Media type","Media turi","Тип медиа"],
    ["Image","Rasm","Изображение"],
    ["Photo","Surat","Фото"],
    ["Publishing","Nashr qilish","Публикация"],
    ["Connections","Ulanishlar","Подключения"],
    ["Strategy","Strategiya","Стратегия"],
    ["Brand Strategy","Brend strategiyasi","Стратегия бренда"],
    ["Brand OS","Brend OS","Brand OS"],
    ["Creative Studio","Kreativ studiya","Креативная студия"],
    ["AI Agent Manager","AI agentlar boshqaruvi","Управление AI-агентами"],
    ["Your brand.","Brendingiz.","Ваш бренд."],
    ["Your growth.","O‘sishingiz.","Ваш рост."],
    ["Teach AIVANTA about your business. Your strategist turns the profile into positioning, campaigns and a practical 30-day content calendar.","AIVANTA'ga biznesingiz haqida ma’lumot bering. Strategist profilingiz asosida pozitsiyalash, kampaniyalar va amaliy 30 kunlik kontent rejasini yaratadi.","Расскажите AIVANTA о своём бизнесе. Стратег создаст позиционирование, кампании и практический контент-план на 30 дней."],
    ["BRAND ONBOARDING","BRENDNI SOZLASH","НАСТРОЙКА БРЕНДА"],
    ["Business profile","Biznes profili","Профиль бизнеса"],
    ["Business name","Biznes nomi","Название бизнеса"],
    ["Industry","Soha","Отрасль"],
    ["Website","Veb-sayt","Веб-сайт"],
    ["Location","Joylashuv","Местоположение"],
    ["What does your business do?","Biznesingiz nima bilan shug‘ullanadi?","Чем занимается ваш бизнес?"],
    ["Products / services","Mahsulotlar / xizmatlar","Товары / услуги"],
    ["Target audience","Maqsadli auditoriya","Целевая аудитория"],
    ["Who buys from you?","Sizdan kim xarid qiladi?","Кто у вас покупает?"],
    ["Customer pain points","Mijozlar muammolari","Проблемы клиентов"],
    ["Main competitors","Asosiy raqobatchilar","Основные конкуренты"],
    ["Brand voice","Brend ohangi","Голос бренда"],
    ["Unique value","Noyob qiymat taklifi","Уникальное ценностное предложение"],
    ["Marketing goals","Marketing maqsadlari","Маркетинговые цели"],
    ["Primary channels","Asosiy kanallar","Основные каналы"],
    ["Monthly marketing budget","Oylik marketing budjeti","Ежемесячный маркетинговый бюджет"],
    ["Content language","Kontent tili","Язык контента"],
    ["Restrictions / things to avoid","Cheklovlar / oldini olish kerak bo‘lgan narsalar","Ограничения / чего следует избегать"],
    ["Save brand profile","Brend profilini saqlash","Сохранить профиль бренда"],
    ["AI MARKETING STRATEGIST","AI MARKETING STRATEG","AI-МАРКЕТОЛОГ"],
    ["Your growth blueprint","O‘sish rejangiz","План вашего роста"],
    ["Generate a strategy after saving the brand profile. AIVANTA will create a 30-day plan based on your business, market and budget.","Brend profilini saqlagandan keyin strategiya yarating. AIVANTA biznesingiz, bozoringiz va budjetingiz asosida 30 kunlik reja tuzadi.","После сохранения профиля бренда создайте стратегию. AIVANTA подготовит план на 30 дней с учётом бизнеса, рынка и бюджета."],
    ["Generate 30-day strategy ↗","30 kunlik strategiya yaratish ↗","Создать стратегию на 30 дней ↗"],
    ["No strategy generated yet.","Hali strategiya yaratilmagan.","Стратегия ещё не создана."],
    ["BRAND IDENTITY","BREND IDENTIKASI","ИДЕНТИЧНОСТЬ БРЕНДА"],
    ["Build a brand. Not just a logo.","Brend yarating. Shunchaki logotip emas.","Создайте бренд. Не просто логотип."],
    ["Create a complete identity system: positioning, voice, colors, typography, logo direction, visual language and a brandbook blueprint. Every version is saved to the selected client.","To‘liq identika tizimini yarating: pozitsiyalash, brend ohangi, ranglar, shriftlar, logotip yo‘nalishi, vizual til va brandbook rejasi. Har bir versiya tanlangan mijozga saqlanadi.","Создайте полную систему идентичности: позиционирование, тон, цвета, типографику, направление логотипа, визуальный язык и план брендбука. Каждая версия сохраняется для выбранного клиента."],
    ["IDENTITY GENERATOR","IDENTIKA GENERATORI","ГЕНЕРАТОР ИДЕНТИЧНОСТИ"],
    ["Visual identity studio","Vizual identika studiyasi","Студия визуальной идентичности"],
    ["First complete and save the required business profile in Brand Strategy. Then generate your identity system here.","Avval Brend strategiyasida biznes profilingizni to‘ldirib saqlang. Keyin bu yerda identika tizimini yarating.","Сначала заполните и сохраните профиль бизнеса в разделе «Стратегия бренда». Затем создайте здесь систему идентичности."],
    ["Open Brand Strategy →","Brend strategiyasini ochish →","Открыть стратегию бренда →"],
    ["Generate brand identity ↗","Brend identikasini yaratish ↗","Создать идентичность бренда ↗"],
    ["LATEST VERSION","SO‘NGGI VERSIYA","ПОСЛЕДНЯЯ ВЕРСИЯ"],
    ["BRAND ASSETS","BREND AKTIVLARI","АКТИВЫ БРЕНДА"],
    ["Creative asset briefs","Kreativ material topshiriqlari","Брифы на креативы"],
    ["No identity created yet.","Hali identika yaratilmagan.","Идентичность ещё не создана."],
    ["No asset briefs yet.","Hali kreativ topshiriqlar yo‘q.","Брифов на креативы пока нет."],
    ["Logo concepts are saved as prompts. Open Creative Studio to generate images from those prompts. Downloadable brandbook export is a later milestone.","Logotip g‘oyalari prompt sifatida saqlanadi. Ular asosida rasm yaratish uchun Kreativ studiyani oching. Yuklab olinadigan brandbook keyingi bosqichda qo‘shiladi.","Концепции логотипа сохраняются как промпты. Откройте Креативную студию, чтобы создать изображения. Экспорт брендбука будет добавлен позже."],
    ["MARKETING OS · CREATIVE PRODUCTION","MARKETING OS · KREATIV ISHLAB CHIQARISH","MARKETING OS · СОЗДАНИЕ КРЕАТИВА"],
    ["Generate branded images, campaign creatives and structured video plans. Review every asset before it enters your marketing workflow.","Brend uslubidagi rasmlar, kampaniya kreativlari va tuzilgan video rejalar yarating. Har bir materialni marketing jarayoniga qo‘shishdan oldin tekshiring.","Создавайте брендированные изображения, рекламные креативы и структурированные видеопланы. Проверяйте каждый материал перед добавлением в маркетинговый процесс."],
    ["Generate image","Rasm yaratish","Создать изображение"],
    ["Generate video plan","Video reja yaratish","Создать видеоплан"],
    ["Generate","Yaratish","Создать"],
    ["Save","Saqlash","Сохранить"],
    ["Cancel","Bekor qilish","Отмена"],
    ["Delete","O‘chirish","Удалить"],
    ["Edit","Tahrirlash","Редактировать"],
    ["Approve","Tasdiqlash","Утвердить"],
    ["Reject","Rad etish","Отклонить"],
    ["Retry","Qayta urinish","Повторить"],
    ["Retry delivery","Yetkazishni qayta urinish","Повторить отправку"],
    ["Approve & queue","Tasdiqlash va navbatga qo‘shish","Утвердить и поставить в очередь"],
    ["Cancel queued","Navbatni bekor qilish","Отменить очередь"],
    ["No agents yet.","Hali agentlar yo‘q.","Агентов пока нет."],
    ["Create an agent","Agent yaratish","Создать агента"],
    ["Agent name","Agent nomi","Имя агента"],
    ["Agent key","Agent kaliti","Ключ агента"],
    ["Module","Modul","Модуль"],
    ["Marketing Strategy","Marketing strategiyasi","Маркетинговая стратегия"],
    ["Content Studio","Kontent studiyasi","Контент-студия"],
    ["Creative Production","Kreativ ishlab chiqarish","Создание креатива"],
    ["Publishing & Distribution","Nashr va tarqatish","Публикация и распространение"],
    ["Marketing Analytics","Marketing tahlili","Маркетинговая аналитика"],
    ["Community Management","Hamjamiyat boshqaruvi","Управление сообществом"],
    ["Gemini model","Gemini modeli","Модель Gemini"],
    ["Description","Tavsif","Описание"],
    ["What this agent is responsible for","Bu agent nima uchun javobgar","За что отвечает этот агент"],
    ["System instructions","Tizim ko‘rsatmalari","Системные инструкции"],
    ["Temperature","Harorat","Температура"],
    ["Retries","Qayta urinishlar","Повторные попытки"],
    ["Timeout (seconds)","Kutish vaqti (soniya)","Тайм-аут (секунды)"],
    ["Save agent","Agentni saqlash","Сохранить агента"],
    ["New","Yangi","Новый"],
    ["REGISTRY","REYESTR","РЕЕСТР"],
    ["Your agents","Agentlaringiz","Ваши агенты"],
    ["CONFIGURATION","SOZLAMALAR","КОНФИГУРАЦИЯ"],
    ["AGENT WORKSPACE","AGENT ISH MAYDONI","РАБОЧЕЕ ПРОСТРАНСТВО АГЕНТА"],
    ["Scheduled worker · every 5 minutes","Rejalashtirilgan jarayon · har 5 daqiqada","Планировщик · каждые 5 минут"],
    ["FULL ECOSYSTEM · AUTOMATION","TO‘LIQ EKOTIZIM · AVTOMATLASHTIRISH","ПОЛНАЯ ЭКОСИСТЕМА · АВТОМАТИЗАЦИЯ"],
    ["AI Agent Manager.","AI agentlar boshqaruvi.","Управление AI-агентами."],
    ["Create, configure and run your AIVANTA agents. Tasks are queued and processed by the scheduled Gemini worker.","AIVANTA agentlarini yarating, sozlang va ishga tushiring. Vazifalar navbatga qo‘yilib, rejalashtirilgan Gemini jarayoni tomonidan bajariladi.","Создавайте, настраивайте и запускайте агентов AIVANTA. Задачи ставятся в очередь и обрабатываются планировщиком Gemini."],
    ["FULL ECOSYSTEM · CONTROL CENTER","TO‘LIQ EKOTIZIM · BOSHQARUV MARKAZI","ПОЛНАЯ ЭКОСИСТЕМА · ЦЕНТР УПРАВЛЕНИЯ"],
    ["Platform overview.","Platforma sharhi.","Обзор платформы."],
    ["One place to monitor AIVANTA workspaces, AI agents, runs and content assets.","AIVANTA ish maydonlari, AI agentlari, bajarilishlar va kontent aktivlarini bitta joydan kuzating.","Отслеживайте рабочие пространства AIVANTA, AI-агентов, запуски и контент-активы в одном месте."],
    ["SYSTEM SNAPSHOT","TIZIM HOLATI","СОСТОЯНИЕ СИСТЕМЫ"],
    ["Welcome back","Xush kelibsiz","С возвращением"],
    ["Manage AI agents ↗","AI agentlarni boshqarish ↗","Управлять AI-агентами ↗"],
    ["Workspaces","Ish maydonlari","Рабочие пространства"],
    ["Registered environments","Ro‘yxatdan o‘tgan muhitlar","Зарегистрированные среды"],
    ["AI agents","AI agentlar","AI-агенты"],
    ["Configured agents","Sozlangan agentlar","Настроенные агенты"],
    ["Agent runs","Agent ishga tushirishlari","Запуски агентов"],
    ["Execution records","Bajarilish yozuvlari","Записи выполнений"],
    ["Content assets","Kontent materiallari","Контент-материалы"],
    ["Marketing and media assets","Marketing va media materiallari","Маркетинговые и медиа-материалы"],
    ["AUTOMATION","AVTOMATLASHTIRISH","АВТОМАТИЗАЦИЯ"],
    ["Recent agent runs","So‘nggi agent ishga tushirishlari","Последние запуски агентов"],
    ["ORCHESTRATION","MUVOFIQLASHTIRISH","ОРКЕСТРАЦИЯ"],
    ["Registered agents","Ro‘yxatdan o‘tgan agentlar","Зарегистрированные агенты"],
    ["Environments","Muhitlar","Среды"],
    ["LIVE DATABASE","JONLI MA’LUMOTLAR BAZASI","ЖИВАЯ БАЗА ДАННЫХ"],
    ["Article editor","Maqola muharriri","Редактор статей"],
    ["Video library","Video kutubxonasi","Видеотека"],
    ["Moderation queue","Moderatsiya navbati","Очередь модерации"],
    ["Back to website ↗","Saytga qaytish ↗","Вернуться на сайт ↗"],
    ["Good to see you back.","Qaytganingizdan xursandmiz.","Рады вас снова видеть."],
    ["Manage stories, media and publishing from one workspace.","Maqolalar, media va nashrlarni bitta ish maydonidan boshqaring.","Управляйте материалами, медиа и публикациями из одного рабочего пространства."],
    ["Total articles","Jami maqolalar","Всего статей"],
    ["Published","Nashr qilingan","Опубликовано"],
    ["Drafts","Qoralamalar","Черновики"],
    ["Rendered videos","Tayyorlangan videolar","Созданные видео"],
    ["All editorial records","Barcha tahririyat yozuvlari","Все редакционные записи"],
    ["Live on AIVANTA","AIVANTA'da jonli","Опубликовано в AIVANTA"],
    ["Awaiting publication","Nashrni kutmoqda","Ожидают публикации"],
    ["Ready in video library","Video kutubxonasida tayyor","Готово в видеотеке"],
    ["What would you like to do?","Nima qilmoqchisiz?","Что вы хотите сделать?"],
    ["Create a new story or find an existing article to update.","Yangi maqola yarating yoki yangilash uchun mavjud maqolani toping.","Создайте новую статью или найдите существующую для обновления."],
    ["Write an article ↗","Maqola yozish ↗","Написать статью ↗"],
    ["Browse library","Kutubxonani ko‘rish","Открыть библиотеку"],
    ["CHANNEL STATUS","KANAL HOLATI","СТАТУС КАНАЛА"],
    ["Manage connection ↗","Ulanishni boshqarish ↗","Управлять подключением ↗"],
    ["TRUST & SAFETY","ISHONCH VA XAVFSIZLIK","ДОВЕРИЕ И БЕЗОПАСНОСТЬ"],
    ["Social moderation","Ijtimoiy tarmoq moderatsiyasi","Модерация социальных сетей"],
    ["Review user reports and record moderation outcomes.","Foydalanuvchi shikoyatlarini ko‘rib chiqing va moderatsiya natijalarini qayd eting.","Проверяйте жалобы пользователей и фиксируйте результаты модерации."],
    ["Queue status","Navbat holati","Статус очереди"],
    ["Open","Ochiq","Открыта"],
    ["Reviewing","Ko‘rib chiqilmoqda","На проверке"],
    ["Actioned","Chora ko‘rilgan","Обработана"],
    ["Dismissed","Rad etilgan","Отклонена"],
    ["Date unavailable","Sana mavjud emas","Дата недоступна"],
    ["just now","hozirgina","только что"],
    ["No workspace membership found for this account.","Bu akkaunt uchun ish maydoni a’zoligi topilmadi.","Для этой учётной записи не найдено рабочее пространство."],
    ["Workspace creation completed but membership could not be loaded. Refresh and try again.","Ish maydoni yaratildi, ammo a’zolikni yuklab bo‘lmadi. Yangilab qayta urinib ko‘ring.","Рабочее пространство создано, но членство не удалось загрузить. Обновите страницу и попробуйте снова."],
    ["Could not create your workspace:","Ish maydonini yaratib bo‘lmadi:","Не удалось создать рабочее пространство:"],
    ["New brand / client name","Yangi brend / mijoz nomi","Название нового бренда / клиента"],
    ["Brand profile loaded. Generate your first 30-day strategy.","Brend profili yuklandi. Birinchi 30 kunlik strategiyangizni yarating.","Профиль бренда загружен. Создайте первую стратегию на 30 дней."],
    ["Saved strategy","Saqlangan strategiya","Сохранённая стратегия"],
    ["Version","Versiya","Версия"],
    ["Positioning","Pozitsiyalash","Позиционирование"],
    ["Value proposition","Qiymat taklifi","Ценностное предложение"],
    ["Audience segments","Auditoriya segmentlari","Сегменты аудитории"],
    ["Content pillars","Kontent yo‘nalishlari","Контентные направления"],
    ["Channel strategy","Kanal strategiyasi","Стратегия каналов"],
    ["Campaigns","Kampaniyalar","Кампании"],
    ["30-day content calendar","30 kunlik kontent taqvimi","Контент-календарь на 30 дней"],
    ["KPIs","KPI ko‘rsatkichlari","KPI"],
    ["First week actions","Birinchi haftadagi vazifalar","Задачи первой недели"],
    ["Assumptions","Taxminlar","Допущения"],
    ["Brand essence","Brend mohiyati","Суть бренда"],
    ["Mission","Missiya","Миссия"],
    ["Vision","Vazifa","Видение"],
    ["Values & personality","Qadriyatlar va xarakter","Ценности и характер"],
    ["Color palette","Ranglar palitrasi","Цветовая палитра"],
    ["Typography","Tipografika","Типографика"],
    ["Logo system","Logotip tizimi","Система логотипа"],
    ["Voice & visual language","Brend ohangi va vizual tili","Голос бренда и визуальный язык"],
    ["Brandbook outline","Brandbook rejasi","Структура брендбука"],
    ["Rebrand migration plan","Rebrending rejasi","План перехода на новый бренд"],
    ["Accounts","Akkauntlar","Аккаунты"],
    ["Account","Akkaunt","Аккаунт"],
    ["Platform","Platforma","Платформа"],
    ["Status","Holat","Статус"],
    ["Connected","Ulangan","Подключено"],
    ["Connected ·","Ulangan ·","Подключено ·"],
    ["Verify","Tekshirish","Проверить"],
    ["Generating…","Yaratilmoqda…","Создание…"],
    ["Saved.","Saqlandi.","Сохранено."],
    ["Changes saved.","O‘zgarishlar saqlandi.","Изменения сохранены."],
    ["No results found.","Natija topilmadi.","Ничего не найдено."],
    ["Search","Qidirish","Поиск"],
    ["Filter","Filtr","Фильтр"],
    ["All","Barchasi","Все"],
    ["Today","Bugun","Сегодня"],
    ["Yesterday","Kecha","Вчера"],
    ["Tomorrow","Ertaga","Завтра"],
    ["Settings","Sozlamalar","Настройки"],
    ["Language","Til","Язык"],
    ["AIVANTA · Marketing Connections","AIVANTA · Marketing ulanishlari","AIVANTA · Маркетинговые подключения"],
    ["AIVANTA · Marketing Studio","AIVANTA · Marketing studiyasi","AIVANTA · Маркетинговая студия"],
    ["AIVANTA · Brand Strategy","AIVANTA · Brend strategiyasi","AIVANTA · Стратегия бренда"],
    ["AIVANTA · Brand OS","AIVANTA · Brend OS","AIVANTA · Brand OS"],
    ["AIVANTA · Creative Studio","AIVANTA · Kreativ studiya","AIVANTA · Креативная студия"],
    ["AIVANTA · AI Agent Manager","AIVANTA · AI agentlar boshqaruvi","AIVANTA · Управление AI-агентами"],
    ["AIVANTA Platform","AIVANTA platformasi","Платформа AIVANTA"],
    ["AIVANTA — Social","AIVANTA — Ijtimoiy tarmoq","AIVANTA — Социальная сеть"],
    ["Choose language","Tilni tanlang","Выберите язык"],
    ["Uzbek","O‘zbekcha","Узбекский"],
    ["English","Inglizcha","Английский"],
    ["Russian","Ruscha","Русский"],
    ["Loading platform data…","Platforma ma’lumotlari yuklanmoqda…","Загрузка данных платформы…"],

    ["Without agency prices.","Agentlik narxlarisiz.","Без цен агентства."],
    ["Strategy, content, creative, scheduling, publishing and performance insights — one intelligent workspace for every business.","Strategiya, kontent, kreativ, rejalashtirish, nashr va natijalar tahlili — har bir biznes uchun yagona aqlli ish maydoni.","Стратегия, контент, креатив, планирование, публикации и аналитика — единое интеллектуальное пространство для любого бизнеса."],
    ["Let AI handle the busywork while you stay in control.","Mayda takroriy ishlarni AI bajarsin, nazorat esa sizda qolsin.","Поручите рутину ИИ, сохранив контроль за собой."],
    ["Start your brand strategy ↗","Brend strategiyasini boshlash ↗","Начать стратегию бренда ↗"],
    ["Explore the platform","Platformani o‘rganish","Изучить платформу"],
    ["Built for solo founders, local businesses, creators and marketing agencies.","Yakka asoschilar, mahalliy bizneslar, ijodkorlar va marketing agentliklari uchun.","Для основателей, местного бизнеса, авторов и маркетинговых агентств."],
    ["AIVANTA / MARKETING WORKSPACE","AIVANTA / MARKETING ISH MAYDONI","AIVANTA / МАРКЕТИНГОВОЕ ПРОСТРАНСТВО"],
    ["PRODUCT CONCEPT PREVIEW","MAHSULOT KONSEPSIYASI","ПРЕДВАРИТЕЛЬНЫЙ ОБЗОР ПРОДУКТА"],
    ["WORKSPACE","ISH MAYDONI","РАБОЧЕЕ ПРОСТРАНСТВО"],
    ["Overview","Umumiy ko‘rinish","Обзор"],
    ["Social accounts","Ijtimoiy akkauntlar","Социальные аккаунты"],
    ["Analytics","Tahlil","Аналитика"],
    ["Good morning.","Xayrli tong.","Доброе утро."],
    ["Let's grow your brand.","Keling, brendingizni rivojlantiramiz.","Давайте развивать ваш бренд."],
    ["THE WHOLE WORKFLOW.","BUTUN ISH JARAYONI.","ВЕСЬ РАБОЧИЙ ПРОЦЕСС."],
    ["Everything your marketing needs.","Marketingingiz uchun barcha imkoniyatlar.","Всё необходимое для вашего маркетинга."],
    ["Replace disconnected tools and repetitive agency tasks with one AI-powered workflow.","Tarqoq vositalar va agentlikning takroriy vazifalarini yagona AI jarayoni bilan almashtiring.","Замените разрозненные инструменты и рутинные задачи агентства единым процессом на базе ИИ."],
    ["AI marketing strategy","AI marketing strategiyasi","AI-маркетинговая стратегия"],
    ["Brand onboarding, audience research, positioning, campaign plans and weekly content strategies.","Brendni sozlash, auditoriyani o‘rganish, pozitsiyalash, kampaniya rejalari va haftalik kontent strategiyalari.","Настройка бренда, исследование аудитории, позиционирование, планы кампаний и еженедельные контент-стратегии."],
    ["Content studio","Kontent studiyasi","Контент-студия"],
    ["Generate post copy, hooks, Reels scripts, captions, creative briefs and platform-specific variants.","Post matnlari, hooklar, Reels ssenariylari, izohlar, kreativ topshiriqlar va platformaga mos variantlarni yarating.","Создавайте тексты публикаций, хуки, сценарии Reels, подписи, креативные брифы и версии для разных платформ."],
    ["Creative production","Kreativ ishlab chiqarish","Создание креатива"],
    ["Generate branded images and campaign assets, then turn video briefs into timed scripts and storyboards.","Brend uslubidagi rasmlar va kampaniya materiallarini yarating, video topshiriqlarni vaqtli ssenariy va storyboardlarga aylantiring.","Создавайте брендированные изображения и материалы кампаний, превращайте видеобрифы в сценарии и раскадровки с таймингом."],
    ["Open Creative Studio ↗","Kreativ studiyani ochish ↗","Открыть Креативную студию ↗"],
    ["Content calendar","Kontent taqvimi","Контент-календарь"],
    ["Plan, review, approve and schedule content across connected social accounts.","Ulangan ijtimoiy akkauntlarda kontentni rejalashtiring, ko‘rib chiqing, tasdiqlang va vaqtini belgilang.","Планируйте, проверяйте, утверждайте и назначайте публикации в подключённых соцсетях."],
    ["Multi-channel publishing","Ko‘p kanalli nashr","Публикация в нескольких каналах"],
    ["Manage destinations from one place, with separate status and delivery history per channel.","Har bir kanal uchun alohida holat va yetkazish tarixi bilan barcha platformalarni bir joydan boshqaring.","Управляйте площадками из одного места с отдельным статусом и историей доставки для каждого канала."],
    ["Analytics & optimization","Tahlil va optimallashtirish","Аналитика и оптимизация"],
    ["Understand performance, learn what resonates and turn results into the next campaign.","Natijalarni tushuning, auditoriyaga nima yoqishini aniqlang va xulosalarni keyingi kampaniyaga tatbiq eting.","Оценивайте результаты, узнавайте, что интересно аудитории, и используйте выводы в следующей кампании."],
    ["From brief to growth.","Topshiriqdan o‘sishgacha.","От брифа к росту."],
    ["Automatically.","Avtomatik.","Автоматически."],
    ["Your AI team handles the repeatable work.","AI jamoangiz takroriy ishlarni bajaradi.","Ваша AI-команда выполняет повторяющиеся задачи."],
    ["You approve the important decisions.","Muhim qarorlarni siz tasdiqlaysiz.","Важные решения утверждаете вы."],
    ["ONBOARD","SOZLASH","ЗНАКОМСТВО"],
    ["Tell us about your brand","Brendingiz haqida aytib bering","Расскажите о своём бренде"],
    ["Business, audience, offer, tone and goals.","Biznes, auditoriya, taklif, ohang va maqsadlar.","Бизнес, аудитория, предложение, тон и цели."],
    ["PLAN","REJALASHTIRISH","ПЛАНИРОВАНИЕ"],
    ["Build your strategy","Strategiyangizni yarating","Создайте стратегию"],
    ["AI creates campaigns and a practical content plan.","AI kampaniyalar va amaliy kontent rejasini yaratadi.","ИИ создаёт кампании и практический контент-план."],
    ["CREATE","YARATISH","СОЗДАНИЕ"],
    ["Produce and approve","Yarating va tasdiqlang","Создавайте и утверждайте"],
    ["Generate content and review before publishing.","Kontent yarating va nashrdan oldin tekshiring.","Создавайте контент и проверяйте его перед публикацией."],
    ["IMPROVE","YAXSHILASH","УЛУЧШЕНИЕ"],
    ["Publish and learn","Nashr qiling va o‘rganing","Публикуйте и анализируйте"],
    ["Track results and improve the next cycle.","Natijalarni kuzating va keyingi jarayonni yaxshilang.","Отслеживайте результаты и улучшайте следующий цикл."],
    ["Make professional marketing accessible.","Professional marketingni hammaga ochiq qiling.","Сделайте профессиональный маркетинг доступным."],
    ["Your business deserves a full marketing team — not a full agency invoice.","Biznesingiz katta agentlik hisobisiz ham to‘liq marketing jamoasiga loyiq.","Ваш бизнес заслуживает полноценную маркетинговую команду — без огромного счёта агентства."],
    ["Enter AIVANTA ↗","AIVANTA'ga kirish ↗","Войти в AIVANTA ↗"],
    ["AI VANTA","AI VANTA","AI VANTA"],
    ["ONE NETWORK.","YAGONA TARMOQ.","ОДНА СЕТЬ."],
    ["EVERY STORY.","HAR BIR HIKOYA.","КАЖДАЯ ИСТОРИЯ."],
    ["YOUR SPACE, YOUR SIGNAL","SIZNING MAKONINGIZ, SIZNING OVOZINGIZ","ВАШЕ ПРОСТРАНСТВО, ВАШ ГОЛОС"],
    ["A NEW SOCIAL SPACE","YANGI IJTIMOIY MAKON","НОВОЕ СОЦИАЛЬНОЕ ПРОСТРАНСТВО"],
    ["What would you like to share?","Nima ulashmoqchisiz?","Чем хотите поделиться?"],
    ["WHAT'S HAPPENING","NIMALAR BO‘LYAPTI","ЧТО ПРОИСХОДИТ"],
    ["Notifications","Bildirishnomalar","Уведомления"],
    ["Mark all as read","Barchasini o‘qilgan deb belgilash","Отметить всё как прочитанное"],
    ["TRENDING ON AIVANTA","AIVANTA'DA OMMALASHMOQDA","В ТРЕНДЕ AIVANTA"],
    ["Discover what's moving","Nimalar ommalashayotganini ko‘ring","Узнайте, что сейчас популярно"],
    ["Explore ideas, creators and conversations from across the community.","Hamjamiyatdagi g‘oyalar, ijodkorlar va suhbatlarni kashf eting.","Открывайте идеи, авторов и обсуждения сообщества."],
    ["Explore creators ↗","Ijodkorlarni kashf etish ↗","Открыть авторов ↗"],
    ["About","Biz haqimizda","О нас"],
    ["Guidelines","Qoidalar","Правила"],
    ["Privacy","Maxfiylik","Конфиденциальность"],
    ["Share an update","Yangilik ulashish","Поделиться обновлением"],
    ["Make it yours.","O‘z makoningizga aylantiring.","Сделайте это пространство своим."],
    ["MAKE IT YOURS","O‘Z MAKONINGIZGA AYLANТIRING","СДЕЛАЙТЕ ЭТО ПРОСТРАНСТВО СВОИМ"],
    ["What are you sharing?","Nima ulashyapsiz?","Чем делитесь?"],
    ["Text post","Matnli post","Текстовая публикация"],
    ["Photo Moment · Short video","Surat lahzasi · Qisqa video","Фото-момент · Короткое видео"],
    ["Long video","Uzun video","Длинное видео"],
    ["Title","Sarlavha","Заголовок"],
    ["Your story","Hikoyangiz","Ваша история"],
    ["Media file","Media fayl","Медиафайл"],
    ["Images and videos up to 100 MB.","100 MB gacha rasm va videolar.","Изображения и видео до 100 МБ."],
    ["Your media preview appears here","Media ko‘rinishi shu yerda chiqadi","Предпросмотр медиа появится здесь"],
    ["No media selected","Media tanlanmagan","Медиа не выбрано"],
    ["Choose a file to inspect its format and dimensions.","Format va o‘lchamlarini ko‘rish uchun fayl tanlang.","Выберите файл, чтобы проверить формат и размеры."],
    ["Choose cover frame","Muqova kadrini tanlang","Выберите кадр обложки"],
    ["Use this frame as cover","Ushbu kadrni muqova sifatida ishlatish","Использовать этот кадр как обложку"],
    ["Move the slider to choose a frame.","Kadr tanlash uchun slayderni suring.","Переместите ползунок, чтобы выбрать кадр."],
    ["Source URL","Manba URL","URL источника"],
    ["Who can see this?","Buni kim ko‘ra oladi?","Кто может это видеть?"],
    ["Everyone","Hamma","Все"],
    ["Followers","Obunachilar","Подписчики"],
    ["Only me","Faqat men","Только я"],
    ["Publish post","Postni nashr qilish","Опубликовать"],
    ["YOUR AIVANTA IDENTITY","SIZNING AIVANTA PROFILINGIZ","ВАША ИДЕНТИЧНОСТЬ AIVANTA"],
    ["Edit creator profile","Ijodkor profilini tahrirlash","Редактировать профиль автора"],
    ["Display name","Ko‘rinadigan ism","Отображаемое имя"],
    ["Username","Foydalanuvchi nomi","Имя пользователя"],
    ["3–24 lowercase letters, numbers or underscores.","3–24 ta kichik harf, raqam yoki pastki chiziq.","3–24 строчные буквы, цифры или подчёркивания."],
    ["About you","O‘zingiz haqingizda","О себе"],
    ["City or area (optional)","Shahar yoki hudud (ixtiyoriy)","Город или район (необязательно)"],
    ["Show my profile in Nearby discovery.","Profilimni «Yaqin atrofda» bo‘limida ko‘rsatish.","Показывать мой профиль в разделе «Рядом»."],
    ["Only my chosen city is used, never precise GPS.","Faqat tanlangan shahar ishlatiladi, aniq GPS joylashuvi emas.","Используется только выбранный город, точная GPS-геолокация не применяется."],
    ["Save profile","Profilni saqlash","Сохранить профиль"],
    ["WELCOME TO AIVANTA","AIVANTA'GA XUSH KELIBSIZ","ДОБРО ПОЖАЛОВАТЬ В AIVANTA"],
    ["Make this space yours.","Bu makonni o‘zingizga moslang.","Сделайте это пространство своим."],
    ["Set up your creator identity so people can recognise and find you.","Odamlar sizni tanishi va topishi uchun ijodkor profilingizni sozlang.","Настройте профиль автора, чтобы люди могли узнать и найти вас."],
    ["Choose a username","Foydalanuvchi nomini tanlang","Выберите имя пользователя"],
    ["A little about you","O‘zingiz haqingizda qisqacha","Немного о себе"],
    ["Do this later","Buni keyinroq qilish","Сделать позже"],
    ["Create my profile","Profilimni yaratish","Создать мой профиль"],
    ["Comments","Izohlar","Комментарии"],
    ["Send","Yuborish","Отправить"],
    ["Create a timed storyboard, then queue batches of up to 10 eight-second clips.","Vaqtli storyboard yarating, so‘ng 8 soniyali kliplardan 10 tagacha bo‘lgan partiyalarni navbatga qo‘ying.","Создайте раскадровку с таймингом, затем поставьте в очередь партии до 10 клипов по 8 секунд."],
    ["AIVANTA submits one clip every two minutes and stops at the selected cap; each batch requires one explicit cost confirmation.","AIVANTA har ikki daqiqada bitta klip yuboradi va tanlangan limitda to‘xtaydi; har bir partiya uchun xarajatni alohida tasdiqlash kerak.","AIVANTA отправляет один клип каждые две минуты и останавливается на выбранном лимите; для каждой партии требуется отдельное подтверждение стоимости."],
    ["Actual credit use depends on the model and settings.","Haqiqiy kredit sarfi model va sozlamalarga bog‘liq.","Фактический расход кредитов зависит от модели и настроек."],
    ["Approve every clip before assembling the final MP4.","Yakuniy MP4 yig‘ilishidan oldin har bir klipni tasdiqlang.","Утвердите каждый клип перед сборкой итогового MP4."],
    ["Final assembly can generate AI narration, burn timed subtitles and mix an approved background music track.","Yakuniy montaj AI ovozini yaratishi, vaqtli subtitrlarni videoga joylashi va tasdiqlangan fon musiqasini aralashtirishi mumkin.","Финальная сборка может создать AI-озвучку, встроить субтитры с таймингом и добавить утверждённую фоновую музыку."],
    ["Configure ElevenLabs voice secrets in GitHub Actions.","ElevenLabs ovoz sozlamalarini GitHub Actions'da kiriting.","Настройте секреты голоса ElevenLabs в GitHub Actions."],
    ["ASSET LIBRARY","MATERIALLAR KUTUBXONASI","БИБЛИОТЕКА МАТЕРИАЛОВ"],
    ["Creative assets","Kreativ materiallar","Креативные материалы"],
    ["Upload background music (MP3/WAV, max 3 MB)","Fon musiqasini yuklash (MP3/WAV, maks. 3 MB)","Загрузить фоновую музыку (MP3/WAV, макс. 3 МБ)"],
    ["Track title","Trek nomi","Название трека"],
    ["Upload music ↗","Musiqa yuklash ↗","Загрузить музыку ↗"],
    ["Select a client to load assets.","Materiallarni yuklash uchun mijozni tanlang.","Выберите клиента, чтобы загрузить материалы."],
    ["Provider availability depends on your Gemini account and configured model.","Provayder mavjudligi Gemini akkauntingiz va sozlangan modelga bog‘liq.","Доступность провайдера зависит от аккаунта Gemini и выбранной модели."],
    ["Review every asset before it enters your publishing workflow.","Har bir materialni nashr jarayoniga kiritishdan oldin tekshiring.","Проверяйте каждый материал перед добавлением в процесс публикации."],
    ["AIVANTA Agent Manager · Usage costs are estimated only when per-million token rates are configured on an agent.","AIVANTA agentlar boshqaruvi · Foydalanish xarajatlari faqat agentda million token uchun narxlar sozlangan bo‘lsa hisoblanadi.","Управление агентами AIVANTA · Стоимость использования оценивается только при настройке цены за миллион токенов."],
    ["DISTRIBUTION SAFETY","NASHR XAVFSIZLIGI","БЕЗОПАСНОСТЬ ПУБЛИКАЦИЙ"],
    ["Social publication review","Ijtimoiy tarmoq nashrlarini tekshirish","Проверка публикаций в соцсетях"],
    ["NEED REVIEW","TEKSHIRISH KERAK","ТРЕБУЕТ ПРОВЕРКИ"],
    ["Refresh queue","Navbatni yangilash","Обновить очередь"],
    ["Unresolved platform submissions are held here.","Yakunlanmagan platforma yuborishlari shu yerda ushlab turiladi.","Незавершённые отправки на платформы удерживаются здесь."],
    ["A claim is never retried automatically while its outcome is uncertain.","Natijasi noaniq bo‘lgan topshiriq avtomatik qayta yuborilmaydi.","Задача с неопределённым результатом не отправляется повторно автоматически."],
    ["Prepare, review and publish a story.","Maqolani tayyorlang, tekshiring va nashr qiling.","Подготовьте, проверьте и опубликуйте материал."],
    ["Headline","Sarlavha","Заголовок"],
    ["Required","Majburiy","Обязательно"],
    ["URL slug","URL identifikatori","URL-адрес"],
    ["Short summary","Qisqa mazmun","Краткое описание"],
    ["Article body","Maqola matni","Текст статьи"],
    ["You can paste the complete article text here.","Maqolaning to‘liq matnini shu yerga joylashingiz mumkin.","Здесь можно вставить полный текст статьи."],
    ["Source URLs","Manba URL manzillari","Ссылки на источники"],
    ["Publication status","Nashr holati","Статус публикации"],
    ["Save as draft","Qoralama sifatida saqlash","Сохранить как черновик"],
    ["Publish live","Ommaga nashr qilish","Опубликовать"],
    ["Clear form","Formani tozalash","Очистить форму"],
    ["Save article ↗","Maqolani saqlash ↗","Сохранить статью ↗"],
    ["CONTENT MANAGEMENT","KONTENT BOSHQARUVI","УПРАВЛЕНИЕ КОНТЕНТОМ"],
    ["Search, filter and manage your editorial archive.","Tahririyat arxivingizni qidiring, filtrlang va boshqaring.","Ищите, фильтруйте и управляйте редакционным архивом."],
    ["VIDEO CHANNEL","VIDEO KANAL","ВИДЕОКАНАЛ"],
    ["Checking connection…","Ulanish tekshirilmoqda…","Проверка подключения…"],
    ["Disconnect","Uzish","Отключить"],
    ["Create article","Maqola yaratish","Создать статью"],
    ["Content library","Kontent kutubxonasi","Библиотека контента"],
    ["Search creators or posts","Ijodkorlar yoki postlarni qidirish","Поиск авторов или публикаций"],
    ["View website ↗","Saytni ko‘rish ↗","Открыть сайт ↗"],

    ["This story was already imported.","Bu maqola avval import qilingan.","Эта статья уже импортирована."],
    ["Imported as a draft. Review and adapt it in Recent posts before approval.","Qoralama sifatida import qilindi. Tasdiqlashdan oldin So‘nggi postlarda ko‘rib chiqing va moslang.","Импортировано как черновик. Проверьте и адаптируйте его в последних публикациях перед утверждением."],
    ["Select at least one connected account.","Kamida bitta ulangan akkauntni tanlang.","Выберите хотя бы один подключённый аккаунт."],
    ["Post created.","Post yaratildi.","Публикация создана."],
    ["Approved. The publishing queue will process it shortly.","Tasdiqlandi. Nashr navbati tez orada uni qayta ishlaydi.","Утверждено. Очередь публикации скоро обработает запись."],
    ["Post updated.","Post yangilandi.","Публикация обновлена."],
    ["Account verified.","Akkaunt tasdiqlandi.","Аккаунт подтверждён."],
    ["Account disconnected from AIVANTA.","Akkaunt AIVANTA'dan uzildi.","Аккаунт отключён от AIVANTA."],
    ["Disconnect this account from AIVANTA? This does not revoke the token at the platform.","Bu akkaunt AIVANTA'dan uzilsinmi? Bu platformadagi tokenni bekor qilmaydi.","Отключить аккаунт от AIVANTA? Это не отзывает токен на самой платформе."],
    ["AI is building your strategy…","AI strategiyangizni tayyorlamoqda…","ИИ разрабатывает вашу стратегию…"],
    ["Strategy saved.","Strategiya saqlandi.","Стратегия сохранена."],
    ["Fill the required business fields and save the profile first.","Avval biznesning majburiy maydonlarini to‘ldirib, profilni saqlang.","Сначала заполните обязательные поля бизнеса и сохраните профиль."],
    ["Create or select a brand first.","Avval brend yarating yoki tanlang.","Сначала создайте или выберите бренд."],
    ["This shot has no approved playable clip.","Bu sahnada tasdiqlangan ijro etiladigan klip yo‘q.","Для этого кадра нет утверждённого воспроизводимого клипа."],
    ["No approved clips with playable preview URLs yet. Generate and approve scene clips first.","Hali ijro etiladigan preview havolali tasdiqlangan kliplar yo‘q. Avval sahna kliplarini yarating va tasdiqlang.","Пока нет утверждённых клипов с доступными ссылками предпросмотра. Сначала создайте и утвердите клипы сцен."],
    ["Use a unique timeline position from 1 to 20 for each visible shot.","Har bir ko‘rinadigan sahna uchun 1 dan 20 gacha takrorlanmaydigan timeline o‘rnini belgilang.","Для каждого видимого кадра укажите уникальную позицию на таймлайне от 1 до 20."],
    ["Saving timeline edits…","Timeline o‘zgarishlari saqlanmoqda…","Сохранение изменений таймлайна…"],
    ["Retry this previously failed video shot?","Avval muvaffaqiyatsiz bo‘lgan ushbu video sahnani qayta urinib ko‘rasizmi?","Повторить генерацию этой ранее неудачной видеосцены?"],
    ["Generate this video shot?","Ushbu video sahna yaratilsinmi?","Создать эту видеосцену?"],
    ["Your connected video provider may charge credits. Only this one scene will be generated.","Ulangan video provayder kredit yechishi mumkin. Faqat shu bitta sahna yaratiladi.","Подключённый видеопровайдер может списать кредиты. Будет создана только эта сцена."],
    ["Create a lower-resolution preview?","Pastroq aniqlikdagi preview yaratilsinmi?","Создать предпросмотр с более низким разрешением?"],
    ["Assemble the final MP4?","Yakuniy MP4 yig‘ilsinmi?","Собрать итоговый MP4?"],
    ["This may consume ElevenLabs TTS credits. Saved trim and fade edits will be applied.","Bu ElevenLabs TTS kreditlarini sarflashi mumkin. Saqlangan kesish va fade o‘zgarishlari qo‘llanadi.","Это может расходовать кредиты ElevenLabs TTS. Будут применены сохранённые настройки обрезки и затухания."],
    ["Checking video provider status…","Video provayder holati tekshirilmoqda…","Проверка статуса видеопровайдера…"],
    ["Updated.","Yangilandi.","Обновлено."],
    ["Duration unavailable","Davomiylik mavjud emas","Длительность недоступна"],
    ["For Reels, a portrait 9:16 video usually fills the screen best.","Reels uchun 9:16 vertikal video odatda ekranni eng yaxshi to‘ldiradi.","Для Reels вертикальное видео 9:16 обычно лучше всего заполняет экран."],
    ["Video preview is ready.","Video preview tayyor.","Предпросмотр видео готов."],
    ["This file type is not supported.","Bu fayl turi qo‘llab-quvvatlanmaydi.","Этот тип файла не поддерживается."],
    ["Wait until the video preview is ready.","Video preview tayyor bo‘lguncha kuting.","Дождитесь готовности предпросмотра видео."],
    ["Add text, a title or a media file first.","Avval matn, sarlavha yoki media fayl qo‘shing.","Сначала добавьте текст, заголовок или медиафайл."],
    ["Choose a media file to continue.","Davom etish uchun media fayl tanlang.","Выберите медиафайл, чтобы продолжить."],
    ["This file is over the 100 MB upload limit.","Bu fayl 100 MB yuklash limitidan katta.","Файл превышает лимит загрузки 100 МБ."],
    ["Photo posts need an image file.","Foto post uchun rasm fayli kerak.","Для фотопубликации нужен файл изображения."],
    ["Video posts need a video file.","Video post uchun video fayli kerak.","Для видеопубликации нужен видеофайл."],
    ["Preparing your post…","Postingiz tayyorlanmoqda…","Подготовка публикации…"],
    ["Confirm that you checked the platform and no post exists.","Platformani tekshirganingizni va u yerda post yo‘qligini tasdiqlang.","Подтвердите, что вы проверили платформу и публикации там нет."],
    ["Retry claim released.","Qayta urinishga ruxsat berildi.","Повторная попытка разрешена."],
    ["Saving…","Saqlanmoqda…","Сохранение…"],
    ["Adding task to queue…","Vazifa navbatga qo‘shilmoqda…","Добавление задачи в очередь…"],
    ["Task queued.","Vazifa navbatga qo‘shildi.","Задача добавлена в очередь."],
    ["Signed out.","Tizimdan chiqildi.","Вы вышли из системы."],
    ["Connection status unavailable","Ulanish holati mavjud emas","Статус подключения недоступен"],
    ["Not connected yet.","Hali ulanmagan.","Пока не подключено."],
    ["Connect YouTube ↗","YouTube'ni ulash ↗","Подключить YouTube ↗"],
    ["Reauthorize YouTube ↗","YouTube ruxsatini qayta tasdiqlash ↗","Повторно авторизовать YouTube ↗"],
    ["No unresolved publications.","Yakunlanmagan nashrlar yo‘q.","Нет незавершённых публикаций."],
    ["Loading review queue…","Tekshiruv navbati yuklanmoqda…","Загрузка очереди проверки…"],
    ["No connected accounts. Add one in Connections first.","Ulangan akkauntlar yo‘q. Avval Ulanishlar bo‘limida akkaunt qo‘shing.","Нет подключённых аккаунтов. Сначала добавьте аккаунт в разделе «Подключения»."],
    ["No posts yet. Create your first campaign post.","Hali postlar yo‘q. Birinchi kampaniya postingizni yarating.","Публикаций пока нет. Создайте первую публикацию кампании."],
    ["Untitled post","Nomsiz post","Публикация без названия"],
    ["Open published post ↗","Nashr qilingan postni ochish ↗","Открыть опубликованную публикацию ↗"],
    ["No data loaded.","Ma’lumot yuklanmadi.","Данные не загружены."],
    ["No workspace membership found.","Ish maydoni a’zoligi topilmadi.","Членство в рабочем пространстве не найдено."],
    ["Main navigation","Asosiy navigatsiya","Основная навигация"],
    ["How it works","Bu qanday ishlaydi","Как это работает"],
    ["Build your brand identity ↗","Brend identikangizni yarating ↗","Создайте идентичность бренда ↗"],
    ["Your AI-powered marketing team","AI asosidagi marketing jamoangiz","Ваша маркетинговая команда на базе ИИ"],
    ["The work of an agency.","Agentlik bajaradigan ishlar.","Работа агентства."],
    ["AIVANTA workspace preview","AIVANTA ish maydoni ko‘rinishi","Предпросмотр рабочего пространства AIVANTA"],
    ["✦ Overview","✦ Umumiy ko‘rinish","✦ Обзор"],
    ["◫ Content calendar","◫ Kontent taqvimi","◫ Контент-календарь"],
    ["✧ AI agents","✧ AI agentlar","✧ AI-агенты"],
    ["◎ Social accounts","◎ Ijtimoiy tarmoq akkauntlari","◎ Социальные аккаунты"],
    ["↗ Analytics","↗ Tahlil","↗ Аналитика"],
    ["Good morning. Let's grow your brand.","Xayrli tong. Keling, brendingizni rivojlantiramiz.","Доброе утро. Давайте развивать ваш бренд."],
    ["AI TEAM READY","AI JAMOASI TAYYOR","КОМАНДА ИИ ГОТОВА"],
    ["CONTENT THIS MONTH","BU OYDAGI KONTENT","КОНТЕНТ ЗА ЭТОТ МЕСЯЦ"],
    ["CHANNELS","KANALLAR","КАНАЛЫ"],
    ["TIME SAVED","TEJALGAN VAQT","СЭКОНОМЛЕННОЕ ВРЕМЯ"],
    ["AI STRATEGIST","AI STRATEG","ИИ-СТРАТЕГ"],
    ["Weekly content plan","Haftalik kontent rejasi","Недельный контент-план"],
    ["Audience insights · 7-day calendar","Auditoriya tahlili · 7 kunlik taqvim","Аналитика аудитории · календарь на 7 дней"],
    ["CONTENT CREATOR","KONTENT YARATUVCHI","СОЗДАТЕЛЬ КОНТЕНТА"],
    ["Reels scripts & captions","Reels ssenariylari va izohlari","Сценарии Reels и подписи"],
    ["12 ideas ready for review","Tekshirish uchun 12 ta g‘oya tayyor","12 идей готовы к проверке"],
    ["PUBLISHING AGENT","NASHR AGENTI","АГЕНТ ПУБЛИКАЦИЙ"],
    ["Scheduled content","Rejalashtirilgan kontent","Запланированный контент"],
    ["Multi-channel publishing queue","Bir nechta kanal uchun nashr navbati","Очередь публикаций для нескольких каналов"],
    ["ANALYTICS AGENT","TAHLIL AGENTI","АГЕНТ АНАЛИТИКИ"],
    ["Performance report","Natijadorlik hisoboti","Отчёт об эффективности"],
    ["What worked · What to improve","Nima samara berdi · Nimani yaxshilash kerak","Что сработало · Что улучшить"],
    ["ONE PLATFORM. THE WHOLE WORKFLOW.","BITTA PLATFORMA. BUTUN JARAYON.","ОДНА ПЛАТФОРМА. ВЕСЬ ПРОЦЕСС."],
    ["From brief to growth. Automatically.","Vazifadan o‘sishgacha. Avtomatik.","От брифа до роста. Автоматически."],
    ["Your AI team handles the repeatable work. You approve the important decisions.","Takroriy ishlarni AI jamoangiz bajaradi. Muhim qarorlarni esa siz tasdiqlaysiz.","Ваша AI-команда выполняет повторяющиеся задачи. Важные решения утверждаете вы."],
    ["AIVANTA home","AIVANTA bosh sahifasi","Главная AIVANTA"],
    ["AIVANTA · SECURE WORKSPACE","AIVANTA · XAVFSIZ ISH MAYDONI","AIVANTA · ЗАЩИЩЁННОЕ РАБОЧЕЕ ПРОСТРАНСТВО"],
    ["Sign in with your authorized AIVANTA administrator account.","AIVANTA administrator akkauntingiz orqali tizimga kiring.","Войдите с авторизованной учётной записью администратора AIVANTA."],
    ["Admin navigation","Administrator navigatsiyasi","Навигация администратора"],
    ["Good to see you","Sizni ko‘rib turganimizdan xursandmiz","Рады вас видеть"],
    ["＋ New article","＋ Yangi maqola","＋ Новая статья"],
    ["↻ Refresh data","↻ Ma’lumotlarni yangilash","↻ Обновить данные"],
    ["EDITORIAL WORKFLOW","TAHRIRIYAT JARAYONI","РЕДАКЦИОННЫЙ ПРОЦЕСС"],
    ["Loading moderation queue…","Moderatsiya navbati yuklanmoqda…","Загрузка очереди модерации…"],
    ["Manage connected publishing destinations.","Ulangan nashr platformalarini boshqaring.","Управляйте подключёнными платформами публикации."],
    ["Write a clear, informative headline","Aniq va ma’lumotli sarlavha yozing","Напишите ясный и информативный заголовок"],
    ["Auto-generated from headline","Sarlavha asosida avtomatik yaratiladi","Создаётся автоматически из заголовка"],
    ["A concise summary for story cards…","Maqola kartochkalari uchun qisqa xulosa…","Краткое описание для карточек материалов…"],
    ["Write the full article…","Maqolaning to‘liq matnini yozing…","Напишите полный текст статьи…"],
    ["AI Agent Manager ↗","AI agentlar boshqaruvi ↗","Управление AI-агентами ↗"],
    ["AGENT REGISTRY","AGENTLAR RO‘YXATI","РЕЕСТР АГЕНТОВ"],
    ["Define the agent","Agentni sozlang","Настройте агента"],
    ["Input cost / 1M tokens (USD)","Kirish tokenlari narxi / 1 mln (USD)","Стоимость входных токенов / 1 млн (USD)"],
    ["Output cost / 1M tokens (USD)","Chiqish tokenlari narxi / 1 mln (USD)","Стоимость выходных токенов / 1 млн (USD)"],
    ["TASK DISPATCH","VAZIFANI YUBORISH","НАЗНАЧЕНИЕ ЗАДАЧ"],
    ["Run an agent","Agentni ishga tushirish","Запустить агента"],
    ["ASYNC QUEUE","FON NAVBATI","ФОНОВАЯ ОЧЕРЕДЬ"],
    ["Task prompt","Vazifa topshirig‘i","Описание задачи"],
    ["Describe exactly what the agent should do…","Agent nima qilishi kerakligini aniq yozing…","Точно опишите, что должен сделать агент…"],
    ["Queue task ↗","Vazifani navbatga qo‘shish ↗","Добавить задачу в очередь ↗"],
    ["OBSERVABILITY","MONITORING","МОНИТОРИНГ"],
    ["Execution history","Bajarilish tarixi","История выполнений"],
    ["LATEST 30","OXIRGI 30 TA","ПОСЛЕДНИЕ 30"],
    ["No runs yet.","Hali ishga tushirilmagan.","Запусков пока нет."],
    ["No executions yet. Queue a task to start.","Hali bajarilishlar yo‘q. Boshlash uchun vazifani navbatga qo‘shing.","Выполнений пока нет. Добавьте задачу в очередь, чтобы начать."],
    ["Create your first AI agent using the form.","Birinchi AI agentingizni forma orqali yarating.","Создайте первого AI-агента с помощью формы."],
    ["Nothing here yet. Data will appear as modules are configured.","Hozircha bu yer bo‘sh. Modullar sozlangach, ma’lumotlar paydo bo‘ladi.","Пока здесь пусто. Данные появятся после настройки модулей."],
    ["YOUR CREATOR WORKSPACE","IJODKOR ISH MAYDONINGIZ","ВАШЕ ПРОСТРАНСТВО АВТОРА"],
    ["Real audience insights, video retention signals and publishing performance.","Auditoriya tahlili, video tomosha davomiyligi va nashr natijalari.","Аналитика аудитории, удержание зрителей и эффективность публикаций."],
    ["Loading your creator stats…","Ijodkor statistikangiz yuklanmoqda…","Загрузка статистики автора…"],
    ["MONETIZATION","MONETIZATSIYA","МОНЕТИЗАЦИЯ"],
    ["Creator earnings ledger","Ijodkor daromadlari hisoboti","Отчёт о доходах автора"],
    ["Personalized recommendations","Shaxsiy tavsiyalar","Персональные рекомендации"],
    ["Loading your ledger…","Hisobotingiz yuklanmoqda…","Загрузка вашего отчёта…"],
    ["SHORT-FORM STORIES","QISQA VIDEOLAR","КОРОТКИЕ ВИДЕО"],
    ["Quick videos from across your circle.","Doirangizdagi qisqa videolar.","Короткие видео от участников вашего круга."],
    ["FIND YOUR CIRCLE","O‘Z DAVRANGIZNI TOPING","НАЙДИТЕ СВОЁ ОКРУЖЕНИЕ"],
    ["Discover creators","Ijodkorlarni topish","Найти авторов"],
    ["YOUR PRIVATE COLLECTION","SHAXSIY TO‘PLAMINGIZ","ВАША ЛИЧНАЯ КОЛЛЕКЦИЯ"],
    ["Your library","Kutubxonangiz","Ваша библиотека"],
    ["PRIVATE CONVERSATIONS","SHAXSIY SUHBATLAR","ЛИЧНЫЕ ПЕРЕПИСКИ"],
    ["Loading conversations…","Suhbatlar yuklanmoqda…","Загрузка переписок…"],
    ["Choose a conversation","Suhbatni tanlang","Выберите переписку"],
    ["Your private conversations appear here.","Shaxsiy suhbatlaringiz shu yerda ko‘rinadi.","Ваши личные переписки появятся здесь."],
    ["Mobile navigation","Mobil navigatsiya","Мобильная навигация"],
    ["Profile","Profil","Профиль"],
    ["Studio","Studiya","Студия"],
    ["Close","Yopish","Закрыть"],
    ["Moment · Short video","Lahza · Qisqa video","Момент · Короткое видео"],
    ["Give it a title","Sarlavha kiriting","Добавьте заголовок"],
    ["+ New brand","+ Yangi brend","+ Новый бренд"],
    ["Your strategy will appear here and be saved to your workspace.","Strategiyangiz shu yerda ko‘rinadi va ish maydoningizga saqlanadi.","Ваша стратегия появится здесь и будет сохранена в рабочем пространстве."],
    ["Create an image","Rasm yaratish","Создать изображение"],
    ["Asset title","Material nomi","Название материала"],
    ["Asset type","Material turi","Тип материала"],
    ["Ad creative","Reklama kreativ materiali","Рекламный креатив"],
    ["Social template","Ijtimoiy tarmoq shabloni","Шаблон для соцсетей"],
    ["Product photography","Mahsulot fotosurati","Предметная фотография"],
    ["Logo concept","Logotip konsepsiyasi","Концепция логотипа"],
    ["Creative brief / image prompt","Kreativ topshiriq / rasm tavsifi","Креативный бриф / описание изображения"],
    ["Generate image ↗","Rasm yaratish ↗","Создать изображение ↗"],
    ["Plan a video","Video rejalashtirish","Планировать видео"],
    ["Video title","Video sarlavhasi","Название видео"],
    ["Target runtime (minutes)","Video davomiyligi (daqiqalarda)","Хронометраж (минуты)"],
    ["Optional background music","Fon musiqasi (ixtiyoriy)","Фоновая музыка (необязательно)"],
    ["Select an approved MP3/WAV asset already stored for this client.","Ushbu mijoz uchun saqlangan va tasdiqlangan MP3/WAV faylni tanlang.","Выберите утверждённый MP3/WAV-файл, сохранённый для этого клиента."],
    ["Create storyboard ↗","Video ssenariysini yaratish ↗","Создать раскадровку ↗"],
    ["Select a client to view posts.","Postlarni ko‘rish uchun mijozni tanlang.","Выберите клиента, чтобы просмотреть публикации."],
    ["Recent posts","So‘nggi postlar","Последние публикации"],
    ["Create and queue","Yaratish va navbatga qo‘shish","Создать и добавить в очередь"],
    ["Add to publishing queue","Nashr navbatiga qo‘shish","Добавить в очередь публикаций"],
    ["PUBLISHING CHECK","NASHRGA TAYYORLIK","ПРОВЕРКА ПУБЛИКАЦИИ"],
    ["CONTENT CREATION","KONTENT YARATISH","СОЗДАНИЕ КОНТЕНТА"],
    ["ADVANCED WORKSPACE TOOLS","KENGAYTIRILGAN ISH VOSITALARI","РАСШИРЕННЫЕ ИНСТРУМЕНТЫ РАБОЧЕГО ПРОСТРАНСТВА"],
    ["Connect Instagram","Instagram'ni ulash","Подключить Instagram"],
    ["Connect Facebook","Facebook'ni ulash","Подключить Facebook"],
    ["Connect Threads","Threads'ni ulash","Подключить Threads"],
    ["Connect TikTok","TikTok'ni ulash","Подключить TikTok"],
    ["Connect YouTube","YouTube'ni ulash","Подключить YouTube"],
    ["Connect X","X'ni ulash","Подключить X"],
    ["Connect Telegram","Telegram'ni ulash","Подключить Telegram"],
    ["Submit to channels","Kanallarga yuborish","Отправить в каналы"],
    ["Plan campaign","Kampaniyani rejalashtirish","Запланировать кампанию"],
    ["Connect channels","Kanallarni ulash","Подключить каналы"],
    ["View performance","Natijalarni ko‘rish","Посмотреть результаты"],
    ["Publishing readiness","Nashrga tayyorlik","Готовность к публикации"],
    ["Check publishing setup","Nashr sozlamalarini tekshirish","Проверить настройки публикации"],
    ["Confirm your connected channels and publishing setup are ready before you schedule content.","Kontentni rejalashtirishdan oldin ulangan kanallar va nashr sozlamalari tayyorligini tekshiring.","Перед планированием контента убедитесь, что подключённые каналы и настройки публикации готовы."],
    ["AI marketing advisor ✦","AI marketing maslahatchisi ✦","AI-консультант по маркетингу ✦"],
    ["Get recommendations ✦","Tavsiyalar olish ✦","Получить рекомендации ✦"],
    ["Advanced AI tools ✦","Kengaytirilgan AI vositalari ✦","Расширенные инструменты AI ✦"],
    ["Account update suggestions","Akkaunt sozlamalari bo‘yicha takliflar","Предложения по настройкам аккаунта"],
    ["Suggest updates ✦","O‘zgarishlarni taklif qilish ✦","Предложить изменения ✦"],
    ["Manage channel media","Kanal media fayllarini boshqarish","Управление медиа каналов"],
    ["Add media to library","Media kutubxonasiga qo‘shish","Добавить медиа в библиотеку"],
    ["Connected accounts","Ulangan akkauntlar","Подключённые аккаунты"],
    ["Channel username or ID","Kanal foydalanuvchi nomi yoki ID","Имя пользователя или ID канала"],
    ["Connect Telegram channel securely","Telegram kanalini xavfsiz ulash","Безопасно подключить канал Telegram"],
    ["Campaigns","Kampaniyalar","Кампании"],
    ["Plan, track and improve each campaign from one place.","Har bir kampaniyani bir joyda rejalashtiring, kuzating va yaxshilang.","Планируйте, отслеживайте и улучшайте кампании в одном месте."],
    ["Publishing queue & recent posts","Nashr navbati va so‘nggi postlar","Очередь публикаций и последние посты"],
    ["Choose a client to view posts.","Postlarni ko‘rish uchun mijozni tanlang.","Выберите клиента, чтобы просмотреть публикации."],
    ["No published stories found.","Nashr qilingan maqolalar topilmadi.","Опубликованные материалы не найдены."],
    ["Read story ↗","Maqolani o‘qish ↗","Читать материал ↗"],
    ["Import as draft","Qoralama sifatida import qilish","Импортировать как черновик"],
    ["Already imported","Allaqachon import qilingan","Уже импортировано"],
    ["No articles match these filters.","Filtrlarga mos maqolalar topilmadi.","Статьи по этим фильтрам не найдены."],
    ["Load 20 more","Yana 20 tasini yuklash","Загрузить ещё 20"],
    ["Could not load videos.","Videolarni yuklab bo‘lmadi.","Не удалось загрузить видео."],
    ["Preview not available","Ko‘rib chiqish mavjud emas","Предпросмотр недоступен"],
    ["Final MP4 ready for review","Yakuniy MP4 tekshiruvga tayyor","Финальный MP4 готов к проверке"],
    ["Retry final render","Yakuniy renderni qayta boshlash","Повторить финальный рендер"],
    ["Max new clips (1–10)","Yangi kliplar soni (1–10)","Максимум новых клипов (1–10)"],
    ["Start capped batch ↗","Cheklangan partiyani boshlash ↗","Запустить ограниченную партию ↗"],
    ["Pause batch","Partiyani to‘xtatib turish","Приостановить партию"],
    ["Resume batch","Partiyani davom ettirish","Продолжить партию"],
    ["TIMELINE EDITOR","MONTAJ VAQT CHIZIG‘I","РЕДАКТОР ТАЙМЛАЙНА"],
    ["Edit first 20 shots","Dastlabki 20 kadrni tahrirlash","Редактировать первые 20 кадров"],
    ["Shot sequence · master timeline","Kadrlar ketma-ketligi · asosiy vaqt chizig‘i","Последовательность кадров · основная шкала времени"],
    ["VOICEOVER","OVOZLI MATN","ЗАКАДРОВЫЙ ГОЛОС"],
    ["Open source ↗","Manbani ochish ↗","Открыть источник ↗"],
    ["Try again","Qayta urinish","Повторить попытку"],
    ["Add photo","Surat qo‘shish","Добавить фото"],
    ["Add video","Video qo‘shish","Добавить видео"],
    ["Comment","Izoh qoldirish","Комментировать"],
    ["Share","Ulashish","Поделиться"],
    ["Sound on","Ovozni yoqish","Включить звук"],
    ["Play or pause","Ijro etish yoki pauza","Воспроизвести или приостановить"],
    ["Choose a client.","Mijozni tanlang.","Выберите клиента."],
    ["No background music","Fon musiqasisiz","Без фоновой музыки"],
    ["Timezone","Vaqt mintaqasi","Часовой пояс"],
    ["Publish to","Quyidagiga nashr qilish","Опубликовать в"],
    ["Manage connections ↗","Ulanishlarni boshqarish ↗","Управление подключениями ↗"],
    ["CONTENT PIPELINE","KONTENT JARAYONI","КОНТЕНТ-ПРОЦЕСС"],
    ["Business","Biznes","Бизнес"],
    ["Finance","Moliya","Финансы"],
    ["Technology","Texnologiya","Технологии"],
    ["MIME type","MIME turi","Тип MIME"],
    ["Write a message…","Xabar yozing…","Напишите сообщение…"],
    ["Til","Til","Язык"],
    ["Sign out of AIVANTA?","AIVANTA hisobidan chiqilsinmi?","Выйти из AIVANTA?"],
    ["Setting up your creator profile…","Ijodkor profilingiz sozlanmoqda…","Настраиваем профиль автора…"],
    ["Sharing stories on AIVANTA.","AIVANTA’da hikoyalar ulashish.","Делитесь историями на AIVANTA."],
    ["JPG, PNG, WebP or GIF · up to 100 MB.","JPG, PNG, WebP yoki GIF · 100 MB gacha.","JPG, PNG, WebP или GIF · до 100 МБ."],
    ["MP4, WebM or MOV · vertical 9:16 recommended · up to 100 MB.","MP4, WebM yoki MOV · 9:16 vertikal format tavsiya etiladi · 100 MB gacha.","MP4, WebM или MOV · рекомендуется вертикальный формат 9:16 · до 100 МБ."],
    ["MP4, WebM or MOV · up to 100 MB.","MP4, WebM yoki MOV · 100 MB gacha.","MP4, WebM или MOV · до 100 МБ."],
    ["Could not capture this frame on this device.","Bu qurilmada ushbu kadrni olish imkoni bo‘lmadi.","Не удалось захватить этот кадр на этом устройстве."],
    ["Uploading media…","Media yuklanmoqda…","Загрузка медиа…"],
    ["Publishing your post…","Postingiz e’lon qilinmoqda…","Публикуем вашу публикацию…"],
    ["Upload failed. Please try again.","Yuklash amalga oshmadi. Qayta urinib ko‘ring.","Не удалось загрузить. Попробуйте ещё раз."],
    ["Report failed.","Shikoyat yuborilmadi.","Не удалось отправить жалобу."],
    ["Link copied","Havola nusxalandi","Ссылка скопирована"],
    ["Creator preferences unavailable:","Ijodkor sozlamalari mavjud emas:","Настройки автора недоступны:"],
    ["Could not save recommendation preference:","Tavsiya sozlamasini saqlab bo‘lmadi:","Не удалось сохранить настройку рекомендаций:"],
    ["Could not load ledger.","Hisob-kitob ma’lumotlarini yuklab bo‘lmadi.","Не удалось загрузить данные реестра."],
    ["Ledger information only.","Faqat hisob-kitob ma’lumotlari.","Только информация из реестра."],
    ["Saving your profile…","Profilingiz saqlanmoqda…","Сохраняем ваш профиль…"],
    ["Could not save your profile.","Profilingizni saqlab bo‘lmadi.","Не удалось сохранить ваш профиль."],
    ["Messaging request failed.","Xabar yuborish so‘rovi bajarilmadi.","Не удалось выполнить запрос сообщений."],
    ["Published posts","E’lon qilingan postlar","Опубликованные публикации"],
    ["Your live content","Sizning faol kontentingiz","Ваш опубликованный контент"],
    ["Times content entered view","Kontent ko‘rilgan holatlar soni","Количество появлений контента в просмотре"],
    ["Unique viewers","Noyob tomoshabinlar","Уникальные зрители"],
    ["Accounts with a meaningful view","Mazmunli ko‘rish qilgan akkauntlar","Аккаунты со значимым просмотром"],
    ["3-second views","3 soniyalik ko‘rishlar","Просмотры от 3 секунд"],
    ["Meaningful video / post views","Video / postning mazmunli ko‘rilishi","Значимые просмотры видео / публикации"],
    ["95% completions","95% gacha ko‘rilganlar","Просмотры до 95%"],
    ["Videos watched almost to the end","Deyarli oxirigacha ko‘rilgan videolar","Видео, просмотренные почти до конца"],
    ["People in your circle","Sizning doirangizdagi odamlar","Люди из вашего круга"],
    ["View counts are not estimates; only recorded events are included.","Ko‘rishlar taxminiy emas — faqat qayd etilgan hodisalar hisobga olinadi.","Количество просмотров не является оценкой — учитываются только зарегистрированные события."],
    ["Only rendered videos with a valid MP4 URL can be published.","Faqat tayyorlangan va yaroqli MP4 havolasiga ega videolarni e’lon qilish mumkin.","Публиковать можно только готовые видео с действительной ссылкой MP4."],
    ["Workspace refreshed successfully.","Ish maydoni muvaffaqiyatli yangilandi.","Рабочая область успешно обновлена."],
    ["Article deleted or unavailable","Maqola o‘chirib yuborilgan yoki mavjud emas","Статья удалена или недоступна"],
    ["Saved to database!","Ma’lumotlar bazasiga saqlandi!","Сохранено в базе данных!"],
    ["Loading video library…","Video kutubxonasi yuklanmoqda…","Загрузка видеотеки…"],
    ["Video Library error:","Video kutubxonasi xatosi:","Ошибка видеотеки:"],
    ["Not connected","Ulanmagan","Не подключено"],
    ["Connection status unavailable:","Ulanish holati mavjud emas:","Статус подключения недоступен:"],
    ["YouTube connected successfully:","YouTube muvaffaqiyatli ulandi:","YouTube успешно подключён:"],
    ["Verifying platform token and account permissions…","Platforma tokeni va akkaunt ruxsatlari tekshirilmoqda…","Проверка токена платформы и прав аккаунта…"],
    ["Headings:","Sarlavhalar:","Заголовки:"],
    ["Body:","Asosiy matn:","Основной текст:"],
    ["Accent:","Ajratma:","Акцент:"],
    ["Symbol:","Belgi:","Символ:"],
    ["Wordmark:","Matnli logo:","Текстовый логотип:"],
    ["Lockups","Logo kombinatsiyalari","Варианты логотипа"],
    ["Clear space","Himoya maydoni","Охранное поле"],
    ["Photography:","Fotografiya:","Фотография:"],
    ["Illustration:","Illustratsiya:","Иллюстрация:"],
    ["Layout:","Joylashuv:","Компоновка:"],
    ["Iconography:","Ikonografika:","Иконографика:"],
    ["Motion:","Animatsiya:","Анимация:"],
    ["Rendering adapter:","Generatsiya xizmati:","Сервис генерации:"],
    ["not connected","ulanmagan","не подключён"],
    ["Create a client in Brand Strategy first.","Avval Brand Strategy bo‘limida mijoz yarating.","Сначала создайте клиента в разделе Brand Strategy."],
    ["Creating your visual identity…","Vizual identitetingiz yaratilmoqda…","Создаём вашу визуальную айдентику…"],
    ["Signing in…","Tizimga kirilmoqda…","Выполняется вход…"],
    ["This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","Hozir AI modeliga talab yuqori. Bu vaqtinchalik holat. Iltimos, keyinroq qayta urinib ko‘ring.","Сейчас нагрузка на AI-модель повышена. Обычно это временно. Пожалуйста, попробуйте позже."],
    ["Unable to generate your brand identity right now. Please try again.","Hozir brand identity yaratib bo‘lmadi. Qayta urinib ko‘ring.","Сейчас не удалось создать айдентику бренда. Попробуйте ещё раз."],
    ["Generate logo image ↗","Logo rasmini yaratish ↗","Создать изображение логотипа ↗"],
    ["Generating logo…","Logo yaratilmoqda…","Создаём логотип…"],
    ["Try logo generation again","Logo yaratishni qayta urinish","Повторить создание логотипа"],
    ["AI image · Review before publishing","AI rasmi · Nashrdan oldin tekshiring","AI-изображение · Проверьте перед публикацией"],
    ["Logo image generated and saved for review.","Logo rasmi yaratildi va tekshirish uchun saqlandi.","Изображение логотипа создано и сохранено для проверки."],
    ["Logo concepts are saved as prompts. Generate logo images here, review the results, and continue refining them in Creative Studio. Downloadable brandbook export is a later milestone.","Logo g‘oyalari prompt sifatida saqlanadi. Shu yerning o‘zida logo rasmlarini yarating, tekshiring va Creative Studio’da takomillashtiring. Brandbook PDF keyingi bosqichda qo‘shiladi.","Концепции логотипов сохраняются как промпты. Создавайте изображения логотипов здесь, проверяйте их и дорабатывайте в Creative Studio. Экспорт брендбука в PDF появится на следующем этапе."],
    ["Download brandbook PDF ↓","Brandbook PDF yuklab olish ↓","Скачать брендбук PDF ↓"],
    ["Preparing PDF…","PDF tayyorlanmoqda…","Подготовка PDF…"],
    ["Building your brandbook…","Brandbook tayyorlanmoqda…","Создаём брендбук…"],
    ["Brandbook PDF downloaded.","Brandbook PDF yuklab olindi.","Брендбук PDF скачан."],
    ["Brandbook PDF export failed.","Brandbook PDF eksportida xatolik.","Ошибка экспорта брендбука в PDF."],
    ["Approve logo ✓","Logoni tasdiqlash ✓","Утвердить логотип ✓"],
    ["Approving…","Tasdiqlanmoqda…","Утверждение…"],
    ["Reject","Rad etish","Отклонить"],
    ["Rejecting…","Rad etilmoqda…","Отклонение…"],
    ["Approved logo","Tasdiqlangan logo","Утверждённый логотип"],
    ["Rejected · Can be regenerated","Rad etildi · Qayta yaratish mumkin","Отклонён · Можно создать заново"],
    ["AI image · Awaiting review","AI rasmi · Tasdiq kutilmoqda","AI-изображение · Ожидает проверки"],
    ["Logo approved.","Logo tasdiqlandi.","Логотип утверждён."],
    ["Logo rejected.","Logo rad etildi.","Логотип отклонён."],
    ["Selected","Tanlangan","Выбран"],
    ["Terms","Shartlar","Условия"],
    ["Terms of Service","Foydalanish shartlari","Условия использования"],
    ["Privacy Policy","Maxfiylik siyosati","Политика конфиденциальности"],

    ["Billing (Demo) — AIVANTA","Hisob-kitob (demo) — AIVANTA","Оплата (демо) — AIVANTA"],
    ["Pricing (Demo) — AIVANTA","Narxlar (demo) — AIVANTA","Тарифы (демо) — AIVANTA"],
    ["Plans (Demo) — AIVANTA","Tariflar (demo) — AIVANTA","Планы (демо) — AIVANTA"],
    ["Checkout (Demo) — AIVANTA","To‘lov (demo) — AIVANTA","Оформление (демо) — AIVANTA"],
    ["Upgrade (Demo) — AIVANTA","Tarifni yangilash (demo) — AIVANTA","Обновление тарифа (демо) — AIVANTA"],
    ["Subscription (Demo) — AIVANTA","Obuna (demo) — AIVANTA","Подписка (демо) — AIVANTA"],
    ["Demo / test mode.","Demo / sinov rejimi.","Демо-режим / тестирование."],
    ["This page is a preview. AIVANTA does not accept real payments, no plan can be purchased, and any prices shown are proposals, not live production offerings.","Bu sahifa oldindan ko‘rish uchun. AIVANTA haqiqiy to‘lovlarni qabul qilmaydi, tariflarni sotib olib bo‘lmaydi va ko‘rsatilgan narxlar amaldagi takliflar emas, faqat taklif loyihalaridir.","Эта страница предназначена для предварительного просмотра. AIVANTA не принимает реальные платежи, тарифы нельзя приобрести, а указанные цены являются предложениями, а не действующими условиями."],
    ["Billing is not active. No invoices, payment methods or charges exist in this demo.","Hisob-kitob tizimi faol emas. Demo rejimida hisob-fakturalar, to‘lov usullari yoki yechib olingan mablag‘lar mavjud emas.","Платёжная система не активна. В демо-режиме нет счетов, способов оплаты и списаний."],
    ["Billing","Hisob-kitob","Оплата"],
    ["Billing status","Hisob-kitob holati","Статус оплаты"],
    ["CURRENT PLAN","JORIY TARIF","ТЕКУЩИЙ ТАРИФ"],
    ["No plan (demo)","Tarif yo‘q (demo)","Нет тарифа (демо)"],
    ["No subscription is attached to any workspace.","Hech bir ish maydoniga obuna biriktirilmagan.","Ни к одному рабочему пространству не привязана подписка."],
    ["PAYMENT METHOD","TO‘LOV USULI","СПОСОБ ОПЛАТЫ"],
    ["None","Mavjud emas","Нет"],
    ["AIVANTA does not store card or payment details.","AIVANTA karta yoki to‘lov ma’lumotlarini saqlamaydi.","AIVANTA не хранит данные карт и платежей."],
    ["INVOICES","HISOB-FAKTURALAR","СЧЕТА"],
    ["No invoice has been issued.","Hozircha hech qanday hisob-faktura berilmagan.","Счета пока не выставлялись."],
    ["See proposed pricing","Taklif etilgan narxlarni ko‘rish","Посмотреть предлагаемые цены"],
    ["Back to homepage","Bosh sahifaga qaytish","Вернуться на главную"],
    ["AI Marketing OS · Built for every business","AI Marketing OS · Har bir biznes uchun","AI Marketing OS · Для любого бизнеса"],
    ["Pricing & plans","Narxlar va tariflar","Цены и тарифы"],
    ["Proposed plans for the AIVANTA AI marketing workspace. These are recommendations for discussion, not live offers.","AIVANTA AI marketing ish maydoni uchun taklif etilayotgan tariflar. Bular muhokama uchun tavsiyalar, amaldagi takliflar emas.","Предлагаемые тарифы для маркетингового пространства AIVANTA. Это варианты для обсуждения, а не действующие предложения."],
    ["Plans and pricing","Tariflar va narxlar","Тарифы и цены"],
    ["USD pricing. Activation is a one-time fee; monthly price is billed each month after activation.","Narxlar AQSH dollarida. Faollashtirish uchun bir martalik to‘lov olinadi, oylik to‘lov esa faollashtirilgandan keyin har oy hisoblanadi.","Цены указаны в долларах США. Активация оплачивается один раз, ежемесячная плата взимается после активации."],
    ["/ month","/ oy","/ месяц"],
    ["$99 activation","$99 faollashtirish","Активация — $99"],
    ["$199 activation","$199 faollashtirish","Активация — $199"],
    ["$399 activation","$399 faollashtirish","Активация — $399"],
    ["Choose Starter","Starter tarifini tanlash","Выбрать Starter"],
    ["Choose Growth","Growth tarifini tanlash","Выбрать Growth"],
    ["Choose Business","Business tarifini tanlash","Выбрать Business"],
    ["10 AI videos / month","Oyiga 10 ta AI video","10 AI-видео в месяц"],
    ["50 AI images / month","Oyiga 50 ta AI rasmi","50 AI-изображений в месяц"],
    ["30 Stories / month","Oyiga 30 ta Story","30 историй в месяц"],
    ["AI copywriter","AI matn yozuvchisi","AI-копирайтер"],
    ["Content strategy","Kontent strategiyasi","Контент-стратегия"],
    ["Social media agent","Ijtimoiy tarmoqlar agenti","Агент социальных сетей"],
    ["30 AI videos / month","Oyiga 30 ta AI video","30 AI-видео в месяц"],
    ["150 AI images / month","Oyiga 150 ta AI rasmi","150 AI-изображений в месяц"],
    ["90 Stories / month","Oyiga 90 ta Story","90 историй в месяц"],
    ["All marketing agents","Barcha marketing agentlari","Все маркетинговые агенты"],
    ["Competitor analysis","Raqobatchilar tahlili","Анализ конкурентов"],
    ["Automated social publishing","Ijtimoiy tarmoqlarda avtomatik nashr","Автоматическая публикация в соцсетях"],
    ["Analytics and reports","Tahlil va hisobotlar","Аналитика и отчёты"],
    ["80 AI videos / month","Oyiga 80 ta AI video","80 AI-видео в месяц"],
    ["400 AI images / month","Oyiga 400 ta AI rasmi","400 AI-изображений в месяц"],
    ["240 Stories / month","Oyiga 240 ta Story","240 историй в месяц"],
    ["All AI agents","Barcha AI agentlar","Все AI-агенты"],
    ["Advanced analytics","Kengaytirilgan tahlil","Расширенная аналитика"],
    ["Multi-account management","Bir nechta akkauntni boshqarish","Управление несколькими аккаунтами"],
    ["Priority AI generation","AI generatsiyasida ustuvorlik","Приоритетная AI-генерация"],
    ["Monthly usage limits","Oylik foydalanish limitlari","Месячные лимиты использования"],
    ["Included","Tarifga kiritilgan","Включено"],
    ["AI videos","AI videolar","AI-видео"],
    ["AI images","AI rasmlar","AI-изображения"],
    ["Stories","Storylar","Истории"],
    ["Brands","Brendlar","Бренды"],
    ["Activation (one-time)","Faollashtirish (bir martalik)","Активация (один раз)"],
    ["Monthly subscription","Oylik obuna","Ежемесячная подписка"],
    ["Checkout is still in demo mode. These prices and limits are now configured in the plan catalog, but customers cannot pay or activate a subscription until a payment provider is connected and verified.","To‘lov sahifasi hali demo rejimida. Narxlar va limitlar tariflar katalogiga kiritilgan, ammo to‘lov provayderi ulanib, tekshirilmaguncha mijozlar to‘lov qila olmaydi yoki obunani faollashtira olmaydi.","Оформление заказа пока работает в демо-режиме. Цены и лимиты внесены в каталог тарифов, но клиенты не смогут оплатить или активировать подписку, пока платёжный провайдер не подключён и не проверен."],
    ["Checkout","To‘lovni rasmiylashtirish","Оформление заказа"],
    ["Checkout is disabled. AIVANTA does not accept payments, and this page never asks for card or payment details.","To‘lovni rasmiylashtirish o‘chirilgan. AIVANTA to‘lovlarni qabul qilmaydi va bu sahifa karta yoki to‘lov ma’lumotlarini so‘ramaydi.","Оформление заказа отключено. AIVANTA не принимает платежи, и эта страница никогда не запрашивает данные карты или платежей."],
    ["SELECTED PLAN","TANLANGAN TARIF","ВЫБРАННЫЙ ТАРИФ"],
    ["Open Pricing & plans to compare Starter, Growth and Business.","Starter, Growth va Business tariflarini solishtirish uchun «Narxlar va tariflar» sahifasini oching.","Откройте страницу «Цены и тарифы», чтобы сравнить Starter, Growth и Business."],
    ["Compare all plans","Barcha tariflarni solishtirish","Сравнить все тарифы"],
    ["Checkout is disabled","To‘lovni rasmiylashtirish o‘chirilgan","Оформление заказа отключено"],
    ["Pay (disabled in demo)","To‘lash (demo rejimida o‘chirilgan)","Оплатить (отключено в демо)"],
    ["Back to proposed pricing","Taklif etilgan narxlarga qaytish","Вернуться к предлагаемым ценам"],
    ["Upgrade","Tarifni yangilash","Обновить тариф"],
    ["Plan upgrades are not available yet. Nothing on this page changes your workspace.","Tarifni yangilash hozircha mavjud emas. Bu sahifadagi hech narsa ish maydoningizni o‘zgartirmaydi.","Обновление тарифов пока недоступно. Ничего на этой странице не изменит ваше рабочее пространство."],
    ["Upgrades are not available yet","Tarifni yangilash hozircha mavjud emas","Обновление тарифов пока недоступно"],
    ["Upgrade (disabled in demo)","Yangilash (demo rejimida o‘chirilgan)","Обновить (отключено в демо)"],
    ["Compare proposed plans","Taklif etilgan tariflarni solishtirish","Сравнить предлагаемые тарифы"],
    ["Subscription","Obuna","Подписка"],
    ["No paid subscriptions exist. Every workspace currently uses AIVANTA without a plan or charge.","Hozircha pullik obunalar mavjud emas. Barcha ish maydonlari AIVANTA’dan tarif va to‘lovsiz foydalanmoqda.","Платных подписок пока нет. Все рабочие пространства сейчас используют AIVANTA без тарифа и оплаты."],
    ["Subscription status","Obuna holati","Статус подписки"],
    ["Not subscribed","Obuna mavjud emas","Нет подписки"],
    ["Paid subscriptions are not offered yet.","Pullik obunalar hali taklif etilmaydi.","Платные подписки пока не предлагаются."],
    ["RENEWAL","YANGILANISH","ПРОДЛЕНИЕ"],
    ["There is no renewal date and no automatic charge.","Yangilanish sanasi va avtomatik to‘lov mavjud emas.","Нет даты продления и автоматического списания."],
    ["CANCEL","BEKOR QILISH","ОТМЕНА"],
    ["Not needed","Kerak emas","Не требуется"],
    ["There is nothing to cancel because nothing is billed.","Hech narsa uchun to‘lov olinmayotgani sababli bekor qiladigan obuna yo‘q.","Отменять нечего, поскольку оплата не взимается."],
    ["All connected.","Barchasi ulangan.","Все подключено."],
    ["Plans","Tariflar","Тарифы"],
    ["Reset password","Parolni tiklash","Сбросить пароль"],
    ["Forgot password?","Parolni unutdingizmi?","Забыли пароль?"],
    ["Pricing","Narxlar","Цены"],
    ["Plan details ↗","Tarif tafsilotlari ↗","Подробнее о тарифе ↗"],
    ["Connect your channels","Kanallaringizni ulang","Подключите каналы"],
    ["Connect your social accounts...","Ijtimoiy tarmoq akkauntlaringizni ulang...","Подключите аккаунты соцсетей..."],
    ["Token expired","Token muddati tugagan","Срок действия токена истёк"],
    ["Reconnect","Qayta ulang","Подключить заново"],
    ["Edit account settings","Akkaunt sozlamalarini tahrirlash","Изменить настройки аккаунта"],
    ["Save changes","O‘zgarishlarni saqlash","Сохранить изменения"],
    ["Setup guide","Sozlash qo‘llanmasi","Руководство по настройке"],
    ["Set up","Sozlash","Настроить"],
    ["System diagnostics","Tizim diagnostikasi","Диагностика системы"],
    ["Marketing performance","Marketing natijalari","Результаты маркетинга"],
    ["Publishing activity","Nashr faolligi","Активность публикаций"],
    ["Optimization signals","Optimallashtirish signallari","Сигналы оптимизации"],
    ["Delivery by platform","Platformalar bo‘yicha yetkazish","Доставка по платформам"],
    ["Top campaigns","Eng yaxshi kampaniyalar","Лучшие кампании"],
    ["Client Copilot ✦","Mijoz Copilot’i ✦","Copilot клиента ✦"],
    ["AI Social & Media Manager ✦","AI ijtimoiy tarmoq va media menejeri ✦","AI-менеджер соцсетей и медиа ✦"],
    ["Campaign command center","Kampaniyalarni boshqarish markazi","Центр управления кампаниями"],
    ["Run system check","Tizimni tekshirish","Проверить систему"],
    ["Refresh analytics","Tahlillarni yangilash","Обновить аналитику"],
    ["Analyze client ✦","Mijozni tahlil qilish ✦","Анализ клиента ✦"],
    ["Create & save AI draft ✦","AI qoralamasini yaratish va saqlash ✦","Создать и сохранить AI-черновик ✦"],
    ["Propose changes ✦","O‘zgarishlarni taklif qilish ✦","Предложить изменения ✦"],
    ["Create campaign","Kampaniya yaratish","Создать кампанию"],
    ["New campaign","Yangi kampaniya","Новая кампания"],
    ["Generate with AI ✦","AI yordamida yaratish ✦","Создать с помощью AI ✦"],
    ["Saved brand versions","Saqlangan brend versiyalari","Сохранённые версии бренда"],
    ["Restore","Tiklash","Восстановить"],
    ["Create free vector logo ✦","Bepul vektor logotip yaratish ✦","Создать бесплатный векторный логотип ✦"],
    ["IMAGE GENERATOR","RASM GENERATORI","ГЕНЕРАТОР ИЗОБРАЖЕНИЙ"],
    ["VIDEO PLANNER","VIDEO REJALASHTIRGICHI","ПЛАНИРОВЩИК ВИДЕО"],
    ["Other","Boshqa","Другое"],
    ["1:1 · Square (Feed)","1:1 · Kvadrat (Lenta)","1:1 · Квадрат (Лента)"],
    ["YouTube long-form","YouTube uzun video","Длинное видео YouTube"],
    ["identika","identifikatsiya","айдентика"],
    ["identity","identifikatsiya","идентичность"],
    ["7 social platforms supported","7 ta ijtimoiy tarmoq qo‘llab-quvvatlanadi","Поддерживается 7 социальных платформ"],

    ["Your current plan does not include {feature}.","Joriy tarifingizda {feature} mavjud emas.","В ваш текущий тариф не входит функция «{feature}»."],
    ["You have reached your plan limit for {feature}.","{feature} bo‘yicha tarif limitingiz tugadi.","Вы исчерпали лимит тарифа для функции «{feature}»."],
    ["Current plan","Joriy tarif","Текущий тариф"],
    ["Recommended plan","Tavsiya etilgan tarif","Рекомендуемый тариф"],
    ["Upgrade to unlock this feature","Bu imkoniyatni ochish uchun tarifni yangilang","Перейдите на другой тариф, чтобы открыть эту функцию"],
    ["Upgrade your plan to continue","Davom etish uchun tarifni yangilang","Обновите тариф, чтобы продолжить"],
    ["Plan limit reached","Tarif limiti tugadi","Лимит тарифа исчерпан"],
    ["View plans","Tariflarni ko‘rish","Посмотреть тарифы"],
    ["Not now","Hozir emas","Не сейчас"],
    ["Monthly limit: {used} / {limit}","Oylik limit: {used} / {limit}","Месячный лимит: {used} / {limit}"],
    ["No higher plan is available. Your allowance resets at the start of the next billing period.","Yuqoriroq tarif mavjud emas. Limitingiz keyingi hisob-kitob davri boshida yangilanadi.","Более высокого тарифа нет. Лимит обновится в начале следующего расчётного периода."],

    ["AI generation","AI generatsiya","Генерация ИИ"],
    ["AI image generation","AI rasm yaratish","Генерация изображений ИИ"],
    ["AI video generation","AI video yaratish","Генерация видео ИИ"],
    ["AI story generation","AI story yaratish","Генерация историй ИИ"],
    ["Additional Brand Profiles","Qo‘shimcha Brand Profile","Дополнительные профили бренда"],
    ["Automated social publishing","Ijtimoiy tarmoqlarga avtomatik joylash","Автоматическая публикация в соцсетях"],
    ["Marketing analytics and reports","Marketing tahlili va hisobotlar","Маркетинговая аналитика и отчёты"],
    ["Competitor analysis","Raqobatchilar tahlili","Анализ конкурентов"],
    ["Multi-account management","Bir nechta akkauntni boshqarish","Управление несколькими аккаунтами"],
    ["Advanced analytics","Kengaytirilgan tahlil","Расширенная аналитика"],
    ["Priority AI generation","Ustuvor AI generatsiya","Приоритетная генерация ИИ"],
    ["Custom AI agents","Maxsus AI agentlar","Пользовательские AI-агенты"],
    ["{price} / month","Oyiga {price}","{price} / мес."],

    // 404, Admin, Agents, Analytics, Billing Admin, Checkout, Plans, Platform, Reset Password
    ["Page not found — AIVANTA","Sahifa topilmadi — AIVANTA","Страница не найдена — AIVANTA"],
    ["This page isn't in our signal.","Bu sahifa topilmadi.","Эта страница не найдена."],
    ["Access denied.","Kirish rad etildi.","Доступ запрещён."],
    ["Good to see you back.","Xush kelibsiz.","С возвращением."],
    ["AI cost management.","AI xarajatlarini boshqarish.","Управление расходами ИИ."],
    ["What would you like to do?","Nima qilmoqchisiz?","Что вы хотите сделать?"],
    ["Social moderation","Ijtimoiy moderatsiya","Модерация соцсетей"],
    ["Social accounts","Ijtimoiy akkauntlar","Социальные аккаунты"],
    ["YouTube Analytics","YouTube tahlili","Аналитика YouTube"],
    ["Workspace monthly budget","Ish maydoni oylik byudjeti","Месячный бюджет рабочего пространства"],
    ["AI Agent Manager.","AI agentlar boshqaruvi.","Менеджер AI-агентов."],
    ["Administrator sign in","Administrator kirishi","Вход администратора"],
    ["Administrator access required","Administrator huquqi talab qilinadi","Требуются права администратора"],
    ["Your agents","Agentlaringiz","Ваши агенты"],
    ["Create an agent","Agent yaratish","Создать агента"],
    ["Run an agent","Agentni ishga tushirish","Запустить агента"],
    ["Execution history","Bajarilish tarixi","История запусков"],
    ["Workspace analytics.","Ish maydoni tahlili.","Аналитика рабочего пространства."],
    ["Open Marketing Analytics","Marketing tahlilini ochish","Открыть маркетинговую аналитику"],
    ["Sign in to your AIVANTA workspace to view real-time post creation, delivery completion, and channel metrics.","Real vaqtda post yaratish, nashr holati va kanal ko‘rsatkichlarini ko‘rish uchun AIVANTA ish maydoningizga kiring.","Войдите в рабочее пространство AIVANTA, чтобы видеть создание постов, статус публикаций и метрики каналов в реальном времени."],
    ["Billing & reconciliation","Hisob-kitob va solishtirish","Биллинг и сверка"],
    ["Recent payment orders","So‘nggi to‘lov buyurtmalari","Недавние платёжные заказы"],
    ["Import merchant CSV","Merchant CSV import qilish","Импорт CSV от провайдера"],
    ["Latest imported transactions","So‘nggi import qilingan tranzaksiyalar","Последние импортированные транзакции"],
    ["Findings requiring review","Tekshiruv talab qiladigan topilmalar","Несоответствия, требующие проверки"],
    ["Choose how to pay.","To‘lov usulini tanlang.","Выберите способ оплаты."],
    ["Sign in to continue","Davom etish uchun kiring","Войдите, чтобы продолжить"],
    ["Choose a payment provider","To‘lov provayderini tanlang","Выберите платёжного провайдера"],
    ["Payment order created","To‘lov buyurtmasi yaratildi","Платёжный заказ создан"],
    ["Checking payment…","To‘lov tekshirilmoqda…","Проверка оплаты…"],
    ["Select your workspace, plan and payment provider. You can choose a different provider for every renewal.","Ish maydoni, tarif va to‘lov provayderini tanlang. Har bir uzaytirishda boshqa provayderni tanlashingiz mumkin.","Выберите рабочее пространство, тариф и платёжного провайдера. При каждом продлении можно выбрать другого провайдера."],
    ["Plans and usage limits","Tariflar va foydalanish limitlari","Тарифы и лимиты использования"],
    ["Choose the AIVANTA plan that fits your team. Checkout shows the exact invoice amount before you continue to the selected payment provider.","Jamoangizga mos AIVANTA tarifini tanlang. To‘lov sahifasi provayderga o‘tishdan oldin aniq summani ko‘rsatadi.","Выберите тариф AIVANTA для вашей команды. Перед переходом к платёжному провайдеру отобразится точная сумма счёта."],
    ["Free includes one editable Brand Profile. AI generation, scheduled publishing and AI media quotas require a paid plan.","Bepul tarif bitta tahrirlanadigan Brand Profile beradi. AI generatsiya, rejalashtirilgan nashr va AI media limitlari pullik tarifni talab qiladi.","Бесплатный тариф включает один редактируемый профиль бренда. Генерация ИИ, отложенные публикации и лимиты AI-медиа требуют платного тарифа."],
    ["Platform overview.","Platforma haqida umumiy ma’lumot.","Обзор платформы."],
    ["Recent agent runs","So‘nggi agent ishga tushirishlari","Последние запуски агентов"],
    ["Registered agents","Ro‘yxatdan o‘tgan agentlar","Зарегистрированные агенты"],
    ["Workspaces","Ish maydonlari","Рабочие пространства"],
    ["Reset your password.","Parolni tiklash.","Сброс пароля."],
    ["Send reset link","Tiklash havolasini yuborish","Отправить ссылку для сброса"],
    ["Set a new password","Yangi parol o‘rnatish","Установить новый пароль"],
    ["Enter your account email and we will send a password recovery link.","Akkauntingiz elektron pochtasini kiriting — parolni tiklash havolasini yuboramiz.","Введите email вашего аккаунта, и мы отправим ссылку для восстановления пароля."],
    ["Choose a strong password with at least 8 characters.","Kamida 8 ta belgidan iborat mustahkam parol tanlang.","Выберите надёжный пароль длиной не менее 8 символов."],
    ["access.","kirishi.","доступ."],
    ["Access","Kirish","Доступ"],
    ["denied.","rad etildi.","запрещён."],
    ["Good to see you","Xush kelibsiz,","С возвращением,"],
    ["back.","qaytganingizdan xursandmiz.","рады видеть вас."],
    ["AI cost","AI xarajatlarini","Управление расходами"],
    ["management.","boshqarish.","ИИ."],
    ["AI Agent","AI agentlar","Менеджер"],
    ["Manager.","boshqaruvi.","AI-агентов."],
    ["analytics.","tahlili.","аналитика."],
    ["overview.","umumiy ko‘rinishi.","обзор."],
    ["Reset your","Parolingizni","Сброс вашего"],
    ["password.","tiklang.","пароля."],
  ];

  const DICTIONARY = Object.fromEntries(ROWS.map(([en, uz, ru]) => [en, { uz, en, ru }]));
  const IGNORE = [
    "#feed", "#storiesStrip", "#momentsFeed", "#savedFeed", "#creatorGrid",
    ".user-generated", ".post-content", ".story-content", "[data-no-translate]"
  ].join(",");

  let language = "uz";
  let observer = null;
  const originalText = new WeakMap();
  const originalAttributes = new WeakMap();
  let scheduled = false;

  function normalize(value) { return String(value || "").replace(/\s+/g, " ").trim(); }
  function translate(value) {
    const original = normalize(value);
    const entry = DICTIONARY[original];
    return entry ? entry[language] : value;
  }
  function ignored(node) {
    const parent = node.parentElement;
    if (!parent) return true;
    if (parent.closest("script,style,noscript,code,pre,textarea,[contenteditable='true']")) return true;
    if (parent.closest(IGNORE)) return true;
    return false;
  }
  function translateTextNode(node) {
    if (!node || node.nodeType !== Node.TEXT_NODE || ignored(node)) return;
    if (!originalText.has(node)) originalText.set(node, node.nodeValue);
    const current = originalText.get(node);
    const trimmed = normalize(current);
    if (!trimmed) return;
    const entry = DICTIONARY[trimmed];
    if (!entry) return;
    const leading = current.match(/^\s*/)?.[0] || "";
    const trailing = current.match(/\s*$/)?.[0] || "";
    const nextValue = leading + entry[language] + trailing;
    if (node.nodeValue !== nextValue) node.nodeValue = nextValue;
  }
  function translateElement(element) {
    if (!(element instanceof Element)) return;
    if (element.matches(IGNORE) || element.closest(IGNORE)) return;
    if (element.matches("input,button,select,option,textarea,meta")) {
      ["placeholder", "aria-label", "title", "content"].forEach(attr => {
        const saved = originalAttributes.get(element) || {};
        if (!(attr in saved) || (saved[attr] === null && element.getAttribute(attr) !== null)) saved[attr] = element.getAttribute(attr);
        originalAttributes.set(element, saved);
        const value = saved[attr];
        if (value && DICTIONARY[normalize(value)]) {
          const nextValue = DICTIONARY[normalize(value)][language];
          if (element.getAttribute(attr) !== nextValue) element.setAttribute(attr, nextValue);
        }
      });
    } else {
      ["aria-label", "title", "content"].forEach(attr => {
        const saved = originalAttributes.get(element) || {};
        if (!(attr in saved) || (saved[attr] === null && element.getAttribute(attr) !== null)) saved[attr] = element.getAttribute(attr);
        originalAttributes.set(element, saved);
        const value = saved[attr];
        if (value && DICTIONARY[normalize(value)]) {
          const nextValue = DICTIONARY[normalize(value)][language];
          if (element.getAttribute(attr) !== nextValue) element.setAttribute(attr, nextValue);
        }
      });
    }
    if (element.tagName === "TITLE" && DICTIONARY[normalize(element.textContent)]) {
      element.textContent = DICTIONARY[normalize(element.textContent)][language];
    }
    element.childNodes.forEach(child => {
      if (child.nodeType === Node.TEXT_NODE) translateTextNode(child);
      else if (child.nodeType === Node.ELEMENT_NODE) translateElement(child);
    });
  }
  function applyTranslations() {
    if (!document.body) return;
    document.documentElement.lang = language;
    translateElement(document.body);
    document.querySelectorAll("meta[content]").forEach(translateElement);
    const title = document.querySelector("title");
    if (title) {
      const raw = title.getAttribute("data-i18n-source") || title.textContent;
      if (!title.dataset.i18nSource) title.dataset.i18nSource = raw;
      const entry = DICTIONARY[normalize(title.dataset.i18nSource)];
      if (entry && title.textContent !== entry[language]) title.textContent = entry[language];
    }
  }
  function scheduleApply() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; applyTranslations(); });
  }
  function setLanguage(next, options = {}) {
    if (!SUPPORTED.includes(next)) return;
    language = next;
    try { localStorage.setItem(STORAGE_KEY, language); } catch (_) {}
    if (options.persist !== false && preferenceUserId && preferenceReady) persistAccountPreference(preferenceUserId);
    applyTranslations();
    updateSwitcher();
    window.dispatchEvent(new CustomEvent("aivanta:languagechange", { detail: { language } }));
  }
  function getLanguage() { return language; }
  function t(key, vars = {}) {
    const entry = DICTIONARY[normalize(key)];
    let result = entry ? entry[language] : key;
    Object.entries(vars).forEach(([name, value]) => { result = result.replaceAll("{" + name + "}", String(value)); });
    return result;
  }
  function updateSwitcher() {
    const select = document.getElementById("aivanta-language-select");
    if (select && select.value !== language) select.value = language;
  }
  function mountSwitcher() {
    if (document.getElementById("aivanta-language-switcher")) return;
    const wrap = document.createElement("div");
    wrap.id = "aivanta-language-switcher";
    wrap.innerHTML = '<label for="aivanta-language-select">🌐 <span data-language-label>Til</span></label><select id="aivanta-language-select" aria-label="Choose language"><option value="uz">O‘zbekcha</option><option value="en">English</option><option value="ru">Русский</option></select>';
    const style = document.createElement("style");
    style.textContent = '#aivanta-language-switcher{position:fixed;right:12px;bottom:calc(76px + env(safe-area-inset-bottom));z-index:2147483000;display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid #51466f;border-radius:12px;background:rgba(15,14,26,.96);color:#f4f1ff;box-shadow:0 8px 28px #0008;font:600 12px system-ui,sans-serif;backdrop-filter:blur(12px)}#aivanta-language-switcher label{display:flex;align-items:center;gap:5px}#aivanta-language-switcher select{max-width:112px;border:1px solid #51466f;border-radius:8px;background:#211d32;color:#fff;padding:7px 8px;font:600 12px system-ui,sans-serif}#aivanta-language-switcher select:focus{outline:2px solid #9272ff;outline-offset:2px}@media(max-width:560px){#aivanta-language-switcher{right:10px;bottom:calc(76px + env(safe-area-inset-bottom));padding:6px 8px}#aivanta-language-switcher label{font-size:0}#aivanta-language-switcher label:first-letter{font-size:12px}}';
    document.head.appendChild(style);
    document.body.appendChild(wrap);
    wrap.querySelector("select").addEventListener("change", event => setLanguage(event.target.value));
    updateSwitcher();
  }

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (SUPPORTED.includes(saved)) language = saved;
  } catch (_) {}

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else start();


  let planUpgradeDialog = null;
  function showPlanUpgrade(payload) {
    if (!payload || !document.body) return;
    if (!planUpgradeDialog) {
      const style = document.createElement("style");
      style.textContent = "#aivanta-plan-upgrade{position:fixed;inset:0;z-index:2147483600;display:grid;place-items:center;padding:20px;background:rgba(5,5,12,.76);backdrop-filter:blur(10px)}#aivanta-plan-upgrade[hidden]{display:none}#aivanta-plan-upgrade .plan-upgrade-card{width:min(440px,100%);padding:26px;border:1px solid #51466f;border-radius:22px;background:#151321;color:#f7f4ff;box-shadow:0 24px 80px #0009;font:500 14px/1.55 system-ui,sans-serif}#aivanta-plan-upgrade h2{margin:0 0 10px;font:700 24px/1.15 system-ui,sans-serif}#aivanta-plan-upgrade p{color:#c9c2d9}#aivanta-plan-upgrade .plan-upgrade-row{display:flex;justify-content:space-between;gap:16px;padding:12px 0;border-top:1px solid #393348}#aivanta-plan-upgrade .plan-upgrade-actions{display:flex;gap:10px;margin-top:20px}#aivanta-plan-upgrade button,#aivanta-plan-upgrade a{flex:1;text-align:center;border:0;border-radius:12px;padding:12px 14px;font:700 13px system-ui,sans-serif;text-decoration:none;cursor:pointer}#aivanta-plan-upgrade a{background:linear-gradient(110deg,#8b5cf6,#6d4aff);color:white}#aivanta-plan-upgrade button{background:#292538;color:#e9e3f7}";
      document.head.appendChild(style);
      planUpgradeDialog = document.createElement("div");
      planUpgradeDialog.id = "aivanta-plan-upgrade";
      planUpgradeDialog.hidden = true;
      planUpgradeDialog.innerHTML = '<section class="plan-upgrade-card" role="dialog" aria-modal="true" aria-labelledby="aivanta-plan-upgrade-title"><h2 id="aivanta-plan-upgrade-title"></h2><p data-upgrade-description></p><div class="plan-upgrade-row"><span data-current-label></span><strong data-current-value></strong></div><div class="plan-upgrade-row" data-recommended-row><span data-recommended-label></span><strong data-recommended-value></strong></div><p data-upgrade-usage></p><div class="plan-upgrade-actions"><a data-upgrade-link></a><button type="button" data-upgrade-close></button></div></section>';
      planUpgradeDialog.addEventListener("click", event => { if (event.target === planUpgradeDialog || event.target.closest("[data-upgrade-close]")) planUpgradeDialog.hidden = true; });
      document.body.appendChild(planUpgradeDialog);
      document.addEventListener("keydown", event => { if (event.key === "Escape" && planUpgradeDialog) planUpgradeDialog.hidden = true; });
    }
    const t = (key, vars) => window.AIVANTA_I18N?.t(key, vars) || key;
    const current = payload.current_plan || {};
    const recommended = payload.recommended_plan || null;
    const locked = ["feature_not_included","subscription_inactive"].includes(payload.reason);
    const feature = t(payload.feature || "AI generation");
    planUpgradeDialog.querySelector("h2").textContent = locked ? t("Upgrade to unlock this feature") : recommended ? t("Upgrade your plan to continue") : t("Plan limit reached");
    planUpgradeDialog.querySelector("[data-upgrade-description]").textContent = t("Your current plan does not include {feature}.", {feature});
    if (!locked) planUpgradeDialog.querySelector("[data-upgrade-description]").textContent = t("You have reached your plan limit for {feature}.", {feature});
    planUpgradeDialog.querySelector("[data-current-label]").textContent = t("Current plan");
    planUpgradeDialog.querySelector("[data-current-value]").textContent = current.name || "—";
    planUpgradeDialog.querySelector("[data-recommended-label]").textContent = t("Recommended plan");
    planUpgradeDialog.querySelector("[data-recommended-value]").textContent = recommended ? recommended.name + " · " + t("{price} / month", {price:"$" + Number(recommended.monthly_usd || 0)}) : t("No higher plan is available. Your allowance resets at the start of the next billing period.");
    planUpgradeDialog.querySelector("[data-recommended-row]").hidden = !recommended;
    planUpgradeDialog.querySelector("[data-upgrade-usage]").textContent = payload.usage ? t("Monthly limit: {used} / {limit}", {used:payload.usage.used,limit:payload.usage.limit}) : (!recommended ? t("No higher plan is available. Your allowance resets at the start of the next billing period.") : "");
    const link = planUpgradeDialog.querySelector("[data-upgrade-link]");
    link.textContent = t("View plans");
    link.href = payload.plan_url || "/pricing.html";
    planUpgradeDialog.querySelector("[data-upgrade-close]").textContent = t("Not now");
    planUpgradeDialog.hidden = false;
  }
  function installPlanUpgradeInterceptor() {
    if (window.__aivantaPlanUpgradeFetchInstalled || typeof window.fetch !== "function") return;
    window.__aivantaPlanUpgradeFetchInstalled = true;
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await nativeFetch(...args);
      try {
        const url = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
        if (url.includes("/.netlify/functions/") && response.status >= 400) {
          const payload = await response.clone().json().catch(() => null);
          if (payload?.upgrade && ["PLAN_UPGRADE_REQUIRED","PLAN_LIMIT_REACHED"].includes(payload.code)) {
            showPlanUpgrade(payload.upgrade);
            const locked = ["feature_not_included","subscription_inactive"].includes(payload.upgrade.reason);
            const feature = window.AIVANTA_I18N?.t(payload.upgrade.feature || "AI generation") || payload.upgrade.feature || "AI generation";
            payload.error = window.AIVANTA_I18N?.t(
              locked ? "Your current plan does not include {feature}." : "You have reached your plan limit for {feature}.",
              { feature }
            ) || payload.error;
            const headers = new Headers(response.headers);
            headers.delete("content-length");
            headers.delete("content-encoding");
            headers.set("content-type", "application/json; charset=utf-8");
            return new Response(JSON.stringify(payload), {
              status: response.status, statusText: response.statusText, headers
            });
          }
        }
      } catch (_) {}
      return response;
    };
  }

  function start() {
    initializeAccountPreferenceSync();
    installPlanUpgradeInterceptor();
    applyTranslations();
    mountSwitcher();
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => scheduleApply());
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    updateSwitcher();
  }

  // Wave 4.4 Creative Studio & Plans complete UZ/RU/EN coverage
  [
  [
    "AIVANTA · PLANS",
    "AIVANTA · TARIFLAR",
    "AIVANTA · ТАРИФЫ"
  ],
  [
    "Billing navigation",
    "To‘lov bo‘limlari",
    "Навигация по оплате"
  ],
  [
    "Preliminary reference tariff schedule. Paid billing activates once merchant payment provider keys are connected; checkout always displays the confirmed final invoice before payment.",
    "Dastlabki ma’lumotnoma tarif jadvali. Pullik to‘lovlar savdogar to‘lov provayderi kalitlari ulangach faollashadi; to‘lov sahifasida to‘lovdan oldin yakuniy tasdiqlangan hisob-faktura ko‘rsatiladi.",
    "Предварительная справочная сетка тарифов. Платный биллинг активируется после подключения ключей платёжных провайдеров; на странице оплаты всегда отображается итоговый подтверждённый счёт."
  ],
  [
    "Indicative USD reference pricing (subject to merchant checkout confirmation). Activation applies to the first paid invoice once billing is enabled; local currency totals are converted at checkout.",
    "Taxminiy USD ma’lumotnoma narxlari (to‘lov sahifasida tasdiqlanadi). Faollashtirish to‘lovi pullik billing yoqilgach birinchi hisob-fakturaga qo‘shiladi; mahalliy valyuta summasi to‘lov paytida hisoblanadi.",
    "Ориентировочные справочные цены в USD (подтверждаются при оплате). Активация включается в первый оплачиваемый счёт после запуска биллинга; сумма в местной валюте рассчитывается на этапе оплаты."
  ],
  [
    "AIVANTA · Create",
    "AIVANTA · Yaratish",
    "AIVANTA · Создание"
  ],
  [
    "MARKETING OS · CREATIVE PRODUCTION",
    "AIVANTA · KREATIV STUDIYA",
    "AIVANTA · КРЕАТИВНАЯ СТУДИЯ"
  ],
  [
    "Make every idea",
    "Har bir g‘oyani",
    "Превратите каждую идею"
  ],
  [
    "production-ready.",
    "tayyor kontentga aylantiring.",
    "в готовый продакшн."
  ],
  [
    "Generate branded images, campaign creatives and structured video plans. Review every asset before it enters your publishing workflow.",
    "Brend uslubidagi rasmlar, kampaniya kreativlari va tuzilgan video rejalar yarating. Har bir materialni nashr jarayoniga qo‘shishdan oldin tekshiring.",
    "Создавайте брендированные изображения, рекламные креативы и структурированные видеопланы. Проверяйте каждый материал перед публикацией."
  ],
  [
    "IMAGE GENERATOR",
    "RASM GENERATORI",
    "ГЕНЕРАТОР ИЗОБРАЖЕНИЙ"
  ],
  [
    "Create an image",
    "Rasm yaratish",
    "Создать изображение"
  ],
  [
    "Asset title",
    "Material nomi",
    "Название материала"
  ],
  [
    "Summer campaign hero",
    "Yozgi kampaniya bosh tasviri",
    "Главный баннер летней кампании"
  ],
  [
    "Asset type",
    "Material turi",
    "Тип материала"
  ],
  [
    "Ad creative",
    "Reklama kreativi",
    "Рекламный креатив"
  ],
  [
    "Social template",
    "Ijtimoiy tarmoq shabloni",
    "Шаблон для соцсетей"
  ],
  [
    "Banner",
    "Banner",
    "Баннер"
  ],
  [
    "Product photography",
    "Mahsulot fotosurati",
    "Предметная фотография"
  ],
  [
    "Logo concept",
    "Logotip konsepsiyasi",
    "Концепция логотипа"
  ],
  [
    "Other",
    "Boshqa",
    "Другое"
  ],
  [
    "Format / Aspect ratio",
    "Format / Tomonlar nisbati",
    "Формат / Соотношение сторон"
  ],
  [
    "1:1 · Square (Feed)",
    "1:1 · Kvadrat (Lenta)",
    "1:1 · Квадрат (Лента)"
  ],
  [
    "4:5 · Portrait (Instagram / FB)",
    "4:5 · Portret (Instagram / FB)",
    "4:5 · Портрет (Instagram / FB)"
  ],
  [
    "9:16 · Vertical (Reels / Shorts)",
    "9:16 · Vertikal (Reels / Shorts)",
    "9:16 · Вертикальный (Reels / Shorts)"
  ],
  [
    "16:9 · Landscape (YouTube / Banner)",
    "16:9 · Gorizontal (YouTube / Banner)",
    "16:9 · Горизонтальный (YouTube / Баннер)"
  ],
  [
    "Creative brief / image prompt",
    "Kreativ topshiriq / rasm prompti",
    "Креативный бриф / промпт изображения"
  ],
  [
    "Describe the subject, composition, lighting, visual style, aspect ratio and brand colors…",
    "Obyekt, kompozitsiya, yoritish, vizual uslub, format va brend ranglarini tasvirlang…",
    "Опишите объект, композицию, освещение, визуальный стиль, формат и цвета бренда…"
  ],
  [
    "Generate image ↗",
    "Rasm yaratish ↗",
    "Сгенерировать изображение ↗"
  ],
  [
    "Images are saved in private storage and require review before use. Provider availability depends on your Gemini account and configured model.",
    "Rasmlar yopiq omborda saqlanadi va foydalanishdan oldin tekshiruvdan o‘tadi. Provayder ishlashi Gemini hisobingiz va sozlangan modelga bog‘liq.",
    "Изображения сохраняются в приватном хранилище и требуют проверки перед публикацией. Доступность зависит от вашего аккаунта Gemini и выбранной модели."
  ],
  [
    "VIDEO PLANNER",
    "VIDEO REJALOVCHI",
    "ПЛАНИРОВЩИК ВИДЕО"
  ],
  [
    "Plan a video",
    "Video rejalashtirish",
    "Спланировать видео"
  ],
  [
    "Video title",
    "Video nomi",
    "Название видео"
  ],
  [
    "A 50-minute brand documentary",
    "50 daqiqalik brend hujjatli filmi",
    "50-минутный документальный фильм о бренде"
  ],
  [
    "Target runtime (minutes)",
    "Maqsadli davomiylik (daqiqa)",
    "Целевая длительность (минуты)"
  ],
  [
    "Format",
    "Format",
    "Формат"
  ],
  [
    "YouTube long-form",
    "YouTube uzun video",
    "YouTube длинное видео"
  ],
  [
    "YouTube Shorts",
    "YouTube Shorts",
    "YouTube Shorts"
  ],
  [
    "Instagram Reels",
    "Instagram Reels",
    "Instagram Reels"
  ],
  [
    "TikTok",
    "TikTok",
    "TikTok"
  ],
  [
    "Explainer",
    "Tushuntiruvchi video",
    "Объясняющее видео"
  ],
  [
    "Product story",
    "Mahsulot hikoyasi",
    "История продукта"
  ],
  [
    "Documentary",
    "Hujjatli film",
    "Документальный фильм"
  ],
  [
    "Optional background music",
    "Ixtiyoriy fon musiqasi",
    "Фоновая музыка (необязательно)"
  ],
  [
    "No background music",
    "Fon musiqasisiz",
    "Без фоновой музыки"
  ],
  [
    "Select an approved MP3/WAV asset already stored for this client.",
    "Ushbu mijoz uchun saqlangan tasdiqlangan MP3/WAV audioni tanlang.",
    "Выберите одобренный MP3/WAV файл из библиотеки этого клиента."
  ],
  [
    "Brief",
    "Topshiriq (brif)",
    "Бриф"
  ],
  [
    "Audience, message, story, tone, CTA and key information…",
    "Auditoriya, asosiy xabar, syujet, ohang, chaqiriq (CTA) va muhim ma’lumotlar…",
    "Аудитория, ключевое сообщение, сюжет, тон, CTA и важная информация…"
  ],
  [
    "Create storyboard ↗",
    "Storyboard yaratish ↗",
    "Создать раскадровку ↗"
  ],
  [
    "Generate a timed storyboard, then queue batches of up to 10 eight-second clips. AIVANTA submits one clip every two minutes and stops at the selected cap; each batch requires one explicit cost confirmation. Actual credit use depends on the model and settings. Approve every clip before assembling the final MP4. Final assembly can generate AI narration, burn timed subtitles and mix an approved background music track. Configure ElevenLabs voice secrets in GitHub Actions.",
    "Vaqtga bog‘langan storyboard yarating, so‘ngra 10 tagacha 8 soniyalik kliplar partiyasini navbatga qo‘ying. Har bir partiya xarajatni aniq tasdiqlashni talab qiladi. Yakuniy MP4 yig‘ishdan oldin har bir klipni tasdiqlang; yig‘ish paytida AI ovoz, subtitr va tasdiqlangan fon musiqasini qo‘shish mumkin.",
    "Создайте раскадровку с таймингом, затем поставьте в очередь партии до 10 клипов по 8 секунд. Каждая партия требует явного подтверждения стоимости. Одобрите каждый клип перед сборкой финального MP4 с AI-озвучкой, субтитрами и фоновой музыкой."
  ],
  [
    "ASSET LIBRARY",
    "MATERIALLAR KUTUBXONASI",
    "БИБЛИОТЕКА МАТЕРИАЛОВ"
  ],
  [
    "Creative assets",
    "Kreativ materiallar",
    "Креативные материалы"
  ],
  [
    "Refresh",
    "Yangilash",
    "Обновить"
  ],
  [
    "YOUR MEDIA",
    "SIZNING MEDIANGIZ",
    "ВАШИ МЕДИАФАЙЛЫ"
  ],
  [
    "Upload from your device",
    "Qurilmadan yuklash",
    "Загрузить с устройства"
  ],
  [
    "Choose an image or MP4 video from your phone or computer. Files stay private in this client’s library until approved.",
    "Telefon yoki kompyuterdan rasm yoki MP4 video tanlang. Fayllar tasdiqlanmaguncha mijoz kutubxonasida yopiq holda saqlanadi.",
    "Выберите изображение или MP4-видео с телефона или компьютера. Файлы остаются приватными в библиотеке клиента до одобрения."
  ],
  [
    "Image or video (PNG, JPG, WebP, MP4 · max 100 MB)",
    "Rasm yoki video (PNG, JPG, WebP, MP4 · maks. 100 MB)",
    "Изображение или видео (PNG, JPG, WebP, MP4 · макс. 100 МБ)"
  ],
  [
    "Asset title (optional)",
    "Material nomi (ixtiyoriy)",
    "Название материала (необязательно)"
  ],
  [
    "Campaign video / product photo",
    "Kampaniya videosi / mahsulot rasmi",
    "Видео кампании / фото продукта"
  ],
  [
    "Upload image or video",
    "Rasm yoki video yuklash",
    "Загрузить изображение или видео"
  ],
  [
    "Upload background music (MP3/WAV, max 3 MB)",
    "Fon musiqasini yuklash (MP3/WAV, maks. 3 MB)",
    "Загрузить фоновую музыку (MP3/WAV, макс. 3 МБ)"
  ],
  [
    "Track title",
    "Trek nomi",
    "Название трека"
  ],
  [
    "Brand ambient soundtrack",
    "Brend fon musiqasi",
    "Фирменный фоновый саундтрек"
  ],
  [
    "Upload music",
    "Musiqa yuklash",
    "Загрузить музыку"
  ],
  [
    "Select a client to load assets.",
    "Materiallarni yuklash uchun mijozni tanlang.",
    "Выберите клиента, чтобы загрузить материалы."
  ],
  [
    "No creative assets yet.",
    "Hozircha kreativ materiallar yo‘q.",
    "Креативных материалов пока нет."
  ],
  [
    "Choose a client.",
    "Mijozni tanlang.",
    "Выберите клиента."
  ],
  [
    "Video Editing Workspace",
    "Video tahrirlash maydoni",
    "Студия видеомонтажа"
  ],
  [
    "VIDEO EDITING WORKSPACE",
    "VIDEO TAHRIRLASH MAYDONI",
    "СТУДИЯ ВИДЕОМОНТАЖА"
  ],
  [
    "Reels, Shorts & Video Timeline Studio",
    "Reels, Shorts va Video Timeline Studiyasi",
    "Студия Reels, Shorts и видеотаймлайна"
  ],
  [
    "Prepare your video project with aspect ratio (9:16 / 1:1 / 16:9), trim range, and UZ/RU/EN subtitles.",
    "Tomonlar nisbati (9:16 / 1:1 / 16:9), kesish oralig‘i va UZ/RU/EN subtitrlar bilan video loyihasini tayyorlang.",
    "Подготовьте видеопроект с соотношением сторон (9:16 / 1:1 / 16:9), обрезкой и субтитрами на UZ/RU/EN."
  ],
  [
    "Aspect Ratio",
    "Tomonlar nisbati",
    "Соотношение сторон"
  ],
  [
    "9:16 — Reels / TikTok / Shorts",
    "9:16 — Reels / TikTok / Shorts",
    "9:16 — Reels / TikTok / Shorts"
  ],
  [
    "1:1 — Square Feed",
    "1:1 — Kvadrat lenta",
    "1:1 — Квадратная лента"
  ],
  [
    "16:9 — YouTube Landscape",
    "16:9 — YouTube gorizontal",
    "16:9 — YouTube горизонтальный"
  ],
  [
    "Trim In (sec)",
    "Boshlanishi (soniya)",
    "Начало обрезки (сек)"
  ],
  [
    "Trim Out (sec)",
    "Tugashi (soniya)",
    "Конец обрезки (сек)"
  ],
  [
    "Subtitle Language",
    "Subtitr tili",
    "Язык субтитров"
  ],
  [
    "Subtitle Overlay Text",
    "Subtitr matni",
    "Текст субтитров"
  ],
  [
    "Enter video subtitle text…",
    "Video subtitr matnini kiriting…",
    "Введите текст субтитров…"
  ],
  [
    "Accelerate your content 10x with AIVANTA",
    "AIVANTA bilan kontentingizni 10x tezlashtiring",
    "Ускорьте создание контента в 10 раз с AIVANTA"
  ],
  [
    "AIVANTA Video Subtitle Preview",
    "AIVANTA video subtitr ko‘rinishi",
    "Предпросмотр субтитров AIVANTA"
  ],
  [
    "Add to Video Render Queue",
    "Video render navbatiga qo‘shish",
    "Добавить в очередь рендера"
  ],
  [
    "Queue this timeline for server video rendering",
    "Ushbu taymlaynni server video render navbatiga qo‘shish",
    "Отправить таймлайн в очередь серверного рендеринга"
  ],
  [
    "Render project queued ({ratio}, {dur}s)",
    "Render loyihasi navbatga qo‘shildi ({ratio}, {dur}s)",
    "Проект рендера добавлен в очередь ({ratio}, {dur}с)"
  ],
  [
    "Timeline and subtitles saved. Real MP4 export runs on the AIVANTA video render worker once connected.",
    "Taymlayn va subtitrlar saqlandi. Haqiqiy MP4 eksport AIVANTA video render worker ulanganda bajariladi.",
    "Таймлайн и субтитры сохранены. Реальный экспорт MP4 выполняется воркером AIVANTA после подключения."
  ],
  [
    "sec_short",
    "s",
    "с"
  ],
  [
    "Generating image and saving to private storage…",
    "Rasm yaratilmoqda va yopiq omborga saqlanmoqda…",
    "Генерация изображения и сохранение в приватное хранилище…"
  ],
  [
    "Uploading to this client’s private media library…",
    "Mijozning yopiq media kutubxonasiga yuklanmoqda…",
    "Загрузка в приватную медиабиблиотеку клиента…"
  ],
  [
    "Uploading private audio asset…",
    "Yopiq audio fayl yuklanmoqda…",
    "Загрузка приватного аудиофайла…"
  ],
  [
    "Choose a PNG, JPG, WebP image or MP4 video.",
    "PNG, JPG, WebP rasm yoki MP4 video tanlang.",
    "Выберите изображение PNG, JPG, WebP или видео MP4."
  ],
  [
    "File must be smaller than 100 MB.",
    "Fayl hajmi 100 MB dan kichik bo‘lishi kerak.",
    "Размер файла должен быть меньше 100 МБ."
  ],
  [
    "Audio file must be 3 MB or smaller.",
    "Audio fayl 3 MB yoki undan kichik bo‘lishi kerak.",
    "Размер аудиофайла не должен превышать 3 МБ."
  ],
  [
    "Media upload failed.",
    "Media yuklashda xatolik yuz berdi.",
    "Ошибка загрузки медиафайла."
  ],
  [
    "Could not load clients.",
    "Mijozlarni yuklab bo‘lmadi.",
    "Не удалось загрузить список клиентов."
  ],
  [
    "Drag to reorder",
    "Tartibni o‘zgartirish uchun sudrang",
    "Перетащите для изменения порядка"
  ],
  [
    "Approve",
    "Tasdiqlash",
    "Одобрить"
  ],
  [
    "Reject",
    "Rad etish",
    "Отклонить"
  ],
  [
    "Download ⤓",
    "Yuklab olish ⤓",
    "Скачать ⤓"
  ],
  [
    "Retry final render",
    "Yakuniy renderni qayta urinish",
    "Повторить финальный рендер"
  ],
  [
    "Final MP4 render queued",
    "Yakuniy MP4 render navbatda",
    "Финальный рендер MP4 в очереди"
  ],
  [
    "Final MP4 ready for review",
    "Yakuniy MP4 tekshiruvga tayyor",
    "Финальный MP4 готов к проверке"
  ],
  [
    "Sending password reset email…",
    "Parolni tiklash xati yuborilmoqda…",
    "Отправка письма для сброса пароля…"
  ],
  [
    "Password reset link sent. Check your email inbox.",
    "Parolni tiklash havolasi yuborildi. Emailingizni tekshiring.",
    "Ссылка для сброса пароля отправлена. Проверьте почту."
  ],
  [
    "Creating your account…",
    "Hisobingiz yaratilmoqda…",
    "Создание аккаунта…"
  ],
  [
    "Account created. Check your email to confirm it, then sign in here.",
    "Hisob yaratildi. Tasdiqlash uchun emailingizni tekshiring, so‘ngra shu yerda kiring.",
    "Аккаунт создан. Проверьте почту для подтверждения, затем войдите здесь."
  ],
  [
    "Signing in…",
    "Kirilmoqda…",
    "Вход в систему…"
  ],
  [
    "New here? Create an account",
    "Yangimisiz? Hisob yaratish",
    "Впервые здесь? Создать аккаунт"
  ],
  [
    "Already have an account? Sign in",
    "Hisobingiz bormi? Kirish",
    "Уже есть аккаунт? Войти"
  ],
  [
    "Forgot password?",
    "Parolni unutdingizmi?",
    "Забыли пароль?"
  ],
  [
    "Create your account",
    "Hisobingizni yarating",
    "Создайте аккаунт"
  ],
  [
    "Create account",
    "Hisob yaratish",
    "Создать аккаунт"
  ],
  [
    "Sign in",
    "Kirish",
    "Войти"
  ],
  [
    "Sign out",
    "Chiqish",
    "Выйти"
  ],
  [
    "Workspace",
    "Ish maydoni",
    "Рабочее пространство"
  ],
  [
    "Client / brand",
    "Mijoz / brend",
    "Клиент / бренд"
  ],
  [
    "Email",
    "Email",
    "Email"
  ],
  [
    "Password",
    "Parol",
    "Пароль"
  ],
  [
    "By creating an account, you agree to the",
    "Hisob yaratish orqali siz quyidagilarga rozilik bildirasiz:",
    "Создавая аккаунт, вы соглашаетесь с"
  ],
  [
    "Terms of Service",
    "Foydalanish shartlari",
    "Условия использования"
  ],
  [
    "Privacy Policy",
    "Maxfiylik siyosati",
    "Политика конфиденциальности"
  ]
].forEach(row => {
    DICTIONARY[normalize(row[0])] = { en: row[0], uz: row[1], ru: row[2] };
  });

  window.AIVANTA_I18N = {
    supportedLanguages: SUPPORTED.slice(),
    labels: { ...LABELS },
    getLanguage,
    setLanguage,
    t,
    register(rows) {
      if (!Array.isArray(rows)) return;
      rows.forEach(row => {
        if (!Array.isArray(row) || row.length < 3) return;
        DICTIONARY[row[0]] = { en: row[0], uz: row[1], ru: row[2] };
      });
      applyTranslations();
    }
  };
})();