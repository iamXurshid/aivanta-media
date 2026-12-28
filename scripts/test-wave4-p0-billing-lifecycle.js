"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { hmacSha256Hex } = require("../netlify/functions/_shared/rate-limiter");
const { processBillingWebhook } = require("../netlify/functions/billing-payment-gateway");

const ENV = {
  CLICK_SECRET_KEY: "click-test-secret",
  PAYME_MERCHANT_KEY: "payme-test-key",
  UZUM_WEBHOOK_SECRET: "uzum-test-secret",
  KASPI_WEBHOOK_SECRET: "kaspi-test-secret",
  STRIPE_WEBHOOK_SECRET: "whsec_wave4_test"
};

const NOW_SEC = 1798460000;

// Build signed test webhook fixtures for all 5 providers (ZERO real merchant API calls)
function buildSignedFixtures(nowSec = NOW_SEC, wsId = "ws-test-1") {
  const isoNow = new Date(nowSec * 1000).toISOString();
  const clickSignTime = isoNow.slice(0, 19).replace("T", " ");
  const clickBody = {
    workspace_id: wsId, plan_id: "starter", click_trans_id: "ck-1001", service_id: "55",
    merchant_trans_id: "ORD-1", merchant_prepare_id: "77", amount: "4900", amount_usd: 49,
    action: "1", sign_time: clickSignTime, currency: "UZS"
  };
  clickBody.sign_string = crypto.createHash("md5")
    .update(`${clickBody.click_trans_id}${clickBody.service_id}${ENV.CLICK_SECRET_KEY}${clickBody.merchant_trans_id}${clickBody.merchant_prepare_id}${clickBody.amount}${clickBody.action}${clickBody.sign_time}`)
    .digest("hex");

  const paymeBody = {
    workspace_id: wsId, plan_id: "growth", method: "PerformTransaction",
    params: { id: "pm-1002", time: nowSec * 1000 }, amount_minor: 9900, amount_usd: 99, currency: "UZS"
  };
  const paymeHeaders = { Authorization: "Basic " + Buffer.from("Paycom:" + ENV.PAYME_MERCHANT_KEY).toString("base64") };

  const uzumBody = {
    workspace_id: wsId, plan_id: "growth", transId: "uz-1003", status: "COMPLETED",
    amount_minor: 9900, amount_usd: 99, currency: "UZS", timestamp: nowSec
  };
  const uzumRaw = JSON.stringify(uzumBody);
  const uzumHeaders = { "X-Uzum-Signature": hmacSha256Hex(ENV.UZUM_WEBHOOK_SECRET, uzumRaw), "X-Webhook-Timestamp": String(nowSec) };

  const kaspiBody = {
    workspace_id: wsId, plan_id: "business", transaction_id: "kp-1004", status: "PAID",
    amount_minor: 24900, amount_usd: 249, currency: "KZT", timestamp: nowSec
  };
  const kaspiRaw = JSON.stringify(kaspiBody);
  const kaspiHeaders = { "X-Kaspi-Signature": hmacSha256Hex(ENV.KASPI_WEBHOOK_SECRET, kaspiRaw), "X-Webhook-Timestamp": String(nowSec) };

  const stripeBody = {
    workspace_id: wsId, plan_id: "business", id: "evt_st_1005", type: "invoice.paid",
    amount_minor: 24900, amount_usd: 249, currency: "USD"
  };
  const stripeRaw = JSON.stringify(stripeBody);
  const stripeHeaders = { "Stripe-Signature": `t=${nowSec},v1=${hmacSha256Hex(ENV.STRIPE_WEBHOOK_SECRET, `${nowSec}.${stripeRaw}`)}` };

  return {
    click: { provider: "click", headers: {}, rawBody: JSON.stringify(clickBody), body: clickBody },
    payme: { provider: "payme", headers: paymeHeaders, rawBody: JSON.stringify(paymeBody), body: paymeBody },
    uzum: { provider: "uzum", headers: uzumHeaders, rawBody: uzumRaw, body: uzumBody },
    kaspi: { provider: "kaspi", headers: kaspiHeaders, rawBody: kaspiRaw, body: kaspiBody },
    stripe: { provider: "stripe", headers: stripeHeaders, rawBody: stripeRaw, body: stripeBody }
  };
}

