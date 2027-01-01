"use strict";
// Wave 5.3: monthly_ai_requests quota release.
// The Supabase RPC mock below follows the database contract:
//   - legacy  (before 20261229090000): aivanta_release_usage rejects monthly_ai_requests with invalid_request
//   - fixed   (after  20261229090000): aivanta_release_usage deletes the reservation row by (workspace, metric, reference_key)
// No network, no provider and no database is contacted.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key-not-real";
process.env.SUPABASE_ANON_KEY = "test-anon-key";
process.env.GEMINI_API_KEY = "test-gemini-key-not-real";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const ROOT = path.join(__dirname, "..");
const read = p => fs.readFileSync(path.join(ROOT, p), "utf8");

let checks = 0;
function ok(cond, msg) { assert.ok(cond, msg); checks++; }
function eq(a, b, msg) { assert.equal(a, b, msg); checks++; }

// ---------- migration / rollback contract ----------
const MIG = "supabase/migrations/20261229090000_release_monthly_ai_requests.sql";
const RB = "supabase/rollback/rollback_20261229090000_release_monthly_ai_requests.sql";
const OLD = "supabase/migrations/202612220006_release_confirmed_failed_usage.sql";
const mig = read(MIG), rb = read(RB), old = read(OLD);
ok(/p_metric not in \('monthly_videos','monthly_images','monthly_stories','monthly_ai_requests','brands'\)/.test(mig), "migration must allow monthly_ai_requests");
ok(/p_metric not in \('monthly_videos','monthly_images','monthly_stories','brands'\)/.test(old), "historical release migration must stay unchanged");
const migNames = fs.readdirSync(path.join(ROOT, "supabase/migrations")).filter(n => n.endsWith(".sql")).sort();
// Later, unrelated migrations are allowed. Verify ordering against the migrations
// that existed when this migration was introduced.
const quotaMigration = path.basename(MIG);
ok(migNames.includes(quotaMigration), "monthly AI quota release migration must exist");
for (const predecessor of [
  path.basename(OLD),
  "202612220007_monthly_ai_request_quota.sql",
  "20261225042744_monthly_ai_request_quota_preserve_subscription_lifecycle.sql",
  "20261227140000_video_batch_scene_create_atomic.sql"
]) {
  ok(migNames.includes(predecessor), "earlier migration must exist: " + predecessor);
  ok(predecessor < quotaMigration, "quota release migration must be after earlier migration: " + predecessor);
}
const quotaVersions = migNames.map(n => n.split("_")[0]);
eq(quotaVersions.filter(v => v === quotaMigration.split("_")[0]).length, 1, "quota release migration version must be unique");
const redefining = migNames.filter(n => /function\s+public\.aivanta_release_usage/i.test(read("supabase/migrations/" + n)));
assert.deepEqual(redefining, ["202612220006_release_confirmed_failed_usage.sql", "20261229090000_release_monthly_ai_requests.sql"]); checks++;
for (const needle of [
  "create or replace function public.aivanta_release_usage(\n  p_workspace_id uuid,\n  p_metric text,\n  p_reference_key text\n) returns jsonb",
  "security definer",
  "set search_path = ''",
  "for update;",
  "revoke all on function public.aivanta_release_usage(uuid,text,text) from public, anon, authenticated;",
  "grant execute on function public.aivanta_release_usage(uuid,text,text) to service_role;"
]) ok(mig.includes(needle), "migration must preserve: " + needle);
ok(!/drop function|alter function/i.test(mig), "migration must not drop or alter the function signature");
const rbBody = rb.split("\n").slice(5).join("\n");
eq(rbBody, old, "rollback must restore the previous definition verbatim");

