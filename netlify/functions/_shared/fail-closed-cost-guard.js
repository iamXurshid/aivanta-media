"use strict";
const crypto = require("node:crypto");
const { rest, audit } = require("./aivanta");
const { reserveUsage, releaseUsage } = require("./usage-limits");
const {
  getAiProviderRate,
  getVideoRenderRate,
  reserveAiCost,
  settleAiCost,
  releaseAiCost
} = require("./ai-cost-guard");

/**
 * Verifies workspace membership fail-closed.
 * Throws 400 if workspaceId/userId missing, 403 if not a member, 503 if DB check fails.
 */
async function requireWorkspaceMembership(workspaceId, userId, { restFn = rest } = {}) {
  const ws = String(workspaceId || "").trim();
  const uid = String(userId || "").trim();
  if (!ws || !uid) {
    const err = new Error("workspace_id and authenticated user are required.");
    err.status = 400;
    err.code = "WORKSPACE_REQUIRED";
    throw err;
  }
  let rows;
  try {
    rows = await restFn(
      `workspace_members?workspace_id=eq.${encodeURIComponent(ws)}&user_id=eq.${encodeURIComponent(uid)}&select=workspace_id,role&limit=1`
    );
  } catch (dbErr) {
    const err = new Error("Workspace membership verification failed (fail-closed).");
    err.status = 503;
    err.code = "COST_GUARD_DB_UNAVAILABLE";
    err.cause = dbErr;
    throw err;
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    const err = new Error("Workspace access denied: user is not a member of this workspace.");
    err.status = 403;
    err.code = "WORKSPACE_ACCESS_DENIED";
    throw err;
  }
  return rows[0];
}

function makeReferenceKey(prefix, workspaceId, explicitKey) {
  if (explicitKey && String(explicitKey).trim().length >= 8) {
    return String(explicitKey).trim().slice(0, 200);
  }
  const rand = crypto.randomBytes(8).toString("hex");
  return `${prefix}:${String(workspaceId).slice(0, 12)}:${Date.now()}:${rand}`.slice(0, 200);
}

/**
 * Unified fail-closed AI & Video Render Cost Guard.
 * Enforces:
 *  1) Workspace ownership/membership (403 on mismatch, 503 on DB failure)
 *  2) Explicit dry_run path (no external provider call, no quota mutation)
 *  3) Atomic plan usage reservation (aivanta_reserve_usage FOR UPDATE)
 *  4) Atomic workspace AI cost budget reservation (aivanta_reserve_ai_cost FOR UPDATE)
 *  5) Automatic release/rollback + reconciliation audit on provider failure
 */
