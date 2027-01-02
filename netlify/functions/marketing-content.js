const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { reserveUsage, reserveAiRequest, releaseUsage } = require("./_shared/usage-limits");
const { requestAiProviderWithCostGuard } = require("./_shared/ai-cost-guard");
"use strict";

const { json, rest, authenticate, audit } = require("./_shared/aivanta");
const MODELS = [...new Set([process.env.GEMINI_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite"].filter(Boolean))];
const CONTENT_TYPES = new Set(["post", "story", "reel", "short", "video", "carousel", "article"]);
const PLATFORMS = new Set(["instagram", "facebook", "threads", "tiktok", "youtube", "telegram", "linkedin", "x"]);

async function getClient(clientId, userId) {
  const rows = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) +
    "&select=id,workspace_id,name,brand_profile,status&limit=1");
  const client = rows?.[0];
  if (!client || client.status !== "active") return null;
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  const role = members?.[0]?.role;
  if (!["owner", "admin", "editor"].includes(role)) return null;
  return client;
}

function parseJson(raw) {
  const text = String(raw || "").trim().replace(/^\uFEFF/, "");
  const clean = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
  try { return JSON.parse(clean); } catch {}
  const start = clean.indexOf("{"), end = clean.lastIndexOf("}");
  if (start >= 0 && end > start) return JSON.parse(clean.slice(start, end + 1));
  throw new Error("AI returned invalid JSON.");
}

function clean(value, max = 3000) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
}

