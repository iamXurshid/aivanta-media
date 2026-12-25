"use strict";
const assert = require("node:assert/strict");
process.env.AIVANTA_RUNTIME_CONTEXT = "branch-deploy";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
const calls = [];
global.fetch = async (url, init = {}) => {
  const name = String(url), body = JSON.parse(init.body || "{}"); calls.push({ name, body });
  let value = null;
  if (name.includes("aivanta_get_elevenlabs_tts_rate") && body.p_model !== "missing") value = { model: body.p_model, output_format: body.p_output_format, usd_per_1000_characters: 0.02, rate_id: "11111111-1111-4111-8111-111111111111" };
  if (name.includes("aivanta_get_video_render_rate") && body.p_runner_label !== "missing") value = { runner_label: body.p_runner_label, render_mode: body.p_render_mode, usd_per_runner_minute: 0.5, estimated_runner_minutes_per_output_minute: 2, rate_id: "22222222-2222-4222-8222-222222222222" };
  return new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
};
(async () => {
  const guard = require("../netlify/functions/_shared/ai-cost-guard");
  const tts = await guard.getElevenLabsTtsRate("eleven_multilingual_v2", "mp3_44100_128");
  assert.equal(guard.estimateElevenLabsTtsCostUsd(1000, tts), 0.025);
  const render = await guard.getVideoRenderRate("ubuntu-latest", "final");
  assert.equal(guard.estimateVideoRenderCostUsd(60, render), 1.25);
  assert.equal(guard.estimateVideoRenderCostUsd(60, { usd_per_runner_minute: 0, estimated_runner_minutes_per_output_minute: 2 }), 0);
  const reservationMigration = require("node:fs").readFileSync("supabase/migrations/20261225131000_workspace_ai_cost_guard.sql", "utf8");
  const rateLinkMigration = require("node:fs").readFileSync("supabase/migrations/20261225140300_link_cost_events_to_rate_versions.sql", "utf8");
  assert.match(reservationMigration, /reserved_usd numeric\\(14,8\\) not null check \\(reserved_usd >= 0\\)/,
    "zero-cost included runner reservations must be representable in the ledger");
  assert.match(rateLinkMigration, /p_estimated_usd = 0 and not \\(p_provider = 'github_actions' and p_rate_catalog = 'video_render_cost_rates'\\)/,
    "zero-cost reservations must be restricted to GitHub Actions render rates");
  assert.match(rateLinkMigration, /p_estimated_usd > 0 or r\\.usd_per_runner_minute = 0/,
    "zero-cost render reservations require a verified zero-dollar runner rate");
  await assert.rejects(guard.getElevenLabsTtsRate("missing", "mp3_44100_128"), e => e.code === "ELEVENLABS_TTS_RATE_NOT_CONFIGURED");
  await assert.rejects(guard.getVideoRenderRate("missing", "final"), e => e.code === "VIDEO_RENDER_RATE_NOT_CONFIGURED");
  const fs = require("node:fs");
  const batch = fs.readFileSync("netlify/functions/video-batch-worker.js", "utf8");
  const batchRate = batch.indexOf('const videoRate=await getElevenLabsVideoRate');
  const batchReserve = batch.indexOf('await reserveAiCost(workspaceId,videoCostReference', batchRate);
  const batchDispatch = batch.indexOf('const result=await provider("",{method:"POST"', batchReserve);
  assert.ok(batchRate >= 0 && batchReserve > batchRate && batchDispatch > batchReserve,
    "video batch must reserve verified USD cost before provider dispatch");
  const studio = fs.readFileSync("netlify/functions/creative-studio.js", "utf8");
  const studioRate = studio.indexOf('const videoRate=await getElevenLabsVideoRate');
  const studioReserve = studio.indexOf('await reserveAiCost(workspaceId,videoCostReference', studioRate);
  const studioDispatch = studio.indexOf('const result=await elevenlabs("",{method:"POST"', studioReserve);
  assert.ok(studioRate >= 0 && studioReserve > studioRate && studioDispatch > studioReserve,
    "direct Creative Studio scene generation must reserve before provider dispatch");
  const worker = fs.readFileSync("automation/video-render-worker.mjs", "utf8");
  const renderRateIndex = worker.indexOf('const renderRate=await getVideoRenderRate');
  const renderReserveIndex = worker.indexOf('await reserveAiCost(workspaceId,renderCostReference', renderRateIndex);
  const voiceCallIndex = worker.indexOf('voiceFile=await generateVoiceover');
  const ttsRateIndex = worker.indexOf('const ttsRate=await getElevenLabsTtsRate');
  const ttsReserveIndex = worker.indexOf('await reserveAiCost(workspaceId,ttsCostReference', ttsRateIndex);
  assert.ok(renderRateIndex >= 0 && renderReserveIndex > renderRateIndex && voiceCallIndex > renderReserveIndex,
    "final render must reserve runner cost before media processing");
  assert.ok(ttsRateIndex >= 0 && ttsReserveIndex > ttsRateIndex && voiceCallIndex > ttsReserveIndex,
    "TTS must reserve character cost before the first provider chunk");
  assert.ok(worker.includes("ELEVENLABS_TTS_CHARGE_AWAITING_VERIFICATION"));
  assert.ok(worker.includes("GITHUB_ACTIONS_RENDER_USAGE_AWAITING_BILLING_VERIFICATION"));
  assert.ok(calls.some(x => x.name.includes("aivanta_get_elevenlabs_tts_rate") && x.body.p_output_format === "mp3_44100_128"));
  assert.ok(calls.some(x => x.name.includes("aivanta_get_video_render_rate") && x.body.p_runner_label === "ubuntu-latest"));
  console.log("PASS: ElevenLabs TTS and FFmpeg render rate lookup, fail-closed estimates and pre-dispatch reservations.");
})().catch(error => { console.error(error); process.exit(1); });
