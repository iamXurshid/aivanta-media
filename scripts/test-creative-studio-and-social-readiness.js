"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key-do-not-leak";
process.env.SUPABASE_ANON_KEY = "test-anon-key";
process.env.GEMINI_API_KEY = "test-gemini-key-do-not-leak";
process.env.YOUTUBE_CLIENT_ID = "test-yt-client-id";
process.env.YOUTUBE_CLIENT_SECRET = "test-yt-client-secret";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const ROOT = path.join(__dirname, "..");
const creativeStudio = require("../netlify/functions/creative-studio");
const socialOAuthStatus = require("../netlify/functions/social-oauth-status");

async function main() {
  const geminiRequests = [];
  let geminiMode = "ok";
  let assetSeq = 1;
  const workspaceId = "00000000-0000-4000-8000-000000000099";
  const rateId = "11111111-1111-4111-8111-111111111111";
  const usage = new Map();
  const costs = new Map();
  const reservations = [];
  const releases = [];
  let usageMode = "ok";

  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    const method = (init.method || "GET").toUpperCase();
    const jsonRes = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

    if (url.includes("/auth/v1/user")) {
      return jsonRes({ id: "user-1", email: "creator@aivanta.test", role: "authenticated" });
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      assert.ok([...costs.values()].includes("reserved"), "provider cost must be reserved before calling Gemini");
      assert.ok(usage.size > 0, "image usage must be reserved before calling Gemini");
      const parsed = JSON.parse(init.body || "{}");
      geminiRequests.push(parsed);
      if (geminiMode === "quota") {
        return jsonRes({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for metric" } }, 429);
      }
      const tinyPng = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");
      return jsonRes({
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 1120, thoughtsTokenCount: 0, totalTokenCount: 1220 },
        candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: tinyPng } }] } }]
      });
    }
    if (url.includes("/storage/v1/object/sign/")) {
      // Phase 4: Storage signs exactly the requested object, so echo that path.
      const signedPath = url.split("/storage/v1/object/sign/")[1].split("?")[0];
      return jsonRes({ signedURL: "/object/sign/" + signedPath + "?token=abc" });
    }
    if (url.includes("/storage/v1/object/aivanta-creative-assets/")) {
      return jsonRes({ Key: "aivanta-creative-assets/mock.png" }, 200);
    }
    const p = url.replace(process.env.SUPABASE_URL + "/rest/v1/", "");
    // Plan usage and AI cost guards: contracts from supabase/migrations.
    if (p.startsWith("rpc/")) {
      assert.equal(method, "POST");
      assert.equal(init.headers.Authorization, "Bearer " + process.env.SUPABASE_SERVICE_ROLE_KEY);
      const b = JSON.parse(init.body);
      const keys = (...expected) => assert.deepEqual(Object.keys(b).sort(), expected.sort());
      const workspaceKeys = (...expected) => { keys("p_workspace_id", ...expected); assert.equal(b.p_workspace_id, workspaceId); };
      if (p === "rpc/aivanta_reserve_usage") {
        workspaceKeys("p_metric", "p_units", "p_reference_key");
        assert.equal(b.p_metric, "monthly_images");
        assert.equal(b.p_units, 1);
        assert.match(b.p_reference_key, /^image:[0-9a-f-]{36}$/);
        assert.ok(!reservations.includes(b.p_reference_key), "each generation uses a new reservation");
        reservations.push(b.p_reference_key);
        if (usageMode === "inactive") return jsonRes({ ok: false, reason: "subscription_inactive" });
        if (usageMode === "limit") return jsonRes({ ok: false, reason: "limit_exceeded", metric: b.p_metric, used: 50, requested: 1, limit: 50, remaining: 0 });
        usage.set(b.p_reference_key, b.p_units);
        return jsonRes({ ok: true, plan: "starter", used: usage.size, limit: 50, status: "active", grace_period_end: null });
      }
      if (p === "rpc/aivanta_release_usage") {
        workspaceKeys("p_metric", "p_reference_key");
        assert.equal(b.p_metric, "monthly_images");
        assert.ok(usage.has(b.p_reference_key));
        const units = usage.get(b.p_reference_key);
        usage.delete(b.p_reference_key);
        releases.push(b.p_reference_key);
        return jsonRes({ ok: true, released: true, units });
      }
      if (p === "rpc/aivanta_get_ai_provider_rate") {
        keys("p_provider", "p_model");
        assert.deepEqual(b, { p_provider: "gemini", p_model: "gemini-3.1-flash-image" });
        return jsonRes({ provider: b.p_provider, model: b.p_model, input_cost_per_1m_usd: 0.5, output_cost_per_1m_usd: 60, max_output_tokens: 2520, rate_id: rateId, effective_from: "2026-01-01T00:00:00Z", effective_until: null });
      }
      if (p === "rpc/aivanta_reserve_ai_cost") {
        workspaceKeys("p_reference_key", "p_provider", "p_model", "p_estimated_usd", "p_rate_catalog", "p_rate_version_id");
        assert.match(b.p_reference_key, /^creative-image:job-\d+$/);
        assert.equal(b.p_provider, "gemini");
        assert.equal(b.p_model, "gemini-3.1-flash-image");
        assert.equal(b.p_rate_catalog, "ai_provider_model_rates");
        assert.equal(b.p_rate_version_id, rateId);
        assert.ok(b.p_estimated_usd > 0 && b.p_estimated_usd <= 100);
        assert.ok(!costs.has(b.p_reference_key));
        costs.set(b.p_reference_key, "reserved");
        return jsonRes({ ok: true, event_id: "cost-" + costs.size, reserved_usd: b.p_estimated_usd, budget_usd: 10, committed_usd: b.p_estimated_usd, rate_catalog: b.p_rate_catalog, rate_version_id: rateId });
      }
      if (p === "rpc/aivanta_settle_ai_cost") {
        workspaceKeys("p_reference_key", "p_actual_usd", "p_input_tokens", "p_output_tokens");
        assert.equal(costs.get(b.p_reference_key), "reserved");
        assert.equal(b.p_input_tokens, 100);
        assert.equal(b.p_output_tokens, 1120);
        const expectedCost = (100 * 0.5 + 1120 * 60) / 1000000;
        assert.ok(Math.abs(b.p_actual_usd - expectedCost) < 0.000001, "unexpected settled cost: " + b.p_actual_usd);
        costs.set(b.p_reference_key, "settled");
        return jsonRes({ ok: true, actual_usd: b.p_actual_usd, committed_usd: b.p_actual_usd, budget_usd: 10, budget_exceeded_after_settlement: false });
      }
      if (p === "rpc/aivanta_release_ai_cost") {
        workspaceKeys("p_reference_key", "p_error_code");
        assert.equal(costs.get(b.p_reference_key), "reserved");
        assert.equal(b.p_error_code, "GEMINI_REJECTED_429");
        costs.set(b.p_reference_key, "released");
        return jsonRes({ ok: true, released: true });
      }
    }
    if (p.startsWith("workspace_subscriptions?")) {
      assert.equal(method, "GET");
      assert.equal(new URL(url).searchParams.get("workspace_id"), "eq." + workspaceId);
      return jsonRes([{ plan_id: "starter", status: usageMode === "inactive" ? "cancelled" : "active" }]);
    }
    if (p.startsWith("workspace_clients?")) {
      return jsonRes([{ id: "00000000-0000-4000-8000-000000000011", workspace_id: workspaceId, name: "Demo Client", status: "active", brand_profile: {} }]);
    }
    if (p.startsWith("workspace_members?")) {
      return jsonRes([{ role: "owner" }]);
    }
    if (p === "brand_assets" && method === "POST") {
      const b = JSON.parse(init.body);
      return jsonRes([{ id: "asset-" + (assetSeq++), ...b }], 201);
    }
    if (p.startsWith("brand_assets?") && method === "PATCH") return jsonRes([]);
    if (p === "creative_generation_jobs" && method === "POST") return jsonRes([{ id: "job-" + assetSeq }], 201);
    if (p.startsWith("creative_generation_jobs?") && method === "PATCH") return jsonRes([]);
    if (p.startsWith("audit_events") && method === "POST") return jsonRes([{ id: "aud-1" }], 201);
    throw new Error("Unexpected fetch: " + method + " " + url);
  };

  const authHeaders = { Authorization: "Bearer valid-jwt", "Content-Type": "application/json" };

  // 1. Generate 1:1 image (mocked)
  const r1 = await creativeStudio.handler({
    httpMethod: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      client_id: "client-1",
      action: "generate_image",
      title: "Square Launch Ad",
      asset_type: "ad_creative",
      aspect_ratio: "1:1",
      prompt: "Minimalist black and violet SaaS launch hero graphic with clean typography"
    })
  }, {});
  assert.equal(r1.statusCode, 201);
  assert.equal(geminiRequests[0].generationConfig.imageConfig.aspectRatio, "1:1");
  assert.ok(JSON.parse(r1.body).asset.preview_url.includes("/storage/v1/object/sign/"));

  // 2. Generate 4:5 portrait image (mocked)
  const r2 = await creativeStudio.handler({
    httpMethod: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      client_id: "client-1",
      action: "generate_image",
      title: "Portrait Feed Ad",
      asset_type: "social_template",
      aspect_ratio: "4:5",
      prompt: "Vertical 4:5 product showcase in AIVANTA black and violet visual identity"
    })
  }, {});
  assert.equal(r2.statusCode, 201);
  assert.equal(geminiRequests[1].generationConfig.imageConfig.aspectRatio, "4:5");

  // 3. Invalid aspect ratio rejected with 400 (0 Gemini calls)
  const callsBeforeBadRatio = geminiRequests.length;
  const rBadRatio = await creativeStudio.handler({
    httpMethod: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      client_id: "client-1",
      action: "generate_image",
      title: "Bad Ratio",
      asset_type: "ad_creative",
      aspect_ratio: "21:9",
      prompt: "A prompt long enough to pass the 20 character validation check"
    })
  }, {});
  assert.equal(rBadRatio.statusCode, 400);
  assert.equal(geminiRequests.length, callsBeforeBadRatio);

  // 4. Gemini quota error returns HTTP 429 with clear non-technical message
  geminiMode = "quota";
  const rQuota = await creativeStudio.handler({
    httpMethod: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      client_id: "client-1",
      action: "generate_image",
      title: "Quota Test",
      asset_type: "ad_creative",
      aspect_ratio: "1:1",
      prompt: "A prompt long enough to test Gemini 429 quota exhaustion handling"
    })
  }, {});
  assert.equal(rQuota.statusCode, 429);
  const quotaBody = JSON.parse(rQuota.body);
  assert.match(quotaBody.error, /quota/i);
  assert.equal(reservations.length, 3, "invalid aspect ratio must not reserve usage");
  assert.deepEqual(releases, [reservations[2]], "only the rejected provider request releases usage");
  assert.deepEqual([...usage.keys()], reservations.slice(0, 2));
  assert.deepEqual([...costs.values()], ["settled", "settled", "released"]);

  // Plan enforcement blocks generation before any provider call.
  for (const [mode, status, code] of [["limit", 429, "PLAN_LIMIT_REACHED"], ["inactive", 402, "subscription_inactive"]]) {
    usageMode = mode;
    const before = geminiRequests.length;
    const denied = await creativeStudio.handler({
      httpMethod: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        client_id: "client-1",
        action: "generate_image",
        title: "Blocked image",
        aspect_ratio: "1:1",
        prompt: "A prompt long enough to test plan usage enforcement"
      })
    }, {});
    assert.equal(denied.statusCode, status, denied.body);
    assert.equal(JSON.parse(denied.body).code, code);
    assert.equal(geminiRequests.length, before);
  }
  usageMode = "ok";

  // 5. UI HTML & JS checks: 1:1, 4:5, Download link, Edit & regenerate button
  const html = fs.readFileSync(path.join(ROOT, "creative-studio.html"), "utf8");
  const js = fs.readFileSync(path.join(ROOT, "creative-studio.js"), "utf8");
  assert.match(html, /value="1:1"/);
  assert.match(html, /value="4:5"/);
  assert.match(js, /Download/);
  assert.match(js, /data-regenerate-asset/);
  // No real image editing exists (no edit_image action), so the button must not claim to edit.
  assert.doesNotMatch(js, /Edit &amp; regenerate/);
  assert.match(js, /Reuse prompt \(new image\)/);

  // 6. Social OAuth status: Telegram bot-token readiness + YouTube OAuth preserved + other platforms documented/safe
  const rOAuth = await socialOAuthStatus.handler({
    httpMethod: "GET",
    headers: { ...authHeaders, host: "aivanta-news.netlify.app" },
    queryStringParameters: { client_id: "00000000-0000-4000-8000-000000000011" }
  }, {});
  assert.equal(rOAuth.statusCode, 200, "social-oauth-status failed: " + rOAuth.body);
  const oauthBody = JSON.parse(rOAuth.body);
  assert.ok(oauthBody.providers, "providers map present");
  assert.equal(oauthBody.providers.telegram.app_configured, true, "Telegram needs no developer app");
  assert.equal(oauthBody.providers.telegram.ready, true, "Telegram ready with encryption+db");
  assert.equal(oauthBody.providers.youtube.app_configured, true, "YouTube OAuth preserved");
  assert.equal(oauthBody.providers.tiktok.app_configured, false, "Unconfigured platform stays false without invented credentials");

  // 7. Social integrations readiness doc covers all 8 platforms
  const doc = fs.readFileSync(path.join(ROOT, "docs/social-integrations-readiness.md"), "utf8");
  for (const plat of ["YouTube", "Instagram", "Facebook", "Threads", "TikTok", "LinkedIn", "X", "Telegram"]) {
    assert.ok(doc.includes(plat), "docs/social-integrations-readiness.md must document " + plat);
  }

  console.log("PASS: Creative Studio (1:1, 4:5, quota 429, download, regenerate) & Social readiness (Telegram, YouTube, 8-platform docs) tests (7/7)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
