"use strict";

const crypto = require("node:crypto");
const { rest, envReady } = require("./aivanta");

// No hardcoded owner email: SUPER_ADMIN_EMAIL must be set, otherwise nobody is authorized (fail closed).
const DEFAULT_SESSION_MAX_AGE_SECONDS = 8 * 60 * 60; // 8 hours
const BRUTE_FORCE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const BRUTE_FORCE_MAX_FAILURES = 5;
const ONLINE_THRESHOLD_MS = 5 * 60 * 1000; // <= 5 minutes = currently online
const RECENTLY_ACTIVE_THRESHOLD_MS = 30 * 60 * 1000; // <= 30 minutes = recently active

// In-memory brute-force fallback (supplements DB super_admin_auth_attempts when DB table is not yet migrated)
const memoryFailures = new Map();

const SECRET_KEY_PATTERN = /(password|passwd|secret|token|apikey|api_key|service_role|authorization|cookie|ciphertext|private_key|credential)/i;

function getAuthorizedSuperAdminEmail() {
  const configured = String(process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();
  return configured;
}

// MFA is required by default. Only an explicit opt-out in a non-production
// runtime context disables it; production and unknown contexts always require it.
function isSuperAdminMfaRequired() {
  const flag = String(process.env.SUPER_ADMIN_REQUIRE_MFA || "").trim().toLowerCase();
  const context = String(process.env.AIVANTA_RUNTIME_CONTEXT || "").trim().toLowerCase();
  if (flag === "false" && (context === "deploy-preview" || context === "branch-deploy")) return false;
  return true;
}

function getTotpFactors(user) {
  return Array.isArray(user?.factors)
    ? user.factors.filter(f => f && f.factor_type === "totp" && typeof f.id === "string")
    : [];
}

function hasVerifiedSuperAdminMfa(user, payload, nowSeconds) {
  if (!user || !payload || payload.sub !== user.id || payload.aal !== "aal2") return false;
  if (payload.role !== "authenticated") return false;
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp <= nowSeconds) return false;
  const usedTotp = Array.isArray(payload.amr) && payload.amr.some(a => a && (a.method === "totp" || a === "totp"));
  return usedTotp && getTotpFactors(user).some(f => f.status === "verified");
}

function getSessionMaxAgeSeconds() {
  const parsed = Number(process.env.SUPER_ADMIN_SESSION_MAX_AGE_SECONDS);
  if (Number.isFinite(parsed) && parsed >= 300 && parsed <= 86400) return parsed;
  return DEFAULT_SESSION_MAX_AGE_SECONDS;
}

function noStoreJson(statusCode, body, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate, private",
      "Pragma": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      ...(String(process.env.AIVANTA_ALLOWED_ORIGIN || "").trim()\n        ? { "Access-Control-Allow-Origin": String(process.env.AIVANTA_ALLOWED_ORIGIN).trim() }\n        : {}),
      "Access-Control-Allow-Headers": "authorization,content-type",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      ...extraHeaders
    },
    body: JSON.stringify(body)
  };
}

function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

function extractClientIp(event) {
  const headers = event?.headers || {};
  const forwarded = headers["x-nf-client-connection-ip"]
    || headers["X-Nf-Client-Connection-Ip"]
    || headers["x-forwarded-for"]
    || headers["X-Forwarded-For"]
    || headers["client-ip"]
    || "unknown";
  return String(forwarded).split(",")[0].trim() || "unknown";
}

function extractUserAgent(event) {
  const headers = event?.headers || {};
  return String(headers["user-agent"] || headers["User-Agent"] || "").slice(0, 240);
}

function extractBearerToken(event) {
  const raw = event?.headers?.authorization || event?.headers?.Authorization || "";
  const match = /^Bearer\s+(.+)$/i.exec(String(raw).trim());
  return match ? match[1].trim() : "";
}

