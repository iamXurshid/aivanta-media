"use strict";
const { rest } = require("./aivanta");

/**
 * Atomically reserves paid-plan quota before calling an external AI provider.
 * The database serializes reservations per workspace subscription row.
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
    const error = new Error(
      reservation?.reason === "limit_exceeded"
        ? `Plan limit reached for ${metric}. ${reservation.remaining ?? 0} remaining.`
        : reservation?.reason === "subscription_inactive"
          ? "An active AIVANTA plan is required to use AI generation."
          : "Could not verify AIVANTA plan usage. Generation was blocked for safety."
    );
    error.status = reservation?.reason === "limit_exceeded" ? 429 :
      reservation?.reason === "subscription_inactive" ? 402 : 503;
    error.code = reservation?.reason || "USAGE_RESERVATION_FAILED";
    error.details = reservation || null;
    throw error;
  }
  return reservation;
}

/**
 * Releases a reservation only after the provider reports a terminal failure.
 * Unknown/pending provider outcomes must never be released.
 */
async function releaseUsage(workspaceId, metric, referenceKey) {
  if (!workspaceId || !referenceKey) return { ok: false, reason: "invalid_request" };
  const result = await rest("rpc/aivanta_release_usage", {
    method: "POST",
    body: JSON.stringify({
      p_workspace_id: workspaceId,
      p_metric: metric,
      p_reference_key: String(referenceKey).slice(0, 200)
    })
  });
  return Array.isArray(result) ? result[0] : result;
}

/** One metered AI operation, independent from media-generation quotas. */
async function reserveAiRequest(workspaceId, referenceKey) {
  return reserveUsage(workspaceId, "monthly_ai_requests", 1, referenceKey);
}

module.exports = { reserveUsage, releaseUsage, reserveAiRequest };
