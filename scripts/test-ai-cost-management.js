"use strict";
const assert = require("node:assert/strict");

process.env.AIVANTA_RUNTIME_CONTEXT = "branch-deploy";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";

const originalFetch = global.fetch;
const calls = [];
let isAdmin = true;
global.fetch = async (url, options = {}) => {
  const target = String(url);
  calls.push({ url: target, options });
  if (target.endsWith("/auth/v1/user")) {
    if (options.headers?.Authorization !== "Bearer valid-session") return new Response("{}", { status: 401 });
    return new Response(JSON.stringify({ id: "11111111-1111-4111-8111-111111111111" }), { status: 200 });
  }
  if (target.includes("/rest/v1/admin_users?")) {
    return new Response(JSON.stringify(isAdmin ? [{ user_id: "11111111-1111-4111-8111-111111111111" }] : []), { status: 200 });
  }
  if (target.includes("/rest/v1/workspaces?")) return new Response(JSON.stringify([{ id: "22222222-2222-4222-8222-222222222222", name: "Test workspace", slug: "test" }]), { status: 200 });
  if (target.includes("/rest/v1/workspace_ai_cost_budgets?")) return new Response(JSON.stringify([{ workspace_id: "22222222-2222-4222-8222-222222222222", monthly_budget_usd: 25, enabled: true }]), { status: 200 });
  if (target.includes("/rest/v1/ai_provider_model_rates?")) return new Response(JSON.stringify([{ provider: "gemini", model: "gemini-test", input_cost_per_1m_usd: 1, output_cost_per_1m_usd: 2, max_output_tokens: 2048, enabled: true }]), { status: 200 });
  if (target.includes("/rest/v1/workspace_ai_cost_events?")) return new Response(JSON.stringify([{ id: "event-1", workspace_id: "22222222-2222-4222-8222-222222222222", reference_key: "agent-run:test:1", provider: "gemini", model: "gemini-test", reserved_usd: 0.4, status: "uncertain", created_at: new Date().toISOString() }]), { status: 200 });
  if (target.includes("/rest/v1/workspace_ai_cost_budgets?on_conflict=") || target.includes("/rest/v1/ai_provider_model_rates?on_conflict=")) return new Response(JSON.stringify([{ ok: true }]), { status: 201 });
  if (target.includes("/rest/v1/audit_events")) return new Response("[]", { status: 201 });
  return new Response(JSON.stringify({ message: "Unexpected test fetch: " + target }), { status: 500 });
};

(async () => {
  try {
    const { handler } = require("../netlify/functions/ai-cost-management");

    let response = await handler({ httpMethod: "GET", headers: {} });
    assert.equal(response.statusCode, 401, "missing session must be rejected");

    isAdmin = false;
    response = await handler({ httpMethod: "GET", headers: { authorization: "Bearer valid-session" } });
    assert.equal(response.statusCode, 403, "non-admin must be rejected");

    isAdmin = true;
    response = await handler({ httpMethod: "GET", headers: { authorization: "Bearer valid-session" } });
    assert.equal(response.statusCode, 200);
    let payload = JSON.parse(response.body);
    assert.equal(payload.workspaces.length, 1);
    assert.equal(payload.rates[0].model, "gemini-test");
    assert.equal(payload.events[0].status, "uncertain");
    assert.equal(payload.totals["22222222-2222-4222-8222-222222222222"].uncertain_count, 1);

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_budget", workspace_id: "22222222-2222-4222-8222-222222222222", monthly_budget_usd: 50, enabled: true
    }) });
    assert.equal(response.statusCode, 200, "valid budget update should succeed");

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_budget", workspace_id: "not-a-uuid", monthly_budget_usd: -1, enabled: true
    }) });
    assert.equal(response.statusCode, 400, "invalid budget must be rejected");

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_rate", provider: "gemini", model: "gemini-test", input_cost_per_1m_usd: 1,
      output_cost_per_1m_usd: 2, max_output_tokens: 2048, enabled: true
    }) });
    assert.equal(response.statusCode, 200, "valid model rate update should succeed");

    response = await handler({ httpMethod: "POST", headers: { authorization: "Bearer valid-session" }, body: JSON.stringify({
      action: "save_rate", provider: "gemini", model: "bad model", input_cost_per_1m_usd: 0,
      output_cost_per_1m_usd: 2, max_output_tokens: 9000, enabled: true
    }) });
    assert.equal(response.statusCode, 400, "invalid model pricing must be rejected");

    const writes = calls.filter(c => c.options.method === "POST" && (c.url.includes("on_conflict=") || c.url.includes("audit_events")));
    assert.ok(writes.some(c => c.url.includes("workspace_ai_cost_budgets?on_conflict=")));
    assert.ok(writes.some(c => c.url.includes("ai_provider_model_rates?on_conflict=")));
    console.log("AI cost management API tests passed: auth, admin gate, dashboard aggregation, budget/rate validation and audited writes.");
  } finally {
    global.fetch = originalFetch;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
