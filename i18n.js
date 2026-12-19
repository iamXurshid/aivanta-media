(() => {
  "use strict";

  const STORAGE_KEY = "aivanta.locale.v1";
  const SUPPORTED = ["uz", "en", "ru"];
  const LABELS = { uz: "O‘zbekcha", en: "English", ru: "Русский" };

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
    ["Share an update","Yangilik ulashish","Поделиться обновлением"],
    ["Marketing Studio","Marketing studiyasi","Маркетинговая студия"],
    ["AI Agents","AI agentlar","AI-агенты"],
    ["Platform overview","Platforma sharhi","Обзор платформы"],
    ["Platform control","Platformani boshqarish","Управление платформой"],
    ["Search creators or posts","Ijodkorlar yoki postlarni qidirish","Поиск авторов или публикаций"],
    ["Create","Yaratish","Создать"],
    ["Create a post","Post yaratish","Создать публикацию"],
    ["For you","Siz uchun","Для вас"],
    ["For You","Siz uchun","Для вас"],
    ["Following","Kuzatilayotganlar","Подписки"],
    ["Latest","Eng so‘nggi","Новое"],
    ["Nearby","Yaqin atrofda","Рядом"],
    ["Log in","Kirish","Войти"],
    ["Join AIVANTA","AIVANTA'ga qo‘shilish","Присоединиться к AIVANTA"],
    ["Sign in","Kirish","Войти"],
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
    ["Workspaces","Ish maydonlari","Рабочие пространства"],
    ["Client / brand","Mijoz / brend","Клиент / бренд"],
    ["Clients","Mijozlar","Клиенты"],
    ["New client / brand","Yangi mijoz / brend","Новый клиент / бренд"],
    ["New brand","Yangi brend","Новый бренд"],
    ["Add client","Mijoz qo‘shish","Добавить клиента"],
    ["Client created.","Mijoz yaratildi.","Клиент создан."],
    ["Select a client.","Mijozni tanlang.","Выберите клиента."],
    ["No connected accounts for this client yet.","Bu mijoz uchun hali ulangan akkauntlar yo‘q.","Для этого клиента пока нет подключённых аккаунтов."],
    ["No connected accounts. Add one in Connections first.","Ulangan akkauntlar yo‘q. Avval Ulanishlar bo‘limida akkaunt qo‘shing.","Нет подключённых аккаунтов. Сначала добавьте аккаунт в разделе «Подключения»."],
    ["Refresh","Yangilash","Обновить"],
    ["Refresh data","Ma’lumotlarni yangilash","Обновить данные"],
    ["Loading…","Yuklanmoqda…","Загрузка…"],
    ["Loading your feed…","Lenta yuklanmoqda…","Загрузка ленты…"],
    ["Loading articles…","Maqolalar yuklanmoqda…","Загрузка статей…"],
    ["No data loaded.","Ma’lumot yuklanmadi.","Данные не загружены."],
    ["Request failed","So‘rov bajarilmadi","Запрос не выполнен"],
    ["Please sign in again.","Iltimos, qayta tizimga kiring.","Пожалуйста, войдите снова."],
    ["Marketing workspace","Marketing ish maydoni","Маркетинговое пространство"],
    ["MARKETING OS · CLIENT CONNECTIONS","MARKETING OS · MIJOZ ULANISHLARI","MARKETING OS · ПОДКЛЮЧЕНИЯ КЛИЕНТОВ"],
    ["MARKETING OS · PUBLISHING ENGINE","MARKETING OS · NASHR QILISH TIZIMI","MARKETING OS · СИСТЕМА ПУБЛИКАЦИИ"],
    ["MARKETING OS · BRAND INTELLIGENCE","MARKETING OS · BREND TAHLILI","MARKETING OS · АНАЛИТИКА БРЕНДА"],
    ["MARKETING OS · BRAND IDENTITY","MARKETING OS · BREND IDENTIKASI","MARKETING OS · ИДЕНТИЧНОСТЬ БРЕНДА"],
    ["MARKETING OS · CREATIVE PRODUCTION","MARKETING OS · KREATIV ISHLAB CHIQARISH","MARKETING OS · СОЗДАНИЕ КРЕАТИВА"],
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
    ["Social accounts","Ijtimoiy tarmoq akkauntlari","Социальные аккаунты"],
    ["Connect each client's own social accounts.","Har bir mijozning ijtimoiy tarmoq akkauntlarini ulang.","Подключайте социальные аккаунты каждого клиента."],
    ["One post. Every channel.","Bitta post. Barcha kanallarda.","Один пост. На всех каналах."],
    ["Create platform-ready content, select the client's connected accounts, submit for approval and schedule distribution from one workspace.","Platformalarga mos kontent yarating, mijozning ulangan akkauntlarini tanlang, tasdiqqa yuboring va tarqatishni bitta ish maydonidan rejalashtiring.","Создавайте контент для платформ, выбирайте подключённые аккаунты клиента, отправляйте на утверждение и планируйте публикации из одного пространства."],
    ["NEWSROOM INTEGRATION","NEWSROOM INTEGRATSIYASI","ИНТЕГРАЦИЯ NEWSROOM"],
    ["Published newsroom stories","Nashr qilingan Newsroom maqolalari","Опубликованные материалы Newsroom"],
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
    ["Open published post ↗","Nashr qilingan postni ochish ↗","Открыть опубликованную публикацию ↗"],
    ["No posts yet. Create your first campaign post.","Hali postlar yo‘q. Birinchi kampaniya postingizni yarating.","Публикаций пока нет. Создайте первую публикацию кампании."],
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
    ["NEWSROOM CONTROL","NEWSROOM BOSHQARUVI","УПРАВЛЕНИЕ NEWSROOM"],
    ["View website ↗","Saytni ko‘rish ↗","Открыть сайт ↗"],
    ["Overview","Umumiy ko‘rinish","Обзор"],
    ["Article editor","Maqola muharriri","Редактор статей"],
    ["Content library","Kontent kutubxonasi","Библиотека контента"],
    ["Video library","Video kutubxonasi","Видеотека"],
    ["Social accounts","Ijtimoiy akkauntlar","Социальные аккаунты"],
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
    ["No workspace membership found.","Ish maydoni a’zoligi topilmadi.","Членство в рабочем пространстве не найдено."],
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
    ["Not connected yet.","Hali ulanmagan.","Пока не подключено."],
    ["Connected ·","Ulangan ·","Подключено ·"],
    ["Disconnect","Uzish","Отключить"],
    ["Verify","Tekshirish","Проверить"],
    ["Generating…","Yaratilmoqda…","Создание…"],
    ["Saving…","Saqlanmoqda…","Сохранение…"],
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
    ["Til","Til","Language"],
    ["AIVANTA · Marketing Connections","AIVANTA · Marketing ulanishlari","AIVANTA · Маркетинговые подключения"],
    ["AIVANTA · Marketing Studio","AIVANTA · Marketing studiyasi","AIVANTA · Маркетинговая студия"],
    ["AIVANTA · Brand Strategy","AIVANTA · Brend strategiyasi","AIVANTA · Стратегия бренда"],
    ["AIVANTA · Brand OS","AIVANTA · Brend OS","AIVANTA · Brand OS"],
    ["AIVANTA · Creative Studio","AIVANTA · Kreativ studiya","AIVANTA · Креативная студия"],
    ["AIVANTA · AI Agent Manager","AIVANTA · AI agentlar boshqaruvi","AIVANTA · Управление AI-агентами"],
    ["AIVANTA Platform","AIVANTA platformasi","Платформа AIVANTA"],
    ["AIVANTA — Social","AIVANTA — Ijtimoiy tarmoq","AIVANTA — Социальная сеть"],
    ["AIVANTA Admin · Newsroom","AIVANTA Admin · Newsroom","AIVANTA Админ · Newsroom"],
    ["Choose language","Tilni tanlang","Выберите язык"],
    ["Uzbek","O‘zbekcha","Узбекский"],
    ["English","Inglizcha","Английский"],
    ["Russian","Ruscha","Русский"],
    ["Loading platform data…","Platforma ma’lumotlari yuklanmoqda…","Загрузка данных платформы…"],
    ["No data loaded.","Ma’lumot yuklanmadi.","Данные не загружены."]
  ];

  const DICTIONARY = Object.fromEntries(ROWS.map(([en, uz, ru]) => [en, { uz, en, ru }]));
  const IGNORE = [
    "#feed", "#storiesStrip", "#momentsFeed", "#savedFeed", "#creatorGrid",
    "#profileView", "#identity", "#strategy", "#assets", "#newsroom-articles",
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
        if (!(attr in saved)) saved[attr] = element.getAttribute(attr);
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
        if (!(attr in saved)) saved[attr] = element.getAttribute(attr);
        originalAttributes.set(element, saved);
        const value = saved[attr];
        if (value && DICTIONARY[normalize(value)]) element.setAttribute(attr, DICTIONARY[normalize(value)][language]);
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
  function setLanguage(next) {
    if (!SUPPORTED.includes(next)) return;
    language = next;
    try { localStorage.setItem(STORAGE_KEY, language); } catch (_) {}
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
    style.textContent = '#aivanta-language-switcher{position:fixed;right:16px;bottom:16px;z-index:99999;display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid #51466f;border-radius:12px;background:rgba(15,14,26,.96);color:#f4f1ff;box-shadow:0 8px 28px #0008;font:600 12px system-ui,sans-serif;backdrop-filter:blur(12px)}#aivanta-language-switcher label{display:flex;align-items:center;gap:5px}#aivanta-language-switcher select{max-width:112px;border:1px solid #51466f;border-radius:8px;background:#211d32;color:#fff;padding:7px 8px;font:600 12px system-ui,sans-serif}#aivanta-language-switcher select:focus{outline:2px solid #9272ff;outline-offset:2px}@media(max-width:560px){#aivanta-language-switcher{right:10px;bottom:10px;padding:6px 8px}#aivanta-language-switcher label{font-size:0}#aivanta-language-switcher label:first-letter{font-size:12px}}';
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

  function start() {
    applyTranslations();
    mountSwitcher();
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => scheduleApply());
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    updateSwitcher();
  }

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