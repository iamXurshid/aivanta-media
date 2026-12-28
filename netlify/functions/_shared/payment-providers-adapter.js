"use strict";
const crypto = require("node:crypto");
const { hmacSha256Hex, timingSafeEqualHex, sha256Hex } = require("./rate-limiter");

const FX_TO_USD = Object.freeze({
  USD: 1,
  UZS: 1 / 12800,
  KZT: 1 / 500
});

const PAYMENT_PROVIDERS = Object.freeze({
  click: {
    id: "click",
    name: "Click (Uzbekistan)",
    region: "UZ",
    currency: "UZS",
    protocol: "MD5 sign_string (Prepare action=0 / Complete action=1)",
    requiredEnv: ["CLICK_MERCHANT_ID", "CLICK_SERVICE_ID", "CLICK_SECRET_KEY"],
    docs: "https://docs.click.uz/"
  },
  payme: {
    id: "payme",
    name: "Payme (Uzbekistan)",
    region: "UZ",
    currency: "UZS",
    protocol: "JSON-RPC 2.0 Merchant API with HTTP Basic Auth (Paycom:<key>)",
    requiredEnv: ["PAYME_MERCHANT_ID", "PAYME_MERCHANT_KEY"],
    docs: "https://developer.help.paycom.uz/"
  },
  uzum: {
    id: "uzum",
    name: "Uzum Bank / Uzum Nasiya (Uzbekistan)",
    region: "UZ",
    currency: "UZS",
    protocol: "REST Merchant API with HMAC-SHA256 webhook signature",
    requiredEnv: ["UZUM_MERCHANT_ID", "UZUM_WEBHOOK_SECRET"],
    docs: "https://uzumbank.uz/"
  },
  kaspi: {
    id: "kaspi",
    name: "Kaspi Pay (Kazakhstan)",
    region: "KZ",
    currency: "KZT",
    protocol: "Kaspi Pay QR/Merchant API with HMAC-SHA256 webhook signature",
    requiredEnv: ["KASPI_MERCHANT_ID", "KASPI_WEBHOOK_SECRET"],
    docs: "https://guide.kaspi.kz/"
  },
  stripe: {
    id: "stripe",
    name: "Stripe (International)",
    region: "INTL",
    currency: "USD",
    protocol: "Stripe-Signature HMAC-SHA256 (t=<ts>,v1=<sig>) with 5-minute replay tolerance",
    requiredEnv: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"],
    docs: "https://docs.stripe.com/webhooks"
  }
});

function getProviderStatuses(env = process.env) {
  return Object.values(PAYMENT_PROVIDERS).map((p) => {
    const missing = p.requiredEnv.filter((k) => !env[k]);
    return {
      ...p,
      configured: missing.length === 0,
      live_mode: false,
      missing_env: missing
    };
  });
}

function buildCheckoutSession(providerId, { orderId, amountMinor, currency, returnUrl } = {}, env = process.env) {
  const id = String(providerId || "").toLowerCase();
  const spec = PAYMENT_PROVIDERS[id];
  if (!spec) {
    const err = new Error(`Unsupported payment provider: ${providerId}`);
    err.status = 400;
    throw err;
  }
  const amount = Math.max(0, Math.round(Number(amountMinor || 0)));
  if (!orderId || amount <= 0) {
    const err = new Error("order_id and positive amount_minor are required.");
    err.status = 400;
    throw err;
  }
  const cur = String(currency || spec.currency).toUpperCase();
  const missing = spec.requiredEnv.filter((k) => !env[k]);
  const configured = missing.length === 0;

  let checkoutUrl = null;
  if (id === "click") {
    const params = new URLSearchParams({
      service_id: env.CLICK_SERVICE_ID || "UNCONFIGURED",
      merchant_id: env.CLICK_MERCHANT_ID || "UNCONFIGURED",
      amount: String((amount / 100).toFixed(2)),
      transaction_param: String(orderId),
      return_url: returnUrl || "https://aivanta-news.netlify.app/billing.html"
    });
    checkoutUrl = `https://my.click.uz/services/pay?${params.toString()}`;
  } else if (id === "payme") {
    const encoded = Buffer.from(`m=${env.PAYME_MERCHANT_ID || "UNCONFIGURED"};ac.order_id=${orderId};a=${amount}`).toString("base64");
    checkoutUrl = `https://checkout.paycom.uz/${encoded}`;
  } else if (id === "uzum") {
    checkoutUrl = `https://checkout.uzumbank.uz/pay?merchant=${encodeURIComponent(env.UZUM_MERCHANT_ID || "UNCONFIGURED")}&order=${encodeURIComponent(orderId)}&amount=${amount}`;
  } else if (id === "kaspi") {
    checkoutUrl = `https://pay.kaspi.kz/pay?merchant=${encodeURIComponent(env.KASPI_MERCHANT_ID || "UNCONFIGURED")}&order=${encodeURIComponent(orderId)}&amount=${amount}`;
  } else if (id === "stripe") {
    checkoutUrl = null;
  }

  return {
    provider: id,
    order_id: String(orderId),
    amount_minor: amount,
    currency: cur,
    configured,
    live_mode: false,
    missing_env: missing,
    checkout_url: configured ? checkoutUrl : null,
    note: configured
      ? "Provider credentials present; verify in merchant sandbox before enabling live billing."
      : `Missing merchant credentials (${missing.join(", ")}). Live payment processing is NOT active.`
  };
}

