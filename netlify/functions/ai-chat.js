"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authenticate, audit } = require("./_shared/aivanta");
const { requireFeatureAccess, reserveAiRequest, releaseUsage } = require("./_shared/usage-limits");
const { requestAiProviderWithCostGuard } = require("./_shared/ai-cost-guard");
const { normalizePostMedia } = require("./_shared/creative-media");
const { createSampleTrendsProvider } = require("./_shared/trends-provider");

const MODELS = [...new Set([process.env.GEMINI_MODEL, "gemini-3.1-flash-lite", "gemini-3.8-flash"].filter(Boolean))];

// Strict server-side allowlists (never trust model output)
const ALLOWED_ACTION_TYPES = new Set([
  "create_draft_post",
  "write_caption",
  "suggest_hashtags",
  "content_plan_week",
  "schedule_suggestion",
  "trend_ideas"
]);

const EXECUTABLE_ACTION_TYPES = new Set([
  "create_draft_post",
  "schedule_suggestion"
]);

const ALLOWED_PLATFORMS = new Set([
  "instagram", "facebook", "threads", "tiktok", "youtube", "telegram", "linkedin", "x"
]);

const ALLOWED_CATEGORIES = new Set([
  "educational", "tips", "product", "behind_the_scenes", "trend_commentary", "announcement"
]);

const ALLOWED_CONTENT_TYPES = new Set([
  "post", "story", "reel", "short", "video", "carousel", "article"
]);

const DEFAULT_AUTOPILOT = Object.freeze({
  enabled: false,
  max_posts_per_day: 1,
  allowed_networks: [],
  allowed_categories: [],
  quiet_hours_start: 22,
  quiet_hours_end: 8,
  timezone: "Asia/Tashkent",
  require_approval: true
});

// Simple per-instance sliding window rate limit (20 requests / 60s per user+workspace)
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 20;
const rateBuckets = new Map();

function checkRateLimit(key, now = Date.now()) {
  const list = (rateBuckets.get(key) || []).filter(ts => now - ts < RATE_WINDOW_MS);
  if (list.length >= RATE_MAX_REQUESTS) {
    rateBuckets.set(key, list);
    return false;
  }
  list.push(now);
  rateBuckets.set(key, list);
  return true;
}

function clean(value, max = 3000) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
}

function parseJson(raw) {
  const text = String(raw || "").trim().replace(/^\uFEFF/, "");
  const stripped = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
  try { return JSON.parse(stripped); } catch {}
  const start = stripped.indexOf("{"), end = stripped.lastIndexOf("}");
  if (start >= 0 && end > start) return JSON.parse(stripped.slice(start, end + 1));
  throw new Error("AI returned invalid JSON.");
}

// Resolve attachments from registered assets belonging to the selected client.
// The AI receives only a reference and metadata, never file contents or signed URLs.
async function normalizeAttachments(raw, clientId, dbRest) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 5) throw Object.assign(new Error("Invalid attachments."), { status: 400 });
  const out = [];
  for (const item of raw) {
    const id = item && typeof item === "object" && typeof item.asset_id === "string" ? item.asset_id.toLowerCase() : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
      throw Object.assign(new Error("Attachment must reference uploaded media."), { status: 400 });
    }
    const rows = await dbRest("brand_assets?id=eq." + encodeURIComponent(id) +
      "&client_id=eq." + encodeURIComponent(clientId) +
      "&select=id,client_id,title,status,storage_path,asset_type,metadata&limit=1");
    const asset = rows?.[0];
    const path = String(asset?.storage_path || "");
    if (!asset || asset.client_id !== clientId || !path.startsWith(clientId + "/") ||
        path.includes("..") || /[\\\u0000-\u001f?#]/.test(path)) {
      throw Object.assign(new Error("Attachment not found or access denied."), { status: 403 });
    }
    const mime = String(asset.metadata?.mime_type || "").toLowerCase();
    if (!["review", "approved"].includes(asset.status) ||
        !["image/png", "image/jpeg", "image/webp", "video/mp4"].includes(mime)) {
      throw Object.assign(new Error("Attachment is not available."), { status: 409 });
    }
    if (out.some(a => a.asset_id === asset.id)) continue;
    out.push({
      source: "creative_studio",
      asset_id: asset.id,
      type: mime === "video/mp4" ? "video" : "image",
      name: clean(asset.title || "media", 120),
      mime_type: mime,
      size_bytes: Number(asset.metadata?.size_bytes) || null,
      status: asset.status
    });
  }
  return out;
}

