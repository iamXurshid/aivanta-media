"use strict";
const { json, rest, authorize, handleCorsPreflight } = require("./_shared/aivanta");
const { PLANS } = require("./_shared/billing-plans");
const { checkRateLimit } = require("./_shared/rate-limiter");
const { getAllPlatformSpecs, evaluateAccountHealth } = require("./_shared/social-connectors-registry");

function round2(n) {
  return Number((Number(n) || 0).toFixed(2));
}

function sanitizeErrorMessage(msg) {
  return String(msg || "Database query failed")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]")
    .replace(/(eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g, "[REDACTED_JWT]")
    .slice(0, 240);
}

const FINANCIAL_FORMULAS = Object.freeze({
  mrr_usd: "SUM(monthly_usd of workspace_subscriptions WHERE status = 'active')",
  arr_usd: "mrr_usd * 12",
  gross_revenue_usd: "SUM(deduplicated verified payment_webhook_events WHERE status IN ('processed','paid','succeeded','completed') AND event_type is a succeeded payment; excludes pending, received, failed, rejected, canceled, refunded, partial_refund, duplicate, out_of_order)",
  refunds_usd: "SUM(deduplicated verified payment_webhook_events WHERE status IN ('refunded','partial_refund'))",
  net_revenue_usd: "gross_revenue_usd - refunds_usd",
  ai_provider_expenses_usd: "SUM(settled workspace_ai_cost_events.actual_usd) + SUM(ai_agent_runs.actual_cost_usd) + SUM(video_render_jobs.actual_cost_usd)",
  infrastructure_expenses_usd: "SUM(infrastructure_expense_ledger.amount_usd)",
  total_expenses_usd: "ai_provider_expenses_usd + infrastructure_expenses_usd",
  gross_margin_usd: "net_revenue_usd - ai_provider_expenses_usd",
  gross_margin_pct: "net_revenue_usd > 0 ? (gross_margin_usd / net_revenue_usd) * 100 : null",
  net_operating_result_usd: "net_revenue_usd - ai_provider_expenses_usd - infrastructure_expenses_usd"
});

const FX_TO_USD = Object.freeze({
  USD: 1,
  UZS: 1 / 12800,
  KZT: 1 / 500
});

function paymentAmountUsd(p) {
  if (p == null) return 0;
  if (p.amount_usd !== undefined && p.amount_usd !== null && Number(p.amount_usd) > 0) {
    return Number(p.amount_usd);
  }
  const minor = Number(p.refunded_amount_minor && (p.status === "refunded" || p.status === "partial_refund")
    ? p.refunded_amount_minor
    : p.amount_minor || 0);
  if (!minor) return 0;
  const currency = String(p.currency || "USD").toUpperCase();
  const rate = FX_TO_USD[currency] || 1;
  // Stripe/USD/UZS/KZT minor units are 1/100 of major unit
  return (minor / 100) * rate;
}

function resolveSubscriptionMonthlyUsd(sub) {
  if (sub.monthly_price_usd !== undefined && sub.monthly_price_usd !== null) {
    const val = Number(sub.monthly_price_usd) || 0;
    if (sub.billing_interval === "yearly" || sub.billing_interval === "annual") return val / 12;
    return val;
  }
  if (sub.amount_usd !== undefined && sub.amount_usd !== null) {
    const val = Number(sub.amount_usd) || 0;
    if (sub.billing_interval === "yearly" || sub.billing_interval === "annual") return val / 12;
    return val;
  }
  const planId = String(sub.plan_id || "").toLowerCase();
  const plan = PLANS[planId];
  return plan ? Number(plan.monthly_usd || 0) : 0;
}

const NON_REVENUE_EVENT_RE = /(refund|cancel|deleted|fail|pending|prepare|check|reject|expired|void|dispute|chargeback)/i;

function isSucceededRevenueEvent(p) {
  if (!p || p.signature_valid === false) return false;
  const st = String(p.status || "").toLowerCase();
  if (!["processed", "paid", "succeeded", "completed"].includes(st)) return false;
  if (p.is_partial_refund === true) return false;
  if (p.event_type && NON_REVENUE_EVENT_RE.test(String(p.event_type))) return false;
  return true;
}

function isRefundEvent(p) {
  if (!p || p.signature_valid === false) return false;
  const st = String(p.status || "").toLowerCase();
  return st === "refunded" || st === "partial_refund";
}

function deduplicatePayments(payments) {
  const seen = new Set();
  const unique = [];
  let duplicatesSkipped = 0;
  for (const p of payments || []) {
    const key = p?.idempotency_key ? `idem:${p.idempotency_key}` : (p?.id ? `id:${p.id}` : null);
    if (key) {
      if (seen.has(key)) {
        duplicatesSkipped += 1;
        continue;
      }
      seen.add(key);
    }
    unique.push(p);
  }
  return { unique, duplicatesSkipped };
}