// ---------- in-memory ledger implementing the RPC contract ----------
const ledger = new Map(); // key workspace|metric|ref -> units
let contract = "fixed";
let releaseMode = "normal"; // normal | http_error
const releaseCalls = [];
const k = (w, m, r) => w + "|" + m + "|" + r;
function reserveRpc(b) {
  const key = k(b.p_workspace_id, b.p_metric, b.p_reference_key);
  if (ledger.has(key)) return { ok: true, duplicate: true };
  ledger.set(key, b.p_units || 1);
  return { ok: true, plan: "growth", used: usedUnits(b.p_workspace_id, b.p_metric), limit: 400 };
}
function releaseRpc(b) {
  const allowed = contract === "fixed"
    ? ["monthly_videos", "monthly_images", "monthly_stories", "monthly_ai_requests", "brands"]
    : ["monthly_videos", "monthly_images", "monthly_stories", "brands"];
  if (!b.p_workspace_id || !allowed.includes(b.p_metric) || !b.p_reference_key || b.p_reference_key.trim().length < 8)
    return { ok: false, reason: "invalid_request" };
  const key = k(b.p_workspace_id, b.p_metric, b.p_reference_key);
  if (!ledger.has(key)) return { ok: true, released: false, reason: "reservation_not_found" };
  const units = ledger.get(key); ledger.delete(key);
  return { ok: true, released: true, units };
}
function usedUnits(w, m) {
  let n = 0; for (const [key, u] of ledger) if (key.startsWith(w + "|" + m + "|")) n += u; return n;
}

let scenario = { rate: "ok", budget: "ok", gemini: "ok" };
let geminiCalls = 0;
const unexpected = [];
const jsonRes = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  const method = (init.method || "GET").toUpperCase();
  if (url.includes("/auth/v1/user")) return jsonRes({ id: "user-1", email: "qa@aivanta.test", role: "authenticated" });
  if (url.includes("generativelanguage.googleapis.com")) {
    geminiCalls++;
    if (scenario.gemini === "network") throw new TypeError("fetch failed: simulated network error");
    if (scenario.gemini === "reject400") return jsonRes({ error: { code: 400, message: "Request contains an invalid argument." } }, 400);
    if (scenario.gemini === "notfound") return jsonRes({ error: { code: 404, message: "model not found" } }, 404);
    return jsonRes({
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 60, thoughtsTokenCount: 0 },
      candidates: [{ content: { parts: [{ text: JSON.stringify({
        title: "Three speaking tips", caption: "Try these simple speaking exercises today.", cta: "Join a trial lesson.",
        hashtags: ["EnglishLearning", "SpeakingTips", "Study"],
        executive_summary: "Delivery is stable.", health: "healthy",
        priorities: [1, 2, 3].map(i => ({ title: "P" + i, reason: "R", action: "A", effort: "Low", impact: "High", composer_brief: "" })),
        missing_information: [], next_7_days: ["a", "b", "c"],
        positioning: "Positioning", value_proposition: "Value", audience_segments: [{ name: "A", needs: "N", message: "M" }],
        scenes: [{ scene_number: 1, duration_seconds: 60, visual_description: "City intro", image_or_video_prompt: "City intro" }],
        script_outline: [{ title: "Intro", duration_seconds: 60, narration: "Welcome" }]
      }) }] } }]
    });
  }
  if (url.includes("/storage/v1/")) return jsonRes({ Key: "ok", signedURL: "/object/sign/x" });
  const p = url.replace(process.env.SUPABASE_URL + "/rest/v1/", "");
  if (p.startsWith("rpc/aivanta_reserve_usage")) return jsonRes(reserveRpc(JSON.parse(init.body || "{}")));
  if (p.startsWith("rpc/aivanta_release_usage")) {
    const b = JSON.parse(init.body || "{}");
    releaseCalls.push(b);
    if (releaseMode === "http_error") return jsonRes({ message: "simulated rpc failure" }, 500);
    return jsonRes(releaseRpc(b));
  }
  if (p.startsWith("rpc/aivanta_get_ai_provider_rate")) {
    if (scenario.rate === "missing") return jsonRes(null);
    const model = JSON.parse(init.body || "{}").p_model;
    return jsonRes({ provider: "gemini", model, input_cost_per_1m_usd: 0.5, output_cost_per_1m_usd: 3, max_output_tokens: 4096, rate_id: "11111111-1111-4111-8111-111111111111" });
  }
  if (p.startsWith("rpc/aivanta_reserve_ai_cost")) return jsonRes(scenario.budget === "exceeded" ? { ok: false, reason: "cost_budget_exceeded" } : { ok: true });
  if (p.startsWith("rpc/aivanta_settle_ai_cost") || p.startsWith("rpc/aivanta_release_ai_cost") || p.startsWith("rpc/aivanta_mark_ai_cost_uncertain")) return jsonRes({ ok: true });
  if (p.startsWith("workspace_clients?")) return jsonRes([{ id: "client-1", workspace_id: "workspace-1", name: "Test Brand", status: "active",
    brand_profile: { business_name: "Test Brand", language: "Uzbek", industry: "Education", description: "Language school", target_audience: "Students", brand_voice: "Friendly" } }]);
  if (p.startsWith("workspace_members?")) return jsonRes([{ role: "owner" }]);
  if (p.startsWith("workspace_subscriptions?")) return jsonRes([{ plan_id: "growth", status: "active", grace_period_end: null }]);
  if (p.startsWith("marketing_strategies?")) return jsonRes([{ version: 1, strategy: { positioning: "Practical", content_pillars: [], calendar_30_days: [] } }]);
  if (p.startsWith("marketing_campaigns?")) return jsonRes([{ id: "campaign-1", name: "Spring", objective: "Enquiries", brief: "Promote", status: "active" }]);
  if (/^(marketing_posts|social_accounts|marketing_publications|marketing_content_calendar|brand_assets\?)/.test(p) && method === "GET") return jsonRes([]);
  if (p === "brand_assets" && method === "POST") return jsonRes([{ id: "asset-1", ...JSON.parse(init.body || "{}") }], 201);
  if (p.startsWith("brand_assets") && method === "PATCH") return jsonRes([]);
  if (p === "creative_generation_jobs" && method === "POST") return jsonRes([{ id: "job-1" }], 201);
  if (p.startsWith("creative_generation_jobs") && method === "PATCH") return jsonRes([]);
  if (p === "marketing_posts" && method === "POST") return jsonRes([{ id: "post-1", ...JSON.parse(init.body || "{}") }], 201);
  if (p.startsWith("audit_events")) return jsonRes([{ id: "audit-1" }], 201);
  if (method === "GET") return jsonRes([]);
  if (method === "POST" || method === "PATCH") return jsonRes([], 201);
  unexpected.push(method + " " + p);
  return jsonRes([]);
};

