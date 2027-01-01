"use strict";

const { PLANS, PLAN_ORDER, LIVE_PAYMENTS_ENABLED } = require("./billing-plans");

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function round6(n) {
  return Math.round((Number(n) || 0) * 1000000) / 1000000;
}

function minorToMajor(amountMinor) {
  const n = Number(amountMinor);
  if (!Number.isFinite(n)) return 0;
  return n / 100;
}

function startOfUtcDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function startOfUtcMonth(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function isoDateKey(date) {
  return date.toISOString().slice(0, 10);
}

function isoMonthKey(date) {
  return date.toISOString().slice(0, 7);
}

function isoWeekKey(date) {
  const d = startOfUtcDay(date);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - dayNum + 1);
  return isoDateKey(d);
}

function isVideoCostEvent(ev) {
  const provider = String(ev?.provider || "").toLowerCase();
  const model = String(ev?.model || "").toLowerCase();
  return provider.includes("video")
    || provider.includes("render")
    || provider.includes("remotion")
    || provider.includes("ffmpeg")
    || model.includes("video")
    || model.includes("render")
    || model.includes("veo")
    || model.includes("kling")
    || model.includes("runway");
}

/**
 * Pure, truthful financial report calculator.
 * - Revenue is computed ONLY from verified paid payment orders (status === "paid").
 * - Never multiplies plan price by user count.
 * - Separates USD and UZS currencies without inventing FX conversion rates.
 * - Costs are computed ONLY from recorded workspace_ai_cost_events and platform_operational_expenses.
 * - Clearly flags unavailable or incomplete cost/ARR sources.
 */
