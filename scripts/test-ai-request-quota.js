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
console.log("Monthly AI request quota wiring checks passed for " + metered.length + " server functions.");
