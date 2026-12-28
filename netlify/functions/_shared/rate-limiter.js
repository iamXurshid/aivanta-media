"use strict";
const crypto = require("node:crypto");

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS = 60;
const MAX_BUCKETS = 10_000;

// Central configuration-driven rate-limit policies (strictly separate from Cost Guard!)
const RATE_LIMIT_POLICIES = Object.freeze({
  default: Object.freeze({
    windowMs: 60_000,
    anonymousLimit: 20,
    authenticatedLimit: 60,
    workspaceLimit: 180,
    sensitive: false
  }),
  "billing-payment-gateway": Object.freeze({
    windowMs: 60_000,
    anonymousLimit: 30,
    authenticatedLimit: 60,
    workspaceLimit: 120,
    sensitive: true
  }),
  "video-render-engine": Object.freeze({
    windowMs: 60_000,
    anonymousLimit: 10,
    authenticatedLimit: 30,
    workspaceLimit: 60,
    sensitive: true
  }),
  "superadmin-control-center": Object.freeze({
    windowMs: 60_000,
    anonymousLimit: 5,
    authenticatedLimit: 30,
    workspaceLimit: 60,
    sensitive: true
  }),
  "creative-studio": Object.freeze({
    windowMs: 60_000,
    anonymousLimit: 10,
    authenticatedLimit: 40,
    workspaceLimit: 100,
    sensitive: true
  }),
  "community-manager": Object.freeze({
    windowMs: 60_000,
    anonymousLimit: 15,
    authenticatedLimit: 60,
    workspaceLimit: 150,
    sensitive: false
  }),
  "real-analytics": Object.freeze({
    windowMs: 60_000,
    anonymousLimit: 15,
    authenticatedLimit: 60,
    workspaceLimit: 150,
    sensitive: false
  }),
  "social-diagnostics": Object.freeze({
    windowMs: 60_000,
    anonymousLimit: 15,
    authenticatedLimit: 60,
    workspaceLimit: 150,
    sensitive: false
  })
});

const buckets = new Map();

function isProductionEnv(env = process.env) {
  const explicit = String(env.AIVANTA_ENV || "").trim().toLowerCase();
  if (explicit) return explicit === "production" || explicit === "prod";
  const context = String(env.CONTEXT || "").trim().toLowerCase();
  if (context) return context === "production";
  return String(env.NODE_ENV || "").trim().toLowerCase() === "production";
}

function extractClientIp(event) {
  const h = event?.headers || {};
  const forwarded = h["x-nf-client-connection-ip"] || h["x-forwarded-for"] || h["client-ip"] || "";
  if (forwarded) return String(forwarded).split(",")[0].trim();
  return "unknown";
}

function resolveRateLimitPolicy(endpoint = "default", env = process.env) {
  const base = RATE_LIMIT_POLICIES[endpoint] || RATE_LIMIT_POLICIES.default;
  const envPrefix = "AIVANTA_RL_" + String(endpoint || "default").toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const parsePosInt = (val, fallback) => {
    const n = Number(val);
    return Number.isInteger(n) && n > 0 ? n : fallback;
  };
  return {
    endpoint,
    windowMs: parsePosInt(env[`${envPrefix}_WINDOW_MS`], base.windowMs),
    anonymousLimit: parsePosInt(env[`${envPrefix}_ANON_LIMIT`], base.anonymousLimit),
    authenticatedLimit: parsePosInt(env[`${envPrefix}_AUTH_LIMIT`], base.authenticatedLimit),
    workspaceLimit: parsePosInt(env[`${envPrefix}_WORKSPACE_LIMIT`], base.workspaceLimit),
    sensitive: base.sensitive
  };
}

function pruneOldBuckets(now, windowMs) {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [k, timestamps] of buckets.entries()) {
    const fresh = timestamps.filter((t) => now - t < windowMs);
    if (fresh.length === 0) buckets.delete(k);
    else buckets.set(k, fresh);
  }
}