function normalizeAutopilot(row) {
  if (!row || typeof row !== "object") return { ...DEFAULT_AUTOPILOT };
  const maxPerDay = Math.max(1, Math.min(5, Number.parseInt(row.max_posts_per_day, 10) || 1));
  const qStart = Number.isInteger(Number(row.quiet_hours_start)) ? Math.max(0, Math.min(23, Number(row.quiet_hours_start))) : 22;
  const qEnd = Number.isInteger(Number(row.quiet_hours_end)) ? Math.max(0, Math.min(23, Number(row.quiet_hours_end))) : 8;
  const networks = Array.isArray(row.allowed_networks)
    ? [...new Set(row.allowed_networks.map(n => clean(n, 30).toLowerCase()).filter(n => ALLOWED_PLATFORMS.has(n)))]
    : [];
  const categories = Array.isArray(row.allowed_categories)
    ? [...new Set(row.allowed_categories.map(c => clean(c, 40).toLowerCase()).filter(c => ALLOWED_CATEGORIES.has(c)))]
    : [];
  return {
    enabled: row.enabled === true,
    max_posts_per_day: maxPerDay,
    allowed_networks: networks,
    allowed_categories: categories,
    quiet_hours_start: qStart,
    quiet_hours_end: qEnd,
    timezone: clean(row.timezone || "Asia/Tashkent", 60) || "Asia/Tashkent",
    require_approval: row.require_approval !== false
  };
}

function getLocalHourInTimezone(date, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      hour: "2-digit",
      hour12: false,
      timeZone: timeZone || "Asia/Tashkent"
    }).formatToParts(date);
    const hourPart = parts.find(p => p.type === "hour");
    const h = Number.parseInt(hourPart?.value ?? "0", 10);
    return Number.isFinite(h) ? h % 24 : date.getUTCHours();
  } catch {
    return (date.getUTCHours() + 5) % 24;
  }
}

function isWithinQuietHours(date, startHour, endHour, timeZone) {
  const hour = getLocalHourInTimezone(date, timeZone);
  if (startHour === endHour) return false;
  if (startHour > endHour) {
    // Overnight window, e.g., 22..08
    return hour >= startHour || hour < endHour;
  }
  return hour >= startHour && hour < endHour;
}

/**
 * Validates and sanitizes AI-produced actions against the strict allowlist.
 * Unknown or unsafe action types are dropped; never trusts raw model output.
 */
