"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
const { dateWindow, normalizeMetric, handler } = require("../netlify/functions/instagram-insights");

const window = dateWindow(7, new Date("2026-12-20T12:00:00Z"));
assert.equal(window.since, "2026-12-12");
assert.equal(window.until, "2026-12-18");
const views = normalizeMetric("views", { data: [{ name: "views", period: "day", values: [{ end_time: "2026-12-17", value: 12 }, { end_time: "2026-12-18", value: 8 }] }] });
assert.equal(views.period_total, 20);
assert.equal(views.latest_value, 8);
const reach = normalizeMetric("reach", { data: [{ name: "reach", period: "day", values: [{ end_time: "2026-12-18", value: 7 }] }] });
assert.equal(reach.period_total, null);
assert.equal(reach.aggregation, "latest_daily_value");

const key = Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY, "base64");
const iv = crypto.randomBytes(12);
const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
const clear = JSON.stringify({ access_token: "test-token", login_type: "instagram_login", instagram_user_id: "ig-123" });
const ciphertext = Buffer.concat([cipher.update(clear, "utf8"), cipher.final()]);
const envelope = ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(".");
let metricCalls = 0;
let planId = "business";
global.fetch = async input => {
  const url = String(input);
  if (url.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "user-1" }), { status: 200 });
  if (url.includes("/rest/v1/social_accounts")) return new Response(JSON.stringify([{ id: "account-1", client_id: "client-1", external_account_id: "ig-123", account_name: "Demo", scopes: ["instagram_business_manage_insights"], access_token_ciphertext: envelope }]), { status: 200 });
  if (url.includes("/rest/v1/workspace_clients")) return new Response(JSON.stringify([{ id: "client-1", workspace_id: "workspace-1", status: "active" }]), { status: 200 });
  if (url.includes("/rest/v1/workspace_members")) return new Response(JSON.stringify([{ role: "owner" }]), { status: 200 });
  if (url.includes("/rest/v1/workspace_subscriptions")) return new Response(JSON.stringify([{ plan_id: planId, status: "active", grace_period_end: null }]), { status: 200 });
  if (url.includes("graph.instagram.com")) {
    metricCalls++;
    const metric = new URL(url).searchParams.get("metric");
    return new Response(JSON.stringify({ data: [{ name: metric, period: "day", values: [{ end_time: "2026-12-18", value: 5 }] }] }), { status: 200 });
  }
  if (url.includes("/rest/v1/audit_events")) return new Response("[]", { status: 201 });
  throw new Error("Unexpected request: " + url);
};
(async () => {
  const response = await handler({ httpMethod: "GET", headers: { authorization: "Bearer test" }, queryStringParameters: { account_id: "account-1", days: "7" } });
  assert.equal(response.statusCode, 200);
  const body = JSON.parse(response.body);
  assert.equal(body.metrics.length, 9);
  assert.equal(body.source, "Meta Instagram Insights API");
  assert.equal(metricCalls, 9);
  planId = "growth";
  const upgrade = await handler({ httpMethod: "GET", headers: { authorization: "Bearer test" }, queryStringParameters: { account_id: "account-1", days: "7" } });
  assert.equal(upgrade.statusCode, 402);
  const upgradeBody = JSON.parse(upgrade.body);
  assert.equal(upgradeBody.code, "PLAN_UPGRADE_REQUIRED");
  assert.equal(upgradeBody.upgrade.recommended_plan.id, "business");
  assert.equal(metricCalls, 9, "Growth plan must be blocked before calling Instagram Insights API");
  const denied = await handler({ httpMethod: "GET", headers: { authorization: "Bearer test" }, queryStringParameters: {} });
  assert.equal(denied.statusCode, 400);
  process.stdout.write("Instagram Insights tests passed.\\n");
})().catch(error => { console.error(error); process.exitCode = 1; });
