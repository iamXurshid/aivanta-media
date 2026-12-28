"use strict";
const crypto = require("node:crypto");

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS = 60;
const MAX_BUCKETS = 10_000;

const buckets = new Map();

function extractClientIp(event) {
  const h = event?.headers || {};
  const forwarded = h["x-nf-client-connection-ip"] || h["x-forwarded-for"] || h["client-ip"] || "";
  if (forwarded) return String(forwarded).split(",")[0].trim();
  return "unknown";
}

function pruneOldBuckets(now, windowMs) {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [k, timestamps] of buckets.entries()) {
    const fresh = timestamps.filter((t) => now - t < windowMs);
    if (fresh.length === 0) buckets.delete(k);
    else buckets.set(k, fresh);
  }
}

/**
 * Sliding-window rate limiter scoped by endpoint + IP / userId / workspaceId.
 * Returns { allowed, limit, remaining, retryAfterSec, headers, response? }.
 */
function checkRateLimit({
  endpoint = "default",
  event = null,
  ip = null,
  userId = null,
  workspaceId = null,
  limit = DEFAULT_MAX_REQUESTS,
  windowMs = DEFAULT_WINDOW_MS,
  now = Date.now()
} = {}) {
  const resolvedIp = ip || extractClientIp(event);
  const scope = workspaceId
    ? `ws:${workspaceId}`
    : userId
      ? `usr:${userId}`
      : `ip:${resolvedIp}`;
  const key = `${endpoint}:${scope}`;

  pruneOldBuckets(now, windowMs);

  const existing = buckets.get(key) || [];
  const fresh = existing.filter((ts) => now - ts < windowMs);

  if (fresh.length >= limit) {
    const oldest = fresh[0];
    const retryAfterMs = Math.max(1000, windowMs - (now - oldest));
    const retryAfterSec = Math.ceil(retryAfterMs / 1000);
    buckets.set(key, fresh);
    const headers = {
      "Content-Type": "application/json",
      "X-RateLimit-Limit": String(limit),
      "X-RateLimit-Remaining": "0",
      "Retry-After": String(retryAfterSec)
    };
    return {
      allowed: false,
      limit,
      remaining: 0,
      retryAfterSec,
      headers,
      response: {
        statusCode: 429,
        headers,
        body: JSON.stringify({
          error: "Too many requests. Please retry after the rate-limit window.",
          code: "RATE_LIMITED",
          retry_after_sec: retryAfterSec
        })
      }
    };
  }

  fresh.push(now);
  buckets.set(key, fresh);
  const remaining = Math.max(0, limit - fresh.length);
  return {
    allowed: true,
    limit,
    remaining,
    retryAfterSec: 0,
    headers: {
      "X-RateLimit-Limit": String(limit),
      "X-RateLimit-Remaining": String(remaining)
    }
  };
}

function resetRateLimiter() {
  buckets.clear();
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const cleanA = a.trim().toLowerCase();
  const cleanB = b.trim().toLowerCase();
  if (!cleanA || cleanA.length !== cleanB.length) return false;
  try {
    const bufA = Buffer.from(cleanA, "utf8");
    const bufB = Buffer.from(cleanB, "utf8");
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function sha256Hex(input) {
  return crypto.createHash("sha256").update(String(input || ""), "utf8").digest("hex");
}

function hmacSha256Hex(secret, payload) {
  return crypto.createHmac("sha256", String(secret || "")).update(String(payload || ""), "utf8").digest("hex");
}

module.exports = {
  checkRateLimit,
  resetRateLimiter,
  extractClientIp,
  timingSafeEqualHex,
  sha256Hex,
  hmacSha256Hex
};