const TONES = {
  professional: "professional and clear", friendly: "friendly and warm", bold: "bold, sales-oriented",
  educational: "educational, explains simply", luxury: "minimal and premium"
};
const OBJECTIVES = {
  sell: "sell a product or service", announce: "share news", teach: "give useful advice",
  engage: "start a conversation with followers"
};

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  const auth = await authenticate(event);
  if (auth.error) return auth.error;
  const user = auth.user;
  let body;
  try { body = event.body ? JSON.parse(event.body) : {}; }
  catch { return json(400, { error: "Request body must be valid JSON." }); }

  try {
    if (!process.env.GEMINI_API_KEY) return json(503, { error: "AI is temporarily unavailable. Please try again later." });
    const clientId = clean(body.client_id, 80);
    const client = await getClient(clientId, user.id);
    if (!client) return json(404, { error: "Client not found or you do not have editor access." });
    const contentType = clean(body.content_type || "post", 20);
    if (!CONTENT_TYPES.has(contentType)) return json(400, { error: "Unsupported content type." });
    if (contentType === "story") {
      await reserveUsage(client.workspace_id, "monthly_stories", 1, "story:" + require("node:crypto").randomUUID());
    }

    const topic = clean(body.topic, 800);
    const language = { uz: "Uzbek (Latin script)", ru: "Russian", en: "English" }[clean(body.language, 5).toLowerCase()] || "";
    const tone = TONES[clean(body.tone, 30).toLowerCase()] || "";
    const objective = OBJECTIVES[clean(body.objective, 30).toLowerCase()] || "";
    const accountIds = Array.isArray(body.account_ids) ? [...new Set(body.account_ids.map(x => clean(x, 80)))].slice(0, 10) : [];
    let platforms = [];
    if (accountIds.length) {
      const accounts = await rest("social_accounts?id=in.(" + accountIds.map(encodeURIComponent).join(",") +
        ")&client_id=eq." + encodeURIComponent(clientId) + "&status=eq.connected&select=id,platform");
      if ((accounts || []).length !== accountIds.length) return json(400, { error: "One or more selected accounts are not connected to this client." });
      platforms = [...new Set(accounts.map(x => x.platform).filter(x => PLATFORMS.has(x)))];
    }

    // A network can be chosen before its account is connected.
    if (!platforms.length && Array.isArray(body.target_platforms)) {
      platforms = [...new Set(body.target_platforms.map(x => clean(x, 30).toLowerCase()).filter(x => PLATFORMS.has(x)))];
    }

    let campaign = null;
    const campaignId = clean(body.campaign_id, 80);
    if (campaignId) {
      const rows = await rest("marketing_campaigns?id=eq." + encodeURIComponent(campaignId) +
        "&client_id=eq." + encodeURIComponent(clientId) + "&select=id,name,objective,brief,start_at,end_at,status&limit=1");
      campaign = rows?.[0] || null;
      if (!campaign) return json(400, { error: "Selected campaign does not belong to this client." });
    }

    let strategy = null;
    try {
      const rows = await rest("marketing_strategies?client_id=eq." + encodeURIComponent(clientId) +
        "&select=version,strategy&order=version.desc&limit=1");
      strategy = rows?.[0]?.strategy || null;
    } catch (error) {
      console.warn("Marketing AI draft: saved strategy unavailable:", error.message);
    }

    let calendarItem = null;
    if (body.calendar_day !== undefined && body.calendar_day !== null && body.calendar_day !== "") {
      const day = Number(body.calendar_day);
      if (!Number.isInteger(day) || day < 1 || day > 30) return json(400, { error: "Calendar day must be between 1 and 30." });
      calendarItem = strategy?.calendar_30_days?.find(item => Number(item.day) === day) || null;
      if (!calendarItem) return json(400, { error: "No saved strategy calendar entry exists for that day. Generate a 30-day strategy first." });
    }

    const profile = client.brand_profile || {};
    const strategyContext = strategy ? {
      positioning: strategy.positioning,
      value_proposition: strategy.value_proposition,
      content_pillars: (strategy.content_pillars || []).slice(0, 5),
      channel_strategy: (strategy.channel_strategy || []).slice(0, 8)
    } : null;
    const brief = clean(body.brief, 1800);
    const prompt = [
      "You are AIVANTA, a senior performance-minded social media copywriter. Create one publish-ready draft, not a marketing plan.",
      "Return ONLY JSON with exactly these keys: title (string), caption (string), cta (string), hashtags (array of 3-8 strings without #).",
      (language ? "Write in " + language + "." : "Write in the brand's language.") + " Be specific, natural, useful and human. Match the brand voice and selected content format.",
      ...(tone ? ["Tone: " + tone] : []),
      ...(objective ? ["Goal of this post: " + objective] : []),
      ...(topic ? ["Topic given by the user (write about exactly this): " + topic] : []),
      "Do not invent prices, discounts, dates, addresses, statistics, testimonials, awards, guarantees, product features or customer results. Use only facts in the supplied context. If a fact is missing, omit it.",
      "Do not use markdown headings or explain your reasoning. Do not include hashtags inside caption. Keep title under 90 characters, caption under 1800 characters and CTA under 180 characters.",
      "Content type: " + contentType,
      "Target platforms: " + (platforms.length ? platforms.join(", ") : "general social media; keep it platform-neutral"),
      "Brand profile:", JSON.stringify({
        business_name: profile.business_name || client.name,
        industry: profile.industry, description: profile.description, products_services: profile.products_services,
        target_audience: profile.target_audience, customer_pain_points: profile.customer_pain_points,
        brand_voice: profile.brand_voice, unique_value: profile.unique_value,
        marketing_goals: profile.marketing_goals, location: profile.location,
        language: profile.language, restrictions: profile.restrictions
      }),
      "Saved strategy context:", strategyContext ? JSON.stringify(strategyContext) : "No saved strategy. Use only the brand profile.",
      "Campaign:", campaign ? JSON.stringify({ name: campaign.name, objective: campaign.objective, brief: campaign.brief, status: campaign.status }) : "No campaign selected.",
      "Selected 30-day calendar entry:", calendarItem ? JSON.stringify(calendarItem) : "No calendar day selected.",
      "Additional user direction:", brief || (topic ? "None." : "Choose a useful topic consistent with the strategy and campaign.")
    ].join("\n\n");

    const aiRequestKey = "marketing-content:" + require("node:crypto").randomUUID();
    await reserveAiRequest(client.workspace_id, aiRequestKey);
    let draft = null, usedModel = null, lastError = "AI provider temporarily unavailable.", lastStatus = 503, providerDispatched = false;
    for (const model of MODELS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      let response, guarded;
      try {
        guarded = await requestAiProviderWithCostGuard({
          workspaceId: client.workspace_id, provider: "gemini", model, prompt, maxOutputTokens: 1100,
          request: outputLimit => { providerDispatched = true; return fetch("https://generativelanguage.googleapis.com/v1beta/models/" +
            encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(process.env.GEMINI_API_KEY), {
            method: "POST", signal: controller.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.65, maxOutputTokens: outputLimit, responseMimeType: "application/json",
                responseSchema: {
                  type: "OBJECT",
                  properties: {
                    title: { type: "STRING" }, caption: { type: "STRING" },
                    cta: { type: "STRING" }, hashtags: { type: "ARRAY", items: { type: "STRING" } }
                  },
                  required: ["title", "caption", "cta", "hashtags"]
                }
              }
            })
          }); }
        });
        response = guarded.response;
      } catch (error) {
        clearTimeout(timer);
        if (error.code === "AI_MODEL_RATE_NOT_CONFIGURED") {
          lastStatus = 503; lastError = clean(error.message, 220); continue;
        }
        if (["AI_COST_OUTCOME_UNCERTAIN", "AI_COST_STATE_UPDATE_FAILED", "AI_COST_SETTLEMENT_FAILED", "AI_COST_UNCERTAIN_MARK_FAILED"].includes(error.code)) throw error;
        if (["COST_BUDGET_EXCEEDED", "BUDGET_NOT_CONFIGURED"].includes(error.code)) {
          if (!providerDispatched) await releaseUsage(client.workspace_id, "monthly_ai_requests", aiRequestKey);
          throw error;
        }
        if (["COST_RESERVATION_FAILED", "COST_RESERVATION_DUPLICATE", "AI_COST_ALREADY_SETTLED", "AI_COST_RATES_NOT_CONFIGURED"].includes(error.code)) {
          if (!providerDispatched) await releaseUsage(client.workspace_id, "monthly_ai_requests", aiRequestKey);
          throw error;
        }
        throw error;
      }
      clearTimeout(timer);
      const payload = guarded.payload;
      if (!response.ok) {
        lastStatus = response.status;
        lastError = payload.error?.message || ("HTTP " + response.status);
        if (response.status === 404 || (response.status === 400 && /model|not found|not available/i.test(lastError))) continue;
        if (response.status === 429) continue;
        return json(502, { error: "AI provider error: " + clean(lastError, 220) });
      }
      try {
        const raw = (payload.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("");
        const parsed = parseJson(raw);
        const title = clean(parsed.title, 90), caption = clean(parsed.caption, 1800), cta = clean(parsed.cta, 180);
        const hashtags = Array.isArray(parsed.hashtags) ? parsed.hashtags.map(x => clean(x, 40).replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter(Boolean).slice(0, 8) : [];
        if (!title || !caption || !cta || hashtags.length < 3) throw new Error("AI draft is incomplete.");
        draft = { title, caption, cta, hashtags };
        usedModel = model;
        break;
      } catch (error) {
        lastStatus = 502;
        lastError = clean(error.message, 220);
      }
    }
    if (!draft) {
      if (!providerDispatched) await releaseUsage(client.workspace_id, "monthly_ai_requests", aiRequestKey);
      return json(lastStatus === 429 ? 429 : lastStatus === 503 ? 503 : 502, { error: "AI draft could not be completed. " + clean(lastError, 180) });
    }
    await audit(user.id, "marketing.ai_draft.generated", "workspace_client", clientId, {
      campaign_id: campaign?.id || null, calendar_day: calendarItem?.day || null, content_type: contentType, platforms, model: usedModel
    });
    return json(200, { draft, model: usedModel, platforms, message: "AI draft generated. Review and edit it before publishing." });
  } catch (error) {
    console.error("Marketing AI draft failed:", error.message);
    const status = error.status && error.status < 600 ? error.status : 500;
    return json(status, {
      error: status < 500 || status === 503 ? clean(error.message, 220) : "Marketing AI draft generation failed.",
      code: error.code || undefined, upgrade: error.upgrade || undefined
    });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