async function executeWithFailClosedCostGuard({
  workspaceId,
  userId,
  endpoint,
  metric = "monthly_ai_requests",
  units = 1,
  provider = "openai",
  model = "gpt-4o-mini",
  rateKind = "ai", // "ai" | "video_render"
  estimatedUsd = 0.01,
  referenceKey = null,
  dryRun = false,
  operation,
  deps = {}
}) {
  const restFn = deps.restFn || rest;
  const auditFn = deps.auditFn || audit;
  const reserveUsageFn = deps.reserveUsageFn || reserveUsage;
  const releaseUsageFn = deps.releaseUsageFn || releaseUsage;
  const reserveAiCostFn = deps.reserveAiCostFn || reserveAiCost;
  const settleAiCostFn = deps.settleAiCostFn || settleAiCost;
  const releaseAiCostFn = deps.releaseAiCostFn || releaseAiCost;
  const getRateFn = deps.getRateFn || (rateKind === "video_render"
    ? () => getVideoRenderRate({ renderMode: model })
    : () => getAiProviderRate(provider, model));

  // 1. Strict workspace ownership check FIRST (fail-closed on DB error or non-member)
  const membership = await requireWorkspaceMembership(workspaceId, userId, { restFn });

  const est = Number(estimatedUsd);
  if (!Number.isFinite(est) || est <= 0 || est > 100) {
    const err = new Error("Estimated cost must be a positive number <= $100.");
    err.status = 400;
    err.code = "INVALID_COST_ESTIMATE";
    throw err;
  }

  const refKey = makeReferenceKey(endpoint || "op", workspaceId, referenceKey);

  // 2. Explicit narrowly-scoped dry_run test path (never calls paid provider, still requires valid workspace auth)
  if (dryRun === true) {
    return {
      ok: true,
      dry_run: true,
      membership,
      reference_key: refKey,
      metric,
      units,
      estimated_cost_usd: Number(est.toFixed(6)),
      provider,
      model,
      result: null
    };
  }

  if (typeof operation !== "function") {
    const err = new Error("Cost Guard requires an operation callback.");
    err.status = 500;
    err.code = "COST_GUARD_INVALID_OPERATION";
    throw err;
  }

  // 3. Atomic usage quota reservation (Postgres FOR UPDATE; fails closed on DB error or limit exceeded)
  let usageReservation;
  try {
    usageReservation = await reserveUsageFn(workspaceId, metric, units, refKey);
  } catch (err) {
    if (!err.status) err.status = 503;
    if (!err.code) err.code = "COST_GUARD_USAGE_CHECK_FAILED";
    throw err;
  }

  // 4. Resolve active rate version & atomically reserve AI cost budget (Postgres FOR UPDATE)
  let costReservation;
  let rateInfo;
  try {
    rateInfo = await getRateFn(provider, model);
    if (!rateInfo || !rateInfo.id) {
      const err = new Error(`Active rate catalog version missing for ${provider}/${model} (fail-closed).`);
      err.status = 503;
      err.code = "AI_COST_RATE_NOT_CONFIGURED";
      throw err;
    }
    const rateCatalog = rateKind === "video_render" ? "video_render_cost_rates" : "ai_provider_model_rates";
    costReservation = await reserveAiCostFn(
      workspaceId,
      refKey,
      provider,
      model,
      Number(est.toFixed(6)),
      rateCatalog,
      rateInfo.id
    );
  } catch (err) {
    // Roll back usage reservation cleanly since cost reservation did not succeed
    await releaseUsageFn(workspaceId, metric, refKey).catch(() => {});
    if (!err.status) err.status = 503;
    if (!err.code) err.code = "COST_GUARD_BUDGET_CHECK_FAILED";
    throw err;
  }

  // 5. Execute guarded operation; settle on success or cleanly release both reservations on failure
  try {
    const opResult = await operation({
      membership,
      referenceKey: refKey,
      estimatedUsd: Number(est.toFixed(6)),
      usageReservation,
      costReservation
    });

    const actualUsd = Number.isFinite(Number(opResult?.actual_cost_usd))
      ? Math.max(0, Number(opResult.actual_cost_usd))
      : Number(est.toFixed(6));
    const inputTokens = Math.max(0, Math.round(Number(opResult?.input_tokens || 0)));
    const outputTokens = Math.max(0, Math.round(Number(opResult?.output_tokens || 0)));

    await settleAiCostFn(workspaceId, refKey, actualUsd, inputTokens, outputTokens);
    await auditFn(userId, "cost_guard_settled", endpoint || "ai_operation", refKey, {
      workspace_id: workspaceId,
      metric,
      provider,
      model,
      estimated_usd: Number(est.toFixed(6)),
      actual_usd: actualUsd,
      status: "settled"
    }).catch(() => {});

    return {
      ok: true,
      dry_run: false,
      membership,
      reference_key: refKey,
      estimated_cost_usd: Number(est.toFixed(6)),
      actual_cost_usd: actualUsd,
      result: opResult
    };
  } catch (opErr) {
    // Provider or operation failed -> release BOTH cost reservation and usage quota so ZERO bogus cost is charged!
    const errCode = String(opErr.code || "PROVIDER_EXECUTION_FAILED").slice(0, 80);
    await releaseAiCostFn(workspaceId, refKey, errCode).catch(() => {});
    await releaseUsageFn(workspaceId, metric, refKey).catch(() => {});
    await auditFn(userId, "cost_guard_released", endpoint || "ai_operation", refKey, {
      workspace_id: workspaceId,
      metric,
      provider,
      model,
      estimated_usd: Number(est.toFixed(6)),
      actual_usd: 0,
      status: "failed_released",
      error_code: errCode
    }).catch(() => {});
    throw opErr;
  }
}

module.exports = {
  requireWorkspaceMembership,
  executeWithFailClosedCostGuard
};
