"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");

const catalog = fs.readFileSync("netlify/functions/_shared/billing-plans.js", "utf8");
const limits = fs.readFileSync("netlify/functions/_shared/usage-limits.js", "utf8");
const migration = fs.readFileSync("supabase/migrations/202612220007_monthly_ai_request_quota.sql", "utf8");
const menu = fs.readFileSync("site-menu.js", "utf8");
const summary = fs.readFileSync("netlify/functions/plan-usage-summary.js", "utf8");

for (const [plan, allowance] of [["starter",100],["growth",400],["business",1200]]) {
  const section = catalog.slice(catalog.indexOf(plan + ": Object.freeze("));
  assert.match(section, new RegExp("monthly_ai_requests\\s*:\\s*" + allowance));
  assert.match(migration, new RegExp("when '" + plan + "' then[\\s\\S]{0,300}monthly_ai_requests' then " + allowance));
}
assert.match(limits, /async function reserveAiRequest/);
assert.match(limits, /monthly_ai_requests/);
assert.match(migration, /for update/);
assert.ok(migration.includes("on conflict(workspace_id,metric,reference_key) do nothing"), "reservation must be idempotent");
assert.match(summary, /monthly_ai_requests/);
assert.match(menu, /monthly_ai_requests/);

const metered = [
  "brand-os.js",
  "brand-strategy.js",
  "marketing-copilot.js",
  "social-ai-crud.js",
  "marketing-content.js",
  "creative-studio.js",
  "agent-worker.js"
];
for (const file of metered) {
  const source = fs.readFileSync("netlify/functions/" + file, "utf8");
  assert.match(source, /reserveAiRequest/, file + " must reserve AI request quota");
}
const creative = fs.readFileSync("netlify/functions/creative-studio.js", "utf8");
const copilot = fs.readFileSync("netlify/functions/marketing-copilot.js", "utf8");
const worker = fs.readFileSync("netlify/functions/agent-worker.js", "utf8");
assert.match(worker, /reserveAiRequest\(run\.workspace_id,\s*"agent-run:"\s*\+\s*run\.id\)/, "agent retries must reuse one logical-run quota reservation");
assert.doesNotMatch(worker, /agent-run:.*attempt:/, "agent retries must not consume additional monthly AI request quota");
const videoBatch = fs.readFileSync("netlify/functions/video-batch-worker.js", "utf8");
const marketingContent = fs.readFileSync("netlify/functions/marketing-content.js", "utf8");
assert.ok(creative.indexOf("if(!clean(body.brief,5000))") < creative.indexOf("await reserveAiRequest(client.workspace_id,"), "video plan brief must be validated before quota reservation");
assert.ok(copilot.indexOf("const prompt = [") < copilot.indexOf("await reserveAiRequest(client.workspace_id,"), "copilot must build its snapshot and prompt before reserving quota");
assert.match(worker, /quotaBlocked = \["limit_exceeded", "subscription_inactive"\]/, "agent worker must not retry plan-quota denials");
assert.match(summary, /async function fetchAllRows/);
assert.match(summary, /refusing to show partial totals/);
assert.match(videoBatch, /reserveUsage\(workspaceId,"monthly_videos",1,idempotency\)/, "video batch worker must reserve each clip before provider submission");
assert.match(videoBatch, /releaseUsage\(workspaceId,"monthly_videos",idempotency\)/, "confirmed rejected video submissions must release the reservation");
assert.match(creative, /releaseUsage\(client\.workspace_id,"monthly_images",imageUsageKey\)/, "failed image generation must release its media quota");
assert.match(creative, /releaseUsage\(workspaceId,"monthly_videos",idempotencyKey\)/, "confirmed rejected direct video submissions must release their media quota");
assert.match(creative, /providerRequestStarted:r\.status===408\|\|r\.status>=500/, "direct video provider timeouts must remain reserved for reconciliation");
assert.match(videoBatch, /providerRequestStarted:r\.status===408\|\|r\.status>=500/, "batch video provider timeouts must remain reserved for reconciliation");
assert.match(creative, /const uncertain=Boolean\(providerJobId\)\|\|error\.providerRequestStarted===true/);
assert.match(videoBatch, /const uncertain=error\.providerRequestStarted===true/);
assert.match(marketingContent, /releaseStoryReservation\(\)/, "failed story generation must release its story quota");
assert.match(marketingContent, /releaseUsage\(storyWorkspaceId, "monthly_stories", key\)/, "story quota release must target the reserved workspace and metric");
console.log("Monthly AI request quota wiring checks passed for " + metered.length + " server functions.");
