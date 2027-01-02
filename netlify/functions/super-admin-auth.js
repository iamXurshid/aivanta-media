"use strict";

const crypto = require("node:crypto");
const { envReady } = require("./_shared/aivanta");
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const {
  noStoreJson,
  sha256Hex,
  extractClientIp,
  rateLimitIp,
  extractUserAgent,
  isAuthorizedSuperAdminUser,
  writeSuperAdminAudit,
  checkBruteForce,
  recordAuthAttempt,
  requireSuperAdmin
} = require("./_shared/super-admin-auth");

const GENERIC_AUTH_ERROR = "Invalid credentials.";
const MIN_TEMPORARY_PASSWORD_LENGTH = 20;

// The temporary password opens the whole control center, so a short or repetitive one is refused.
function isStrongTemporaryPassword(value) {
  const text = String(value || "");
  return text.length >= MIN_TEMPORARY_PASSWORD_LENGTH && new Set(text).size >= 10;
}

async function defaultPasswordSignIn(email, password) {
  const baseUrl = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const apiKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const response = await fetch(baseUrl + "/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: {
      apikey: apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ email, password })
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!response.ok || !data?.access_token || !data?.user) {
    return { ok: false, data: null };
  }
  return { ok: true, data };
}

function safeSecretEquals(candidate, configured) {
  const left = Buffer.from(String(candidate || ""), "utf8");
  const right = Buffer.from(String(configured || ""), "utf8");
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

// Temporary owner-only access: the Netlify secret is checked server-side, then
// Supabase issues a normal session through an admin-generated, non-emailed magic link.
async function defaultTemporaryPasswordSignIn(email) {
  const baseUrl = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const apiKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || serviceKey;
  if (!baseUrl || !serviceKey || !apiKey) return { ok: false, data: null };

  const adminResponse = await fetch(baseUrl + "/auth/v1/admin/generate_link", {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ type: "magiclink", email })
  });
  const adminText = await adminResponse.text();
  let adminData = null;
  try { adminData = adminText ? JSON.parse(adminText) : null; } catch { adminData = null; }
  const tokenHash = adminData?.properties?.hashed_token || adminData?.hashed_token || "";
  if (!adminResponse.ok || !tokenHash) return { ok: false, data: null };

  const verifyResponse = await fetch(baseUrl + "/auth/v1/verify", {
    method: "POST",
    headers: { apikey: apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "magiclink", email, token_hash: tokenHash })
  });
  const verifyText = await verifyResponse.text();
  let session = null;
  try { session = verifyText ? JSON.parse(verifyText) : null; } catch { session = null; }
  if (!verifyResponse.ok || !session?.access_token || !session?.user) {
    return { ok: false, data: null };
  }
  return { ok: true, data: session };
}

async function defaultSignOut(token) {
  const baseUrl = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  try {
    await fetch(baseUrl + "/auth/v1/logout", {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: "Bearer " + token
      }
    });
  } catch {
    // Best-effort token revocation
  }
}

