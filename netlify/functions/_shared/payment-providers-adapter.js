"use strict";
const crypto = require("node:crypto");
const { timingSafeEqualHex, hmacSha256Hex, sha256Hex } = require("./rate-limiter");

const PAYMENT_PROVIDERS = Object.freeze({
  click: {
    id: "click",
    name: "Click",
    region: "Uzbekistan",
    currencies: ["UZS"],
    requiredEnvVars: ["CLICK_MERCHANT_ID", "CLICK_SERVICE_ID", "CLICK_SECRET_KEY"],
    authMechanism: "MD5 sign_string (Click Merchant API Prepare/Complete)",
    docsUrl: "https://docs.click.uz/en/click-api-request/"
  },
  payme: {
    id: "payme",
    name: "Payme",
    region: "Uzbekistan",
    currencies: ["UZS"],
    requiredEnvVars: ["PAYME_MERCHANT_ID", "PAYME_MERCHANT_KEY"],
    authMechanism: "JSON-RPC 2.0 HTTP Basic Auth (Paycom:<merchant_key>)",
    docsUrl: "https://developer.help.paycom.uz/"
  },
  uzum: {
    id: "uzum",
    name: "Uzum Bank",
    region: "Uzbekistan",
    currencies: ["UZS"],
    requiredEnvVars: ["UZUM_SERVICE_ID", "UZUM_WEBHOOK_SECRET"],
    authMechanism: "HMAC-SHA256 X-Uzum-Signature header",
    docsUrl: "https://uzumbank.uz/"
  },
  kaspi: {
    id: "kaspi",
    name: "Kaspi Pay",
    region: "Kazakhstan",
    currencies: ["KZT"],
    requiredEnvVars: ["KASPI_MERCHANT_ID", "KASPI_WEBHOOK_SECRET"],
    authMechanism: "HMAC-SHA256 X-Kaspi-Signature header",
    docsUrl: "https://kaspi.kz/merchantcabinet/"
  },
  stripe: {
    id: "stripe",
    name: "Stripe",
    region: "International",
    currencies: ["USD", "EUR", "GBP"],
    requiredEnvVars: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"],
    authMechanism: "HMAC-SHA256 Stripe-Signature (t=timestamp,v1=signature)",
    docsUrl: "https://docs.stripe.com/webhooks/signatures"
  }
});

function md5Hex(str) {
  return crypto.createHash("md5").update(String(str || ""), "utf8").digest("hex");
}

function getProviderStatuses(env = process.env) {
  return Object.values(PAYMENT_PROVIDERS).map((p) => {
    const missing = p.requiredEnvVars.filter((k) => !env[k]);
    return {
      ...p,
      configured: missing.length === 0,
      live_mode: false,
      missing_env_vars: missing,
      note: missing.length === 0
        ? "Merchant credentials detected; requires authorized sandbox/live verification before enabling live_mode."
        : `Missing merchant credentials: ${missing.join(", ")}`
    };
  });
}

