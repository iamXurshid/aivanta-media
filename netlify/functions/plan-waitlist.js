"use strict";
// GET  - is online payment open, and the configured USD/UZS rate for showing prices in so'm.
// POST - joins the waitlist for a paid plan while online payment is closed.
// Public on purpose: visitors without an account can join too. Stored addresses are never returned.
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest } = require("./_shared/aivanta");
const { isPaidPlan, isLivePaymentsEnabled } = require("./_shared/billing-plans");
const { hashIdentifier } = require("./_shared/observability");

const EMAIL = /^[^\s@<>()"',;:\\]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,24}$/i;
const WINDOW_MS = 10 * 60 * 1000;
const PER_VISITOR = 5;
const PER_HOUR_TOTAL = 200;
const visits = new Map();

function usdUzsRate(env = process.env) {
  const rate = Number(env.AIVANTA_USD_UZS_RATE || 0);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}
function paymentsOpen(env = process.env) {
  if (!isLivePaymentsEnabled()) return false;
  const has = (...names) => names.every(name => String(env[name] || "").trim());
  return Boolean(
    (usdUzsRate(env) && (has("CLICK_SERVICE_ID", "CLICK_MERCHANT_ID", "CLICK_SECRET_KEY") || has("PAYME_MERCHANT_ID", "PAYME_LOGIN", "PAYME_KEY"))) ||
    has("STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET")
  );
}
function allowVisitor(event, now = Date.now()) {
  const headers = event.headers || {};
  const visitor = hashIdentifier(String(headers["x-nf-client-connection-ip"] || headers["client-ip"] || "unknown"));
  for (const [key, entry] of visits) if (now - entry.start >= WINDOW_MS) visits.delete(key);
  const entry = visits.get(visitor) || { start: now, count: 0 };
  entry.count += 1;
  visits.set(visitor, entry);
  return entry.count <= PER_VISITOR;
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod === "GET") return json(200, { payments_open: paymentsOpen(), usd_uzs: usdUzsRate() });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  try {
    let body;
    try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Invalid request body." }); }
    const email = String(body.email || "").trim().toLowerCase();
    const planId = String(body.plan_id || "").trim().toLowerCase();
    const locale = ["uz", "ru", "en"].includes(body.locale) ? body.locale : "uz";
    if (email.length > 254 || !EMAIL.test(email)) return json(400, { error: "Enter a valid email address." });
    if (!isPaidPlan(planId)) return json(400, { error: "Choose a paid plan." });
    if (!allowVisitor(event)) return json(429, { error: "Too many requests. Please try again later." });
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const recent = await rest("plan_waitlist?created_at=gte." + encodeURIComponent(since) + "&select=id&limit=" + PER_HOUR_TOTAL);
    if ((recent || []).length >= PER_HOUR_TOTAL) return json(429, { error: "Too many requests. Please try again later." });
    try {
      await rest("plan_waitlist", { method: "POST", body: JSON.stringify({ email, plan_id: planId, locale }) });
    } catch (error) {
      // Joining twice is not an error, and the answer does not reveal who is already on the list.
      if (error?.databaseCode !== "23505") throw error;
    }
    return json(201, { ok: true, message: "You are on the list. We will write to you when payment opens." });
  } catch (error) {
    console.error("Plan waitlist failed:", String(error?.message || "").slice(0, 160));
    return json(503, { error: "Could not add you to the list. Please try again later." });
  }
};

exports._internals = { paymentsOpen, usdUzsRate, allowVisitor, EMAIL };
exports.handler = withRuntimeGuard(exports.handler);
