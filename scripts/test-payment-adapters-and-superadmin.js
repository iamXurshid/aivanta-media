"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { checkRateLimit, resetRateLimiter, hmacSha256Hex } = require("../netlify/functions/_shared/rate-limiter");
const {
  getProviderStatuses,
  buildCheckoutSession,
  verifyWebhook,
  applySubscriptionTransition
} = require("../netlify/functions/_shared/payment-providers-adapter");
const superadminFn = require("../netlify/functions/superadmin-control-center");

// 1. Rate limiter 429 + Retry-After enforcement
resetRateLimiter();
for (let i = 0; i < 3; i++) {
  const ok = checkRateLimit({ endpoint: "test-ep", ip: "198.51.100.1", limit: 3, windowMs: 60_000, now: 1_000_000 });
  assert.equal(ok.allowed, true);
}
const blocked = checkRateLimit({ endpoint: "test-ep", ip: "198.51.100.1", limit: 3, windowMs: 60_000, now: 1_000_500 });
assert.equal(blocked.allowed, false);
assert.equal(blocked.response.statusCode, 429);
assert.ok(Number(blocked.headers["Retry-After"]) >= 1);

// 2. Payment providers status (never live_mode without verified creds)
const statuses = getProviderStatuses({});
assert.deepEqual(statuses.map((p) => p.id).sort(), ["click", "kaspi", "payme", "stripe", "uzum"]);
for (const p of statuses) {
  assert.equal(p.configured, false);
  assert.equal(p.live_mode, false);
}

// Checkout session generation
const paymeSess = buildCheckoutSession("payme", { orderId: "ORD-100", amountMinor: 12900000, currency: "UZS" }, { PAYME_MERCHANT_ID: "m123", PAYME_MERCHANT_KEY: "k123" });
assert.equal(paymeSess.configured, true);
assert.equal(paymeSess.live_mode, false);
assert.ok(paymeSess.checkout_url.startsWith("https://checkout.paycom.uz/"));

// 3. Cryptographic webhook verification for all 5 providers (with Wave 4.4 default requireTimestamp=true)
const nowSec = Math.floor(Date.parse("2026-12-28T12:00:00Z") / 1000);

// Click MD5
const clickSecret = "click-secret-xyz";
const clickPayload = { click_trans_id: "9001", service_id: "55", merchant_trans_id: "ORD-1", merchant_prepare_id: "77", amount: "129000", action: "1", sign_time: "2026-12-28 12:00:00" };
clickPayload.sign_string = crypto.createHash("md5").update("900155" + clickSecret + "ORD-17712900012026-12-28 12:00:00").digest("hex");
assert.equal(verifyWebhook("click", { payload: clickPayload, secret: clickSecret, nowSec }).valid, true);
assert.equal(verifyWebhook("click", { payload: { ...clickPayload, sign_string: "bad" }, secret: clickSecret, nowSec }).valid, false);

// Payme Basic Auth
const paymeKey = "payme-key-999";
const paymeAuth = "Basic " + Buffer.from("Paycom:" + paymeKey).toString("base64");
assert.equal(verifyWebhook("payme", { headers: { Authorization: paymeAuth }, payload: { method: "PerformTransaction", params: { id: "tx1", time: nowSec * 1000 } }, secret: paymeKey, nowSec }).valid, true);
assert.equal(verifyWebhook("payme", { headers: { Authorization: "Basic d3Jvbmc=" }, payload: { method: "PerformTransaction", params: { time: nowSec * 1000 } }, secret: paymeKey, nowSec }).valid, false);

// Uzum HMAC-SHA256
const uzumSecret = "uzum-sec";
const uzumRaw = JSON.stringify({ transId: "uz-1", status: "COMPLETED", timestamp: nowSec });
assert.equal(verifyWebhook("uzum", { headers: { "X-Uzum-Signature": hmacSha256Hex(uzumSecret, uzumRaw) }, rawBody: uzumRaw, secret: uzumSecret, nowSec }).valid, true);
assert.equal(verifyWebhook("uzum", { headers: { "X-Uzum-Signature": "deadbeef" }, rawBody: uzumRaw, secret: uzumSecret, nowSec }).valid, false);