function decodeJwtPayloadUnsafe(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const jsonText = Buffer.from(padded, "base64").toString("utf8");
    const parsed = JSON.parse(jsonText);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function sanitizeMetadata(value, depth = 0) {
  if (depth > 4) return "[truncated]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    if (/^(eyJ[A-Za-z0-9_-]+.[A-Za-z0-9_-]+.[A-Za-z0-9_-]+|sb_secret_|sk_live_|sk_test_)/.test(value)) {
      return "[redacted]";
    }
    return value.slice(0, 500);
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 50).map(item => sanitizeMetadata(item, depth + 1));
  if (typeof value === "object") {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY_PATTERN.test(k)) {
        clean[k] = "[redacted]";
      } else {
        clean[k] = sanitizeMetadata(v, depth + 1);
      }
    }
    return clean;
  }
  return String(value).slice(0, 200);
}

function isAuthorizedSuperAdminUser(user, options = {}) {
  if (!user || typeof user !== "object") return false;
  const authorizedEmail = String(options.authorizedEmail || getAuthorizedSuperAdminEmail()).trim().toLowerCase();
  const userEmail = String(user.email || "").trim().toLowerCase();
  if (!userEmail || userEmail !== authorizedEmail) return false;
  if (!user.email_confirmed_at && !user.confirmed_at) return false;
  if (user.banned_until) {
    const bannedUntilMs = Date.parse(user.banned_until);
    if (Number.isFinite(bannedUntilMs) && bannedUntilMs > Date.now()) return false;
  }
  const requireAppMetadata = options.requireAppMetadata ?? (process.env.SUPER_ADMIN_REQUIRE_APP_METADATA === "true");
  if (requireAppMetadata && user.app_metadata?.super_admin !== true) {
    return false;
  }
  return true;
}

async function writeSuperAdminAudit(entry, deps = {}) {
  const restFn = deps.rest || rest;
  const payload = {
    actor_user_id: entry.actor_user_id || null,
    actor_email: String(entry.actor_email || "unknown").trim().toLowerCase().slice(0, 200),
    action: String(entry.action || "unknown").slice(0, 120),
    target_type: String(entry.target_type || "platform").slice(0, 80),
    target_id: entry.target_id ? String(entry.target_id).slice(0, 160) : null,
    outcome: ["success", "denied", "error"].includes(entry.outcome) ? entry.outcome : "success",
    ip_hash: entry.ip_hash || null,
    user_agent: entry.user_agent ? String(entry.user_agent).slice(0, 240) : null,
    metadata: sanitizeMetadata(entry.metadata || {})
  };
  try {
    await restFn("super_admin_audit_logs", {
      method: "POST",
      body: JSON.stringify(payload)
    });
    return { written: true, table: "super_admin_audit_logs" };
  } catch {
    // Fallback to existing audit_events if super_admin_audit_logs migration is not yet applied
    if (payload.actor_user_id) {
      try {
        await restFn("audit_events", {
          method: "POST",
          body: JSON.stringify({
            actor_user_id: payload.actor_user_id,
            action: "super_admin." + payload.action,
            resource_type: payload.target_type,
            resource_id: payload.target_id,
            details: { outcome: payload.outcome, metadata: payload.metadata }
          })
        });
        return { written: true, table: "audit_events" };
      } catch {
        return { written: false, table: null };
      }
    }
    return { written: false, table: null };
  }
}