function parseTimestampSec(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  const s = String(raw).trim();
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
  }
  // Support "YYYY-MM-DD HH:mm:ss" as UTC
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? s.replace(" ", "T") + "Z" : s;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function lowerHeaders(headers) {
  const lower = {};
  for (const [k, v] of Object.entries(headers || {})) lower[k.toLowerCase()] = String(v || "");
  return lower;
}

function checkReplayWindow(tsSec, nowSec, replayWindowSec, requireTimestamp) {
  if (tsSec === null) {
    if (requireTimestamp) {
      return { ok: false, reason: "missing_webhook_timestamp" };
    }
    return { ok: true, eventTimestampSec: nowSec };
  }
  if (Math.abs(nowSec - tsSec) > replayWindowSec) {
    return { ok: false, reason: "webhook_replay_window_exceeded", eventTimestampSec: tsSec };
  }
  return { ok: true, eventTimestampSec: tsSec };
}

function verifyClickWebhook(payload, secretKey, { headers = {}, nowSec, replayWindowSec, requireTimestamp = true } = {}) {
  if (!secretKey) return { valid: false, reason: "missing_click_secret_key" };
  const p = payload || {};
  const base = [
    p.click_trans_id,
    p.service_id,
    secretKey,
    p.merchant_trans_id,
    String(p.action) === "1" ? (p.merchant_prepare_id ?? "") : "",
    p.amount,
    p.action,
    p.sign_time
  ].join("");
  const expected = crypto.createHash("md5").update(base).digest("hex");
  const validSig = timingSafeEqualHex(String(p.sign_string || "").toLowerCase(), expected.toLowerCase());
  if (!validSig) {
    return { valid: false, reason: "invalid_click_sign_string" };
  }
  const lower = lowerHeaders(headers);
  const bodyTs = parseTimestampSec(p.sign_time || p.event_timestamp);
  const headerTs = parseTimestampSec(lower["x-webhook-timestamp"]);
  if (bodyTs !== null && headerTs !== null && Math.abs(bodyTs - headerTs) > 5) {
    return { valid: false, replayRejected: true, reason: "timestamp_header_mismatch" };
  }
  const resolvedTs = bodyTs !== null ? bodyTs : headerTs;
  const replay = checkReplayWindow(resolvedTs, nowSec, replayWindowSec, requireTimestamp);
  if (!replay.ok) {
    return { valid: false, replayRejected: true, reason: replay.reason };
  }
  const eventType = String(p.event_type || (String(p.action) === "1" ? "payment.completed" : "payment.prepare"));
  return {
    valid: true,
    idempotencyKey: `click:${p.click_trans_id || "0"}:${p.action ?? "x"}`,
    eventType,
    eventTimestampSec: replay.eventTimestampSec,
    reason: null
  };
}

