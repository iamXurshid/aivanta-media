"use strict";

const crypto = require("node:crypto");
const { envReady } = require("./_shared/aivanta");
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const {
  noStoreJson,
  sha256Hex,
  extractClientIp,
  extractUserAgent,
  isAuthorizedSuperAdminUser,
  writeSuperAdminAudit,
  checkBruteForce,
  recordAuthAttempt,
  requireSuperAdmin,
  isSuperAdminMfaRequired,
  getTotpFactors,
  decodeJwtPayloadUnsafe,
  hasVerifiedSuperAdminMfa
} = require("./_shared/super-admin-auth");

const GENERIC_AUTH_ERROR = "Invalid credentials.";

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

async function defaultMfaRequest(token, method, path, body) {
  const baseUrl = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const apiKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const response = await fetch(baseUrl + "/auth/v1" + path, {
    method,
    headers: { apikey: apiKey, Authorization: "Bearer " + token, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { ok: response.ok, status: response.status, data };
}

async function handleMfa(event, action, body, deps) {
  const auth = await requireSuperAdmin(event, deps, { allowPendingMfa: true });
  if (auth.error) return auth.error;
  const request = deps.mfaRequest || defaultMfaRequest;
  const audit = (name, outcome, metadata = {}) => writeSuperAdminAudit({
    actor_user_id: auth.user.id,
    actor_email: auth.user.email,
    action: name,
    target_type: "session",
    outcome,
    ip_hash: auth.ipHash,
    user_agent: auth.userAgent,
    metadata
  }, deps);

  const factorList = Array.isArray(auth.user.factors) ? auth.user.factors.filter(Boolean) : [];
  const verified = factorList.filter(f => f.status === "verified");
  const totp = getTotpFactors(auth.user);
  const identifierHash = sha256Hex("superadmin-mfa:" + auth.user.id);
  // MFA rate limiting is persistent and keyed to the owner account across IP addresses.
  const lock = await checkBruteForce(auth.ipHash, identifierHash, { ...deps, failClosed: true });
  if (lock.blocked) {
    await audit("auth.mfa_blocked", "denied");
    return noStoreJson(lock.unavailable ? 503 : 429,
      { error: lock.unavailable ? "Two-factor authentication is unavailable." : "Too many failed attempts. Please try again later." },
      { "Retry-After": String(lock.retryAfterSeconds) });
  }

  try {
    if (action === "mfa_enroll") {
      if (verified.length) {
        await audit("auth.mfa_enroll_denied", "denied");
        return noStoreJson(409, { error: "Two-factor authentication is already configured.", code: "MFA_ALREADY_ENROLLED" });
      }
      const start = await audit("auth.mfa_enroll_requested", "success");
      if (!start.written) return noStoreJson(503, { error: "Audit log is unavailable." });

      // Remove only this application's abandoned, unverified enrollment attempts.
      for (const f of totp) {
        if (f.status === "unverified" && String(f.friendly_name || "").startsWith("AIVANTA Super Admin ")) {
          const removed = await request(auth.token, "DELETE", "/factors/" + encodeURIComponent(f.id));
          if (!removed.ok) throw new Error("MFA cleanup failed");
        }
      }
      const enrolled = await request(auth.token, "POST", "/factors", {
        factor_type: "totp",
        friendly_name: "AIVANTA Super Admin " + crypto.randomBytes(4).toString("hex"),
        issuer: "AIVANTA"
      });
      const d = enrolled.data;
      if (!enrolled.ok || !d?.id || !d?.totp?.secret) throw new Error("MFA enrollment failed");
      const logged = await audit("auth.mfa_enrolled", "success", { factor_id: d.id });
      if (!logged.written) {
        await request(auth.token, "DELETE", "/factors/" + encodeURIComponent(d.id)).catch(() => {});
        return noStoreJson(503, { error: "Audit log is unavailable." });
      }
      return noStoreJson(200, {
        authorized: false,
        factor_id: d.id,
        secret: d.totp.secret,
        qr_code: typeof d.totp.qr_code === "string" ? d.totp.qr_code : null
      });
    }

    const code = typeof body.code === "string" ? body.code.trim() : "";
    let factor = null;
    if (verified.length) {
      factor = totp.find(f => f.status === "verified") || null;
    } else if (typeof body.factor_id === "string") {
      factor = totp.find(f => f.id === body.factor_id) || null;
    }
    if (!factor || !/^\d{6}$/.test(code)) {
      await recordAuthAttempt({ ipHash: auth.ipHash, identifierHash, succeeded: false, reason: "invalid_mfa" }, deps);
      await audit("auth.mfa_failed", "denied");
      return noStoreJson(400, { error: "Invalid verification code.", code: "MFA_INVALID" });
    }

    const base = "/factors/" + encodeURIComponent(factor.id);
    const challenge = await request(auth.token, "POST", base + "/challenge", {});
    if (!challenge.ok || !challenge.data?.id) throw new Error("MFA challenge failed");
    const result = await request(auth.token, "POST", base + "/verify", { challenge_id: challenge.data.id, code });
    if (!result.ok || !result.data?.access_token) {
      await recordAuthAttempt({ ipHash: auth.ipHash, identifierHash, succeeded: false, reason: "invalid_mfa" }, deps);
      await audit("auth.mfa_failed", "denied", { factor_id: factor.id });
      return noStoreJson(400, { error: "Invalid verification code.", code: "MFA_INVALID" });
    }

    const newToken = result.data.access_token;
    const verifiedAuth = await requireSuperAdmin({
      ...event,
      httpMethod: "GET",
      headers: { ...(event.headers || {}), authorization: "Bearer " + newToken, Authorization: "Bearer " + newToken }
    }, deps);
    const claims = decodeJwtPayloadUnsafe(newToken);
    const nowSeconds = Math.floor((deps.now ? deps.now() : Date.now()) / 1000);
    if (verifiedAuth.error || verifiedAuth.user.id !== auth.user.id ||
        !hasVerifiedSuperAdminMfa(verifiedAuth.user, claims, nowSeconds)) {
      await (deps.signOut || defaultSignOut)(newToken);
      await audit("auth.mfa_failed", "denied", { factor_id: factor.id });
      return noStoreJson(403, { error: "Two-factor authentication required.", code: "MFA_REQUIRED" });
    }
    await recordAuthAttempt({ ipHash: auth.ipHash, identifierHash, succeeded: true, reason: "mfa_ok" }, deps);
    const logged = await audit("auth.mfa_verified", "success", { factor_id: factor.id, first_enrollment: factor.status !== "verified" });
    if (!logged.written) {
      await (deps.signOut || defaultSignOut)(newToken);
      return noStoreJson(503, { error: "Audit log is unavailable." });
    }
    return noStoreJson(200, {
      authorized: true,
      access_token: newToken,
      expires_at: verifiedAuth.sessionExpiresAt,
      user: { id: auth.user.id, email: auth.user.email },
      redirect_to: "/superadmin.html"
    });
  } catch {
    await audit("auth.mfa_error", "error");
    return noStoreJson(503, { error: "Two-factor authentication is unavailable." });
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

  if (action === "mfa_enroll" || action === "mfa_verify") {
    return handleMfa(event, action, body, deps);
  }

  // Explicitly refuse any registration attempt on Super Admin endpoint
  if (action === "signup" || action === "register") {
    return noStoreJson(403, { error: "Public registration is disabled for Super Admin." });
  }

  if (action === "logout") {
    const auth = await requireSuperAdmin(event, deps, { allowPendingMfa: true });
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

  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!email || !password || password.length > 256) {
    return noStoreJson(401, { error: GENERIC_AUTH_ERROR });
  }

  const ipHash = sha256Hex(extractClientIp(event));
  const identifierHash = sha256Hex(email);
  const userAgent = extractUserAgent(event);

  const lock = await checkBruteForce(ipHash, identifierHash, deps);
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

  const signInFn = deps.passwordSignIn || defaultPasswordSignIn;
  const result = await signInFn(email, password);
  if (!result.ok || !result.data?.user) {
    await recordAuthAttempt({ ipHash, identifierHash, succeeded: false, reason: "invalid_credentials" }, deps);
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
    await recordAuthAttempt({ ipHash, identifierHash, succeeded: false, reason: "unauthorized_identity" }, deps);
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

  await recordAuthAttempt({ ipHash, identifierHash, succeeded: true, reason: "ok" }, deps);
  const nowSeconds = Math.floor((deps.now ? deps.now() : Date.now()) / 1000);
  const mfaPending = isSuperAdminMfaRequired() &&
    !hasVerifiedSuperAdminMfa(user, decodeJwtPayloadUnsafe(result.data.access_token), nowSeconds);

  const logged = await writeSuperAdminAudit({
    actor_user_id: user.id,
    actor_email: user.email,
    action: mfaPending ? "auth.login_mfa_pending" : "auth.login_succeeded",
    target_type: "session",
    outcome: "success",
    ip_hash: ipHash,
    user_agent: userAgent
  }, deps);
  if (!logged.written) {
    await (deps.signOut || defaultSignOut)(result.data.access_token);
    return noStoreJson(503, { error: "Audit log is unavailable." });
  }

  if (mfaPending) {
    // This first-factor token only permits completing MFA or signing out.
    const factors = Array.isArray(user.factors) ? user.factors : [];
    const totp = getTotpFactors(user).find(f => f.status === "verified");
    return noStoreJson(200, {
      authorized: false,
      mfa_required: true,
      mfa_enrolled: factors.some(f => f && f.status === "verified"),
      factor_id: totp ? totp.id : null,
      access_token: result.data.access_token
    });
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
