"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

const calls = [];
let restMock = async () => [];
const aivantaPath = require.resolve("../netlify/functions/_shared/aivanta");
const guardPath = require.resolve("../netlify/functions/_shared/runtime-supabase-guard");
require.cache[aivantaPath] = {
  id: aivantaPath, filename: aivantaPath, loaded: true, exports: {
    json: (statusCode, body) => ({ statusCode, headers: {}, body: JSON.stringify(body) }),
    rest: async (url, options = {}) => { calls.push({ url, options }); return restMock(url, options); }
  }
};
require.cache[guardPath] = {
  id: guardPath, filename: guardPath, loaded: true,
  exports: { withRuntimeGuard: handler => handler }
};

function responseBody(response) { return JSON.parse(response.body); }
function loadHandler(file) {
  const resolved = path.resolve(__dirname, file);
  delete require.cache[resolved];
  return require(resolved).handler;
}
function setRest(mock) { calls.length = 0; restMock = mock; }
function clickSignature(p, secret) {
  const parts = [String(p.click_trans_id), String(p.service_id), secret, String(p.merchant_trans_id)];
  if (String(p.action) === "1") parts.push(String(p.merchant_prepare_id));
  parts.push(String(p.amount), String(p.action), String(p.sign_time));
  return crypto.createHash("md5").update(parts.join("")).digest("hex");
}
function clickEvent(fields, secret = process.env.CLICK_SECRET_KEY) {
  const p = { ...fields };
  p.sign_string = clickSignature(p, secret);
  return { httpMethod: "POST", body: new URLSearchParams(p).toString(), headers: {} };
}
function paymeEvent(method, params, auth = "Basic " + Buffer.from("merchant:key").toString("base64")) {
  return { httpMethod: "POST", headers: { authorization: auth },
    body: JSON.stringify({ jsonrpc: "2.0", id: 77, method, params }) };
}
function stripeEvent(payload, secret = process.env.STRIPE_WEBHOOK_SECRET) {
  const raw = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto.createHmac("sha256", secret).update(timestamp + "." + raw).digest("hex");
  return { httpMethod: "POST", body: raw, headers: { "stripe-signature": "t=" + timestamp + ",v1=" + signature } };
}

