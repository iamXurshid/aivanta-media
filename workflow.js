(() => {
  "use strict";
  const STEPS = ["goal", "create", "edit", "description", "social"];
  const PLATFORMS = [["telegram", "Telegram", "1:1"], ["instagram", "Instagram", "4:5"], ["tiktok", "TikTok", "9:16"], ["youtube", "YouTube", "16:9"], ["facebook", "Facebook", "1:1"], ["threads", "Threads", "4:5"], ["x", "X", "16:9"]];
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const TRANSLATIONS = [
    ["MARKETING OS WORKFLOW", "MARKETING OS ISH JARAYONI", "РАБОЧИЙ ПРОЦЕСС MARKETING OS"],
    ["New workflow", "Yangi ish jarayoni", "Новый процесс"],
    ["Auto-save active", "Avtomatik saqlash faol", "Автосохранение активно"],
    ["2. Create or upload media", "2. Media yaratish yoki yuklash", "2. Создать или загрузить медиа"],
    ["Upload video", "Video yuklash", "Загрузить видео"],
    ["Generate video with AI", "AI bilan video yaratish", "Создать видео с AI"],
    ["Generate image with AI", "AI bilan rasm yaratish", "Создать изображение с AI"],
    ["Upload image", "Rasm yuklash", "Загрузить изображение"],
    ["3. Edit media", "3. Mediani tahrirlash", "3. Редактировать медиа"],
    ["Image editing", "Rasm tahrirlash", "Редактирование изображения"],
    ["Video editing / montage", "Video tahrirlash / montaj", "Видеомонтаж"],
    ["4. Description & hashtags", "4. Tavsif va xeshteglar", "4. Описание и хэштеги"],
    ["AI caption generation", "AI tavsif yaratish", "Генерация описания с AI"],
    ["Tone of voice", "Ovoz ohangi", "Тон общения"],
    ["Post description / caption", "Post tavsifi", "Описание поста"],
    ["Hashtags (press Enter or comma to add)", "Xeshteglar (qo‘shish uchun Enter yoki vergul bosing)", "Хэштеги (нажмите Enter или запятую)"],
    ["5. Review and publish", "5. Ko‘rib chiqish va nashr", "5. Проверка и публикация"],
    ["Create a post in 5 steps", "5 qadamda post yarating", "Создайте пост за 5 шагов"],
    ["1. Goal and network", "1. Maqsad va tarmoq", "1. Цель и соцсеть"],
    ["Goal and network", "Maqsad va tarmoq", "Цель и соцсеть"],
    ["What the post is for and where", "Post nima uchun va qayerga", "Для чего пост и куда"],
    ["Review and publish", "Ko‘rib chiqish va nashr", "Проверка и публикация"],
    ["Account, time and approval", "Akkaunt, vaqt va tasdiq", "Аккаунт, время и одобрение"],
    ["Choose them first: the text, the tone and the image size are prepared for this network.", "Avval shularni tanlang: matn, ohang va rasm o‘lchami shu tarmoqqa moslab tayyorlanadi.", "Сначала выберите это: текст, тон и размер изображения готовятся под эту соцсеть."],
    ["What is this post for?", "Bu post nima uchun?", "Для чего этот пост?"],
    ["Sell a product or service", "Mahsulot yoki xizmat sotish", "Продать товар или услугу"],
    ["Share news", "Yangilik aytish", "Рассказать новость"],
    ["Give useful advice", "Foydali maslahat berish", "Дать полезный совет"],
    ["Talk with followers", "Obunachilar bilan suhbat", "Поговорить с подписчиками"],
    ["Where will it appear?", "Qayerda chiqadi?", "Где он выйдет?"],
    ["Image or video size", "Rasm yoki video o‘lchami", "Размер изображения или видео"],
    ["What is the post about?", "Post nima haqida?", "О чём пост?"],
    ["For example: 20% off all shoes this weekend", "Masalan: shu dam olish kunlari barcha poyabzalga 20% chegirma", "Например: в эти выходные скидка 20% на всю обувь"],
    ["Next: image or video →", "Keyingi: rasm yoki video →", "Далее: изображение или видео →"],
    ["Write the text with AI ✦", "Matnni AI yozsin ✦", "Написать текст с AI ✦"],
    ["Write in a few words what the post is about.", "Post nima haqida ekanini bir necha so‘z bilan yozing.", "Напишите в нескольких словах, о чём пост."],
    ["Choose at least one network.", "Kamida bitta tarmoqni tanlang.", "Выберите хотя бы одну соцсеть."],
    ["Not connected yet. You can write the post now and connect the account before publishing.", "Hali ulanmagan. Postni hozir yozib, akkauntni nashrdan oldin ulashingiz mumkin.", "Ещё не подключено. Напишите пост сейчас, а аккаунт подключите перед публикацией."],
    ["The account is connected.", "Akkaunt ulangan.", "Аккаунт подключён."],
    ["← Back: Goal and network", "← Orqaga: Maqsad va tarmoq", "← Назад: Цель и соцсеть"],
    ["Check the post, choose the account, then save, schedule or publish it.", "Postni tekshiring, akkauntni tanlang, keyin saqlang, rejalashtiring yoki nashr qiling.", "Проверьте пост, выберите аккаунт, затем сохраните, запланируйте или опубликуйте."],
    ["Network:", "Tarmoq:", "Соцсеть:"],
    ["Text:", "Matn:", "Текст:"],
    ["Media:", "Media:", "Медиа:"],
    ["No text yet", "Matn hali yo‘q", "Текста пока нет"],
    ["Without an image or video", "Rasm yoki videosiz", "Без изображения и видео"],
    ["Not chosen", "Tanlanmagan", "Не выбрано"],
    ["Publishing & scheduling", "Nashr qilish va rejalashtirish", "Публикация и планирование"],
    ["Save as Draft", "Qoralama sifatida saqlash", "Сохранить как черновик"],
    ["Schedule", "Rejalashtirish", "Запланировать"],
    ["Publish now", "Hozir nashr qilish", "Опубликовать сейчас"],
    ["Next: Edit →", "Keyingi: Tahrirlash →", "Далее: Редактировать →"],
    ["Next: Description →", "Keyingi: Tavsif →", "Далее: Описание →"],
    ["Next: Review and publish →", "Keyingi: Ko‘rib chiqish va nashr →", "Далее: Проверка и публикация →"],
    ["← Back: Create", "← Orqaga: Yaratish", "← Назад: Создать"],
    ["← Back: Edit", "← Orqaga: Tahrirlash", "← Назад: Редактировать"],
    ["← Back: Description", "← Orqaga: Tavsif", "← Назад: Описание"]
  ];
  const registerI18n = () => window.AIVANTA_I18N?.register(TRANSLATIONS);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", registerI18n, { once: true });
  else registerI18n();

  const db = window.supabase?.createClient && window.AIVANTA_SUPABASE_URL && window.AIVANTA_SUPABASE_KEY
    ? window.supabase.createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY)
    : null;

  let session = null;
  let clients = [];
  let assetsCache = [];
  let accountsCache = [];
  let saveTimer = null;
  let loadedImageObj = null;

  const defaultState = () => ({
    step: "goal",
    goal: { objective: "sell", platforms: [], format: "", topic: "" },
    sourceTab: "upload-video",
    workspaceId: "",
    clientId: "",
    editingPostId: "",
    originalStatus: "",
    originalPlatforms: [],
    originalMedia: [],
    originalContentType: "post",
    aiVideoTitle: "",
    media: null, // { id, title, kind: "image"|"video", source: "ai"|"upload", previewUrl, storagePath, assetType, editedDataUrl, coverDataUrl }
    imageEdits: { crop: "original", brightness: 100, contrast: 100, saturation: 100, zoom: 100, overlayText: "", overlayPos: "bottom", overlayColor: "#ffffff" },
    videoEdits: { trimStart: 0, trimEnd: 0, speed: "1", frame: "9:16", notes: "" },
    description: { title: "", caption: "", hashtags: [], tone: "professional", lang: "uz", brief: "" },
    social: { accountIds: [], platformSettings: {}, mode: "draft", scheduledAt: "" },
    savedAt: null
  });

  let state = defaultState();

  function storageKey() {
    return "aivanta_workflow_draft_v1:" + (session?.user?.id || "anon");
  }

  function setStatus(id, text, kind = "") {
    const node = $(id);
    if (!node) return;
    node.textContent = text || "";
    node.className = "wf-status" + (kind ? " is-" + kind : "");
  }

  let autosaveLabel = "Auto-save active";
  window.addEventListener("aivanta:languagechange", () => updateAutosaveLabel(autosaveLabel));
  function updateAutosaveLabel(label) {
    const node = $("wf-autosave-text");
    if (!node) return;
    autosaveLabel = label;
    const match = /^(Saved|Restored) · (.*)$/.exec(label);
    const lang = window.AIVANTA_I18N?.getLanguage?.() || document.documentElement.lang;
    const words = {
      uz: { Saved: "Saqlandi", Restored: "Tiklindi" },
      ru: { Saved: "Сохранено", Restored: "Восстановлено" }
    };
    node.textContent = match && words[lang] ? words[lang][match[1]] + " · " + match[2] : label;
  }

  const editPostId = () => /[?&]post_id=([0-9a-f-]+)/i.exec(location.search || "")?.[1] || "";

  function persistDraft(immediate = false) {
    // The local draft belongs to the new-post workflow; editing must not replace it.
    if (editPostId()) return;
    const write = () => {
      try {
        state.savedAt = new Date().toISOString();
        const toStore = JSON.parse(JSON.stringify(state));
        // Avoid blowing localStorage quota with huge base64 images (>1.2MB)
        if (toStore.media?.editedDataUrl && toStore.media.editedDataUrl.length > 1200000) {
          toStore.media.editedDataUrl = null;
        }
        localStorage.setItem(storageKey(), JSON.stringify(toStore));
        const t = new Date(state.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        updateAutosaveLabel("Saved · " + t);
      } catch (_) {
        updateAutosaveLabel("Local auto-save full");
      }
    };
    clearTimeout(saveTimer);
    if (immediate) write();
    else {
      updateAutosaveLabel("Saving…");
      saveTimer = setTimeout(write, 350);
    }
  }

  function restoreDraft() {
    try {
      const raw = localStorage.getItem(storageKey());
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return false;
      state = Object.assign(defaultState(), parsed, {
        editingPostId: "",
        goal: Object.assign(defaultState().goal, parsed.goal || {}),
        imageEdits: Object.assign(defaultState().imageEdits, parsed.imageEdits || {}),
        videoEdits: Object.assign(defaultState().videoEdits, parsed.videoEdits || {}),
        description: Object.assign(defaultState().description, parsed.description || {}),
        social: Object.assign(defaultState().social, parsed.social || {})
      });
      if (state.savedAt) {
        const t = new Date(state.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        updateAutosaveLabel("Restored · " + t);
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  async function api(fnPath, method = "GET", body = null, query = "") {
    if (!session?.access_token) throw new Error("Sign in required.");
    const res = await fetch("/.netlify/functions/" + fnPath + query, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + session.access_token
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || "Request failed (" + res.status + ").");
    return payload;
  }

  function stepFromUrl() {
    const param = (new URLSearchParams(location.search).get("step") || "").toLowerCase();
    return STEPS.includes(param) ? param : null;
  }

  function goToStep(step, pushUrl = true) {
    const next = STEPS.includes(step) ? step : "goal";
    state.step = next;
    document.querySelectorAll("[data-wf-panel]").forEach(p => p.classList.toggle("is-active", p.dataset.wfPanel === next));
    document.querySelectorAll("[data-wf-step]").forEach(btn => {
      const s = btn.dataset.wfStep;
      btn.classList.toggle("is-active", s === next);
      const done =
        (s === "goal" && state.goal.platforms.length > 0) ||
        (s === "create" && Boolean(state.media)) ||
        (s === "edit" && Boolean(state.media && (state.media.editedDataUrl || state.videoEdits.notes || state.videoEdits.trimStart > 0))) ||
        (s === "description" && Boolean(state.description.caption.trim())) ||
        (s === "social" && state.social.accountIds.length > 0);
      btn.classList.toggle("is-done", done && s !== next);
    });
    document.querySelectorAll("[data-wf-step]").forEach(btn => btn.setAttribute("aria-selected", String(btn.dataset.wfStep === next)));
    if (pushUrl) {
      const url = new URL(location.href);
      url.searchParams.set("step", next);
      history.replaceState(null, "", url.pathname + "?" + url.searchParams.toString());
      window.AIVANTA_MENU?.syncActive?.();
    }
    if (next === "goal") renderGoalStep();
    if (next === "edit") renderEditStep();
    if (next === "description") renderDescriptionPreview();
    if (next === "social") { preselectAccount(); renderSocialAccounts(); renderReview(); }
    persistDraft(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* STEP 1: GOAL AND NETWORK */
  const isConnected = account => String(account.status || "").toLowerCase() === "connected";
  function renderGoalStep() {
    const { objective, platforms, format, topic } = state.goal;
    document.querySelectorAll("[data-objective]").forEach(b => setChip(b, b.dataset.objective === objective));
    document.querySelectorAll("[data-format]").forEach(b => setChip(b, b.dataset.format === format));
    $("wf-platform-chips").innerHTML = PLATFORMS.map(([id, name]) =>
      '<button type="button" class="wf-chip" data-platform="' + id + '" data-no-translate>' + name + '</button>').join("");
    document.querySelectorAll("[data-platform]").forEach(b => setChip(b, platforms.includes(b.dataset.platform)));
    if (document.activeElement !== $("wf-goal-topic")) $("wf-goal-topic").value = topic;
    const connected = new Set(accountsCache.filter(isConnected).map(a => a.platform));
    $("wf-platform-hint").textContent = !platforms.length ? "" : platforms.every(p => connected.has(p))
      ? "The account is connected."
      : "Not connected yet. You can write the post now and connect the account before publishing.";
  }
  function setChip(button, on) {
    button.classList.toggle("is-active", on);
    button.setAttribute("aria-pressed", String(on));
  }
  // The size is known before the image is made, so nothing has to be cut again later.
  function applyFormat(format) {
    state.goal.format = format;
    $("wf-ai-image-ratio").value = format;
    $("wf-ai-video-format").value = { "9:16": "vertical", "4:5": "vertical", "16:9": "landscape" }[format] || "square";
    if (!state.media) { state.imageEdits.crop = format; state.videoEdits.frame = format; }
  }
  function preselectAccount() {
    if (state.social.accountIds.length || state.editingPostId) return;
    const match = accountsCache.find(a => isConnected(a) && state.goal.platforms.includes(a.platform));
    if (match) state.social.accountIds = [match.id];
  }
  function renderReview() {
    const caption = state.description.caption.trim();
    const names = PLATFORMS.filter(([id]) => state.goal.platforms.includes(id)).map(p => p[1]).join(", ");
    const line = (label, value, plain) => '<p><b>' + label + '</b> <span' + (plain ? "" : " data-no-translate") + '>' + esc(value) + '</span></p>';
    $("wf-review").innerHTML =
      line("Network:", names || "Not chosen", !names) +
      line("Text:", caption ? caption.slice(0, 220) + (caption.length > 220 ? "…" : "") : "No text yet", !caption) +
      line("Media:", state.media ? state.media.title || state.media.kind : "Without an image or video", !state.media);
  }

  function setSourceTab(tabId) {
    state.sourceTab = tabId;
    document.querySelectorAll("[data-source-tab]").forEach(b => b.classList.toggle("is-active", b.dataset.sourceTab === tabId));
    document.querySelectorAll("[data-source-pane]").forEach(p => p.classList.toggle("is-active", p.dataset.sourcePane === tabId));
    persistDraft();
  }

  function mediaStatus() {
    if (!state.media?.id) return "";
    return assetsCache.find(item => item.id === state.media.id)?.status || state.media.status || "";
  }

  // Uploaded and AI media wait for a review before they can be attached to a post.
  async function approveSelectedMedia() {
    const button = $("wf-banner-approve");
    if (button) button.disabled = true;
    try {
      await api("creative-studio", "PATCH", { client_id: $("client").value, asset_id: state.media.id, status: "approved" });
      state.media.status = "approved";
      const cached = assetsCache.find(item => item.id === state.media.id);
      if (cached) cached.status = "approved";
      renderSelectedMediaBanner();
      persistDraft(true);
      setStatus("wf-submit-status", "Media approved.", "success");
    } catch (err) {
      setStatus("wf-submit-status", err.message, "error");
      if (button) button.disabled = false;
    }
  }

  function renderSelectedMediaBanner() {
    const box = $("wf-selected-media-box");
    if (!box) return;
    if (!state.media) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const src = state.media.editedDataUrl || state.media.previewUrl || "";
    const thumb = state.media.kind === "video"
      ? (src ? '<video src="' + esc(src) + '" muted playsinline></video>' : '<span>VIDEO</span>')
      : (src ? '<img src="' + esc(src) + '" alt="">' : '<span>IMAGE</span>');
    box.innerHTML =
      '<div class="wf-selected-thumb">' + thumb + '</div>' +
      '<div style="flex:1;min-width:180px"><b>' + esc(state.media.title || "Selected media") + '</b>' +
      '<div class="wf-muted" style="margin:2px 0 0">' + esc(state.media.kind.toUpperCase()) + ' · ' + esc(state.media.source === "ai" ? "AI generated" : "Uploaded") + '</div></div>' +
      (mediaStatus() === "review" ? '<button type="button" class="wf-btn" id="wf-banner-approve">Approve media</button>' : '') +
      '<button type="button" class="wf-btn primary" id="wf-banner-next">Continue to Edit →</button>' +
      '<button type="button" class="wf-btn" id="wf-banner-clear">Remove</button>';
    $("wf-banner-next")?.addEventListener("click", () => goToStep("edit"));
    $("wf-banner-approve")?.addEventListener("click", approveSelectedMedia);
    $("wf-banner-clear")?.addEventListener("click", () => {
      state.media = null;
      loadedImageObj = null;
      renderSelectedMediaBanner();
      renderAssetsGrid();
      persistDraft(true);
    });
  }

  function inferAssetKind(asset) {
    const mime = String(asset?.metadata?.mime_type || "").toLowerCase();
    const type = String(asset?.asset_type || "").toLowerCase();
    if (mime.startsWith("video/") || type.includes("video") || asset?.metadata?.video_plan) return "video";
    return "image";
  }

  function renderAssetsGrid() {
    const grid = $("wf-assets-grid");
    if (!grid) return;
    if (!assetsCache.length) {
      grid.innerHTML = '<p class="wf-muted">No media assets yet for this brand. Upload or generate above.</p>';
      return;
    }
    grid.innerHTML = assetsCache.slice(0, 16).map(a => {
      const kind = inferAssetKind(a);
      const selected = state.media?.id === a.id;
      const preview = a.preview_url
        ? (kind === "video" ? '<video src="' + esc(a.preview_url) + '" muted playsinline></video>' : '<img src="' + esc(a.preview_url) + '" alt="">')
        : '<span class="wf-muted" style="margin:0;text-align:center">' + (a.file_missing ? "File is missing. Upload it again." : esc(kind.toUpperCase())) + '</span>';
      return '<div class="wf-asset-card' + (selected ? ' is-selected' : '') + '">' +
        '<div class="wf-asset-preview">' + preview + '</div>' +
        '<div class="wf-asset-body"><b>' + esc(a.title || "Untitled asset") + '</b><small>' + esc(a.asset_type || kind) + '</small>' +
        '<button type="button" class="wf-btn" data-pick-asset="' + esc(a.id) + '"' + (a.file_missing ? " disabled" : "") + '>' + (selected ? 'Selected ✓' : 'Use in workflow') + '</button></div></div>';
    }).join("");
  }

  async function loadAssets() {
    const clientId = $("client")?.value;
    const grid = $("wf-assets-grid");
    if (!clientId) {
      if (grid) grid.innerHTML = '<p class="wf-muted">Select a client to load assets.</p>';
      return;
    }
    if (grid) grid.innerHTML = '<p class="wf-muted">Loading media library…</p>';
    try {
      const p = await api("creative-studio", "GET", null, "?client_id=" + encodeURIComponent(clientId));
      assetsCache = Array.isArray(p.assets) ? p.assets : [];
      renderAssetsGrid();
    } catch (err) {
      if (grid) grid.innerHTML = '<p class="wf-status is-error">' + esc(err.message) + '</p>';
    }
  }

  /* STEP 2: IMAGE & VIDEO EDITOR */
  function syncEditInputsFromState() {
    $("wf-ed-brightness").value = state.imageEdits.brightness;
    $("wf-ed-contrast").value = state.imageEdits.contrast;
    $("wf-ed-saturation").value = state.imageEdits.saturation;
    $("wf-ed-zoom").value = state.imageEdits.zoom;
    $("wf-val-brightness").textContent = state.imageEdits.brightness + "%";
    $("wf-val-contrast").textContent = state.imageEdits.contrast + "%";
    $("wf-val-saturation").textContent = state.imageEdits.saturation + "%";
    $("wf-val-zoom").textContent = state.imageEdits.zoom + "%";
    $("wf-ed-overlay-text").value = state.imageEdits.overlayText || "";
    $("wf-ed-overlay-pos").value = state.imageEdits.overlayPos || "bottom";
    $("wf-ed-overlay-color").value = state.imageEdits.overlayColor || "#ffffff";
    document.querySelectorAll("#wf-crop-chips [data-crop]").forEach(btn => btn.classList.toggle("is-active", btn.dataset.crop === state.imageEdits.crop));
    $("wf-vid-trim-start").value = state.videoEdits.trimStart;
    $("wf-vid-trim-end").value = state.videoEdits.trimEnd;
    $("wf-vid-speed").value = state.videoEdits.speed;
    $("wf-vid-frame").value = state.videoEdits.frame;
    $("wf-vid-notes").value = state.videoEdits.notes || "";
  }

  function drawImageCanvas() {
    const canvas = $("wf-edit-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const ratios = { "1:1": [800, 800], "4:5": [720, 900], "9:16": [540, 960], "16:9": [960, 540] };
    let w = 800, h = 800;
    if (state.imageEdits.crop !== "original" && ratios[state.imageEdits.crop]) {
      [w, h] = ratios[state.imageEdits.crop];
    } else if (loadedImageObj && loadedImageObj.naturalWidth) {
      const scale = Math.min(1, 900 / Math.max(loadedImageObj.naturalWidth, loadedImageObj.naturalHeight));
      w = Math.max(200, Math.round(loadedImageObj.naturalWidth * scale));
      h = Math.max(200, Math.round(loadedImageObj.naturalHeight * scale));
    }
    canvas.width = w;
    canvas.height = h;
    ctx.save();
    ctx.fillStyle = "#080712";
    ctx.fillRect(0, 0, w, h);
    ctx.filter = "brightness(" + state.imageEdits.brightness + "%) contrast(" + state.imageEdits.contrast + "%) saturate(" + state.imageEdits.saturation + "%)";
    if (loadedImageObj && loadedImageObj.complete && loadedImageObj.naturalWidth) {
      const zoom = Number(state.imageEdits.zoom || 100) / 100;
      const imgRatio = loadedImageObj.naturalWidth / loadedImageObj.naturalHeight;
      const canvasRatio = w / h;
      let drawW = w * zoom, drawH = h * zoom;
      if (imgRatio > canvasRatio) drawW = drawH * imgRatio;
      else drawH = drawW / imgRatio;
      ctx.drawImage(loadedImageObj, (w - drawW) / 2, (h - drawH) / 2, drawW, drawH);
    } else {
      ctx.fillStyle = "#1a1730";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#c4b5fd";
      ctx.font = "600 22px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(state.media?.title || "Image preview", w / 2, h / 2);
    }
    ctx.restore();
    const txt = (state.imageEdits.overlayText || "").trim();
    if (txt) {
      ctx.save();
      const fontSize = Math.max(24, Math.round(w * 0.055));
      ctx.font = "700 " + fontSize + "px 'DM Sans', system-ui, sans-serif";
      ctx.textAlign = "center";
      const y = state.imageEdits.overlayPos === "top" ? fontSize + 36 : state.imageEdits.overlayPos === "center" ? h / 2 : h - 40;
      ctx.fillStyle = "rgba(8,7,18,0.55)";
      const metrics = ctx.measureText(txt);
      const padX = 24, boxW = Math.min(w - 32, metrics.width + padX * 2), boxH = fontSize + 24;
      ctx.fillRect((w - boxW) / 2, y - fontSize, boxW, boxH);
      ctx.fillStyle = state.imageEdits.overlayColor || "#ffffff";
      ctx.fillText(txt, w / 2, y, w - 48);
      ctx.restore();
    }
  }

  function renderEditStep() {
    syncEditInputsFromState();
    const empty = $("wf-edit-empty");
    const imgEd = $("wf-image-editor");
    const vidEd = $("wf-video-editor");
    if (!state.media) {
      empty.hidden = false;
      imgEd.hidden = true;
      vidEd.hidden = true;
      return;
    }
    empty.hidden = true;
    if (state.media.kind === "video") {
      imgEd.hidden = true;
      vidEd.hidden = false;
      const vid = $("wf-edit-video");
      if (state.media.previewUrl && vid.src !== state.media.previewUrl) {
        vid.src = state.media.previewUrl;
      }
      vid.playbackRate = Number(state.videoEdits.speed || 1);
      $("wf-video-meta").textContent = state.media.title + " · " + (state.media.source === "ai" ? "AI video" : "Uploaded video");
    } else {
      vidEd.hidden = true;
      imgEd.hidden = false;
      const src = state.media.previewUrl || state.media.editedDataUrl;
      if (src) {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => { loadedImageObj = img; drawImageCanvas(); };
        img.onerror = () => { loadedImageObj = null; drawImageCanvas(); };
        img.src = src;
      } else {
        loadedImageObj = null;
        drawImageCanvas();
      }
    }
  }

  /* STEP 3: DESCRIPTION */
  function renderTags() {
    const list = $("wf-tags-list");
    if (!list) return;
    list.innerHTML = (state.description.hashtags || []).map((tag, idx) =>
      '<span class="wf-tag">' + esc(tag) + '<button type="button" data-rm-tag="' + idx + '" aria-label="Remove tag">×</button></span>'
    ).join("");
    renderDescriptionPreview();
  }

  function addHashtagsFromInput(raw) {
    const parts = String(raw || "").split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
    if (!parts.length) return;
    const set = new Set(state.description.hashtags || []);
    parts.forEach(p => set.add(p.startsWith("#") ? p : "#" + p.replace(/^#+/, "")));
    state.description.hashtags = [...set].slice(0, 30);
    renderTags();
    persistDraft();
  }

  function renderDescriptionPreview() {
    $("wf-post-title").value = state.description.title || "";
    $("wf-post-caption").value = state.description.caption || "";
    $("wf-tone").value = state.description.tone || "professional";
    $("wf-caption-lang").value = state.description.lang || "uz";
    $("wf-ai-brief").value = state.description.brief || "";
    const len = (state.description.caption || "").length;
    $("wf-char-count").textContent = len + " chars";
    $("wf-preview-caption").textContent = state.description.caption?.trim() || "Your post description will appear here…";
    $("wf-preview-tags").textContent = (state.description.hashtags || []).join(" ");
    const mediaBox = $("wf-preview-media");
    if (!state.media) {
      mediaBox.innerHTML = '<span class="wf-muted" style="margin:0;padding:20px">No media attached</span>';
    } else {
      const src = state.media.editedDataUrl || state.media.coverDataUrl || state.media.previewUrl || "";
      if (state.media.kind === "video" && !state.media.coverDataUrl) {
        mediaBox.innerHTML = src ? '<video src="' + esc(src) + '" controls playsinline></video>' : '<span class="wf-muted">Video attached</span>';
      } else {
        mediaBox.innerHTML = src ? '<img src="' + esc(src) + '" alt="">' : '<span class="wf-muted">Image attached</span>';
      }
    }
  }

  /* STEP 4: SOCIAL NETWORKS */
  async function loadAccounts() {
    const clientId = $("client")?.value;
    const box = $("wf-accounts-list");
    if (!clientId) {
      if (box) box.innerHTML = '<p class="wf-muted">Select a client to load connected accounts.</p>';
      return;
    }
    if (box) box.innerHTML = '<p class="wf-muted">Loading connected social accounts…</p>';
    try {
      const workspaceId = $("workspace")?.value || state.workspaceId;
      if (!workspaceId) throw new Error("Select a workspace before loading connected accounts.");
      const p = await api("social-account-manager", "GET", null, "?workspace_id=" + encodeURIComponent(workspaceId));
      // The account manager endpoint is workspace-scoped; show only accounts
      // belonging to the brand currently selected in this workflow.
      accountsCache = (Array.isArray(p.accounts) ? p.accounts : []).filter(account => account.client_id === clientId);
      if (state.step === "goal") renderGoalStep();
      if (state.step === "social") preselectAccount();
      renderSocialAccounts();
    } catch (err) {
      if (box) box.innerHTML = '<p class="wf-status is-error">' + esc(err.message) + '</p>';
    }
  }

  function renderSocialAccounts() {
    const box = $("wf-accounts-list");
    if (!box) return;
    if (!accountsCache.length) {
      box.innerHTML = '<div class="wf-notice" style="grid-column:1/-1">No social accounts connected for this brand yet. <a href="/marketing-connections.html" style="color:#c4b5fd">Connect your channels ↗</a></div>';
      renderPlatformSettings();
      return;
    }
    box.innerHTML = accountsCache.map(acc => {
      const checked = state.social.accountIds.includes(acc.id);
      const isOk = String(acc.status || "").toLowerCase() === "connected";
      return '<label class="wf-account-card' + (checked ? ' is-selected' : '') + '">' +
        '<input type="checkbox" data-acc-id="' + esc(acc.id) + '" ' + (checked ? 'checked' : '') + '>' +
        '<div><b>' + esc(acc.display_name || acc.account_name || acc.platform) + '</b>' +
        '<div class="wf-muted" style="margin:2px 0 4px">' + esc(String(acc.platform || "").toUpperCase()) + (acc.handle ? " · @" + esc(acc.handle) : "") + '</div>' +
        '<span class="wf-badge' + (isOk ? '' : ' warn') + '">' + (isOk ? 'Connected' : esc(acc.status || 'Needs reconnect')) + '</span></div></label>';
    }).join("");
    renderPlatformSettings();
  }

  function renderPlatformSettings() {
    const holder = $("wf-platform-settings");
    if (!holder) return;
    const selected = accountsCache.filter(a => state.social.accountIds.includes(a.id));
    if (!selected.length) {
      holder.innerHTML = "";
      return;
    }
    holder.innerHTML = selected.map(acc => {
      const plat = String(acc.platform || "").toLowerCase();
      const cfg = state.social.platformSettings[acc.id] || {};
      let extra = "";
      if (plat === "instagram") {
        extra = '<div class="wf-field"><label>Instagram format</label><select data-ps-acc="' + esc(acc.id) + '" data-ps-key="format"><option value="post"' + (cfg.format === "post" ? " selected" : "") + '>Feed Post</option><option value="reel"' + (cfg.format === "reel" ? " selected" : "") + '>Reel</option><option value="story"' + (cfg.format === "story" ? " selected" : "") + '>Story</option></select></div>';
      } else if (plat === "youtube") {
        extra = '<div class="wf-field"><label>YouTube visibility</label><select data-ps-acc="' + esc(acc.id) + '" data-ps-key="visibility"><option value="private"' + (cfg.visibility === "private" ? " selected" : "") + '>Private</option><option value="unlisted"' + (cfg.visibility === "unlisted" ? " selected" : "") + '>Unlisted</option><option value="public"' + (cfg.visibility === "public" ? " selected" : "") + '>Public</option></select></div>';
      } else if (plat === "telegram") {
        extra = '<label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:8px"><input type="checkbox" data-ps-acc="' + esc(acc.id) + '" data-ps-key="silent" ' + (cfg.silent ? "checked" : "") + '> Send silently (disable notification)</label>';
      }
      return '<div class="wf-platform-box"><h3>' + esc(acc.display_name || acc.platform) + ' · Platform settings</h3>' + extra +
        '<div class="wf-field" style="margin-bottom:0"><label>Custom caption override (optional)</label><input type="text" data-ps-acc="' + esc(acc.id) + '" data-ps-key="caption_override" value="' + esc(cfg.caption_override || "") + '" placeholder="Leave empty to use main description"></div></div>';
    }).join("");
  }

  function updatePublishModeUI() {
    const mode = state.social.mode || "draft";
    document.querySelectorAll("#wf-publish-modes .wf-mode-opt").forEach(lbl => {
      const inp = lbl.querySelector("input");
      lbl.classList.toggle("is-selected", inp.value === mode);
      inp.checked = inp.value === mode;
    });
    $("wf-schedule-wrap").hidden = mode !== "schedule";
    $("wf-publish-confirm-wrap").hidden = mode !== "publish";
    $("wf-schedule-at").value = state.social.scheduledAt || "";
    $("wf-submit-btn").textContent = state.editingPostId && mode === "draft"
      ? "Save changes"
      : mode === "schedule" ? "Schedule Post" : mode === "publish" ? "Publish Post" : "Save as Draft";
  }

  function applyLibraryMedia(asset) {
    if (!asset || !(asset.id || asset.asset_id)) return;
    const id = asset.id || asset.asset_id;
    const mime = String(asset.mime_type || "").toLowerCase();
    state.media = {
      id,
      title: asset.title || "Media Library asset",
      kind: mime.startsWith("video/") || asset.media_kind === "user_video" || asset.type === "video" ? "video" : "image",
      source: "library",
      previewUrl: asset.preview_url || asset.url || "",
      storagePath: asset.storage_path || "",
      status: asset.status || "",
      assetType: asset.asset_type || asset.media_kind || "user_upload"
    };
    loadedImageObj = null;
    renderSelectedMediaBanner();
    renderAssetsGrid();
    renderDescriptionPreview();
    if (state.step === "edit") renderEditStep();
    persistDraft(true);
    setStatus("wf-submit-status", "Media attached to this workflow.", "success");
  }
  window.addEventListener("aivanta:library-media-selected", event => applyLibraryMedia(event.detail));

  // Posts created by this workflow keep their hashtags in the last paragraph.
  // Move them back to the hashtag field so that saving again does not repeat them.
  function splitTrailingHashtags(content, hashtags) {
    const text = String(content || "");
    const tags = (Array.isArray(hashtags) ? hashtags : []).map(tag => "#" + String(tag).replace(/^#+/, ""));
    const match = /(?:^|\n)[ \t]*((?:#[^\s#]+[ \t]*)+)\s*$/.exec(text);
    if (!match) return { caption: text, hashtags: [...new Set(tags)] };
    return {
      caption: text.slice(0, match.index).trimEnd(),
      hashtags: [...new Set([...tags, ...match[1].trim().split(/\s+/)])].slice(0, 30)
    };
  }

  async function selectClientForEdit(clientId) {
    if (!clientId || clientId === state.clientId) return;
    if (!clients.some(c => c.id === clientId)) {
      const { data } = await db.from("workspace_clients").select("id,workspace_id").eq("id", clientId).limit(1);
      const workspaceId = data?.[0]?.workspace_id;
      if (!workspaceId) return;
      $("workspace").value = workspaceId;
      state.clientId = clientId;
      await loadClients();
      return;
    }
    $("client").value = clientId;
    state.clientId = clientId;
    await Promise.all([loadAssets(), loadAccounts()]);
  }

  async function loadPostForEdit(postId) {
    // The handoff only says which brand the post belongs to. The post itself is
    // always read from the server, so a page reload or a shared link also works.
    const handoff = window.__AIVANTA_HANDOFF_POST__;
    let clientId = handoff?.id === postId ? String(handoff.client_id || "") : "";
    if (!clientId) { try { clientId = localStorage.getItem("aivanta_active_client_id") || ""; } catch {} }
    await selectClientForEdit(clientId);
    if (!state.clientId) throw new Error("Select a brand before editing this post.");
    const response = await api("content-ops", "GET", null,
      "?view=post_detail&client_id=" + encodeURIComponent(state.clientId) + "&post_id=" + encodeURIComponent(postId));
    const post = response.post;
    if (!post || post.id !== postId) throw new Error("The selected post could not be loaded.");
    state.editingPostId = post.id;
    state.originalStatus = post.status || "draft";
    state.originalPlatforms = Array.isArray(post.target_platforms) ? post.target_platforms : [];
    state.originalMedia = Array.isArray(post.media) ? post.media : [];
    state.originalContentType = post.content_type || "post";
    const text = splitTrailingHashtags(post.content, post.hashtags);
    state.description.title = post.title || "";
    state.description.caption = text.caption;
    state.description.hashtags = text.hashtags;
    const firstMedia = state.originalMedia[0];
    const assetId = firstMedia?.asset_id || firstMedia?.creative_asset_id || "";
    const asset = assetsCache.find(item => item.id === assetId);
    state.media = firstMedia ? {
      id: assetId || null,
      title: firstMedia.title || asset?.title || "Attached media",
      kind: firstMedia.type === "video" || firstMedia.mime_type?.startsWith("video/") ? "video" : "image",
      source: "existing",
      previewUrl: asset?.preview_url || firstMedia.url || "",
      storagePath: asset?.storage_path || "",
      assetType: asset?.asset_type || "user_upload"
    } : null;
    renderTags();
    renderSelectedMediaBanner();
    renderAssetsGrid();
    updatePublishModeUI();
    updateAutosaveLabel("Editing an existing post");
    goToStep(state.step, false);
    setStatus("wf-submit-status", "Existing post loaded. Changes will update this post.", "success");
  }

  /* BOOT & WORKSPACE LOADING */
  async function loadClients() {
    const wsId = $("workspace").value;
    if (!wsId) return;
    state.workspaceId = wsId;
    const p = await api("brand-strategy", "GET", null, "?workspace_id=" + encodeURIComponent(wsId));
    clients = Array.isArray(p.clients) ? p.clients : [];
    $("client").innerHTML = clients.map(c => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>').join("");
    window.AIVANTA_MARKETING_CONTEXT?.restoreClient($("client"), clients, session?.user?.id);
    if (state.clientId && clients.some(c => c.id === state.clientId)) $("client").value = state.clientId;
    state.clientId = $("client").value || "";
    window.AIVANTA_MARKETING_CONTEXT?.rememberWorkspace(session?.user?.id, wsId);
    window.AIVANTA_MARKETING_CONTEXT?.rememberClient(session?.user?.id, wsId, state.clientId);
    await Promise.all([loadAssets(), loadAccounts()]);
  }

  function showEditError(text) {
    setStatus("wf-submit-status", text, "error");
    updateAutosaveLabel(text);
  }

  async function boot() {
    if (!db) {
      document.documentElement.classList.add("aivanta-auth-ready");
      $("login-msg").textContent = "The page could not connect. Refresh it and try again.";
      return;
    }
    const { data } = await db.auth.getSession();
    session = data?.session || null;
    if (!session) {
      $("login").hidden = false;
      $("app").hidden = true;
      document.documentElement.classList.add("aivanta-auth-ready");
      return;
    }
    $("login").hidden = true;
    $("app").hidden = false;
    document.documentElement.classList.add("aivanta-auth-ready");

    if (!editPostId()) restoreDraft();
    const urlStep = stepFromUrl();
    if (urlStep) state.step = urlStep;

    const { data: memberships, error } = await db.from("workspace_members").select("workspace_id, workspaces(id, name)").eq("user_id", session.user.id);
    if (error) throw error;
    const workspaces = (memberships || []).map(m => m.workspaces).filter(Boolean);
    $("workspace").innerHTML = workspaces.map(w => '<option value="' + esc(w.id) + '">' + esc(w.name) + '</option>').join("");
    window.AIVANTA_MARKETING_CONTEXT?.restoreWorkspace($("workspace"), workspaces, session.user.id);
    if (state.workspaceId && workspaces.some(w => w.id === state.workspaceId)) $("workspace").value = state.workspaceId;

    if ($("wf-ai-video-title")) $("wf-ai-video-title").value = typeof state.aiVideoTitle === "string" ? state.aiVideoTitle : "";
    setSourceTab(state.sourceTab || "upload-video");
    renderSelectedMediaBanner();
    renderTags();
    updatePublishModeUI();
    if (state.goal.format) applyFormat(state.goal.format);
    goToStep(state.step || "goal", false);
    await loadClients();
    // The bridge may consume a sessionStorage handoff before or after this module boots.
    if (window.__AIVANTA_SELECTED_LIBRARY_MEDIA__) applyLibraryMedia(window.__AIVANTA_SELECTED_LIBRARY_MEDIA__);
    if (editPostId()) {
      try { await loadPostForEdit(editPostId()); }
      catch (err) { showEditError(err.message); }
    }
  }

  /* EVENT WIRING */
  const onboarding = window.AIVANTA_MARKETING_ONBOARDING;
  let authMode = "signin";
  function setAuthMode(mode) {
    authMode = mode === "signup" ? "signup" : "signin";
    $("login-title").textContent = authMode === "signup" ? "Create your account" : "Sign in";
    $("login-submit").textContent = authMode === "signup" ? "Create account" : "Sign in";
    $("signup-toggle").textContent = authMode === "signup" ? "Already have an account? Sign in" : "New here? Create an account";
    $("password").autocomplete = authMode === "signup" ? "new-password" : "current-password";
    $("login-msg").textContent = "";
  }
  $("signup-toggle")?.addEventListener("click", () => setAuthMode(authMode === "signup" ? "signin" : "signup"));
  $("forgot-password")?.addEventListener("click", async () => {
    $("login-msg").textContent = "Sending password reset email…";
    try { await onboarding.resetPassword(db, $("email").value); $("login-msg").textContent = "Password reset link sent."; }
    catch (e) { $("login-msg").textContent = e.message; }
  });
  $("login-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (authMode === "signup") {
      $("login-msg").textContent = "Creating account…";
      try {
        const res = await onboarding.signUp(db, $("email").value, $("password").value);
        if (res.needsConfirmation) { setAuthMode("signin"); $("login-msg").textContent = "Account created. Confirm your email then sign in."; return; }
      } catch (err) { $("login-msg").textContent = err.message; return; }
    } else {
      $("login-msg").textContent = "Signing in…";
      const { error } = await db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
      if (error) { $("login-msg").textContent = error.message; return; }
    }
    boot().catch(err => { $("login-msg").textContent = err.message; });
  });

  $("workspace")?.addEventListener("change", () => loadClients().catch(e => setStatus("wf-submit-status", e.message, "error")));
  $("client")?.addEventListener("change", () => {
    state.clientId = $("client").value;
    window.AIVANTA_MARKETING_CONTEXT?.rememberClient(session?.user?.id, $("workspace").value, state.clientId);
    persistDraft();
    loadAssets();
    loadAccounts();
  });

  document.querySelectorAll("[data-wf-step]").forEach(btn => btn.addEventListener("click", () => goToStep(btn.dataset.wfStep)));
  document.querySelectorAll("[data-wf-next]").forEach(btn => btn.addEventListener("click", () => goToStep(btn.dataset.wfNext)));
  document.querySelectorAll("[data-wf-prev]").forEach(btn => btn.addEventListener("click", () => goToStep(btn.dataset.wfPrev)));
  $("wf-panel-goal")?.addEventListener("click", event => {
    const chip = event.target.closest("[data-objective],[data-platform],[data-format]");
    if (!chip) return;
    if (chip.dataset.objective) state.goal.objective = chip.dataset.objective;
    if (chip.dataset.format) applyFormat(chip.dataset.format);
    if (chip.dataset.platform) {
      const id = chip.dataset.platform;
      const list = state.goal.platforms;
      state.goal.platforms = list.includes(id) ? list.filter(p => p !== id) : [...list, id];
      if (state.goal.platforms.length === 1) applyFormat(PLATFORMS.find(p => p[0] === state.goal.platforms[0])[2]);
    }
    setStatus("wf-goal-status", "");
    renderGoalStep();
    persistDraft();
  });
  $("wf-goal-topic")?.addEventListener("input", () => {
    state.goal.topic = $("wf-goal-topic").value;
    state.description.brief = state.goal.topic;
    $("wf-ai-brief").value = state.goal.topic;
    persistDraft();
  });
  // Shortest way to the first post: goal, network, topic, text.
  $("wf-goal-write")?.addEventListener("click", () => {
    if (!state.goal.platforms.length) { setStatus("wf-goal-status", "Choose at least one network.", "error"); return; }
    if (!state.goal.topic.trim()) { setStatus("wf-goal-status", "Write in a few words what the post is about.", "error"); $("wf-goal-topic").focus(); return; }
    goToStep("description");
    $("wf-generate-caption").click();
  });
  document.querySelectorAll("[data-source-tab]").forEach(btn => btn.addEventListener("click", () => setSourceTab(btn.dataset.sourceTab)));

  $("wf-reset-draft")?.addEventListener("click", () => {
    if (!window.confirm(window.AIVANTA_I18N?.t("Start a fresh workflow? Current unsaved draft will be cleared.") || "Start a fresh workflow? Current unsaved draft will be cleared.")) return;
    if (editPostId()) { location.href = "/workflow.html?step=goal"; return; }
    localStorage.removeItem(storageKey());
    state = defaultState();
    state.workspaceId = $("workspace")?.value || "";
    state.clientId = $("client")?.value || "";
    loadedImageObj = null;
    if ($("wf-ai-video-title")) $("wf-ai-video-title").value = "";
    renderSelectedMediaBanner();
    renderTags();
    updatePublishModeUI();
    $("wf-success-box").hidden = true;
    goToStep("goal");
  });
  $("wf-start-another")?.addEventListener("click", () => {
    if (editPostId()) { location.href = "/workflow.html?step=goal"; return; }
    localStorage.removeItem(storageKey());
    state = defaultState();
    state.workspaceId = $("workspace")?.value || "";
    state.clientId = $("client")?.value || "";
    loadedImageObj = null;
    if ($("wf-ai-video-title")) $("wf-ai-video-title").value = "";
    renderSelectedMediaBanner();
    renderTags();
    updatePublishModeUI();
    $("wf-success-box").hidden = true;
    goToStep("goal");
  });

  async function handleMediaUpload(file, title, kind, statusId, btnId) {
    const clientId = $("client").value;
    if (!file || !clientId) { setStatus(statusId, "Select a file and brand first.", "error"); return; }
    const allowed = kind === "video" ? { "video/mp4": "mp4" } : { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
    if (!allowed[file.type]) { setStatus(statusId, kind === "video" ? "Choose an MP4 video." : "Choose a PNG, JPG, or WebP image.", "error"); return; }
    if (file.size > 100 * 1024 * 1024) { setStatus(statusId, "File must be smaller than 100 MB.", "error"); return; }
    const btn = $(btnId);
    btn.disabled = true;
    setStatus(statusId, "Uploading to private media library…");
    const path = clientId + "/uploads/" + crypto.randomUUID() + "." + allowed[file.type];
    try {
      const { error } = await db.storage.from("aivanta-creative-assets").upload(path, file, { cacheControl: "3600", contentType: file.type, upsert: false });
      if (error) throw error;
      const result = await api("creative-studio", "POST", { client_id: clientId, action: "register_media_upload", storage_path: path, title: title || file.name, mime_type: file.type, size_bytes: file.size });
      const localPreview = URL.createObjectURL(file);
      state.media = { id: result.asset?.id || null, title: title || file.name, kind, source: "upload", status: result.asset?.status || "review", previewUrl: result.asset?.preview_url || localPreview, storagePath: path, assetType: kind };
      renderSelectedMediaBanner();
      persistDraft(true);
      setStatus(statusId, result.message || "Uploaded and attached to workflow.", "success");
      await loadAssets();
    } catch (err) {
      setStatus(statusId, err.message || "Upload failed.", "error");
    } finally {
      btn.disabled = false;
    }
  }

  $("wf-upload-video-form")?.addEventListener("submit", e => {
    e.preventDefault();
    handleMediaUpload($("wf-video-file").files?.[0], $("wf-video-upload-title").value.trim(), "video", "wf-upload-video-status", "wf-upload-video-btn");
  });
  $("wf-upload-image-form")?.addEventListener("submit", e => {
    e.preventDefault();
    handleMediaUpload($("wf-image-file").files?.[0], $("wf-image-upload-title").value.trim(), "image", "wf-upload-image-status", "wf-upload-image-btn");
  });

  $("wf-ai-image-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    const clientId = $("client").value;
    if (!clientId) return;
    const btn = $("wf-ai-image-btn");
    btn.disabled = true;
    setStatus("wf-ai-image-status", "Generating image with AI…");
    try {
      const p = await api("creative-studio", "POST", {
        client_id: clientId,
        action: "generate_image",
        title: $("wf-ai-image-title").value.trim(),
        asset_type: "social_post",
        aspect_ratio: $("wf-ai-image-ratio").value || "1:1",
        prompt: $("wf-ai-image-prompt").value.trim()
      });
      const a = p.asset || {};
      state.media = { id: a.id || null, title: a.title || $("wf-ai-image-title").value.trim(), kind: "image", source: "ai", status: a.status || "review", previewUrl: a.preview_url || "", storagePath: a.storage_path || "", assetType: a.asset_type || "social_post" };
      renderSelectedMediaBanner();
      persistDraft(true);
      setStatus("wf-ai-image-status", p.message || "AI image generated and attached.", "success");
      await loadAssets();
    } catch (err) {
      setStatus("wf-ai-image-status", err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  $("wf-ai-video-title")?.addEventListener("input", e => {
    state.aiVideoTitle = e.target.value;
    persistDraft(true);
  });
  $("wf-ai-video-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    const clientId = $("client").value;
    if (!clientId) return;
    const btn = $("wf-ai-video-btn");
    btn.disabled = true;
    setStatus("wf-ai-video-status", "Creating AI video script & scene plan…");
    try {
      const p = await api("creative-studio", "POST", {
        client_id: clientId,
        action: "create_video_plan",
        title: $("wf-ai-video-title").value.trim(),
        duration_minutes: Number($("wf-ai-video-duration").value || 1),
        format: $("wf-ai-video-format").value || "vertical",
        brief: $("wf-ai-video-brief").value.trim()
      });
      const a = p.asset || {};
      state.media = { id: a.id || null, title: a.title || $("wf-ai-video-title").value.trim(), kind: "video", source: "ai", previewUrl: a.preview_url || "", storagePath: a.storage_path || "", assetType: "video_plan" };
      renderSelectedMediaBanner();
      persistDraft(true);
      setStatus("wf-ai-video-status", p.message || "AI video plan created and attached.", "success");
      await loadAssets();
    } catch (err) {
      setStatus("wf-ai-video-status", err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  $("wf-refresh-assets")?.addEventListener("click", () => loadAssets());
  $("wf-assets-grid")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-pick-asset]");
    if (!btn) return;
    const a = assetsCache.find(x => x.id === btn.dataset.pickAsset);
    if (!a) return;
    state.media = {
      id: a.id,
      title: a.title || "Selected asset",
      kind: inferAssetKind(a),
      source: String(a.storage_path || "").includes("/uploads/") ? "upload" : "ai",
      previewUrl: a.preview_url || "",
      storagePath: a.storage_path || "",
      status: a.status || "",
      assetType: a.asset_type || inferAssetKind(a)
    };
    renderSelectedMediaBanner();
    renderAssetsGrid();
    persistDraft(true);
  });

  /* Step 2 Editor Events */
  $("wf-crop-chips")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-crop]");
    if (!btn) return;
    state.imageEdits.crop = btn.dataset.crop;
    document.querySelectorAll("#wf-crop-chips [data-crop]").forEach(b => b.classList.toggle("is-active", b === btn));
    drawImageCanvas();
    persistDraft();
  });
  [["wf-ed-brightness", "brightness", "wf-val-brightness"], ["wf-ed-contrast", "contrast", "wf-val-contrast"], ["wf-ed-saturation", "saturation", "wf-val-saturation"], ["wf-ed-zoom", "zoom", "wf-val-zoom"]].forEach(([id, key, valId]) => {
    $(id)?.addEventListener("input", () => {
      state.imageEdits[key] = Number($(id).value);
      $(valId).textContent = $(id).value + "%";
      drawImageCanvas();
      persistDraft();
    });
  });
  ["wf-ed-overlay-text", "wf-ed-overlay-pos", "wf-ed-overlay-color"].forEach(id => {
    $(id)?.addEventListener("input", () => {
      state.imageEdits.overlayText = $("wf-ed-overlay-text").value;
      state.imageEdits.overlayPos = $("wf-ed-overlay-pos").value;
      state.imageEdits.overlayColor = $("wf-ed-overlay-color").value;
      drawImageCanvas();
      persistDraft();
    });
  });
  $("wf-apply-image-edit")?.addEventListener("click", () => {
    try {
      const dataUrl = $("wf-edit-canvas").toDataURL("image/jpeg", 0.9);
      if (state.media) state.media.editedDataUrl = dataUrl;
      persistDraft(true);
      setStatus("wf-image-edit-status", "Image edits applied and saved to workflow.", "success");
    } catch (_) {
      persistDraft(true);
      setStatus("wf-image-edit-status", "Edit settings saved to workflow (cross-origin preview cannot export pixels directly).", "success");
    }
  });
  $("wf-reset-image-edit")?.addEventListener("click", () => {
    state.imageEdits = defaultState().imageEdits;
    if (state.media) state.media.editedDataUrl = null;
    syncEditInputsFromState();
    drawImageCanvas();
    persistDraft(true);
    setStatus("wf-image-edit-status", "Adjustments reset.");
  });

  ["wf-vid-trim-start", "wf-vid-trim-end", "wf-vid-speed", "wf-vid-frame", "wf-vid-notes"].forEach(id => {
    $(id)?.addEventListener("input", () => {
      state.videoEdits.trimStart = Number($("wf-vid-trim-start").value || 0);
      state.videoEdits.trimEnd = Number($("wf-vid-trim-end").value || 0);
      state.videoEdits.speed = $("wf-vid-speed").value;
      state.videoEdits.frame = $("wf-vid-frame").value;
      state.videoEdits.notes = $("wf-vid-notes").value;
      const vid = $("wf-edit-video");
      if (vid) vid.playbackRate = Number(state.videoEdits.speed || 1);
      persistDraft();
    });
  });
  $("wf-capture-cover")?.addEventListener("click", () => {
    const vid = $("wf-edit-video");
    if (!vid || !vid.videoWidth) { setStatus("wf-video-edit-status", "Play or load the video first to capture a cover frame.", "error"); return; }
    try {
      const c = document.createElement("canvas");
      c.width = Math.min(720, vid.videoWidth);
      c.height = Math.round(c.width * (vid.videoHeight / vid.videoWidth));
      c.getContext("2d").drawImage(vid, 0, 0, c.width, c.height);
      if (state.media) state.media.coverDataUrl = c.toDataURL("image/jpeg", 0.85);
      persistDraft(true);
      setStatus("wf-video-edit-status", "Cover thumbnail captured and saved.", "success");
    } catch (_) {
      setStatus("wf-video-edit-status", "Could not capture frame from cross-origin video.", "error");
    }
  });

  /* Step 3 Description Events */
  ["wf-post-title", "wf-post-caption", "wf-tone", "wf-caption-lang", "wf-ai-brief"].forEach(id => {
    $(id)?.addEventListener("input", () => {
      state.description.title = $("wf-post-title").value;
      state.description.caption = $("wf-post-caption").value;
      state.description.tone = $("wf-tone").value;
      state.description.lang = $("wf-caption-lang").value;
      state.description.brief = $("wf-ai-brief").value;
      $("wf-char-count").textContent = state.description.caption.length + " chars";
      $("wf-preview-caption").textContent = state.description.caption.trim() || "Your post description will appear here…";
      persistDraft();
    });
  });
  $("wf-add-hashtag")?.addEventListener("click", () => {
    addHashtagsFromInput($("wf-hashtag-input").value);
    $("wf-hashtag-input").value = "";
  });
  $("wf-hashtag-input")?.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addHashtagsFromInput($("wf-hashtag-input").value);
      $("wf-hashtag-input").value = "";
    }
  });
  $("wf-tags-list")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-rm-tag]");
    if (!btn) return;
    state.description.hashtags.splice(Number(btn.dataset.rmTag), 1);
    renderTags();
    persistDraft();
  });
  $("wf-generate-caption")?.addEventListener("click", async () => {
    const clientId = $("client").value;
    if (!clientId) return;
    const btn = $("wf-generate-caption");
    btn.disabled = true;
    setStatus("wf-caption-status", "Generating AI caption…");
    try {
      const p = await api("marketing-content", "POST", {
        client_id: clientId,
        content_type: state.media?.kind === "video" ? "reel" : "post",
        topic: $("wf-ai-brief").value.trim() || state.media?.title || "",
        objective: state.goal.objective,
        target_platforms: state.goal.platforms,
        tone: $("wf-tone").value,
        language: $("wf-caption-lang").value,
        account_ids: state.social.accountIds
      });
      const caption = p.caption || p.content || p.draft?.content || p.post?.content || "";
      const title = p.title || p.draft?.title || state.description.title;
      const tags = Array.isArray(p.hashtags) ? p.hashtags : [];
      if (title) state.description.title = title;
      if (caption) state.description.caption = caption;
      if (tags.length) state.description.hashtags = [...new Set([...state.description.hashtags, ...tags.map(t => t.startsWith("#") ? t : "#" + t)])].slice(0, 30);
      renderTags();
      renderDescriptionPreview();
      persistDraft(true);
      setStatus("wf-caption-status", "AI caption generated.", "success");
    } catch (err) {
      setStatus("wf-caption-status", err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  /* Step 4 Social Events */
  $("wf-refresh-accounts")?.addEventListener("click", () => loadAccounts());
  $("wf-accounts-list")?.addEventListener("change", e => {
    const cb = e.target.closest("input[data-acc-id]");
    if (!cb) return;
    const id = cb.dataset.accId;
    if (cb.checked) {
      if (!state.social.accountIds.includes(id)) state.social.accountIds.push(id);
    } else {
      state.social.accountIds = state.social.accountIds.filter(x => x !== id);
    }
    renderSocialAccounts();
    persistDraft();
  });
  $("wf-platform-settings")?.addEventListener("input", e => {
    const el = e.target.closest("[data-ps-acc]");
    if (!el) return;
    const accId = el.dataset.psAcc;
    const key = el.dataset.psKey;
    state.social.platformSettings[accId] = state.social.platformSettings[accId] || {};
    state.social.platformSettings[accId][key] = el.type === "checkbox" ? el.checked : el.value;
    persistDraft();
  });
  $("wf-publish-modes")?.addEventListener("change", e => {
    const inp = e.target.closest('input[name="wf-pub-mode"]');
    if (!inp) return;
    state.social.mode = inp.value;
    updatePublishModeUI();
    persistDraft();
  });
  $("wf-schedule-at")?.addEventListener("input", () => {
    state.social.scheduledAt = $("wf-schedule-at").value;
    persistDraft();
  });

  $("wf-submit-btn")?.addEventListener("click", async () => {
    const clientId = $("client").value;
    const fullContent = [state.description.caption.trim(), (state.description.hashtags || []).join(" ")].filter(Boolean).join("\n\n");
    if (!fullContent) {
      setStatus("wf-submit-status", "Add a post description in Step 4 before saving or publishing.", "error");
      return;
    }
    const mode = state.social.mode || "draft";
    if (mode !== "draft" && !state.social.accountIds.length) {
      setStatus("wf-submit-status", "Select at least one connected social account.", "error");
      return;
    }
    if (mode === "schedule" && !state.social.scheduledAt) {
      setStatus("wf-submit-status", "Choose a future schedule date and time.", "error");
      return;
    }
    if (state.editingPostId && mode !== "draft" && state.originalStatus !== "draft") {
      setStatus("wf-submit-status", "Only a draft can be submitted to channels. Choose “Save as Draft” to save your changes.", "error");
      return;
    }
    if (state.media?.source !== "existing" && mediaStatus() === "review") {
      setStatus("wf-submit-status", "Approve the attached media in Step 2 before saving this post.", "error");
      return;
    }
    if (mode === "publish" && !$("wf-publish-confirm").checked) {
      setStatus("wf-submit-status", "Please check the confirmation box before publishing.", "error");
      return;
    }
    const btn = $("wf-submit-btn");
    btn.disabled = true;
    setStatus("wf-submit-status", mode === "draft" ? "Saving draft…" : mode === "schedule" ? "Scheduling post…" : "Submitting post…");
    try {
      // A video plan has no stored file yet, so there is nothing to attach.
      const media = state.media?.source === "existing"
        ? state.originalMedia
        : state.media?.id && state.media.storagePath
          ? [{ source: "creative_studio", asset_id: state.media.id, type: state.media.kind === "video" ? "video" : "image" }]
          : [];
      const payload = {
        client_id: clientId,
        title: state.description.title.trim() || state.media?.title || "Workflow post",
        content: fullContent,
        content_type: state.media?.kind === "video" ? "reel" : "post",
        media
      };
      if (mode === "draft") {
        payload.intent = "draft";
        payload.target_platforms = state.goal.platforms;
      } else {
        payload.account_ids = state.social.accountIds;
        payload.platform_variants = state.social.platformSettings;
        if (mode === "schedule") payload.scheduled_at = new Date(state.social.scheduledAt).toISOString();
      }
      let res;
      if (state.editingPostId && mode !== "draft") {
        res = await api("marketing-publisher", "PATCH", { ...payload, action: "submit_draft", post_id: state.editingPostId });
        setStatus("wf-submit-status", res.message || "Saved successfully.", "success");
      } else if (state.editingPostId) {
        await api("content-ops", "POST", {
          client_id: clientId,
          action: "update_post",
          post_id: state.editingPostId,
          title: payload.title,
          content: fullContent,
          content_type: state.originalContentType,
          media,
          hashtags: state.description.hashtags || [],
          target_platforms: state.originalPlatforms,
          ...(state.originalStatus === "archived" ? { status: "draft" } : {})
        });
        if (state.originalStatus === "archived") state.originalStatus = "draft";
        setStatus("wf-submit-status", "Post updated successfully.", "success");
      } else {
        res = await api("marketing-publisher", "POST", payload);
        setStatus("wf-submit-status", res.message || "Saved successfully.", "success");
      }
      $("wf-success-box").hidden = false;
      persistDraft(true);
    } catch (err) {
      setStatus("wf-submit-status", err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  window.AIVANTA_WORKFLOW = { goToStep, getState: () => state };
  boot().catch(err => {
    document.documentElement.classList.add("aivanta-auth-ready");
    $("login-msg").textContent = err.message;
  });
})();
