// Uzbek and Russian translations for the privacy and terms pages.
// Registered with the shared i18n dictionary so the existing language switcher applies.
(() => {
  "use strict";
  const ROWS = [
    [
      "Privacy Policy — AIVANTA",
      "Maxfiylik siyosati — AIVANTA",
      "Политика конфиденциальности — AIVANTA"
    ],
    [
      "Terms of Service — AIVANTA",
      "Foydalanish shartlari — AIVANTA",
      "Условия использования — AIVANTA"
    ],
    [
      "How AIVANTA collects, uses, stores and protects information when you use its AI marketing workspace and social platform.",
      "AIVANTA o‘zining AI marketing ish maydoni va ijtimoiy platformasidan foydalanganingizda ma’lumotlarni qanday to‘plashi, ishlatishi, saqlashi va himoya qilishi.",
      "Как AIVANTA собирает, использует, хранит и защищает информацию при использовании её AI-маркетингового рабочего пространства и социальной платформы."
    ],
    [
      "The terms that apply when you use the AIVANTA AI marketing workspace and social platform.",
      "AIVANTA AI marketing ish maydoni va ijtimoiy platformasidan foydalanganda amal qiladigan shartlar.",
      "Условия, действующие при использовании AI-маркетингового рабочего пространства и социальной платформы AIVANTA."
    ],
    [
      "Terms",
      "Shartlar",
      "Условия"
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
    ],
    [
      "AIVANTA · LEGAL",
      "AIVANTA · HUQUQIY",
      "AIVANTA · ПРАВОВАЯ ИНФОРМАЦИЯ"
    ],
    [
      "Last updated: 20 December 2026",
      "Oxirgi yangilanish: 2026-yil 20-dekabr",
      "Последнее обновление: 20 декабря 2026 г."
    ],
    [
      "This Privacy Policy explains what information AIVANTA collects, how it is used and stored, and the choices you have. It covers the AIVANTA website, the AI marketing workspace and AIVANTA Social.",
      "Ushbu Maxfiylik siyosati AIVANTA qanday ma’lumotlarni to‘plashi, ulardan qanday foydalanishi va ularni qanday saqlashi hamda sizda qanday tanlovlar borligini tushuntiradi. U AIVANTA veb-sayti, AI marketing ish maydoni va AIVANTA Social’ni qamrab oladi.",
      "Настоящая Политика конфиденциальности объясняет, какую информацию собирает AIVANTA, как она используется и хранится и какие у вас есть возможности выбора. Она распространяется на сайт AIVANTA, AI-маркетинговое рабочее пространство и AIVANTA Social."
    ],
    [
      "1. Who we are",
      "1. Biz kimmiz",
      "1. Кто мы"
    ],
    [
      "AIVANTA is an AI marketing platform that helps businesses plan, create, schedule, publish and measure marketing content, and a social platform where people share posts, photos and videos. In this policy, “AIVANTA”, “we” and “us” refer to the operator of the AIVANTA service.",
      "AIVANTA — bizneslarga marketing kontentini rejalashtirish, yaratish, rejalashtirib qo‘yish, nashr qilish va o‘lchashda yordam beradigan AI marketing platformasi hamda odamlar postlar, suratlar va videolar ulashadigan ijtimoiy platforma. Ushbu siyosatda “AIVANTA”, “biz” AIVANTA xizmati operatorini anglatadi.",
      "AIVANTA — это AI-маркетинговая платформа, которая помогает бизнесу планировать, создавать, ставить в расписание, публиковать и измерять маркетинговый контент, а также социальная платформа, где люди делятся публикациями, фото и видео. В настоящей политике «AIVANTA», «мы» и «нас» означают оператора сервиса AIVANTA."
    ],
    [
      "2. Information we collect",
      "2. Biz to‘playdigan ma’lumotlar",
      "2. Какую информацию мы собираем"
    ],
    [
      "Account information",
      "Akkaunt ma’lumotlari",
      "Информация об учётной записи"
    ],
    [
      "When you create an account or sign in, we process your email address and authentication details through our authentication provider. If you create a profile, we also store the profile details you choose to add, such as your display name, username, bio and avatar.",
      "Akkaunt yaratganingizda yoki tizimga kirganingizda, elektron pochta manzilingiz va autentifikatsiya ma’lumotlaringiz autentifikatsiya provayderimiz orqali qayta ishlanadi. Profil yaratsangiz, siz qo‘shishni tanlagan profil ma’lumotlari, masalan, ko‘rsatiladigan ism, foydalanuvchi nomi, bio va avatar ham saqlanadi.",
      "Когда вы создаёте учётную запись или входите в неё, мы обрабатываем ваш адрес электронной почты и данные аутентификации через нашего поставщика аутентификации. Если вы создаёте профиль, мы также храним данные профиля, которые вы решили добавить, например отображаемое имя, имя пользователя, описание и аватар."
    ],
    [
      "Workspace and brand information",
      "Ish maydoni va brend ma’lumotlari",
      "Информация о рабочем пространстве и бренде"
    ],
    [
      "In the marketing workspace we store the information you enter about your business and brands, such as the business description, audience, offer, tone and goals, together with the clients, campaigns, strategies, content calendar entries and drafts you create.",
      "Marketing ish maydonida biznesingiz va brendlaringiz haqida kiritgan ma’lumotlaringiz, masalan, biznes tavsifi, auditoriya, taklif, uslub va maqsadlar, shuningdek siz yaratgan mijozlar, kampaniyalar, strategiyalar, kontent kalendari yozuvlari va qoralamalar saqlanadi.",
      "В маркетинговом рабочем пространстве мы храним информацию о вашем бизнесе и брендах, которую вы вводите, например описание бизнеса, аудиторию, предложение, тон и цели, а также созданных вами клиентов, кампании, стратегии, записи контент-календаря и черновики."
    ],
    [
      "Connected social accounts",
      "Ulangan ijtimoiy tarmoq akkauntlari",
      "Подключённые аккаунты социальных сетей"
    ],
    [
      "If you connect a social account (for example Instagram, Facebook, Threads, TikTok, YouTube, LinkedIn or X), you authorize the connection on that platform’s own sign-in and consent screen. We receive access tokens and, where the platform provides them, refresh tokens, the account or channel identifier, the account name, and the permissions you granted. Telegram channels are connected with a bot token that you supply. We do not receive or store your password for those platforms.",
      "Ijtimoiy tarmoq akkauntini (masalan, Instagram, Facebook, Threads, TikTok, YouTube, LinkedIn yoki X) ulaganingizda, ulanishni o‘sha platformaning o‘z kirish va rozilik ekranida tasdiqlaysiz. Biz kirish tokenlarini va platforma ularni taqdim etsa, yangilash tokenlarini, akkaunt yoki kanal identifikatorini, akkaunt nomini va siz bergan ruxsatlarni olamiz. Telegram kanallari siz taqdim etgan bot tokeni orqali ulanadi. Biz o‘sha platformalardagi parolingizni olmaymiz va saqlamaymiz.",
      "Если вы подключаете аккаунт социальной сети (например, Instagram, Facebook, Threads, TikTok, YouTube, LinkedIn или X), вы подтверждаете подключение на собственном экране входа и согласия этой платформы. Мы получаем токены доступа и, если платформа их предоставляет, токены обновления, идентификатор аккаунта или канала, название аккаунта и предоставленные вами разрешения. Telegram-каналы подключаются с помощью токена бота, который вы указываете. Мы не получаем и не храним ваш пароль от этих платформ."
    ],
    [
      "Content you create, upload or generate",
      "Siz yaratadigan, yuklaydigan yoki generatsiya qiladigan kontent",
      "Контент, который вы создаёте, загружаете или генерируете"
    ],
    [
      "We store posts, captions, images, videos, audio, brand assets and other files that you upload or that are generated for you, as well as publication records and delivery status for each connected channel.",
      "Siz yuklagan yoki siz uchun generatsiya qilingan postlar, izohlar, rasmlar, videolar, audio, brend materiallari va boshqa fayllar, shuningdek har bir ulangan kanal bo‘yicha nashr yozuvlari va yetkazib berish holati saqlanadi.",
      "Мы храним публикации, подписи, изображения, видео, аудио, материалы бренда и другие файлы, которые вы загружаете или которые генерируются для вас, а также записи о публикациях и статус доставки для каждого подключённого канала."
    ],
    [
      "Social activity",
      "Ijtimoiy faollik",
      "Социальная активность"
    ],
    [
      "On AIVANTA Social we store your posts, comments, likes, follows, saved posts, direct messages, notifications, reports and blocks. If you choose to take part in Nearby discovery, we store the city or area you enter in your profile and your opt-in setting. We do not store precise GPS coordinates for this feature.",
      "AIVANTA Social’da postlaringiz, izohlaringiz, layklar, kuzatuvlar, saqlangan postlar, shaxsiy xabarlar, bildirishnomalar, shikoyatlar va bloklashlar saqlanadi. Agar “Yaqin atrofda” qidiruvida ishtirok etishni tanlasangiz, profilingizga kiritgan shahar yoki hududingiz va rozilik sozlamangiz saqlanadi. Bu funksiya uchun aniq GPS koordinatalari saqlanmaydi.",
      "В AIVANTA Social мы храним ваши публикации, комментарии, отметки «нравится», подписки, сохранённые публикации, личные сообщения, уведомления, жалобы и блокировки. Если вы решите участвовать в поиске «Рядом», мы храним город или район, указанный в вашем профиле, и вашу настройку согласия. Точные GPS-координаты для этой функции не хранятся."
    ],
    [
      "Analytics and usage information",
      "Tahlil va foydalanish ma’lumotlari",
      "Аналитика и информация об использовании"
    ],
    [
      "We collect performance data about published content, such as views, engagement and channel statistics provided by the connected platforms, and technical records such as audit events and error logs needed to operate and secure the service.",
      "Nashr qilingan kontent haqidagi samaradorlik ma’lumotlari, masalan, ko‘rishlar, faollik va ulangan platformalar taqdim etadigan kanal statistikasi, hamda xizmatni ishlatish va himoya qilish uchun zarur bo‘lgan texnik yozuvlar, masalan, audit hodisalari va xatolik jurnallari to‘planadi.",
      "Мы собираем данные об эффективности опубликованного контента, такие как просмотры, вовлечённость и статистика каналов, предоставляемая подключёнными платформами, а также технические записи, такие как события аудита и журналы ошибок, необходимые для работы и защиты сервиса."
    ],
    [
      "Preferences",
      "Sozlamalar",
      "Настройки"
    ],
    [
      "We store preferences such as your interface language, locally in your browser and, when you are signed in, with your account.",
      "Interfeys tili kabi sozlamalar brauzeringizda mahalliy tarzda, tizimga kirgan bo‘lsangiz esa akkauntingizda saqlanadi.",
      "Мы храним настройки, например язык интерфейса, локально в вашем браузере, а при входе в систему — в вашей учётной записи."
    ],
    [
      "3. How we use information",
      "3. Ma’lumotlardan qanday foydalanamiz",
      "3. Как мы используем информацию"
    ],
    [
      "To create and secure your account and workspace.",
      "Akkauntingiz va ish maydoningizni yaratish va himoya qilish uchun.",
      "Для создания и защиты вашей учётной записи и рабочего пространства."
    ],
    [
      "To generate marketing strategies, copy, images, video and audio based on your brand information and requests.",
      "Brend ma’lumotlaringiz va so‘rovlaringiz asosida marketing strategiyalari, matnlar, rasmlar, video va audio generatsiya qilish uchun.",
      "Для генерации маркетинговых стратегий, текстов, изображений, видео и аудио на основе информации о вашем бренде и ваших запросов."
    ],
    [
      "To publish or schedule content to the social accounts you connected, according to your approval settings.",
      "Tasdiqlash sozlamalaringizga muvofiq, siz ulagan ijtimoiy tarmoq akkauntlariga kontentni nashr qilish yoki rejalashtirish uchun.",
      "Для публикации или планирования контента в подключённых вами аккаунтах социальных сетей в соответствии с вашими настройками утверждения."
    ],
    [
      "To show analytics and insights about your content and connected channels.",
      "Kontentingiz va ulangan kanallaringiz haqida tahlil va xulosalarni ko‘rsatish uchun.",
      "Для показа аналитики и выводов о вашем контенте и подключённых каналах."
    ],
    [
      "To operate AIVANTA Social, including feeds, recommendations, messaging and moderation.",
      "AIVANTA Social’ni, jumladan lentalar, tavsiyalar, xabar almashish va moderatsiyani ishlatish uchun.",
      "Для работы AIVANTA Social, включая ленты, рекомендации, обмен сообщениями и модерацию."
    ],
    [
      "To maintain, troubleshoot and protect the service against abuse.",
      "Xizmatni qo‘llab-quvvatlash, nosozliklarni bartaraf etish va suiiste’moldan himoya qilish uchun.",
      "Для поддержки, устранения неполадок и защиты сервиса от злоупотреблений."
    ],
    [
      "4. AI processing",
      "4. AI orqali qayta ishlash",
      "4. Обработка с помощью ИИ"
    ],
    [
      "To generate content, the information needed for a request, such as brand details, prompts, briefs and source material, is sent to third-party AI providers, including Google (Gemini) for text, image and related generation and ElevenLabs for speech generation. These providers process that information under their own terms and privacy policies.",
      "Kontent generatsiya qilish uchun so‘rovga kerakli ma’lumotlar, masalan, brend tafsilotlari, promptlar, briflar va manba materiallari uchinchi tomon AI provayderlariga, jumladan matn, rasm va tegishli generatsiya uchun Google (Gemini) hamda nutq generatsiyasi uchun ElevenLabs’ga yuboriladi. Bu provayderlar ushbu ma’lumotlarni o‘z shartlari va maxfiylik siyosatlariga muvofiq qayta ishlaydi.",
      "Для генерации контента информация, необходимая для запроса, например сведения о бренде, запросы, брифы и исходные материалы, отправляется сторонним поставщикам ИИ, включая Google (Gemini) для генерации текста, изображений и связанного контента и ElevenLabs для генерации речи. Эти поставщики обрабатывают такую информацию в соответствии со своими условиями и политиками конфиденциальности."
    ],
    [
      "5. Service providers",
      "5. Xizmat ko‘rsatuvchilar",
      "5. Поставщики услуг"
    ],
    [
      "We use service providers to run AIVANTA, including Supabase for authentication, database and file storage, and Netlify for hosting and server functions. When you connect or publish to a social platform, the information needed for that action is exchanged with that platform under its own terms and privacy policy.",
      "AIVANTA’ni ishlatish uchun xizmat ko‘rsatuvchilardan, jumladan autentifikatsiya, ma’lumotlar bazasi va fayl saqlash uchun Supabase hamda hosting va server funksiyalari uchun Netlify’dan foydalanamiz. Ijtimoiy platformaga ulanganda yoki unda nashr qilganda, bu amal uchun zarur ma’lumotlar o‘sha platforma bilan uning o‘z shartlari va maxfiylik siyosatiga muvofiq almashiladi.",
      "Для работы AIVANTA мы используем поставщиков услуг, включая Supabase для аутентификации, базы данных и хранения файлов и Netlify для хостинга и серверных функций. Когда вы подключаете социальную платформу или публикуете на ней, необходимая для этого информация передаётся этой платформе в соответствии с её собственными условиями и политикой конфиденциальности."
    ],
    [
      "6. How we protect information",
      "6. Ma’lumotlarni qanday himoya qilamiz",
      "6. Как мы защищаем информацию"
    ],
    [
      "Access tokens and credentials for connected social accounts are encrypted on the server with AES-256-GCM before they are stored, and they are used by server-side functions to publish and refresh connections. Access to workspace data is limited by account and workspace membership. No method of transmission or storage is completely secure, so we cannot guarantee absolute security.",
      "Ulangan ijtimoiy tarmoq akkauntlarining kirish tokenlari va hisob ma’lumotlari saqlanishidan oldin serverda AES-256-GCM bilan shifrlanadi va nashr qilish hamda ulanishlarni yangilash uchun server tomonidagi funksiyalar tomonidan ishlatiladi. Ish maydoni ma’lumotlariga kirish akkaunt va ish maydoni a’zoligi bilan cheklangan. Hech bir uzatish yoki saqlash usuli to‘liq xavfsiz emas, shuning uchun mutlaq xavfsizlikni kafolatlay olmaymiz.",
      "Токены доступа и учётные данные подключённых аккаунтов социальных сетей шифруются на сервере с помощью AES-256-GCM перед сохранением и используются серверными функциями для публикации и обновления подключений. Доступ к данным рабочего пространства ограничен учётной записью и членством в рабочем пространстве. Ни один способ передачи или хранения не является полностью безопасным, поэтому мы не можем гарантировать абсолютную безопасность."
    ],
    [
      "7. Sharing",
      "7. Ulashish",
      "7. Передача информации"
    ],
    [
      "We do not sell your personal information. We share information only with the service providers described above, with social platforms when you connect an account or publish content, when content you publish becomes visible to others, or when required by law.",
      "Biz shaxsiy ma’lumotlaringizni sotmaymiz. Ma’lumotlar faqat yuqorida tavsiflangan xizmat ko‘rsatuvchilar bilan, akkaunt ulaganingizda yoki kontent nashr qilganingizda ijtimoiy platformalar bilan, siz nashr qilgan kontent boshqalarga ko‘rinadigan bo‘lganda yoki qonun talab qilganda ulashiladi.",
      "Мы не продаём вашу личную информацию. Мы передаём информацию только поставщикам услуг, описанным выше, социальным платформам, когда вы подключаете аккаунт или публикуете контент, когда опубликованный вами контент становится видимым другим, или когда этого требует закон."
    ],
    [
      "8. Retention and deletion",
      "8. Saqlash va o‘chirish",
      "8. Хранение и удаление"
    ],
    [
      "We keep information for as long as your account is active or as needed to provide the service. You can disconnect a connected social account from the connections page, which removes the stored connection from AIVANTA. Disconnecting in AIVANTA does not revoke access on the platform itself; you can also remove AIVANTA’s access in that platform’s account settings. To ask for access to, correction of, or deletion of your personal information, contact us using the details below.",
      "Ma’lumotlar akkauntingiz faol bo‘lgan davrda yoki xizmatni ko‘rsatish uchun zarur bo‘lgan muddatda saqlanadi. Ulangan ijtimoiy tarmoq akkauntini ulanishlar sahifasidan uzishingiz mumkin, bu saqlangan ulanishni AIVANTA’dan o‘chiradi. AIVANTA’da uzish platformaning o‘zidagi ruxsatni bekor qilmaydi; AIVANTA ruxsatini o‘sha platformaning akkaunt sozlamalaridan ham olib tashlashingiz mumkin. Shaxsiy ma’lumotlaringizga kirish, ularni tuzatish yoki o‘chirishni so‘rash uchun quyidagi ma’lumotlar orqali biz bilan bog‘laning.",
      "Мы храним информацию, пока ваша учётная запись активна или пока это необходимо для предоставления сервиса. Вы можете отключить подключённый аккаунт социальной сети на странице подключений, что удаляет сохранённое подключение из AIVANTA. Отключение в AIVANTA не отзывает доступ на самой платформе; вы также можете удалить доступ AIVANTA в настройках аккаунта этой платформы. Чтобы запросить доступ к своей личной информации, её исправление или удаление, свяжитесь с нами по указанным ниже данным."
    ],
    [
      "9. Your choices",
      "9. Sizning tanlovlaringiz",
      "9. Ваш выбор"
    ],
    [
      "You can review and update your profile and workspace information.",
      "Profilingiz va ish maydoni ma’lumotlarini ko‘rib chiqishingiz va yangilashingiz mumkin.",
      "Вы можете просматривать и обновлять информацию своего профиля и рабочего пространства."
    ],
    [
      "You can disconnect connected social accounts at any time.",
      "Ulangan ijtimoiy tarmoq akkauntlarini istalgan vaqtda uzishingiz mumkin.",
      "Вы можете в любой момент отключить подключённые аккаунты социальных сетей."
    ],
    [
      "You can choose whether to appear in Nearby discovery.",
      "“Yaqin atrofda” qidiruvida ko‘rinish yoki ko‘rinmaslikni tanlashingiz mumkin.",
      "Вы можете выбрать, отображаться ли в поиске «Рядом»."
    ],
    [
      "You can change your interface language.",
      "Interfeys tilini o‘zgartirishingiz mumkin.",
      "Вы можете изменить язык интерфейса."
    ],
    [
      "10. Children",
      "10. Bolalar",
      "10. Дети"
    ],
    [
      "AIVANTA is not intended for children, and we do not knowingly collect personal information from children.",
      "AIVANTA bolalar uchun mo‘ljallanmagan va biz bolalardan shaxsiy ma’lumotlarni bila turib to‘plamaymiz.",
      "AIVANTA не предназначена для детей, и мы сознательно не собираем личную информацию детей."
    ],
    [
      "11. Changes to this policy",
      "11. Ushbu siyosatdagi o‘zgarishlar",
      "11. Изменения настоящей политики"
    ],
    [
      "We may update this policy from time to time. When we do, we will change the “Last updated” date at the top of this page.",
      "Ushbu siyosat vaqti-vaqti bilan yangilanishi mumkin. Bunday holda sahifa yuqorisidagi “Oxirgi yangilanish” sanasi o‘zgartiriladi.",
      "Мы можем время от времени обновлять настоящую политику. В этом случае мы изменим дату «Последнее обновление» в верхней части страницы."
    ],
    [
      "12. Contact",
      "12. Aloqa",
      "12. Контакты"
    ],
    [
      "For privacy questions or requests, contact us at [contact email].",
      "Maxfiylik bo‘yicha savollar yoki so‘rovlar uchun biz bilan [contact email] orqali bog‘laning.",
      "По вопросам конфиденциальности или запросам свяжитесь с нами: [contact email]."
    ],
    [
      "These Terms of Service govern your use of the AIVANTA website, the AI marketing workspace and AIVANTA Social. By creating an account or using AIVANTA, you agree to these terms.",
      "Ushbu Foydalanish shartlari AIVANTA veb-sayti, AI marketing ish maydoni va AIVANTA Social’dan foydalanishingizni tartibga soladi. Akkaunt yaratish yoki AIVANTA’dan foydalanish orqali siz ushbu shartlarga rozilik bildirasiz.",
      "Настоящие Условия использования регулируют использование вами сайта AIVANTA, AI-маркетингового рабочего пространства и AIVANTA Social. Создавая учётную запись или используя AIVANTA, вы соглашаетесь с этими условиями."
    ],
    [
      "1. The service",
      "1. Xizmat",
      "1. Сервис"
    ],
    [
      "AIVANTA provides tools to plan marketing strategies, generate text, images, video and audio content, manage a content calendar, connect social accounts, schedule and publish content, and view analytics. AIVANTA Social lets people create profiles and share posts, photos, videos and messages.",
      "AIVANTA marketing strategiyalarini rejalashtirish, matn, rasm, video va audio kontent generatsiya qilish, kontent kalendarini boshqarish, ijtimoiy tarmoq akkauntlarini ulash, kontentni rejalashtirish va nashr qilish hamda tahlillarni ko‘rish vositalarini taqdim etadi. AIVANTA Social odamlarga profil yaratish va postlar, suratlar, videolar va xabarlar ulashish imkonini beradi.",
      "AIVANTA предоставляет инструменты для планирования маркетинговых стратегий, генерации текстового, графического, видео- и аудиоконтента, управления контент-календарём, подключения аккаунтов социальных сетей, планирования и публикации контента и просмотра аналитики. AIVANTA Social позволяет людям создавать профили и делиться публикациями, фото, видео и сообщениями."
    ],
    [
      "2. Accounts",
      "2. Akkauntlar",
      "2. Учётные записи"
    ],
    [
      "You must provide accurate information when creating an account and keep your sign-in details confidential. You are responsible for activity that takes place under your account. Tell us promptly if you believe your account has been used without permission.",
      "Akkaunt yaratishda to‘g‘ri ma’lumot berishingiz va kirish ma’lumotlaringizni maxfiy saqlashingiz kerak. Akkauntingiz ostida amalga oshirilgan harakatlar uchun siz javobgarsiz. Akkauntingizdan ruxsatsiz foydalanilgan deb hisoblasangiz, bizga darhol xabar bering.",
      "Вы должны предоставлять достоверную информацию при создании учётной записи и хранить данные для входа в тайне. Вы несёте ответственность за действия, совершаемые в вашей учётной записи. Незамедлительно сообщите нам, если считаете, что вашей учётной записью воспользовались без разрешения."
    ],
    [
      "3. Connected social accounts",
      "3. Ulangan ijtimoiy tarmoq akkauntlari",
      "3. Подключённые аккаунты социальных сетей"
    ],
    [
      "You may connect social accounts that you own or are authorized to manage. By connecting an account, you authorize AIVANTA to use the access you grant to publish content, read account and performance information, and refresh the connection as needed. Your use of each platform is also subject to that platform’s own terms and policies. You can disconnect an account from AIVANTA at any time.",
      "Siz o‘zingizga tegishli yoki boshqarishga vakolatingiz bor ijtimoiy tarmoq akkauntlarini ulashingiz mumkin. Akkauntni ulash orqali siz AIVANTA’ga bergan ruxsatingizdan kontent nashr qilish, akkaunt va samaradorlik ma’lumotlarini o‘qish hamda zarur bo‘lganda ulanishni yangilash uchun foydalanishga rozilik berasiz. Har bir platformadan foydalanishingiz o‘sha platformaning o‘z shartlari va qoidalariga ham bo‘ysunadi. Akkauntni AIVANTA’dan istalgan vaqtda uzishingiz mumkin.",
      "Вы можете подключать аккаунты социальных сетей, которыми владеете или которыми уполномочены управлять. Подключая аккаунт, вы разрешаете AIVANTA использовать предоставленный вами доступ для публикации контента, чтения информации об аккаунте и его эффективности и обновления подключения при необходимости. Использование каждой платформы также регулируется её собственными условиями и правилами. Вы можете в любой момент отключить аккаунт от AIVANTA."
    ],
    [
      "4. Your content",
      "4. Sizning kontentingiz",
      "4. Ваш контент"
    ],
    [
      "You keep ownership of the content you upload and of the content generated for you. You give AIVANTA permission to host, process, adapt and transmit that content only as needed to provide the service, including sending it to AI providers to generate results and to the social platforms you choose to publish to. Content you post publicly on AIVANTA Social or on connected platforms is visible to others according to the settings of that platform.",
      "Siz yuklagan kontent va siz uchun generatsiya qilingan kontentga egalik huquqi sizda qoladi. Siz AIVANTA’ga ushbu kontentni faqat xizmatni ko‘rsatish uchun zarur bo‘lgan darajada joylashtirish, qayta ishlash, moslashtirish va uzatish, jumladan natija generatsiya qilish uchun AI provayderlariga va nashr qilishni tanlagan ijtimoiy platformalarga yuborish huquqini berasiz. AIVANTA Social’da yoki ulangan platformalarda ochiq joylagan kontentingiz o‘sha platforma sozlamalariga muvofiq boshqalarga ko‘rinadi.",
      "Вы сохраняете права на контент, который загружаете, и на контент, сгенерированный для вас. Вы разрешаете AIVANTA размещать, обрабатывать, адаптировать и передавать этот контент только в объёме, необходимом для предоставления сервиса, включая отправку поставщикам ИИ для генерации результатов и социальным платформам, на которых вы решили публиковать. Контент, который вы публикуете открыто в AIVANTA Social или на подключённых платформах, виден другим в соответствии с настройками этой платформы."
    ],
    [
      "5. AI-generated content",
      "5. AI generatsiya qilgan kontent",
      "5. Контент, созданный ИИ"
    ],
    [
      "AI-generated strategies, text, images, video and audio may be inaccurate, incomplete or similar to content generated for others. You are responsible for reviewing generated content before publishing it and for making sure it is accurate, lawful and appropriate for your audience. Where approval settings are enabled, content is held for review before it is published.",
      "AI generatsiya qilgan strategiyalar, matnlar, rasmlar, video va audio noto‘g‘ri, to‘liq bo‘lmagan yoki boshqalar uchun generatsiya qilingan kontentga o‘xshash bo‘lishi mumkin. Generatsiya qilingan kontentni nashr qilishdan oldin ko‘rib chiqish va uning aniq, qonuniy va auditoriyangizga mos ekanligiga ishonch hosil qilish uchun siz javobgarsiz. Tasdiqlash sozlamalari yoqilgan bo‘lsa, kontent nashr qilinishidan oldin ko‘rib chiqish uchun ushlab turiladi.",
      "Стратегии, тексты, изображения, видео и аудио, созданные ИИ, могут быть неточными, неполными или похожими на контент, созданный для других. Вы несёте ответственность за проверку сгенерированного контента перед публикацией и за то, чтобы он был точным, законным и подходящим для вашей аудитории. Если включены настройки утверждения, контент удерживается для проверки перед публикацией."
    ],
    [
      "6. Acceptable use",
      "6. Ruxsat etilgan foydalanish",
      "6. Допустимое использование"
    ],
    [
      "You agree not to use AIVANTA to:",
      "Siz AIVANTA’dan quyidagilar uchun foydalanmaslikka rozilik bildirasiz:",
      "Вы соглашаетесь не использовать AIVANTA для того, чтобы:"
    ],
    [
      "break any law or infringe the rights of others, including intellectual property and privacy rights;",
      "biror qonunni buzish yoki boshqalarning huquqlarini, jumladan intellektual mulk va maxfiylik huquqlarini buzish;",
      "нарушать какой-либо закон или права других лиц, включая права интеллектуальной собственности и право на неприкосновенность частной жизни;"
    ],
    [
      "publish spam, misleading, harmful, hateful or abusive content;",
      "spam, chalg‘ituvchi, zararli, nafrat uyg‘otuvchi yoki haqoratli kontent nashr qilish;",
      "публиковать спам, вводящий в заблуждение, вредный, разжигающий ненависть или оскорбительный контент;"
    ],
    [
      "impersonate another person or business, or connect accounts you are not authorized to manage;",
      "boshqa shaxs yoki biznes nomidan ish ko‘rish yoki boshqarishga vakolatingiz bo‘lmagan akkauntlarni ulash;",
      "выдавать себя за другое лицо или компанию либо подключать аккаунты, которыми вы не уполномочены управлять;"
    ],
    [
      "interfere with, overload or attempt to gain unauthorized access to the service or other users’ accounts;",
      "xizmat yoki boshqa foydalanuvchilar akkauntlariga xalaqit berish, ularni ortiqcha yuklash yoki ularga ruxsatsiz kirishga urinish;",
      "вмешиваться в работу сервиса, перегружать его или пытаться получить несанкционированный доступ к сервису или учётным записям других пользователей;"
    ],
    [
      "violate the terms or policies of any connected social platform.",
      "ulangan ijtimoiy platformalarning shartlari yoki qoidalarini buzish.",
      "нарушать условия или правила любой подключённой социальной платформы."
    ],
    [
      "7. Third-party services",
      "7. Uchinchi tomon xizmatlari",
      "7. Сторонние сервисы"
    ],
    [
      "AIVANTA relies on third-party services, including social platforms and AI providers. We do not control those services and are not responsible for their availability, changes to their APIs or policies, or actions they take on your accounts.",
      "AIVANTA uchinchi tomon xizmatlariga, jumladan ijtimoiy platformalar va AI provayderlariga tayanadi. Biz bu xizmatlarni nazorat qilmaymiz va ularning mavjudligi, API yoki qoidalaridagi o‘zgarishlar yoxud akkauntlaringiz bo‘yicha qilgan harakatlari uchun javobgar emasmiz.",
      "AIVANTA зависит от сторонних сервисов, включая социальные платформы и поставщиков ИИ. Мы не контролируем эти сервисы и не несём ответственности за их доступность, изменения их API или правил, а также за действия, которые они предпринимают в отношении ваших аккаунтов."
    ],
    [
      "8. Availability and changes",
      "8. Mavjudlik va o‘zgarishlar",
      "8. Доступность и изменения"
    ],
    [
      "We work to keep AIVANTA available, but the service may be interrupted for maintenance, updates or reasons outside our control. We may add, change or remove features over time.",
      "AIVANTA doim mavjud bo‘lishi uchun harakat qilamiz, biroq xizmat texnik xizmat, yangilanishlar yoki bizga bog‘liq bo‘lmagan sabablarga ko‘ra uzilishi mumkin. Vaqt o‘tishi bilan funksiyalar qo‘shilishi, o‘zgartirilishi yoki olib tashlanishi mumkin.",
      "Мы стараемся обеспечивать доступность AIVANTA, однако работа сервиса может прерываться для обслуживания, обновлений или по причинам, не зависящим от нас. Со временем мы можем добавлять, изменять или удалять функции."
    ],
    [
      "9. Suspension and termination",
      "9. To‘xtatib turish va tugatish",
      "9. Приостановка и прекращение"
    ],
    [
      "You may stop using AIVANTA at any time. We may suspend or terminate access if you materially breach these terms or if needed to protect the service or other users.",
      "AIVANTA’dan foydalanishni istalgan vaqtda to‘xtatishingiz mumkin. Ushbu shartlarni jiddiy buzsangiz yoki xizmatni yoxud boshqa foydalanuvchilarni himoya qilish zarur bo‘lsa, kirishni to‘xtatib turishimiz yoki tugatishimiz mumkin.",
      "Вы можете прекратить использование AIVANTA в любой момент. Мы можем приостановить или прекратить доступ, если вы существенно нарушаете эти условия или если это необходимо для защиты сервиса или других пользователей."
    ],
    [
      "10. Disclaimer",
      "10. Kafolatlardan voz kechish",
      "10. Отказ от гарантий"
    ],
    [
      "AIVANTA is provided “as is” and “as available”, without warranties of any kind to the extent permitted by law. We do not guarantee specific marketing results, reach or engagement.",
      "AIVANTA qonun ruxsat bergan darajada hech qanday kafolatlarsiz, “boricha” va “mavjud holatda” taqdim etiladi. Biz aniq marketing natijalari, qamrov yoki faollikni kafolatlamaymiz.",
      "AIVANTA предоставляется «как есть» и «по мере доступности», без каких-либо гарантий в пределах, допустимых законом. Мы не гарантируем конкретных маркетинговых результатов, охвата или вовлечённости."
    ],
    [
      "11. Limitation of liability",
      "11. Javobgarlikni cheklash",
      "11. Ограничение ответственности"
    ],
    [
      "To the extent permitted by law, AIVANTA is not liable for indirect, incidental or consequential damages, or for loss of data, profits or business arising from your use of the service.",
      "Qonun ruxsat bergan darajada AIVANTA xizmatdan foydalanishingiz natijasida yuzaga kelgan bilvosita, tasodifiy yoki oqibatli zararlar, yoxud ma’lumotlar, foyda yoki biznes yo‘qotilishi uchun javobgar emas.",
      "В пределах, допустимых законом, AIVANTA не несёт ответственности за косвенные, случайные или последующие убытки, а также за потерю данных, прибыли или бизнеса, возникшие в результате использования вами сервиса."
    ],
    [
      "12. Privacy",
      "12. Maxfiylik",
      "12. Конфиденциальность"
    ],
    [
      "How we handle information when you use AIVANTA is explained in our",
      "AIVANTA’dan foydalanganingizda ma’lumotlar qanday qayta ishlanishi quyidagi hujjatda tushuntirilgan:",
      "Как мы обрабатываем информацию при использовании AIVANTA, описано в документе:"
    ],
    [
      "13. Changes to these terms",
      "13. Ushbu shartlardagi o‘zgarishlar",
      "13. Изменения настоящих условий"
    ],
    [
      "We may update these terms from time to time. When we do, we will change the “Last updated” date at the top of this page. Continued use of AIVANTA after changes means you accept the updated terms.",
      "Ushbu shartlar vaqti-vaqti bilan yangilanishi mumkin. Bunday holda sahifa yuqorisidagi “Oxirgi yangilanish” sanasi o‘zgartiriladi. O‘zgarishlardan keyin AIVANTA’dan foydalanishni davom ettirish yangilangan shartlarni qabul qilganingizni bildiradi.",
      "Мы можем время от времени обновлять эти условия. В этом случае мы изменим дату «Последнее обновление» в верхней части страницы. Продолжение использования AIVANTA после изменений означает, что вы принимаете обновлённые условия."
    ],
    [
      "14. Contact",
      "14. Aloqa",
      "14. Контакты"
    ],
    [
      "For questions about these terms, contact us at [contact email].",
      "Ushbu shartlar bo‘yicha savollar uchun biz bilan [contact email] orqali bog‘laning.",
      "По вопросам об этих условиях свяжитесь с нами: [contact email]."
    ]
  ];
  function register() {
    if (window.AIVANTA_I18N && typeof window.AIVANTA_I18N.register === "function") {
      window.AIVANTA_I18N.register(ROWS);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", register, { once: true });
  else register();
})();
