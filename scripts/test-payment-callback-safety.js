"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

const click = fs.readFileSync("netlify/functions/click-payment.js", "utf8");
const payme = fs.readFileSync("netlify/functions/payme-payment.js", "utf8");
const stripe = fs.readFileSync("netlify/functions/stripe-webhook.js", "utf8");
const paymentSql = fs.readFileSync("supabase/migrations/202612220012_multi_provider_payments.sql", "utf8");
const clickSql = fs.readFileSync("supabase/migrations/202612220013_click_prepare_idempotency.sql", "utf8");
const clickCancelSql = fs.readFileSync("supabase/migrations/202612220017_click_cancel_transaction_safety.sql", "utf8");
const workflow = fs.readFileSync(".github/workflows/plan-usage-quality.yml", "utf8");

// Shared settlement RPC: serialized, amount-bound, provider-bound and idempotent.
assert.match(paymentSql, /where order_code = p_order_code and provider = p_provider for update/i,
  "settlement must lock the exact provider order");
assert.match(paymentSql, /if ord\.status = 'paid' then[\s\S]*ord\.provider_transaction_id = p_provider_transaction_id[\s\S]*'duplicate',true/i,
  "replayed settlement with the same transaction must be an idempotent success");
assert.match(paymentSql, /return jsonb_build_object\('ok',false,'reason','already_paid'\)/,
  "a different transaction must not reuse an already-paid order");
assert.match(paymentSql, /ord\.amount_minor <> p_amount_minor or ord\.currency <> lower\(p_currency\)/,
  "settlement must reject wrong amount or currency");
assert.match(paymentSql, /ord\.status <> 'pending'[\s\S]*'order_not_payable'/,
  "failed, expired or refunded orders must not be settled");
assert.match(paymentSql, /'provider_transaction_reused'/,
  "one provider transaction must never settle two orders");
assert.match(paymentSql, /provider_transaction_not_prepared/,
  "Click and Payme settlement must require a prepared provider transaction");
assert.match(paymentSql, /on conflict\(provider,provider_transaction_id\) do nothing/i,
  "duplicate settlement must not duplicate immutable billing events");

// Click: a late failure callback must not reverse a completed transaction.
assert.match(click, /aivanta_click_cancel_transaction/,
  "negative Click callbacks must use the atomic cancellation RPC");
assert.match(clickCancelSql, /where order_code=p_order_code and provider='click' for update/i,
  "Click cancellation must lock the target order");
assert.match(clickCancelSql, /provider='click' and provider_transaction_id=p_click_transaction_id for update/i,
  "Click cancellation must lock the exact provider transaction");
assert.match(clickCancelSql, /tx\.payment_order_id<>ord\.id[\s\S]*tx\.state<>1/,
  "Click cancellation must reject a mismatched or non-prepared transaction");
assert.match(clickCancelSql, /where id=ord\.id and status='pending'/,
  "Click cancellation may fail only a pending order");
assert.match(clickCancelSql, /state=-1[\s\S]*status='failed'/,
  "Click cancellation updates transaction and order in one database function");
assert.match(click, /provider_callback_error:"amount_mismatch"/, "charged Click amount mismatches must be preserved for reconciliation");
assert.match(click, /aivanta_complete_payment_order/,
  "valid Click completion must use the shared atomic settlement RPC");
assert.match(click, /function parseUzsAmountMinor\\(value\\)/,
  "Click amount conversion must use strict decimal parsing");
assert.match(click, /BigInt\\(match\\[1\\]\\)/,
  "Click amount conversion must avoid floating-point rounding");
assert.doesNotMatch(click, /Math\\.round\\(Number\\(p\\.amount\\)\\*100\\)/,
  "Click callbacks must not round malformed amounts into valid minor units");

// Click prepare retries are idempotent; conflicting transaction reuse is rejected.
assert.match(clickSql, /if tx\.payment_order_id<>ord\.id or tx\.amount_minor<>p_amount_minor then[\s\S]*'transaction_conflict'/,
  "Click transaction ID reuse with different order/amount must be rejected");
assert.match(clickSql, /'duplicate',true,'prepare_id',ord\.click_prepare_id/,
  "repeated Click Prepare must return the original prepare ID");
assert.match(clickSql, /another_transaction_prepared/,
  "a second active Click transaction must not be prepared for the same order");

// Payme Create/Perform/Cancel callbacks must preserve their state machine.
assert.match(paymentSql, /if tx\.payment_order_id <> ord\.id or tx\.amount_minor <> p_amount_minor then[\s\S]*'transaction_conflict'/,
  "Payme transaction ID reuse with a different order/amount must be rejected");
assert.match(paymentSql, /'duplicate',true,'transaction',tx\.id/,
  "repeated Payme CreateTransaction must return the existing transaction");
assert.match(paymentSql, /if tx\.state=2 then[\s\S]*'duplicate',true[\s\S]*'state',2/,
  "repeated Payme PerformTransaction must be idempotent");
assert.match(paymentSql, /if tx\.state in \(-1,-2\) then[\s\S]*'duplicate',true/,
  "repeated Payme cancellation must be idempotent");
assert.match(paymentSql, /performed_refund_requires_manual_reconciliation/,
  "Payme must not silently cancel/refund a performed transaction");
assert.match(payme, /amount_mismatch/,
  "Payme CreateTransaction must reject an amount mismatch");

// Stripe: only verified paid sessions with matching order/session/amount/currency can settle.
assert.match(stripe, /verifyStripeSignature\(raw/);
assert.match(stripe, /session\.payment_status!==\"paid\"/);
assert.match(stripe, /order\.provider_checkout_id&&order\.provider_checkout_id!==session\.id/,
  "Stripe session must match the checkout session stored on the order");
assert.match(stripe, /amount!==Number\(order\.amount_minor\)\|\|currency!==order\.currency/,
  "Stripe amount and currency mismatch must be rejected");
assert.match(stripe, /aivanta_complete_payment_order/,
  "Stripe must use the shared idempotent settlement RPC");
assert.match(stripe, /Payment received; subscription activation requires reconciliation/,
  "Stripe activation failure must be surfaced for reconciliation, not acknowledged as paid");

assert.match(workflow, /scripts\/test-payment-callback-safety\.js/,
  "billing quality CI must include callback safety checks");
assert.match(workflow, /scripts\/test-payment-handler-integration\.js/,
  "billing quality CI must include payment handler integration tests");
assert(fs.existsSync("scripts/test-payment-handler-integration.js"),
  "payment handler integration test file must be present");
execFileSync(process.execPath, ["scripts/test-payment-handler-integration.js"], { stdio: "inherit" });
console.log("Payment callback safety contract checks passed: duplicate delivery, transaction reuse, amount/currency mismatch, cancelled/performed state and Stripe session binding.");