function buildCheckoutSession(provider, { orderId, amountMinor, currency, returnUrl = "https://aivanta.uz/subscription.html" }, env = process.env) {
  const spec = PAYMENT_PROVIDERS[String(provider || "").toLowerCase()];
  if (!spec) throw new Error(`Unsupported payment provider: ${provider}`);
  const amt = Number(amountMinor);
  if (!Number.isFinite(amt) || amt <= 0) throw new Error("amountMinor must be > 0.");
  const cur = String(currency || spec.currencies[0]).toUpperCase();
  if (!spec.currencies.includes(cur)) {
    throw new Error(`${spec.name} does not support currency ${cur} (supported: ${spec.currencies.join(", ")})`);
  }
  const missing = spec.requiredEnvVars.filter((k) => !env[k]);
  const configured = missing.length === 0;

  let checkoutUrl = null;
  if (spec.id === "click" && configured) {
    const amountMajor = (amt / 100).toFixed(2);
    checkoutUrl = `https://my.click.uz/services/pay?service_id=${encodeURIComponent(env.CLICK_SERVICE_ID)}&merchant_id=${encodeURIComponent(env.CLICK_MERCHANT_ID)}&amount=${encodeURIComponent(amountMajor)}&transaction_param=${encodeURIComponent(orderId)}&return_url=${encodeURIComponent(returnUrl)}`;
  } else if (spec.id === "payme" && configured) {
    const params = `m=${env.PAYME_MERCHANT_ID};ac.order_id=${orderId};a=${Math.round(amt)};c=${returnUrl}`;
    checkoutUrl = `https://checkout.paycom.uz/${Buffer.from(params, "utf8").toString("base64")}`;
  } else if (spec.id === "uzum" && configured) {
    checkoutUrl = `https://www.uzumbank.uz/open-service?serviceId=${encodeURIComponent(env.UZUM_SERVICE_ID)}&orderId=${encodeURIComponent(orderId)}&amount=${Math.round(amt)}`;
  } else if (spec.id === "kaspi" && configured) {
    checkoutUrl = `https://kaspi.kz/pay/${encodeURIComponent(env.KASPI_MERCHANT_ID)}?orderId=${encodeURIComponent(orderId)}&amount=${(amt / 100).toFixed(2)}`;
  }

  return {
    provider: spec.id,
    order_id: String(orderId),
    amount_minor: Math.round(amt),
    currency: cur,
    configured,
    live_mode: false,
    missing_env_vars: missing,
    checkout_url: checkoutUrl,
    status: configured ? "ready_for_redirect" : "credentials_required"
  };
}

function verifyClickWebhook(payload, secretKey) {
  if (!secretKey) return { valid: false, reason: "missing_click_secret" };
  const p = payload || {};
  const action = String(p.action ?? "");
  const base = action === "1"
    ? `${p.click_trans_id}${p.service_id}${secretKey}${p.merchant_trans_id}${p.merchant_prepare_id ?? ""}${p.amount}${action}${p.sign_time}`
    : `${p.click_trans_id}${p.service_id}${secretKey}${p.merchant_trans_id}${p.amount}${action}${p.sign_time}`;
  const expected = md5Hex(base);
  const valid = timingSafeEqualHex(String(p.sign_string || ""), expected);
  return {
    valid,
    idempotencyKey: `click:${p.click_trans_id}:${action}`,
    eventType: action === "1" ? "payment.completed" : "payment.prepare",
    reason: valid ? null : "invalid_click_md5_signature"
  };
}

function verifyPaymeWebhook(headers, payload, merchantKey) {
  if (!merchantKey) return { valid: false, reason: "missing_payme_key", rpcError: { code: -32504, message: "Unauthorized" } };
  const auth = headers?.authorization || headers?.Authorization || "";
  const match = /^Basic\s+(.+)$/i.exec(String(auth).trim());
  if (!match) return { valid: false, reason: "missing_basic_auth", rpcError: { code: -32504, message: "Unauthorized" } };
  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const expected = `Paycom:${merchantKey}`;
  const valid = timingSafeEqualHex(sha256Hex(decoded), sha256Hex(expected));
  const method = String(payload?.method || "unknown");
  const txId = payload?.params?.id || payload?.id || "0";
  return {
    valid,
    idempotencyKey: `payme:${method}:${txId}`,
    eventType: method,
    reason: valid ? null : "invalid_payme_basic_auth",
    rpcError: valid ? null : { code: -32504, message: "Unauthorized" }
  };
}