function buildRateLimitResult({ allowed, limit, remaining, resetAtMs, retryAfterSec = 0, unavailable = false, backend = "memory" }) {
  const resetAtSec = Math.ceil(resetAtMs / 1000);
  if (unavailable) {
    const headers = {
      "Content-Type": "application/json",
      "Retry-After": String(Math.max(1, retryAfterSec || 30))
    };
    return {
      allowed: false,
      unavailable: true,
      backend,
      limit,
      remaining: 0,
      resetAtSec,
      retryAfterSec: Math.max(1, retryAfterSec || 30),
      headers,
      response: {
        statusCode: 503,
        headers,
        body: JSON.stringify({
          error: "Rate-limit protection storage is temporarily unavailable. Request blocked fail-closed.",
          code: "RATE_LIMIT_STORE_UNAVAILABLE",
          retry_after_sec: Math.max(1, retryAfterSec || 30)
        })
      }
    };
  }

  if (!allowed) {
    const safeRetry = Math.max(1, Math.ceil(retryAfterSec || 1));
    const headers = {
      "Content-Type": "application/json",
      "X-RateLimit-Limit": String(limit),
      "X-RateLimit-Remaining": "0",
      "X-RateLimit-Reset": String(resetAtSec),
      "Retry-After": String(safeRetry)
    };
    return {
      allowed: false,
      unavailable: false,
      backend,
      limit,
      remaining: 0,
      resetAtSec,
      retryAfterSec: safeRetry,
      headers,
      response: {
        statusCode: 429,
        headers,
        body: JSON.stringify({
          error: "Too many requests. Please retry after the rate-limit window.",
          code: "RATE_LIMITED",
          retry_after_sec: safeRetry
        })
      }
    };
  }

  return {
    allowed: true,
    unavailable: false,
    backend,
    limit,
    remaining: Math.max(0, remaining),
    resetAtSec,
    retryAfterSec: 0,
    headers: {
      "X-RateLimit-Limit": String(limit),
      "X-RateLimit-Remaining": String(Math.max(0, remaining)),
      "X-RateLimit-Reset": String(resetAtSec)
    }
  };
}

/**
 * Atomic async store (in-process reference / test double for distributed store).
 * Serializes increments per key so parallel bursts cannot bypass the limit.
 */
function createAtomicStore({ simulateUnavailable = false } = {}) {
  const windows = new Map();
  let unavailable = Boolean(simulateUnavailable);

  return {
    name: "atomic-store",
    setUnavailable(flag) { unavailable = Boolean(flag); },
    clear() { windows.clear(); },
    async consume({ key, limit, windowMs, now = Date.now() }) {
      if (unavailable) {
        throw new Error("Distributed rate-limit store is unavailable.");
      }
      // Fixed-window atomic counter with automatic expiry
      const bucketStart = Math.floor(now / windowMs) * windowMs;
      const resetAtMs = bucketStart + windowMs;
      const entry = windows.get(key);
      let count;
      if (!entry || entry.bucketStart !== bucketStart) {
        count = 1;
        windows.set(key, { bucketStart, resetAtMs, count });
      } else {
        if (entry.count >= limit) {
          const retryAfterSec = Math.max(1, Math.ceil((resetAtMs - now) / 1000));
          return {
            allowed: false,
            count: entry.count,
            limit,
            remaining: 0,
            resetAtMs,
            retryAfterSec
          };
        }
        entry.count += 1;
        count = entry.count;
      }
      return {
        allowed: true,
        count,
        limit,
        remaining: Math.max(0, limit - count),
        resetAtMs,
        retryAfterSec: 0
      };
    }
  };
}

/**
 * Distributed Supabase RPC store adapter.
 * Requires future approved forward-only migration creating rate_limit_buckets + aivanta_consume_rate_limit RPC
 * (documented in docs/wave4-security-hardening.md; NOT applied in Wave 4.4).
 */
function createSupabaseRpcRateLimitStore({ restFn, rpcName = "rpc/aivanta_consume_rate_limit" } = {}) {
  if (typeof restFn !== "function") {
    throw new Error("createSupabaseRpcRateLimitStore requires restFn.");
  }
  return {
    name: "supabase-rpc",
    async consume({ key, limit, windowMs, now = Date.now() }) {
      const res = await restFn(rpcName, {
        method: "POST",
        body: JSON.stringify({
          p_key: String(key),
          p_limit: Math.max(1, Math.floor(Number(limit))),
          p_window_ms: Math.max(1000, Math.floor(Number(windowMs))),
          p_now_ms: Math.floor(Number(now))
        })
      });
      const row = Array.isArray(res) ? res[0] : res;
      if (!row || typeof row.allowed !== "boolean") {
        throw new Error("Invalid response from distributed rate-limit RPC.");
      }
      const resetAtMs = Number(row.reset_at_ms || (now + windowMs));
      const retryAfterSec = row.allowed ? 0 : Math.max(1, Number(row.retry_after_sec || Math.ceil((resetAtMs - now) / 1000)));
      return {
        allowed: row.allowed,
        count: Number(row.current_count || 0),
        limit: Number(row.limit_val || limit),
        remaining: Math.max(0, Number(row.remaining ?? (limit - Number(row.current_count || 0)))),
        resetAtMs,
        retryAfterSec
      };
    }
  };
}

/**
 * Distributed async rate-limit check with:
 * - workspace / user / IP / endpoint scoping
 * - authenticated vs anonymous separate policies
 * - strict fail-closed in production when distributed store is missing or unavailable on sensitive endpoints
 */