function computeFinancialReport({
  paymentOrders = [],
  aiCostEvents = [],
  operationalExpenses = [],
  subscriptions = [],
  workspaces = [],
  now = new Date()
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const todayStart = startOfUtcDay(nowDate).getTime();
  const weekStart = todayStart - 6 * 24 * 60 * 60 * 1000;
  const monthStart = startOfUtcMonth(nowDate).getTime();

  const workspaceNameMap = new Map();
  for (const w of workspaces) {
    if (w && w.id) workspaceNameMap.set(w.id, w.name || w.slug || w.id);
  }

  let totalRevenueUsd = 0;
  let totalRevenueUzs = 0;
  let revenueTodayUsd = 0;
  let revenueWeekUsd = 0;
  let revenueMonthUsd = 0;
  let refundedUsd = 0;
  let refundedUzs = 0;
  let outstandingUsd = 0;
  let outstandingUzs = 0;

  let successfulCount = 0;
  let failedCount = 0;
  let pendingCount = 0;
  let expiredCount = 0;
  let refundedCount = 0;

  const revenueByPlanMap = new Map();
  const revenueByWorkspaceMap = new Map();
  const recurringPaidWindowWorkspaces = new Map();

  // Initialize known plans from actual billing-plans.js catalog
  for (const pid of PLAN_ORDER) {
    revenueByPlanMap.set(pid, {
      plan_id: pid,
      plan_name: PLANS[pid].name,
      catalog_monthly_usd: PLANS[pid].monthly_usd,
      catalog_activation_usd: PLANS[pid].activation_usd,
      verified_revenue_usd: 0,
      verified_revenue_uzs: 0,
      paid_orders: 0
    });
  }

  const paidOrdersUsd = [];

  for (const order of paymentOrders) {
    if (!order) continue;
    const currency = String(order.currency || "usd").toLowerCase();
    const amount = minorToMajor(order.amount_minor);
    const status = String(order.status || "").toLowerCase();
    const planId = String(order.plan_id || "unknown").toLowerCase();
    const occurredIso = order.paid_at || order.created_at;
    const occurredMs = occurredIso ? Date.parse(occurredIso) : NaN;

    if (status === "paid") {
      successfulCount += 1;
      if (currency === "usd") {
        totalRevenueUsd += amount;
        if (Number.isFinite(occurredMs)) {
          if (occurredMs >= todayStart) revenueTodayUsd += amount;
          if (occurredMs >= weekStart) revenueWeekUsd += amount;
          if (occurredMs >= monthStart) revenueMonthUsd += amount;
        }
        paidOrdersUsd.push({ amount, occurredMs, occurredIso, order });
      } else if (currency === "uzs") {
        totalRevenueUzs += amount;
      }

      if (!revenueByPlanMap.has(planId)) {
        revenueByPlanMap.set(planId, {
          plan_id: planId,
          plan_name: planId.toUpperCase(),
          catalog_monthly_usd: null,
          catalog_activation_usd: null,
          verified_revenue_usd: 0,
          verified_revenue_uzs: 0,
          paid_orders: 0
        });
      }
      const planBucket = revenueByPlanMap.get(planId);
      planBucket.paid_orders += 1;
      if (currency === "usd") planBucket.verified_revenue_usd += amount;
      if (currency === "uzs") planBucket.verified_revenue_uzs += amount;

      const wsId = order.workspace_id || "unknown";
      if (!revenueByWorkspaceMap.has(wsId)) {
        revenueByWorkspaceMap.set(wsId, {
          workspace_id: wsId,
          workspace_name: workspaceNameMap.get(wsId) || wsId,
          verified_revenue_usd: 0,
          verified_revenue_uzs: 0,
          paid_orders: 0
        });
      }
      const wsBucket = revenueByWorkspaceMap.get(wsId);
      wsBucket.paid_orders += 1;
      if (currency === "usd") wsBucket.verified_revenue_usd += amount;
      if (currency === "uzs") wsBucket.verified_revenue_uzs += amount;

      // Track verified paid recurring coverage for MRR
      const pStart = order.period_start ? Date.parse(order.period_start) : NaN;
      const pEnd = order.period_end ? Date.parse(order.period_end) : NaN;
      if (currency === "usd" && Number.isFinite(pStart) && Number.isFinite(pEnd) && pEnd > nowDate.getTime() && pStart <= nowDate.getTime()) {
        const periodDays = Math.max(1, (pEnd - pStart) / (24 * 60 * 60 * 1000));
        const normalizedMonthly = amount * (30 / periodDays);
        recurringPaidWindowWorkspaces.set(wsId, (recurringPaidWindowWorkspaces.get(wsId) || 0) + normalizedMonthly);
      }
    } else if (status === "failed") {
      failedCount += 1;
    } else if (status === "pending") {
      pendingCount += 1;
      if (currency === "usd") outstandingUsd += amount;
      if (currency === "uzs") outstandingUzs += amount;
    } else if (status === "expired") {
      expiredCount += 1;
    } else if (status === "refunded") {
      refundedCount += 1;
      if (currency === "usd") refundedUsd += amount;
      if (currency === "uzs") refundedUzs += amount;
    }
  }

  // Verified MRR & ARR: strictly derived from verified active paid billing periods, NEVER price * user_count
  let mrrUsd = 0;
  for (const val of recurringPaidWindowWorkspaces.values()) mrrUsd += val;
  const hasVerifiedRecurringBilling = recurringPaidWindowWorkspaces.size > 0;
  const arrMetric = hasVerifiedRecurringBilling
    ? {
        value_usd: round2(mrrUsd * 12),
        status: "actual",
        basis: "derived_from_verified_active_paid_periods",
        formula: "Verified MRR * 12 (from active verified paid billing periods)"
      }
    : {
        value_usd: null,
        status: "unavailable",
        basis: "insufficient_recurring_billing_data",
        reason: LIVE_PAYMENTS_ENABLED
          ? "No active verified recurring USD payment periods recorded yet."
          : "Live recurring payments are disabled (LIVE_PAYMENTS_ENABLED = false) and no active verified recurring USD payment periods exist."
      };

  // Actual Costs Calculation
  let aiProviderSettledUsd = 0;
  let aiProviderUncertainUsd = 0;
  let videoRenderSettledUsd = 0;
  let videoRenderUncertainUsd = 0;

  const costEventsTimeline = [];

  for (const ev of aiCostEvents) {
    if (!ev) continue;
    const status = String(ev.status || "").toLowerCase();
    if (status === "released") continue;
    const amount = status === "settled" && ev.actual_usd !== null && ev.actual_usd !== undefined
      ? Number(ev.actual_usd)
      : (status === "uncertain" ? Number(ev.reserved_usd || 0) : 0);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const isVideo = isVideoCostEvent(ev);
    if (status === "settled") {
      if (isVideo) videoRenderSettledUsd += amount;
      else aiProviderSettledUsd += amount;
    } else if (status === "uncertain") {
      if (isVideo) videoRenderUncertainUsd += amount;
      else aiProviderUncertainUsd += amount;
    }
    const ts = ev.created_at ? Date.parse(ev.created_at) : NaN;
    if (Number.isFinite(ts)) costEventsTimeline.push({ amount, occurredMs: ts });
  }

  let expenseAiUsd = 0;
  let expenseVideoUsd = 0;
  let expenseStorageUsd = 0;
  let expenseInfraUsd = 0;
  let expenseOtherUsd = 0;
  let expenseDirectCogsUsd = 0;

  let storageRecordsCount = 0;
  let infraRecordsCount = 0;
  let otherRecordsCount = 0;

  for (const exp of operationalExpenses) {
    if (!exp) continue;
    const amount = Number(exp.amount_usd);
    if (!Number.isFinite(amount) || amount < 0) continue;
    const cat = String(exp.category || "other").toLowerCase();
    if (cat === "ai_provider") expenseAiUsd += amount;
    else if (cat === "video_rendering") expenseVideoUsd += amount;
    else if (cat === "storage") { expenseStorageUsd += amount; storageRecordsCount += 1; }
    else if (cat === "infrastructure") { expenseInfraUsd += amount; infraRecordsCount += 1; }
    else { expenseOtherUsd += amount; otherRecordsCount += 1; }

    if (exp.is_direct_cogs !== false && ["ai_provider", "video_rendering", "storage", "payment_fees"].includes(cat)) {
      expenseDirectCogsUsd += amount;
    }
    const ts = exp.occurred_on ? Date.parse(exp.occurred_on + "T00:00:00Z") : (exp.created_at ? Date.parse(exp.created_at) : NaN);
    if (Number.isFinite(ts)) costEventsTimeline.push({ amount, occurredMs: ts });
  }

  const totalAiCostUsd = round6(aiProviderSettledUsd + aiProviderUncertainUsd + expenseAiUsd);
  const totalVideoCostUsd = round6(videoRenderSettledUsd + videoRenderUncertainUsd + expenseVideoUsd);
  const directCogsUsd = round6(
    aiProviderSettledUsd + aiProviderUncertainUsd + videoRenderSettledUsd + videoRenderUncertainUsd + expenseDirectCogsUsd
  );
  const totalRecordedExpensesUsd = round6(
    aiProviderSettledUsd + aiProviderUncertainUsd + videoRenderSettledUsd + videoRenderUncertainUsd +
    expenseAiUsd + expenseVideoUsd + expenseStorageUsd + expenseInfraUsd + expenseOtherUsd
  );

  const netVerifiedRevenueUsd = round2(totalRevenueUsd - refundedUsd);
  const grossProfitUsd = round2(netVerifiedRevenueUsd - directCogsUsd);
  const netProfitUsd = round2(netVerifiedRevenueUsd - totalRecordedExpensesUsd);

  const missingSources = [];
  if (storageRecordsCount === 0) missingSources.push("Storage costs (no verified entries in platform_operational_expenses)");
  if (infraRecordsCount === 0) missingSources.push("Infrastructure/hosting costs (no verified entries in platform_operational_expenses)");
  if (!hasVerifiedRecurringBilling) missingSources.push("Verified recurring USD subscription billing (LIVE_PAYMENTS_ENABLED = false or 0 active paid periods)");
  if (totalRevenueUzs > 0) missingSources.push("UZS-to-USD exchange rate (UZS revenue reported separately, never estimated)");

  // Time-series builder for daily (14d), weekly (12w), monthly (12m), yearly (up to 5y)
  function buildSeries(granularity) {
    const buckets = new Map();
    const orderKeys = [];
    if (granularity === "daily") {
      for (let i = 13; i >= 0; i--) {
        const d = new Date(todayStart - i * 86400000);
        const key = isoDateKey(d);
        orderKeys.push(key);
        buckets.set(key, { label: key, revenue_usd: 0, costs_usd: 0, net_profit_usd: 0 });
      }
    } else if (granularity === "weekly") {
      for (let i = 11; i >= 0; i--) {
        const d = new Date(todayStart - i * 7 * 86400000);
        const key = isoWeekKey(d);
        if (!buckets.has(key)) {
          orderKeys.push(key);
          buckets.set(key, { label: key, revenue_usd: 0, costs_usd: 0, net_profit_usd: 0 });
        }
      }
    } else if (granularity === "monthly") {
      for (let i = 11; i >= 0; i--) {
        const d = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - i, 1));
        const key = isoMonthKey(d);
        orderKeys.push(key);
        buckets.set(key, { label: key, revenue_usd: 0, costs_usd: 0, net_profit_usd: 0 });
      }
    } else if (granularity === "yearly") {
      const currentYear = nowDate.getUTCFullYear();
      for (let y = currentYear - 3; y <= currentYear; y++) {
        const key = String(y);
        orderKeys.push(key);
        buckets.set(key, { label: key, revenue_usd: 0, costs_usd: 0, net_profit_usd: 0 });
      }
    }

    const keyFor = (ms) => {
      const d = new Date(ms);
      if (granularity === "daily") return isoDateKey(d);
      if (granularity === "weekly") return isoWeekKey(d);
      if (granularity === "monthly") return isoMonthKey(d);
      return String(d.getUTCFullYear());
    };

    for (const p of paidOrdersUsd) {
      if (!Number.isFinite(p.occurredMs)) continue;
      const k = keyFor(p.occurredMs);
      if (buckets.has(k)) buckets.get(k).revenue_usd += p.amount;
    }
    for (const c of costEventsTimeline) {
      if (!Number.isFinite(c.occurredMs)) continue;
      const k = keyFor(c.occurredMs);
      if (buckets.has(k)) buckets.get(k).costs_usd += c.amount;
    }

    return orderKeys.map(k => {
      const b = buckets.get(k);
      b.revenue_usd = round2(b.revenue_usd);
      b.costs_usd = round2(b.costs_usd);
      b.net_profit_usd = round2(b.revenue_usd - b.costs_usd);
      return b;
    });
  }

  return {
    live_payments_enabled: LIVE_PAYMENTS_ENABLED,
    currency_note: "USD and UZS are tracked separately from verified payment orders; no exchange rate is fabricated.",
    revenue: {
      total_usd: round2(totalRevenueUsd),
      total_uzs: round2(totalRevenueUzs),
      net_after_refunds_usd: netVerifiedRevenueUsd,
      today_usd: round2(revenueTodayUsd),
      week_usd: round2(revenueWeekUsd),
      month_usd: round2(revenueMonthUsd),
      mrr_usd: hasVerifiedRecurringBilling ? round2(mrrUsd) : null,
      mrr_status: hasVerifiedRecurringBilling ? "actual" : "unavailable",
      arr: arrMetric,
      by_plan: Array.from(revenueByPlanMap.values()).map(p => ({
        ...p,
        verified_revenue_usd: round2(p.verified_revenue_usd),
        verified_revenue_uzs: round2(p.verified_revenue_uzs)
      })),
      by_workspace: Array.from(revenueByWorkspaceMap.values())
        .map(w => ({
          ...w,
          verified_revenue_usd: round2(w.verified_revenue_usd),
          verified_revenue_uzs: round2(w.verified_revenue_uzs)
        }))
        .sort((a, b) => b.verified_revenue_usd - a.verified_revenue_usd)
    },
    payments: {
      successful_count: successfulCount,
      failed_count: failedCount,
      pending_count: pendingCount,
      expired_count: expiredCount,
      refunded_count: refundedCount,
      refunded_usd: round2(refundedUsd),
      refunded_uzs: round2(refundedUzs),
      outstanding_usd: round2(outstandingUsd),
      outstanding_uzs: round2(outstandingUzs)
    },
    costs: {
      ai_usd: round2(totalAiCostUsd),
      ai_settled_usd: round6(aiProviderSettledUsd),
      ai_uncertain_reserved_usd: round6(aiProviderUncertainUsd),
      video_rendering_usd: round2(totalVideoCostUsd),
      storage_usd: storageRecordsCount > 0 ? round2(expenseStorageUsd) : null,
      storage_status: storageRecordsCount > 0 ? "actual" : "unavailable",
      infrastructure_usd: infraRecordsCount > 0 ? round2(expenseInfraUsd) : null,
      infrastructure_status: infraRecordsCount > 0 ? "actual" : "unavailable",
      other_operational_usd: otherRecordsCount > 0 ? round2(expenseOtherUsd) : null,
      other_status: otherRecordsCount > 0 ? "actual" : "unavailable",
      direct_cogs_usd: round2(directCogsUsd),
      total_recorded_expenses_usd: round2(totalRecordedExpensesUsd)
    },
    profitability: {
      gross_profit_usd: grossProfitUsd,
      net_profit_usd: netProfitUsd,
      completeness: missingSources.length === 0 ? "complete" : "partial_data",
      missing_sources: missingSources,
      formulas: {
        verified_revenue: "SUM(aivanta_payment_orders.amount_minor / 100 WHERE status = 'paid' AND currency = 'usd')",
        net_verified_revenue: "Verified Revenue - Verified Refunds",
        direct_cogs: "Settled/Uncertain AI Cost Events + Video Rendering Costs + Direct COGS Operational Expenses",
        gross_profit: "Net Verified Revenue - Direct COGS",
        net_profit: "Net Verified Revenue - Total Recorded Operational & AI Expenses",
        mrr: "SUM(verified paid USD orders normalized to 30-day period covering current timestamp)",
        arr: "Verified MRR * 12 (only shown when verified recurring billing periods exist)"
      }
    },
    charts: {
      daily: buildSeries("daily"),
      weekly: buildSeries("weekly"),
      monthly: buildSeries("monthly"),
      yearly: buildSeries("yearly")
    },
    subscriptions_summary: {
      total_records: subscriptions.length,
      active_count: subscriptions.filter(s => s?.status === "active").length,
      trial_count: subscriptions.filter(s => s?.status === "trialing").length,
      cancelled_count: subscriptions.filter(s => s?.status === "cancelled").length
    }
  };
}

module.exports = {
  computeFinancialReport,
  minorToMajor,
  round2,
  round6
};
