"use strict";
const assert = require("node:assert/strict");
const { estimateAiCostUsd, estimateInputTokensConservatively, actualAiCostUsd } = require("../netlify/functions/_shared/ai-cost-guard");
const rates = { input_cost_per_1m_usd: 0.5, output_cost_per_1m_usd: 2 };
assert.equal(estimateAiCostUsd(1000, 2000, rates), 0.005625);
assert.equal(estimateInputTokensConservatively("hello", 0), 5);
assert.equal(estimateInputTokensConservatively("Salom, dunyo! Привет мир! 你好", 0),
  Buffer.byteLength("Salom, dunyo! Привет мир! 你好", "utf8"));
assert.equal(estimateInputTokensConservatively({ caption: "O'zbekcha", tags: ["你好", "тест"] }, 0),
  Buffer.byteLength(JSON.stringify({ caption: "O'zbekcha", tags: ["你好", "тест"] }), "utf8"));
assert.equal(estimateInputTokensConservatively("prompt"), Buffer.byteLength("prompt", "utf8") + 1024);
assert.throws(() => estimateInputTokensConservatively("prompt", -1), /overhead/i);

assert.equal(actualAiCostUsd(1000, 2000, rates), 0.0045);
assert.throws(() => estimateAiCostUsd(100, 1000, {}), /pricing.*configured/i);
assert.throws(() => estimateAiCostUsd(-1, 1000, rates), /pricing.*configured/i);
assert.throws(() => actualAiCostUsd(100, -1, rates), /priced.*configured/i);
const fs = require("node:fs");
const migration = fs.readFileSync("supabase/migrations/20261224150100_workspace_ai_cost_guard.sql", "utf8");
for (const rpc of ["aivanta_reserve_ai_cost", "aivanta_settle_ai_cost", "aivanta_release_ai_cost", "aivanta_mark_ai_cost_uncertain"]) {
  assert.match(migration, new RegExp("function public\\." + rpc));
}
assert.match(migration, /status in \('reserved','uncertain'\)/);
assert.match(migration, /for update/i);
const worker = fs.readFileSync("netlify/functions/agent-worker.js", "utf8");
for (const marker of [
  "reserveAiCost(run.workspace_id",
  'reserveAiRequest(run.workspace_id, "agent-run:" + run.id)',
  "settleAiCost(run.workspace_id",
  "markAiCostUncertain(run.workspace_id",
  "releaseAiCost(run.workspace_id",
  "maxOutputTokens",
  "status !== 408",
  "AI_COST_ALREADY_SETTLED",
  "AI_COST_SETTLEMENT_FAILED",
  "AI_COST_OUTCOME_UNCERTAIN",
  "GEMINI_PROVIDER_REJECTED"
]) assert.ok(worker.includes(marker), "agent worker must include " + marker);
console.log("AI provider cost guard core checks passed.");