async function main() {
  process.env.CLICK_SECRET_KEY = "click-secret";
  process.env.CLICK_SERVICE_ID = "svc-123";
  process.env.PAYME_LOGIN = "merchant";
  process.env.PAYME_KEY = "key";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";

  // CLICK handler: signature validation, amount binding, prepare and duplicate Complete.
  const click = loadHandler("../netlify/functions/click-payment.js");
  setRest(async (url) => {
    if (url.startsWith("aivanta_payment_orders?")) return [{
      order_code: "ORD-CLICK", amount_minor: 1000, currency: "uzs", status: "pending",
      expires_at: "2099-01-01T00:00:00.000Z", click_prepare_id: 42, metadata: {}
    }];
    if (url === "rpc/aivanta_click_prepare_transaction") return { ok: true, prepare_id: 42 };
    if (url === "rpc/aivanta_complete_payment_order") return { ok: true, duplicate: true, status: "paid" };
    return [];
  });
  const badClick = clickEvent({ click_trans_id: "c-1", service_id: "svc-123", merchant_trans_id: "ORD-CLICK",
    amount: "10.00", action: "0", sign_time: "2026-12-22" });
  badClick.body = badClick.body.replace(/sign_string=[^&]+/, "sign_string=invalid");
  assert.equal(responseBody(await click(badClick)).error, -1, "Click rejects invalid signature");

  const wrongClickAmount = await click(clickEvent({ click_trans_id: "c-1", service_id: "svc-123",
    merchant_trans_id: "ORD-CLICK", amount: "9.99", action: "0", sign_time: "2026-12-22" }));
  assert.equal(responseBody(wrongClickAmount).error, -2, "Click rejects amount mismatch before prepare");

  setRest(async () => [{ order_code: "ORD-CLICK", amount_minor: 1000, currency: "uzs", status: "pending",
    expires_at: "2099-01-01T00:00:00.000Z", click_prepare_id: 42, metadata: {} }]);
  // Strict decimal validation must reject extra precision and non-decimal representations.
  for (const malformed of ["10.001", "10.000", "1e1", "-10.00", "10."]) {
    const invalidAmount = await click(clickEvent({ click_trans_id: "c-bad", service_id: "svc-123",
      merchant_trans_id: "ORD-CLICK", amount: malformed, action: "0", sign_time: "2026-12-22" }));
    assert.equal(responseBody(invalidAmount).error, -2, "Click rejects malformed UZS amount " + malformed);
    assert.equal(calls.some(x => x.url === "rpc/aivanta_click_prepare_transaction"), false,
      "malformed amount must never reach Click Prepare");
  }

  setRest(async (url) => {
    if (url.startsWith("aivanta_payment_orders?")) return [{ order_code: "ORD-CLICK", amount_minor: 1000,
      currency: "uzs", status: "pending", expires_at: "2099-01-01T00:00:00.000Z",
      click_prepare_id: 42, metadata: {} }];
    if (url === "rpc/aivanta_click_prepare_transaction") return { ok: true, prepare_id: 42 };
    if (url === "rpc/aivanta_complete_payment_order") return { ok: true, duplicate: true, status: "paid" };
    return [];
  });
  const prepared = await click(clickEvent({ click_trans_id: "c-1", service_id: "svc-123",
    merchant_trans_id: "ORD-CLICK", amount: "10.00", action: "0", sign_time: "2026-12-22" }));
  assert.equal(responseBody(prepared).merchant_prepare_id, 42, "Click Prepare returns provider prepare ID");
  const completeFields = { click_trans_id: "c-1", service_id: "svc-123", merchant_trans_id: "ORD-CLICK",
    merchant_prepare_id: "42", amount: "10.00", action: "1", error: "0", sign_time: "2026-12-22" };
  assert.equal(responseBody(await click(clickEvent(completeFields))).error, 0, "Click Complete succeeds");
  assert.equal(responseBody(await click(clickEvent(completeFields))).error, 0, "replayed Click Complete is acknowledged idempotently");
  assert.equal(calls.filter(x => x.url === "rpc/aivanta_complete_payment_order").length, 2,
    "both Click deliveries use the atomic idempotent settlement RPC");

  // A malformed amount after Click has charged must be acknowledged but held for reconciliation.
  setRest(async (url) => {
    if (url.startsWith("aivanta_payment_orders?")) return [{ amount_minor: 1000, currency: "uzs",
      status: "pending", click_prepare_id: 42, metadata: {} }];
    return [];
  });
  const malformedComplete = await click(clickEvent({ ...completeFields, amount: "10.001" }));
  assert.equal(responseBody(malformedComplete).error, 0, "Click Complete acknowledges provider delivery");
  assert.equal(calls.some(x => x.url === "rpc/aivanta_complete_payment_order"), false,
    "malformed charged amount must never settle the subscription");
  assert(calls.some(x => x.options?.method === "PATCH" &&
    JSON.parse(x.options.body).metadata?.reconciliation_required === true),
    "malformed charged amount is preserved for manual reconciliation");

  // Negative Click Complete must use one atomic, transaction-bound cancellation RPC.
  setRest(async url => url === "rpc/aivanta_click_cancel_transaction"
    ? { ok: true, duplicate: false, state: -1 } : []);
  const lateFailure = await click(clickEvent({ ...completeFields, error: "-1" }));
  assert.equal(responseBody(lateFailure).error, -9);
  assert(calls.some(x => x.url === "rpc/aivanta_click_cancel_transaction"),
    "negative Click callback uses the atomic cancellation RPC");
  assert.equal(calls.filter(x => x.options?.method === "PATCH").length, 0,
    "negative Click callback performs no separate order/transaction PATCH writes");

  // An unknown provider transaction must not mutate the order.
  setRest(async url => url === "rpc/aivanta_click_cancel_transaction"
    ? { ok: false, reason: "transaction_not_found" } : []);
  const unknownFailure = await click(clickEvent({ ...completeFields, click_trans_id: "unknown", error: "-1" }));
  assert.equal(responseBody(unknownFailure).error, -9);
  assert.equal(calls.filter(x => x.options?.method === "PATCH").length, 0,
    "unknown Click transaction cannot fail the pending order");

  // PAYME handler: Basic auth, amount validation, duplicate Create/Perform, performed cancel rejection.
  const payme = loadHandler("../netlify/functions/payme-payment.js");
  setRest(async (url, options) => {
    if (url.startsWith("rpc/aivanta_payme_create_transaction")) {
      const input = JSON.parse(options.body);
      if (input.p_amount_minor !== 1000) return { ok: false, reason: "amount_mismatch" };
      return { ok: true, duplicate: true, transaction: "tx-9", create_time: 1766400000000, state: 1 };
    }
    if (url.startsWith("rpc/aivanta_payme_perform_transaction")) return {
      ok: true, duplicate: true, transaction: "tx-9", perform_time: 1766400000100, state: 2
    };
    if (url.startsWith("rpc/aivanta_payme_cancel_transaction")) return {
      ok: false, reason: "performed_refund_requires_manual_reconciliation"
    };
    return [];
  });
  const unauthorized = await payme(paymeEvent("CreateTransaction", { id: "tx-9" }, "Basic wrong"));
  assert.equal(responseBody(unauthorized).error.code, -32504, "Payme rejects invalid Merchant API credentials");
  const wrongPaymeAmount = await payme(paymeEvent("CreateTransaction", { id: "tx-9", time: 1766400000000,
    amount: 999, account: { order_id: "ORD-PAYME" } }));
  assert.equal(responseBody(wrongPaymeAmount).error.code, -31001, "Payme rejects amount mismatch");
  const created = await payme(paymeEvent("CreateTransaction", { id: "tx-9", time: 1766400000000,
    amount: 1000, account: { order_id: "ORD-PAYME" } }));
  assert.equal(responseBody(created).result.transaction, "tx-9", "Payme duplicate Create returns existing transaction");
  const performed = await payme(paymeEvent("PerformTransaction", { id: "tx-9" }));
  assert.equal(responseBody(performed).result.state, 2, "Payme duplicate Perform returns performed state");
  const cancelled = await payme(paymeEvent("CancelTransaction", { id: "tx-9", reason: 1 }));
  assert.equal(responseBody(cancelled).error.code, -31007, "Payme does not cancel/refund a performed transaction");

  // STRIPE webhook: signed event, session/order binding, amount/currency checks and duplicate delivery.
  const stripe = loadHandler("../netlify/functions/stripe-webhook.js");
  const session = { id: "cs_test_9", client_reference_id: "ORD-STRIPE", payment_status: "paid",
    amount_total: 2500, currency: "usd", payment_intent: "pi_test_9" };
  setRest(async (url) => {
    if (url.startsWith("aivanta_payment_orders?")) return [{
      amount_minor: 2500, currency: "usd", provider_checkout_id: "cs_test_9", status: "pending"
    }];
    if (url === "rpc/aivanta_complete_payment_order") return { ok: true, duplicate: true, status: "paid" };
    return [];
  });
  const stripePayload = { id: "evt_test_9", type: "checkout.session.completed", data: { object: session } };
  const invalidStripe = stripeEvent(stripePayload);
  invalidStripe.headers["stripe-signature"] = "t=1,v1=bad";
  assert.equal((await stripe(invalidStripe)).statusCode, 400, "Stripe rejects invalid or stale signatures");
  assert.equal((await stripe(stripeEvent(stripePayload))).statusCode, 200, "Stripe accepts signed paid Checkout session");
  assert.equal((await stripe(stripeEvent(stripePayload))).statusCode, 200, "Stripe duplicate webhook delivery is acknowledged");
  assert.equal(calls.filter(x => x.url === "rpc/aivanta_complete_payment_order").length, 2,
    "Stripe duplicate deliveries reach the atomic idempotent settlement RPC");

  const wrongStripePayload = { ...stripePayload, data: { object: { ...session, amount_total: 2499 } } };
  assert.equal((await stripe(stripeEvent(wrongStripePayload))).statusCode, 400, "Stripe rejects amount mismatch");
  const wrongSessionPayload = { ...stripePayload, data: { object: { ...session, id: "cs_other" } } };
  assert.equal((await stripe(stripeEvent(wrongSessionPayload))).statusCode, 400, "Stripe rejects checkout session mismatch");
  const unpaidPayload = { ...stripePayload, data: { object: { ...session, payment_status: "unpaid" } } };
  assert.equal(responseBody(await stripe(stripeEvent(unpaidPayload))).ignored, true,
    "Stripe does not settle unpaid Checkout sessions");

  // Shared SQL settlement must activate the workspace subscription atomically with payment.
  const fs = require("node:fs");
  const sql = fs.readFileSync("supabase/migrations/202612220012_multi_provider_payments.sql", "utf8");
  const start = sql.indexOf("create or replace function public.aivanta_complete_payment_order");
  const end = sql.indexOf("create or replace function public.aivanta_payme_create_transaction", start);
  const settlement = sql.slice(start, end);
  assert(settlement.includes("update public.workspace_subscriptions"), "settlement activates workspace subscription");
  assert(settlement.includes("set plan_id=ord.plan_id,status='active'"), "subscription receives paid plan and active status");
  assert(settlement.includes("insert into public.aivanta_billing_events"), "settlement records immutable billing event");

  console.log("Payment handler integration tests passed: Click, Payme and Stripe auth/signature, amount/session checks, duplicate delivery, cancellation safety and subscription activation contract.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