function verifyHmacProviderWebhook(provider, headerName, headers, rawBody, secret, payload) {
  if (!secret) return { valid: false, reason: `missing_${provider}_secret` };
  const lower = {};
  for (const [k, v] of Object.entries(headers || {})) lower[k.toLowerCase()] = String(v || "");
  const received = lower[headerName] || "";
  if (!received) return { valid: false, reason: `missing_header:${headerName}` };
  const expected = hmacSha256Hex(secret, rawBody || "");
  const valid = timingSafeEqualHex(received.replace(/^sha256=/i, ""), expected);
  const eventId = payload?.transId || payload?.transaction_id || payload?.id || sha256Hex(rawBody).slice(0, 24);
  return {
    valid,
    idempotencyKey: `${provider}:${eventId}`,
    eventType: String(payload?.event || payload?.status || "payment.webhook"),
    reason: valid ? null : `invalid_${provider}_hmac`
  };
}

function verifyStripeWebhook(headers, rawBody, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret) return { valid: false, reason: "missing_stripe_webhook_secret" };
  const lower = {};
  for (const [k, v] of Object.entries(headers || {})) lower[k.toLowerCase()] = String(v || "");
  const sigHeader = lower["stripe-signature"] || "";
  const parts = {};
  for (const kv of sigHeader.split(",")) {
    const [k, v] = kv.split("=");
    if (k && v) parts[k.trim()] = v.trim();
  }
  if (!parts.t || !parts.v1) return { valid: false, reason: "malformed_stripe_signature_header" };
  const ts = Number(parts.t);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) {
    return { valid: false, reason: "stripe_timestamp_out_of_tolerance" };
  }
  const expected = hmacSha256Hex(secret, `${parts.t}.${rawBody || ""}`);
  const valid = timingSafeEqualHex(parts.v1, expected);
  let parsed = {};
  try { parsed = JSON.parse(rawBody || "{}"); } catch {}
  return {
    valid,
    idempotencyKey: `stripe:${parsed.id || sha256Hex(rawBody).slice(0, 24)}`,
    eventType: String(parsed.type || "stripe.event"),
    reason: valid ? null : "invalid_stripe_v1_signature"
  };
}

function verifyWebhook(provider, { headers = {}, rawBody = "", payload = null, secret = null, nowSec = Math.floor(Date.now() / 1000) } = {}, env = process.env) {
  const id = String(provider || "").toLowerCase();
  const parsed = payload || (() => { try { return JSON.parse(rawBody || "{}"); } catch { return {}; } })();
  if (id === "click") return verifyClickWebhook(parsed, secret || env.CLICK_SECRET_KEY);
  if (id === "payme") return verifyPaymeWebhook(headers, parsed, secret || env.PAYME_MERCHANT_KEY);
  if (id === "uzum") return verifyHmacProviderWebhook("uzum", "x-uzum-signature", headers, rawBody, secret || env.UZUM_WEBHOOK_SECRET, parsed);
  if (id === "kaspi") return verifyHmacProviderWebhook("kaspi", "x-kaspi-signature", headers, rawBody, secret || env.KASPI_WEBHOOK_SECRET, parsed);
  if (id === "stripe") return verifyStripeWebhook(headers, rawBody, secret || env.STRIPE_WEBHOOK_SECRET, nowSec);
  return { valid: false, reason: `unknown_provider:${id}` };
}

function applySubscriptionTransition(currentStatus, eventType) {
  const ev = String(eventType || "").toLowerCase();
  if (ev.includes("completed") || ev.includes("paid") || ev.includes("performtransaction") || ev === "invoice.paid") {
    return { nextStatus: "active", action: "activate_or_renew" };
  }
  if (ev.includes("refund") || ev.includes("canceltransaction") || ev === "charge.refunded") {
    return { nextStatus: "refunded", action: "record_refund_and_revoke" };
  }
  if (ev.includes("failed") || ev === "invoice.payment_failed") {
    return { nextStatus: "past_due", action: "enter_grace_period" };
  }
  if (ev.includes("canceled") || ev.includes("deleted")) {
    return { nextStatus: "canceled", action: "cancel_subscription" };
  }
  return { nextStatus: currentStatus || "pending", action: "noop" };
}

module.exports = {
  PAYMENT_PROVIDERS,
  getProviderStatuses,
  buildCheckoutSession,
  verifyWebhook,
  applySubscriptionTransition
};
