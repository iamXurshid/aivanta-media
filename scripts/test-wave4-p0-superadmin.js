"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const superadmin = require("../netlify/functions/superadmin-control-center");

// 1. Static source audit: zero silent .catch(() => []) and zero non-existent schema references
const src = fs.readFileSync(path.join(__dirname, "../netlify/functions/superadmin-control-center.js"), "utf8");
assert.equal(src.includes(".catch(() => [])"), false, "Silent .catch(() => []) fallback MUST NOT exist");
assert.equal(src.includes("payment_transactions"), false, "Non-existent table payment_transactions MUST NOT be queried");
assert.equal(src.includes("ai_usage_logs"), false, "Non-existent table ai_usage_logs MUST NOT be queried");
assert.equal(src.includes("workspace_subscriptions?select=id,status,monthly_price_usd"), false, "Non-existent column monthly_price_usd MUST NOT be queried");
assert.equal(src.includes("token_expires_at,last_error&"), false, "Non-existent column social_accounts.last_error MUST NOT be queried");
assert.ok(src.includes("last_error_code"), "Must query real social_accounts.last_error_code");
assert.ok(src.includes("payment_webhook_events"), "Must query real payment_webhook_events");
assert.ok(src.includes("workspace_ai_cost_events"), "Must query real workspace_ai_cost_events");

// 2. Financial formulas: active-only MRR, dedup payments, exclude pending/failed/canceled/unverified, partial refunds
const report = superadmin.computeSuperadminFinancials({
  usersCount: 5,
  workspaces: [{ id: "w1" }, { id: "w2" }, { id: "w3" }],
  subscriptions: [
    { workspace_id: "w1", plan_id: "starter", status: "active" },    // $49
    { workspace_id: "w2", plan_id: "growth", status: "active" },     // $99
    { workspace_id: "w3", plan_id: "business", status: "past_due" }, // $0 (not active)
    { workspace_id: "w4", plan_id: "business", status: "canceled" }, // $0 (not active)
    { workspace_id: "w5", plan_id: "starter", status: "trialing" }   // $0 (not active)
  ],
  payments: [
    { id: "p1", idempotency_key: "stripe:evt_1", event_type: "invoice.paid", status: "processed", signature_valid: true, amount_usd: 99 },
    // Duplicate webhook with same idempotency_key must NOT double-count!
    { id: "p1_dup", idempotency_key: "stripe:evt_1", event_type: "invoice.paid", status: "processed", signature_valid: true, amount_usd: 99 },
    { id: "p2", idempotency_key: "click:tx_2", event_type: "payment.completed", status: "processed", signature_valid: true, amount_usd: 49 },
    // Pending, failed, canceled, rejected, out_of_order, unsigned MUST be excluded from revenue!
    { id: "p3", idempotency_key: "uzum:tx_3", event_type: "payment.pending", status: "received", signature_valid: true, amount_usd: 249 },
    { id: "p4", idempotency_key: "stripe:evt_4", event_type: "invoice.payment_failed", status: "failed", signature_valid: true, amount_usd: 249 },
    { id: "p5", idempotency_key: "stripe:evt_5", event_type: "customer.subscription.deleted", status: "processed", signature_valid: true, amount_usd: 249 },
    { id: "p6", idempotency_key: "kaspi:tx_6", event_type: "payment.paid", status: "processed", signature_valid: false, amount_usd: 500 },
    // Partial refund + full refund
    { id: "r1", idempotency_key: "stripe:re_1", event_type: "charge.refunded", status: "partial_refund", is_partial_refund: true, signature_valid: true, amount_usd: 20 },
    { id: "r1_dup", idempotency_key: "stripe:re_1", event_type: "charge.refunded", status: "partial_refund", is_partial_refund: true, signature_valid: true, amount_usd: 20 }
  ],
  aiCostEvents: [
    { status: "settled", actual_usd: 12.5 },
    { status: "released", actual_usd: 0, reserved_usd: 5 }, // released must NOT count
    { status: "reserved", actual_usd: null, reserved_usd: 3 } // reserved must NOT count as settled cost
  ],
  aiAgentRuns: [{ actual_cost_usd: 2.5 }],
  videoRenderJobs: [{ status: "completed", actual_cost_usd: 3.0 }, { status: "failed", actual_cost_usd: 0 }],
  infraExpenses: [{ amount_usd: 30.0 }],
  aiAgentTasks: [{ status: "failed" }],
  failedPublications: [{ status: "failed" }],
  socialAccounts: [{ id: "sa1", platform: "instagram", status: "connected", last_error_code: null }],
  auditEvents: []
});

assert.equal(report.financials.mrr_usd, 148);
assert.equal(report.financials.arr_usd, 1776);
assert.equal(report.financials.gross_revenue_usd, 148);
assert.equal(report.financials.refunds_usd, 20);
assert.equal(report.financials.net_revenue_usd, 128);
assert.equal(report.financials.ai_provider_expenses_usd, 18);
assert.equal(report.financials.infrastructure_expenses_usd, 30);
assert.equal(report.financials.total_expenses_usd, 48);
assert.equal(report.financials.gross_margin_usd, 110);
assert.equal(report.financials.gross_margin_pct, 85.94);
assert.equal(report.financials.net_operating_result_usd, 80);
assert.equal(report.financials.deduplicated_payment_events_skipped, 2);

// 3. Schema/DB failure MUST NOT be swallowed — loadRealSuperadminReport must throw with failed_source
async function runAsyncChecks() {
  const failingRest = async (p) => {
    if (p.startsWith("workspace_subscriptions")) {
      const err = new Error("column workspace_subscriptions.bad_col does not exist");
      err.status = 400;
      throw err;
    }
    return [];
  };
  let caught = null;
  try {
    await superadmin.loadRealSuperadminReport(failingRest);
  } catch (e) {
    caught = e;
  }
  assert.ok(caught, "DB error MUST propagate instead of returning silent zeros");
  assert.equal(caught.failed_source, "workspace_subscriptions");
  assert.equal(caught.status, 400);

  // Zero-revenue gross_margin_pct must be null (no NaN/Infinity)
  const zero = superadmin.computeSuperadminFinancials({});
  assert.equal(zero.financials.gross_margin_pct, null);
  assert.equal(zero.financials.mrr_usd, 0);
}

runAsyncChecks().then(() => {
  console.log("Wave 4.1 P0-1 Superadmin 2.0 real financial & strict-error tests PASSED.");
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
