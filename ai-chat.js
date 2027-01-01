(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const TRANSLATIONS = [
    ["AI Chat & Social Autopilot", "AI Chat va Avtopilot", "AI-чат и автопилот соцсетей"],
    ["Upload and post yourself, or consult AIVANTA AI to plan trends, captions, and schedules under your control.", "Faylni o‘zingiz yuklab joylang yoki AIVANTA AI bilan maslahatlashib, trendlar, tavsif va rejalarni o‘z nazoratingizda yuriting.", "Загружайте и публикуйте сами или советуйтесь с AIVANTA AI — тренды, описания и расписание под вашим контролем."],
    ["AI Assistant", "AI Yordamchi", "AI-помощник"],
    ["Manual Upload & Post", "Qo‘lda joylash", "Загрузить вручную"],
    ["AIVANTA AI Assistant", "AIVANTA AI Yordamchi", "Помощник AIVANTA AI"],
    ["Autopilot: OFF", "Avtopilot: O‘CHIRILGAN", "Автопилот: ВЫКЛ"],
    ["Autopilot: ON", "Avtopilot: YOQILGAN", "Автопилот: ВКЛ"],
    ["Autopilot is OFF — every AI-created post is saved as a draft requiring your approval.", "Avtopilot O‘CHIRILGAN — AI yaratgan har bir post sizning tasdig‘ingizni kutuvchi qoralama sifatida saqlanadi.", "Автопилот ВЫКЛ — каждый пост от AI сохраняется как черновик и требует вашего одобрения."],
    ["Autopilot is ON — approved categories can be scheduled within your daily limit and quiet hours.", "Avtopilot YOQILGAN — ruxsat berilgan toifadagi postlar kunlik limit va tinch soatlar ichida rejalashtirilishi mumkin.", "Автопилот ВКЛ — разрешённые категории могут планироваться в пределах дневного лимита и тихих часов."],
    ["New chat", "Yangi suhbat", "Новый чат"],
    ["5-post plan for this week", "Bu hafta uchun 5 ta post rejasi", "План из 5 постов на эту неделю"],
    ["Show trends", "Trendlarni ko‘rsat", "Показать тренды"],
    ["Write a caption for this image", "Shu rasmga tavsif yoz", "Напиши описание к этому фото"],
    ["Schedule for tomorrow at 19:00", "Ertaga 19:00 ga joyla", "Запланируй на завтра в 19:00"],
    ["Ask AIVANTA AI for ideas, captions, trends, or a weekly plan...", "AIVANTA AI’dan g‘oya, tavsif, trend yoki haftalik reja so‘rang...", "Попросите AIVANTA AI о идеях, описании, трендах или плане..."],
    ["Send", "Yuborish", "Отправить"],
    ["Trending Ideas", "Trend g‘oyalar", "Идеи трендов"],
    ["Sample", "Namuna", "Пример"],
    ["Sample trends (no external paid API connected). Click any trend to use it in chat.", "Namuna trendlar (tashqi pullik API ulanmagan). Chatda ishlatish uchun istalgan trendni bosing.", "Примеры трендов (внешний платный API не подключён). Нажмите на любой тренд для чата."],
    ["Autopilot Guard", "Avtopilot nazorati", "Защита автопилота"],
    ["Configure Autopilot", "Avtopilotni sozlash", "Настроить автопилот"],
    ["1. Upload media & write caption", "1. Media yuklang va tavsif yozing", "1. Загрузите медиа и напишите текст"],
    ["Upload your photo or video and publish directly through AIVANTA's standard publishing flow.", "Rasm yoki videoni yuklang va AIVANTA standart nashr oqimi orqali joylang.", "Загрузите фото или видео и опубликуйте через стандартный поток AIVANTA."],
    ["Drop photo or video here, or click to browse", "Rasm yoki videoni bu yerga tashlang yoki tanlang", "Перетащите фото/видео сюда или выберите файл"],
    ["Post title (optional)", "Post sarlavhasi (ixtiyoriy)", "Заголовок поста (необязательно)"],
    ["Caption", "Tavsif", "Описание"],
    ["Improve with AI", "AI bilan yaxshilash", "Улучшить с AI"],
    ["Hashtags", "Xeshteglar", "Хэштеги"],
    ["2. Choose networks & time", "2. Tarmoqlar va vaqtni tanlang", "2. Выберите соцсети и время"],
    ["Select connected social networks and decide whether to save as a draft, schedule, or publish.", "Ulangan ijtimoiy tarmoqlarni tanlang va qoralama, reja yoki nashrni belgilang.", "Выберите подключённые соцсети: черновик, расписание или публикация."],
    ["Schedule time (optional)", "Rejalashtirish vaqti (ixtiyoriy)", "Время публикации (необязательно)"],
    ["Save as Draft", "Qoralama saqlash", "Сохранить черновик"],
    ["Schedule Post", "Rejalashtirish", "Запланировать"],
    ["Publish Now", "Hozir joylash", "Опубликовать сейчас"],
    ["Autopilot Settings", "Avtopilot sozlamalari", "Настройки автопилота"],
    ["Enable Autopilot for this brand", "Ushbu brend uchun Avtopilotni yoqish", "Включить автопилот для этого бренда"],
    ["Maximum posts per day (1–5)", "Kuniga maksimal postlar (1–5)", "Максимум постов в день (1–5)"],
    ["Allowed networks", "Ruxsat berilgan tarmoqlar", "Разрешённые соцсети"],
    ["Allowed content categories", "Ruxsat berilgan kontent toifalari", "Разрешённые категории контента"],
    ["Quiet hours start (0–23)", "Tinch soatlar boshlanishi (0–23)", "Начало тихих часов (0–23)"],
    ["Quiet hours end (0–23)", "Tinch soatlar tugashi (0–23)", "Конец тихих часов (0–23)"],
    ["Only workspace owners and admins can save autopilot settings.", "Avtopilot sozlamalarini faqat ish maydoni egasi yoki admin saqlay oladi.", "Менять настройки автопилота могут только владелец или админ."],
    ["Cancel", "Bekor qilish", "Отмена"],
    ["Save Settings", "Saqlash", "Сохранить"],
    ["Approve", "Tasdiqlash", "Одобрить"],
    ["Edit", "Tahrirlash", "Изменить"],
    ["Reject", "Rad etish", "Отклонить"],
    ["Approved (Draft)", "Tasdiqlandi (Qoralama)", "Одобрено (Черновик)"],
    ["Scheduled (Autopilot)", "Rejalashtirildi (Avtopilot)", "Запланировано (Автопилот)"],
    ["Rejected", "Rad etildi", "Отклонено"],
    ["Create draft post","Post qoralamasini yaratish","Создать черновик поста"],
    ["Write caption","Tavsif yozish","Написать описание"],
    ["Suggested hashtags","Tavsiya etilgan xeshteglar","Рекомендуемые хэштеги"],
    ["Weekly content plan","Haftalik kontent rejasi","Недельный контент-план"],
    ["Schedule suggestion","Joylash vaqti bo‘yicha taklif","Предложение времени публикации"],
    ["Trend ideas","Trend g‘oyalari","Идеи на основе трендов"],
    ["Other action","Boshqa amal","Другое действие"],
    ["Pending approval","Tasdiq kutilmoqda","Ожидает одобрения"],
    ["Autopilot enabled","Yoqilgan","Включено"],
    ["Autopilot disabled","O‘chirilgan","Выключено"],
    ["Save & Approve", "Saqlash va tasdiqlash", "Сохранить и одобрить"],
    ["Demo / Mock mode", "Demo / Sinov rejimi", "Демо / Тестовый режим"]
  ];

  const t = (key) => window.AIVANTA_I18N?.t ? window.AIVANTA_I18N.t(key) : key;
  const lang = () => window.AIVANTA_I18N?.getLanguage ? window.AIVANTA_I18N.getLanguage() : "uz";

  const registerI18n = () => window.AIVANTA_I18N?.register(TRANSLATIONS);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", registerI18n, { once: true });
  else registerI18n();

  const PLATFORMS = ["instagram", "telegram", "tiktok", "youtube", "facebook", "threads", "x"];
  const CATEGORIES = [
    { id: "educational", label: { uz: "Ta’limiy", en: "Educational", ru: "Обучающий" } },
    { id: "tips", label: { uz: "Maslahatlar", en: "Tips", ru: "Советы" } },
    { id: "product", label: { uz: "Mahsulot", en: "Product", ru: "Продукт" } },
    { id: "behind_the_scenes", label: { uz: "Ish jarayoni", en: "Behind the scenes", ru: "Закулисье" } },
    { id: "trend_commentary", label: { uz: "Trend sharhi", en: "Trend commentary", ru: "Разбор трендов" } },
    { id: "announcement", label: { uz: "E’lon", en: "Announcement", ru: "Анонс" } }
  ];

  const CHIP_PROMPTS = {
    week_plan: {
      uz: "Bu hafta uchun 5 ta post rejasi tuzib ber",
      en: "Create a 5-post content plan for this week",
      ru: "Составь контент-план из 5 постов на эту неделю"
    },
    trends: {
      uz: "Trendlarni ko‘rsat va brendimizga mos g‘oya ber",
      en: "Show trends and suggest a post idea for our brand",
      ru: "Покажи тренды и предложи идею поста для нашего бренда"
    },
    caption: {
      uz: "Shu rasmga jozibali tavsif va xeshteglar yoz",
      en: "Write an engaging caption and hashtags for this image",
      ru: "Напиши привлекательное описание и хэштеги к этому фото"
    },
    schedule: {
      uz: "Ertaga 19:00 ga Instagram va Telegram uchun post rejalashtir",
      en: "Schedule a post for tomorrow at 19:00 for Instagram and Telegram",
      ru: "Запланируй пост на завтра в 19:00 для Instagram и Telegram"
    }
  };

  const db = window.supabase?.createClient && window.AIVANTA_SUPABASE_URL && window.AIVANTA_SUPABASE_KEY
    ? window.supabase.createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY)
    : null;

  const isDemoMode = new URLSearchParams(location.search).get("demo") === "1";

  const state = {
    session: null,
    workspaces: [],
    clients: [],
    selectedClientId: "",
    role: "owner",
    canManageAutopilot: true,
    mode: "assistant",
    messages: [],
    attachments: [],
    manualFile: null,
    manualMediaRef: null,
    accounts: [],
    trends: [],
    trendsNotice: "",
    autopilot: {
      enabled: false,
      max_posts_per_day: 1,
      allowed_networks: [],
      allowed_categories: [],
      quiet_hours_start: 22,
      quiet_hours_end: 8,
      timezone: "Asia/Tashkent",
      require_approval: true
    }
  };

  async function apiFetch(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    if (state.session?.access_token) headers.Authorization = "Bearer " + state.session.access_token;
    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data?.error || "Request failed (" + res.status + ")");
      err.status = res.status;
      err.code = data?.code;
      throw err;
    }
    return data;
  }

  function setStatus(id, text, isError = false) {
    const el = $(id);
    if (!el) return;
    el.textContent = text || "";
    el.style.color = isError ? "#fca5a5" : "#c4b5fd";
  }

  function setMode(mode) {
    state.mode = mode === "manual" ? "manual" : "assistant";
    const isAst = state.mode === "assistant";
    $("panel-assistant").hidden = !isAst;
    $("panel-manual").hidden = isAst;
    $("tab-assistant").classList.toggle("is-active", isAst);
    $("tab-manual").classList.toggle("is-active", !isAst);
    $("tab-assistant").setAttribute("aria-selected", String(isAst));
    $("tab-manual").setAttribute("aria-selected", String(!isAst));
  }

  function renderAutopilotSummary() {
    const ap = state.autopilot;
    const dot = $("aic-ap-dot");
    const pill = $("aic-ap-pill-label");
    const badge = $("aic-ap-status-badge");
    const note = $("aic-safety-note");

    if (dot) dot.className = "aic-dot " + (ap.enabled ? "aic-dot-on" : "aic-dot-off");
    if (pill) pill.textContent = t(ap.enabled ? "Autopilot: ON" : "Autopilot: OFF");
    if (badge) {
      badge.textContent = t(ap.enabled ? "Autopilot enabled" : "Autopilot disabled");
      badge.className = "aic-badge " + (ap.enabled ? "aic-badge-on" : "aic-badge-off");
    }
    if (note) {
      note.textContent = t(ap.enabled
        ? "Autopilot is ON — approved categories can be scheduled within your daily limit and quiet hours."
        : "Autopilot is OFF — every AI-created post is saved as a draft requiring your approval.");
    }

    const list = $("aic-ap-summary");
    if (!list) return;
    const l = lang();
    const lines = l === "uz"
      ? [
          `Holat: ${ap.enabled ? "Yoqilgan" : "O‘chirilgan (faqat qoralama)"}`,
          `Kunlik limit: ${ap.max_posts_per_day} post / kun`,
          `Tarmoqlar: ${ap.allowed_networks.length ? ap.allowed_networks.join(", ") : "Tanlanmagan"}`,
          `Tinch soatlar: ${String(ap.quiet_hours_start).padStart(2, "0")}:00 – ${String(ap.quiet_hours_end).padStart(2, "0")}:00 (${ap.timezone})`
        ]
      : l === "ru"
        ? [
            `Статус: ${ap.enabled ? "Включён" : "Выключен (только черновики)"}`,
            `Лимит: ${ap.max_posts_per_day} пост / день`,
            `Соцсети: ${ap.allowed_networks.length ? ap.allowed_networks.join(", ") : "Не выбраны"}`,
            `Тихие часы: ${String(ap.quiet_hours_start).padStart(2, "0")}:00 – ${String(ap.quiet_hours_end).padStart(2, "0")}:00 (${ap.timezone})`
          ]
        : [
            `Status: ${ap.enabled ? "Enabled" : "OFF (drafts only)"}`,
            `Daily limit: ${ap.max_posts_per_day} post(s) / day`,
            `Networks: ${ap.allowed_networks.length ? ap.allowed_networks.join(", ") : "None selected"}`,
            `Quiet hours: ${String(ap.quiet_hours_start).padStart(2, "0")}:00 – ${String(ap.quiet_hours_end).padStart(2, "0")}:00 (${ap.timezone})`
          ];
    list.innerHTML = lines.map(item => `<li>${esc(item)}</li>`).join("");
  }

  function renderTrends() {
    const container = $("aic-trends-list");
    const notice = $("aic-trends-notice");
    if (notice && state.trendsNotice) notice.textContent = state.trendsNotice;
    if (!container) return;
    if (!state.trends.length) {
      container.innerHTML = `<p class="aic-muted-sm">No trends loaded yet.</p>`;
      return;
    }
    container.innerHTML = state.trends.map((item, idx) => `
      <button type="button" class="aic-trend-item" data-trend-idx="${idx}">
        <strong>${esc(item.title)}</strong>
        <span>${esc(item.summary)}</span>
      </button>
    `).join("");
    container.querySelectorAll("[data-trend-idx]").forEach(btn => {
      btn.addEventListener("click", () => {
        const trend = state.trends[Number(btn.dataset.trendIdx)];
        if (!trend) return;
        const input = $("aic-input");
        input.value = trend.suggested_prompt || trend.title;
        input.focus();
      });
    });
  }

  function renderManualNetworks() {
    const container = $("aic-manual-networks");
    if (!container) return;
    const list = state.accounts.length
      ? state.accounts
      : [
          { id: "sample-ig", platform: "instagram", account_name: "@brand_instagram (not connected)", sample: true },
          { id: "sample-tg", platform: "telegram", account_name: "@brand_channel (not connected)", sample: true }
        ];
    container.innerHTML = list.map(acc => `
      <label class="aic-net-opt">
        <input type="checkbox" name="manual-net" value="${esc(acc.id)}" data-platform="${esc(acc.platform)}" ${acc.sample ? "disabled" : ""}>
        <span><strong>${esc(acc.platform)}</strong> · ${esc(acc.account_name || acc.id)}</span>
      </label>
    `).join("");
  }

  const ACTION_TYPE_LABELS = {
    create_draft_post: "Create draft post",
    write_caption: "Write caption",
    suggest_hashtags: "Suggested hashtags",
    content_plan_week: "Weekly content plan",
    schedule_suggestion: "Schedule suggestion",
    trend_ideas: "Trend ideas"
  };

  function actionTypeKey(action) {
    return Object.prototype.hasOwnProperty.call(ACTION_TYPE_LABELS, action.type)
      ? ACTION_TYPE_LABELS[action.type] : "Other action";
  }

  function actionStatusKey(action) {
    if (action.status === "approved") return action.executed_mode === "autopilot_scheduled" ? "Scheduled (Autopilot)" : "Approved (Draft)";
    if (action.status === "rejected") return "Rejected";
    if (action.status === "scheduled") return "Scheduled (Autopilot)";
    return "Pending approval";
  }

  function renderActionCard(action, msgIdx, actIdx) {
    const statusClass = action.status === "approved" ? "is-approved" : action.status === "rejected" ? "is-rejected" : "";
    const typeKey = actionTypeKey(action);
    const statusKey = actionStatusKey(action);
    const statusLabel = t(statusKey);

    const tagsHtml = [
      ...(action.networks || []).map(n => `<span class="aic-tag">${esc(n)}</span>`),
      ...(action.hashtags || []).map(h => `<span class="aic-tag">${esc(h)}</span>`),
      action.scheduled_at ? `<span class="aic-tag">⏰ ${esc(new Date(action.scheduled_at).toLocaleString())}</span>` : ""
    ].join("");

    const planHtml = Array.isArray(action.items) && action.items.length
      ? `<ul class="aic-plan-list">${action.items.map(it => `<li><strong>${esc(it.day)} · ${esc(it.network)} (${esc(it.time)})</strong>: ${esc(it.title)} — ${esc(it.caption)}</li>`).join("")}</ul>`
      : "";

    const editBoxHtml = action.editing ? `
      <div class="aic-edit-box">
        <input type="text" data-edit-title value="${esc(action.title || "")}" placeholder="Title">
        <textarea rows="3" data-edit-caption>${esc(action.caption || "")}</textarea>
        <input type="text" data-edit-hashtags value="${esc((action.hashtags || []).join(" "))}" placeholder="#hashtags">
        <div class="aic-action-btns">
          <button type="button" class="aic-primary-btn aic-btn-sm" data-act="save-approve" data-msg="${msgIdx}" data-idx="${actIdx}">${esc(t("Save & Approve"))}</button>
          <button type="button" class="aic-secondary-btn aic-btn-sm" data-act="cancel-edit" data-msg="${msgIdx}" data-idx="${actIdx}">${esc(t("Cancel"))}</button>
        </div>
      </div>
    ` : "";

    const buttonsHtml = action.status === "pending_approval" && !action.editing ? `
      <div class="aic-action-btns">
        <button type="button" class="aic-primary-btn aic-btn-sm" data-act="approve" data-msg="${msgIdx}" data-idx="${actIdx}">${esc(t("Approve"))}</button>
        <button type="button" class="aic-secondary-btn aic-btn-sm" data-act="edit" data-msg="${msgIdx}" data-idx="${actIdx}">${esc(t("Edit"))}</button>
        <button type="button" class="aic-ghost-btn aic-btn-sm" data-act="reject" data-msg="${msgIdx}" data-idx="${actIdx}">${esc(t("Reject"))}</button>
      </div>
    ` : "";

    return `
      <article class="aic-action-card ${statusClass}" data-action-id="${esc(action.id)}">
        <div class="aic-action-top">
          <span class="aic-action-type" data-aic-label="${esc(typeKey)}">${esc(t(typeKey))}</span>
          <span class="aic-badge ${action.status === "approved" ? "aic-badge-on" : "aic-badge-off"}" data-aic-label="${esc(statusKey)}">${esc(statusLabel)}</span>
        </div>
        ${action.title ? `<h4 class="aic-action-title">${esc(action.title)}</h4>` : ""}
        ${action.caption ? `<p class="aic-action-caption">${esc(action.caption)}</p>` : ""}
        ${planHtml}
        ${tagsHtml ? `<div class="aic-tags">${tagsHtml}</div>` : ""}
        ${editBoxHtml}
        ${buttonsHtml}
      </article>
    `;
  }

  function renderThread() {
    const thread = $("aic-thread");
    if (!thread) return;
    thread.innerHTML = state.messages.map((msg, msgIdx) => {
      const roleClass = msg.role === "user" ? "aic-msg-user" : "aic-msg-assistant";
      const attachHtml = Array.isArray(msg.attachments) && msg.attachments.length
        ? `<div class="aic-tags">${msg.attachments.map(a => `<span class="aic-tag">📎 ${esc(a.name)}</span>`).join("")}</div>`
        : "";
      const actionsHtml = Array.isArray(msg.actions) && msg.actions.length
        ? `<div class="aic-actions-list">${msg.actions.map((act, idx) => renderActionCard(act, msgIdx, idx)).join("")}</div>`
        : "";
      return `
        <div class="aic-msg ${roleClass}">
          <div class="aic-bubble">${esc(msg.content)}</div>
          ${attachHtml}
          ${actionsHtml}
        </div>
      `;
    }).join("");

    thread.querySelectorAll("[data-act]").forEach(btn => {
      btn.addEventListener("click", () => handleActionClick(btn));
    });
    thread.scrollTop = thread.scrollHeight;
  }

  function renderAttachments() {
    const box = $("aic-attach-preview");
    if (!box) return;
    box.hidden = state.attachments.length === 0;
    box.innerHTML = state.attachments.map((a, i) => `
      <span class="aic-attach-chip">
        <span>📎 ${esc(a.name)}</span>
        <button type="button" data-rm-attach="${i}" aria-label="Remove">×</button>
      </span>
    `).join("");
    box.querySelectorAll("[data-rm-attach]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.attachments.splice(Number(btn.dataset.rmAttach), 1);
        renderAttachments();
      });
    });
  }

  async function handleActionClick(btn) {
    const msgIdx = Number(btn.dataset.msg);
    const actIdx = Number(btn.dataset.idx);
    const op = btn.dataset.act;
    const action = state.messages[msgIdx]?.actions?.[actIdx];
    if (!action) return;

    if (op === "reject") {
      action.status = "rejected";
      action.editing = false;
      renderThread();
      return;
    }
    if (op === "edit") {
      action.editing = true;
      renderThread();
      return;
    }
    if (op === "cancel-edit") {
      action.editing = false;
      renderThread();
      return;
    }
    if (op === "save-approve") {
      const card = btn.closest(".aic-action-card");
      if (card) {
        action.title = card.querySelector("[data-edit-title]")?.value?.trim() || action.title;
        action.caption = card.querySelector("[data-edit-caption]")?.value?.trim() || action.caption;
        const hashRaw = card.querySelector("[data-edit-hashtags]")?.value || "";
        action.hashtags = hashRaw.split(/[\s,]+/).map(h => h.trim()).filter(Boolean);
      }
      action.editing = false;
    }

    // Approve -> save draft (or autopilot if enabled and eligible)
    if (isDemoMode) {
      action.status = "approved";
      action.executed_mode = "draft";
      renderThread();
      setStatus("aic-chat-status", "Demo: post saved as draft for approval.");
      return;
    }

    const executableType = ["create_draft_post", "schedule_suggestion"].includes(action.type)
      ? action.type
      : "create_draft_post";

    try {
      setStatus("aic-chat-status", "Saving draft...");
      const res = await apiFetch("/.netlify/functions/ai-chat", {
        method: "POST",
        body: JSON.stringify({
          action: "execute_action",
          client_id: state.selectedClientId,
          execution_mode: "approval_draft",
          action_payload: {
            type: executableType,
            title: action.title,
            caption: action.caption,
            hashtags: action.hashtags,
            networks: action.networks,
            category: action.category,
            scheduled_at: action.scheduled_at
          }
        })
      });
      action.status = "approved";
      action.executed_mode = res.mode || "draft";
      renderThread();
      setStatus("aic-chat-status", res.message || "Draft saved.");
    } catch (err) {
      setStatus("aic-chat-status", err.message, true);
    }
  }

  async function sendChatMessage(text) {
    const cleanText = String(text || "").trim();
    if (!cleanText) return;
    const attachments = state.attachments.slice();
    state.attachments = [];
    renderAttachments();

    state.messages.push({ role: "user", content: cleanText, attachments, actions: [] });
    renderThread();
    $("aic-input").value = "";

    if (isDemoMode) {
      const demoReply = buildDemoReply(cleanText);
      state.messages.push({ role: "assistant", content: demoReply.reply, actions: demoReply.actions });
      renderThread();
      return;
    }

    try {
      setStatus("aic-chat-status", "AIVANTA AI is thinking...");
      const data = await apiFetch("/.netlify/functions/ai-chat", {
        method: "POST",
        body: JSON.stringify({
          action: "chat",
          client_id: state.selectedClientId,
          locale: lang(),
          message: cleanText,
          attachments
        })
      });
      state.messages.push({
        role: "assistant",
        content: data.reply || "Tayyor.",
        actions: Array.isArray(data.actions) ? data.actions : []
      });
      if (data.autopilot) {
        state.autopilot = data.autopilot;
        renderAutopilotSummary();
      }
      renderThread();
      setStatus("aic-chat-status", "");
    } catch (err) {
      setStatus("aic-chat-status", err.message, true);
    }
  }

  function buildDemoReply(text) {
    const lower = text.toLowerCase();
    const l = lang();
    if (/hafta|week|5 ta|reja|plan/.test(lower)) {
      return {
        reply: l === "uz"
          ? "Bu hafta uchun 5 ta postdan iborat kontent rejasini tayyorladim. Har bir kartani tasdiqlab qoralama sifatida saqlashingiz mumkin."
          : "Here is a 5-post weekly plan. Approve to save as a draft.",
        actions: [
          {
            id: "demo-plan-1",
            type: "content_plan_week",
            title: l === "uz" ? "Haftalik 5 ta post rejasi" : "Weekly 5-post plan",
            caption: l === "uz" ? "Instagram va Telegram uchun balansli haftalik reja." : "Balanced weekly schedule for Instagram & Telegram.",
            networks: ["instagram", "telegram"],
            category: "educational",
            status: "pending_approval",
            items: [
              { day: "Dush", network: "instagram", time: "19:00", title: "3 ta asosiy maslahat", caption: "Mijozlar uchun foydali karusel" },
              { day: "Sesh", network: "telegram", time: "18:00", title: "Ish jarayonidan kadr", caption: "Jamoa kundaligidan qisqa video" },
              { day: "Chor", network: "instagram", time: "19:00", title: "Oldin va Keyin", caption: "15 soniyalik Reels natija" },
              { day: "Pay", network: "telegram", time: "17:30", title: "Tezkor so‘rovnoma", caption: "Auditoriya fikrini o‘rganish" },
              { day: "Jum", network: "instagram", time: "19:00", title: "Haftalik chek-list", caption: "Saqlab qo‘yish uchun 5 band" }
            ]
          },
          {
            id: "demo-draft-1",
            type: "create_draft_post",
            title: l === "uz" ? "1-kun: 3 ta foydali maslahat" : "Day 1: 3 practical tips",
            caption: l === "uz" ? "Har kuni kontent tayyorlashda vaqtingizni 2 barobar tejaydigan 3 ta oddiy qoida. Saqlab qo‘ying!" : "3 simple rules to cut content prep time in half. Save this post!",
            networks: ["instagram", "telegram"],
            hashtags: ["#aivanta", "#kontent", "#maslahat"],
            category: "educational",
            status: "pending_approval"
          }
        ]
      };
    }
    return {
      reply: l === "uz"
        ? "So‘rovingiz asosida post qoralamasini tayyorladim. Avtopilot o‘chirilgani uchun u faqat siz tasdiqlaganingizdan keyin saqlanadi."
        : "I drafted a post based on your request. With autopilot OFF, nothing is scheduled without your approval.",
      actions: [
        {
          id: "demo-draft-" + Date.now(),
          type: "create_draft_post",
          title: text.slice(0, 60),
          caption: l === "uz"
            ? `${text} — auditoriyangiz e’tiborini tortuvchi qisqa va aniq post matni. Fikringizni izohlarda qoldiring!`
            : `${text} — a clear, engaging draft tailored for your audience.`,
          networks: ["instagram", "telegram"],
          hashtags: ["#aivanta", "#smm", "#brend"],
          category: "product",
          status: "pending_approval"
        }
      ]
    };
  }

  function openAutopilotModal() {
    const ap = state.autopilot;
    $("ap-enabled").checked = Boolean(ap.enabled);
    $("ap-max-day").value = String(ap.max_posts_per_day || 1);
    $("ap-quiet-start").value = String(ap.quiet_hours_start ?? 22);
    $("ap-quiet-end").value = String(ap.quiet_hours_end ?? 8);

    $("ap-networks").innerHTML = PLATFORMS.map(p => `
      <label class="aic-check-item">
        <input type="checkbox" name="ap-net" value="${p}" ${ap.allowed_networks.includes(p) ? "checked" : ""}>
        <span>${p}</span>
      </label>
    `).join("");

    const l = lang();
    $("ap-categories").innerHTML = CATEGORIES.map(c => `
      <label class="aic-check-item">
        <input type="checkbox" name="ap-cat" value="${c.id}" ${ap.allowed_categories.includes(c.id) ? "checked" : ""}>
        <span>${esc(c.label[l] || c.label.en)}</span>
      </label>
    `).join("");

    $("aic-ap-save").disabled = !state.canManageAutopilot && !isDemoMode;
    setStatus("aic-ap-msg", "");
    $("aic-ap-backdrop").hidden = false;
  }

  function closeAutopilotModal() {
    $("aic-ap-backdrop").hidden = true;
  }

  async function saveAutopilotSettings(e) {
    e.preventDefault();
    const next = {
      enabled: $("ap-enabled").checked,
      max_posts_per_day: Math.max(1, Math.min(5, Number.parseInt($("ap-max-day").value, 10) || 1)),
      allowed_networks: [...document.querySelectorAll('input[name="ap-net"]:checked')].map(el => el.value),
      allowed_categories: [...document.querySelectorAll('input[name="ap-cat"]:checked')].map(el => el.value),
      quiet_hours_start: Math.max(0, Math.min(23, Number.parseInt($("ap-quiet-start").value, 10) || 0)),
      quiet_hours_end: Math.max(0, Math.min(23, Number.parseInt($("ap-quiet-end").value, 10) || 0)),
      timezone: state.autopilot.timezone || "Asia/Tashkent",
      require_approval: true
    };

    if (isDemoMode) {
      state.autopilot = next;
      renderAutopilotSummary();
      closeAutopilotModal();
      return;
    }

    try {
      setStatus("aic-ap-msg", "Saving...");
      const res = await apiFetch("/.netlify/functions/ai-chat", {
        method: "PATCH",
        body: JSON.stringify({ client_id: state.selectedClientId, autopilot: next })
      });
      state.autopilot = res.autopilot || next;
      renderAutopilotSummary();
      closeAutopilotModal();
    } catch (err) {
      setStatus("aic-ap-msg", err.message, true);
    }
  }

  async function submitManualPost(mode) {
    const caption = $("aic-manual-caption").value.trim();
    const title = $("aic-manual-title").value.trim() || "Manual post";
    const hashtags = $("aic-manual-hashtags").value.trim();
    const fullContent = hashtags ? `${caption}\n\n${hashtags}` : caption;
    const scheduleVal = $("aic-manual-schedule").value;
    const selectedAccounts = [...document.querySelectorAll('input[name="manual-net"]:checked')].map(el => el.value);

    if (!caption) {
      setStatus("aic-manual-status", "Please write a caption first.", true);
      return;
    }

    if (isDemoMode) {
      setStatus("aic-manual-status", `Demo: ${mode} prepared locally (no real social post sent).`);
      return;
    }

    try {
      setStatus("aic-manual-status", "Submitting...");
      if (mode === "draft") {
        await apiFetch("/.netlify/functions/ai-chat", {
          method: "POST",
          body: JSON.stringify({
            action: "execute_action",
            client_id: state.selectedClientId,
            execution_mode: "approval_draft",
            action_payload: {
              type: "create_draft_post",
              title,
              caption: fullContent,
              media: state.manualMediaRef ? [state.manualMediaRef] : []
            }
          })
        });
        setStatus("aic-manual-status", "Saved as draft.");
        return;
      }

      if (!selectedAccounts.length) {
        setStatus("aic-manual-status", "Select at least one connected social network.", true);
        return;
      }

      const payload = {
        client_id: state.selectedClientId,
        title,
        content: fullContent,
        content_type: state.manualFile?.type?.startsWith("video/") ? "video" : "post",
        social_account_ids: selectedAccounts,
        media: state.manualMediaRef ? [state.manualMediaRef] : []
      };
      if (mode === "schedule") {
        if (!scheduleVal) {
          setStatus("aic-manual-status", "Choose a schedule date & time.", true);
          return;
        }
        payload.scheduled_at = new Date(scheduleVal).toISOString();
      }
      const res = await apiFetch("/.netlify/functions/marketing-publisher", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      setStatus("aic-manual-status", res.message || "Post submitted.");
    } catch (err) {
      setStatus("aic-manual-status", err.message, true);
    }
  }

  async function loadClientContext(clientId) {
    state.selectedClientId = clientId;
    if (!clientId || isDemoMode) return;
    try {
      const data = await apiFetch(`/.netlify/functions/ai-chat?client_id=${encodeURIComponent(clientId)}&locale=${encodeURIComponent(lang())}`);
      state.role = data.role || "viewer";
      state.canManageAutopilot = Boolean(data.can_manage_autopilot);
      state.autopilot = data.autopilot || state.autopilot;
      state.accounts = Array.isArray(data.connected_accounts) ? data.connected_accounts : [];
      state.trends = Array.isArray(data.trends?.items) ? data.trends.items : [];
      state.trendsNotice = data.trends?.notice || "";
      state.messages = Array.isArray(data.messages) && data.messages.length ? data.messages : [welcomeMessage()];
      renderAutopilotSummary();
      renderTrends();
      renderManualNetworks();
      renderThread();
    } catch (err) {
      setStatus("aic-chat-status", err.message, true);
    }
  }

  function welcomeMessage() {
    const l = lang();
    return {
      role: "assistant",
      content: l === "uz"
        ? "Assalomu alaykum! Men AIVANTA AI yordamchingizman. Menga buyruq bering — trend g‘oyalar, haftalik kontent rejasi, tavsif va xeshteglar tayyorlayman. Xavfsizlik uchun Avtopilot o‘chirilgan: barcha postlar avval sizning tasdig‘ingizga yuboriladi."
        : l === "ru"
          ? "Здравствуйте! Я ваш помощник AIVANTA AI. Напишите задачу — подготовлю тренды, недельный контент-план, описания и хэштеги. По умолчанию автопилот выключен: все посты сначала идут на одобрение."
          : "Welcome! I'm AIVANTA AI. Ask me for trend ideas, a weekly content plan, captions, or schedules. Autopilot is OFF by default so every post starts as a draft awaiting your approval.",
      actions: []
    };
  }

  function initDemoWorkspace() {
    $("login").hidden = true;
    $("app").hidden = false;
    $("aic-demo-badge").hidden = false;
    $("workspace").innerHTML = '<option value="demo-ws">AIVANTA Demo Workspace</option>';
    $("client").innerHTML = '<option value="demo-brand">AIVANTA Brand</option>';
    state.selectedClientId = "demo-brand";
    state.trendsNotice = lang() === "uz"
      ? "Namuna trendlar (tashqi pullik API ulanmagan). Chatda ishlatish uchun istalgan trendni bosing."
      : "Sample trends (no external paid API connected). Click any trend to use it in chat.";
    state.trends = [
      { title: "15 soniyalik «Oldin va Keyin» (Reels)", summary: "Mahsulot natijasini 3 soniyada ko‘rsatadigan qisqa video format.", suggested_prompt: "«Oldin va Keyin» trendi asosida post tayyorla" },
      { title: "«Ko‘pchilik qiladigan 3 ta xato» karuseli", summary: "Saqlash va ulashishni oshiradigan foydali qisqa maslahatlar.", suggested_prompt: "Sohamizdagi 3 ta asosiy xato haqida karusel yoz" },
      { title: "Ish jarayonidan jonli kadrlar (POV)", summary: "Auditoriya bilan ishonchni oshiruvchi samimiy kadrlar.", suggested_prompt: "Jamoamiz ish kuni haqida Stories rejasi tuz" }
    ];
    state.messages = [
      welcomeMessage(),
      {
        role: "user",
        content: "Bu hafta uchun 5 ta post rejasi tuzib ber",
        actions: []
      },
      {
        role: "assistant",
        content: buildDemoReply("hafta").reply,
        actions: buildDemoReply("hafta").actions
      }
    ];
    renderAutopilotSummary();
    renderTrends();
    renderManualNetworks();
    renderThread();
  }

  async function initAuthWorkspace(session) {
    state.session = session;
    $("login").hidden = true;
    $("app").hidden = false;
    try {
      const ctx = window.AIVANTA_MARKETING_CONTEXT
        ? await window.AIVANTA_MARKETING_CONTEXT.load(db, session)
        : null;
      const workspaces = ctx?.workspaces || [];
      const clients = ctx?.clients || [];
      state.workspaces = workspaces;
      state.clients = clients;
      $("workspace").innerHTML = workspaces.map(w => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join("") || '<option value="">No workspace</option>';
      $("client").innerHTML = clients.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("") || '<option value="">No brand</option>';
      if (clients[0]?.id) await loadClientContext(clients[0].id);
      else {
        state.messages = [welcomeMessage()];
        renderAutopilotSummary();
        renderThread();
      }
    } catch (err) {
      setStatus("aic-chat-status", err.message, true);
    }
  }

  function wireEvents() {
    $("tab-assistant").addEventListener("click", () => setMode("assistant"));
    $("tab-manual").addEventListener("click", () => setMode("manual"));

    $("aic-autopilot-open").addEventListener("click", openAutopilotModal);
    $("aic-autopilot-configure").addEventListener("click", openAutopilotModal);
    $("aic-ap-close").addEventListener("click", closeAutopilotModal);
    $("aic-ap-cancel").addEventListener("click", closeAutopilotModal);
    $("aic-ap-backdrop").addEventListener("click", e => {
      if (e.target === $("aic-ap-backdrop")) closeAutopilotModal();
    });
    $("aic-ap-form").addEventListener("submit", saveAutopilotSettings);

    $("aic-clear-chat").addEventListener("click", () => {
      state.messages = [welcomeMessage()];
      renderThread();
    });

    document.querySelectorAll(".aic-chip").forEach(btn => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.chip;
        const promptText = CHIP_PROMPTS[key]?.[lang()] || btn.textContent;
        sendChatMessage(promptText);
      });
    });

    $("aic-attach-btn").addEventListener("click", () => $("aic-chat-file").click());
    $("aic-chat-file").addEventListener("change", e => {
      const file = e.target.files?.[0];
      if (!file) return;
      state.attachments.push({
        type: file.type.startsWith("video/") ? "video" : "image",
        name: file.name,
        ref: ""
      });
      renderAttachments();
      e.target.value = "";
    });

    $("aic-chat-form").addEventListener("submit", e => {
      e.preventDefault();
      sendChatMessage($("aic-input").value);
    });
    $("aic-input").addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendChatMessage($("aic-input").value);
      }
    });

    $("aic-manual-file").addEventListener("change", e => {
      const file = e.target.files?.[0];
      if (!file) return;
      state.manualFile = file;
      $("aic-manual-file-info").textContent = `${file.name} (${Math.round(file.size / 1024)} KB)`;
      const prev = $("aic-manual-preview");
      const url = URL.createObjectURL(file);
      prev.hidden = false;
      prev.innerHTML = file.type.startsWith("video/")
        ? `<video src="${url}" controls muted></video>`
        : `<img src="${url}" alt="Selected media preview">`;
    });

    $("aic-manual-polish").addEventListener("click", () => {
      const draft = $("aic-manual-caption").value.trim();
      setMode("assistant");
      const prompt = draft
        ? `Ushbu post tavsifini yanada jozibali va sodda qilib yaxshilab ber: ${draft}`
        : "Yangi post uchun jozibali tavsif va xeshteglar yozib ber";
      sendChatMessage(prompt);
    });

    $("aic-manual-draft").addEventListener("click", () => submitManualPost("draft"));
    $("aic-manual-sched-btn").addEventListener("click", () => submitManualPost("schedule"));
    $("aic-manual-pub-btn").addEventListener("click", () => submitManualPost("publish"));

    $("client").addEventListener("change", e => loadClientContext(e.target.value));

    $("login-form").addEventListener("submit", async e => {
      e.preventDefault();
      if (!db) { setStatus("login-msg", "Supabase client is not configured.", true); return; }
      const { data, error } = await db.auth.signInWithPassword({
        email: $("email").value.trim(),
        password: $("password").value
      });
      if (error) { setStatus("login-msg", error.message, true); return; }
      if (data?.session) initAuthWorkspace(data.session);
    });

    $("signup-toggle").addEventListener("click", () => {
      location.href = "/marketing-studio.html";
    });
  }

  // Update labels in place so switching languages preserves unsaved card edits.
  window.addEventListener("aivanta:languagechange", () => {
    document.querySelectorAll("[data-aic-label]").forEach(el => {
      const first = el.firstChild;
      const text = t(el.getAttribute("data-aic-label"));
      if (first && first.nodeType === 3) {
        first.nodeValue = text;
      } else {
        el.textContent = text;
      }
    });
    renderAutopilotSummary();
  });

  async function boot() {
    document.documentElement.classList.add("aivanta-auth-ready");
    wireEvents();
    if (isDemoMode) {
      initDemoWorkspace();
      return;
    }
    if (!db) {
      $("login").hidden = false;
      $("app").hidden = true;
      return;
    }
    const { data } = await db.auth.getSession();
    if (data?.session) await initAuthWorkspace(data.session);
    else {
      $("login").hidden = false;
      $("app").hidden = true;
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