async function checkBruteForce(ipHash, identifierHash, deps = {}) {
  const now = deps.now ? deps.now() : Date.now();
  const windowStartIso = new Date(now - BRUTE_FORCE_WINDOW_MS).toISOString();
  const restFn = deps.rest || rest;
  const maxFailures = deps.maxFailures || BRUTE_FORCE_MAX_FAILURES;

  // Check in-memory sliding window first
  const memKey = ipHash + ":" + identifierHash;
  const recentMem = (memoryFailures.get(memKey) || []).filter(ts => ts >= now - BRUTE_FORCE_WINDOW_MS);
  memoryFailures.set(memKey, recentMem);
  if (recentMem.length >= maxFailures) {
    return { blocked: true, retryAfterSeconds: Math.ceil(BRUTE_FORCE_WINDOW_MS / 1000) };
  }

  // Also check persistent DB log when available
  try {
    const query = "super_admin_auth_attempts?select=id,created_at&succeeded=eq.false"
      + "&or=(identifier_hash.eq." + encodeURIComponent(identifierHash)
      + ",ip_hash.eq." + encodeURIComponent(ipHash) + ")"
      + "&created_at=gte." + encodeURIComponent(windowStartIso)
      + "&limit=" + maxFailures;
    const rows = await restFn(query);
    if (Array.isArray(rows) && rows.length >= maxFailures) {
      return { blocked: true, retryAfterSeconds: Math.ceil(BRUTE_FORCE_WINDOW_MS / 1000) };
    }
  } catch {
    // Migration may not be applied yet; in-memory guard still protects this instance
    if (deps.failClosed) return { blocked: true, unavailable: true, retryAfterSeconds: 60 };
  }
  return { blocked: false, retryAfterSeconds: 0 };
}

async function recordAuthAttempt({ ipHash, identifierHash, succeeded, reason }, deps = {}) {
  const now = deps.now ? deps.now() : Date.now();
  const restFn = deps.rest || rest;
  const memKey = ipHash + ":" + identifierHash;
  if (succeeded) {
    memoryFailures.delete(memKey);
  } else {
    const list = (memoryFailures.get(memKey) || []).filter(ts => ts >= now - BRUTE_FORCE_WINDOW_MS);
    list.push(now);
    memoryFailures.set(memKey, list);
  }
  try {
    await restFn("super_admin_auth_attempts", {
      method: "POST",
      body: JSON.stringify({
        identifier_hash: identifierHash,
        ip_hash: ipHash,
        succeeded: Boolean(succeeded),
        reason: reason ? String(reason).slice(0, 120) : null
      })
    });
  } catch {
    // Ignore if table not migrated yet
  }
}

function resetMemoryBruteForceForTests() {
  memoryFailures.clear();
}

async function defaultFetchSupabaseUser(token) {
  const baseUrl = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const response = await fetch(baseUrl + "/auth/v1/user", {
    headers: { apikey: serviceKey, Authorization: "Bearer " + token }
  });
  if (!response.ok) return null;
  return await response.json();
}