async function handleSuperAdminAuth(event, deps = {}) {
  if (event.httpMethod === "OPTIONS") return noStoreJson(200, { ok: true });

  // GET: verify existing Bearer session and confirm Super Admin authorization
  if (event.httpMethod === "GET") {
    const auth = await requireSuperAdmin(event, deps);
    if (auth.error) return auth.error;
    return noStoreJson(200, {
      authorized: true,
      user: {
        id: auth.user.id,
        email: auth.user.email
      },
      session_expires_at: auth.sessionExpiresAt,
      redirect_to: "/superadmin.html"
    });
  }

  if (event.httpMethod !== "POST") {
    return noStoreJson(405, { error: "Method not allowed." });
  }

  let body = {};
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {
    return noStoreJson(400, { error: "Invalid request payload." });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return noStoreJson(400, { error: "Invalid request payload." });
  }

  const action = String(body.action || "login").trim().toLowerCase();
  // Explicitly refuse any registration attempt on Super Admin endpoint
  if (action === "signup" || action === "register") {
    return noStoreJson(403, { error: "Public registration is disabled for Super Admin." });
  }

  if (action === "logout") {
    const auth = await requireSuperAdmin(event, deps);
    if (auth.error) return auth.error;
    const signOutFn = deps.signOut || defaultSignOut;
    await signOutFn(auth.token);
    await writeSuperAdminAudit({
      actor_user_id: auth.user.id,
      actor_email: auth.user.email,
      action: "auth.logout",
      target_type: "session",
      outcome: "success",
      ip_hash: auth.ipHash,
      user_agent: auth.userAgent
    }, deps);
    return noStoreJson(200, { ok: true });
  }

  if (action !== "login") {
    return noStoreJson(400, { error: "Unsupported action." });
  }

  const isEnvReady = deps.envReady ? deps.envReady() : envReady();
  if (!isEnvReady) {
    return noStoreJson(503, { error: "Server authentication configuration is missing." });
  }

  const temporaryPassword = String(process.env.SUPER_ADMIN_TEMP_PASSWORD || "");
  if (temporaryPassword && !isStrongTemporaryPassword(temporaryPassword)) {
    console.error("SUPER_ADMIN_TEMP_PASSWORD must have at least " + MIN_TEMPORARY_PASSWORD_LENGTH + " varied characters. Admin sign-in is closed.");
    return noStoreJson(503, { error: "Admin sign-in is not configured correctly." });
  }

  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!email || !password || password.length > 256) {
    return noStoreJson(401, { error: GENERIC_AUTH_ERROR });
  }

  const ipHash = sha256Hex(extractClientIp(event));
  const identifierHash = sha256Hex(email);
  const attemptIpHash = sha256Hex(rateLimitIp(extractClientIp(event)));
  const userAgent = extractUserAgent(event);

  const lock = await checkBruteForce(attemptIpHash, identifierHash, deps);
  if (lock.unavailable) {
    console.error("Admin sign-in is closed: super_admin_auth_attempts cannot be read or written.");
    return noStoreJson(503, { error: "Sign-in is temporarily unavailable. Please try again later." }, {
      "Retry-After": String(lock.retryAfterSeconds)
    });
  }
  if (lock.blocked) {
    await writeSuperAdminAudit({
      actor_email: email,
      action: "auth.login_blocked_rate_limit",
      target_type: "session",
      outcome: "denied",
      ip_hash: ipHash,
      user_agent: userAgent,
      metadata: { retry_after_seconds: lock.retryAfterSeconds }
    }, deps);
    return noStoreJson(429, { error: "Too many failed attempts. Please try again later." }, {
      "Retry-After": String(lock.retryAfterSeconds)
    });
  }

  const configuredOwnerEmail = String(deps.authorizedEmail || process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();
  let result;
  if (temporaryPassword) {
    // When enabled, the temporary secret is the only accepted login password.
    // It can never authenticate a different email or fall back to a public client password flow.
    if (email !== configuredOwnerEmail || !safeSecretEquals(password, temporaryPassword)) {
      result = { ok: false, data: null };
    } else {
      const temporarySignInFn = deps.temporaryPasswordSignIn || defaultTemporaryPasswordSignIn;
      result = await temporarySignInFn(email);
    }
  } else {
    const signInFn = deps.passwordSignIn || defaultPasswordSignIn;
    result = await signInFn(email, password);
  }
  if (!result.ok || !result.data?.user) {
    await recordAuthAttempt({ ipHash: attemptIpHash, identifierHash, succeeded: false }, deps);
    await writeSuperAdminAudit({
      actor_email: email,
      action: "auth.login_failed",
      target_type: "session",
      outcome: "denied",
      ip_hash: ipHash,
      user_agent: userAgent
    }, deps);
    return noStoreJson(401, { error: GENERIC_AUTH_ERROR });
  }

  const user = result.data.user;
  if (!isAuthorizedSuperAdminUser(user, { authorizedEmail: deps.authorizedEmail, requireAppMetadata: deps.requireAppMetadata })) {
    // Revoke non-owner token issued during login probe and return generic error
    const signOutFn = deps.signOut || defaultSignOut;
    await signOutFn(result.data.access_token);
    await recordAuthAttempt({ ipHash: attemptIpHash, identifierHash, succeeded: false }, deps);
    await writeSuperAdminAudit({
      actor_user_id: user.id,
      actor_email: user.email || email,
      action: "auth.unauthorized_super_admin_attempt",
      target_type: "session",
      outcome: "denied",
      ip_hash: ipHash,
      user_agent: userAgent
    }, deps);
    return noStoreJson(401, { error: GENERIC_AUTH_ERROR });
  }

  const registered = await recordAuthAttempt({
    ipHash: attemptIpHash, identifierHash, succeeded: true, token: result.data.access_token
  }, deps);
  if (!registered.written) {
    await (deps.signOut || defaultSignOut)(result.data.access_token);
    return noStoreJson(503, { error: "Sign-in could not be completed. Please try again." });
  }
  const logged = await writeSuperAdminAudit({
    actor_user_id: user.id,
    actor_email: user.email,
    action: "auth.login_succeeded",
    target_type: "session",
    outcome: "success",
    ip_hash: ipHash,
    user_agent: userAgent
  }, deps);
  if (!logged.written) {
    await (deps.signOut || defaultSignOut)(result.data.access_token);
    return noStoreJson(503, { error: "Audit log is unavailable." });
  }

  return noStoreJson(200, {
    authorized: true,
    access_token: result.data.access_token,
    refresh_token: result.data.refresh_token || null,
    expires_at: result.data.expires_at ? new Date(result.data.expires_at * 1000).toISOString() : null,
    user: {
      id: user.id,
      email: user.email
    },
    redirect_to: "/superadmin.html"
  });
}

exports.handler = withRuntimeGuard(async (event) => handleSuperAdminAuth(event));
exports.handleSuperAdminAuth = handleSuperAdminAuth;
