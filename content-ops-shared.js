/* Shared client helper for AIVANTA Content Operations Center 2.0 */
(() => {
  "use strict";

  const I18N_ROWS = [
    ["CONTENT OPERATIONS", "KONTENT OPERATSIYALARI", "ОПЕРАЦИИ С КОНТЕНТОМ"],
    ["Content Calendar", "Kontent kalendari", "Календарь контента"],
    ["Media Library", "Media kutubxona", "Медиатека"],
    ["Content Management", "Kontent boshqaruvi", "Управление контентом"],
    ["Content Planning", "Kontent rejalashtirish", "Планирование контента"],
    ["Upload media", "Media yuklash", "Загрузить медиа"],
    ["New post", "Yangi post", "Новый пост"],
    ["New folder", "Yangi papka", "Новая папка"],
    ["All files", "Barcha fayllar", "Все файлы"],
    ["Favorites", "Sevimlilar", "Избранное"],
    ["Recently used", "Yaqinda ishlatilgan", "Недавно использованные"],
    ["Grid view", "Katakcha ko‘rinishi", "Сетка"],
    ["List view", "Ro‘yxat ko‘rinishi", "Список"],
    ["Month", "Oy", "Месяц"],
    ["Week", "Hafta", "Неделя"],
    ["Day", "Kun", "День"],
    ["List", "Ro‘yxat", "Список"],
    ["Timezone", "Vaqt mintaqasi", "Часовой пояс"],
    ["Draft", "Qoralama", "Черновик"],
    ["In Progress", "Jarayonda", "В работе"],
    ["Pending Approval", "Tasdiq kutilmoqda", "Ожидает одобрения"],
    ["Approved", "Tasdiqlangan", "Одобрено"],
    ["Scheduled", "Rejalashtirilgan", "Запланировано"],
    ["Publishing", "Nashr qilinmoqda", "Публикуется"],
    ["Published", "Nashr qilingan", "Опубликовано"],
    ["Failed", "Xatolik", "Ошибка"],
    ["Archived", "Arxivlangan", "В архиве"],
    ["Use in Create", "Yaratishda ishlatish", "Использовать в создании"],
    ["Use in Edit", "Tahrirlashda ishlatish", "Использовать в редакторе"],
    ["Duplicate", "Nusxalash", "Дублировать"],
    ["Archive", "Arxivlash", "Архивировать"],
    ["Delete", "O‘chirish", "Удалить"],
    ["Reschedule", "Vaqtni ko‘chirish", "Перенести"],
    ["Cancel", "Bekor qilish", "Отмена"],
    ["Confirm", "Tasdiqlash", "Подтвердить"],
    ["Generate AI Plan", "AI reja tuzish", "Создать AI-план"],
    ["Approve Plan & Create Drafts", "Rejani tasdiqlash va qoralama yaratish", "Одобрить план и создать черновики"],
    ["Pick from Media Library", "Media kutubxonadan tanlash", "Выбрать из медиатеки"],
    ["AIVANTA · Content Calendar", "AIVANTA · Kontent kalendari", "AIVANTA · Календарь контента"],
    ["AIVANTA · Content Management", "AIVANTA · Kontent boshqaruvi", "AIVANTA · Управление контентом"],
    ["AIVANTA · Media Library", "AIVANTA · Media kutubxona", "AIVANTA · Медиатека"],
    ["AIVANTA · Content Planning", "AIVANTA · Kontent rejalashtirish", "AIVANTA · Планирование контента"],
    ["+ New post", "+ Yangi post", "+ Новый пост"],
    ["Drag and drop posts across days, switch Month / Week / Day / List views, filter by platform or status, and work in your preferred timezone.", "Postlarni kunlar orasida suring, oy, hafta, kun yoki ro‘yxat ko‘rinishini tanlang, platforma yoki holat bo‘yicha saralang va o‘z vaqt mintaqangizda ishlang.", "Перетаскивайте посты между днями, выбирайте вид: месяц, неделя, день или список, фильтруйте по платформе или статусу и работайте в своём часовом поясе."],
    ["All platforms", "Barcha platformalar", "Все платформы"],
    ["All statuses", "Barcha holatlar", "Все статусы"],
    ["Create Post on Calendar", "Kalendarda post yaratish", "Создать пост в календаре"],
    ["Scheduled date & time", "Rejalashtirilgan sana va vaqt", "Дата и время публикации"],
    ["Platforms", "Platformalar", "Платформы"],
    ["Open full Workflow →", "To‘liq ish jarayonini ochish →", "Открыть полный процесс →"],
    ["Save post", "Postni saqlash", "Сохранить пост"],
    ["Post Details", "Post tafsilotlari", "Детали поста"],
    ["Move / Reschedule to another date & time", "Boshqa sana va vaqtga ko‘chirish", "Перенести на другую дату и время"],
    ["Move post", "Postni ko‘chirish", "Перенести пост"],
    ["Edit in Workflow", "Ish jarayonida tahrirlash", "Редактировать в процессе"],
    ["Previous period", "Oldingi davr", "Предыдущий период"],
    ["Next period", "Keyingi davr", "Следующий период"],
    ["Filter by platform", "Platforma bo‘yicha saralash", "Фильтр по платформе"],
    ["Filter by status", "Holat bo‘yicha saralash", "Фильтр по статусу"],
    ["Start date filter", "Boshlanish sanasi", "Дата начала"],
    ["End date filter", "Tugash sanasi", "Дата окончания"],
    ["e.g. Spring collection Reel", "Masalan: Bahorgi kolleksiya uchun Reel", "Например: Reel о весенней коллекции"],
    ["Write caption or open full Workflow...", "Matn yozing yoki to‘liq ish jarayonini oching...", "Напишите текст или откройте полный процесс..."],
    ["Single source of truth for all multi-platform posts, statuses, publishing history, and bulk operations.", "Barcha platformalardagi postlar, holatlar va nashr tarixi bir joyda. Bir nechta postni birdan boshqarish ham shu yerda.", "Все посты, статусы и история публикаций на всех платформах в одном месте, включая массовые действия."],
    ["+ Quick draft", "+ Tezkor qoralama", "+ Быстрый черновик"],
    ["Open Create Workflow", "Ish jarayonini ochish", "Открыть процесс создания"],
    ["Recently updated", "Yaqinda yangilangan", "Недавно обновлённые"],
    ["Scheduled (soonest)", "Rejalashtirilgan (eng yaqini)", "Запланированные (ближайшие)"],
    ["Scheduled (latest)", "Rejalashtirilgan (eng kechi)", "Запланированные (поздние)"],
    ["Title A–Z", "Nomi A–Z", "Название A–Z"],
    ["{n} selected", "{n} ta tanlandi", "Выбрано: {n}"],
    ["Bulk schedule", "Birdan rejalashtirish", "Запланировать все"],
    ["Set status…", "Holatni belgilash…", "Задать статус…"],
    ["Schedule Posts", "Postlarni rejalashtirish", "Запланировать посты"],
    ["Reschedule Post", "Post vaqtini ko‘chirish", "Перенести пост"],
    ["Date & Time", "Sana va vaqt", "Дата и время"],
    ["Stagger interval between posts (hours, 0 = same time)", "Postlar orasidagi vaqt (soat, 0 = bir vaqtda)", "Интервал между постами (часы, 0 = одновременно)"],
    ["Save schedule", "Jadvalni saqlash", "Сохранить расписание"],
    ["Manage Platforms", "Platformalarni boshqarish", "Управление платформами"],
    ["Mode", "Amal", "Действие"],
    ["Add platforms", "Platforma qo‘shish", "Добавить платформы"],
    ["Remove platforms", "Platformani olib tashlash", "Убрать платформы"],
    ["Replace platforms", "Platformalarni almashtirish", "Заменить платформы"],
    ["Apply", "Qo‘llash", "Применить"],
    ["Search title, caption, or #hashtag...", "Nom, matn yoki #heshteg bo‘yicha qidirish...", "Поиск по названию, тексту или #хештегу..."],
    ["Platform filter", "Platforma bo‘yicha saralash", "Фильтр по платформе"],
    ["Status filter", "Holat bo‘yicha saralash", "Фильтр по статусу"],
    ["Date from", "Sanadan", "С даты"],
    ["Date to", "Sanagacha", "По дату"],
    ["From date", "Sanadan", "С даты"],
    ["To date", "Sanagacha", "По дату"],
    ["Sort posts", "Postlarni tartiblash", "Сортировка постов"],
    ["Bulk status", "Tanlanganlar holati", "Статус выбранных"],
    ["User uploads, AI images & videos, audio, brand assets, thumbnails, and recently used media in one private workspace vault.", "Yuklangan fayllar, AI rasm va videolar, audio, brend materiallari va yaqinda ishlatilgan media bitta yopiq joyda.", "Загруженные файлы, изображения и видео от AI, аудио, материалы бренда и недавно использованные медиа в одном закрытом хранилище."],
    ["Total assets", "Jami fayllar", "Всего файлов"],
    ["Filtered", "Saralangan", "Отфильтровано"],
    ["Storage used", "Band joy", "Занято места"],
    ["Folders", "Papkalar", "Папки"],
    ["Folder", "Papka", "Папка"],
    ["Tags", "Teglar", "Теги"],
    ["All types", "Barcha turlar", "Все типы"],
    ["User images", "Foydalanuvchi rasmlari", "Изображения пользователя"],
    ["User videos", "Foydalanuvchi videolari", "Видео пользователя"],
    ["Audio files", "Audio fayllar", "Аудиофайлы"],
    ["Brand assets", "Brend materiallari", "Материалы бренда"],
    ["Post thumbnails", "Post muqovalari", "Обложки постов"],
    ["Previously used", "Avval ishlatilgan", "Использованные ранее"],
    ["★ Favorites", "★ Sevimlilar", "★ Избранное"],
    ["Select all", "Hammasini tanlash", "Выбрать все"],
    ["Bulk download", "Tanlanganlarni yuklab olish", "Скачать выбранные"],
    ["Bulk delete", "Tanlanganlarni o‘chirish", "Удалить выбранные"],
    ["Clear", "Tozalash", "Очистить"],
    ["Media Preview", "Media ko‘rinishi", "Просмотр медиа"],
    ["Rename asset", "Fayl nomini o‘zgartirish", "Переименовать файл"],
    ["Tags (comma separated)", "Teglar (vergul bilan)", "Теги (через запятую)"],
    ["Download", "Yuklab olish", "Скачать"],
    ["Create folder", "Papka yaratish", "Создать папку"],
    ["Folder name", "Papka nomi", "Название папки"],
    ["Search by name, prompt, or tag...", "Nom, so‘rov yoki teg bo‘yicha qidirish...", "Поиск по названию, запросу или тегу..."],
    ["Filter by media type", "Media turi bo‘yicha saralash", "Фильтр по типу медиа"],
    ["Folders and Tags", "Papkalar va teglar", "Папки и теги"],
    ["Media assets", "Media fayllar", "Медиафайлы"],
    ["promo, reel, launch", "aksiya, reel, yangilik", "акция, reel, запуск"],
    ["e.g. Campaign assets", "Masalan: Kampaniya fayllari", "Например: Файлы кампании"],
    ["Content Planning & AI Planner", "Kontent rejalashtirish va AI reja", "Планирование контента и AI-планировщик"],
    ["Build weekly or monthly content plans, set goals and platform post counts, or ask AI to draft a structured plan. Nothing is published until you approve.", "Haftalik yoki oylik reja tuzing, maqsad va platformalar bo‘yicha postlar sonini belgilang yoki rejani AI’ga topshiring. Siz tasdiqlamaguningizcha hech narsa nashr qilinmaydi.", "Составьте план на неделю или месяц, задайте цели и число постов по платформам или поручите план AI. Без вашего одобрения ничего не публикуется."],
    ["AI CONTENT PLANNER", "AI KONTENT REJA", "AI-ПЛАНИРОВЩИК КОНТЕНТА"],
    ["Generate plan with AI", "AI yordamida reja tuzish", "Составить план с AI"],
    ["AI creates a draft plan only. Nothing is scheduled or published without your explicit approval.", "AI faqat qoralama reja tuzadi. Siz tasdiqlamasangiz, hech narsa rejalashtirilmaydi va nashr qilinmaydi.", "AI создаёт только черновик плана. Без вашего явного одобрения ничего не планируется и не публикуется."],
    ["What should AI plan?", "AI nimani rejalashtirsin?", "Что должен спланировать AI?"],
    ["Sample: Instagram 5 post + 3 Reel", "Namuna: Instagram 5 post + 3 Reel", "Пример: Instagram 5 постов + 3 Reel"],
    ["Period", "Davr", "Период"],
    ["Weekly plan", "Haftalik reja", "План на неделю"],
    ["Monthly plan", "Oylik reja", "План на месяц"],
    ["weekly", "haftalik", "на неделю"],
    ["monthly", "oylik", "на месяц"],
    ["Frequency", "Qanchalik tez-tez", "Частота"],
    ["Start date", "Boshlanish sanasi", "Дата начала"],
    ["End date", "Tugash sanasi", "Дата окончания"],
    ["Content goals", "Kontent maqsadlari", "Цели контента"],
    ["Topics (comma separated)", "Mavzular (vergul bilan)", "Темы (через запятую)"],
    ["Save Manual Plan", "Rejani qo‘lda saqlash", "Сохранить план вручную"],
    ["TARGETS & DISTRIBUTION", "MAQSADLAR VA TAQSIMOT", "ЦЕЛИ И РАСПРЕДЕЛЕНИЕ"],
    ["Posts per platform", "Har bir platformadagi postlar soni", "Постов на платформу"],
    ["Optional: specify exact post counts per platform for weekly or monthly plans.", "AI rejasi uchun ixtiyoriy. Rejani qo‘lda saqlashda kamida bitta platformaga postlar sonini yozing.", "Для AI-плана необязательно. Чтобы сохранить план вручную, укажите число постов хотя бы для одной платформы."],
    ["Plan title", "Reja nomi", "Название плана"],
    ["Saved Content Plans", "Saqlangan kontent rejalar", "Сохранённые контент-планы"],
    ["Masalan: Keyingi hafta Instagram uchun 5 ta post va 3 ta Reel rejalashtir", "Masalan: Keyingi hafta Instagram uchun 5 ta post va 3 ta Reel rejalashtir", "Например: Запланируй 5 постов и 3 Reel для Instagram на следующую неделю"],
    ["e.g. Daily / 5x per week", "Masalan: har kuni yoki haftada 5 marta", "Например: ежедневно или 5 раз в неделю"],
    ["Brand awareness, leads, product launch...", "Brendni tanitish, mijoz topish, yangi mahsulot...", "Узнаваемость бренда, заявки, запуск продукта..."],
    ["Product demo, Behind the scenes, Customer review", "Mahsulot namoyishi, Ish jarayoni, Mijoz fikri", "Демонстрация продукта, Закулисье, Отзыв клиента"],
    ["e.g. Week 2 Instagram & Telegram Growth", "Masalan: 2-hafta, Instagram va Telegram", "Например: Неделя 2, Instagram и Telegram"],
    ["Actions", "Amallar", "Действия"],
    ["Caption", "Matn", "Текст"],
    ["Could not load posts", "Postlarni yuklab bo‘lmadi", "Не удалось загрузить посты"],
    ["Could not load the calendar", "Kalendarni yuklab bo‘lmadi", "Не удалось загрузить календарь"],
    ["Could not load the Media Library", "Media kutubxonani yuklab bo‘lmadi", "Не удалось загрузить медиатеку"],
    ["Create a new post in Workflow or generate a draft plan in Content Planning.", "Ish jarayonida yangi post yarating yoki Kontent rejalashtirishda qoralama reja tuzing.", "Создайте пост в рабочем процессе или составьте черновик плана в разделе планирования."],
    ["Create draft", "Qoralama yaratish", "Создать черновик"],
    ["Create quick draft", "Tezkor qoralama yaratish", "Создать быстрый черновик"],
    ["Details", "Batafsil", "Подробнее"],
    ["Hashtags", "Heshteglar", "Хештеги"],
    ["No media files found", "Media fayllar topilmadi", "Медиафайлы не найдены"],
    ["None", "Yo‘q", "Нет"],
    ["No platform publications yet.", "Hali platformalarda nashr yo‘q.", "Публикаций на платформах пока нет."],
    ["No posts match your filters", "Saralashga mos post yo‘q", "Нет постов по этим фильтрам"],
    ["No posts on this day.", "Bu kunda post yo‘q.", "В этот день постов нет."],
    ["No preview available", "Ko‘rinish mavjud emas", "Предпросмотр недоступен"],
    ["No scheduled or draft posts", "Rejalashtirilgan yoki qoralama post yo‘q", "Нет запланированных постов и черновиков"],
    ["No tags yet", "Hali teglar yo‘q", "Тегов пока нет"],
    ["Post", "Post", "Пост"],
    ["Preview", "Ko‘rish", "Просмотр"],
    ["Publishing status & history", "Nashr holati va tarixi", "Статус и история публикаций"],
    ["Show less", "Kamroq ko‘rsatish", "Показать меньше"],
    ["Show more", "Ko‘proq ko‘rsatish", "Показать ещё"],
    ["Load more", "Yana yuklash", "Загрузить ещё"],
    ["+{n} more", "yana {n} ta", "ещё {n}"],
    ["Unfiled", "Papkasiz", "Без папки"],
    ["Unscheduled", "Vaqti belgilanmagan", "Без даты"],
    ["Not scheduled", "Rejalashtirilmagan", "Не запланировано"],
    ["Add post", "Post qo‘shish", "Добавить пост"],
    ["Favorite", "Sevimli", "В избранное"],
    ["List View", "Ro‘yxat ko‘rinishi", "Список"],
    ["Select all posts", "Barcha postlarni tanlash", "Выбрать все посты"],
    ["Creating…", "Yaratilmoqda…", "Создаём…"],
    ["Enter a folder name.", "Papka nomini yozing.", "Введите название папки."],
    ["Could not create folder. Please try again.", "Papka yaratilmadi. Qayta urinib ko‘ring.", "Не удалось создать папку. Попробуйте ещё раз."],
    ["Delete folder", "Papkani o‘chirish", "Удалить папку"],
    ["Delete folder?", "Papka o‘chirilsinmi?", "Удалить папку?"],
    ["Assets inside will remain in Media Library as Unfiled.", "Ichidagi fayllar Media kutubxonada papkasiz qoladi.", "Файлы внутри останутся в медиатеке без папки."],
    ["Delete asset?", "Fayl o‘chirilsinmi?", "Удалить файл?"],
    ["Permanently delete “{name}”?", "“{name}” butunlay o‘chirilsinmi?", "Удалить «{name}» навсегда?"],
    ["Delete “{name}”?", "“{name}” o‘chirilsinmi?", "Удалить «{name}»?"],
    ["Delete post", "Postni o‘chirish", "Удалить пост"],
    ["Delete post?", "Post o‘chirilsinmi?", "Удалить пост?"],
    ["This action cannot be undone.", "Buni ortga qaytarib bo‘lmaydi.", "Это действие нельзя отменить."],
    ["Delete all", "Hammasini o‘chirish", "Удалить все"],
    ["Delete selected media?", "Tanlangan media o‘chirilsinmi?", "Удалить выбранные медиа?"],
    ["This will permanently delete {n} asset(s).", "{n} ta fayl butunlay o‘chiriladi.", "Будет навсегда удалено файлов: {n}."],
    ["Delete selected posts?", "Tanlangan postlar o‘chirilsinmi?", "Удалить выбранные посты?"],
    ["Permanently delete {n} post(s)? This cannot be undone.", "{n} ta post butunlay o‘chirilsinmi? Buni ortga qaytarib bo‘lmaydi.", "Удалить посты навсегда: {n}? Это действие нельзя отменить."],
    ["Archive selected posts?", "Tanlangan postlar arxivlansinmi?", "Архивировать выбранные посты?"],
    ["Archive {n} post(s)?", "{n} ta post arxivlansinmi?", "Архивировать посты: {n}?"],
    ["Choose a date and time for a scheduled post.", "Rejalashtirilgan post uchun sana va vaqtni tanlang.", "Выберите дату и время для запланированного поста."],
    ["Choose a date and time.", "Sana va vaqtni tanlang.", "Выберите дату и время."],
    ["Enter a post title before saving.", "Saqlashdan oldin post nomini yozing.", "Введите название поста перед сохранением."],
    ["Select at least one platform.", "Kamida bitta platformani tanlang.", "Выберите хотя бы одну платформу."],
    ["Post archived.", "Post arxivlandi.", "Пост архивирован."],
    ["Post duplicated as draft.", "Postdan qoralama nusxa olindi.", "Пост скопирован как черновик."],
    ["Post added to calendar.", "Post kalendarga qo‘shildi.", "Пост добавлен в календарь."],
    ["Post deleted.", "Post o‘chirildi.", "Пост удалён."],
    ["Post rescheduled.", "Post vaqti ko‘chirildi.", "Пост перенесён."],
    ["Post moved to {n}-{n}-{n}.", "Post {n}-{n}-{n} kuniga ko‘chirildi.", "Пост перенесён на {n}-{n}-{n}."],
    ["Archived {n} post(s).", "{n} ta post arxivlandi.", "Архивировано постов: {n}."],
    ["Deleted {n} post(s).", "{n} ta post o‘chirildi.", "Удалено постов: {n}."],
    ["Bulk status updated.", "Tanlangan postlar holati yangilandi.", "Статус выбранных постов обновлён."],
    ["Draft created.", "Qoralama yaratildi.", "Черновик создан."],
    ["Platforms updated.", "Platformalar yangilandi.", "Платформы обновлены."],
    ["Schedule updated.", "Jadval yangilandi.", "Расписание обновлено."],
    ["Deleted {n} asset(s).", "{n} ta fayl o‘chirildi.", "Удалено файлов: {n}."],
    ["Prepared {n} download link(s).", "{n} ta yuklab olish havolasi tayyorlandi.", "Подготовлено ссылок для скачивания: {n}."],
    ["Uploaded {n} file(s). Approve them before using them in a post.", "{n} ta fayl yuklandi. Postda ishlatishdan oldin ularni tasdiqlang.", "Загружено файлов: {n}. Одобрите их перед использованием в публикации."],
    ["Only a workspace owner or admin can approve content.", "Kontentni faqat egasi yoki admin tasdiqlay oladi.", "Одобрить контент может только владелец или администратор."],
    ["Uploaded {n} file(s) successfully.", "{n} ta fayl yuklandi.", "Загружено файлов: {n}."],
    ["Uploading {n} file(s)...", "{n} ta fayl yuklanmoqda...", "Загружаем файлы: {n}..."],
    ["Asset deleted.", "Fayl o‘chirildi.", "Файл удалён."],
    ["Asset duplicated.", "Fayl nusxalandi.", "Файл скопирован."],
    ["Asset updated.", "Fayl yangilandi.", "Файл обновлён."],
    ["Folder created.", "Papka yaratildi.", "Папка создана."],
    ["Folder deleted.", "Papka o‘chirildi.", "Папка удалена."],
    ["Media storage is not configured. No upload record was created.", "Media saqlash joyi hozir ishlamayapti. Fayl yuklanmadi, birozdan keyin qayta urinib ko‘ring.", "Хранилище медиа сейчас недоступно. Файл не загружен, попробуйте чуть позже."],
    ["Sign in and select a workspace to manage your Media Library.", "Media kutubxonani boshqarish uchun tizimga kiring va ish maydonini tanlang.", "Войдите и выберите рабочее пространство, чтобы управлять медиатекой."],
    ["Sign in and select a workspace to manage posts.", "Postlarni boshqarish uchun tizimga kiring va ish maydonini tanlang.", "Войдите и выберите рабочее пространство, чтобы управлять постами."],
    ["Sign in and select a workspace to view your Content Calendar.", "Kontent kalendarini ko‘rish uchun tizimga kiring va ish maydonini tanlang.", "Войдите и выберите рабочее пространство, чтобы открыть календарь."],
    ["Sign in and select a workspace to manage Content Plans.", "Kontent rejalarni boshqarish uchun tizimga kiring va ish maydonini tanlang.", "Войдите и выберите рабочее пространство, чтобы управлять планами."],
    ["No content plans yet", "Hali kontent rejalar yo‘q", "Контент-планов пока нет"],
    ["Use the AI Content Planner or save a manual weekly/monthly plan above.", "Yuqorida AI rejadan foydalaning yoki rejani qo‘lda saqlang.", "Используйте AI-планировщик или сохраните план вручную выше."],
    ["Timezone saved: {name}", "Vaqt mintaqasi saqlandi: {name}", "Часовой пояс сохранён: {name}"],
    ["Could not upload {name}.", "{name} yuklanmadi.", "Не удалось загрузить {name}."],
    ["Open / Move", "Ochish / ko‘chirish", "Открыть / перенести"],
    ["Click \"+ New post\" to schedule content on the calendar.", "Kalendarga post qo‘yish uchun “+ Yangi post” tugmasini bosing.", "Нажмите «+ Новый пост», чтобы запланировать контент."],
    ["Upload images, videos, or audio files, or generate assets in Creative Studio / Workflow.", "Rasm, video yoki audio yuklang yoki Creative Studio’da yarating.", "Загрузите изображения, видео или аудио либо создайте их в Creative Studio."],
    ["post", "post", "пост"],
    ["Date ({name})", "Sana ({name})", "Дата ({name})"],
    ["Scheduled ({name})", "Rejalashtirilgan ({name})", "Запланировано ({name})"],
    ["Show more ({n} remaining)", "Ko‘proq ko‘rsatish (yana {n} ta)", "Показать ещё (осталось {n})"],
    ["Load more ({n} remaining)", "Yana yuklash (yana {n} ta)", "Загрузить ещё (осталось {n})"],
    ["Media Library asset attached:", "Media kutubxonadan biriktirildi:", "Прикреплено из медиатеки:"],
    ["Open Media Library", "Media kutubxonani ochish", "Открыть медиатеку"],
    ["Goal", "Maqsad", "Цель"],
    ["Date", "Sana", "Дата"],
    ["Type", "Turi", "Тип"],
    ["Title", "Nomi", "Название"],
    ["Title & Idea", "Nomi va g‘oya", "Название и идея"],
    ["No items in this plan yet.", "Bu rejada hali postlar yo‘q.", "В этом плане пока нет постов."],
    ["Approve plan & create draft posts?", "Reja tasdiqlanib, qoralama postlar yaratilsinmi?", "Одобрить план и создать черновики постов?"],
    ["This creates Draft posts in Content Management. Nothing will be published automatically.", "Kontent boshqaruvida qoralama postlar yaratiladi. Hech narsa o‘zi nashr qilinmaydi.", "В управлении контентом появятся черновики. Ничего не публикуется автоматически."],
    ["Approve & Create Drafts", "Tasdiqlash va qoralama yaratish", "Одобрить и создать черновики"],
    ["Plan approved! Created {n} draft post(s) in Content Management.", "Reja tasdiqlandi. Kontent boshqaruvida {n} ta qoralama post yaratildi.", "План одобрен. Создано черновиков в управлении контентом: {n}."],
    ["Delete content plan?", "Kontent reja o‘chirilsinmi?", "Удалить контент-план?"],
    ["Existing posts will not be deleted.", "Mavjud postlar o‘chirilmaydi.", "Существующие посты не удаляются."],
    ["Delete plan", "Rejani o‘chirish", "Удалить план"],
    ["Plan deleted.", "Reja o‘chirildi.", "План удалён."],
    ["Generating AI draft plan...", "AI qoralama reja tuzmoqda...", "AI составляет черновик плана..."],
    ["Saving plan...", "Reja saqlanmoqda...", "Сохраняем план..."],
    ["Draft content plan created. Review and approve when ready.", "Qoralama reja yaratildi. Tekshirib, tayyor bo‘lganda tasdiqlang.", "Черновик плана создан. Проверьте и одобрите, когда будете готовы."],
    ["Set how many posts you need for at least one platform.", "Kamida bitta platforma uchun postlar sonini yozing.", "Укажите число постов хотя бы для одной платформы."],
    ["Add at least one post before saving a content plan.", "Rejani saqlashdan oldin kamida bitta post qo‘shing.", "Добавьте хотя бы один пост перед сохранением плана."],
    ["A content plan must contain at least one post before approval.", "Tasdiqlashdan oldin rejada kamida bitta post bo‘lishi kerak.", "Перед одобрением в плане должен быть хотя бы один пост."],
    ["Provide an AI planning prompt or platform targets.", "AI nimani rejalashtirishini yozing yoki platformalar uchun postlar sonini belgilang.", "Опишите, что спланировать, или укажите число постов по платформам."],
    ["end_date must be on or after start_date.", "Tugash sanasi boshlanish sanasidan oldin bo‘lmasligi kerak.", "Дата окончания не может быть раньше даты начала."],
    ["Mon", "Du", "Пн"],
    ["Tue", "Se", "Вт"],
    ["Wed", "Ch", "Ср"],
    ["Thu", "Pa", "Чт"],
    ["Fri", "Ju", "Пт"],
    ["Sat", "Sh", "Сб"],
    ["Sun", "Ya", "Вс"],
    ["Updated", "Yangilangan", "Обновлено"],
    ["Create post on {date}", "{date} kuniga post yaratish", "Создать пост на {date}"],
    ["story", "story", "story"],
    ["video", "video", "видео"]
  ];

  if (window.AIVANTA_I18N?.register) {
    window.AIVANTA_I18N.register(I18N_ROWS);
  }

  const t = (key, vars) => window.AIVANTA_I18N?.t?.(key, vars)
    || Object.entries(vars || {}).reduce((text, [name, value]) => text.replace("{" + name + "}", value), key);

  const STATUS_LABELS = {
    draft: "Draft",
    in_progress: "In Progress",
    in_review: "Pending Approval",
    approved: "Approved",
    scheduled: "Scheduled",
    publishing: "Publishing",
    published: "Published",
    failed: "Failed",
    rejected: "Failed",
    archived: "Archived"
  };

  const PLATFORMS = ["instagram", "telegram", "tiktok", "youtube", "facebook", "linkedin", "x", "threads"];

  const TIMEZONES = [
    "Asia/Tashkent",
    "UTC",
    "Asia/Almaty",
    "Asia/Dubai",
    "Europe/Moscow",
    "Europe/London",
    "Europe/Berlin",
    "America/New_York",
    "America/Los_Angeles",
    "Asia/Tokyo"
  ];

  function esc(v) {
    return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (!n) return "—";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / (1024 * 1024)).toFixed(2) + " MB";
  }

  function formatDuration(sec) {
    const n = Number(sec || 0);
    if (!n) return "";
    const m = Math.floor(n / 60);
    const s = Math.round(n % 60);
    return m + ":" + String(s).padStart(2, "0");
  }

  function formatDateInTz(iso, tz = "Asia/Tashkent") {
    if (!iso) return "—";
    try {
      const localized = window.AIVANTA_I18N?.formatDate?.(iso, { timeZone: tz });
      if (localized) return localized;
      return new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        year: "numeric",
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      }).format(new Date(iso));
    } catch {
      return String(iso).slice(0, 16).replace("T", " ");
    }
  }

  function dateKeyInTz(iso, tz = "Asia/Tashkent") {
    if (!iso) return "";
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).formatToParts(new Date(iso));
      const y = parts.find(p => p.type === "year")?.value;
      const m = parts.find(p => p.type === "month")?.value;
      const d = parts.find(p => p.type === "day")?.value;
      return `${y}-${m}-${d}`;
    } catch {
      return String(iso).slice(0, 10);
    }
  }

  function timeKeyInTz(iso, tz = "Asia/Tashkent") {
    if (!iso) return "10:00";
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23"
      }).formatToParts(new Date(iso));
      const h = parts.find(p => p.type === "hour")?.value;
      const m = parts.find(p => p.type === "minute")?.value;
      return `${h}:${m}`;
    } catch {
      return String(iso).slice(11, 16);
    }
  }

  // Convert a wall-clock time in the selected IANA timezone to an ISO UTC instant.
  function localDateTimeToIso(date, time, tz = "Asia/Tashkent") {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
    const clock = /^(\d{2}):(\d{2})$/.exec(String(time || ""));
    if (!match || !clock) throw new Error("A valid local date and time are required.");
    const [year, month, day, hour, minute] = [...match.slice(1), ...clock.slice(1)].map(Number);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
      throw new Error("A valid local date and time are required.");
    }
    const target = Date.UTC(year, month - 1, day, hour, minute);
    let guess = target;
    for (let i = 0; i < 4; i++) {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23"
      }).formatToParts(new Date(guess));
      const get = type => Number(parts.find(p => p.type === type)?.value);
      const represented = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
      const delta = target - represented;
      if (!delta) break;
      guess += delta;
    }
    return new Date(guess).toISOString();
  }

  function getSessionToken() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !/^sb-.+-auth-token$/.test(k)) continue;
        let raw = localStorage.getItem(k);
        if (!raw) continue;
        if (raw.startsWith("base64-")) {
          try { raw = atob(raw.slice(7)); } catch { continue; }
        }
        const parsed = JSON.parse(raw);
        const sess = parsed?.currentSession || parsed;
        if (sess?.access_token) return sess.access_token;
      }
    } catch {}
    return "";
  }

  let sharedClient = null;
  function getSupabaseClient() {
    if (sharedClient) return sharedClient;
    const url = window.AIVANTA_SUPABASE_URL;
    const key = window.AIVANTA_SUPABASE_KEY;
    if (window.supabase?.createClient && url && key) {
      sharedClient = window.supabase.createClient(url, key);
    }
    return sharedClient;
  }

  // The SDK refreshes an expired access token; the localStorage copy is only a
  // fallback for pages where the SDK could not be loaded.
  async function getSession() {
    try {
      const { data } = await getSupabaseClient().auth.getSession();
      if (data?.session?.access_token) return data.session;
    } catch {}
    const token = getSessionToken();
    return token ? { access_token: token } : null;
  }

  function rememberedClientId(userId) {
    try {
      const ctx = JSON.parse(localStorage.getItem("aivanta.marketing-context.v1") || "null");
      if (ctx?.clientId && (!userId || ctx.userId === userId)) return ctx.clientId;
    } catch {}
    return localStorage.getItem("aivanta_active_client_id") || "";
  }

  async function resolveClientContext() {
    const session = await getSession();
    const token = session?.access_token || "";
    if (!token) return { clientId: "", token: "" };
    const wanted = new URLSearchParams(location.search).get("client_id") || rememberedClientId(session.user?.id);
    const sb = getSupabaseClient();
    // Without an SDK session the query would run signed out and return nothing.
    if (sb && session.user?.id) {
      try {
        // RLS returns only brands of the signed-in user's workspaces, so a brand
        // remembered from another account is never reused.
        const { data, error } = await sb.from("workspace_clients").select("id,name,timezone").order("created_at", { ascending: false }).limit(200);
        if (!error && Array.isArray(data)) {
          const client = data.find(row => row.id === wanted) || data[0];
          if (!client) return { clientId: "", token };
          localStorage.setItem("aivanta_active_client_id", client.id);
          return { clientId: client.id, token, client };
        }
      } catch {}
    }
    if (wanted) localStorage.setItem("aivanta_active_client_id", wanted);
    return { clientId: wanted, token };
  }

  async function apiRequest(path, options = {}) {
    const token = (await getSession())?.access_token || "";
    const res = await fetch(path, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(options.headers || {})
      }
    });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (HTTP ${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function showBanner(el, msg, kind = "info") {
    if (!el) return;
    el.className = "co-banner is-visible co-banner-" + kind;
    el.textContent = msg;
  }

  function hideBanner(el) {
    if (!el) return;
    el.className = "co-banner";
    el.textContent = "";
  }

  // A page banner is hidden behind an open dialog, so errors are shown inside it.
  function modalError(modal, msg) {
    const box = modal?.querySelector(".co-modal");
    if (!box) return;
    let el = box.querySelector("[data-modal-error]");
    if (!msg) { el?.remove(); return; }
    if (!el) {
      el = document.createElement("div");
      el.setAttribute("data-modal-error", "");
      el.setAttribute("role", "alert");
      box.querySelector(".co-modal-head")?.after(el);
    }
    el.className = "co-banner is-visible co-banner-error";
    el.textContent = msg;
  }

  // Runs a button handler once at a time and reports failures instead of leaving
  // an unhandled rejection and a dialog that silently does nothing.
  async function runAction(button, onError, task) {
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try { await task(); }
    catch (err) { onError(err?.message || "Request failed."); }
    finally { if (button) button.disabled = false; }
  }

  // A failed request must always reach the person, also from handlers without try/catch.
  window.addEventListener?.("unhandledrejection", event => {
    const banner = document.querySelector("main .co-banner");
    if (!banner || !event.reason?.message) return;
    event.preventDefault();
    showBanner(banner, event.reason.message, "error");
  });

  if (typeof document !== "undefined") document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    const open = [...document.querySelectorAll(".co-modal-backdrop.is-open")].pop();
    open?.querySelector("#coConfirmCancel, .co-modal-head button")?.click();
  });

  function confirmAction(title, message, confirmLabel = "Confirm") {
    return new Promise(resolve => {
      let backdrop = document.getElementById("coConfirmModal");
      if (!backdrop) {
        backdrop = document.createElement("div");
        backdrop.id = "coConfirmModal";
        backdrop.className = "co-modal-backdrop";
        backdrop.innerHTML = `
          <div class="co-modal" role="dialog" aria-modal="true" style="max-width:440px">
            <div class="co-modal-head"><h2 id="coConfirmTitle"></h2></div>
            <p id="coConfirmMsg" style="color:var(--co-muted);font-size:14px;line-height:1.5;margin:0 0 18px"></p>
            <div class="co-actions" style="justify-content:flex-end">
              <button type="button" class="co-btn" id="coConfirmCancel">Cancel</button>
              <button type="button" class="co-btn co-btn-danger" id="coConfirmOk">Confirm</button>
            </div>
          </div>`;
        document.body.appendChild(backdrop);
      }
      backdrop.querySelector("#coConfirmTitle").textContent = title;
      backdrop.querySelector("#coConfirmMsg").textContent = message;
      const okBtn = backdrop.querySelector("#coConfirmOk");
      const cancelBtn = backdrop.querySelector("#coConfirmCancel");
      okBtn.textContent = confirmLabel;
      backdrop.classList.add("is-open");

      const done = val => {
        backdrop.classList.remove("is-open");
        okBtn.onclick = null;
        cancelBtn.onclick = null;
        resolve(val);
      };
      okBtn.onclick = () => done(true);
      cancelBtn.onclick = () => done(false);
    });
  }

  function handoffMediaToWorkflow(asset, step = "create") {
    try {
      sessionStorage.setItem("aivanta_workflow_handoff_media", JSON.stringify({
        id: asset.id,
        title: asset.title,
        storage_path: asset.storage_path,
        preview_url: asset.preview_url || "",
        mime_type: asset.mime_type || "",
        media_kind: asset.media_kind || "user_image",
        width: asset.width || null,
        height: asset.height || null,
        duration_seconds: asset.duration_seconds || null
      }));
    } catch {}
    location.href = "/workflow.html?step=" + encodeURIComponent(step) + "&media_id=" + encodeURIComponent(asset.id);
  }

  function handoffPostToWorkflow(post, step = "edit") {
    try {
      sessionStorage.setItem("aivanta_workflow_handoff_post", JSON.stringify({
        id: post.id,
        client_id: post.client_id || "",
        title: post.title || "",
        content: post.content || "",
        hashtags: post.hashtags || [],
        target_platforms: post.platforms || post.target_platforms || [],
        scheduled_at: post.scheduled_at || "",
        content_type: post.content_type || "post",
        status: post.status || "",
        media: post.media || []
      }));
    } catch {}
    location.href = "/workflow.html?step=" + encodeURIComponent(step) + "&post_id=" + encodeURIComponent(post.id);
  }

  window.AIVANTA_CO = {
    STATUS_LABELS,
    PLATFORMS,
    TIMEZONES,
    esc,
    formatBytes,
    formatDuration,
    formatDateInTz,
    dateKeyInTz,
    timeKeyInTz,
    localDateTimeToIso,
    t,
    getSessionToken,
    getSession,
    getSupabaseClient,
    modalError,
    runAction,
    resolveClientContext,
    apiRequest,
    showBanner,
    hideBanner,
    confirmAction,
    handoffMediaToWorkflow,
    handoffPostToWorkflow
  };
})();
