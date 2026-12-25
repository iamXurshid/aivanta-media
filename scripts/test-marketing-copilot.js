"use strict";
const assert = require("node:assert/strict");
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.GEMINI_API_KEY = "gemini-test";
let prompt = "";
let rejectCostBudget = false;
let missingRate = false;
const costReservations = [];
const costSettlements = [];
const quotaReleases = [];
let planId = "growth";
let geminiCalls = 0;
global.fetch = async (input, options = {}) => {
  const url = String(input);
  if (url.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "user-1" }), { status: 200 });
  if (url.includes("/rest/v1/workspace_clients")) return new Response(JSON.stringify([{ id: "client-1", workspace_id: "workspace-1", name: "Test brand", status: "active", brand_profile: { business_name: "Test brand", industry: "Education", target_audience: "Young adults", language: "Uzbek" } }]), { status: 200 });
  if (url.includes("/rest/v1/workspace_members")) return new Response(JSON.stringify([{ role: "viewer" }]), { status: 200 });
  if (url.includes("/rest/v1/workspace_subscriptions")) return new Response(JSON.stringify([{ plan_id: planId, status: "active", grace_period_end: null }]), { status: 200 });
  if (url.includes("/rest/v1/marketing_strategies")) return new Response(JSON.stringify([{ version: 2, strategy: { positioning: "Practical English", content_pillars: [{ name: "Learning tips" }], calendar_30_days: [{ day: 1, topic: "Vocabulary" }] } }]), { status: 200 });
  if (url.includes("/rest/v1/marketing_campaigns")) return new Response(JSON.stringify([{ id: "c1", name: "Intake", status: "active", objective: "Enquiries" }]), { status: 200 });
  if (url.includes("/rest/v1/marketing_posts")) return new Response(JSON.stringify([{ id: "p1", title: "Speaking tips", status: "published", created_at: "2026-12-20T10:00:00Z" }]), { status: 200 });
  if (url.includes("/rest/v1/marketing_publications")) return new Response(JSON.stringify([{ post_id: "p1", platform: "telegram", status: "failed", last_error_message: "Provider timeout" }]), { status: 200 });
  if (url.includes("generativelanguage.googleapis.com")) {
    geminiCalls++;
    prompt = JSON.parse(options.body).contents[0].parts[0].text;
    return new Response(JSON.stringify({ usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 75 }, candidates: [{ content: { parts: [{ text: JSON.stringify({
      executive_summary: "Publishing needs attention.", health: "attention",
      priorities: [{ title: "Review failed delivery", reason: "One failed item.", action: "Check the destination before retrying.", effort: "Low", impact: "High", composer_brief: "" },
        { title: "Plan next reel", reason: "Use strategy pillar.", action: "Draft a practical reel.", effort: "Medium", impact: "High", composer_brief: "Create a reel with three speaking tips." },
        { title: "Review calendar", reason: "Maintain cadence.", action: "Select the next calendar item.", effort: "Low", impact: "Medium", composer_brief: "" }],
      missing_information: ["Audience performance analytics"], next_7_days: ["Review failed delivery", "Prepare a reel", "Check the calendar"]
    }) }] } }] }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_get_ai_provider_rate")) {
    if (missingRate) return new Response("null", { status: 200 });
    return new Response(JSON.stringify({ input_cost_per_1m_usd: 0.15, output_cost_per_1m_usd: 0.6, max_output_tokens: 1400, rate_id: "11111111-1111-4111-8111-111111111111" }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_reserve_ai_cost")) {
    const payload = JSON.parse(options.body || "{}");
    if (payload.p_rate_catalog !== "ai_provider_model_rates" || payload.p_rate_version_id !== "11111111-1111-4111-8111-111111111111") throw new Error("Missing immutable rate version on Copilot cost reservation.");
    costReservations.push(payload);
    return new Response(JSON.stringify(rejectCostBudget ? { ok: false, reason: "cost_budget_exceeded" } : { ok: true }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_settle_ai_cost")) {
    costSettlements.push(JSON.parse(options.body || "{}"));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_release_ai_cost") || url.includes("/rest/v1/rpc/aivanta_mark_ai_cost_uncertain")) {
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_release_usage")) {
    quotaReleases.push(JSON.parse(options.body || "{}"));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_reserve_usage")) {
    const reservation = JSON.parse(options.body || "{}");
    if (reservation.p_metric !== "monthly_ai_requests" || reservation.p_workspace_id !== "workspace-1") throw new Error("Unexpected AI usage reservation payload.");
    return new Response(JSON.stringify({ ok: true, plan: "growth", used: 1, limit: 400 }), { status: 200 });
  }
  if (url.includes("/rest/v1/audit_events")) return new Response("[]", { status: 201 });
  throw new Error("Unexpected request: " + url);
};
const { handler } = require("../netlify/functions/marketing-copilot");
(async () => {
  const response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer test" }, body: JSON.stringify({ client_id: "client-1" }) });
  assert.equal(response.statusCode, 200, response.body);
  const body = JSON.parse(response.body);
  assert.equal(body.analysis.health, "attention");
  assert.equal(body.analysis.priorities.length, 3);
  assert.match(prompt, /Test brand/);
  assert.match(prompt, /Provider timeout/);
  assert.equal(costReservations.length, 1, "Copilot must reserve USD budget before Gemini dispatch");
  assert.equal(costSettlements.length, 1, "Copilot must settle the returned token usage");

  planId = "starter";
  const upgrade = await handler({ httpMethod: "POST", headers: { authorization: "Bearer test" }, body: JSON.stringify({ client_id: "client-1" }) });
  assert.equal(upgrade.statusCode, 402);
  const upgradeBody = JSON.parse(upgrade.body);
  assert.equal(upgradeBody.code, "PLAN_UPGRADE_REQUIRED");
  assert.equal(upgradeBody.upgrade.recommended_plan.id, "growth");
  assert.equal(geminiCalls, 1, "Starter plan must be blocked before Copilot provider work");
  const invalid = await handler({ httpMethod: "POST", headers: { authorization: "Bearer test" }, body: "{}" });
  assert.equal(invalid.statusCode, 400);
  rejectCostBudget = true;
  const budgetDenied = await handler({ httpMethod: "POST", headers: { authorization: "Bearer test" }, body: JSON.stringify({ client_id: "client-1" }) });
  assert.equal(budgetDenied.statusCode, 429, "Copilot must fail closed when the workspace USD budget is exhausted");
  assert.equal(quotaReleases.length, 1, "Monthly AI request quota is released when USD reservation rejects before provider dispatch");
  missingRate = true; rejectCostBudget = false;
  const noRate = await handler({ httpMethod: "POST", headers: { authorization: "Bearer test" }, body: JSON.stringify({ client_id: "client-1" }) });
  assert.equal(noRate.statusCode, 200);
  assert.equal(JSON.parse(noRate.body).fallback, true, "Rules-based fallback is allowed when no paid model rate is configured");
  assert.equal(quotaReleases.length, 2, "Monthly AI request quota is released when no provider dispatch is possible");

  process.stdout.write("Marketing Copilot tests passed.\\n");
})().catch(error => { console.error(error); process.exitCode = 1; });
