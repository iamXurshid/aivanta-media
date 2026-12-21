"use strict";

const crypto = require("node:crypto");

const MAX_SKEW_MS = 5 * 60 * 1000;

function deriveTriggerKey() {
  const secret = process.env.AIVANTA_INTERNAL_TRIGGER_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Internal trigger signing secret is not configured.");
  return crypto.createHmac("sha256", secret).update("aivanta-internal-trigger-v1").digest();
}

function getHeader(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return String(v || "");
  }
  return "";
}

function signInternalTrigger(payload, nowMs = Date.now()) {
  const ts = String(Math.floor(nowMs));
  const sig = crypto.createHmac("sha256", deriveTriggerKey()).update(`${ts}.${payload}`).digest("hex");
  return {
    "X-Aivanta-Trigger-Timestamp": ts,
    "X-Aivanta-Trigger-Signature": sig
  };
}

function verifyInternalTrigger(event, payload, nowMs = Date.now()) {
  if (!event || event.httpMethod !== "POST") {
    return { ok: false, statusCode: 405, reason: "Method not allowed." };
  }
  const tsRaw = getHeader(event.headers, "x-aivanta-trigger-timestamp");
  const sigHex = getHeader(event.headers, "x-aivanta-trigger-signature");
  if (!/^\d{10,16}$/.test(tsRaw) || !/^[0-9a-f]{64}$/i.test(sigHex)) {
    return { ok: false, statusCode: 401, reason: "Unauthorized." };
  }
  const ts = Number(tsRaw);
  if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > MAX_SKEW_MS) {
    return { ok: false, statusCode: 401, reason: "Unauthorized." };
  }
  let expectedHex;
  try {
    expectedHex = crypto.createHmac("sha256", deriveTriggerKey()).update(`${tsRaw}.${payload}`).digest("hex");
  } catch {
    return { ok: false, statusCode: 503, reason: "Internal trigger signing secret is not configured." };
  }
  const a = Buffer.from(sigHex.toLowerCase(), "hex");
  const b = Buffer.from(expectedHex, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, statusCode: 401, reason: "Unauthorized." };
  }
  return { ok: true };
}

module.exports = { signInternalTrigger, verifyInternalTrigger };
