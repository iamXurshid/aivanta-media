"use strict";

// Proposed billing plans, credit weights, and usage-limit calculations.
// DEMO / TEST MODE ONLY: real payment processing is intentionally disabled.
const LIVE_PAYMENTS_ENABLED = false;

const PLANS = Object.freeze({
  free: Object.freeze({
    id: "free",
    name: "Free",
    monthly_usd: 0,
    demo_proposal: true,
    monthly_credits: 50,
    limits: Object.freeze({
      workspaces: 1,
      clients: 1,
      social_accounts: 1,
      monthly_images: 10,
      monthly_video_minutes: 0,
      monthly_agent_runs: 20
    })
  }),
  starter: Object.freeze({
    id: "starter",
    name: "Starter",
    monthly_usd: 19,
    demo_proposal: true,
    monthly_credits: 300,
    limits: Object.freeze({
      workspaces: 1,
      clients: 3,
      social_accounts: 5,
      monthly_images: 60,
      monthly_video_minutes: 5,
      monthly_agent_runs: 150
    })
  }),
  growth: Object.freeze({
    id: "growth",
    name: "Growth",
    monthly_usd: 49,
    demo_proposal: true,
    monthly_credits: 1200,
    limits: Object.freeze({
      workspaces: 3,
      clients: 15,
      social_accounts: 20,
      monthly_images: 250,
      monthly_video_minutes: 25,
      monthly_agent_runs: 600
    })
  }),
  agency: Object.freeze({
    id: "agency",
    name: "Agency",
    monthly_usd: 149,
    demo_proposal: true,
    monthly_credits: 5000,
    limits: Object.freeze({
      workspaces: 15,
      clients: 75,
      social_accounts: 100,
      monthly_images: 1000,
      monthly_video_minutes: 120,
      monthly_agent_runs: 3000
    })
  })
});

const CREDIT_COSTS = Object.freeze({
  image_generation: 5,
  video_minute: 25,
  agent_run: 2,
  social_publish: 1
});

function getPlan(planId) {
  const key = String(planId || "").toLowerCase().trim();
  return Object.prototype.hasOwnProperty.call(PLANS, key) ? PLANS[key] : null;
}

function calculateCreditUsage(usage = {}) {
  let total = 0;
  const breakdown = {};
  for (const [action, unitCost] of Object.entries(CREDIT_COSTS)) {
    const raw = usage[action] ?? 0;
    const count = Number(raw);
    if (!Number.isFinite(count) || count < 0) {
      throw new RangeError("Invalid usage count for " + action);
    }
    const cost = Math.ceil(count * unitCost);
    breakdown[action] = { count, unit_cost: unitCost, credits: cost };
    total += cost;
  }
  return { total_credits: total, breakdown };
}

function checkUsageAllowance(planId, currentUsage = {}, requested = {}) {
  const plan = getPlan(planId);
  if (!plan) return { ok: false, reason: "unknown_plan" };

  const creditCheck = calculateCreditUsage({
    image_generation: (currentUsage.monthly_images || 0) + (requested.monthly_images || 0),
    video_minute: (currentUsage.monthly_video_minutes || 0) + (requested.monthly_video_minutes || 0),
    agent_run: (currentUsage.monthly_agent_runs || 0) + (requested.monthly_agent_runs || 0),
    social_publish: (currentUsage.social_publishes || 0) + (requested.social_publishes || 0)
  });

  const exceeded = [];
  for (const [metric, limit] of Object.entries(plan.limits)) {
    const nextVal = Number(currentUsage[metric] || 0) + Number(requested[metric] || 0);
    if (!Number.isFinite(nextVal) || nextVal < 0) {
      return { ok: false, reason: "invalid_usage_value", metric };
    }
    if (nextVal > limit) {
      exceeded.push({ metric, limit, requested_total: nextVal });
    }
  }

  const remainingCredits = Math.max(0, plan.monthly_credits - creditCheck.total_credits);
  const creditsExceeded = creditCheck.total_credits > plan.monthly_credits;

  return {
    ok: exceeded.length === 0 && !creditsExceeded,
    demo_mode: !LIVE_PAYMENTS_ENABLED,
    plan: plan.id,
    credits_used: creditCheck.total_credits,
    credits_limit: plan.monthly_credits,
    credits_remaining: remainingCredits,
    credits_exceeded: creditsExceeded,
    exceeded_limits: exceeded
  };
}

function previewPlanChange(fromPlanId, toPlanId, daysRemainingInCycle = 0, cycleDays = 30) {
  const fromPlan = getPlan(fromPlanId);
  const toPlan = getPlan(toPlanId);
  if (!fromPlan || !toPlan) throw new Error("Unknown plan id.");
  if (!Number.isFinite(cycleDays) || cycleDays <= 0) throw new RangeError("Invalid cycleDays.");
  const clampedDays = Math.max(0, Math.min(cycleDays, Number(daysRemainingInCycle) || 0));
  const deltaUsd = toPlan.monthly_usd - fromPlan.monthly_usd;
  const proratedUsd = Math.round(((deltaUsd * clampedDays) / cycleDays) * 100) / 100;
  return {
    demo_mode: !LIVE_PAYMENTS_ENABLED,
    live_payments_enabled: LIVE_PAYMENTS_ENABLED,
    from_plan: fromPlan.id,
    to_plan: toPlan.id,
    direction: deltaUsd > 0 ? "upgrade" : deltaUsd < 0 ? "downgrade" : "same",
    monthly_delta_usd: deltaUsd,
    prorated_preview_usd: proratedUsd,
    new_monthly_credits: toPlan.monthly_credits
  };
}

module.exports = {
  LIVE_PAYMENTS_ENABLED,
  PLANS,
  CREDIT_COSTS,
  getPlan,
  calculateCreditUsage,
  checkUsageAllowance,
  previewPlanChange
};
