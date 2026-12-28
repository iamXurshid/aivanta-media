"use strict";
const { json, rest, authorize } = require("./_shared/aivanta");
const { checkRateLimit } = require("./_shared/rate-limiter");
const { getAllPlatformSpecs, evaluateAccountHealth } = require("./_shared/social-connectors-registry");

function round2(n) {
  return Number((Number(n) || 0).toFixed(2));
}

/**
 * Pure financial & operational KPI engine derived strictly from real database records.
 */
function computeSuperadminFinancials({
  usersCount = 0,
  workspaces = [],
  subscriptions = [],
  payments = [],
  aiUsageLogs = [],
  videoRenderJobs = [],
  infraExpenses = [],
  aiAgentTasks = [],
  failedPublications = [],
  socialAccounts = [],
  auditEvents = [],
  nowMs = Date.now()
} = {}) {
  const activeSubs = subscriptions.filter((s) => s.status === "active" || s.status === "trialing");
  const mrrUsd = round2(activeSubs.reduce((sum, s) => {
    const monthly = Number(s.monthly_price_usd ?? s.amount_usd ?? 0);
    if (s.billing_interval === "yearly" || s.billing_interval === "annual") return sum + (monthly / 12);
    return sum + monthly;
  }, 0));
  const arrUsd = round2(mrrUsd * 12);

  const paidPayments = payments.filter((p) => p.status === "paid" || p.status === "succeeded" || p.status === "completed");
  const refundedPayments = payments.filter((p) => p.status === "refunded");

  const grossRevenueUsd = round2(paidPayments.reduce((s, p) => s + Number(p.amount_usd || 0), 0));
  const refundsUsd = round2(refundedPayments.reduce((s, p) => s + Number(p.amount_usd || 0), 0));
  const netRevenueUsd = round2(grossRevenueUsd - refundsUsd);

  const aiProviderExpensesUsd = round2(
    aiUsageLogs.reduce((s, l) => s + Number(l.estimated_cost_usd ?? l.cost_usd ?? 0), 0) +
    videoRenderJobs.reduce((s, j) => s + Number(j.actual_cost_usd || 0), 0)
  );
  const infrastructureExpensesUsd = round2(
    infraExpenses.reduce((s, e) => s + Number(e.amount_usd || 0), 0)
  );
  const totalExpensesUsd = round2(aiProviderExpensesUsd + infrastructureExpensesUsd);
  const grossMarginUsd = round2(netRevenueUsd - aiProviderExpensesUsd);
  const grossMarginPct = netRevenueUsd > 0 ? round2((grossMarginUsd / netRevenueUsd) * 100) : null;
  const netOperatingResultUsd = round2(netRevenueUsd - totalExpensesUsd);

  const cutoff15m = nowMs - 15 * 60_000;
  const recentActiveUsers = new Set(
    auditEvents
      .filter((e) => e.created_at && Date.parse(e.created_at) >= cutoff15m && e.actor_user_id)
      .map((e) => e.actor_user_id)
  ).size;

  const failedVideoJobs = videoRenderJobs.filter((j) => j.status === "failed").length;
  const failedAgentTasks = aiAgentTasks.filter((t) => t.status === "failed").length;
  const failedPubsCount = failedPublications.filter((p) => p.status === "failed").length;

  const socialHealth = socialAccounts.map((acc) => ({
    id: acc.id,
    platform: acc.platform,
    status: acc.status,
    health: evaluateAccountHealth(acc, nowMs)
  }));

  return {
    derived_from_real_db: true,
    generated_at: new Date(nowMs).toISOString(),
    growth: {
      total_users: usersCount,
      total_workspaces: workspaces.length,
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
      net_operating_result_usd: netOperatingResultUsd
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
    system_monitoring: {
      node_version: process.version,
      uptime_sec: Math.round(process.uptime())
    },
    audit_logs: auditEvents.slice(0, 30)
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  const ipLimit = checkRateLimit({ endpoint: "superadmin-control-center", event, limit: 30, windowMs: 60_000 });
  if (!ipLimit.allowed) return ipLimit.response;

  // Strict superadmin authorization via admin_users table (returns 401/403 for non-admins)
  try {
  const auth = await authorize(event);
  if (auth.error) return auth.error;

    const [
      workspaces,
      subscriptions,
      payments,
      aiUsageLogs,
      videoJobs,
      infraExpenses,
      aiTasks,
      failedPubs,
      socialAccounts,
      auditEvents
    ] = await Promise.all([
      rest("workspaces?select=id,created_at&limit=1000").catch(() => []),
      rest("workspace_subscriptions?select=id,status,monthly_price_usd,billing_interval&limit=1000").catch(() => []),
      rest("payment_transactions?select=id,status,amount_usd,created_at&limit=1000").catch(() => []),
      rest("ai_usage_logs?select=id,estimated_cost_usd,created_at&limit=1000").catch(() => []),
      rest("video_render_jobs?select=id,status,actual_cost_usd,created_at&limit=500").catch(() => []),
      rest("infrastructure_expense_ledger?select=id,month_key,provider,category,amount_usd&limit=500").catch(() => []),
      rest("ai_agent_tasks?select=id,status,created_at&limit=500").catch(() => []),
      rest("marketing_publications?status=eq.failed&select=id,platform,status,created_at&limit=200").catch(() => []),
      rest("social_accounts?select=id,platform,status,token_expires_at,last_error&limit=200").catch(() => []),
      rest("audit_events?select=id,actor_user_id,action,resource_type,created_at&order=created_at.desc&limit=50").catch(() => [])
    ]);

    const memberRows = await rest("workspace_members?select=user_id&limit=5000").catch(() => []);
    const uniqueUsers = new Set((memberRows || []).map((r) => r.user_id).filter(Boolean)).size;

    const report = computeSuperadminFinancials({
      usersCount: uniqueUsers,
      workspaces: workspaces || [],
      subscriptions: subscriptions || [],
      payments: payments || [],
      aiUsageLogs: aiUsageLogs || [],
      videoRenderJobs: videoJobs || [],
      infraExpenses: infraExpenses || [],
      aiAgentTasks: aiTasks || [],
      failedPublications: failedPubs || [],
      socialAccounts: socialAccounts || [],
      auditEvents: auditEvents || []
    });

    return json(200, { ok: true, superadmin_id: auth.user.id, report });
  } catch (err) {
    return json(err.status || err.guard?.status || 500, { error: err.message || "Superadmin control center error." });
  }
};

exports.computeSuperadminFinancials = computeSuperadminFinancials;
