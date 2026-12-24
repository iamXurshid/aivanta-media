"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const plans = fs.readFileSync("netlify/functions/_shared/billing-plans.js", "utf8");
const usage = fs.readFileSync("netlify/functions/_shared/usage-limits.js", "utf8");
const summary = fs.readFileSync("netlify/functions/plan-usage-summary.js", "utf8");
const migration = fs.readFileSync("supabase/migrations/202612220007_monthly_ai_request_quota.sql", "utf8");
assert.match(plans, /monthly_ai_requests: 100/);
assert.match(plans, /monthly_ai_requests: 400/);
assert.match(plans, /monthly_ai_requests: 1200/);
assert.match(usage, /reserveAiRequest/);
assert.match(usage, /reserveUsage\(workspaceId, "monthly_ai_requests", 1, referenceKey\)/);
assert.match(summary, /monthly_ai_requests: 0/);
assert.match(summary, /monthly_ai_requests/);
assert.match(migration, /workspace_usage_events_metric_check/);
assert.match(migration, /monthly_ai_requests/);
assert.match(migration, /for update/i);
assert.match(migration, /grant execute on function public\.aivanta_reserve_usage[\s\S]*to service_role/i);
for (const path of ["agent-worker.js","brand-os.js","brand-strategy.js","marketing-copilot.js","marketing-content.js","social-ai-crud.js","creative-studio.js"]) {
 const source=fs.readFileSync("netlify/functions/"+path,"utf8");
 assert.match(source,/reserveAiRequest/,`${path} must meter AI requests`);
}
console.log("Monthly AI request quota checks passed.");