/**
 * Pure financial & operational KPI engine derived strictly from real database records.
 */
function computeSuperadminFinancials({
  usersCount = 0,
  workspaces = [],
  subscriptions = [],
  payments = [],
  aiCostEvents = [],
  aiUsageLogs = [],
  aiAgentRuns = [],
  videoRenderJobs = [],
  infraExpenses = [],
  aiAgentTasks = [],
  failedPublications = [],
  socialAccounts = [],
  auditEvents = [],
  workerHeartbeats = [],
  nowMs = Date.now()
} = {}) {
  // MRR / ARR strictly from active subscriptions
  const activeSubs = (subscriptions || []).filter((s) => s.status === "active");
  const mrrUsd = round2(activeSubs.reduce((sum, s) => sum + resolveSubscriptionMonthlyUsd(s), 0));
  const arrUsd = round2(mrrUsd * 12);

  // Deduplicated verified payment events only (excludes pending, failed, canceled, duplicate, out_of_order)
  const { unique: uniquePayments, duplicatesSkipped } = deduplicatePayments(payments);
  const paidPayments = uniquePayments.filter(isSucceededRevenueEvent);
  const refundedPayments = uniquePayments.filter(isRefundEvent);

  const grossRevenueUsd = round2(paidPayments.reduce((s, p) => s + paymentAmountUsd(p), 0));
  const refundsUsd = round2(refundedPayments.reduce((s, p) => s + paymentAmountUsd(p), 0));
  const netRevenueUsd = round2(grossRevenueUsd - refundsUsd);

  // AI provider expenses from real settled workspace_ai_cost_events + ai_agent_runs + video_render_jobs (+ optional unit test aiUsageLogs)
  const settledAiCostEventsUsd = (aiCostEvents || [])
    .filter((e) => e.status === "settled")
    .reduce((s, e) => s + Number(e.actual_usd || 0), 0);
  const legacyAiLogsUsd = (aiUsageLogs || [])
    .reduce((s, l) => s + Number(l.estimated_cost_usd ?? l.cost_usd ?? 0), 0);
  const agentRunsCostUsd = (aiAgentRuns || [])
    .reduce((s, r) => s + Number(r.actual_cost_usd || 0), 0);
  const videoRenderCostUsd = (videoRenderJobs || [])
    .reduce((s, j) => s + Number(j.actual_cost_usd || 0), 0);

  const aiProviderExpensesUsd = round2(
    settledAiCostEventsUsd + legacyAiLogsUsd + agentRunsCostUsd + videoRenderCostUsd
  );
  const infrastructureExpensesUsd = round2(
    (infraExpenses || []).reduce((s, e) => s + Number(e.amount_usd || 0), 0)
  );
  const totalExpensesUsd = round2(aiProviderExpensesUsd + infrastructureExpensesUsd);
  const grossMarginUsd = round2(netRevenueUsd - aiProviderExpensesUsd);
  const grossMarginPct = netRevenueUsd > 0 ? round2((grossMarginUsd / netRevenueUsd) * 100) : null;
  const netOperatingResultUsd = round2(netRevenueUsd - totalExpensesUsd);

  const cutoff15m = nowMs - 15 * 60_000;
  const recentActiveUsers = new Set(
    (auditEvents || [])
      .filter((e) => e.created_at && Date.parse(e.created_at) >= cutoff15m && e.actor_user_id)
      .map((e) => e.actor_user_id)
  ).size;

  const failedVideoJobs = (videoRenderJobs || []).filter((j) => j.status === "failed").length;
  const failedAgentTasks = (aiAgentTasks || []).filter((t) => t.status === "failed").length;
  const failedPubsCount = (failedPublications || []).filter((p) => p.status === "failed").length;

  const socialHealth = (socialAccounts || []).map((acc) => ({
    id: acc.id,
    platform: acc.platform,
    status: acc.status,
    last_error_code: acc.last_error_code || null,
    health: evaluateAccountHealth({ ...acc, last_error: acc.last_error_code || acc.last_error || null }, nowMs)
  }));


  const heartbeatCutoff2m = nowMs - 2 * 60_000;
  const activeWorkers = (workerHeartbeats || []).filter(
    (w) => w.status === "running" && w.last_heartbeat_at && Date.parse(w.last_heartbeat_at) >= heartbeatCutoff2m
  ).length;
  const queueDepth = (videoRenderJobs || []).filter((j) => j.status === "queued").length;
  const processingJobs = (videoRenderJobs || []).filter((j) => j.status === "processing" || j.status === "uploading").length;
  const completedVideoJobs = (videoRenderJobs || []).filter((j) => j.status === "completed");
  const retryingVideoJobs = (videoRenderJobs || []).filter((j) => j.status === "retrying" || j.status === "retry_scheduled").length;
  const canceledVideoJobs = (videoRenderJobs || []).filter((j) => j.status === "canceled" || j.status === "cancelled").length;
  const stuckVideoJobs = (videoRenderJobs || []).filter(
    (j) => (j.status === "processing" || j.status === "uploading") && j.lease_expires_at && Date.parse(j.lease_expires_at) < nowMs
  ).length;
  const storageUploadFailures = (videoRenderJobs || []).filter(
    (j) => j.error_category === "storage_upload_error"
  ).length;
  const durations = completedVideoJobs
    .map((j) => Number(j.render_duration_ms))
    .filter((d) => Number.isFinite(d) && d > 0);
  const avgRenderDurationMs = durations.length > 0
    ? Math.round(durations.reduce((s, d) => s + d, 0) / durations.length)
    : 0;

  return {
    derived_from_real_db: true,
    generated_at: new Date(nowMs).toISOString(),
    formulas: FINANCIAL_FORMULAS,
    growth: {
      total_users: usersCount,
      total_workspaces: (workspaces || []).length,
      active_subscriptions: activeSubs.length,
      online_active_users_15m: recentActiveUsers
    },
    financials: {
      mrr_usd: mrrUsd,
      arr_usd: arrUsd,
      gross_revenue_usd: grossRevenueUsd,
      refunds_usd: refundsUsd,
      net_revenue_usd: netRevenueUsd,
      ai_provider_expenses_usd: aiProviderExpensesUsd,
      infrastructure_expenses_usd: infrastructureExpensesUsd,
      total_expenses_usd: totalExpensesUsd,
      gross_margin_usd: grossMarginUsd,
      gross_margin_pct: grossMarginPct,
      net_operating_result_usd: netOperatingResultUsd,
      deduplicated_payment_events_skipped: duplicatesSkipped
    },
    operations: {
      failed_jobs_total: failedVideoJobs + failedAgentTasks + failedPubsCount,
      failed_video_render_jobs: failedVideoJobs,
      failed_ai_agent_tasks: failedAgentTasks,
      failed_social_publications: failedPubsCount
    },
    social_integration_health: {
      supported_platforms: getAllPlatformSpecs(process.env).length,
      connected_accounts: socialHealth.length,
      healthy_accounts: socialHealth.filter((a) => a.health.status === "healthy").length,
      degraded_or_expired: socialHealth.filter((a) => a.health.status !== "healthy").length,
      accounts: socialHealth
    },
    video_worker_monitoring: {
      active_workers: activeWorkers,
      heartbeats: (workerHeartbeats || []).slice(0, 30).map((w) => ({
        worker_id: w.worker_id,
        hostname: w.hostname || "",
        status: w.status,
        concurrency_limit: w.concurrency_limit,
        active_jobs: w.active_jobs,
        processed_count: w.processed_count,
        failed_count: w.failed_count,
        last_heartbeat_at: w.last_heartbeat_at
      })),
      queue_depth: queueDepth,
      processing_jobs: processingJobs,
      completed_jobs: completedVideoJobs.length,
      failed_jobs: failedVideoJobs,
      retrying_jobs: retryingVideoJobs,
      canceled_jobs: canceledVideoJobs,
      stuck_jobs: stuckVideoJobs,
      avg_render_duration_ms: avgRenderDurationMs,
      storage_upload_failures: storageUploadFailures,
      render_cost_total_usd: round2(videoRenderCostUsd)
    },
    system_monitoring: {
      node_version: process.version,
      uptime_sec: Math.round(process.uptime())
    },
    audit_logs: (auditEvents || []).slice(0, 30)
  };
}

