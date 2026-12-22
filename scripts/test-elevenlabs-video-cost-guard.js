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
      estimated_usd: 0.22, billing_basis: "verified test plan"
    } : null), { status: 200 });
  }
  if (target.includes("/rpc/aivanta_get_elevenlabs_tts_rate")) return new Response(JSON.stringify(configured ? { model: body.p_model, output_format: body.p_output_format, usd_per_1000_characters: 0.02, billing_basis: "verified test plan" } : null), { status: 200 });
  if (target.includes("/rpc/aivanta_get_video_render_rate")) return new Response(JSON.stringify(configured ? { runner_label: body.p_runner_label, render_mode: body.p_render_mode, usd_per_runner_minute: 0.01, estimated_runner_minutes_per_output_minute: 2, billing_basis: "verified test runner plan" } : null), { status: 200 });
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
    const ttsRate = await guard.getElevenLabsTtsRate("eleven_multilingual_v2", "mp3_44100_128");
    assert.equal(ttsRate.usd_per_1000_characters, 0.02);
    assert.equal(guard.estimateElevenLabsTtsCostUsd(2000, ttsRate), 0.05);
    const renderRate = await guard.getVideoRenderRate("ubuntu-latest", "final");
    assert.equal(renderRate.usd_per_runner_minute, 0.01);
    assert.equal(guard.estimateVideoRenderCostUsd(60, renderRate), 0.025);
    configured = false;
    await assert.rejects(guard.getElevenLabsTtsRate("eleven_multilingual_v2", "mp3_44100_128"),
      error => error.code === "ELEVENLABS_TTS_RATE_NOT_CONFIGURED");
    await assert.rejects(guard.getVideoRenderRate("ubuntu-latest", "final"),
      error => error.code === "VIDEO_RENDER_RATE_NOT_CONFIGURED");
    configured = true;
    await guard.reserveAiCost("workspace-1", "creative-video-scene:job-1", 0.22, "elevenlabs", "veo|720p|8s|audio");
    await guard.markAiCostUncertain("workspace-1", "creative-video-scene:job-1", "ELEVENLABS_CHARGE_AWAITING_VERIFICATION");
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
    const batchWorker = fs.readFileSync(path.join(__dirname, "../netlify/functions/video-batch-worker.js"), "utf8");
    const batchRate = batchWorker.indexOf('getElevenLabsVideoRate(VIDEO_MODEL');
    const batchReserve = batchWorker.indexOf('reserveAiCost(workspaceId,videoCostReference');
    const batchDispatch = batchWorker.indexOf('provider("",{method:"POST"', batchReserve);
    assert.ok(batchRate >= 0 && batchReserve > batchRate && batchDispatch > batchReserve,
      "batch worker must reserve video cost before provider dispatch");

    const renderWorker = fs.readFileSync(path.join(__dirname, "../automation/video-render-worker.mjs"), "utf8");
    const renderRateIndex = renderWorker.indexOf('getVideoRenderRate(RENDER_RUNNER_LABEL');
    const renderReserveIndex = renderWorker.indexOf('reserveAiCost(workspaceId,renderCostReference');
    const ttsRateIndex = renderWorker.indexOf('getElevenLabsTtsRate(ttsModel');
    const ttsReserveIndex = renderWorker.indexOf('reserveAiCost(workspaceId,ttsCostReference');
    const ttsDispatchIndex = renderWorker.indexOf('generateVoiceover(narration,directory');
    assert.ok(renderRateIndex >= 0 && renderReserveIndex > renderRateIndex,
      "final render runner cost must be configured and reserved before render work");
    assert.ok(ttsRateIndex >= 0 && ttsReserveIndex > ttsRateIndex && ttsDispatchIndex > ttsReserveIndex,
      "TTS rate and reservation must precede paid voiceover generation");
    console.log("PASS: ElevenLabs video + TTS and GitHub Actions render rates, fail-closed lookup, pre-dispatch reservations and uncertain billing retention.");
  } finally {
    global.fetch = originalFetch;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