async function requireSuperAdmin(event, deps = {}, options = {}) {
  const isEnvReady = deps.envReady ? deps.envReady() : envReady();
  if (!isEnvReady) {
    return { error: noStoreJson(503, { error: "Server database configuration is missing." }) };
  }

  const token = extractBearerToken(event);
  if (!token) {
    return { error: noStoreJson(401, { error: "Authentication required." }) };
  }

  const nowSeconds = Math.floor((deps.now ? deps.now() : Date.now()) / 1000);
  const jwtPayload = decodeJwtPayloadUnsafe(token);
  const maxAge = deps.sessionMaxAgeSeconds || getSessionMaxAgeSeconds();

  if (jwtPayload) {
    if (typeof jwtPayload.exp === "number" && jwtPayload.exp <= nowSeconds) {
      return { error: noStoreJson(401, { error: "Session expired. Please sign in again." }) };
    }
    if (typeof jwtPayload.iat === "number" && (nowSeconds - jwtPayload.iat) > maxAge) {
      return { error: noStoreJson(401, { error: "Super Admin session lifetime exceeded. Please sign in again." }) };
    }
  }

  const fetchUserFn = deps.fetchSupabaseUser || defaultFetchSupabaseUser;
  let user = null;
  try {
    user = await fetchUserFn(token);
  } catch {
    return { error: noStoreJson(401, { error: "Session validation failed." }) };
  }

  if (!user || !user.id) {
    return { error: noStoreJson(401, { error: "Invalid or expired session." }) };
  }

  const ipHash = sha256Hex(extractClientIp(event));
  const userAgent = extractUserAgent(event);

  if (!isAuthorizedSuperAdminUser(user, { authorizedEmail: deps.authorizedEmail, requireAppMetadata: deps.requireAppMetadata })) {
    await writeSuperAdminAudit({
      actor_user_id: user.id,
      actor_email: user.email || "unknown",
      action: "access.denied",
      target_type: "super_admin_api",
      target_id: event?.path || null,
      outcome: "denied",
      ip_hash: ipHash,
      user_agent: userAgent,
      metadata: { method: event?.httpMethod || "GET" }
    }, deps);
    return { error: noStoreJson(403, { error: "Access denied." }) };
  }

  // AMR records the original authentication times and is not renewed by token refresh.
  const authTimes = Array.isArray(jwtPayload?.amr)
    ? jwtPayload.amr.map(a => a && typeof a === "object" ? a.timestamp : null).filter(v => typeof v === "number" && Number.isFinite(v))
    : [];
  const startedAt = authTimes.length ? Math.min(...authTimes) : (jwtPayload?.iat || nowSeconds);
  if (authTimes.length && nowSeconds - startedAt > maxAge) {
    return { error: noStoreJson(401, { error: "Super Admin session lifetime exceeded. Please sign in again." }) };
  }

  if (isSuperAdminMfaRequired() && !hasVerifiedSuperAdminMfa(user, jwtPayload, nowSeconds)) {
    const verified = Array.isArray(user.factors) && user.factors.some(f => f && f.status === "verified");
    const totp = getTotpFactors(user).find(f => f.status === "verified");
    const pending = { mfa_required: true, mfa_enrolled: verified, factor_id: totp ? totp.id : null };
    if (options.allowPendingMfa !== true) {
      await writeSuperAdminAudit({
        actor_user_id: user.id,
        actor_email: user.email || "unknown",
        action: "access.mfa_required",
        target_type: "super_admin_api",
        target_id: event?.path || null,
        outcome: "denied",
        ip_hash: ipHash,
        user_agent: userAgent,
        metadata: { method: event?.httpMethod || "GET" }
      }, deps);
      return { error: noStoreJson(403, {
        error: "Two-factor authentication required.",
        code: "MFA_REQUIRED",
        ...pending
      }) };
    }
  }

  const sessionExpiresAt = jwtPayload?.exp
    ? new Date(Math.min(jwtPayload.exp, startedAt + maxAge) * 1000).toISOString()
    : new Date((nowSeconds + maxAge) * 1000).toISOString();

  return {
    user,
    token,
    ipHash,
    userAgent,
    sessionExpiresAt
  };
}

function classifyPresence(lastSeenIso, nowMs = Date.now()) {
  if (!lastSeenIso) return "offline";
  const ts = Date.parse(lastSeenIso);
  if (!Number.isFinite(ts)) return "offline";
  const diff = nowMs - ts;
  if (diff <= ONLINE_THRESHOLD_MS) return "online";
  if (diff <= RECENTLY_ACTIVE_THRESHOLD_MS) return "recently_active";
  return "offline";
}

module.exports = {
  ONLINE_THRESHOLD_MS,
  RECENTLY_ACTIVE_THRESHOLD_MS,
  getAuthorizedSuperAdminEmail,
  getSessionMaxAgeSeconds,
  noStoreJson,
  sha256Hex,
  extractClientIp,
  extractUserAgent,
  extractBearerToken,
  decodeJwtPayloadUnsafe,
  sanitizeMetadata,
  isAuthorizedSuperAdminUser,
  writeSuperAdminAudit,
  checkBruteForce,
  recordAuthAttempt,
  resetMemoryBruteForceForTests,
  requireSuperAdmin,
  isSuperAdminMfaRequired,
  getTotpFactors,
  hasVerifiedSuperAdminMfa,
  classifyPresence
};