async function querySourceStrict(restFn, source, path) {
  try {
    const rows = await restFn(path);
    if (!Array.isArray(rows)) {
      const err = new Error(`Unexpected non-array response from ${source}.`);
      err.code = "SUPERADMIN_INVALID_SOURCE_RESPONSE";
      err.failed_source = source;
      err.status = 500;
      throw err;
    }
    return rows;
  } catch (err) {
    const wrapped = new Error(`Failed querying ${source}: ${sanitizeErrorMessage(err.message)}`);
    wrapped.code = err.code || "SUPERADMIN_DB_QUERY_FAILED";
    wrapped.failed_source = err.failed_source || source;
    wrapped.status = err.status || 500;
    throw wrapped;
  }
}

async function loadRealSuperadminReport(restFn = rest, opts = {}) {
  const wsFilter = opts.workspaceId ? `&workspace_id=eq.${encodeURIComponent(opts.workspaceId)}` : "";
  const wsIdFilter = opts.workspaceId ? `&id=eq.${encodeURIComponent(opts.workspaceId)}` : "";

  const [
    workspaces,
    subscriptions,
    paymentEvents,
    aiCostEvents,
    aiAgentRuns,
    videoJobs,
    infraExpenses,
    aiTasks,
    failedPubs,
    socialAccounts,
    auditEvents,
    memberRows,
    workerHeartbeats
  ] = await Promise.all([
    querySourceStrict(restFn, "workspaces", `workspaces?select=id,created_at&limit=1000${wsIdFilter}`),
    querySourceStrict(restFn, "workspace_subscriptions", `workspace_subscriptions?select=workspace_id,plan_id,status,provider,current_period_start,current_period_end&limit=1000${wsFilter}`),
    querySourceStrict(restFn, "payment_webhook_events", `payment_webhook_events?select=id,provider,idempotency_key,event_type,workspace_id,amount_minor,amount_usd,currency,signature_valid,status,is_partial_refund,refunded_amount_minor,created_at&limit=1000${wsFilter}`),
    querySourceStrict(restFn, "workspace_ai_cost_events", `workspace_ai_cost_events?select=id,workspace_id,reference_key,provider,model,reserved_usd,actual_usd,status,created_at&limit=1000${wsFilter}`),
    querySourceStrict(restFn, "ai_agent_runs", `ai_agent_runs?select=id,workspace_id,actual_cost_usd,status,created_at&limit=1000${wsFilter}`),
    querySourceStrict(restFn, "video_render_jobs", `video_render_jobs?select=id,workspace_id,status,actual_cost_usd,lease_expires_at,render_duration_ms,error_category,output_size_bytes,created_at&limit=500${wsFilter}`),
    querySourceStrict(restFn, "infrastructure_expense_ledger", "infrastructure_expense_ledger?select=id,month_key,provider,category,amount_usd&limit=500"),
    querySourceStrict(restFn, "ai_agent_tasks", `ai_agent_tasks?select=id,workspace_id,status,created_at&limit=500${wsFilter}`),
    querySourceStrict(restFn, "marketing_publications", "marketing_publications?status=eq.failed&select=id,platform,status,created_at&limit=200"),
    querySourceStrict(restFn, "social_accounts", "social_accounts?select=id,platform,status,token_expires_at,last_error_code&limit=200"),
    querySourceStrict(restFn, "audit_events", `audit_events?select=id,actor_user_id,action,resource_type,created_at&order=created_at.desc&limit=50${wsFilter}`),
    querySourceStrict(restFn, "workspace_members", `workspace_members?select=user_id&limit=5000${wsFilter}`),
    querySourceStrict(restFn, "video_worker_heartbeats", "video_worker_heartbeats?select=worker_id,hostname,pid,status,concurrency_limit,active_jobs,processed_count,failed_count,last_heartbeat_at,started_at&order=last_heartbeat_at.desc&limit=100")
  ]);

  const uniqueUsers = new Set(memberRows.map((r) => r.user_id).filter(Boolean)).size;

  return computeSuperadminFinancials({
    usersCount: uniqueUsers,
    workspaces,
    subscriptions,
    payments: paymentEvents,
    aiCostEvents,
    aiAgentRuns,
    videoRenderJobs: videoJobs,
    infraExpenses,
    aiAgentTasks: aiTasks,
    failedPublications: failedPubs,
    socialAccounts,
    auditEvents,
    workerHeartbeats
  });
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return handleCorsPreflight(event);
  const ipLimit = checkRateLimit({ endpoint: "superadmin-control-center", event, limit: 30, windowMs: 60_000 });
  if (!ipLimit.allowed) return ipLimit.response;

  // Strict superadmin authorization via admin_users table (returns 401/403 for non-admins)
  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;

    const report = await loadRealSuperadminReport(rest);
    return json(200, { ok: true, superadmin_id: auth.user.id, report });
  } catch (err) {
    return json(err.status || err.guard?.status || 500, {
      ok: false,
      error: sanitizeErrorMessage(err.message || "Superadmin control center error."),
      code: err.code || "SUPERADMIN_CONTROL_CENTER_ERROR",
      failed_source: err.failed_source || null,
      diagnostics: {
        source: err.failed_source || "unknown",
        status: err.status || 500
      }
    });
  }
};

exports.computeSuperadminFinancials = computeSuperadminFinancials;
exports.loadRealSuperadminReport = loadRealSuperadminReport;
exports.FINANCIAL_FORMULAS = FINANCIAL_FORMULAS;
