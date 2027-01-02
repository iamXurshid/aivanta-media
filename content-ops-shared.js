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
    ["Pick from Media Library", "Media kutubxonadan tanlash", "Выбрать из медиатеки"]
  ];

  if (window.AIVANTA_I18N?.register) {
    window.AIVANTA_I18N.register(I18N_ROWS);
  }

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

  function getSupabaseClient() {
    const url = window.AIVANTA_SUPABASE_URL;
    const key = window.AIVANTA_SUPABASE_KEY;
    if (window.supabase?.createClient && url && key) {
      return window.supabase.createClient(url, key);
    }
    return null;
  }

  async function resolveClientContext() {
    const urlClient = new URLSearchParams(location.search).get("client_id");
    const saved = localStorage.getItem("aivanta_active_client_id");
    const token = getSessionToken();
    const sb = getSupabaseClient();

    // Validate URL and remembered selections against the signed-in user's RLS scope.
    // A stale/deleted brand ID must not poison every Content Operations page.
    const preferred = urlClient || saved;
    if (preferred && sb && token) {
      try {
        const { data } = await sb.from("workspace_clients")
          .select("id,name,timezone")
          .eq("id", preferred)
          .limit(1);
        if (data?.[0]?.id) {
          localStorage.setItem("aivanta_active_client_id", data[0].id);
          return { clientId: data[0].id, token, client: data[0] };
        }
        if (saved) localStorage.removeItem("aivanta_active_client_id");
      } catch {
        // Let the server make the final authorization decision if the client-side
        // lookup is temporarily unavailable.
        if (urlClient) return { clientId: urlClient, token };
        if (saved) return { clientId: saved, token };
      }
    } else if (urlClient) {
      localStorage.setItem("aivanta_active_client_id", urlClient);
      return { clientId: urlClient, token };
    } else if (saved && !sb) {
      return { clientId: saved, token };
    }

    if (sb && token) {
      try {
        const { data } = await sb.from("workspace_clients").select("id,name,timezone").limit(1);
        if (data?.[0]?.id) {
          localStorage.setItem("aivanta_active_client_id", data[0].id);
          return { clientId: data[0].id, token, client: data[0] };
        }
      } catch {}
    }
    return { clientId: "", token };
  }

  async function apiRequest(path, options = {}) {
    const token = getSessionToken();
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
    getSessionToken,
    getSupabaseClient,
    resolveClientContext,
    apiRequest,
    showBanner,
    hideBanner,
    confirmAction,
    handoffMediaToWorkflow,
    handoffPostToWorkflow
  };
})();
