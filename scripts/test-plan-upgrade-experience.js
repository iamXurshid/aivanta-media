"use strict";
const assert = require("node:assert/strict");
const plans = require("../netlify/functions/_shared/billing-plans");
const fs = require("node:fs");
const read = path => fs.readFileSync(path, "utf8");

assert.equal(plans.recommendedPlanFor("free", "monthly_ai_requests").id, "starter");
assert.equal(plans.recommendedPlanFor("starter", "monthly_images").id, "growth");
assert.equal(plans.recommendedPlanFor("growth", "monthly_videos").id, "business");
assert.equal(plans.recommendedPlanFor("business", "monthly_ai_requests"), null);
assert.equal(plans.recommendedPlanFor("free", "brands").id, "growth");
assert.equal(plans.FEATURE_REQUIREMENTS.social_publishing.minimum_plan, "growth");
assert.equal(plans.FEATURE_REQUIREMENTS.marketing_analytics.minimum_plan, "growth");
assert.equal(plans.FEATURE_REQUIREMENTS.custom_ai_agents.minimum_plan, "business");
assert.equal(plans.FEATURE_REQUIREMENTS.multi_account_management.minimum_plan, "business");
assert.equal(plans.FEATURE_REQUIREMENTS.advanced_analytics.minimum_plan, "business");

const usage = read("netlify/functions/_shared/usage-limits.js");
assert.match(usage, /PLAN_UPGRADE_REQUIRED/);
assert.match(usage, /PLAN_LIMIT_REACHED/);
assert.match(usage, /recommended_plan/);
assert.match(usage, /requireFeatureAccess/);

for (const path of [
  "netlify/functions/brand-strategy.js",
  "netlify/functions/brand-os.js",
  "netlify/functions/creative-studio.js",
  "netlify/functions/marketing-content.js",
  "netlify/functions/marketing-copilot.js",
  "netlify/functions/marketing-publisher.js",
  "netlify/functions/marketing-analytics.js",
  "netlify/functions/agent-manager.js",
  "netlify/functions/social-ai-crud.js"
]) {
  const source = read(path);
  assert.match(source, /upgrade:\s*error\.upgrade\s*\|\|\s*undefined/, path + " must return structured upgrade metadata");
}

assert.match(read("netlify/functions/marketing-publisher.js"), /requireFeatureAccess\(access\.workspace_id, "social_publishing"\)/);
assert.match(read("netlify/functions/marketing-publish-worker.js"), /requireFeatureAccess\(policy\.workspace_id, "social_publishing"\)/);
assert.match(read("netlify/functions/marketing-publish-worker.js"), /require\("\.\/\_shared\/usage-limits"\)/);
assert.match(read("netlify/functions/agent-manager.js"), /require\("\.\/\_shared\/usage-limits"\)/);
assert.match(usage, /grace_period_end/);
assert.match(read("netlify/functions/marketing-analytics.js"), /requireFeatureAccess\(access\.workspace_id, "marketing_analytics"\)/);
assert.match(read("netlify/functions/social-account-manager.js"), /requireFeatureAccess\(client\.workspace_id, "multi_account_management"\)/);
assert.match(read("netlify/functions/instagram-insights.js"), /requireFeatureAccess\(access\.workspace_id, "advanced_analytics"\)/);
assert.match(read("netlify/functions/instagram-insights.js"), /upgrade:\s*error\.upgrade\s*\|\|\s*undefined/);
assert.match(read("netlify/functions/social-account-manager.js"), /upgrade:\s*error\.upgrade\s*\|\|\s*undefined/);
assert.match(read("netlify/functions/social-account-manager.js"), /upgradeContext\(workspaceId, "brands", created\)/);
assert.match(read("netlify/functions/social-account-manager.js"), /PLAN_LIMIT_REACHED/);
assert.match(read("netlify/functions/marketing-publisher.js"), /requireFeatureAccess\(access\.workspace_id, "multi_account_management"\)/);
assert.match(read("netlify/functions/marketing-publish-worker.js"), /requireFeatureAccess\(policy\.workspace_id, "multi_account_management"\)/);
assert.match(read("netlify/functions/agent-manager.js"), /requireFeatureAccess\(String\(body\.workspace_id\), "custom_ai_agents"\)/);
assert.match(read("i18n.js"), /Joriy tarifingizda \{feature\} mavjud emas/);
assert.match(read("i18n.js"), /В ваш текущий тариф не входит функция/);
assert.match(read("i18n.js"), /AI rasm yaratish/);
assert.match(read("i18n.js"), /Генерация изображений ИИ/);
assert.match(read("i18n.js"), /Oyiga \{price\}/);
assert.match(read("i18n.js"), /\{price\} \/ мес\./);
assert.doesNotMatch(read("i18n.js"), /\\]\\s*\\n\\s*\\n\\s*\\[/, "translation rows must be comma-separated; adjacent arrays can silently become property lookups");
assert.match(read("i18n.js"), /installPlanUpgradeInterceptor/);
assert.match(read("i18n.js"), /aivanta-plan-upgrade/);
assert.match(read("i18n.js"), /return new Response\(JSON\.stringify\(payload\)/);
assert.match(read("i18n.js"), /payload\.error = window\.AIVANTA_I18N/);
console.log("Smart plan access and upgrade recommendation checks passed.");