function verifyPaymeWebhook(headers, payload, merchantKey, { nowSec, replayWindowSec, requireTimestamp } = {}) {
  if (!merchantKey) return { valid: false, reason: "missing_payme_merchant_key" };
  const lower = lowerHeaders(headers);
  const auth = lower.authorization || "";
  const match = /^Basic\s+(.+)$/i.exec(auth);
  if (!match) return { valid: false, reason: "missing_basic_auth", rpcError: { code: -32504, message: "Unauthorized" } };
  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const expected = `Paycom:${merchantKey}`;
  const validSig = timingSafeEqualHex(sha256Hex(decoded), sha256Hex(expected));
  if (!validSig) {
    return { valid: false, reason: "invalid_payme_basic_auth", rpcError: { code: -32504, message: "Unauthorized" } };
  }
  const bodyTs = parseTimestampSec(payload?.params?.time ?? payload?.event_timestamp);
  const headerTs = parseTimestampSec(lower["x-webhook-timestamp"]);
  if (bodyTs !== null && headerTs !== null && Math.abs(bodyTs - headerTs) > 5) {
    return { valid: false, replayRejected: true, reason: "timestamp_header_mismatch", rpcError: { code: -32504, message: "Timestamp mismatch" } };
  }
  const resolvedTs = bodyTs !== null ? bodyTs : headerTs;
  const replay = checkReplayWindow(resolvedTs, nowSec, replayWindowSec, requireTimestamp);
  if (!replay.ok) {
    return { valid: false, replayRejected: true, reason: replay.reason, rpcError: { code: -32504, message: "Stale webhook timestamp" } };
  }
  const method = String(payload?.method || "unknown");
  const txId = payload?.params?.id || payload?.id || "0";
  return {
    valid: true,
    idempotencyKey: `payme:${method}:${txId}`,
    eventType: method,
    eventTimestampSec: replay.eventTimestampSec,
    reason: null,
    rpcError: null
  };
}

function verifyHmacProviderWebhook(provider, headerName, headers, rawBody, secret, payload, { nowSec, replayWindowSec, requireTimestamp } = {}) {
  if (!secret) return { valid: false, reason: `missing_${provider}_secret` };
  const lower = lowerHeaders(headers);
  const received = lower[headerName] || "";
  if (!received) return { valid: false, reason: `missing_header:${headerName}` };
  const rawHeaderTs = lower["x-webhook-timestamp"] || lower[`x-${provider}-timestamp`] || "";
  const cleanSig = received.replace(/^sha256=/i, "");
  const expectedBodySig = hmacSha256Hex(secret, rawBody || "");
  const expectedTsBodySig = rawHeaderTs ? hmacSha256Hex(secret, `${rawHeaderTs}.${rawBody || ""}`) : "";
  const validSig = timingSafeEqualHex(cleanSig, expectedBodySig) || (expectedTsBodySig ? timingSafeEqualHex(cleanSig, expectedTsBodySig) : false);
  if (!validSig) {
    return { valid: false, reason: `invalid_${provider}_hmac` };
  }
  const bodyTs = parseTimestampSec(payload?.event_timestamp ?? payload?.timestamp);
  const headerTs = parseTimestampSec(rawHeaderTs);
  if (bodyTs !== null && headerTs !== null && Math.abs(bodyTs - headerTs) > 5) {
    return { valid: false, replayRejected: true, reason: "timestamp_header_mismatch" };
  }
  // Prefer signed payload timestamp (or signed header timestamp) over unsigned header
  const resolvedTs = bodyTs !== null ? bodyTs : headerTs;
  const replay = checkReplayWindow(resolvedTs, nowSec, replayWindowSec, requireTimestamp);
  if (!replay.ok) {
    return { valid: false, replayRejected: true, reason: replay.reason };
  }
  const eventId = payload?.transId || payload?.transaction_id || payload?.id || sha256Hex(rawBody).slice(0, 24);
  return {
    valid: true,
    idempotencyKey: `${provider}:${eventId}`,
    eventType: String(payload?.event || payload?.status || "payment.webhook"),
    eventTimestampSec: replay.eventTimestampSec,
    reason: null
  };
}