// Kaspi HMAC-SHA256
const kaspiSecret = "kaspi-sec";
const kaspiRaw = JSON.stringify({ transaction_id: "kp-1", status: "PAID", timestamp: nowSec });
assert.equal(verifyWebhook("kaspi", { headers: { "X-Kaspi-Signature": hmacSha256Hex(kaspiSecret, kaspiRaw) }, rawBody: kaspiRaw, secret: kaspiSecret, nowSec }).valid, true);

// Stripe HMAC-SHA256 (t=...,v1=...)
const stripeSecret = "whsec_test_123";
const stripeRaw = JSON.stringify({ id: "evt_1", type: "invoice.paid" });
const stripeSig = `t=${nowSec},v1=${hmacSha256Hex(stripeSecret, `${nowSec}.${stripeRaw}`)}`;
assert.equal(verifyWebhook("stripe", { headers: { "Stripe-Signature": stripeSig }, rawBody: stripeRaw, secret: stripeSecret, nowSec }).valid, true);
assert.equal(verifyWebhook("stripe", { headers: { "Stripe-Signature": stripeSig }, rawBody: stripeRaw, secret: stripeSecret, nowSec: nowSec + 999 }).valid, false);

// Subscription lifecycle transitions
assert.equal(applySubscriptionTransition("pending", "PerformTransaction").nextStatus, "active");
assert.equal(applySubscriptionTransition("active", "charge.refunded").nextStatus, "refunded");
assert.equal(applySubscriptionTransition("active", "invoice.payment_failed").nextStatus, "past_due");

// 4. Superadmin 2.0 real financial math
const fin = superadminFn.computeSuperadminFinancials({
  usersCount: 42,
  workspaces: [{ id: "w1" }, { id: "w2" }],
  subscriptions: [
    { status: "active", monthly_price_usd: 49, billing_interval: "monthly" },
    { status: "active", monthly_price_usd: 1200, billing_interval: "yearly" }
  ],
  payments: [
    { status: "paid", amount_usd: 500 },
    { status: "refunded", amount_usd: 50 }
  ],
  aiUsageLogs: [{ estimated_cost_usd: 35.5 }],
  videoRenderJobs: [{ status: "completed", actual_cost_usd: 4.5 }, { status: "failed", actual_cost_usd: 0 }],
  infraExpenses: [{ amount_usd: 60 }],
  aiAgentTasks: [{ status: "failed" }],
  failedPublications: [{ status: "failed" }],
  socialAccounts: [{ id: "sa1", platform: "instagram", status: "connected", token_expires_at: new Date(Date.now() + 30 * 86400_000).toISOString() }],
  auditEvents: [{ actor_user_id: "u1", created_at: new Date().toISOString() }]
});

assert.equal(fin.derived_from_real_db, true);
assert.equal(fin.financials.mrr_usd, 149);
assert.equal(fin.financials.arr_usd, 1788);
assert.equal(fin.financials.gross_revenue_usd, 500);
assert.equal(fin.financials.refunds_usd, 50);
assert.equal(fin.financials.net_revenue_usd, 450);
assert.equal(fin.financials.ai_provider_expenses_usd, 40);
assert.equal(fin.financials.infrastructure_expenses_usd, 60);
assert.equal(fin.financials.gross_margin_usd, 410);
assert.equal(fin.financials.net_operating_result_usd, 350);
assert.equal(fin.operations.failed_jobs_total, 3);
assert.equal(fin.growth.online_active_users_15m, 1);

// 5. Superadmin 2.0 unauthenticated / non-admin rejection (401 without token; 503 if env absent)
async function checkAuthGuard() {
  resetRateLimiter();
  const res = await superadminFn.handler({ httpMethod: "GET", headers: {} });
  assert.ok([401, 403, 503].includes(res.statusCode), "Superadmin must reject unauthenticated calls, got " + res.statusCode);
}
checkAuthGuard().then(() => {
  console.log("Payment Adapters (5 providers) + Rate Limiter + Superadmin 2.0 tests passed.");
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