function sanitizeAiActions(rawActions) {
  if (!Array.isArray(rawActions)) return [];
  const sanitized = [];
  for (const raw of rawActions.slice(0, 8)) {
    if (!raw || typeof raw !== "object") continue;
    const type = clean(raw.type, 40).toLowerCase();
    if (!ALLOWED_ACTION_TYPES.has(type)) continue;

    const networks = Array.isArray(raw.networks)
      ? [...new Set(raw.networks.map(n => clean(n, 30).toLowerCase()).filter(n => ALLOWED_PLATFORMS.has(n)))]
      : [];
    const hashtags = Array.isArray(raw.hashtags)
      ? [...new Set(raw.hashtags.map(h => clean(h, 50)).filter(Boolean).map(h => (h.startsWith("#") ? h : "#" + h.replace(/^#+/, ""))))].slice(0, 15)
      : [];
    const category = ALLOWED_CATEGORIES.has(clean(raw.category, 40).toLowerCase())
      ? clean(raw.category, 40).toLowerCase()
      : "educational";
    const contentType = ALLOWED_CONTENT_TYPES.has(clean(raw.content_type, 24).toLowerCase())
      ? clean(raw.content_type, 24).toLowerCase()
      : "post";

    let scheduledAt = null;
    if (raw.scheduled_at) {
      const d = new Date(raw.scheduled_at);
      if (!Number.isNaN(d.getTime())) scheduledAt = d.toISOString();
    }

    const planItems = Array.isArray(raw.items)
      ? raw.items.slice(0, 7).map((it, idx) => ({
          day: clean(it?.day || `Day ${idx + 1}`, 40),
          title: clean(it?.title || "", 160),
          caption: clean(it?.caption || "", 1200),
          network: ALLOWED_PLATFORMS.has(clean(it?.network, 30).toLowerCase()) ? clean(it.network, 30).toLowerCase() : "instagram",
          time: clean(it?.time || "19:00", 20),
          category: ALLOWED_CATEGORIES.has(clean(it?.category, 40).toLowerCase()) ? clean(it.category, 40).toLowerCase() : category
        })).filter(it => it.title || it.caption)
      : [];

    sanitized.push({
      id: clean(raw.id || `act_${sanitized.length + 1}_${Date.now()}`, 64),
      type,
      title: clean(raw.title || "", 180),
      caption: clean(raw.caption || "", 4000),
      hashtags,
      networks,
      category,
      content_type: contentType,
      scheduled_at: scheduledAt,
      items: planItems,
      status: "pending_approval",
      executable: EXECUTABLE_ACTION_TYPES.has(type)
    });
  }
  return sanitized;
}

/**
 * Fail-closed autopilot eligibility check.
 * Returns { allowed: true } ONLY when every single safety rule passes.
 */
function evaluateAutopilotPolicy({ autopilot, client, role, platforms, category, scheduledAt, todayCount }) {
  if (!autopilot || autopilot.enabled !== true) {
    return { allowed: false, code: "AUTOPILOT_DISABLED", reason: "Autopilot is OFF. Posts are saved as drafts requiring approval." };
  }
  if (client?.approval_required && !["owner", "admin"].includes(role)) {
    return { allowed: false, code: "APPROVAL_REQUIRED_BY_WORKSPACE", reason: "Workspace requires owner/admin approval before scheduling." };
  }
  if (!["owner", "admin", "editor"].includes(role)) {
    return { allowed: false, code: "INSUFFICIENT_ROLE", reason: "Your role does not permit scheduling posts." };
  }
  if (!category || !autopilot.allowed_categories.includes(category)) {
    return { allowed: false, code: "AUTOPILOT_CATEGORY_NOT_ALLOWED", reason: "This content category is not allowed for autopilot." };
  }
  if (!Array.isArray(platforms) || platforms.length === 0) {
    return { allowed: false, code: "AUTOPILOT_NETWORK_NOT_ALLOWED", reason: "At least one allowed network is required." };
  }
  for (const p of platforms) {
    if (!autopilot.allowed_networks.includes(p)) {
      return { allowed: false, code: "AUTOPILOT_NETWORK_NOT_ALLOWED", reason: `Network "${p}" is not enabled in autopilot settings.` };
    }
  }
  if (!(scheduledAt instanceof Date) || Number.isNaN(scheduledAt.getTime())) {
    return { allowed: false, code: "AUTOPILOT_SCHEDULE_REQUIRED", reason: "Autopilot requires a valid scheduled_at timestamp." };
  }
  if (isWithinQuietHours(scheduledAt, autopilot.quiet_hours_start, autopilot.quiet_hours_end, autopilot.timezone)) {
    return { allowed: false, code: "AUTOPILOT_QUIET_HOURS", reason: "Scheduled time falls within workspace quiet hours." };
  }
  if (Number(todayCount || 0) >= autopilot.max_posts_per_day) {
    return { allowed: false, code: "AUTOPILOT_LIMIT_REACHED", reason: `Daily autopilot limit (${autopilot.max_posts_per_day}/day) reached.` };
  }
  return { allowed: true };
}

function isMissingRelationError(err) {
  const msg = String(err?.message || "");
  return err?.status === 404 || /relation .* does not exist|Could not find the table/i.test(msg);
}

/**
 * Deterministic zero-cost mock AI provider for tests or when explicitly enabled via env.
 */
function createMockAiProvider() {
  return {
    name: "mock",
    async generate({ message, locale = "uz", clientName = "Brand", trends = [] }) {
      const lower = String(message || "").toLowerCase();
      const lang = ["uz", "en", "ru"].includes(locale) ? locale : "uz";
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      tomorrow.setUTCHours(14, 0, 0, 0); // 19:00 Asia/Tashkent

      if (/trend|тренд/.test(lower)) {
        const top = trends.slice(0, 3);
        const reply = {
          uz: `${clientName} uchun dolzarb trend g‘oyalari (namuna manba). Istalgan birini tanlab post qoralamasini yarating:`,
          en: `Current trend ideas for ${clientName} (sample source). Pick any idea to turn it into a draft post:`,
          ru: `Актуальные идеи трендов для ${clientName} (примеры). Выберите любую, чтобы создать черновик:`
        }[lang];
        return {
          reply,
          actions: [
            {
              type: "trend_ideas",
              title: { uz: "Hafta trendlari (Namuna)", en: "Weekly trends (Sample)", ru: "Тренды недели (Пример)" }[lang],
              caption: top.map((t, i) => `${i + 1}. ${t.title} — ${t.summary}`).join("\n"),
              networks: ["instagram", "tiktok", "telegram"],
              category: "trend_commentary",
              hashtags: ["#trend", "#reels", "#aivanta"]
            },
            {
              type: "create_draft_post",
              title: top[0]?.title || "Trend post",
              caption: top[0]?.summary || "Trend post draft",
              networks: ["instagram", "telegram"],
              category: "trend_commentary",
              hashtags: top[0]?.hashtags || ["#trend"]
            }
          ]
        };
      }

      if (/hafta|week|недел|reja|plan|план|5 ta/.test(lower)) {
        const reply = {
          uz: `${clientName} uchun 5 ta postdan iborat haftalik kontent rejasi tayyorlandi. Har birini tasdiqlab qoralama sifatida saqlashingiz mumkin.`,
          en: `Here is a 5-post weekly content plan for ${clientName}. Approve to save drafts or edit before scheduling.`,
          ru: `Готов недельный контент-план из 5 постов для ${clientName}. Одобрите, чтобы сохранить черновики.`
        }[lang];
        return {
          reply,
          actions: [
            {
              type: "content_plan_week",
              title: { uz: "Haftalik 5 ta post rejasi", en: "Weekly 5-post content plan", ru: "Недельный план: 5 постов" }[lang],
              caption: reply,
              networks: ["instagram", "telegram"],
              category: "educational",
              items: [
                { day: "Mon", title: "3 ta foydali maslahat", caption: "Auditoriya uchun qisqa amaliy maslahatlar", network: "instagram", time: "19:00", category: "educational" },
                { day: "Tue", title: "Ish jarayonidan kadr", caption: "Jamoamiz qanday ishlashini ko‘rsatamiz", network: "telegram", time: "18:00", category: "behind_the_scenes" },
                { day: "Wed", title: "Oldin va Keyin natija", caption: "Mijozimiz erishgan aniq natija", network: "instagram", time: "19:00", category: "product" },
                { day: "Thu", title: "Tezkor so‘rovnoma", caption: "Siz qaysi usulni tanlaysiz?", network: "telegram", time: "17:00", category: "trend_commentary" },
                { day: "Fri", title: "Haftalik chek-list", caption: "Saqlab qo‘yish uchun 5 bandli qo‘llanma", network: "instagram", time: "19:00", category: "tips" }
              ]
            },
            {
              type: "create_draft_post",
              title: { uz: "1-kun: 3 ta foydali maslahat", en: "Day 1: 3 practical tips", ru: "День 1: 3 полезных совета" }[lang],
              caption: { uz: "Har kuni vaqtingizni tejaydigan 3 ta oddiy qoida. Saqlab qo‘ying!", en: "3 simple rules that save time every day. Save this post!", ru: "3 простых правила, которые экономят время каждый день. Сохраняйте!" }[lang],
              networks: ["instagram", "telegram"],
              category: "educational",
              hashtags: ["#maslahat", "#kontent", "#aivanta"]
            }
          ]
        };
      }

      if (/ertaga|tomorrow|завтра|19:00|joyla|schedule|запланир/.test(lower)) {
        const reply = {
          uz: "Ertaga 19:00 (Toshkent vaqti) uchun post rejasini tayyorladim. Avtopilot o‘chirilgan bo‘lsa, post qoralama sifatida saqlanadi.",
          en: "I prepared a post scheduled for tomorrow at 19:00 (Tashkent time). When autopilot is OFF, it will be saved as a draft for your approval.",
          ru: "Подготовил пост на завтра в 19:00 (Ташкент). Если автопилот выключен, пост сохранится как черновик."
        }[lang];
        return {
          reply,
          actions: [
            {
              type: "schedule_suggestion",
              title: { uz: "Ertaga 19:00 posti", en: "Tomorrow 19:00 post", ru: "Пост на завтра 19:00" }[lang],
              caption: { uz: "Yangi haftani aniq reja bilan boshlang — jamoamiz siz uchun eng yaxshi yechimni tayyorladi.", en: "Start tomorrow with a clear plan — our team prepared our best tip for you.", ru: "Начните завтрашний день с чёткого плана — делимся лучшим решением." }[lang],
              networks: ["instagram", "telegram"],
              category: "educational",
              scheduled_at: tomorrow.toISOString(),
              hashtags: ["#aivanta", "#reja"]
            }
          ]
        };
      }

      // Default: caption + hashtags + draft post
      const reply = {
        uz: `${clientName} uchun post tavsifi va xeshteglar tayyorlandi. Quyidagi kartadan tasdiqlashingiz yoki tahrirlashingiz mumkin.`,
        en: `I drafted a caption and hashtags for ${clientName}. Review, edit, or approve the card below.`,
        ru: `Подготовил описание и хэштеги для ${clientName}. Вы можете отредактировать или одобрить карточку ниже.`
      }[lang];
      return {
        reply,
        actions: [
          {
            type: "create_draft_post",
            title: clean(message, 80) || "Yangi post",
            caption: {
              uz: `${clean(message, 180)} — auditoriyangiz uchun aniq, sodda va qiziqarli post matni. Izohlarda fikringizni yozing!`,
              en: `${clean(message, 180)} — a clear, engaging post tailored for your audience. Share your thoughts below!`,
              ru: `${clean(message, 180)} — понятный и вовлекающий пост для вашей аудитории. Делитесь мнением в комментариях!`
            }[lang],
            networks: ["instagram", "telegram"],
            category: "product",
            hashtags: ["#aivanta", "#marketing", "#smm"]
          },
          {
            type: "suggest_hashtags",
            title: { uz: "Tavsiya etilgan xeshteglar", en: "Suggested hashtags", ru: "Рекомендуемые хэштеги" }[lang],
            caption: "#aivanta #marketing #smm #brend #kontent",
            hashtags: ["#aivanta", "#marketing", "#smm", "#brend", "#kontent"],
            networks: ["instagram", "telegram"],
            category: "tips"
          }
        ]
      };
    }
  };
}

function createGeminiAiProvider() {
  return {
    name: "gemini",
    async generate({ workspaceId, userId, client, message, locale, trends, attachments }) {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        const err = new Error("AI is temporarily unavailable. Please try again later.");
        err.statusCode = 503;
        throw err;
      }
      const prompt = [
        "You are AIVANTA AI, a friendly, practical social media manager for non-technical business owners.",
        `Reply language: ${locale || "uz"}. Use simple, clear language.`,
        `Brand context: ${JSON.stringify({ name: client.name, profile: client.brand_profile || {} })}`,
        `Attachments: ${JSON.stringify(attachments || [])}`,
        "Attachments contain metadata only. Do not claim to have seen visual details that are not in the metadata or user message.",
        `Sample trends available: ${JSON.stringify((trends || []).slice(0, 3).map(t => ({ title: t.title, category: t.category })))}`,
        `User request: ${message}`,
        "Return strict JSON only with shape: { reply: string, actions: Array<{ type: 'create_draft_post'|'write_caption'|'suggest_hashtags'|'content_plan_week'|'schedule_suggestion'|'trend_ideas', title: string, caption: string, hashtags?: string[], networks?: string[], category?: string, scheduled_at?: string, items?: Array<{day,title,caption,network,time,category}> }> }.",
        "Never claim a post has already been published. All actions require user approval or autopilot policy checks."
      ].join("\n\n");

      const aiRequestKey = `ai-chat:${workspaceId}:${client.id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
      await reserveAiRequest(workspaceId, aiRequestKey, { route: "ai-chat", client_id: client.id });
      let lastError = null;
      let providerDispatched = false;
      for (const model of MODELS) {
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
          const guarded = await requestAiProviderWithCostGuard({
            workspaceId,
            provider: "gemini",
            model,
            prompt,
            maxOutputTokens: 1200,
            request: async (outputLimit) => {
              providerDispatched = true;
              return fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  contents: [{ role: "user", parts: [{ text: prompt }] }],
                  generationConfig: {
                    temperature: 0.5,
                    responseMimeType: "application/json",
                    maxOutputTokens: outputLimit
                  }
                })
              });
            }
          });
          if (!guarded?.response?.ok) {
            const status = Number(guarded?.response?.status || 502);
            const err = new Error(guarded?.payload?.error?.message || `Gemini failed (${status})`);
            err.status = status;
            throw err;
          }
          const rawText = (guarded?.payload?.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
          return parseJson(rawText);
        } catch (err) {
          lastError = err;
          if (["COST_BUDGET_EXCEEDED", "BUDGET_NOT_CONFIGURED", "AI_COST_RATES_NOT_CONFIGURED", "COST_RESERVATION_DUPLICATE", "AI_COST_OUTCOME_UNCERTAIN", "AI_COST_STATE_UPDATE_FAILED"].includes(err?.code)) {
            if (!providerDispatched) await releaseUsage(workspaceId, "monthly_ai_requests", aiRequestKey).catch(() => {});
            throw err;
          }
        }
      }
      if (!providerDispatched) await releaseUsage(workspaceId, "monthly_ai_requests", aiRequestKey).catch(() => {});
      throw lastError || new Error("AI provider request failed.");
    }
  };
}

function createHandler(deps = {}) {
  const trendsProvider = deps.trendsProvider || createSampleTrendsProvider();
  const getAiProvider = () => {
    if (deps.aiProvider) return deps.aiProvider;
    if (process.env.AIVANTA_AI_CHAT_MOCK === "1") return createMockAiProvider();
    return createGeminiAiProvider();
  };
  const dbRest = deps.rest || rest;
  const dbAuth = deps.authenticate || authenticate;
  const dbAudit = deps.audit || audit;
  const checkFeature = deps.requireFeatureAccess || requireFeatureAccess;
  const normMedia = deps.normalizePostMedia || normalizePostMedia;

  async function getClientAccess(clientId, userId) {
    const rows = await dbRest(
      "workspace_clients?id=eq." + encodeURIComponent(clientId) +
      "&select=id,workspace_id,name,brand_profile,approval_required,status&limit=1"
    );
    const client = rows?.[0];
    if (!client || client.status !== "active") return null;
    const members = await dbRest(
      "workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
      "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1"
    );
    const role = members?.[0]?.role;
    if (!role) return null;
    return { client, role };
  }

  async function loadAutopilot(workspaceId, clientId) {
    try {
      const rows = await dbRest(
        "ai_autopilot_settings?workspace_id=eq." + encodeURIComponent(workspaceId) +
        "&client_id=eq." + encodeURIComponent(clientId) + "&limit=1"
      );
      return { settings: normalizeAutopilot(rows?.[0]), migration_pending: false };
    } catch (err) {
      if (isMissingRelationError(err)) {
        return { settings: { ...DEFAULT_AUTOPILOT }, migration_pending: true };
      }
      throw err;
    }
  }

  async function countAutopilotPostsForDate(clientId, isoDate) {
    const dayStart = new Date(isoDate);
    dayStart.setUTCHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    const rows = await dbRest(
      "marketing_posts?client_id=eq." + encodeURIComponent(clientId) +
      "&created_at=gte." + encodeURIComponent(dayStart.toISOString()) +
      "&created_at=lt." + encodeURIComponent(dayEnd.toISOString()) +
      "&select=id,status"
    );
    return Array.isArray(rows) ? rows.filter(r => ["scheduled", "approved", "published", "queued"].includes(r.status)).length : 0;
  }

  return async event => {
    if (event.httpMethod === "OPTIONS") return json(204, {});
    const auth = await dbAuth(event);
    if (auth.error) return auth.error;

    // GET: load chat history, autopilot settings, trends, connected accounts
    if (event.httpMethod === "GET") {
      const params = event.queryStringParameters || {};
      const clientId = clean(params.client_id, 80);
      const locale = clean(params.locale || "uz", 8).toLowerCase();
      if (!clientId) return json(400, { error: "client_id is required." });

      const access = await getClientAccess(clientId, auth.user.id);
      if (!access) return json(404, { error: "Client not found or access denied." });

      const [autopilotRes, trends, accounts] = await Promise.all([
        loadAutopilot(access.client.workspace_id, access.client.id),
        trendsProvider.getTrends({ locale, limit: 5 }),
        dbRest("social_accounts?client_id=eq." + encodeURIComponent(access.client.id) + "&status=neq.disconnected&select=id,platform,account_name,status").catch(() => [])
      ]);

      let messages = [];
      let historyMigrationPending = autopilotRes.migration_pending;
      try {
        const rows = await dbRest(
          "ai_chat_messages?workspace_id=eq." + encodeURIComponent(access.client.workspace_id) +
          "&client_id=eq." + encodeURIComponent(access.client.id) +
          "&order=created_at.asc&limit=50"
        );
        messages = Array.isArray(rows) ? rows : [];
      } catch (err) {
        if (isMissingRelationError(err)) historyMigrationPending = true;
        else throw err;
      }

      return json(200, {
        client: { id: access.client.id, name: access.client.name, approval_required: Boolean(access.client.approval_required) },
        role: access.role,
        can_write: ["owner", "admin", "editor"].includes(access.role),
        can_manage_autopilot: ["owner", "admin"].includes(access.role),
        autopilot: autopilotRes.settings,
        migration_pending: historyMigrationPending,
        messages,
        trends,
        connected_accounts: Array.isArray(accounts) ? accounts : []
      });
    }

    let body;
    try { body = JSON.parse(event.body || "{}"); }
    catch { return json(400, { error: "Request body must be valid JSON." }); }

    const clientId = clean(body.client_id, 80);
    if (!clientId) return json(400, { error: "client_id is required." });

    const access = await getClientAccess(clientId, auth.user.id);
    if (!access) return json(404, { error: "Client not found or access denied." });

    // PATCH: update workspace autopilot settings (owner/admin only)
    if (event.httpMethod === "PATCH") {
      if (!["owner", "admin"].includes(access.role)) {
        return json(403, { error: "Only workspace owners or admins can change autopilot settings.", code: "AUTOPILOT_ADMIN_REQUIRED" });
      }
      const nextSettings = normalizeAutopilot(body.autopilot || body);
      try {
        const existing = await dbRest(
          "ai_autopilot_settings?workspace_id=eq." + encodeURIComponent(access.client.workspace_id) +
          "&client_id=eq." + encodeURIComponent(access.client.id) + "&select=id&limit=1"
        );
        if (existing?.[0]?.id) {
          await dbRest("ai_autopilot_settings?id=eq." + encodeURIComponent(existing[0].id), {
            method: "PATCH",
            body: JSON.stringify({ ...nextSettings, updated_by: auth.user.id, updated_at: new Date().toISOString() })
          });
        } else {
          await dbRest("ai_autopilot_settings", {
            method: "POST",
            body: JSON.stringify({
              workspace_id: access.client.workspace_id,
              client_id: access.client.id,
              ...nextSettings,
              updated_by: auth.user.id
            })
          });
        }
      } catch (err) {
        if (isMissingRelationError(err)) {
          return json(503, { error: "Autopilot settings are temporarily unavailable. Please try again later.", code: "MIGRATION_PENDING" });
        }
        throw err;
      }
      await dbAudit(auth.user.id, "ai_chat.autopilot.updated", "ai_autopilot_settings", access.client.id, {
        workspace_id: access.client.workspace_id,
        enabled: nextSettings.enabled,
        max_posts_per_day: nextSettings.max_posts_per_day,
        allowed_networks: nextSettings.allowed_networks
      });
      return json(200, { autopilot: nextSettings });
    }

    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });

    const action = clean(body.action || "chat", 40).toLowerCase();

    // POST action=trends
    if (action === "trends") {
      const locale = clean(body.locale || "uz", 8).toLowerCase();
      const trends = await trendsProvider.getTrends({ locale, limit: 5 });
      return json(200, { trends });
    }

    // Write actions require owner/admin/editor
    if (!["owner", "admin", "editor"].includes(access.role)) {
      return json(403, { error: "Viewers cannot run AI chat commands or create posts.", code: "INSUFFICIENT_ROLE" });
    }

    // Rate limit
    const rateKey = `${auth.user.id}:${access.client.workspace_id}`;
    if (!checkRateLimit(rateKey)) {
      return json(429, { error: "Too many AI chat requests. Please wait a minute and try again.", code: "RATE_LIMITED" });
    }

    // POST action=chat
    if (action === "chat") {
      const message = clean(body.message, 4000);
      if (!message) return json(400, { error: "Message is required." });
      const locale = ["uz", "en", "ru"].includes(clean(body.locale, 8).toLowerCase()) ? clean(body.locale, 8).toLowerCase() : "uz";
      let attachments;
      try {
        attachments = await normalizeAttachments(body.attachments, access.client.id, dbRest);
      } catch (err) {
        const status = err.status >= 400 && err.status < 500 ? err.status : 502;
        return json(status, { error: status < 500 ? err.message : "Could not verify attachments." });
      }
      const trends = await trendsProvider.getTrends({ locale, limit: 5 });
      const autopilotRes = await loadAutopilot(access.client.workspace_id, access.client.id);

      const aiProvider = getAiProvider();
      let rawAi;
      try {
        rawAi = await aiProvider.generate({
          workspaceId: access.client.workspace_id,
          userId: auth.user.id,
          client: access.client,
          clientName: access.client.name,
          message,
          locale,
          trends: trends.items,
          attachments
        });
      } catch (err) {
        const status = err?.statusCode || err?.status || (["COST_BUDGET_EXCEEDED", "PLAN_LIMIT_REACHED"].includes(err?.code) ? 402 : 502);
        return json(status, { error: err?.message || "AI generation failed.", code: err?.code || "AI_ERROR", ...(err?.upgrade ? { upgrade: err.upgrade } : {}) });
      }

      const reply = clean(rawAi?.reply || "", 4000) || { uz: "Tayyor.", en: "Done.", ru: "Готово." }[locale];
      const actions = sanitizeAiActions(rawAi?.actions);
      if (attachments.length) {
        const media = attachments.map(a => ({
          source: "creative_studio", asset_id: a.asset_id, type: a.type,
          mime_type: a.mime_type, title: a.name, asset_status: a.status
        }));
        for (const generated of actions) {
          generated.media = media;
          if (media.length === 1 && media[0].type === "video") generated.content_type = "video";
        }
      }

      // Persist messages if table exists (fail gracefully if migration not yet applied)
      try {
        await dbRest("ai_chat_messages", {
          method: "POST",
          body: JSON.stringify([
            {
              workspace_id: access.client.workspace_id,
              client_id: access.client.id,
              user_id: auth.user.id,
              role: "user",
              mode: "assistant",
              content: message,
              attachments,
              actions: []
            },
            {
              workspace_id: access.client.workspace_id,
              client_id: access.client.id,
              user_id: auth.user.id,
              role: "assistant",
              mode: "assistant",
              content: reply,
              attachments: [],
              actions
            }
          ])
        });
      } catch (err) {
        if (!isMissingRelationError(err)) throw err;
      }

      return json(200, {
        reply,
        actions,
        provider: aiProvider.name,
        autopilot: autopilotRes.settings,
        trends_is_sample: Boolean(trends.is_sample)
      });
    }

    // POST action=execute_action (Approve an AI action card -> draft or autopilot-guarded schedule)
    if (action === "execute_action") {
      const payload = body.action_payload && typeof body.action_payload === "object" ? body.action_payload : {};
      const actionType = clean(payload.type, 40).toLowerCase();
      if (!EXECUTABLE_ACTION_TYPES.has(actionType)) {
        return json(400, {
          error: "Action type is not allowed for execution.",
          code: "ACTION_NOT_ALLOWED",
          allowed: [...EXECUTABLE_ACTION_TYPES]
        });
      }

      const title = clean(payload.title || "AI Draft Post", 180);
      const caption = clean(payload.caption, 10000);
      if (!caption) return json(400, { error: "Post caption is required." });

      const hashtags = Array.isArray(payload.hashtags)
        ? payload.hashtags.map(h => clean(h, 50)).filter(Boolean).slice(0, 15)
        : [];
      const fullContent = hashtags.length && !caption.includes(hashtags[0])
        ? `${caption}\n\n${hashtags.join(" ")}`
        : caption;
      const contentType = ALLOWED_CONTENT_TYPES.has(clean(payload.content_type, 24).toLowerCase())
        ? clean(payload.content_type, 24).toLowerCase()
        : "post";
      const category = ALLOWED_CATEGORIES.has(clean(payload.category, 40).toLowerCase())
        ? clean(payload.category, 40).toLowerCase()
        : "educational";
      const executionMode = clean(body.execution_mode || "approval_draft", 30).toLowerCase();
      let media = [];
      if (payload.media !== undefined && !Array.isArray(payload.media)) return json(400, { error: "Invalid media." });
      if (Array.isArray(payload.media) && payload.media.length) {
        if (payload.media.length > 10 || payload.media.some(item => !item || typeof item !== "object" ||
            item.source !== "creative_studio" || typeof item.asset_id !== "string")) {
          return json(400, { error: "Media must reference uploaded assets." });
        }
        try {
          media = await normMedia(access.client.id, payload.media);
        } catch (err) {
          const status = err.status >= 400 && err.status < 500 ? err.status : 502;
          return json(status, { error: status < 500 ? err.message : "Could not verify media." });
        }
      }

      const autopilotRes = await loadAutopilot(access.client.workspace_id, access.client.id);
      const autopilot = autopilotRes.settings;

      // Default / Autopilot OFF -> ALWAYS create a draft requiring user approval (never publish)
      if (executionMode !== "autopilot") {
        const postRows = await dbRest("marketing_posts", {
          method: "POST",
          body: JSON.stringify({
            client_id: access.client.id,
            title,
            content: fullContent,
            media,
            platform_variants: {},
            content_type: contentType,
            status: "draft",
            approval_status: "pending",
            created_by: auth.user.id
          })
        });
        const post = postRows?.[0];
        await dbAudit(auth.user.id, "ai_chat.draft.created", "marketing_post", post?.id || access.client.id, {
          client_id: access.client.id,
          action_type: actionType,
          autopilot_enabled: autopilot.enabled
        });
        return json(201, {
          post,
          mode: "draft",
          requires_approval: true,
          message: "Draft created and saved for your approval."
        });
      }

      // Autopilot scheduling path (fail-closed)
      const requestedAccountIds = Array.isArray(payload.social_account_ids)
        ? payload.social_account_ids.map(id => clean(id, 80)).filter(Boolean)
        : [];
      const scheduledAt = payload.scheduled_at ? new Date(payload.scheduled_at) : null;

      let accounts = [];
      if (requestedAccountIds.length) {
        const allClientAccounts = await dbRest(
          "social_accounts?client_id=eq." + encodeURIComponent(access.client.id) + "&status=neq.disconnected&select=id,platform,status"
        );
        const byId = new Map((allClientAccounts || []).map(a => [String(a.id), a]));
        for (const id of requestedAccountIds) {
          const found = byId.get(id);
          if (!found) {
            return json(403, { error: "Selected social account does not belong to this workspace client.", code: "CROSS_WORKSPACE_ACCOUNT" });
          }
          accounts.push(found);
        }
      }

      const targetPlatforms = accounts.length
        ? [...new Set(accounts.map(a => String(a.platform || "").toLowerCase()))]
        : (Array.isArray(payload.networks) ? payload.networks.map(n => clean(n, 30).toLowerCase()).filter(n => ALLOWED_PLATFORMS.has(n)) : []);

      const todayCount = scheduledAt && !Number.isNaN(scheduledAt.getTime())
        ? await countAutopilotPostsForDate(access.client.id, scheduledAt.toISOString())
        : 0;

      const policy = evaluateAutopilotPolicy({
        autopilot,
        client: access.client,
        role: access.role,
        platforms: targetPlatforms,
        category,
        scheduledAt,
        todayCount
      });

      if (!policy.allowed) {
        return json(403, {
          error: policy.reason,
          code: policy.code,
          autopilot_blocked: true
        });
      }

      await checkFeature(access.client.workspace_id, "social_publishing");

      const postRows = await dbRest("marketing_posts", {
        method: "POST",
        body: JSON.stringify({
          client_id: access.client.id,
          title,
          content: fullContent,
          media,
          platform_variants: {},
          content_type: contentType,
          status: "scheduled",
          approval_status: "not_required",
          created_by: auth.user.id
        })
      });
      const post = postRows?.[0];

      let publications = [];
      if (accounts.length && post?.id) {
        const pubRows = accounts.map(acc => ({
          client_id: access.client.id,
          post_id: post.id,
          social_account_id: acc.id,
          platform: acc.platform,
          scheduled_at: scheduledAt.toISOString(),
          status: "queued",
          idempotency_key: `${post.id}:${acc.id}`,
          created_by: auth.user.id
        }));
        publications = await dbRest("marketing_publications", {
          method: "POST",
          body: JSON.stringify(pubRows)
        });
      }

      await dbAudit(auth.user.id, "ai_chat.autopilot.scheduled", "marketing_post", post?.id || access.client.id, {
        client_id: access.client.id,
        category,
        platforms: targetPlatforms,
        scheduled_at: scheduledAt.toISOString()
      });

      return json(201, {
        post,
        publications,
        mode: "autopilot_scheduled",
        requires_approval: false,
        message: "Post scheduled within autopilot limits."
      });
    }

    return json(400, { error: "Unsupported action." });
  };
}

exports.handler = withRuntimeGuard(createHandler());
exports.createHandler = createHandler;
exports._internals = {
  ALLOWED_ACTION_TYPES,
  EXECUTABLE_ACTION_TYPES,
  ALLOWED_PLATFORMS,
  ALLOWED_CATEGORIES,
  DEFAULT_AUTOPILOT,
  sanitizeAiActions,
  evaluateAutopilotPolicy,
  isWithinQuietHours,
  normalizeAutopilot,
  createMockAiProvider,
  checkRateLimit,
  resetRateLimits: () => rateBuckets.clear()
};