const errors = [];
const origError = console.error;
console.error = (...a) => { errors.push(a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ")); };

const { releaseUsage } = require("../netlify/functions/_shared/usage-limits");

async function main() {
  // ---------- releaseUsage unit contract ----------
  ledger.clear(); contract = "legacy";
  ledger.set(k("workspace-1", "monthly_ai_requests", "unit:legacy:0001"), 1);
  let r = await releaseUsage("workspace-1", "monthly_ai_requests", "unit:legacy:0001");
  eq(r.ok, false, "legacy contract rejects monthly_ai_requests");
  eq(r.reason, "invalid_request", "legacy reason");
  eq(usedUnits("workspace-1", "monthly_ai_requests"), 1, "legacy: quota stays consumed");
  ok(errors.some(e => /release was rejected/.test(e) && /invalid_request/.test(e)), "ok:false must be logged");

  ledger.clear(); contract = "fixed"; errors.length = 0;
  ledger.set(k("workspace-1", "monthly_ai_requests", "unit:fixed:00001"), 1);
  r = await releaseUsage("workspace-1", "monthly_ai_requests", "unit:fixed:00001");
  eq(r.ok, true, "fixed contract releases monthly_ai_requests"); eq(r.released, true, "released true");
  eq(usedUnits("workspace-1", "monthly_ai_requests"), 0, "quota returned");
  r = await releaseUsage("workspace-1", "monthly_ai_requests", "unit:fixed:00001");
  eq(r.ok, true, "double release is ok"); eq(r.released, false, "double release is a no-op");
  eq(usedUnits("workspace-1", "monthly_ai_requests"), 0, "double release does not change usage");
  for (const m of ["monthly_videos", "monthly_images", "monthly_stories", "brands"]) {
    ledger.set(k("workspace-1", m, "unit:other:" + m), 1);
    r = await releaseUsage("workspace-1", m, "unit:other:" + m);
    eq(r.released, true, m + " still released");
  }
  r = await releaseUsage("workspace-1", "unknown_metric", "unit:unknown:0001");
  eq(r.ok, false, "unknown metric rejected");
  r = await releaseUsage("", "monthly_ai_requests", "unit:fixed:00002");
  eq(r.ok, false, "missing workspace rejected locally");
  releaseMode = "http_error";
  r = await releaseUsage("workspace-1", "monthly_ai_requests", "unit:fixed:00003");
  eq(r.ok, false, "RPC transport failure is surfaced, not thrown"); eq(r.reason, "release_request_failed", "transport failure reason");
  releaseMode = "normal";
  ok(errors.some(e => /release request failed/.test(e)), "transport failure logged");
  ok(!errors.some(e => /test-service-key|Bearer/.test(e)), "logs must not contain credentials");

  // ---------- handler paths for the 5 functions ----------
  const handlers = {
    "marketing-content": { mod: require("../netlify/functions/marketing-content"), event: () => ({ httpMethod: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ client_id: "client-1", content_type: "post", brief: "Promote weekend speaking club for students" }) }) },
    "marketing-copilot": { mod: require("../netlify/functions/marketing-copilot"), event: () => ({ httpMethod: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ client_id: "client-1" }) }) },
    "social-ai-crud": { mod: require("../netlify/functions/social-ai-crud"), event: () => ({ httpMethod: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ action: "ai_create_draft", client_id: "client-1", brief: "Promote weekend speaking club" }) }) },
    "brand-strategy": { mod: require("../netlify/functions/brand-strategy"), event: () => ({ httpMethod: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ action: "generate_strategy_part", client_id: "client-1", part: "positioning" }) }) },
    "creative-studio": { mod: require("../netlify/functions/creative-studio"), event: () => ({ httpMethod: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ action: "create_video_plan", client_id: "client-1", brief: "A one minute promotional video for the language school", duration_minutes: 1 }) }) }
  };

  const results = [];
  async function run(name, c, sc) {
    ledger.clear(); releaseCalls.length = 0; errors.length = 0; geminiCalls = 0;
    contract = c; scenario = { rate: "ok", budget: "ok", gemini: "ok", ...sc };
    const h = handlers[name];
    const res = await h.mod.handler(h.event(), {});
    return { status: res.statusCode, used: usedUnits("workspace-1", "monthly_ai_requests"), releases: releaseCalls.filter(x => x.p_metric === "monthly_ai_requests").length, gemini: geminiCalls,
      logged: errors.some(e => /release was rejected/.test(e)) };
  }

  const cases = [
    ["cost not configured (no model rate)", { rate: "missing" }, "released", 0],
    ["spend cap (USD budget exceeded)", { budget: "exceeded" }, "released", 0],
    ["provider network error (uncertain)", { gemini: "network" }, "kept", 1],
    ["provider HTTP 400 rejection (dispatched)", { gemini: "reject400" }, "policy", 1],
    ["success", {}, "kept", 1]
  ];
  for (const name of Object.keys(handlers)) {
    for (const [label, sc, expect] of cases) {
      const legacy = await run(name, "legacy", sc);
      const fixed = await run(name, "fixed", sc);
      results.push({ name, label, legacy, fixed, expect });
    }
  }
  console.error = origError;
  console.log("handler | case | legacy status/used/releases | fixed status/used/releases/gemini");
  for (const x of results) {
    console.log([x.name, x.label, x.legacy.status + "/" + x.legacy.used + "/" + x.legacy.releases, x.fixed.status + "/" + x.fixed.used + "/" + x.fixed.releases + "/" + x.fixed.gemini].join(" | "));
  }
  for (const x of results) {
    const tag = x.name + " / " + x.label;
    eq(x.fixed.status, x.legacy.status, tag + ": user-facing status unchanged by contract");
    if (x.expect === "released") {
      ok(x.fixed.releases >= 1, tag + ": release must be attempted");
      eq(x.fixed.gemini, 0, tag + ": provider must not be called");
      eq(x.fixed.used, 0, tag + ": fixed contract returns the AI request");
      if (x.legacy.releases >= 1) { eq(x.legacy.used, 1, tag + ": legacy contract leaks the AI request"); ok(x.legacy.logged, tag + ": legacy rejection logged"); }
    } else if (x.expect === "policy") {
      // Provider was dispatched and definitively rejected. Record behavior; see report.
      ok(x.fixed.gemini >= 1, tag + ": provider was dispatched");
    } else if (x.label === "success") {
      eq(x.fixed.used, 1, tag + ": successful request stays counted");
      eq(x.fixed.releases, 0, tag + ": success must not release");
    } else {
      eq(x.fixed.used, 1, tag + ": uncertain provider outcome keeps the reservation");
      eq(x.fixed.releases, 0, tag + ": uncertain outcome must not release");
    }
    ok(x.fixed.releases <= 1, tag + ": no double release");
  }
  if (unexpected.length) console.log("unmocked requests seen:", [...new Set(unexpected)].join(", "));
  console.log("Wave 5.3 AI quota release checks passed: " + checks);
}
main().catch(err => { console.error = origError; console.error(err); process.exit(1); });