// In-memory state machine mirroring Postgres aivanta_apply_billing_webhook
function createMockBillingDb() {
  const events = new Map();
  const subs = new Map();
  return {
    events, subs,
    restFn: async (path, opts) => {
      assert.equal(path, "rpc/aivanta_apply_billing_webhook");
      const p = JSON.parse(opts.body);
      if (events.has(p.p_idempotency_key)) {
        return { ok: true, duplicate: true, applied: false, out_of_order: false };
      }
      events.set(p.p_idempotency_key, p);
      const cur = subs.get(p.p_workspace_id) || { status: "pending", plan_id: "starter", last_ts: null, refunded: 0 };
      const evMs = Date.parse(p.p_event_timestamp);
      if (cur.last_ts !== null && evMs < cur.last_ts) {
        return { ok: true, duplicate: false, applied: false, out_of_order: true, prev_status: cur.status, next_status: cur.status };
      }
      const prev = cur.status;
      if (p.p_is_partial_refund) {
        cur.refunded += p.p_amount_minor;
        cur.last_ts = evMs;
      } else {
        cur.status = p.p_target_status;
        if (p.p_plan_id) cur.plan_id = p.p_plan_id;
        if (p.p_target_status === "refunded") cur.refunded += p.p_amount_minor;
        cur.last_ts = evMs;
      }
      subs.set(p.p_workspace_id, cur);
      return { ok: true, duplicate: false, applied: true, out_of_order: false, prev_status: prev, next_status: cur.status, plan_id: cur.plan_id };
    }
  };
}

