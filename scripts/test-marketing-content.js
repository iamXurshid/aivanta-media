"use strict";

const assert = require("node:assert/strict");

process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.GEMINI_API_KEY = "gemini-test";

let geminiCalls = 0;
let lastPrompt = "";
let missingRate = false;
let rejectCostBudget = false;
let geminiMode = "success";
let quotaReleaseCalls = 0;
global.fetch = async (input, options = {}) => {
  const url = String(input);
  if (url.includes("/auth/v1/user")) {
    return new Response(JSON.stringify({ id: "user-1" }), { status: 200 });
  }
  if (url.includes("/rest/v1/workspace_clients")) {
    return new Response(JSON.stringify([{
      id: "client-1", workspace_id: "workspace-1", name: "Test Brand", status: "active",
      brand_profile: { business_name: "Test Brand", language: "Uzbek", industry: "Education", brand_voice: "Friendly" }
    }]), { status: 200 });
  }
  if (url.includes("/rest/v1/workspace_members")) {
    return new Response(JSON.stringify([{ role: "editor" }]), { status: 200 });
  }
  if (url.includes("/rest/v1/social_accounts")) {
    const rows = url.includes("account-evil") ? [] : [{ id: "account-1", platform: "telegram" }];
    return new Response(JSON.stringify(rows), { status: 200 });
  }
  if (url.includes("/rest/v1/marketing_campaigns")) {
    return new Response(JSON.stringify([{
      id: "campaign-1", name: "Spring intake", objective: "Increase qualified enquiries",
      brief: "Promote the next enrollment period", status: "active"
    }]), { status: 200 });
  }
  if (url.includes("/rest/v1/marketing_strategies")) {
    return new Response(JSON.stringify([{
      version: 1,
      strategy: {
        positioning: "Practical language learning",
        value_proposition: "Clear lessons and teacher support",
        content_pillars: [{ name: "Learning tips", purpose: "Teach useful skills", ideas: ["Daily vocabulary"] }],
        channel_strategy: [{ channel: "Telegram", role: "Community", cadence: "Daily" }],
        calendar_30_days: [{ day: 7, channel: "Telegram", format: "Post", topic: "Three speaking tips", hook: "Speak with confidence", cta: "Join a lesson", objective: "Generate enquiries" }]
      }
    }]), { status: 200 });
  }
  if (url.includes("generativelanguage.googleapis.com")) {
    geminiCalls += 1;
    if (geminiMode === "network") throw new Error("simulated network timeout");
    const payload = JSON.parse(options.body || "{}");
    lastPrompt = payload.contents?.[0]?.parts?.[0]?.text || "";
    return new Response(JSON.stringify({
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 45, thoughtsTokenCount: 0 },
      candidates: [{ content: { parts: [{ text: JSON.stringify({
        title: "Three speaking tips",
        caption: "Try these simple speaking exercises today.",
        cta: "Join a trial lesson.",
        hashtags: ["EnglishLearning", "SpeakingTips", "Study"]
      }) }] } }]
    }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_get_ai_provider_rate")) {
    const rate = JSON.parse(options.body || "{}");
    if (missingRate) return new Response("null", { status: 200 });
    if (rate.p_provider !== "gemini" || !rate.p_model) throw new Error("Unexpected AI provider rate lookup payload.");
    return new Response(JSON.stringify({ input_cost_per_1m_usd: 0.1, output_cost_per_1m_usd: 0.4, max_output_tokens: 1100, rate_id: "11111111-1111-4111-8111-111111111111" }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_reserve_ai_cost")) {
    const reservation = JSON.parse(options.body || "{}");
    if (reservation.p_workspace_id !== "workspace-1" || reservation.p_provider !== "gemini" || !reservation.p_reference_key || !(reservation.p_estimated_usd > 0) || reservation.p_rate_catalog !== "ai_provider_model_rates" || reservation.p_rate_version_id !== "11111111-1111-4111-8111-111111111111") {
      throw new Error("Unexpected AI provider cost reservation payload.");
    }
    return new Response(JSON.stringify(rejectCostBudget ? { ok: false, reason: "cost_budget_exceeded" } : { ok: true }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_release_usage")) {
    quotaReleaseCalls += 1;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_mark_ai_cost_uncertain") || url.includes("/rest/v1/rpc/aivanta_release_ai_cost")) {
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_settle_ai_cost")) {
    const settlement = JSON.parse(options.body || "{}");
    if (settlement.p_workspace_id !== "workspace-1" || !settlement.p_reference_key || !(settlement.p_actual_usd >= 0) || settlement.p_input_tokens !== 120 || settlement.p_output_tokens !== 45) {
      throw new Error("Unexpected AI provider cost settlement payload.");
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  if (url.includes("/rest/v1/rpc/aivanta_reserve_usage")) {
    const reservation = JSON.parse(options.body || "{}");
    if (reservation.p_metric !== "monthly_ai_requests" || reservation.p_workspace_id !== "workspace-1") {
      throw new Error("Unexpected AI usage reservation payload.");
    }
    return new Response(JSON.stringify({ ok: true, plan: "growth", used: 1, limit: 400 }), { status: 200 });
  }
  if (url.includes("/rest/v1/audit_events")) {
    return new Response("[]", { status: 201 });
  }
  throw new Error("Unexpected test fetch: " + url);
};

const { handler } = require("../netlify/functions/marketing-content");

async function invoke(body) {
  return handler({
    httpMethod: "POST",
    headers: { authorization: "Bearer user-session-test" },
    body: JSON.stringify(body)
  });
}

(async () => {
  const ok = await invoke({
    client_id: "client-1",
    campaign_id: "campaign-1",
    content_type: "reel",
    account_ids: ["account-1"],
    calendar_day: 7
  });
  assert.equal(ok.statusCode, 200, ok.body);
  const payload = JSON.parse(ok.body);
  assert.equal(payload.draft.title, "Three speaking tips");
  assert.equal(payload.model, "gemini-3.5-flash-lite");
  assert.deepEqual(payload.platforms, ["telegram"]);
  assert.match(lastPrompt, /Three speaking tips/);
  assert.match(lastPrompt, /Spring intake/);
  assert.equal(geminiCalls, 1);
  assert.equal(quotaReleaseCalls, 0);

  missingRate = true;
  const noRate = await invoke({ client_id: "client-1", campaign_id: "campaign-1", content_type: "reel", account_ids: ["account-1"] });
  assert.equal(noRate.statusCode, 503);
  assert.equal(geminiCalls, 1, "missing rates must block all paid provider dispatch");
  assert.equal(quotaReleaseCalls, 1, "monthly AI request quota must be released when no model is priced");

  missingRate = false; rejectCostBudget = true;
  const budgetDenied = await invoke({ client_id: "client-1", campaign_id: "campaign-1", content_type: "reel", account_ids: ["account-1"] });
  assert.equal(budgetDenied.statusCode, 429);
  assert.equal(geminiCalls, 1, "budget rejection must block provider dispatch");
  assert.equal(quotaReleaseCalls, 2, "monthly AI request quota must be released when USD budget rejects");

  rejectCostBudget = false; geminiMode = "network";
  const uncertain = await invoke({ client_id: "client-1", campaign_id: "campaign-1", content_type: "reel", account_ids: ["account-1"] });
  assert.equal(uncertain.statusCode, 503);
  assert.equal(geminiCalls, 2, "ambiguous provider outcome must not retry a fallback model");
  assert.equal(quotaReleaseCalls, 2, "ambiguous provider outcome keeps the monthly request reservation");

  geminiMode = "success";
  const invalidAccount = await invoke({
    client_id: "client-1",
    content_type: "post",
    account_ids: ["account-evil"]
  });
  assert.equal(invalidAccount.statusCode, 400);
  assert.equal(geminiCalls, 2);

  const invalidDay = await invoke({
    client_id: "client-1",
    content_type: "post",
    calendar_day: 31
  });
  assert.equal(invalidDay.statusCode, 400);
  assert.equal(geminiCalls, 2);

  process.stdout.write("Marketing content API integration tests passed.\\n");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
