"use strict";

// AIVANTA plan catalog. Free and paid entitlements are the single source of truth.
// Payments remain disabled until a verified payment provider and merchant account are configured.
function isLivePaymentsEnabled() {
  return String(process.env.AIVANTA_LIVE_PAYMENTS_ENABLED || "").trim().toLowerCase() === "true";
}
const LIVE_PAYMENTS_ENABLED = isLivePaymentsEnabled();

// activation_usd: one-time fee on the first invoice. It is 0 while AIVANTA sells without an activation fee.
const PLANS = Object.freeze({
  free: Object.freeze({
    id: "free", name: "FREE", activation_usd: 0, monthly_usd: 0,
    limits: Object.freeze({ monthly_videos: 0, monthly_images: 0, monthly_stories: 0, monthly_ai_requests: 10, brands: 1 }),
    features: Object.freeze(["1 Brand Profile", "10 AI texts per month", "Free local SVG logo editor", "Custom logo colors and typography", "SVG and PNG downloads"])
  }),
  starter: Object.freeze({
    id: "starter", name: "STARTER", activation_usd: 0, monthly_usd: 49,
    limits: Object.freeze({ monthly_videos: 10, monthly_images: 50, monthly_stories: 30, monthly_ai_requests: 100, brands: 1 }),
    features: Object.freeze(["AI copywriter", "Content strategy", "Social media agent"])
  }),
  growth: Object.freeze({
    id: "growth", name: "GROWTH", activation_usd: 0, monthly_usd: 99,
    limits: Object.freeze({ monthly_videos: 30, monthly_images: 150, monthly_stories: 90, monthly_ai_requests: 400, brands: 3 }),
    features: Object.freeze(["All marketing agents", "Competitor analysis", "Automated social publishing", "Analytics and reports"])
  }),
  business: Object.freeze({
    id: "business", name: "BUSINESS", activation_usd: 0, monthly_usd: 249,
    limits: Object.freeze({ monthly_videos: 80, monthly_images: 400, monthly_stories: 240, monthly_ai_requests: 1200, brands: 10 }),
    features: Object.freeze(["All AI agents", "Advanced analytics", "Multi-account management", "Priority AI generation"])
  })
});


const PLAN_ORDER = Object.freeze(["free", "starter", "growth", "business"]);
const FEATURE_REQUIREMENTS = Object.freeze({
  ai_generation: Object.freeze({ minimum_plan: "free", label: "AI generation" }),
  social_publishing: Object.freeze({ minimum_plan: "growth", label: "Automated social publishing" }),
  marketing_analytics: Object.freeze({ minimum_plan: "growth", label: "Marketing analytics and reports" }),
  competitor_analysis: Object.freeze({ minimum_plan: "growth", label: "Competitor analysis" }),
  multi_account_management: Object.freeze({ minimum_plan: "business", label: "Multi-account management" }),
  advanced_analytics: Object.freeze({ minimum_plan: "business", label: "Advanced analytics" }),
  priority_generation: Object.freeze({ minimum_plan: "business", label: "Priority AI generation" }),
  custom_ai_agents: Object.freeze({ minimum_plan: "business", label: "Custom AI agents" })
});
const METRIC_FEATURES = Object.freeze({
  monthly_ai_requests: "AI generation",
  monthly_images: "AI image generation",
  monthly_videos: "AI video generation",
  monthly_stories: "AI story generation",
  brands: "Additional Brand Profiles"
});
function recommendedPlanFor(planId, metric) {
  const current = PLAN_ORDER.indexOf(String(planId || "").toLowerCase());
  if (current < 0) return null;
  // A second brand is only available from Growth; Starter also includes one.
  const minimum = metric === "brands" && current === 0 ? 2 : current + 1;
  const next = Math.max(minimum, 1);
  return PLAN_ORDER[next] ? PLANS[PLAN_ORDER[next]] : null;
}

function getPlan(planId) {
  const key = String(planId || "").toLowerCase().trim();
  return Object.prototype.hasOwnProperty.call(PLANS, key) ? PLANS[key] : null;
}

function checkUsageAllowance(planId, currentUsage = {}, requested = {}) {
  const plan = getPlan(planId);
  if (!plan) return { ok: false, reason: "unknown_plan" };
  const exceeded = [];
  for (const [metric, limit] of Object.entries(plan.limits)) {
    const current = Number(currentUsage[metric] || 0);
    const add = Number(requested[metric] || 0);
    const next = current + add;
    if (!Number.isFinite(current) || !Number.isFinite(add) || current < 0 || add < 0) {
      return { ok: false, reason: "invalid_usage_value", metric };
    }
    if (next > limit) exceeded.push({ metric, limit, requested_total: next });
  }
  return { ok: exceeded.length === 0, demo_mode: !isLivePaymentsEnabled(), plan: plan.id, exceeded_limits: exceeded };
}

function previewPlanChange(fromPlanId, toPlanId, daysRemainingInCycle = 0, cycleDays = 30) {
  const fromPlan = getPlan(fromPlanId);
  const toPlan = getPlan(toPlanId);
  if (!fromPlan || !toPlan) throw new Error("Unknown plan id.");
  if (!Number.isFinite(cycleDays) || cycleDays <= 0) throw new RangeError("Invalid cycleDays.");
  const days = Math.max(0, Math.min(cycleDays, Number(daysRemainingInCycle) || 0));
  const delta = toPlan.monthly_usd - fromPlan.monthly_usd;
  return {
    demo_mode: !isLivePaymentsEnabled(),
    live_payments_enabled: LIVE_PAYMENTS_ENABLED,
    from_plan: fromPlan.id,
    to_plan: toPlan.id,
    direction: delta > 0 ? "upgrade" : delta < 0 ? "downgrade" : "same",
    activation_fee_usd: toPlan.activation_usd,
    monthly_delta_usd: delta,
    prorated_preview_usd: Math.round(delta * days / cycleDays * 100) / 100
  };
}

function isPaidPlan(planId) { const plan = getPlan(planId); return Boolean(plan && plan.monthly_usd > 0); }

module.exports = { LIVE_PAYMENTS_ENABLED, isLivePaymentsEnabled, PLANS, PLAN_ORDER, FEATURE_REQUIREMENTS, METRIC_FEATURES, getPlan, isPaidPlan, recommendedPlanFor, checkUsageAllowance, previewPlanChange };
