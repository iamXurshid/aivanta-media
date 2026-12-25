"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
const originalFetch = global.fetch;
const calls = [];
let configured = true;
global.fetch = async (url, options = {}) => {
  const target = String(url);
  calls.push({ target, options });
  const body = JSON.parse(options.body || "{}");
  if (target.includes("/rpc/aivanta_get_elevenlabs_video_rate")) {
    return new Response(JSON.stringify(configured ? {
      model: body.p_model, resolution: body.p_resolution,
      duration_secs: body.p_duration_secs, generate_audio: body.p_generate_audio,
      estimated_usd: 0.22, rate_id: "11111111-1111-4111-8111-111111111111", billing_basis: "verified test plan"
    } : null), { status: 200 });
  }
  if (target.includes("/rpc/aivanta_reserve_ai_cost")) return new Response(JSON.stringify({ ok: true }), { status: 200 });
  if (target.includes("/rpc/aivanta_mark_ai_cost_uncertain")) return new Response(JSON.stringify({ ok: true }), { status: 200 });
  if (target.includes("/rpc/aivanta_release_confirmed_elevenlabs_video_cost")) return new Response(JSON.stringify({ ok: true, released: true }), { status: 200 });
  return new Response(JSON.stringify({ message: "Unexpected request: " + target }), { status: 500 });
};

(async () => {
  try {
    const guard = require("../netlify/functions/_shared/ai-cost-guard");
    const rate = await guard.getElevenLabsVideoRate("veo-3.1-fast-generate-001", "720p", 8, true);
    assert.equal(rate.estimated_usd, 0.22);
    const lookup = calls.find(x => x.target.includes("aivanta_get_elevenlabs_video_rate"));
    assert.deepEqual(JSON.parse(lookup.options.body), {
      p_model: "veo-3.1-fast-generate-001", p_resolution: "720p",
      p_duration_secs: 8, p_generate_audio: true
    });

    configured = false;
    await assert.rejects(
      guard.getElevenLabsVideoRate("veo-3.1-fast-generate-001", "720p", 8, true),
      error => error.code === "ELEVENLABS_VIDEO_RATE_NOT_CONFIGURED" && error.status === 503
    );
    configured = true;
    await guard.reserveAiCost("workspace-1", "creative-video-scene:job-1", 0.22, "elevenlabs", "veo|720p|8s|audio", "elevenlabs_video_cost_rates", rate.rate_id);
    const reserveCall = calls.find(x => x.target.includes("/rpc/aivanta_reserve_ai_cost"));\n    assert.equal(JSON.parse(reserveCall.options.body).p_rate_version_id, rate.rate_id);\n    await guard.markAiCostUncertain("workspace-1", "creative-video-scene:job-1", "ELEVENLABS_CHARGE_AWAITING_VERIFICATION");
    await guard.releaseConfirmedVideoCost("workspace-1", "creative-video-scene:job-failed");

    const source = fs.readFileSync(path.join(__dirname, "../netlify/functions/creative-studio.js"), "utf8");
    const lookupIndex = source.indexOf("getElevenLabsVideoRate(VIDEO_MODEL");
    const reserveIndex = source.indexOf("reserveAiCost(workspaceId,videoCostReference");
    const dispatchIndex = source.indexOf('elevenlabs("",{method:"POST",body:{', reserveIndex);
    assert.ok(lookupIndex >= 0 && reserveIndex > lookupIndex && dispatchIndex > reserveIndex,
      "exact rate lookup and budget reservation must happen before ElevenLabs provider dispatch");
    assert.match(source, /markAiCostUncertain\(workspaceId,videoCostReference,"ELEVENLABS_CHARGE_AWAITING_VERIFICATION"\)/);
    assert.match(source, /releaseConfirmedVideoCost\(workspaceId,"creative-video-scene:"\+job\.id\)/);
    assert.match(source, /releaseAiCost\(workspaceId,"creative-video-scene:"\+job\?\.id,"ELEVENLABS_REJECTED_BEFORE_GENERATION"\)/);
    assert.match(source, /FAILED_VIDEO_STATES\.has\(state\)/);
    for (const state of ["timeout","model_error","moderated","invalid_parameters","dependency_failed","charging_failed","internal_error"]) {
      assert.ok(source.includes("\"" + state + "\""), "documented terminal provider state must be handled: " + state);
    }
    console.log("PASS: ElevenLabs video exact-tuple pricing, fail-closed lookup, preflight reservation, uncertain retention and confirmed-failure release.");
  } finally {
    global.fetch = originalFetch;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