function verifyStripeWebhook(headers, rawBody, secret, nowSec = Math.floor(Date.now() / 1000), replayWindowSec = 300) {
  if (!secret) return { valid: false, reason: "missing_stripe_webhook_secret" };
  const lower = lowerHeaders(headers);
  const sigHeader = lower["stripe-signature"] || "";
  const parts = {};
  for (const kv of sigHeader.split(",")) {
    const [k, v] = kv.split("=");
    if (k && v) parts[k.trim()] = v.trim();
  }
  if (!parts.v1) return { valid: false, reason: "malformed_stripe_signature" };
  const t = parseTimestampSec(parts.t);
  if (t === null || t <= 0) return { valid: false, replayRejected: true, reason: "missing_webhook_timestamp" };
  if (Math.abs(nowSec - t) > replayWindowSec) return { valid: false, replayRejected: true, reason: "stripe_timestamp_out_of_tolerance" };
  const expected = hmacSha256Hex(secret, `${t}.${rawBody || ""}`);
  const valid = timingSafeEqualHex(parts.v1, expected);
  let parsed = {};
  try { parsed = JSON.parse(rawBody || "{}"); } catch {}
  return {
    valid,
    idempotencyKey: `stripe:${parsed.id || sha256Hex(rawBody).slice(0, 24)}`,
    eventType: String(parsed.type || "stripe.webhook"),
    eventTimestampSec: t,
    reason: valid ? null : "invalid_stripe_signature"
  };
}

function verifyWebhook(
  provider,
  {
    headers = {},
    rawBody = "",
    payload = null,
    secret = null,
    nowSec = Math.floor(Date.now() / 1000),
    replayWindowSec = 300,
    requireTimestamp = true
  } = {},
  env = process.env
) {
  const id = String(provider || "").toLowerCase();
  const parsed = payload || (() => { try { return JSON.parse(rawBody || "{}"); } catch { return {}; } })();
  const opts = { headers, nowSec, replayWindowSec, requireTimestamp };
  if (id === "click") return verifyClickWebhook(parsed, secret || env.CLICK_SECRET_KEY, opts);
  if (id === "payme") return verifyPaymeWebhook(headers, parsed, secret || env.PAYME_MERCHANT_KEY, opts);
  if (id === "uzum") return verifyHmacProviderWebhook("uzum", "x-uzum-signature", headers, rawBody, secret || env.UZUM_WEBHOOK_SECRET, parsed, opts);
  if (id === "kaspi") return verifyHmacProviderWebhook("kaspi", "x-kaspi-signature", headers, rawBody, secret || env.KASPI_WEBHOOK_SECRET, parsed, opts);
  if (id === "stripe") return verifyStripeWebhook(headers, rawBody, secret || env.STRIPE_WEBHOOK_SECRET, nowSec, replayWindowSec);
  return { valid: false, reason: `unknown_provider:${id}` };
}

function applySubscriptionTransition(currentStatus, eventType, { isPartialRefund = false } = {}) {
  const ev = String(eventType || "").toLowerCase();
  if (isPartialRefund || ev.includes("partial_refund") || ev === "charge.refunded.partial") {
    return { nextStatus: currentStatus || "active", action: "record_partial_refund", isPartialRefund: true };
  }
  if (ev.includes("refund") || ev.includes("canceltransaction") || ev === "charge.refunded") {
    return { nextStatus: "refunded", action: "record_refund_and_revoke", isPartialRefund: false };
  }
  if (ev.includes("failed") || ev === "invoice.payment_failed") {
    return { nextStatus: "past_due", action: "enter_grace_period", isPartialRefund: false };
  }
  if (ev.includes("canceled") || ev.includes("cancelled") || ev.includes("deleted")) {
    return { nextStatus: "canceled", action: "cancel_subscription", isPartialRefund: false };
  }
  if (ev.includes("completed") || ev.includes("paid") || ev.includes("performtransaction") || ev === "invoice.paid") {
    return { nextStatus: "active", action: "activate_or_renew", isPartialRefund: false };
  }
  if (ev.includes("pending") || ev.includes("prepare") || ev.includes("createtransaction") || ev.includes("checkperformtransaction")) {
    return { nextStatus: "pending", action: "record_pending", isPartialRefund: false };
  }
  return { nextStatus: currentStatus || "pending", action: "noop", isPartialRefund: false };
}

function normalizeAmountUsd(amountMinor, currency, explicitUsd) {
  if (explicitUsd !== undefined && explicitUsd !== null && Number.isFinite(Number(explicitUsd)) && Number(explicitUsd) >= 0) {
    return Number(Number(explicitUsd).toFixed(4));
  }
  const minor = Math.max(0, Number(amountMinor || 0));
  const rate = FX_TO_USD[String(currency || "USD").toUpperCase()] || 1;
  return Number(((minor / 100) * rate).toFixed(4));
}

module.exports = {
  PAYMENT_PROVIDERS,
  getProviderStatuses,
  buildCheckoutSession,
  verifyWebhook,
  applySubscriptionTransition,
  normalizeAmountUsd
};
