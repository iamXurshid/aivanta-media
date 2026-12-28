"use strict";
const { json, rest, authenticate, handleCorsPreflight } = require("./_shared/aivanta");
const { checkRateLimit, sha256Hex } = require("./_shared/rate-limiter");
const {
  getProviderStatuses,
  buildCheckoutSession,
  verifyWebhook,
  applySubscriptionTransition,
  normalizeAmountUsd
} = require("./_shared/payment-providers-adapter");

async function processBillingWebhook({
  provider,
  headers,
  rawBody,
  body,
  env = process.env,
  restFn = rest,
  nowSec = Math.floor(Date.now() / 1000)
}) {
  const prov = String(provider || "").toLowerCase();
  const check = verifyWebhook(
    prov,
    {
      headers,
      rawBody,
      payload: body,
      nowSec,
      replayWindowSec: 300,
      requireTimestamp: true
    },
    env
  );

  if (!check.valid) {
    return {
      statusCode: 401,
      body: {
        ok: false,
        error: check.replayRejected ? "Webhook timestamp outside replay protection window." : "Invalid webhook signature.",
        reason: check.reason,
        replay_rejected: Boolean(check.replayRejected),
        rpc_error: check.rpcError || null
      }
    };
  }

  const isPartialRefund = Boolean(
    body.is_partial_refund ||
    (body.refunded_amount_minor && body.amount_minor && Number(body.refunded_amount_minor) > 0 && Number(body.refunded_amount_minor) < Number(body.amount_minor))
  );
  const transition = applySubscriptionTransition(null, check.eventType, { isPartialRefund });

  const currency = String(body.currency || (prov === "kaspi" ? "KZT" : prov === "stripe" ? "USD" : "UZS")).toUpperCase();
  const amountMinor = Math.max(0, Math.round(Number(
    isPartialRefund && body.refunded_amount_minor ? body.refunded_amount_minor : (body.amount_minor ?? body.amount ?? 0)
  )));
  const amountUsd = normalizeAmountUsd(amountMinor, currency, body.amount_usd);
  const eventTsIso = new Date((check.eventTimestampSec || nowSec) * 1000).toISOString();

  // Atomic idempotent event insert + out-of-order check + workspace_subscriptions lifecycle update
  const rpcRes = await restFn("rpc/aivanta_apply_billing_webhook", {
    method: "POST",
    body: JSON.stringify({
      p_provider: prov,
      p_idempotency_key: check.idempotencyKey,
      p_event_type: check.eventType,
      p_workspace_id: body.workspace_id || null,
      p_plan_id: body.plan_id || null,
      p_amount_minor: amountMinor,
      p_amount_usd: amountUsd,
      p_currency: currency,
      p_payload_hash: sha256Hex(rawBody || ""),
      p_event_timestamp: eventTsIso,
      p_target_status: transition.nextStatus,
      p_is_partial_refund: transition.isPartialRefund
    })
  });

  const outcome = Array.isArray(rpcRes) ? rpcRes[0] : rpcRes;
  if (!outcome || outcome.ok !== true) {
    const err = new Error(outcome?.reason || "Atomic billing webhook apply failed.");
    err.status = 500;
    throw err;
  }

  return {
    statusCode: 200,
    body: {
      ok: true,
      idempotency_key: check.idempotencyKey,
      duplicate: Boolean(outcome.duplicate),
      deduplicated: Boolean(outcome.duplicate),
      out_of_order: Boolean(outcome.out_of_order),
      applied: Boolean(outcome.applied),
      transition: {
        action: transition.action,
        prev_status: outcome.prev_status || null,
        next_status: outcome.next_status || transition.nextStatus,
        plan_id: outcome.plan_id || body.plan_id || null,
        is_partial_refund: transition.isPartialRefund
      }
    }
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return handleCorsPreflight(event);
  const ipLimit = checkRateLimit({ endpoint: "billing-payment-gateway", event, limit: 60, windowMs: 60_000 });
  if (!ipLimit.allowed) return ipLimit.response;

  try {
    if (event.httpMethod === "GET") {
      return json(200, { ok: true, providers: getProviderStatuses(process.env) }, event);
    }

    if (event.httpMethod === "POST") {
      const rawBody = event.body || "";
      const body = JSON.parse(rawBody || "{}");
      const qs = event.queryStringParameters || {};
      const action = String(qs.action || body.action || "create_checkout");

      if (action === "webhook") {
        const provider = String(qs.provider || body.provider || "").toLowerCase();
        const res = await processBillingWebhook({
          provider,
          headers: event.headers,
          rawBody,
          body
        });
        return json(res.statusCode, res.body);
      }

      const auth = await authenticate(event);
      if (auth.error) return auth.error;

      if (action === "create_checkout") {
        const session = buildCheckoutSession(body.provider, {
          orderId: body.order_id || `ord-${Date.now()}`,
          amountMinor: body.amount_minor,
          currency: body.currency,
          returnUrl: body.return_url
        }, process.env);
        return json(200, { ok: true, session });
      }

      return json(400, { error: `Unsupported action: ${action}` });
    }

    return json(405, { error: "Method not allowed." });
  } catch (err) {
    return json(err.status || 500, { error: err.message || "Billing gateway error." });
  }
};

exports.processBillingWebhook = processBillingWebhook;
