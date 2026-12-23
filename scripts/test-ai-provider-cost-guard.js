"use strict";
const assert = require("node:assert/strict");
const {
  estimateAiCostUsd, actualAiCostUsd
} = require("../netlify/functions/_shared/ai-cost-guard");

const rates = { input_cost_per_1m_usd: 0.5, output_cost_per_1m_usd: 2 };
assert.equal(estimateAiCostUsd(1000, 2000, rates), 0.005625);
assert.equal(actualAiCostUsd(1000, 2000, rates), 0.0045);
assert.throws(() => estimateAiCostUsd(100, 1000, {}), /pricing.*configured/i);
assert.throws(() => estimateAiCostUsd(-1, 1000, rates), /pricing.*configured/i);
assert.throws(() => actualAiCostUsd(100, -1, rates), /priced.*configured/i);

const fs = require("node:fs");
const worker = fs.readFileSync(require("node:path").join(__dirname, "../netlify/functions/agent-worker.js"), "utf8");
assert.match(worker, /reserveAiCost\(run\.workspace_id/);
assert.match(worker, /settleAiCost\(run\.workspace_id/);
assert.match(worker, /markAiCostUncertain\(run\.workspace_id/);
assert.match(worker, /releaseAiCost\(run\.workspace_id/);
assert.match(worker, /maxOutputTokens/);
assert.match(worker, /usage\.promptTokenCount/);

const migration = fs.readFileSync(require("node:path").join(__dirname, "../supabase/migrations/202612220008_workspace_ai_cost_guard.sql"), "utf8");
const runbook = fs.readFileSync(require("node:path").join(__dirname, "../docs/ai-provider-cost-guard.md"), "utf8");
assert.ok(runbook.includes("202612220008_workspace_ai_cost_guard.sql"));
assert.ok(runbook.includes("202612220009_elevenlabs_video_cost_rates.sql"));
assert.ok(runbook.includes("202612220010_video_render_cost_rates.sql"));
assert.ok(runbook.includes("Final staging acceptance checklist"));
assert.ok(!runbook.includes("ElevenLabs video generation is not yet covered"));
assert.ok(!runbook.includes("This phase meters the scheduled Gemini"));

for (const rpc of ["aivanta_reserve_ai_cost", "aivanta_settle_ai_cost", "aivanta_release_ai_cost", "aivanta_mark_ai_cost_uncertain"]) {
  assert.match(migration, new RegExp("function public\\." + rpc));
}
assert.match(migration, /status in \('reserved','uncertain'\)/);
assert.match(migration, /for update/i);
console.log("AI provider cost guard checks passed.");
