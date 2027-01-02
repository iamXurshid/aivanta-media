(() => {
  // Runs before the Supabase client is created, so the message does not depend on the SDK or config.
  // YouTube OAuth result. youtube-oauth-callback.js redirects to /admin.html?youtube=...,
  // which Netlify 301-redirects here and keeps the query. Values sent by the callback:
  // connected (+channel=<channel title>), denied, invalid_state, error.
  function showYoutubeResult() {
    const params = new URLSearchParams(location.search);
    if (!params.has("youtube")) return;
    const state = params.get("youtube");
    const box = document.getElementById("youtube-result-msg");
    if (!box) return;
    const clean = value => String(value || "").replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 100);
    let text = "", isError = false;
    if (state === "connected") {
      const channel = clean(params.get("channel"));
      text = "YouTube connected successfully" + (channel ? ": " + channel : "") + ".";
    } else if (state === "denied") {
      text = "YouTube was not connected: permission was not granted.";
      isError = true;
    } else if (state === "invalid_state") {
      text = "YouTube connection failed: the connection request expired or was invalid. Please try again.";
      isError = true;
    } else {
      // "error" and any unknown value: generic failure, never the raw query value.
      text = "YouTube connection failed. Please try again.";
      isError = true;
    }
    box.textContent = text;
    box.classList.toggle("error", isError);
    box.hidden = false;
    // Remove only the YouTube result parameters; the message stays in the page.
    try {
      params.delete("youtube");
      params.delete("channel");
      const rest = params.toString();
      history.replaceState(history.state, document.title, location.pathname + (rest ? "?" + rest : "") + location.hash);
    } catch {}
  }
  // A failure while showing the result must not stop the Marketing Studio app.
  try { showYoutubeResult(); } catch (error) { console.error("YouTube result message failed:", error && error.message); }
  const db = window.supabase.createClient(window.AIVANTA_SUPABASE_URL, window.AIVANTA_SUPABASE_KEY);
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[char]));
  const reconciliationTranslations = [
    ["Publishing issues & reconciliation","Nashr muammolari va tekshiruvi","Проблемы публикации и проверка"],
    ["Verify uncertain provider outcomes and inspect failed delivery attempts before taking action.","Platformadagi noaniq natijalarni tekshiring va xato urinishlarni ko‘rib chiqing.","Проверьте неопределённые результаты на платформе и изучите неудачные попытки."],
    ["Refresh issues","Yangilash","Обновить"],
    ["This view is read-only. It never retries or republishes content.","Bu sahifa faqat ko‘rish uchun. U postni qayta yubormaydi yoki nashr qilmaydi.","Это режим просмотра. Он не повторяет отправку и не публикует материалы."],
    ["No failed or uncertain deliveries need attention.","Tekshirish kerak bo‘lgan muvaffaqiyatsiz yoki noaniq nashrlar yo‘q.","Нет неудачных или неопределённых публикаций, требующих внимания."],
    ["Choose a client to review publishing issues.","Nashr muammolarini ko‘rish uchun mijozni tanlang.","Выберите клиента, чтобы просмотреть проблемы публикации."],
    ["Updated {time} · last {days} days.","Yangilandi: {time} · oxirgi {days} kun.","Обновлено: {time} · за последние {days} дн."],
    ["No approved Creative Studio images or videos for this client yet. You can still paste a public media URL.","Bu mijoz uchun hali tasdiqlangan rasm yoki video yo‘q. Ochiq media havolasini qo‘yishingiz mumkin.","Для этого клиента пока нет одобренных изображений или видео. Можно вставить открытую ссылку на медиа."],
    ["Approved Creative Studio images and MP4 videos for this client. A selected asset replaces the public media URL.","Shu mijoz uchun tasdiqlangan rasm va MP4 videolar. Tanlangan fayl ochiq media havolasining o‘rnini bosadi.","Одобренные изображения и видео MP4 этого клиента. Выбранный файл заменяет открытую ссылку на медиа."],
    ["Updated {time} · read-only review.","Yangilandi: {time} · faqat ko‘rish.","Обновлено: {time} · только просмотр."],
    ["Needs verification","Tekshirish kerak","Требуется проверка"],
    ["Failed","Muvaffaqiyatsiz","Не удалось"],
    ["No provider detail was recorded.","Platformadan qo‘shimcha ma’lumot kelmadi.","Платформа не предоставила подробностей."],
    ["Attempts: {count}","Urinishlar: {count}","Попыток: {count}"],
    ["Last attempt: {time}","Oxirgi urinish: {time}","Последняя попытка: {time}"],
    ["Open provider post","Platformadagi postni ochish","Открыть публикацию"],
    ["Attempt history ({count})","Urinishlar tarixi ({count})","История попыток ({count})"],
    ["No attempt detail recorded.","Urinish tafsilotlari yozilmagan.","Подробности попыток не сохранены."],
    ["Why this happened","Sababi","Причина"],
    ["What to do next","Keyingi qadamlar","Что делать дальше"],
    ["The platform did not confirm the result. Your post may already be live.","Platforma natijani tasdiqlamadi. Postingiz allaqachon e’lon qilingan bo‘lishi mumkin.","Платформа не подтвердила результат. Публикация уже может быть размещена."],
    ["Open the platform and check recent posts for this account. Search by caption and publication time.","Platformani ochib, shu akkauntdagi so‘nggi postlarni tekshiring. Caption va nashr vaqtiga qarab qidiring.","Откройте платформу и проверьте последние публикации этого аккаунта. Ищите по тексту и времени публикации."],
    ["If the post exists, do not publish it again. If it is absent, verify the account and content before creating a new attempt.","Post topilsa, uni qayta nashr qilmang. Topilmasa, yangi urinishdan oldin akkaunt va kontentni tekshiring.","Если публикация найдена, не отправляйте её повторно. Если её нет, проверьте аккаунт и контент перед новой попыткой."],
    ["Reconnect the social account and approve the requested publishing permissions. Then verify the connection before scheduling again.","Ijtimoiy akkauntni qayta ulang va nashr uchun so‘ralgan ruxsatlarni tasdiqlang. Qayta rejalashdan oldin ulanishni tekshiring.","Переподключите социальный аккаунт и подтвердите необходимые разрешения на публикацию. Перед новым планированием проверьте подключение."],
    ["The platform temporarily limited requests. Wait for the limit window to pass and check whether the post appeared before trying again.","Platforma so‘rovlarni vaqtincha chekladi. Limit muddati tugashini kuting va qayta urinishdan oldin post chiqqanini tekshiring.","Платформа временно ограничила запросы. Дождитесь окончания ограничения и проверьте, появилась ли публикация, прежде чем повторять попытку."],
    ["Review the media file, format, size and caption requirements for this platform. Replace invalid media before creating a new attempt.","Media fayl, format, hajm va caption talablarini tekshiring. Yangi urinishdan oldin mos kelmaydigan mediani almashtiring.","Проверьте файл, формат, размер и требования к подписи для этой платформы. Замените неподходящие материалы перед новой попыткой."],
    ["AIVANTA could not access the encrypted publishing credentials. Ask a workspace administrator to check the connection setup; do not share tokens in chat.","AIVANTA shifrlangan nashr ma’lumotlariga kira olmadi. Workspace administratoridan ulanish sozlamalarini tekshirishni so‘rang; tokenlarni chatda yubormang.","AIVANTA не удалось получить доступ к зашифрованным данным для публикации. Попросите администратора рабочей области проверить подключение; не отправляйте токены в чате."],
    ["The platform rejected the request. Review its error detail, account permissions, content rules and supported formats before creating a new attempt.","Platforma so‘rovni rad etdi. Yangi urinishdan oldin xato tafsiloti, akkaunt ruxsatlari, kontent qoidalari va qo‘llab-quvvatlanadigan formatlarni tekshiring.","Платформа отклонила запрос. Перед новой попыткой проверьте подробности ошибки, разрешения аккаунта, правила контента и поддерживаемые форматы."],
    ["Do not retry until you have confirmed the post is not already live.","Post allaqachon chiqmaganini tekshirmaguncha qayta yubormang.","Не повторяйте отправку, пока не убедитесь, что публикация ещё не размещена."],
    ["Check the provider account","Platforma akkauntini tekshiring","Проверьте аккаунт платформы"],
    ["Reconnect account","Akkauntni qayta ulang","Переподключить аккаунт"],
    ["Wait, then verify","Kuting, so‘ng tekshiring","Подождите и проверьте"],
    ["Fix content or media","Kontent yoki mediani tuzating","Исправьте контент или медиа"],
    ["Contact workspace administrator","Workspace administratoriga murojaat qiling","Обратитесь к администратору рабочей области"],
    ["Review provider rejection","Platforma rad javobini tekshiring","Проверьте отказ платформы"]
  ];
  reconciliationTranslations.push(
    ["System check found problems", "Tizim tekshiruvi muammolarni aniqladi", "Проверка системы выявила проблемы"],
    ["Review the publishing readiness details below.", "Quyidagi nashrga tayyorlik tafsilotlarini ko‘rib chiqing.", "Просмотрите сведения о готовности к публикации ниже."],
    ["System checks passed with warnings", "Tizim tekshiruvlari ogohlantirishlar bilan o‘tdi", "Проверка системы пройдена с предупреждениями"],
    ["System checks passed for the core Marketing OS.", "Asosiy tizim tekshiruvlari muvaffaqiyatli o‘tdi.", "Основные проверки системы пройдены."]
  );
  const registerReconciliationTranslations = () => window.AIVANTA_I18N?.register(reconciliationTranslations);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", registerReconciliationTranslations, { once: true });
  } else {
    registerReconciliationTranslations();
  }
  const tr = key => window.AIVANTA_I18N?.t(key) || key;
  const DEFAULT_TIMEZONE = "Asia/Tashkent";
  const activeTimeZone = () => ($("schedule-timezone")?.value || DEFAULT_TIMEZONE);
  const activeLocaleTag = () => {
    const code = window.AIVANTA_I18N?.getLanguage?.() || document.documentElement.lang || "uz";
    return code === "ru" ? "ru-RU" : code === "en" ? "en-GB" : "uz-UZ";
  };
  const formatDateTime = (value, opts = {}) => {
    if (!value) return tr("Not recorded");
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    const localized = window.AIVANTA_I18N?.formatDate?.(d, { timeZone: activeTimeZone() });
    if (localized && !Object.keys(opts).length) return localized;
    try {
      return new Intl.DateTimeFormat(activeLocaleTag(), Object.assign({ timeZone: activeTimeZone(), dateStyle: "medium", timeStyle: "short", hour12: false }, opts)).format(d);
    } catch (_) {
      return d.toLocaleString();
    }
  };
  const formatDay = value => window.AIVANTA_I18N?.formatDate?.(value, { timeZone: activeTimeZone(), time: false }) || new Date(value).toLocaleDateString();
  const zonedParts = (epochMs, timeZone) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date(epochMs));
    const values = Object.fromEntries(parts.filter(part => part.type !== "literal").map(part => [part.type, Number(part.value)]));
    return { year: values.year, month: values.month, day: values.day, hour: values.hour, minute: values.minute, second: values.second };
  };
  const sameWallMinute = (a, b) => a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute;
  // datetime-local is a wall-clock value, not a timestamp. Resolve it in the
  // selected IANA zone and reject DST gaps/folds instead of silently shifting it.
  const wallTimeInZoneToIso = (value, timeZone) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(value || ""));
    if (!match) throw new Error(tr("Invalid schedule date."));
    const wall = { year: +match[1], month: +match[2], day: +match[3], hour: +match[4], minute: +match[5], second: 0 };
    const naive = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
    const check = new Date(naive);
    if (check.getUTCFullYear() !== wall.year || check.getUTCMonth() + 1 !== wall.month || check.getUTCDate() !== wall.day || wall.hour > 23 || wall.minute > 59) {
      throw new Error(tr("Invalid schedule date."));
    }
    const offsets = new Set();
    for (let delta = -36; delta <= 36; delta += 6) {
      const sample = naive + delta * 3600000;
      const local = zonedParts(sample, timeZone);
      offsets.add(Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second) - Math.floor(sample / 1000) * 1000);
    }
    const matches = [...offsets].map(offset => naive - offset).filter(epoch => sameWallMinute(zonedParts(epoch, timeZone), wall)).sort((a, b) => a - b);
    if (!matches.length) throw new Error(tr("This local time does not exist in the selected time zone because of a daylight-saving transition."));
    if (matches.length > 1) throw new Error(tr("This local time occurs twice in the selected time zone because of a daylight-saving transition. Choose another time."));
    return new Date(matches[0]).toISOString();
  };
  const syncScheduleMin = () => {
    const el = $("scheduled-at");
    if (!el) return;
    const wall = zonedParts(Date.now() + 60000, activeTimeZone());
    const pad = n => String(n).padStart(2, "0");
    el.min = wall.year + "-" + pad(wall.month) + "-" + pad(wall.day) + "T" + pad(wall.hour) + ":" + pad(wall.minute);
  };
  const bindScheduleTimeZone = () => {
    $("schedule-timezone")?.addEventListener("change", syncScheduleMin);
    syncScheduleMin();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindScheduleTimeZone, { once: true }); else bindScheduleTimeZone();
  let session = null, workspaces = [], clients = [], accounts = [], posts = [], publications = [], campaigns = [], strategyCalendar = [], editingDraftId = null, creativeAssets = [], reconciliationSnapshot = null;

  function message(id, value, error = false) {
    $(id).textContent = value;
    $(id).classList.toggle("error", error);
  }
  async function call(path, method, body, query = "") {
    const response = await fetch("/.netlify/functions/" + path + query, {
      method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
      body: body ? JSON.stringify(body) : undefined
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Request failed.");
    return payload;
  }
  // Dashboard load state: "loading" until the selected client's data arrives,
  // "ready" afterwards, "error" when loading failed. The shell shows a skeleton
  // or an error instead of zero counts while the state is not "ready".
  let dashboardLoadState = "loading", dashboardLoadError = "", analyticsSummary = null;
  function setDashboardLoadState(state, errorText = "") {
    dashboardLoadState = state;
    dashboardLoadError = state === "error" ? String(errorText || "") : "";
    syncWorkspaceShell();
  }
  function syncWorkspaceShell(){
    if(session?.user && !window.__AIVANTA_ONBOARDING_CHECKED__){window.__AIVANTA_ONBOARDING_CHECKED__=true;window.AIVANTA_ONBOARDING?.maybeStart({user:session.user,db,accounts,posts});}
    window.AIVANTA_WORKSPACE_SHELL?.setData({userId:session?.user?.id||"",workspace:$("workspace")?.selectedOptions?.[0]?.textContent||"",client:selectedClient()?.name||"",clientId:$("client")?.value||"",brandProfile:selectedClient()?.brand_profile||null,posts,publications,accounts,campaigns,strategyCalendar,analytics:analyticsSummary,loadState:dashboardLoadState,loadError:dashboardLoadError});
  }
  async function loadWorkspaceAgents(){
    const root=$("av-agents-board");
    if(!root)return;
    if(!session){
      root.innerHTML='<div class="av-empty-card"><h3>Sign in to load your AI assistant</h3><p>Your workspace agent status will appear after authentication.</p></div>';
      return;
    }
    const workspaceId=$("workspace")?.value;
    if(!workspaceId){
      root.innerHTML='<div class="av-empty-card"><h3>Select a workspace</h3><p>Choose a workspace to load its AI assistants and activity.</p></div>';
      return;
    }
    root.innerHTML='<p class="av-empty">Loading your workspace agents and execution history…</p>';
    try{
      const [agentData,runData]=await Promise.all([
        call("agent-manager","GET",null,"?resource=agents&workspace_id="+encodeURIComponent(workspaceId)),
        call("agent-manager","GET",null,"?resource=runs&workspace_id="+encodeURIComponent(workspaceId))
      ]);
      if($("workspace").value!==workspaceId)return;
      window.AIVANTA_WORKSPACE_SHELL?.renderAgents(agentData.agents||[],runData.runs||[]);
    }catch(error){
      if($("workspace").value!==workspaceId)return;
      if(error.message==="Administrator access is required."){
        root.innerHTML='<div class="av-empty-card"><h3>AI assistant reports are not open for your account yet</h3><p>You can already write posts and plans with AIVANTA in AI Chat.</p><a class="av-outline" href="/ai-chat.html">Open AI Chat</a></div>';
        return;
      }
      root.innerHTML='<div class="av-empty-card"><h3>Agents could not be loaded</h3><p>'+esc(error.message)+'</p><button type="button" id="av-agents-retry" class="av-outline">Try again</button></div>';
    }
  }
  $("av-agents-board")?.addEventListener("click",event=>{
    if(event.target.closest("#av-agents-retry"))loadWorkspaceAgents();
  });
  window.AIVANTA_WORKSPACE_SHELL?.init({onAgents:loadWorkspaceAgents});
  // The endpoint reports server configuration for support. Customers only need to
  // know what works and what they can do about it.
  function readinessItems(data) {
    const plan = data.plan_access || {};
    const service = (label, ready, inPlan) => !ready
      ? { label, status: "error", detail: "Temporarily unavailable. Please contact AIVANTA support." }
      : inPlan === false
        ? { label, status: "warning", detail: "Not included in your current plan." }
        : { label, status: "ok", detail: "Ready to use." };
    const items = [
      service("AI writing", data.ai_drafts_configured, plan.ai),
      service("Post publishing", data.publishing_storage_ready, plan.publishing),
      service("Creative Studio", data.creative_storage_ready, plan.images),
      Number(data.supported_connected_accounts_count) > 0
        ? { label: "Connected channels", status: "ok", detail: "Your channels are connected." }
        : { label: "Connected channels", status: "warning", detail: "Connect at least one channel before you publish." }
    ];
    if (Number(data.unhealthy_accounts_count) > 0) {
      items.push({ label: "Channel access", status: "error", detail: "Some channels need to be reconnected on the Connections page." });
    }
    return items;
  }
  function renderReadiness(data) {
    $("readiness-results").innerHTML = '<div class="readiness-list">' + readinessItems(data).map(item => {
      const mark = item.status === "ok" ? "✓" : item.status === "warning" ? "!" : "×";
      return '<div class="readiness-item"><span class="readiness-mark ' + item.status + '">' + mark + '</span><div><b>' +
        esc(item.label) + '</b><small>' + esc(item.detail) + '</small></div></div>';
    }).join("") + '</div>';
  }
  async function runReadiness() {
    const button = $("run-readiness");
    button.disabled = true;
    const oldLabel = button.textContent;
    button.textContent = "Checking…";
    try {
      const client = selectedClient();
      if (!client?.id) throw new Error("Select a client before running readiness diagnostics.");
      const data = await call("marketing-readiness", "GET", null, "?client_id=" + encodeURIComponent(client.id));
      renderReadiness(data);
      const checks = readinessItems(data);
      const failed = checks.filter(item => item.status === "error");
      const warnings = checks.filter(item => item.status === "warning");
      if (failed.length) {
        const names = failed.map(item => tr(item.label)).filter(Boolean).slice(0, 4).join(", ");
        message("load-msg", tr("System check found problems") + (names ? ": " + names + "." : ". ") + (names ? " " : "") + tr("Review the publishing readiness details below."), true);
      } else if (warnings.length) {
        message("load-msg", tr("System checks passed with warnings") + ": " + warnings.map(item => tr(item.label)).filter(Boolean).slice(0, 4).join(", ") + ".");
      } else {
        message("load-msg", tr("System checks passed for the core Marketing OS."));
      }
    } finally {
      button.disabled = false;
      button.textContent = oldLabel;
    }
  }

  function selectedClient() { return clients.find(client => client.id === $("client").value); }
  function assetMediaKind(asset) {
    const meta = asset.metadata || {};
    const mime = String(meta.mime_type || meta.media_type || "").toLowerCase();
    const path = String(asset.storage_path || "").toLowerCase();
    if (mime === "video/mp4" || path.endsWith(".mp4")) return "video";
    if (["image/png", "image/jpeg", "image/webp"].includes(mime) || /\.(png|jpe?g|webp)$/.test(path)) return "image";
    return null;
  }
  function renderCreativeAssets() {
    const select = $("creative-asset");
    const previous = select.value;
    select.innerHTML = '<option value="">No Creative Studio asset selected</option>' + creativeAssets.map(asset =>
      '<option value="' + esc(asset.id) + '">' + esc(asset.title || "Untitled asset") + ' · ' + esc(assetMediaKind(asset) === "video" ? "Video" : "Image") + '</option>').join("");
    if (creativeAssets.some(asset => asset.id === previous)) select.value = previous;
    $("creative-asset-msg").textContent = creativeAssets.length
      ? "Approved Creative Studio images and MP4 videos for this client. A selected asset replaces the public media URL."
      : "No approved Creative Studio images or videos for this client yet. You can still paste a public media URL.";
    renderCreativePreview();
  }
  function renderCreativePreview() {
    const box = $("creative-asset-preview");
    const asset = creativeAssets.find(item => item.id === $("creative-asset").value);
    if (!asset) { box.hidden = true; box.innerHTML = ""; return; }
    const url = asset.preview_url && /^https:\/\//i.test(asset.preview_url) ? asset.preview_url : "";
    box.hidden = false;
    box.innerHTML = '<div class="creative-preview">' + (url
      ? (assetMediaKind(asset) === "video" ? '<video src="' + esc(url) + '" controls muted playsinline preload="metadata"></video>' : '<img src="' + esc(url) + '" alt="">')
      : "") + '<span>' + esc(asset.title || "Creative Studio asset") + '</span></div>';
  }
  async function loadCreativeAssets() {
    const clientId = $("client").value;
    creativeAssets = [];
    if (clientId) {
      try {
        const data = await call("creative-studio", "GET", null, "?client_id=" + encodeURIComponent(clientId));
        if ($("client").value !== clientId) return;
        creativeAssets = (data.assets || []).filter(asset => asset.status === "approved" && asset.storage_path && assetMediaKind(asset));
      } catch { creativeAssets = []; }
    }
    renderCreativeAssets();
  }
  const MAX_MEDIA_BYTES = 100 * 1024 * 1024;
  async function uploadComposerMedia() {
    const client = selectedClient();
    const file = $("composer-media-file")?.files?.[0];
    if (!client) throw new Error("Select a client first.");
    if (!file) throw new Error("Choose an image or MP4 video first.");
    const allowed = {"image/png":"png","image/jpeg":"jpg","image/webp":"webp","video/mp4":"mp4"};
    if (!allowed[file.type]) throw new Error("Choose a PNG, JPG, WebP image or MP4 video.");
    if (!file.size || file.size > MAX_MEDIA_BYTES) throw new Error("File must be smaller than 100 MB.");
    const button = $("composer-media-upload");
    button.disabled = true;
    message("composer-media-upload-msg", "Uploading securely to this client's private media library…");
    try {
      const path = client.id + "/uploads/" + crypto.randomUUID() + "." + allowed[file.type];
      const {error} = await db.storage.from("aivanta-creative-assets").upload(path, file, {
        cacheControl: "3600", contentType: file.type, upsert: false
      });
      if (error) throw error;
      try {
        const result = await call("creative-studio", "POST", {
          client_id: client.id, action: "register_media_upload", storage_path: path,
          title: file.name, mime_type: file.type, size_bytes: file.size
        });
        $("composer-media-file").value = "";
        await loadCreativeAssets();
        message("composer-media-upload-msg", result.message || "Media uploaded. It will be available to attach after approval.");
      } catch (error) {
        await db.storage.from("aivanta-creative-assets").remove([path]).catch(() => {});
        throw error;
      }
    } finally {
      button.disabled = false;
    }
  }

  function composerMedia() {
    const assetId = $("creative-asset").value;
    if (assetId) return [{ asset_id: assetId, source: "creative_studio" }];
    return $("media-url").value.trim() ? [{ url: $("media-url").value.trim(), type: $("media-type").value, mime_type: $("media-mime").value.trim() || null }] : [];
  }
  function resetComposerMedia() {
    $("media-url").value = ""; $("media-mime").value = ""; $("creative-asset").value = ""; renderCreativePreview();
  }
  function restoreComposerMedia(post) {
    resetComposerMedia();
    const media = Array.isArray(post.media) ? post.media : [];
    const attached = media.find(item => item && (item.asset_id || item.source === "creative_studio"));
    if (attached) {
      const id = String(attached.asset_id || "");
      if (!creativeAssets.some(asset => asset.id === id)) {
        $("creative-asset").insertAdjacentHTML("beforeend", '<option value="' + esc(id) + '">' + esc(attached.title || "Attached Creative Studio asset") + ' (no longer approved)</option>');
      }
      $("creative-asset").value = id;
      renderCreativePreview();
      return;
    }
    const manual = media.find(item => item && item.url);
    if (manual) {
      $("media-url").value = manual.url;
      if (["image", "photo", "video"].includes(manual.type)) $("media-type").value = manual.type;
      $("media-mime").value = manual.mime_type || "";
    }
  }
  function postMediaSummary(post) {
    const media = Array.isArray(post.media) ? post.media : [];
    return media.map(item => {
      if (!item) return "";
      if (item.asset_id || item.source === "creative_studio") {
        const preview = item.preview_url && /^https:\/\//i.test(item.preview_url) ? item.preview_url : "";
        const warn = item.asset_status && item.asset_status !== "approved" ? " · asset is " + esc(item.asset_status) : "";
        return '<div class="post-media">Creative Studio: ' + esc(item.title || "attached asset") + warn + (preview
          ? (item.type === "video" ? '<video src="' + esc(preview) + '" controls muted playsinline preload="metadata"></video>' : '<img src="' + esc(preview) + '" alt="" loading="lazy">') : "") + '</div>';
      }
      if (item.url) return '<div class="post-media">Media URL: ' + esc(item.url) + '</div>';
      return "";
    }).join("");
  }
  function renderAccounts() {
    const clientId = $("client").value;
    const list = accounts.filter(account => account.client_id === clientId && account.status === "connected");
    $("account-picks").innerHTML = list.length ? list.map(account =>
      '<label class="account-pick"><input type="checkbox" name="account" value="' + esc(account.id) + '">' +
      '<span><b>' + esc(account.account_name) + '</b><small>' + esc(account.platform.toUpperCase()) + ' · ' + esc(account.external_account_id) + '</small></span></label>'
    ).join("") : '<p class="empty">No connected accounts. Add one in Connections first.</p>';
  }
  function postStatusLabel(post) {
    const status = String(post.status || "").trim();
    const approval = String(post.approval_status || "").trim();
    if (!approval || status.toLowerCase() === approval.toLowerCase()) return status || approval;
    return status + " · " + approval;
  }
  // Text that replaces the main text on one channel; the approver must see it.
  function platformTextSummary(post) {
    const overrides = Array.isArray(post.platform_overrides) ? post.platform_overrides : [];
    return overrides.map(item => '<div class="platform-text"><b>' + esc(String(item.platform).toUpperCase()) + '</b> · <span>' +
      esc(tr(item.field === "title" ? "Different title on this channel" : item.field === "tags" ? "Tags on this channel" : "Different text on this channel")) +
      '</span><p>' + esc(item.value) + '</p></div>').join("");
  }
  function renderPosts() {
    if (!posts.length) { $("posts").innerHTML = '<p class="empty">No posts yet. Create your first campaign post.</p>'; return; }
    $("posts").innerHTML = posts.map(post => {
      const destinations = publications.filter(item => item.post_id === post.id);
      const cards = destinations.map(item => '<div class="account"><div><b>' + esc(item.platform.toUpperCase()) + '</b><small>' +
        esc(item.status) + (item.scheduled_at ? ' · ' + esc(formatDateTime(item.scheduled_at)) : '') +
        (item.last_error_message ? '<br>' + esc(item.last_error_message) : '') +
        (item.permalink ? '<br><a href="' + esc(item.permalink) + '" target="_blank" rel="noopener">Open published post ↗</a>' : '') +
        (item.status === "failed" ? '<br><button class="secondary" data-action="retry" data-id="' + esc(item.id) + '">Retry delivery</button>' : '') +
        '</small></div></div>').join("");
      const draftActions = post.status === "draft" ? '<button data-draft-edit="' + esc(post.id) + '">Edit draft</button><button class="danger" data-draft-delete="' + esc(post.id) + '">Delete</button>' : "";
      const isArchived = String(post.effective_status || post.status || "").toLowerCase() === "archived";
      const approve = post.approval_status === "pending" && !isArchived
        ? '<button data-action="approve" data-id="' + esc(post.id) + '">Approve & queue</button><button class="danger" data-action="reject" data-id="' + esc(post.id) + '">Reject</button>'
        : "";
      const cancel = destinations.some(item => ["queued","awaiting_approval"].includes(item.status)) ? '<button class="secondary" data-action="cancel" data-id="' + esc(post.id) + '">Cancel queued</button>' : "";
      return '<article class="post-card"><div class="section-head"><span class="status">' + esc(postStatusLabel(post)) + '</span><span class="schedule-label">' + esc(formatDateTime(post.created_at)) + '</span></div>' +
        '<h3>' + esc(post.title || "Untitled post") + '</h3><p>' + esc(post.content) + '</p>' + platformTextSummary(post) + postMediaSummary(post) + '<div class="accounts">' + cards + '</div><div class="post-actions">' + draftActions + approve + cancel + '</div></article>';
    }).join("");
  }
  async function loadPosts() {
    const clientId = $("client").value;
    if (!clientId) { posts = []; publications = []; renderPosts(); return; }
    const data = await call("marketing-publisher", "GET", null, "?client_id=" + encodeURIComponent(clientId));
    posts = data.posts || []; publications = data.publications || []; renderPosts(); syncWorkspaceShell();
  }

  async function loadStrategyCalendar() {
    const clientId = $("client").value;
    const select = $("calendar-day");
    if (!clientId) { strategyCalendar = []; select.innerHTML = '<option value="">No calendar day selected</option>'; return; }
    try {
      const data = await call("brand-strategy", "GET", null, "?client_id=" + encodeURIComponent(clientId));
      strategyCalendar = data.strategy?.strategy?.calendar_30_days || [];
      syncWorkspaceShell();
      select.innerHTML = '<option value="">No calendar day selected</option>' + strategyCalendar.map(item =>
        '<option value="' + esc(item.day) + '">Day ' + esc(item.day) + ' · ' + esc(item.topic || item.format || "Content idea") + '</option>'
      ).join("");
    } catch (error) {
      strategyCalendar = [];
      select.innerHTML = '<option value="">Strategy calendar unavailable</option>';
      message("load-msg", "Strategy calendar could not be loaded: " + error.message, true);
    }
  }

  async function loadCampaigns() {
    const clientId = $("client").value;
    const select = $("campaign");
    if (!clientId) { campaigns = []; select.innerHTML = '<option value="">No campaign</option>'; renderCampaigns(); return; }
    const data = await call("marketing-campaigns", "GET", null, "?client_id=" + encodeURIComponent(clientId));
    campaigns = data.campaigns || [];
    syncWorkspaceShell();
    select.innerHTML = '<option value="">No campaign</option>' + campaigns.map(item =>
      '<option value="' + esc(item.id) + '">' + esc(item.name) + ' · ' + esc(item.status) + '</option>'
    ).join("");
    renderCampaigns();
  }
  function renderCampaigns() {
    const root = $("campaign-list");
    if (!campaigns.length) { root.innerHTML = '<p class="empty">No campaigns yet. Create the first campaign above.</p>'; return; }
    root.innerHTML = campaigns.map(item => {
      const actions = [];
      if (item.status === "draft") actions.push('<button data-campaign-status="active" data-campaign-id="' + esc(item.id) + '">Activate</button>');
      if (item.status === "active") actions.push('<button class="secondary" data-campaign-status="paused" data-campaign-id="' + esc(item.id) + '">Pause</button>');
      if (item.status === "paused") actions.push('<button data-campaign-status="active" data-campaign-id="' + esc(item.id) + '">Resume</button>');
      if (["active", "paused"].includes(item.status)) actions.push('<button class="secondary" data-campaign-status="completed" data-campaign-id="' + esc(item.id) + '">Complete</button>');
      if (item.status === "completed") actions.push('<button class="secondary" data-campaign-status="archived" data-campaign-id="' + esc(item.id) + '">Archive</button>');
      actions.push('<button class="secondary" data-campaign-use="' + esc(item.id) + '">Use in composer</button>');
      return '<article class="campaign-card"><div class="campaign-status">' + esc(item.status) + '</div><h3>' + esc(item.name) + '</h3>' +
        (item.objective ? '<p>' + esc(item.objective) + '</p>' : '') +
        '<div class="campaign-metrics"><div class="campaign-metric"><b>' + esc(item.post_count) + '</b><small>Posts</small></div>' +
        '<div class="campaign-metric"><b>' + esc(item.published_destinations) + '</b><small>Published</small></div>' +
        '<div class="campaign-metric"><b>' + esc(item.queued_destinations) + '</b><small>In queue</small></div>' +
        '<div class="campaign-metric"><b>' + esc(item.failed_destinations) + '</b><small>Failed / review</small></div></div>' +
        (item.start_at || item.end_at ? '<p>' + esc(item.start_at ? formatDay(item.start_at) : 'No start') + ' – ' + esc(item.end_at ? formatDay(item.end_at) : 'No end') + '</p>' : '') +
        '<div class="campaign-actions">' + actions.join('') + '</div></article>';
    }).join('');
  }
  async function updateCampaignStatus(id, status) {
    await call("marketing-campaigns", "PATCH", { client_id: $("client").value, campaign_id: id, status });
    await loadCampaigns();
    message("campaign-msg", "Campaign status updated.");
  }
  async function generateAiDraft() {
    const client = selectedClient();
    if (!client) throw new Error("Select a client first.");
    const button = $("ai-draft");
    button.disabled = true;
    const oldLabel = button.textContent;
    button.textContent = "Generating…";
    try {
      const accountIds = [...document.querySelectorAll('input[name="account"]:checked')].map(input => input.value);
      const data = await call("marketing-content", "POST", {
        client_id: client.id, campaign_id: $("campaign").value || null,
        content_type: $("content-type").value, account_ids: accountIds, calendar_day: $("calendar-day").value || null,
        brief: $("content").value.trim()
      });
      const draft = data.draft || {};
      $("title").value = draft.title || $("title").value;
      $("content").value = [draft.caption, draft.cta, (draft.hashtags || []).map(tag => "#" + tag).join(" ")].filter(Boolean).join("\n\n");
      message("compose-msg", (data.message || "AI draft generated.") + " · " + (data.model || "Gemini"));
    } finally {
      button.disabled = false;
      button.textContent = oldLabel;
    }
  }

  async function createCampaign(event) {
    event.preventDefault();
    const client = selectedClient();
    if (!client) throw new Error("Select a client first.");
    const button = $("campaign-submit");
    button.disabled = true;
    try {
      const data = await call("marketing-campaigns", "POST", {
        client_id: client.id,
        name: $("campaign-name").value.trim(),
        objective: $("campaign-objective").value.trim(),
        brief: $("campaign-brief").value.trim(),
        start_at: $("campaign-start").value || null,
        end_at: $("campaign-end").value || null
      });
      $("campaign-form").reset();
      await loadCampaigns();
      if (data.campaign?.id) $("campaign").value = data.campaign.id;
      message("campaign-msg", data.message || "Campaign created.");
    } finally { button.disabled = false; }
  }

  function renderAnalytics(data) {
    const m = data.metrics || {};
    const fmt = value => typeof value === "string" ? value : Number(value || 0).toLocaleString();
    const completionPct = Number(m.delivery_completion_rate || 0);
    const kpis = [
      ["Posts created", m.posts_created], ["Published destinations", m.destinations_published],
      ["Queued destinations", m.destinations_queued], ["Failed deliveries", m.destinations_failed],
      ["Needs review", m.destinations_needing_review], ["Delivery completion", (Number.isFinite(completionPct) ? completionPct : 0).toLocaleString() + "%"],
      ["Drafts", m.drafts], ["Awaiting approval", m.awaiting_approval]
    ];
    $("analytics-kpis").innerHTML = kpis.map(([label, value]) => '<article class="analytics-kpi"><small>' + esc(label) + '</small><b>' + esc(fmt(value)) + '</b></article>').join("");
    const daily = data.by_day || [];
    const maxPosts = Math.max(1, ...daily.map(row => Number(row.posts_created || 0)), ...daily.map(row => Number(row.destinations_published || 0)));
    $("analytics-daily").innerHTML = daily.some(row => row.posts_created || row.destinations_published)
      ? daily.map(row => {
        const label = window.AIVANTA_I18N?.formatDate?.(row.date + "T00:00:00Z", { timeZone: "UTC", time: false, year: false }) || row.date;
        const total = Number(row.posts_created || 0) + Number(row.destinations_published || 0);
        return '<div class="analytics-day"><span>' + esc(label) + '</span><div class="analytics-track"><div class="analytics-fill" style="width:' + Math.max(3, Math.round(total / (maxPosts * 2) * 100)) + '%"></div></div><b>' + esc(row.posts_created || 0) + ' / ' + esc(row.destinations_published || 0) + '</b></div>';
      }).join("") + '<p class="analytics-note">Bars combine post creation and published destinations. Labels show posts / published destinations.</p>'
      : '<p class="analytics-empty">No publishing activity recorded in this period.</p>';
    $("analytics-insights").innerHTML = (data.insights || []).map(item => '<article class="analytics-insight"><b class="' + (item.type === "warning" ? "analytics-warning" : item.type === "success" ? "analytics-success" : "") + '">' + esc(item.title) + '</b><p>' + esc(item.detail) + '</p></article>').join("") || '<p class="analytics-empty">No optimization signals available.</p>';
    const platforms = data.by_platform || [];
    const maxPlatform = Math.max(1, ...platforms.map(row => row.total));
    $("analytics-platforms").innerHTML = platforms.length ? platforms.map(row =>
      '<div class="analytics-row"><b>' + esc(row.platform.toUpperCase()) + '</b><div class="analytics-track"><div class="analytics-fill" style="width:' + Math.round(row.total / maxPlatform * 100) + '%"></div></div><span>' + esc(fmt(row.published)) + ' / ' + esc(fmt(row.total)) + '</span></div>' +
      '<p class="analytics-note">' + esc(fmt(row.failed)) + ' failed · ' + esc(fmt(row.needs_review)) + ' need review · ' + esc(fmt(row.queued)) + ' queued</p>'
    ).join("") : '<p class="analytics-empty">No destination records for this period.</p>';
    const campaigns = data.top_campaigns || [];
    $("analytics-campaigns").innerHTML = campaigns.length ? campaigns.map(row =>
      '<div class="analytics-row"><b>' + esc(row.name) + '</b><div class="analytics-track"><div class="analytics-fill" style="width:' + Math.round(row.published_destinations / Math.max(1, ...campaigns.map(item => item.published_destinations)) * 100) + '%"></div></div><span>' + esc(fmt(row.published_destinations)) + ' live</span></div><p class="analytics-note">' + esc(fmt(row.posts)) + ' posts · ' + esc(fmt(row.total_destinations)) + ' destinations</p>'
    ).join("") : '<p class="analytics-empty">No campaign-linked posts in this period.</p>';
    const notes = data.limitations || [];
    $("analytics-limitations").textContent = notes.join(" ");
    if (data.truncated) $("analytics-limitations").textContent += " Results reached the 1,000-row safety limit; narrow the reporting period for a complete view.";
  }
  async function loadAnalytics() {
    const clientId = $("client").value;
    if (!clientId) { analyticsSummary = null; $("analytics-kpis").innerHTML = '<p class="analytics-empty">Choose a client to load analytics.</p>'; return; }
    const button = $("analytics-refresh");
    button.disabled = true;
    try {
      const days = $("analytics-days").value;
      const data = await call("marketing-analytics", "GET", null, "?client_id=" + encodeURIComponent(clientId) + "&days=" + encodeURIComponent(days));
      if ($("client").value !== clientId) return;
      renderAnalytics(data);
      analyticsSummary = data && data.metrics ? { metrics: data.metrics, period_days: data.period_days || Number(days) } : null;
      syncWorkspaceShell();
      message("analytics-message", tr("Updated {time} · last {days} days.").replace("{time}", formatDateTime(data.generated_at)).replace("{days}", days));
    } catch (error) {
      // Without analytics the overview falls back to the loaded publication records.
      analyticsSummary = null;
      syncWorkspaceShell();
      // Analytics can be unavailable (for example not included in the plan).
      // Report it in the analytics panel without failing the whole dashboard.
      message("analytics-message", error.message, true);
    } finally { button.disabled = false; }
  }


  function reconciliationGuide(item) {
    const code = String(item.error_code || "").toUpperCase();
    const status = String(item.status || "").toLowerCase();
    const ambiguous = status === "review_required" || item.attempts?.some(attempt => attempt.outcome === "ambiguous") ||
      code === "PROVIDER_OUTCOME_UNKNOWN" || code === "WORKER_LEASE_EXPIRED" || /^PROVIDER_HTTP_5[0-9]{2}$/.test(code);
    if (ambiguous) return {
      reason: "The platform did not confirm the result. Your post may already be live.",
      steps: [
        "Open the platform and check recent posts for this account. Search by caption and publication time.",
        "If the post exists, do not publish it again. If it is absent, verify the account and content before creating a new attempt."
      ],
      action: "Check the provider account",
      warning: true
    };
    if (code === "OAUTH_REFRESH_TEMPORARY_FAILURE" || /429|RATE_LIMIT|TEMPORARY_HTTP/.test(code)) return {
      reason: "The platform temporarily limited requests. Wait for the limit window to pass and check whether the post appeared before trying again.",
      steps: ["The platform temporarily limited requests. Wait for the limit window to pass and check whether the post appeared before trying again."],
      action: "Wait, then verify"
    };
    if (/401|403|OAUTH|TOKEN|AUTH|PERMISSION/.test(code)) return {
      reason: "Reconnect the social account and approve the requested publishing permissions. Then verify the connection before scheduling again.",
      steps: ["Reconnect the social account and approve the requested publishing permissions. Then verify the connection before scheduling again."],
      action: "Reconnect account"
    };
    if (/MEDIA|422|CONTENT|INVALID|FORMAT|SIZE/.test(code)) return {
      reason: "Review the media file, format, size and caption requirements for this platform. Replace invalid media before creating a new attempt.",
      steps: ["Review the media file, format, size and caption requirements for this platform. Replace invalid media before creating a new attempt."],
      action: "Fix content or media"
    };
    if (/CREDENTIALS_DECRYPTION|ENCRYPTION_CONFIG/.test(code)) return {
      reason: "AIVANTA could not access the encrypted publishing credentials. Ask a workspace administrator to check the connection setup; do not share tokens in chat.",
      steps: ["AIVANTA could not access the encrypted publishing credentials. Ask a workspace administrator to check the connection setup; do not share tokens in chat."],
      action: "Contact workspace administrator"
    };
    return {
      reason: "The platform rejected the request. Review its error detail, account permissions, content rules and supported formats before creating a new attempt.",
      steps: ["The platform rejected the request. Review its error detail, account permissions, content rules and supported formats before creating a new attempt."],
      action: "Review provider rejection"
    };
  }

  function renderReconciliation(data) {
    reconciliationSnapshot = data;
    const root = $("reconciliation-list");
    const items = data.items || [];
    if (!items.length) {
      root.innerHTML = '<p class="analytics-empty">' + esc(tr("No failed or uncertain deliveries need attention.")) + '</p>';
      return;
    }
    const date = value => formatDateTime(value);
    const safeHref = value => {
      try { const url = new URL(String(value || "")); return url.protocol === "https:" ? url.href : ""; }
      catch { return ""; }
    };
    root.innerHTML = items.map(item => {
      const uncertain = item.status === "review_required";
      const guide = reconciliationGuide(item);
      const attempts = item.attempts || [];
      const postUrl = safeHref(item.permalink);
      return '<article class="reconciliation-card">' +
        '<div class="reconciliation-head"><div><span class="reconciliation-platform">' + esc(String(item.platform || "unknown").toUpperCase()) + '</span>' +
        '<h3>' + esc(item.title || "Untitled post") + '</h3><p>' + esc(item.account_name || "Connected account") + (item.account_handle ? ' · ' + esc(item.account_handle) : '') + '</p></div>' +
        '<span class="reconciliation-status ' + (uncertain ? 'warning' : 'failed') + '">' + esc(tr(uncertain ? "Needs verification" : "Failed")) + '</span></div>' +
        '<p class="reconciliation-error"><b>' + esc(item.error_code || "DELIVERY_ERROR") + '</b> · ' + esc(item.error_message || tr("No provider detail was recorded.")) + '</p>' +
        '<div class="reconciliation-guidance' + (guide.warning ? ' is-warning' : '') + '">' +
        '<div class="reconciliation-guidance-title">' + esc(tr("Why this happened")) + '</div><p>' + esc(tr(guide.reason)) + '</p>' +
        '<div class="reconciliation-guidance-title">' + esc(tr("What to do next")) + '</div><ol>' + guide.steps.map(step => '<li>' + esc(tr(step)) + '</li>').join("") + '</ol>' +
        (guide.warning ? '<strong class="reconciliation-warning-note">' + esc(tr("Do not retry until you have confirmed the post is not already live.")) + '</strong>' : '') +
        '<span class="reconciliation-action-label">' + esc(tr(guide.action)) + '</span></div>' +
        '<div class="reconciliation-meta"><span>' + esc(tr("Attempts: {count}").replace("{count}", item.attempt_count || 0)) + '</span><span>' + esc(tr("Last attempt: {time}").replace("{time}", date(item.last_attempt_at))) + '</span>' +
        (item.external_post_id ? '<span>Provider ID: <code>' + esc(item.external_post_id) + '</code></span>' : '') +
        (postUrl ? '<a href="' + esc(postUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(tr("Open provider post")) + ' ↗</a>' : '') + '</div>' +
        '<details class="reconciliation-history"><summary>' + esc(tr("Attempt history ({count})").replace("{count}", attempts.length)) + '</summary>' +
        (attempts.length ? attempts.map(attempt => '<div class="reconciliation-attempt"><b>#' + esc(attempt.attempt_number) + ' · ' + esc(attempt.outcome) + '</b><span>' + esc(date(attempt.started_at)) + '</span>' +
          (attempt.error_code || attempt.error_message ? '<p>' + esc(attempt.error_code || "Error") + ' · ' + esc(attempt.error_message || "") + '</p>' : '') +
          (attempt.external_post_id ? '<small>Provider ID: ' + esc(attempt.external_post_id) + '</small>' : '') + '</div>').join("") :
          '<p class="analytics-empty">' + esc(tr("No attempt detail recorded.")) + '</p>') + '</details></article>';
    }).join("");
  }
  async function loadReconciliation() {
    const clientId = $("client").value;
    const root = $("reconciliation-list");
    if (!clientId) { root.innerHTML = '<p class="analytics-empty">' + esc(tr("Choose a client to review publishing issues.")) + '</p>'; return; }
    const button = $("reconciliation-refresh");
    button.disabled = true;
    try {
      const data = await call("marketing-reconciliation", "GET", null, "?client_id=" + encodeURIComponent(clientId));
      if ($("client").value !== clientId) return;
      renderReconciliation(data);
      message("reconciliation-message", tr("Updated {time} · read-only review.").replace("{time}", formatDateTime(data.generated_at)));
    } finally { button.disabled = false; }
  }
  window.addEventListener("aivanta:languagechange", () => {
    if (reconciliationSnapshot) renderReconciliation(reconciliationSnapshot);
  });

  function renderCopilot(data) {
    const analysis = data.analysis || {};
    const health = ["healthy", "attention", "blocked"].includes(analysis.health) ? analysis.health : "attention";
    const priorities = analysis.priorities || [];
    $("copilot-result").innerHTML =
      '<div class="copilot-meta">' + esc(health.toUpperCase()) + ' · ' + esc(data.model || "AI") + ' · ' + esc(formatDateTime(data.generated_at || Date.now())) + '</div>' +
      '<p class="copilot-summary">' + esc(analysis.executive_summary || "") + '</p>' +
      '<div class="copilot-priorities">' + priorities.map((item, index) =>
        '<article class="copilot-priority"><div class="copilot-meta">PRIORITY ' + (index + 1) + ' · ' + esc(item.impact) + ' IMPACT</div>' +
        '<h3>' + esc(item.title) + '</h3><p><b>Why:</b> ' + esc(item.reason) + '</p><p><b>Action:</b> ' + esc(item.action) + '</p>' +
        '<p>Effort: ' + esc(item.effort) + '</p>' +
        (item.composer_brief ? '<button class="secondary" data-copilot-generate="' + esc(item.composer_brief) + '">Generate AI draft</button>' : '') +
        '</article>'
      ).join("") + '</div>' +
      '<div class="copilot-columns"><div><b>Next 7 days</b><ol>' + (analysis.next_7_days || []).map(item => '<li>' + esc(item) + '</li>').join("") + '</ol></div>' +
      '<div><b>Missing information</b><ul>' + (analysis.missing_information || []).map(item => '<li>' + esc(item) + '</li>').join("") + '</ul></div></div>' +
      '<p class="analytics-note">' + esc(data.limitation || "") + '</p>';
  }
  async function generateCopilotDraft(brief, button) {
    const client = selectedClient();
    if (!client) throw new Error("Select a client first.");
    button.disabled = true;
    const oldLabel = button.textContent;
    button.textContent = "Generating draft…";
    message("copilot-message", "Creating a draft from the selected AI recommendation…");
    try {
      const accountIds = [...document.querySelectorAll('input[name="account"]:checked')].map(input => input.value);
      const data = await call("marketing-content", "POST", {
        client_id: client.id,
        campaign_id: $("campaign").value || null,
        content_type: $("content-type").value || "post",
        account_ids: accountIds,
        brief
      });
      const draft = data.draft || {};
      $("title").value = draft.title || "";
      $("content").value = [draft.caption, draft.cta, (draft.hashtags || []).map(tag => "#" + String(tag).replace(/^#/, "")).join(" ")].filter(Boolean).join("\\n\\n");
      message("compose-msg", "AI draft generated from the Copilot recommendation. Review and edit it, then save as a draft or submit for approval.");
      $("compose-form").scrollIntoView({ behavior: "smooth", block: "center" });
      $("title").focus();
      message("copilot-message", "Draft generated. Nothing has been published or scheduled.");
    } finally {
      button.disabled = false;
      button.textContent = oldLabel;
    }
  }

  async function runCopilot() {
    const client = selectedClient();
    if (!client) throw new Error("Select a client first.");
    const button = $("copilot-run");
    button.disabled = true;
    const oldLabel = button.textContent;
    button.textContent = "Analyzing…";
    message("copilot-message", "Reviewing brand strategy, campaigns and publishing records…");
    try {
      const data = await call("marketing-copilot", "POST", { client_id: client.id });
      renderCopilot(data);
      message("copilot-message", "Analysis ready. Recommendations are advisory; no changes or posts were made.");
    } finally {
      button.disabled = false;
      button.textContent = oldLabel;
    }
  }

  async function loadWorkspace() {
    const workspaceId = $("workspace").value;
    // The assistant tab can be opened by link before the session and workspace exist.
    if (window.AIVANTA_WORKSPACE_SHELL?.getActive?.() === "agents") loadWorkspaceAgents();
    analyticsSummary = null;
    setDashboardLoadState("loading");
    try {
      await loadWorkspaceData(workspaceId);
      setDashboardLoadState("ready");
    } catch (error) {
      setDashboardLoadState("error", error.message);
      throw error;
    }
  }
  async function loadWorkspaceData(workspaceId) {
    const data = await call("social-account-manager", "GET", null, "?workspace_id=" + encodeURIComponent(workspaceId));
    clients = data.clients || []; accounts = data.accounts || [];
    $("client").innerHTML = clients.map(client => '<option value="' + esc(client.id) + '">' + esc(client.name) + '</option>').join("");window.AIVANTA_MARKETING_CONTEXT?.restoreClient($("client"),clients,session.user.id);window.AIVANTA_MARKETING_CONTEXT?.rememberWorkspace(session.user.id,$("workspace").value);window.AIVANTA_MARKETING_CONTEXT?.rememberClient(session.user.id,$("workspace").value,$("client").value);
    renderAccounts();
    syncAiCrudAccountSelectors();
    await Promise.all([loadCampaigns(), loadStrategyCalendar(), loadPosts(), loadAnalytics(), loadCreativeAssets(), loadSocialMedia()]);
    syncWorkspaceShell();
  }
  async function boot() {
    if (!location.hash || !window.AIVANTA_WORKSPACE_SHELL?.showFromHash?.(location.hash)) {
      window.AIVANTA_WORKSPACE_SHELL?.show("overview");
    }
    const { data, error } = await db.auth.getSession();
    if (error || !data.session) { $("login").hidden = false; $("app").hidden = true; if ($("onboarding")) $("onboarding").hidden = true; document.documentElement.classList.add("aivanta-auth-ready"); return; }
    session = data.session;
    const { data: memberships, error: memberError } = await db.from("workspace_members").select("workspace_id,workspaces(id,name,slug)").eq("user_id", session.user.id);
    if (memberError) throw memberError;
    workspaces = (memberships || []).map(item => item.workspaces).filter(Boolean);
    if (!workspaces.length) { showOnboarding(); return; }
    if ($("onboarding")) $("onboarding").hidden = true;
    $("login").hidden = true; $("app").hidden = false;
    if (location.hash) window.AIVANTA_WORKSPACE_SHELL?.showFromHash?.(location.hash, { scroll: true });
    document.documentElement.classList.add("aivanta-auth-ready");
    document.body.classList.add("aivanta-workspace-active");
    $("user-label").textContent = session.user.email || "Marketing workspace";
    $("workspace").innerHTML = workspaces.map(item => '<option value="' + esc(item.id) + '">' + esc(item.name) + '</option>').join("");window.AIVANTA_MARKETING_CONTEXT?.restoreWorkspace($("workspace"),workspaces,session.user.id);
    await loadWorkspace();
    startPresenceHeartbeat();
  }

  let presenceTimer = null;
  function sendPresencePing() {
    if (!session?.access_token || document.visibilityState === "hidden") return;
    fetch("/.netlify/functions/user-presence", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + session.access_token,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        workspace_id: $("workspace")?.value || null,
        path: location.pathname,
        client_kind: window.innerWidth <= 760 ? "mobile" : "web"
      })
    }).catch(() => {});
  }
  function startPresenceHeartbeat() {
    sendPresencePing();
    if (presenceTimer) clearInterval(presenceTimer);
    presenceTimer = setInterval(sendPresencePing, 180000);
  }

  const onboarding = window.AIVANTA_MARKETING_ONBOARDING;
  let authMode = "signin";
  const wantsSignup = new URLSearchParams(location.search).get("signup") === "1";
  function showOnboarding() {
    $("login").hidden = true; $("app").hidden = true;
    if ($("onboarding")) $("onboarding").hidden = false;
  }
  function setAuthMode(mode) {
    authMode = mode === "signup" ? "signup" : "signin";
    if ($("login-title")) $("login-title").textContent = authMode === "signup" ? "Create your account" : "Sign in";
    if ($("login-submit")) $("login-submit").textContent = authMode === "signup" ? "Create account" : "Sign in";
    if ($("signup-toggle")) $("signup-toggle").textContent = authMode === "signup" ? "Already have an account? Sign in" : "New here? Create an account";
    $("password").autocomplete = authMode === "signup" ? "new-password" : "current-password";
    message("login-msg", "");
  }
  if (wantsSignup) setAuthMode("signup");
  if ($("signup-toggle")) $("signup-toggle").addEventListener("click", () => setAuthMode(authMode === "signup" ? "signin" : "signup"));
  if ($("forgot-password")) $("forgot-password").addEventListener("click", async () => {
    message("login-msg", "Sending password reset email…");
    try {
      await onboarding.resetPassword(db, $("email").value);
      message("login-msg", "Password reset link sent. Check your email inbox.");
    } catch (error) {
      message("login-msg", error.message, true);
    }
  });

  $("login-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (authMode === "signup") {
      message("login-msg", "Creating your account…");
      try {
        const result = await onboarding.signUp(db, $("email").value, $("password").value);
      window.AIVANTA_ONBOARDING?.markNewSignup(result?.user?.id || result?.session?.user?.id || "pending");
        if (result.needsConfirmation) { setAuthMode("signin"); message("login-msg", "Account created. Check your email to confirm it, then sign in here."); return; }
      } catch (error) { return message("login-msg", error.message, true); }
      try { await boot(); } catch (error) { message("login-msg", error.message, true); }
      return;
    }
    message("login-msg", "Signing in…");
    const { data: signInData, error } = await db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
    if (error) return message("login-msg", error.message, true);
    try {
      const token = signInData?.session?.access_token;
      if (token) {
        const saRes = await fetch("/.netlify/functions/super-admin-auth", {
          method: "GET",
          headers: { Authorization: "Bearer " + token }
        });
        if (saRes.status === 403) {
          const pending = await saRes.json().catch(() => null);
          if (pending?.code === "MFA_REQUIRED") {
            window.location.replace("/superadmin.html");
            return;
          }
        } else if (saRes.ok) {
          const saData = await saRes.json().catch(() => null);
          if (saData?.authorized && saData?.redirect_to) {
            window.location.replace(saData.redirect_to);
            return;
          }
        }
      }
    } catch { /* Normal user flow continues uninterrupted */ }
    try { await boot(); } catch (error) { message("login-msg", error.message, true); }
  });

  if ($("onboarding-form")) $("onboarding-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (!session || !onboarding) return;
    const button = $("onboarding-submit"); if (button) button.disabled = true;
    message("onboarding-msg", "Creating your workspace…");
    try {
      // Never trust a workspace id from the page: the RPC derives the owner from the session,
      // and the workspace used for the first client is re-read from the caller's own memberships.
      const workspaceName = $("onboarding-workspace").value.trim();
      if (workspaceName.length < 2) throw new Error("Enter a workspace name with at least 2 characters.");
      const clientName = $("onboarding-client").value.trim();
      if (clientName.length < 2) throw new Error("Enter a client or brand name with at least 2 characters.");
      const result = await onboarding.ensureWorkspace(db, session, workspaceName);
      await onboarding.ensureFirstClient(session, result.workspaces[0].id, clientName);
      window.AIVANTA_ONBOARDING?.markNewSignup(session?.user?.id || "pending");
      window.__AIVANTA_ONBOARDING_CHECKED__ = false;
      $("onboarding").hidden = true;
      // First step of a new customer: 5 questions about the brand.
      location.assign("/brand-strategy.html?start=1");
    } catch (error) { message("onboarding-msg", error.message, true); }
    finally { if (button) button.disabled = false; }
  });
  if ($("onboarding-signout")) $("onboarding-signout").addEventListener("click", async () => { await db.auth.signOut(); location.reload(); });
  $("logout").addEventListener("click", async () => { await db.auth.signOut(); location.reload(); });
  $("run-readiness").addEventListener("click", () => runReadiness().catch(error => message("load-msg", error.message, true)));
  $("workspace").addEventListener("change", () => { window.AIVANTA_MARKETING_CONTEXT?.rememberWorkspace(session?.user?.id,$("workspace").value);loadWorkspace().catch(error => message("load-msg", error.message, true)); });
  $("client").addEventListener("change", () => { window.AIVANTA_MARKETING_CONTEXT?.rememberClient(session?.user?.id,$("workspace").value,$("client").value);renderAccounts(); syncAiCrudAccountSelectors(); $("creative-asset").value = ""; analyticsSummary = null; setDashboardLoadState("loading"); Promise.all([loadPosts(), loadCampaigns(), loadStrategyCalendar(), loadAnalytics(), loadReconciliation(), loadCreativeAssets(), loadSocialMedia()]).then(() => setDashboardLoadState("ready")).catch(error => { setDashboardLoadState("error", error.message); message("load-msg", error.message, true); }); });
  $("refresh").addEventListener("click", () => loadPosts().catch(error => message("load-msg", error.message, true)));
  $("analytics-refresh").addEventListener("click", () => loadAnalytics().catch(error => message("analytics-message", error.message, true)));
  $("analytics-days").addEventListener("change", () => loadAnalytics().catch(error => message("analytics-message", error.message, true)));
  $("reconciliation-refresh").addEventListener("click", () => loadReconciliation().catch(error => message("reconciliation-message", error.message, true)));
  $("copilot-run").addEventListener("click", () => runCopilot().catch(error => message("copilot-message", error.message, true)));
  $("copilot-result").addEventListener("click", event => {
    const button = event.target.closest("[data-copilot-generate]");
    if (!button) return;
    generateCopilotDraft(button.dataset.copilotGenerate || "", button).catch(error => message("copilot-message", error.message, true));
  });
  $("create-campaign").addEventListener("click", () => {
    // The campaign form lives on the calendar tab, so that tab opens first.
    window.AIVANTA_WORKSPACE_SHELL?.showFromHash?.("#campaign-panel");
    $("campaign-name").focus();
    $("campaign-form").scrollIntoView({ behavior: "smooth", block: "center" });
  });
  $("campaign-form").addEventListener("submit", event => createCampaign(event).catch(error => message("campaign-msg", error.message, true)));
  $("campaign-list").addEventListener("click", async event => {
    const statusButton = event.target.closest("[data-campaign-status]");
    const useButton = event.target.closest("[data-campaign-use]");
    if (statusButton) {
      statusButton.disabled = true;
      try { await updateCampaignStatus(statusButton.dataset.campaignId, statusButton.dataset.campaignStatus); }
      catch (error) { message("campaign-msg", error.message, true); statusButton.disabled = false; }
    } else if (useButton) {
      $("campaign").value = useButton.dataset.campaignUse;
      // Campaigns live on the Calendar tab; move the user to the Composer tab
      // and scroll the actual form into view instead of focusing a hidden field.
      window.AIVANTA_WORKSPACE_SHELL?.show("content", { scroll: true, targetId: "content-composer" });
      $("content-composer")?.scrollIntoView({ behavior: "smooth", block: "start" });
      $("title").focus({ preventScroll: true });
      message("compose-msg", "Campaign selected. You can now create its post.");
    }
  });
  $("ai-draft").addEventListener("click", () => generateAiDraft().catch(error => message("compose-msg", error.message, true)));
  $("save-draft").addEventListener("click", async () => {
    const button = $("save-draft"); button.disabled = true;
    try {
      const client = selectedClient(); if (!client) throw new Error("Select a client first.");
      const payload = { client_id: client.id, campaign_id: $("campaign").value || null, title: $("title").value.trim(), content: $("content").value.trim(), content_type: $("content-type").value,
        media: composerMedia() };
      if (editingDraftId) await call("marketing-publisher", "PATCH", { ...payload, action: "update_draft", post_id: editingDraftId });
      else await call("marketing-publisher", "POST", { ...payload, intent: "draft" });
      editingDraftId = null; $("publish-button").textContent = tr("Add to publishing queue");
      $("title").value = ""; $("content").value = ""; resetComposerMedia();
      message("compose-msg", "Draft saved. No channel delivery was created."); await loadPosts();
    } catch (error) { message("compose-msg", error.message, true); }
    finally { button.disabled = false; }
  });
  $("creative-asset").addEventListener("change", renderCreativePreview);
  if ($("composer-media-upload")) $("composer-media-upload").addEventListener("click", () => uploadComposerMedia().catch(error => message("composer-media-upload-msg", error.message, true)));
  $("posts").addEventListener("click", async event => {
    const edit = event.target.closest("[data-draft-edit]");
    const remove = event.target.closest("[data-draft-delete]");
    if (edit) {
      const post = posts.find(item => item.id === edit.dataset.draftEdit); if (!post) return;
      editingDraftId = post.id; $("title").value = post.title || ""; $("content").value = post.content || "";
      $("content-type").value = post.content_type || "post"; $("campaign").value = post.campaign_id || "";
      restoreComposerMedia(post);
      $("publish-button").textContent = "Submit to channels";
      message("compose-msg", "Editing saved draft. Save changes or select channels and submit for approval.");
      $("compose-form").scrollIntoView({ behavior: "smooth", block: "center" });
    } else if (remove) {
      if (!confirm("Delete this draft?")) return;
      remove.disabled = true;
      try { await call("marketing-publisher", "PATCH", { action: "delete_draft", post_id: remove.dataset.draftDelete }); await loadPosts(); }
      catch (error) { message("load-msg", error.message, true); }
      finally { remove.disabled = false; }
    }
  });


  $("compose-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("publish-button"); button.disabled = true;
    try {
      const accountIds = [...document.querySelectorAll('input[name="account"]:checked')].map(input => input.value);
      if (!accountIds.length) throw new Error("Select at least one connected account.");
      const localSchedule = $("scheduled-at").value;
      let scheduledIso = null;
      if (localSchedule) {
        scheduledIso = wallTimeInZoneToIso(localSchedule, activeTimeZone());
        if (new Date(scheduledIso).getTime() <= Date.now()) throw new Error(tr("Schedule time must be in the future."));
      }
      const client = selectedClient();
      const payload = editingDraftId
        ? await call("marketing-publisher", "PATCH", { action: "submit_draft", post_id: editingDraftId, title: $("title").value.trim(), content: $("content").value.trim(), content_type: $("content-type").value, campaign_id: $("campaign").value || null, account_ids: accountIds,
            media: composerMedia(), scheduled_at: scheduledIso })
        : await call("marketing-publisher", "POST", { client_id: client.id, campaign_id: $("campaign").value || null, title: $("title").value.trim(), content: $("content").value.trim(), content_type: $("content-type").value, account_ids: accountIds,
            media: composerMedia(), scheduled_at: scheduledIso });
      message("compose-msg", payload.message || "Post created.");
      editingDraftId = null; $("publish-button").textContent = tr("Add to publishing queue"); $("title").value = ""; $("content").value = ""; $("scheduled-at").value = ""; resetComposerMedia();
      document.querySelectorAll('input[name="account"]').forEach(input => input.checked = false);
      await loadPosts();
    } catch (error) { message("compose-msg", error.message, true); }
    finally { button.disabled = false; }
  });

  $("posts").addEventListener("click", async event => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    button.disabled = true;
    try {
      const action = button.dataset.action;
      await call("marketing-publisher", "PATCH", action === "retry"
        ? { action, publication_id: button.dataset.id }
        : { action, post_id: button.dataset.id,
            ...(action === "approve" ? { overrides_hash: posts.find(post => post.id === button.dataset.id)?.overrides_hash || undefined } : {}) });
      message("load-msg", action === "approve" ? "Approved. The publishing queue will process it shortly." : "Post updated.");
      await loadPosts();
    } catch (error) { message("load-msg", error.message, true); }
    finally { button.disabled = false; }
  });


  let pendingAiAccountProposal = null;
  let socialMediaAssets = [];

  function syncAiCrudAccountSelectors() {
    const cid = selectedClient()?.id;
    const list = accounts.filter(a => a.client_id === cid);
    if ($("ai-crud-account")) {
      $("ai-crud-account").innerHTML = list.length
        ? list.map(a => '<option value="' + esc(a.id) + '">' + esc(a.platform.toUpperCase() + " · " + (a.account_name || a.external_account_id)) + '</option>').join("")
        : '<option value="">No connected accounts</option>';
    }
    if ($("sm-account")) {
      $("sm-account").innerHTML = '<option value="">All client channels</option>' +
        list.map(a => '<option value="' + esc(a.id) + '">' + esc(a.platform.toUpperCase() + " · " + (a.account_name || a.external_account_id)) + '</option>').join("");
    }
  }

  async function loadSocialMedia() {
    const client = selectedClient();
    if (!client || !$("sm-list")) return;
    try {
      const data = await call("social-media-manager", "GET", null, "?client_id=" + encodeURIComponent(client.id));
      socialMediaAssets = data.media || [];
      $("sm-list").innerHTML = socialMediaAssets.length
        ? socialMediaAssets.map(item =>
            '<article class="account"><div><b>' + esc(item.title || "Untitled media") + '</b>' +
            '<small>' + esc((item.platform || "client").toUpperCase()) + ' · ' + esc(item.media_type || "image") + ' · ' + esc(item.status || "approved") + '</small>' +
            (item.caption ? '<small>' + esc(item.caption) + '</small>' : '') +
            (item.preview_url ? '<small><a href="' + esc(item.preview_url) + '" target="_blank" rel="noopener">Preview media ↗</a></small>' : '') +
            '</div><div class="row">' +
            (item.managed_by_social_manager
              ? '<button type="button" class="secondary" data-sm-ai-update="' + esc(item.id) + '">AI improve ✦</button><button type="button" class="danger" data-sm-delete="' + esc(item.id) + '">Delete</button>'
              : '<a class="secondary" href="/media-library.html">Manage in Media Library</a>') +
            '</div></article>'
          ).join("")
        : '<p class="empty">No media assets saved for this client yet.</p>';
    } catch (error) {
      $("sm-list").innerHTML = '<p class="msg error">' + esc(error.message) + '</p>';
    }
  }

  if ($("social-media-refresh")) $("social-media-refresh").addEventListener("click", () => loadSocialMedia());

  if ($("ai-crud-draft-form")) $("ai-crud-draft-form").addEventListener("submit", async event => {
    event.preventDefault();
    const client = selectedClient();
    if (!client) return message("ai-crud-draft-msg", "Select a client first.", true);
    const btn = $("ai-crud-draft-btn"); btn.disabled = true;
    message("ai-crud-draft-msg", "Creating personalized AI draft…");
    try {
      const res = await call("social-ai-crud", "POST", {
        action: "ai_create_draft",
        client_id: client.id,
        brief: $("ai-crud-brief").value.trim()
      });
      $("ai-crud-brief").value = "";
      message("ai-crud-draft-msg", res.message || "AI draft created and saved.");
      await loadPosts();
    } catch (error) {
      message("ai-crud-draft-msg", error.message, true);
    } finally { btn.disabled = false; }
  });

  if ($("ai-crud-account-form")) $("ai-crud-account-form").addEventListener("submit", async event => {
    event.preventDefault();
    const client = selectedClient();
    const accountId = $("ai-crud-account").value;
    if (!client || !accountId) return message("ai-crud-account-msg", "Select a connected account first.", true);
    const btn = $("ai-crud-account-propose"); btn.disabled = true;
    message("ai-crud-account-msg", "Generating approval-gated proposal…");
    try {
      const res = await call("social-ai-crud", "POST", {
        action: "ai_manage_account",
        client_id: client.id,
        account_id: accountId,
        instruction: $("ai-crud-account-instruction").value.trim(),
        confirmed: false
      });
      if (res.requires_approval && res.proposed_changes && Object.keys(res.proposed_changes).length) {
        pendingAiAccountProposal = { client_id: client.id, account_id: accountId, changes: res.proposed_changes };
        const box = $("ai-crud-account-proposal");
        box.hidden = false;
        box.innerHTML = '<div class="account"><div><b>Proposed changes (approval required)</b><small>' +
          esc(Object.entries(res.proposed_changes).map(([k, v]) => k + ": " + String(v ?? "")).join(" · ")) +
          '</small></div><div class="row"><button type="button" id="ai-crud-account-confirm">Confirm &amp; Apply</button><button type="button" id="ai-crud-account-cancel" class="secondary">Cancel</button></div></div>';
        message("ai-crud-account-msg", res.message || "Review and confirm to apply.");
      } else {
        pendingAiAccountProposal = null;
        $("ai-crud-account-proposal").hidden = true;
        message("ai-crud-account-msg", res.message || "No changes proposed.");
      }
    } catch (error) {
      message("ai-crud-account-msg", error.message, true);
    } finally { btn.disabled = false; }
  });

  if ($("ai-crud-account-proposal")) $("ai-crud-account-proposal").addEventListener("click", async event => {
    if (event.target.closest("#ai-crud-account-cancel")) {
      pendingAiAccountProposal = null;
      $("ai-crud-account-proposal").hidden = true;
      message("ai-crud-account-msg", "Proposal cancelled.");
      return;
    }
    const confirmBtn = event.target.closest("#ai-crud-account-confirm");
    if (!confirmBtn || !pendingAiAccountProposal) return;
    confirmBtn.disabled = true;
    try {
      const res = await call("social-ai-crud", "POST", {
        action: "ai_manage_account",
        client_id: pendingAiAccountProposal.client_id,
        account_id: pendingAiAccountProposal.account_id,
        changes: pendingAiAccountProposal.changes,
        confirmed: true
      });
      pendingAiAccountProposal = null;
      $("ai-crud-account-proposal").hidden = true;
      $("ai-crud-account-instruction").value = "";
      message("ai-crud-account-msg", res.message || "Account settings updated.");
      await loadWorkspace();
    } catch (error) {
      message("ai-crud-account-msg", error.message, true);
      confirmBtn.disabled = false;
    }
  });

  if ($("social-media-form")) $("social-media-form").addEventListener("submit", async event => {
    event.preventDefault();
    const client = selectedClient();
    if (!client) return message("sm-msg", "Select a client first.", true);
    const btn = $("sm-submit"); btn.disabled = true;
    message("sm-msg", "Saving media asset…");
    let uploadedPath = "";
    try {
      const fileInput = $("sm-file");
      const file = fileInput?.files?.[0];
      const payload = {
        client_id: client.id,
        social_account_id: $("sm-account").value || undefined,
        title: $("sm-title").value.trim(),
        alt_text: $("sm-alt").value.trim() || undefined,
        caption: $("sm-caption").value.trim() || undefined
      };
      if (file) {
        const allowedMimeTypes = new Set(["image/png", "image/jpeg", "image/webp", "video/mp4"]);
        if (!allowedMimeTypes.has(file.type)) throw new Error("Choose a PNG, JPG, WebP image or MP4 video.");
        if (!file.size || file.size > MAX_MEDIA_BYTES) throw new Error("File must be smaller than 100 MB.");
        if (!payload.title) throw new Error("Media title is required.");
        const extension = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/mp4": "mp4" }[file.type];
        const path = client.id + "/uploads/" + crypto.randomUUID() + "." + extension;
        const { error } = await db.storage.from("aivanta-creative-assets").upload(path, file, { cacheControl: "3600", contentType: file.type, upsert: false });
        if (error) throw error;
        uploadedPath = path;
        Object.assign(payload, { mime_type: file.type, size_bytes: file.size, storage_path: path });
      } else {
        payload.media_url = $("sm-url").value.trim();
        if (!/^https:\/\/\S+$/i.test(payload.media_url)) throw new Error("Choose a file or paste a link that starts with https://.");
      }
      const res = await call("social-media-manager", "POST", payload);
      uploadedPath = "";
      $("sm-title").value = ""; $("sm-url").value = ""; $("sm-alt").value = ""; $("sm-caption").value = "";
      if (fileInput) fileInput.value = "";
      message("sm-msg", res.message || "Media saved.");
      await loadSocialMedia();
    } catch (error) {
      if (uploadedPath) await db.storage.from("aivanta-creative-assets").remove([uploadedPath]).catch(() => {});
      message("sm-msg", error.message, true);
    } finally { btn.disabled = false; }
  });

  if ($("sm-list")) $("sm-list").addEventListener("click", async event => {
    const client = selectedClient(); if (!client) return;
    const aiBtn = event.target.closest("[data-sm-ai-update]");
    if (aiBtn) {
      aiBtn.disabled = true;
      message("sm-msg", "Updating media metadata with AI…");
      try {
        const res = await call("social-ai-crud", "POST", {
          action: "ai_update_media",
          client_id: client.id,
          asset_id: aiBtn.dataset.smAiUpdate,
          instruction: "Improve title, accessible alt text, and engaging caption in the client's brand voice."
        });
        message("sm-msg", res.message || "Media updated.");
        await loadSocialMedia();
      } catch (error) {
        message("sm-msg", error.message, true);
      } finally { aiBtn.disabled = false; }
      return;
    }
    const delBtn = event.target.closest("[data-sm-delete]");
    if (delBtn) {
      if (!confirm("Delete this media asset permanently?")) return;
      delBtn.disabled = true;
      try {
        await call("social-media-manager", "DELETE", { client_id: client.id, id: delBtn.dataset.smDelete });
        message("sm-msg", "Media deleted.");
        await loadSocialMedia();
      } catch (error) {
        message("sm-msg", error.message, true);
        delBtn.disabled = false;
      }
    }
  });

  boot().catch(error => { document.documentElement.classList.add("aivanta-auth-ready"); message("login-msg", error.message, true); });
})();
