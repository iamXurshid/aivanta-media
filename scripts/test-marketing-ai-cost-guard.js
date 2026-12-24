"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const brand = fs.readFileSync("netlify/functions/brand-strategy.js", "utf8");
const copilot = fs.readFileSync("netlify/functions/marketing-copilot.js", "utf8");
const social = fs.readFileSync("netlify/functions/social-ai-crud.js", "utf8");
assert.ok(brand.includes('require("./_shared/ai-cost-guard")'));
assert.equal((brand.match(/requestAiProviderWithCostGuard\(\{/g) || []).length, 2,
  "both Brand Strategy generation routes must use the shared USD cost guard");
assert.equal((brand.match(/:generateContent\?key=/g) || []).length, 2,
  "both Brand Strategy provider calls must be inside the guarded request callbacks");
assert.ok(brand.includes('releaseUsage(client.workspace_id,"monthly_ai_requests",aiRequestKey)'),
  "Brand Strategy must release monthly request quota when no paid dispatch can occur");
assert.ok(brand.includes('AI_COST_OUTCOME_UNCERTAIN'), "ambiguous provider outcomes must not fall through to a second model");
assert.ok(brand.includes("AI_COST_UNCERTAIN_MARK_FAILED"), "failed uncertainty reconciliation must also stop model fallback");
assert.ok(brand.includes("COST_RESERVATION_FAILED"), "reservation failures must not trigger model fallback");
assert.ok(social.includes("COST_RESERVATION_FAILED"), "Social AI must not retry another model after reservation failures");
assert.ok(copilot.includes('require("./_shared/ai-cost-guard")'));
assert.ok(copilot.includes("requestAiProviderWithCostGuard({"));
assert.ok(copilot.includes('releaseUsage(client.workspace_id, "monthly_ai_requests", aiRequestKey)'));
assert.ok(copilot.includes("AI_COST_OUTCOME_UNCERTAIN"));
assert.ok(social.includes('require("./_shared/ai-cost-guard")'));
assert.ok(social.includes("requestAiProviderWithCostGuard({"));
assert.ok(social.includes("callGeminiJson(prompt, client.workspace_id, action)"));
assert.equal((social.match(/:generateContent\?key=/g) || []).length, 1,
  "Social AI CRUD provider calls must be centralized in one guarded helper");
assert.ok(social.includes('releaseUsage(workspaceId, "monthly_ai_requests", requestKey)'));
assert.ok(social.includes("AI_COST_OUTCOME_UNCERTAIN"));
console.log("PASS: Brand Strategy, Marketing Copilot and Social AI CRUD use the shared cost guard.");
