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
  let costGuardMode = "ok";
  const costCalls = [];
  let usageReleases = 0;
  let assetSeq = 1;

  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    const method = (init.method || "GET").toUpperCase();
    const jsonRes = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

    if (url.includes("/auth/v1/user")) {
      return jsonRes({ id: "user-1", email: "creator@aivanta.test", role: "authenticated" });
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      const parsed = JSON.parse(init.body || "{}");
      geminiRequests.push(parsed);
      if (geminiMode === "quota") {
        return jsonRes({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for metric" } }, 429);
      }
      if (geminiMode === "video_plan") return jsonRes({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: "One-minute test", scenes: [{ scene_number: 1, duration_seconds: 60, visual_description: "A cinematic city intro", image_or_video_prompt: "A cinematic city intro", voiceover: "Welcome", sound_design: "Ambient", transition: "Fade" }], script_outline: [{ title: "Intro", duration_seconds: 60, narration: "Welcome", on_screen_text: "Hello" }] }) }] } }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 400, thoughtsTokenCount: 20, totalTokenCount: 720 } });
      const tinyPng = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");
      return jsonRes({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: tinyPng } }] } }],
        ...(geminiMode === "no_usage" ? {} : { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 1120, thoughtsTokenCount: 10, totalTokenCount: 1230 } })
      });
    }
    if (url.includes("/storage/v1/object/sign/")) {
      return jsonRes({ signedURL: "/object/sign/aivanta-creative-assets/mock.png?token=abc" });
    }
    if (url.includes("/storage/v1/object/aivanta-creative-assets/")) {
      return jsonRes({ Key: "aivanta-creative-assets/mock.png" }, 200);
    }
    const p = url.replace(process.env.SUPABASE_URL + "/rest/v1/", "");
    if (p.startsWith("rpc/aivanta_reserve_usage")) return jsonRes({ ok: true });
    if (p.startsWith("rpc/aivanta_release_usage")) { usageReleases++; return jsonRes({ ok: true }); }
    if (p.startsWith("rpc/aivanta_get_ai_provider_rate")) {
      const model = JSON.parse(init.body || "{}").p_model;
      costCalls.push({ action: "get_rate", model });
      if (costGuardMode === "no_rate") return jsonRes(null);
      return jsonRes({ provider: "gemini", model, input_cost_per_1m_usd: model === "gemini-3.1-flash-image" ? 0.5 : 0.75, output_cost_per_1m_usd: model === "gemini-3.1-flash-image" ? 60 : 3.75, max_output_tokens: model === "gemini-3.1-flash-image" ? 2520 : 4096 });
    }
    if (p.startsWith("rpc/aivanta_reserve_ai_cost")) {
      costCalls.push({ action: "reserve", ...JSON.parse(init.body || "{}") });
      if (costGuardMode === "budget_exceeded") return jsonRes({ ok: false, reason: "cost_budget_exceeded" });
      return jsonRes({ ok: true });
    }
    if (p.startsWith("rpc/aivanta_settle_ai_cost")) {
      costCalls.push({ action: "settle", ...JSON.parse(init.body || "{}") });
      return jsonRes({ ok: true });
    }
    if (p.startsWith("rpc/aivanta_release_ai_cost")) {
      costCalls.push({ action: "release", ...JSON.parse(init.body || "{}") });
      return jsonRes({ ok: true });
    }
    if (p.startsWith("rpc/aivanta_mark_ai_cost_uncertain")) {
      costCalls.push({ action: "uncertain", ...JSON.parse(init.body || "{}") });
      return jsonRes({ ok: true });
    }
    if (p.startsWith("workspace_clients?")) {
      return jsonRes([{ id: "00000000-0000-4000-8000-000000000011", workspace_id: "00000000-0000-4000-8000-000000000099", name: "Demo Client", status: "active", brand_profile: {} }]);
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
  assert.equal(costCalls.filter(x=>x.action==="reserve").length,2,"each image request must reserve provider cost first");
  assert.equal(costCalls.filter(x=>x.action==="settle").length,2,"each successful image response must settle from usage metadata");
  assert.equal(costCalls.find(x=>x.action==="settle").p_output_tokens,1130,"billable thinking tokens must be included");

  // 3. Video storyboard planning is cost-guarded and capped by the server rate catalog.
  geminiMode = "video_plan";
  const planResponse = await creativeStudio.handler({
    httpMethod: "POST", headers: authHeaders,
    body: JSON.stringify({ client_id: "client-1", action: "create_video_plan", title: "One minute", duration_minutes: 1, format: "YouTube long-form", brief: "Create a one-minute launch video about a responsible AI platform." })
  }, {});
  assert.equal(planResponse.statusCode, 201, planResponse.body);
  const planRequest = geminiRequests[2];
  assert.equal(planRequest.generationConfig.maxOutputTokens, 4096, "text output must not exceed the reserved token cap");
  assert.ok(costCalls.some(x=>x.action==="reserve"&&String(x.p_reference_key).startsWith("creative-video-plan:")));
  assert.ok(costCalls.some(x=>x.action==="settle"&&x.p_output_tokens===420), "video plan token usage should settle including thinking tokens");
  geminiMode = "ok";

  // 4. Invalid aspect ratio rejected with 400 (0 Gemini calls)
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

  // 5. Gemini quota error returns HTTP 429 with clear non-technical message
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
  assert.equal(costCalls.filter(x=>x.action==="release").length,1,"explicit Gemini 429 rejection must release the reservation");
  assert.equal(usageReleases,1,"explicit provider rejection must release the monthly image quota");

  // 6. Missing pricing blocks generation before a provider call.
  const callsBeforeMissingRate = geminiRequests.length;
  costGuardMode = "no_rate";
  geminiMode = "ok";
  const rNoRate = await creativeStudio.handler({
    httpMethod: "POST", headers: authHeaders,
    body: JSON.stringify({ client_id: "client-1", action: "generate_image", title: "Missing Rate", asset_type: "ad_creative", aspect_ratio: "1:1", prompt: "A sufficiently long prompt to exercise missing server-side model pricing" })
  }, {});
  assert.equal(rNoRate.statusCode, 503);
  assert.equal(geminiRequests.length, callsBeforeMissingRate, "provider must not be called without a server-managed rate");
  assert.equal(usageReleases,2,"a pre-provider pricing block must release the image quota reservation");

  // 7. A successful provider response without usage metadata is held as uncertain.
  costGuardMode = "ok";
  geminiMode = "no_usage";
  const rNoUsage = await creativeStudio.handler({
    httpMethod: "POST", headers: authHeaders,
    body: JSON.stringify({ client_id: "client-1", action: "generate_image", title: "Usage Missing", asset_type: "ad_creative", aspect_ratio: "1:1", prompt: "A sufficiently long prompt to exercise missing provider usage metadata" })
  }, {});
  assert.equal(rNoUsage.statusCode, 500);
  assert.ok(costCalls.some(x=>x.action==="uncertain"), "missing usage metadata must keep the reservation uncertain");
  assert.equal(usageReleases,2,"missing provider usage must retain the monthly image quota");

  // 8. A workspace budget ceiling blocks provider dispatch.
  const callsBeforeBudgetBlock = geminiRequests.length;
  geminiMode = "ok";
  costGuardMode = "budget_exceeded";
  const rBudget = await creativeStudio.handler({
    httpMethod: "POST", headers: authHeaders,
    body: JSON.stringify({ client_id: "client-1", action: "generate_image", title: "Budget Block", asset_type: "ad_creative", aspect_ratio: "1:1", prompt: "A sufficiently long prompt to exercise workspace cost budget enforcement" })
  }, {});
  assert.equal(rBudget.statusCode, 429);
  assert.equal(geminiRequests.length, callsBeforeBudgetBlock, "provider must not be called after budget exhaustion");
  assert.equal(usageReleases,3,"budget rejection before provider dispatch must release the image quota");

  // 9. UI HTML & JS checks: 1:1, 4:5, Download link, Edit & regenerate button
  const html = fs.readFileSync(path.join(ROOT, "creative-studio.html"), "utf8");
  const js = fs.readFileSync(path.join(ROOT, "creative-studio.js"), "utf8");
  assert.match(html, /value="1:1"/);
  assert.match(html, /value="4:5"/);
  assert.match(js, /Download/);
  assert.match(js, /data-regenerate-asset/);
  // No real image editing exists (no edit_image action), so the button must not claim to edit.
  assert.doesNotMatch(js, /Edit &amp; regenerate/);
  assert.match(js, /Reuse prompt \(new image\)/);

  // 10. Social OAuth status: Telegram bot-token readiness + YouTube OAuth preserved + other platforms documented/safe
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

  // 11. Social integrations readiness doc covers all 8 platforms
  const doc = fs.readFileSync(path.join(ROOT, "docs/social-integrations-readiness.md"), "utf8");
  for (const plat of ["YouTube", "Instagram", "Facebook", "Threads", "TikTok", "LinkedIn", "X", "Telegram"]) {
    assert.ok(doc.includes(plat), "docs/social-integrations-readiness.md must document " + plat);
  }

  console.log("PASS: Creative Studio (image + storyboard cost reservation/settlement, server output cap, missing-rate fail-closed, uncertain usage, budget cap, quota release) & Social readiness tests passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