const sharedGuard = fs.readFileSync("netlify/functions/_shared/ai-cost-guard.js", "utf8");
assert.match(sharedGuard, /requestAiProviderWithCostGuard/);
assert.match(sharedGuard, /markAiCostUncertain\(workspaceId, referenceKey/);
assert.match(sharedGuard, /settleAiCost\(workspaceId, referenceKey/);
const brandOs = fs.readFileSync("netlify/functions/brand-os.js", "utf8");
assert.match(brandOs, /requestAiProviderWithCostGuard/);
assert.match(brandOs, /maxOutputTokens:8192/);
assert.match(brandOs, /Ambiguous 408\/5xx outcomes/);

const marketingContent = fs.readFileSync("netlify/functions/marketing-content.js", "utf8");
assert.match(marketingContent, /requestAiProviderWithCostGuard/);
assert.match(marketingContent, /maxOutputTokens: 1100/);

const videoRateMigration = fs.readFileSync("supabase/migrations/20261224150102_elevenlabs_video_cost_rates.sql", "utf8");
const renderRateMigration = fs.readFileSync("supabase/migrations/20261224150103_video_render_cost_rates.sql", "utf8");
for (const rpc of ["aivanta_get_elevenlabs_video_rate", "aivanta_release_confirmed_elevenlabs_video_cost"]) {
  assert.match(videoRateMigration, new RegExp("function public\\." + rpc));
}
for (const rpc of ["aivanta_get_elevenlabs_tts_rate", "aivanta_get_video_render_rate"]) {
  assert.match(renderRateMigration, new RegExp("function public\\." + rpc));
}
assert.ok(renderRateMigration.includes("create table if not exists public.elevenlabs_tts_cost_rates"));
assert.ok(renderRateMigration.includes("create table if not exists public.video_render_cost_rates"));

const costRunbook = fs.readFileSync("docs/ai-provider-cost-guard.md", "utf8");
for (const migrationName of [
  "20261224150100_workspace_ai_cost_guard.sql",
  "20261224150101_ai_cost_settlement_serialization.sql",
  "20261224150102_elevenlabs_video_cost_rates.sql",
  "20261224150103_video_render_cost_rates.sql",\n  "20261225140300_link_cost_events_to_rate_versions.sql"
]) assert.ok(costRunbook.includes(migrationName), "runbook must document " + migrationName);
assert.ok(costRunbook.includes("Final staging acceptance checklist"));

for (const route of [
  "Agent Worker", "Brand OS", "Marketing Content", "Brand Strategy",
  "Marketing Copilot", "Social AI CRUD", "Creative Studio"
]) assert.ok(costRunbook.includes(route), "runbook must list guarded route: " + route);
assert.ok(!costRunbook.includes("Apply migrations 008–010"), "runbook must not reference the old migration chain");

const effectiveRateMigration = fs.readFileSync("supabase/migrations/20261225140000_effective_dated_ai_cost_rates.sql", "utf8");
for (const table of ["ai_provider_model_rates", "elevenlabs_video_cost_rates", "elevenlabs_tts_cost_rates", "video_render_cost_rates"]) {
  assert.ok(effectiveRateMigration.includes("alter table public." + table), "effective windows added to " + table);
  assert.ok(effectiveRateMigration.includes(table + "_no_overlap"), "overlap constraint added to " + table);
  assert.ok(effectiveRateMigration.includes(table + "_valid_window"), "validity check added to " + table);
}
assert.ok(effectiveRateMigration.includes("tstzrange(effective_from,effective_until,'[)')"));
assert.ok(effectiveRateMigration.includes("pg_advisory_xact_lock"));
assert.ok(effectiveRateMigration.includes("effective_from<=now()"));
assert.ok(effectiveRateMigration.includes("now()<r.effective_until"));
const immutableRateMigration = fs.readFileSync("supabase/migrations/20261225140200_enforce_immutable_rate_history.sql", "utf8");
assert.ok(immutableRateMigration.includes("rate_history_is_immutable"));
assert.ok(immutableRateMigration.includes("rate_version_can_only_be_closed_once"));
const rateLinkMigration = fs.readFileSync("supabase/migrations/20261225140300_link_cost_events_to_rate_versions.sql", "utf8");
assert.ok(rateLinkMigration.includes("rate_catalog,rate_version_id"));
assert.ok(rateLinkMigration.includes("p_rate_catalog"));
assert.ok(rateLinkMigration.includes("p_rate_version_id"));
assert.ok(rateLinkMigration.includes("rate_version_not_active"));
assert.ok(sharedGuard.includes("p_rate_version_id: rateVersionId"));
for (const worker of [fs.readFileSync("netlify/functions/agent-worker.js", "utf8"), fs.readFileSync("netlify/functions/creative-studio.js", "utf8"), fs.readFileSync("netlify/functions/video-batch-worker.js", "utf8"), fs.readFileSync("automation/video-render-worker.mjs", "utf8")]) {
  assert.ok(worker.includes("rate_id"), "every paid worker must persist the looked-up rate version");
}

for (const table of ["ai_provider_model_rates", "elevenlabs_video_cost_rates", "elevenlabs_tts_cost_rates", "video_render_cost_rates"]) {
  assert.ok(immutableRateMigration.includes("create trigger " + table + "_immutable"), "append-only trigger added to " + table);
}
for (const rpc of [
  "aivanta_save_ai_provider_rate", "aivanta_save_elevenlabs_video_rate",
  "aivanta_save_elevenlabs_tts_rate", "aivanta_save_video_render_rate"
]) assert.match(effectiveRateMigration, new RegExp("function public\\\\." + rpc));


const agentWorker = fs.readFileSync("netlify/functions/agent-worker.js", "utf8");

const renderWorker = fs.readFileSync("automation/video-render-worker.mjs", "utf8");
assert.ok(agentWorker.includes("AI_COST_UNCERTAIN_MARK_FAILED"), "Agent Worker must not retry when cost uncertainty marking fails");
assert.ok(marketingContent.includes("AI_COST_UNCERTAIN_MARK_FAILED"), "Marketing Content must stop model fallback when uncertainty marking fails");
assert.ok(renderWorker.includes("cost_reconciliation_required_after_worker_timeout"), "stale render recovery must not requeue unresolved provider charges");
