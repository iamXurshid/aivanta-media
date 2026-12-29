"use strict";
const { rest } = require("./aivanta");
const { PLANS, METRIC_FEATURES, recommendedPlanFor } = require("./billing-plans");

async function upgradeContext(workspaceId, metric, reservation) {
  let subscription = null;
  try {
    const rows = await rest("workspace_subscriptions?workspace_id=eq." +
      encodeURIComponent(workspaceId) + "&select=plan_id,status&limit=1");
    subscription = rows?.[0] || null;
  } catch (_) {}
  const planId = subscription?.plan_id || null;
  const currentPlan = PLANS[planId] || null;
  const feature = METRIC_FEATURES[metric] || "This feature";
  const isNotIncluded = reservation?.reason === "limit_exceeded" &&
    Number(reservation.limit) === 0;
  const recommended = recommendedPlanFor(planId, metric);
  return {
    reason: isNotIncluded ? "feature_not_included" :
      reservation?.reason === "limit_exceeded" ? "usage_limit_reached" :
      reservation?.reason === "subscription_inactive" ? "subscription_inactive" : "plan_check_failed",
    feature,
    metric,
    current_plan: currentPlan ? {
      id: currentPlan.id, name: currentPlan.name,
      monthly_usd: currentPlan.monthly_usd
    } : { id: planId || "unknown", name: planId || "Unknown" },
    recommended_plan: recommended ? {
      id: recommended.id, name: recommended.name,
      activation_usd: recommended.activation_usd,
      monthly_usd: recommended.monthly_usd
    } : null,
    usage: reservation?.reason === "limit_exceeded" ? {
      used: Number(reservation.used || 0),
      limit: Number(reservation.limit || 0),
      remaining: Number(reservation.remaining || 0)
    } : null,
    plan_url: "/pricing.html" + (recommended ? "?recommended=" + encodeURIComponent(recommended.id) : "")
  };
}

/**
 * Atomically reserves plan quota before calling an external AI/provider.
 * A rejected reservation carries structured upgrade metadata for the localized UI.
 */
async function reserveUsage(workspaceId, metric, units = 1, referenceKey) {
  if (!workspaceId || !referenceKey) {
    const error = new Error("Usage reservation requires workspace and idempotency reference.");
    error.status = 400;
    throw error;
  }
  const result = await rest("rpc/aivanta_reserve_usage", {
    method: "POST",
    body: JSON.stringify({
      p_workspace_id: workspaceId,
      p_metric: metric,
      p_units: units,
      p_reference_key: String(referenceKey).slice(0, 200)
    })
  });
  const reservation = Array.isArray(result) ? result[0] : result;
  if (!reservation || reservation.ok !== true) {
    const upgrade = await upgradeContext(workspaceId, metric, reservation);
    const featureLocked = upgrade.reason === "feature_not_included";
    const error = new Error(
      featureLocked
        ? "This feature is not included in your current plan."
        : reservation?.reason === "limit_exceeded"
          ? `Your monthly ${metric.replace(/^monthly_/, "").replace(/_/g, " ")} allowance has been reached.`
          : reservation?.reason === "subscription_inactive"
            ? "An active AIVANTA subscription is required to use this feature."
            : "Could not verify AIVANTA plan usage. The operation was blocked for safety."
    );
    error.status = featureLocked ? 402 :
      reservation?.reason === "limit_exceeded" ? 429 :
      reservation?.reason === "subscription_inactive" ? 402 : 503;
    error.code = featureLocked ? "PLAN_UPGRADE_REQUIRED" :
      reservation?.reason === "limit_exceeded" ? "PLAN_LIMIT_REACHED" :
      reservation?.reason || "USAGE_RESERVATION_FAILED";
    error.details = reservation || null;
    error.upgrade = upgrade;
    throw error;
  }
  return reservation;
}

/**
 * Releases a reservation only after the provider reports a terminal failure.
 * Unknown/pending provider outcomes must never be released.
 */
