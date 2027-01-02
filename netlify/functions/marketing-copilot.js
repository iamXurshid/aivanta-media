const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const { json, rest, authenticate, audit } = require("./_shared/aivanta");
const { reserveAiRequest, releaseUsage, requireFeatureAccess } = require("./_shared/usage-limits");
const { requestAiProviderWithCostGuard } = require("./_shared/ai-cost-guard");
const MODELS = [...new Set([process.env.GEMINI_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite"].filter(Boolean))];

function clean(value, max = 500) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
}
function parseJson(raw) {
  const value = String(raw || "").trim().replace(/^\uFEFF/, "").replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
  try { return JSON.parse(value); } catch {}
  const start = value.indexOf("{"), end = value.lastIndexOf("}");
  if (start >= 0 && end > start) return JSON.parse(value.slice(start, end + 1));
  throw new Error("AI returned invalid JSON.");
}
async function getClient(clientId, userId) {
  const rows = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) +
    "&select=id,workspace_id,name,brand_profile,status&limit=1");
  const client = rows?.[0];
  if (!client || client.status !== "active") return null;
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  return members?.[0]?.role ? client : null;
}
function compactStrategy(strategy) {
  if (!strategy) return null;
  return {
    positioning: strategy.positioning,
    value_proposition: strategy.value_proposition,
    pillars: (strategy.content_pillars || []).slice(0, 5),
    channels: (strategy.channel_strategy || []).slice(0, 8),
    next_calendar_entries: (strategy.calendar_30_days || []).slice(0, 7),
    first_week_actions: (strategy.first_week_actions || []).slice(0, 7)
  };
}
exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  const auth = await authenticate(event);
  if (auth.error) return auth.error;
  let body;
  try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Request body must be valid JSON." }); }
  const clientId = clean(body.client_id, 80);
  if (!clientId) return json(400, { error: "client_id is required." });
  if (!process.env.GEMINI_API_KEY) return json(503, { error: "AI is temporarily unavailable. Please try again later." });

  try {
    const client = await getClient(clientId, auth.user.id);
    if (!client) return json(404, { error: "Client not found or access denied." });
    await requireFeatureAccess(client.workspace_id, "marketing_analytics");
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const [strategyRows, campaignRows, posts, publications, accountRows] = await Promise.all([
      rest("marketing_strategies?client_id=eq." + encodeURIComponent(clientId) + "&select=version,strategy&order=version.desc&limit=1"),
      rest("marketing_campaigns?client_id=eq." + encodeURIComponent(clientId) + "&select=id,name,objective,brief,status,start_at,end_at&order=created_at.desc&limit=12"),
      rest("marketing_posts?client_id=eq." + encodeURIComponent(clientId) + "&created_at=gte." + encodeURIComponent(since) + "&select=id,campaign_id,title,content_type,status,approval_status,created_at&order=created_at.desc&limit=60"),
      rest("marketing_publications?client_id=eq." + encodeURIComponent(clientId) + "&created_at=gte." + encodeURIComponent(since) + "&select=post_id,platform,status,created_at,published_at,last_error_message&order=created_at.desc&limit=120"),
      rest("social_accounts?client_id=eq." + encodeURIComponent(clientId) + "&status=neq.disconnected&select=id,platform,account_name,account_handle,status,token_expires_at,last_verified_at&order=platform.asc").catch(() => [])
    ]);
    const connectedAccounts = (Array.isArray(accountRows) ? accountRows : []).map(({ id, platform, account_name, account_handle, status, token_expires_at, last_verified_at }) => ({
      id, platform, account_name, account_handle, status,
      token_expired: Boolean(token_expires_at && !Number.isNaN(new Date(token_expires_at).getTime()) && new Date(token_expires_at).getTime() <= Date.now()),
      last_verified_at
    }));
    const strategy = compactStrategy(strategyRows?.[0]?.strategy);
    const counts = Object.create(null);
    for (const item of publications || []) counts[item.status] = (counts[item.status] || 0) + 1;
    const snapshot = {
      brand: {
        name: client.brand_profile?.business_name || client.name,
        industry: client.brand_profile?.industry || "",
        description: client.brand_profile?.description || "",
        audience: client.brand_profile?.target_audience || "",
        goals: client.brand_profile?.marketing_goals || "",
        channels: client.brand_profile?.primary_channels || [],
        voice: client.brand_profile?.brand_voice || "",
        language: client.brand_profile?.language || "Uzbek",
        budget: client.brand_profile?.monthly_budget || ""
      },
      strategy,
      connected_accounts: connectedAccounts,
      campaigns: (campaignRows || []).map(({ id, name, objective, brief, status, start_at, end_at }) => ({ id, name, objective, brief, status, start_at, end_at })),
      last_30_days: {
        posts_created: (posts || []).length,
        posts: (posts || []).slice(0, 25).map(({ title, content_type, status, approval_status, created_at, campaign_id }) => ({ title, content_type, status, approval_status, created_at, campaign_id })),
        delivery_status_counts: counts,
        recent_failures: (publications || []).filter(x => x.status === "failed" || x.status === "review_required").slice(0, 8).map(({ platform, status, last_error_message }) => ({ platform, status, issue: clean(last_error_message, 180) }))
      }
    };
    const prompt = [
      "You are AIVANTA, a practical senior marketing director and operations copilot.",
      "Analyze ONLY the supplied client data. Never invent audience metrics, market facts, results, prices, budget, competitors or capabilities. Delivery counts are operational data, not reach or engagement.",
      "Return only JSON: executive_summary (string), health (one of healthy|attention|blocked), priorities (array of 3 to 5 objects with title, reason, action, effort, impact, composer_brief), missing_information (array of strings), next_7_days (array of 3 to 5 strings).",
      "Priorities must be specific, ordered, feasible and tied to the supplied evidence. composer_brief must be a concise content brief usable in a social post composer, or empty when the action is not a content task. Effort must be Low, Medium or High. Impact must be High, Medium or Low.",
      "If no saved strategy exists, make creating a strategy the first priority. If failures or uncertain deliveries exist, prioritize checking them before retrying. Never recommend automatic publishing or bypassing approval. Write all human-readable values in " + clean(snapshot.brand.language, 40) + ".",
      "CLIENT SNAPSHOT:", JSON.stringify(snapshot)
    ].join("\n\n");

    const aiRequestKey = "marketing-copilot:" + require("node:crypto").randomUUID();
    await reserveAiRequest(client.workspace_id, aiRequestKey);
    let providerDispatched = false;
    let result = null, model = null, lastError = "Provider temporarily unavailable."
    for (const candidate of MODELS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 18000);
      let guarded;
      try {
        guarded = await requestAiProviderWithCostGuard({
          workspaceId: client.workspace_id, model: candidate, prompt, maxOutputTokens: 1400,
          request: outputLimit => {
            providerDispatched = true;
            return fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(candidate) +
              ":generateContent?key=" + encodeURIComponent(process.env.GEMINI_API_KEY), {
              method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: { temperature: 0.25, maxOutputTokens: outputLimit, responseMimeType: "application/json",
                  responseSchema: { type: "OBJECT", properties: {
                    executive_summary: { type: "STRING" }, health: { type: "STRING", enum: ["healthy", "attention", "blocked"] },
                    priorities: { type: "ARRAY", items: { type: "OBJECT", properties: {
                      title: { type: "STRING" }, reason: { type: "STRING" }, action: { type: "STRING" },
                      effort: { type: "STRING" }, impact: { type: "STRING" }, composer_brief: { type: "STRING" }
                    }, required: ["title", "reason", "action", "effort", "impact", "composer_brief"] } },
                    missing_information: { type: "ARRAY", items: { type: "STRING" } },
                    next_7_days: { type: "ARRAY", items: { type: "STRING" } }
                  }, required: ["executive_summary", "health", "priorities", "missing_information", "next_7_days"] }
                }
              })
            });
          }
        });
      } catch (error) {
        clearTimeout(timer);
        if (error.code === "AI_MODEL_RATE_NOT_CONFIGURED") { lastError = clean(error.message, 180); continue; }
        if (["AI_COST_OUTCOME_UNCERTAIN", "AI_COST_STATE_UPDATE_FAILED", "AI_COST_SETTLEMENT_FAILED"].includes(error.code)) throw error;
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
      const response = guarded.response;
      const payload = guarded.payload;
      if (!response.ok) {
        lastError = payload.error?.message || ("HTTP " + response.status);
        if (response.status === 404 || (response.status === 400 && /model|not found|not available/i.test(lastError))) continue;
        if ([408, 429, 500, 502, 503, 504].includes(response.status)) continue;
        return json(502, { error: "AI provider error: " + clean(lastError, 180) });
      }
      try {
        const raw = (payload.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("");
        const parsed = parseJson(raw);
        if (!parsed.executive_summary || !["healthy", "attention", "blocked"].includes(parsed.health) ||
          !Array.isArray(parsed.priorities) || parsed.priorities.length < 3 ||
          !Array.isArray(parsed.missing_information) || !Array.isArray(parsed.next_7_days)) throw new Error("AI copilot response is incomplete.");
        parsed.priorities = parsed.priorities.slice(0, 5).map(item => ({
          title: clean(item.title, 120), reason: clean(item.reason, 360), action: clean(item.action, 500),
          effort: ["Low", "Medium", "High"].includes(item.effort) ? item.effort : "Medium",
          impact: ["Low", "Medium", "High"].includes(item.impact) ? item.impact : "Medium",
          composer_brief: clean(item.composer_brief, 700)
        }));
        parsed.executive_summary = clean(parsed.executive_summary, 1000);
        parsed.missing_information = parsed.missing_information.slice(0, 8).map(x => clean(x, 220));
        parsed.next_7_days = parsed.next_7_days.slice(0, 7).map(x => clean(x, 240));
        result = parsed; model = candidate; break;
      } catch (error) { lastError = clean(error.message, 180); }
    }
    let fallbackUsed = false;
    if (!result) {
      if (!providerDispatched) await releaseUsage(client.workspace_id, "monthly_ai_requests", aiRequestKey);
      fallbackUsed = true;
      const priorities = [];
      if (!strategy) priorities.push({
        title: "Create the brand strategy", reason: "No saved marketing strategy was found for this client.",
        action: "Complete Brand Strategy and save the positioning, content pillars and 30-day calendar.",
        effort: "Medium", impact: "High", composer_brief: ""
      });
      const failures = (publications || []).filter(x => x.status === "failed" || x.status === "review_required");
      if (failures.length) priorities.push({
        title: "Resolve delivery issues", reason: failures.length + " publication destination(s) need review.",
        action: "Open the publishing records, inspect the provider error and verify the destination before retrying.",
        effort: "Low", impact: "High", composer_brief: ""
      });
      if (!(posts || []).length) priorities.push({
        title: "Prepare the first campaign post", reason: "No posts were created for this client in the last 30 days.",
        action: "Choose an active campaign or create one, then prepare a first post for review.",
        effort: "Low", impact: "High", composer_brief: "Create an introductory post aligned with the brand profile. Do not invent offers, prices or results."
      });
      if (!campaignRows?.length) priorities.push({
        title: "Set up a measurable campaign", reason: "No campaigns were found for this client.",
        action: "Create a campaign with a clear objective, audience and timeframe.",
        effort: "Low", impact: "Medium", composer_brief: ""
      });
      priorities.push({
        title: "Connect audience analytics", reason: "Publishing records do not show audience reach or engagement.",
        action: "Connect supported platform analytics before making performance-based optimization decisions.",
        effort: "Medium", impact: "Medium", composer_brief: ""
      });
      while (priorities.length < 3) priorities.push({
        title: "Review the content calendar", reason: "A regular publishing plan helps keep execution consistent.",
        action: "Review the next calendar entries and assign an owner for each planned item.",
        effort: "Low", impact: "Medium", composer_brief: ""
      });
      result = {
        executive_summary: "Gemini is temporarily unavailable. These operational suggestions are generated from the selected client's saved records; they are not AI analysis.",
        health: failures.length ? "attention" : ((!strategy || !(posts || []).length) ? "attention" : "healthy"),
        priorities: priorities.slice(0, 5), missing_information: ["Live audience performance analytics", "AI analysis unavailable during this request"],
        next_7_days: priorities.slice(0, 5).map(item => item.action)
      };
      model = "Rules-based fallback";
    }

    await audit(auth.user.id, "marketing.copilot.analysis_generated", "workspace_client", clientId, {
      model, strategy_version: strategyRows?.[0]?.version || null, posts_analyzed: (posts || []).length,
      destinations_analyzed: (publications || []).length
    });
    return json(200, { analysis: result, model, fallback: fallbackUsed, generated_at: new Date().toISOString(),
      data_scope: "client brand profile, saved strategy, campaigns and 30-day publishing records",
      limitation: fallbackUsed
        ? "Rules-based fallback from saved client records. Gemini could not be reached; no AI-generated analysis is being represented."
        : "This analysis does not include audience reach, impressions, views, engagement or conversions unless provider analytics are connected." });
  } catch (error) {
    console.error("Marketing Copilot failed:", error.message);
    return json(error.status && error.status < 500 ? error.status : 500, { error: error.status && error.status < 500 ? clean(error.message, 200) : "Marketing Copilot analysis failed.", code: error.code || undefined, upgrade: error.upgrade || undefined });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
