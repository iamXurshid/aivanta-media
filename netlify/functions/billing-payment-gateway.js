"use strict";
const { json, rest, authenticate } = require("./_shared/aivanta");
const { checkRateLimit, sha256Hex } = require("./_shared/rate-limiter");
const {
  getProviderStatuses,
  buildCheckoutSession,
  verifyWebhook,
  applySubscriptionTransition
} = require("./_shared/payment-providers-adapter");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  const ipLimit = checkRateLimit({ endpoint: "billing-payment-gateway", event, limit: 60, windowMs: 60_000 });
  if (!ipLimit.allowed) return ipLimit.response;

  try {
    if (event.httpMethod === "GET") {
      return json(200, { ok: true, providers: getProviderStatuses(process.env) });
    }

    if (event.httpMethod === "POST") {
      const rawBody = event.body || "";
      const body = JSON.parse(rawBody || "{}");
      const qs = event.queryStringParameters || {};
      const action = String(qs.action || body.action || "create_checkout");

      if (action === "webhook") {
        const provider = String(qs.provider || body.provider || "").toLowerCase();
        const check = verifyWebhook(provider, { headers: event.headers, rawBody, payload: body }, process.env);
        if (!check.valid) {
          return json(401, { ok: false, error: "Invalid webhook signature.", reason: check.reason, rpc_error: check.rpcError || null });
        }

        // Idempotency deduplication via payment_webhook_events
        const existing = await rest(
          `payment_webhook_events?idempotency_key=eq.${encodeURIComponent(check.idempotencyKey)}&select=id,status&limit=1`
        ).catch(() => []);
        if (existing?.length) {
          return json(200, { ok: true, duplicate: true, idempotency_key: check.idempotencyKey });
        }

        const transition = applySubscriptionTransition("pending", check.eventType);
        await rest("payment_webhook_events", {
          method: "POST",
          body: JSON.stringify({
            provider,
            idempotency_key: check.idempotencyKey,
            event_type: check.eventType,
            workspace_id: body.workspace_id || null,
            amount_minor: Number(body.amount_minor || body.amount || 0),
            currency: String(body.currency || (provider === "kaspi" ? "KZT" : provider === "stripe" ? "USD" : "UZS")).toUpperCase(),
            signature_valid: true,
            status: transition.nextStatus === "refunded" ? "refunded" : "processed",
            payload_hash: sha256Hex(rawBody),
            processed_at: new Date().toISOString()
          })
        });

        return json(200, { ok: true, idempotency_key: check.idempotencyKey, transition });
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