async function releaseUsage(workspaceId, metric, referenceKey) {
  if (!workspaceId || !referenceKey) {
    console.error("Usage reservation release skipped:", { metric, reason: "invalid_request" });
    return { ok: false, released: false, reason: "invalid_request" };
  }
  let release;
  try {
    const result = await rest("rpc/aivanta_release_usage", {
      method: "POST",
      body: JSON.stringify({
        p_workspace_id: workspaceId,
        p_metric: metric,
        p_reference_key: String(referenceKey).slice(0, 200)
      })
    });
    release = Array.isArray(result) ? result[0] : result;
  } catch (error) {
    // A failed release must never replace the caller's own response.
    console.error("Usage reservation release request failed:", { metric, message: error?.message || String(error) });
    return { ok: false, released: false, reason: "release_request_failed" };
  }
  if (!release || release.ok !== true) {
    // Previously an ok:false answer (for example invalid_request for monthly_ai_requests)
    // was returned silently and the quota stayed consumed.
    console.error("Usage reservation release was rejected:", { metric, reason: release?.reason || "empty_response" });
    return release && typeof release === "object"
      ? { ...release, ok: false, released: false }
      : { ok: false, released: false, reason: "empty_response" };
  }
  return release;
}

/** One metered AI operation, independent from media-generation quotas. */
async function reserveAiRequest(workspaceId, referenceKey) {
  return reserveUsage(workspaceId, "monthly_ai_requests", 1, referenceKey);
}


/** Enforces non-metered product capabilities (publishing, analytics, multi-account, etc.). */
async function requireFeatureAccess(workspaceId, featureKey) {
  const { FEATURE_REQUIREMENTS, PLAN_ORDER } = require("./billing-plans");
  const requirement = FEATURE_REQUIREMENTS[featureKey];
  if (!requirement) throw Object.assign(new Error("Unknown AIVANTA feature entitlement."), { status: 500, code: "UNKNOWN_FEATURE_ENTITLEMENT" });
  const rows = await rest("workspace_subscriptions?workspace_id=eq." +
    encodeURIComponent(workspaceId) + "&select=plan_id,status,grace_period_end&limit=1");
  const subscription = rows?.[0];
  const planId = subscription?.plan_id || null;
  if (planId === "internal" && subscription?.status === "grandfathered") return { ok: true, plan: "internal", unlimited: true };
  const currentIndex = PLAN_ORDER.indexOf(String(planId || "").toLowerCase());
  const requiredIndex = PLAN_ORDER.indexOf(requirement.minimum_plan);
  const inGracePeriod = subscription?.status === "past_due" && subscription.grace_period_end && Date.parse(subscription.grace_period_end) > Date.now();
  const active = ["active","trialing"].includes(subscription?.status) || Boolean(inGracePeriod);
  if (active && currentIndex >= requiredIndex) return { ok: true, plan: planId };
  const recommended = PLANS[requirement.minimum_plan] || null;
  const current = PLANS[planId] || null;
  const upgrade = {
    reason: !active ? "subscription_inactive" : "feature_not_included",
    feature: requirement.label,
    metric: featureKey,
    current_plan: current ? { id: current.id, name: current.name, monthly_usd: current.monthly_usd } : { id: planId || "unknown", name: planId || "Unknown" },
    recommended_plan: recommended ? { id: recommended.id, name: recommended.name, activation_usd: recommended.activation_usd, monthly_usd: recommended.monthly_usd } : null,
    usage: null,
    plan_url: "/pricing.html" + (recommended ? "?recommended=" + encodeURIComponent(recommended.id) : "")
  };
  const error = new Error("This feature is not included in your current plan.");
  error.status = 402;
  error.code = "PLAN_UPGRADE_REQUIRED";
  error.upgrade = upgrade;
  throw error;
}

module.exports = { reserveUsage, releaseUsage, reserveAiRequest, upgradeContext, requireFeatureAccess };