async function runAll() {
  const fixtures = buildSignedFixtures();

  // 1. All 5 providers: valid signed webhook succeeds & activates subscription
  for (const [name, fx] of Object.entries(fixtures)) {
    const db = createMockBillingDb();
    const res = await processBillingWebhook({ ...fx, env: ENV, restFn: db.restFn, nowSec: NOW_SEC });
    assert.equal(res.statusCode, 200, `${name} valid webhook must return 200`);
    assert.equal(res.body.applied, true);
    assert.equal(res.body.transition.next_status, "active");
    assert.equal(db.subs.get("ws-test-1").status, "active");
  }

  // 2. Invalid signature on ALL 5 providers -> 401, ZERO DB mutations!
  for (const [name, fx] of Object.entries(fixtures)) {
    const db = createMockBillingDb();
    const badFx = {
      ...fx,
      headers: { ...fx.headers, Authorization: "Basic d3Jvbmc=", "X-Uzum-Signature": "deadbeef", "X-Kaspi-Signature": "deadbeef", "Stripe-Signature": `t=${NOW_SEC},v1=deadbeef` },
      body: { ...fx.body, sign_string: "deadbeef" }
    };
    const res = await processBillingWebhook({ ...badFx, env: ENV, restFn: db.restFn, nowSec: NOW_SEC });
    assert.equal(res.statusCode, 401, `${name} bad sig must return 401`);
    assert.equal(db.events.size, 0, `${name} bad sig must NOT write to DB`);
    assert.equal(db.subs.size, 0, `${name} bad sig must NOT mutate subscription`);
  }

  // 3. Replay attack (stale timestamp > 300s) on ALL 5 providers -> 401, ZERO DB mutations!
  for (const [name, fx] of Object.entries(fixtures)) {
    const db = createMockBillingDb();
    const res = await processBillingWebhook({ ...fx, env: ENV, restFn: db.restFn, nowSec: NOW_SEC + 601 });
    assert.equal(res.statusCode, 401, `${name} stale webhook must return 401`);
    assert.equal(res.body.replay_rejected, true);
    assert.equal(db.events.size, 0);
  }

  // 4. Duplicate webhook (same idempotency_key) -> deduplicated, ZERO second mutation!
  {
    const db = createMockBillingDb();
    const r1 = await processBillingWebhook({ ...fixtures.stripe, env: ENV, restFn: db.restFn, nowSec: NOW_SEC });
    assert.equal(r1.body.applied, true);
    const r2 = await processBillingWebhook({ ...fixtures.stripe, env: ENV, restFn: db.restFn, nowSec: NOW_SEC });
    assert.equal(r2.statusCode, 200);
    assert.equal(r2.body.duplicate, true);
    assert.equal(r2.body.applied, false);
    assert.equal(db.events.size, 1);
  }

  // 5. Out-of-order older event MUST NOT downgrade newer subscription state!
  {
    const db = createMockBillingDb();
    // Newer event at NOW_SEC activates subscription
    const rNew = await processBillingWebhook({ ...fixtures.stripe, env: ENV, restFn: db.restFn, nowSec: NOW_SEC });
    assert.equal(rNew.body.transition.next_status, "active");

    // Older failed event at NOW_SEC - 120 (within 300s replay window, but older than last_webhook_event_at!)
    const olderTs = NOW_SEC - 120;
    const oldBody = { workspace_id: "ws-test-1", id: "evt_old_fail", type: "invoice.payment_failed", amount_minor: 24900, currency: "USD" };
    const oldRaw = JSON.stringify(oldBody);
    const oldHeaders = { "Stripe-Signature": `t=${olderTs},v1=${hmacSha256Hex(ENV.STRIPE_WEBHOOK_SECRET, `${olderTs}.${oldRaw}`)}` };
    const rOld = await processBillingWebhook({ provider: "stripe", headers: oldHeaders, rawBody: oldRaw, body: oldBody, env: ENV, restFn: db.restFn, nowSec: NOW_SEC });
    assert.equal(rOld.statusCode, 200);
    assert.equal(rOld.body.out_of_order, true);
    assert.equal(rOld.body.applied, false);
    assert.equal(db.subs.get("ws-test-1").status, "active", "Newer active state MUST be preserved!");
  }

  // 6. Full lifecycle: pending -> active -> past_due -> active -> partial_refund (stays active) -> refunded -> canceled
  {
    const db = createMockBillingDb();
    const sendStripe = async (id, type, ts, extra = {}) => {
      const b = { workspace_id: "ws-lc", plan_id: "growth", id, type, amount_minor: 9900, amount_usd: 99, currency: "USD", ...extra };
      const raw = JSON.stringify(b);
      const h = { "Stripe-Signature": `t=${ts},v1=${hmacSha256Hex(ENV.STRIPE_WEBHOOK_SECRET, `${ts}.${raw}`)}` };
      return processBillingWebhook({ provider: "stripe", headers: h, rawBody: raw, body: b, env: ENV, restFn: db.restFn, nowSec: ts });
    };
    assert.equal((await sendStripe("e1", "payment.pending", NOW_SEC)).body.transition.next_status, "pending");
    assert.equal((await sendStripe("e2", "invoice.paid", NOW_SEC + 10)).body.transition.next_status, "active");
    assert.equal((await sendStripe("e3", "invoice.payment_failed", NOW_SEC + 20)).body.transition.next_status, "past_due");
    assert.equal((await sendStripe("e4", "invoice.paid", NOW_SEC + 30)).body.transition.next_status, "active");
    const pr = await sendStripe("e5", "charge.refunded", NOW_SEC + 40, { is_partial_refund: true, refunded_amount_minor: 2000, amount_usd: 20 });
    assert.equal(pr.body.transition.next_status, "active");
    assert.equal(pr.body.transition.is_partial_refund, true);
    assert.equal(db.subs.get("ws-lc").refunded, 2000);
    assert.equal((await sendStripe("e6", "charge.refunded", NOW_SEC + 50)).body.transition.next_status, "refunded");
    assert.equal((await sendStripe("e7", "customer.subscription.deleted", NOW_SEC + 60)).body.transition.next_status, "canceled");
  }

  console.log("Wave 4.1 P0-3 Billing Webhook -> Subscription Lifecycle (all 5 providers + replay + dedup + out-of-order + full lifecycle) PASSED.");
}

runAll().catch((err) => { console.error(err); process.exit(1); });