async function checkRateLimitDistributed({
  endpoint = "default",
  event = null,
  ip = null,
  userId = null,
  workspaceId = null,
  authenticated = null,
  limit = null,
  windowMs = null,
  sensitive = null,
  failClosed = null,
  store = null,
  env = process.env,
  now = Date.now()
} = {}) {
  const policy = resolveRateLimitPolicy(endpoint, env);
  const isAuth = authenticated !== null ? Boolean(authenticated) : Boolean(userId || workspaceId);
  const effectiveWindowMs = windowMs || policy.windowMs;
  const effectiveSensitive = sensitive !== null ? Boolean(sensitive) : policy.sensitive;
  const effectiveFailClosed = failClosed !== null ? Boolean(failClosed) : effectiveSensitive;

  const resolvedIp = ip || extractClientIp(event);
  let scope;
  let defaultLimit;
  if (workspaceId) {
    scope = `ws:${workspaceId}`;
    defaultLimit = policy.workspaceLimit;
  } else if (userId) {
    scope = `usr:${userId}`;
    defaultLimit = policy.authenticatedLimit;
  } else {
    scope = `ip:${resolvedIp}`;
    defaultLimit = isAuth ? policy.authenticatedLimit : policy.anonymousLimit;
  }
  const effectiveLimit = limit || defaultLimit;
  const authTag = isAuth ? "auth" : "anon";
  const key = `rl:${endpoint}:${authTag}:${scope}`;

  if (!store) {
    if (isProductionEnv(env) && effectiveFailClosed) {
      return buildRateLimitResult({
        allowed: false,
        unavailable: true,
        backend: "none",
        limit: effectiveLimit,
        remaining: 0,
        resetAtMs: now + effectiveWindowMs,
        retryAfterSec: 30
      });
    }
    // Non-production / local development fallback
    return checkRateLimit({
      endpoint: `${endpoint}:${authTag}`,
      event,
      ip: resolvedIp,
      userId,
      workspaceId,
      limit: effectiveLimit,
      windowMs: effectiveWindowMs,
      now
    });
  }

  try {
    const outcome = await store.consume({
      key,
      limit: effectiveLimit,
      windowMs: effectiveWindowMs,
      now
    });
    return buildRateLimitResult({
      allowed: outcome.allowed,
      unavailable: false,
      backend: store.name || "distributed",
      limit: outcome.limit,
      remaining: outcome.remaining,
      resetAtMs: outcome.resetAtMs,
      retryAfterSec: outcome.retryAfterSec
    });
  } catch {
    if (effectiveFailClosed || isProductionEnv(env)) {
      return buildRateLimitResult({
        allowed: false,
        unavailable: true,
        backend: store.name || "distributed",
        limit: effectiveLimit,
        remaining: 0,
        resetAtMs: now + effectiveWindowMs,
        retryAfterSec: 30
      });
    }
    return checkRateLimit({
      endpoint: `${endpoint}:${authTag}`,
      event,
      ip: resolvedIp,
      userId,
      workspaceId,
      limit: effectiveLimit,
      windowMs: effectiveWindowMs,
      now
    });
  }
}

/**
 * Multi-scope check: enforces IP + User + Workspace limits independently.
 */
async function checkMultiScopeRateLimit({
  endpoint = "default",
  event = null,
  ip = null,
  userId = null,
  workspaceId = null,
  authenticated = null,
  store = null,
  env = process.env,
  now = Date.now()
} = {}) {
  const isAuth = authenticated !== null ? Boolean(authenticated) : Boolean(userId || workspaceId);
  const ipRes = await checkRateLimitDistributed({ endpoint, event, ip, authenticated: isAuth, store, env, now });
  if (!ipRes.allowed) return { ...ipRes, blockedBy: "ip" };

  if (userId) {
    const usrRes = await checkRateLimitDistributed({ endpoint, event, ip, userId, authenticated: true, store, env, now });
    if (!usrRes.allowed) return { ...usrRes, blockedBy: "user" };
  }

  if (workspaceId) {
    const wsRes = await checkRateLimitDistributed({ endpoint, event, ip, workspaceId, authenticated: true, store, env, now });
    if (!wsRes.allowed) return { ...wsRes, blockedBy: "workspace" };
    return wsRes;
  }

  return ipRes;
}

/**
 * Synchronous in-memory sliding-window rate limiter (local/dev compatibility).
 * Production sensitive endpoints must use checkRateLimitDistributed with a distributed store.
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
    return buildRateLimitResult({
      allowed: false,
      unavailable: false,
      backend: "memory",
      limit,
      remaining: 0,
      resetAtMs: oldest + windowMs,
      retryAfterSec
    });
  }

  fresh.push(now);
  buckets.set(key, fresh);
  const remaining = Math.max(0, limit - fresh.length);
  return buildRateLimitResult({
    allowed: true,
    unavailable: false,
    backend: "memory",
    limit,
    remaining,
    resetAtMs: fresh[0] + windowMs,
    retryAfterSec: 0
  });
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
  RATE_LIMIT_POLICIES,
  isProductionEnv,
  resolveRateLimitPolicy,
  createAtomicStore,
  createSupabaseRpcRateLimitStore,
  checkRateLimitDistributed,
  checkMultiScopeRateLimit,
  checkRateLimit,
  resetRateLimiter,
  extractClientIp,
  timingSafeEqualHex,
  sha256Hex,
  hmacSha256Hex
};
