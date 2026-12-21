"use strict";

const crypto = require("node:crypto");
const { rest, decryptCredentialBundle } = require("./aivanta");

const DEFAULT_REFRESH_BUFFER_MS = 10 * 60 * 1000;
const DEFAULT_LEASE_SECONDS = 60;

// In-process single-flight lock: prevents concurrent refresh calls for the same
// account within one Node process. Cross-instance exclusion requires the DB
// lease RPC (aivanta_claim_account_refresh) from docs/proposals/scheduled-dispatch-idempotency-proposal.sql.
const inFlightAccountRefreshes = new Set();
let loggedMissingLeaseRpcWarning = false;

function resetRefreshLeaseStateForTests() {
  inFlightAccountRefreshes.clear();
  loggedMissingLeaseRpcWarning = false;
}

function isMissingLeaseRpcError(error) {
  if (!error) return false;
  if (error.status === 404) return true;
  const code = String(error.code || "").toUpperCase();
  if (code === "PGRST202" || code === "42883") return true;
  const msg = String(error.message || "");
  return /aivanta_(claim|release)_account_refresh/i.test(msg) && /(schema cache|does not exist|not found|could not find)/i.test(msg);
}

async function claimAccountRefreshLease(accountId, expectedAccessCiphertext = null, options = {}) {
  const leaseSeconds = Number(options.leaseSeconds || DEFAULT_LEASE_SECONDS);
  const bypassInProcessLock = Boolean(options.bypassInProcessLock);
  if (!bypassInProcessLock && inFlightAccountRefreshes.has(accountId)) {
    return { mode: "in_process", claimed: false, leaseToken: null, heldInProcess: false };
  }
  if (!bypassInProcessLock) {
    inFlightAccountRefreshes.add(accountId);
  }
  try {
    const raw = await rest("rpc/aivanta_claim_account_refresh", {
      method: "POST",
      body: JSON.stringify({
        p_account_id: accountId,
        p_lease_seconds: leaseSeconds,
        p_expected_access_ciphertext: expectedAccessCiphertext || null
      })
    });
    const token = typeof raw === "string" ? raw.trim() : (Array.isArray(raw) && typeof raw[0] === "string" ? raw[0].trim() : null);
    if (!token) {
      if (!bypassInProcessLock) inFlightAccountRefreshes.delete(accountId);
      return { mode: "db_lease", claimed: false, leaseToken: null, heldInProcess: false };
    }
    return { mode: "db_lease", claimed: true, leaseToken: token, heldInProcess: !bypassInProcessLock };
  } catch (error) {
    if (isMissingLeaseRpcError(error)) {
      if (!loggedMissingLeaseRpcWarning) {
        loggedMissingLeaseRpcWarning = true;
        console.warn("social_accounts refresh lease RPC is not installed; falling back to CAS + re-read guard (cross-instance provider calls are not serialized until DB migration is applied).");
      }
      return { mode: "fallback_no_rpc", claimed: true, leaseToken: null, heldInProcess: !bypassInProcessLock };
    }
    if (!bypassInProcessLock) inFlightAccountRefreshes.delete(accountId);
    throw error;
  }
}

async function releaseAccountRefreshLease(accountId, claim) {
  if (!claim) return false;
  try {
    if (claim.leaseToken) {
      await rest("rpc/aivanta_release_account_refresh", {
        method: "POST",
        body: JSON.stringify({
          p_account_id: accountId,
          p_lease_token: claim.leaseToken
        })
      }).catch(() => false);
    }
    return true;
  } finally {
    if (claim.heldInProcess) {
      inFlightAccountRefreshes.delete(accountId);
    }
  }
}

function buildFencedAccountFilter(account, leaseToken = null) {
  let filter = "id=eq." + encodeURIComponent(account.id);
  if (account.client_id) {
    filter += "&client_id=eq." + encodeURIComponent(account.client_id);
  }
  if (leaseToken) {
    filter += "&refresh_lease_token=eq." + encodeURIComponent(leaseToken);
  } else if (account.updated_at) {
    filter += "&updated_at=eq." + encodeURIComponent(account.updated_at);
  }
  return filter;
}

function hasCredentialsChangedSinceRead(originalAccount, freshAccount) {
  if (!freshAccount) return false;
  if (originalAccount.access_token_ciphertext && freshAccount.access_token_ciphertext &&
      freshAccount.access_token_ciphertext !== originalAccount.access_token_ciphertext) {
    return true;
  }
  if (originalAccount.refresh_token_ciphertext && freshAccount.refresh_token_ciphertext &&
      freshAccount.refresh_token_ciphertext !== originalAccount.refresh_token_ciphertext) {
    return true;
  }
  if (freshAccount.status === "connected" && originalAccount.token_expires_at && freshAccount.token_expires_at) {
    const origMs = new Date(originalAccount.token_expires_at).getTime();
    const freshMs = new Date(freshAccount.token_expires_at).getTime();
    if (!Number.isNaN(origMs) && !Number.isNaN(freshMs) && freshMs > origMs) {
      return true;
    }
  }
  return false;
}

// Never blindly mark an account reauthorization_required after invalid_grant / permanent error.
// Re-read the row first; if another worker already refreshed the credentials, leave the
// healthy account untouched. Otherwise issue a fenced PATCH (by lease_token or updated_at CAS).
async function safeMarkReauthorizationRequired(account, leaseToken = null, errorCode = "OAUTH_REAUTH_REQUIRED") {
  let fresh = null;
  try {
    const readFilter = "id=eq." + encodeURIComponent(account.id) +
      (account.client_id ? "&client_id=eq." + encodeURIComponent(account.client_id) : "") +
      "&select=id,status,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,updated_at&limit=1";
    const rows = await rest("social_accounts?" + readFilter);
    fresh = Array.isArray(rows) ? rows[0] || null : null;
  } catch (readErr) {
    console.warn("Could not re-read social_accounts before reauthorization_required:", readErr.message);
  }

  if (fresh && hasCredentialsChangedSinceRead(account, fresh)) {
    return { marked: false, reason: "already_refreshed_by_another_worker", fresh };
  }

  const filter = buildFencedAccountFilter(account, leaseToken);
  const nowIso = new Date().toISOString();
  const updated = await rest("social_accounts?" + filter, {
    method: "PATCH",
    body: JSON.stringify({
      status: "reauthorization_required",
      last_error_code: errorCode,
      updated_at: nowIso
    }),
    prefer: "return=representation"
  });
  if (Array.isArray(updated) && updated.length === 0 && (leaseToken || account.updated_at)) {
    return { marked: false, reason: "fence_lost", fresh };
  }
  return { marked: true, reason: "marked", fresh };
}

function encryptionKey() {
  const key = Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32) throw new Error("Token encryption key is not configured.");
  return key;
}

function encryptCredentialBundle(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

function isTokenExpiringSoon(tokenExpiresAt, bufferMs = DEFAULT_REFRESH_BUFFER_MS) {
  if (!tokenExpiresAt) return false;
  const expiryMs = new Date(tokenExpiresAt).getTime();
  if (Number.isNaN(expiryMs)) return false;
  return expiryMs <= Date.now() + bufferMs;
}

function isTokenExpired(tokenExpiresAt) {
  if (!tokenExpiresAt) return false;
  const expiryMs = new Date(tokenExpiresAt).getTime();
  if (Number.isNaN(expiryMs)) return false;
  return expiryMs <= Date.now();
}

// Meta (Threads / Instagram Login) refresh endpoints answer HTTP 400 for temporary
// conditions too (rate limits, transient API errors), so the HTTP status alone does
// not mean the user must reconnect. Only explicit invalid/expired-token signals do.
const META_TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 368, 613]);
const META_TOKEN_SUBCODES = new Set([458, 459, 460, 463, 464, 467, 492]);

function isPermanentMetaRefreshFailure(status, data) {
  const httpStatus = Number(status || 0);
  if (httpStatus === 429 || httpStatus === 408 || httpStatus >= 500) return false;
  const err = data && typeof data.error === "object" && data.error ? data.error : {};
  if (err.is_transient === true) return false;
  const code = Number(err.code);
  if (META_TRANSIENT_CODES.has(code)) return false;
  if (code === 190 || code === 102) return true;
  if (META_TOKEN_SUBCODES.has(Number(err.error_subcode))) return true;
  const type = String(err.type || "");
  const message = String(err.message || (typeof data?.error === "string" ? data.error : "") || "");
  if (/OAuthException/i.test(type) && /(access token|session)/i.test(message) && /(invalid|expired|revoked|logged out|not authorized)/i.test(message)) return true;
  if (httpStatus === 401 && !code) return true;
  return false;
}

function isPermanentRefreshError(error) {
  if (!error) return false;
  if (error.reauthorize) return true;
  const code = String(error.code || "").toLowerCase();
  if (["invalid_grant", "invalid_token", "expired_token", "unauthorized_client"].includes(code)) return true;
  return false;
}

async function postForm(url, values, headers = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(values),
    signal: AbortSignal.timeout(25000)
  });
  const data = await response.json().catch(() => ({}));
  const errCode = data?.error?.code || (typeof data?.error === "string" ? data.error : null) || data?.data?.error;
  if (!response.ok || (errCode && errCode !== "ok")) {
    const error = new Error(String(data?.error_description || data?.error?.message || errCode || "Provider token refresh failed."));
    error.status = response.status;
    error.code = errCode || null;
    if (response.status === 401 || ["invalid_grant", "invalid_token", "expired_token"].includes(String(errCode || "").toLowerCase())) {
      error.reauthorize = true;
    }
    throw error;
  }
  return data;
}

async function refreshSocialAccountToken(account, options = {}) {
  const claim = await claimAccountRefreshLease(account.id, account.access_token_ciphertext, options);
  if (!claim.claimed) {
    // Another worker either holds the refresh lease or already rotated the token.
    const readFilter = "id=eq." + encodeURIComponent(account.id) +
      (account.client_id ? "&client_id=eq." + encodeURIComponent(account.client_id) : "") +
      "&select=id,status,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,updated_at&limit=1";
    const rows = await rest("social_accounts?" + readFilter).catch(() => null);
    const fresh = Array.isArray(rows) ? rows[0] || null : null;
    if (fresh && fresh.status === "connected" && hasCredentialsChangedSinceRead(account, fresh)) {
      return {
        credentials: decryptCredentialBundle(fresh.access_token_ciphertext),
        token_expires_at: fresh.token_expires_at,
        refreshed: false,
        skipped: true
      };
    }
    throw Object.assign(new Error("OAuth token refresh already in progress by another worker; retry shortly."), {
      status: 424,
      retryable: true,
      code: "OAUTH_REFRESH_IN_PROGRESS"
    });
  }

  try {
    const bundle = decryptCredentialBundle(account.access_token_ciphertext);
    const savedRefresh = account.refresh_token_ciphertext ? decryptCredentialBundle(account.refresh_token_ciphertext) : null;
    const refreshToken = savedRefresh?.refresh_token || bundle.refresh_token || null;
    const provider = account.platform;

    if (account.refresh_expires_at && isTokenExpired(account.refresh_expires_at)) {
      throw Object.assign(new Error("Refresh token has expired; reauthorization is required."), { reauthorize: true });
    }

    let next;
    if (provider === "youtube") {
      if (!refreshToken) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
      if (!process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) {
        throw new Error("YouTube OAuth app is not configured.");
      }
      next = await postForm("https://oauth2.googleapis.com/token", {
        client_id: process.env.YOUTUBE_CLIENT_ID,
        client_secret: process.env.YOUTUBE_CLIENT_SECRET,
        refresh_token: refreshToken,
        grant_type: "refresh_token"
      });
    } else if (provider === "tiktok") {
      if (!refreshToken) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
      if (!process.env.TIKTOK_CLIENT_KEY || !process.env.TIKTOK_CLIENT_SECRET) {
        throw new Error("TikTok OAuth app is not configured.");
      }
      const raw = await postForm("https://open.tiktokapis.com/v2/oauth/token/", {
        client_key: process.env.TIKTOK_CLIENT_KEY,
        client_secret: process.env.TIKTOK_CLIENT_SECRET,
        grant_type: "refresh_token",
        refresh_token: refreshToken
      });
      next = raw?.data || raw;
    } else if (provider === "x") {
      if (!refreshToken) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
      const id = process.env.X_CLIENT_ID;
      const secret = process.env.X_CLIENT_SECRET || "";
      if (!id) throw new Error("X OAuth app is not configured.");
      const headers = secret ? { Authorization: "Basic " + Buffer.from(id + ":" + secret).toString("base64") } : {};
      next = await postForm(
        "https://api.x.com/2/oauth2/token",
        { grant_type: "refresh_token", refresh_token: refreshToken, ...(!secret ? { client_id: id } : {}) },
        headers
      );
    } else if (provider === "linkedin") {
      if (!refreshToken) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
      if (!process.env.LINKEDIN_CLIENT_ID || !process.env.LINKEDIN_CLIENT_SECRET) {
        throw new Error("LinkedIn OAuth app is not configured.");
      }
      next = await postForm("https://www.linkedin.com/oauth/v2/accessToken", {
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: process.env.LINKEDIN_CLIENT_ID,
        client_secret: process.env.LINKEDIN_CLIENT_SECRET
      });
    } else if (provider === "threads") {
      if (!bundle.access_token) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
      const url = new URL("https://graph.threads.net/refresh_access_token");
      url.searchParams.set("grant_type", "th_refresh_token");
      url.searchParams.set("access_token", bundle.access_token);
      const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.access_token) {
        const error = new Error(String(data?.error?.message || "Threads token refresh failed."));
        error.status = response.status;
        error.code = data?.error?.code ?? null;
        if (isPermanentMetaRefreshFailure(response.status, data)) error.reauthorize = true;
        throw error;
      }
      next = data;
    } else if (provider === "instagram" && String(bundle.login_type || "").toLowerCase() === "instagram_login") {
      if (!bundle.access_token) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
      const url = new URL("https://graph.instagram.com/refresh_access_token");
      url.searchParams.set("grant_type", "ig_refresh_token");
      url.searchParams.set("access_token", bundle.access_token);
      const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.access_token) {
        const error = new Error(String(data?.error?.message || "Instagram token refresh failed."));
        error.status = response.status;
        error.code = data?.error?.code ?? null;
        if (isPermanentMetaRefreshFailure(response.status, data)) error.reauthorize = true;
        throw error;
      }
      next = data;
    } else {
      throw Object.assign(new Error("Provider token refresh is not supported; reauthorization is required."), { reauthorize: true });
    }

    if (!next?.access_token) throw new Error("Provider did not return a new access token.");
    const expiresIn = Number(next.expires_in || 0);
    if (!expiresIn) throw new Error("Provider did not return token expiry.");

    const updatedBundle = {
      ...bundle,
      access_token: next.access_token,
      token_type: next.token_type || bundle.token_type || "Bearer",
      scope: next.scope || bundle.scope || ""
    };
    const nowIso = new Date().toISOString();
    const tokenExpiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
    const patch = {
      access_token_ciphertext: encryptCredentialBundle(updatedBundle),
      token_expires_at: tokenExpiresAt,
      status: "connected",
      last_error_code: null,
      updated_at: nowIso
    };
    if (next.refresh_token) {
      patch.refresh_token_ciphertext = encryptCredentialBundle({ refresh_token: next.refresh_token });
    }
    if (next.refresh_expires_in) {
      patch.refresh_expires_at = new Date(Date.now() + Number(next.refresh_expires_in) * 1000).toISOString();
    }

    const filter = buildFencedAccountFilter(account, claim.leaseToken);
    const updated = await rest("social_accounts?" + filter, {
      method: "PATCH",
      body: JSON.stringify(patch),
      prefer: "return=representation"
    });
    // Fenced write matched 0 rows: the lease was lost or (fallback CAS) updated_at
    // changed since the read. The new tokens were NOT stored, so never report success.
    if (Array.isArray(updated) && updated.length === 0 && (claim.leaseToken || account.updated_at)) {
      const readFilter = "id=eq." + encodeURIComponent(account.id) +
        (account.client_id ? "&client_id=eq." + encodeURIComponent(account.client_id) : "") +
        "&select=id,status,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,updated_at&limit=1";
      const rows = await rest("social_accounts?" + readFilter).catch(() => null);
      const fresh = Array.isArray(rows) ? rows[0] || null : null;
      if (fresh && fresh.status === "connected" && hasCredentialsChangedSinceRead(account, fresh)) {
        return {
          credentials: decryptCredentialBundle(fresh.access_token_ciphertext),
          token_expires_at: fresh.token_expires_at,
          refreshed: false,
          skipped: true
        };
      }
      throw Object.assign(new Error("OAuth token refresh result was not stored because the account changed during refresh; retry shortly."), {
        status: 409,
        retryable: true,
        code: "OAUTH_REFRESH_WRITE_SKIPPED"
      });
    }

    return { credentials: updatedBundle, token_expires_at: tokenExpiresAt, refreshed: true };
  } catch (error) {
    if (isPermanentRefreshError(error)) {
      const outcome = await safeMarkReauthorizationRequired(account, claim.leaseToken, "OAUTH_REAUTH_REQUIRED").catch(() => ({ marked: false, reason: "error", fresh: null }));
      if (outcome.reason === "already_refreshed_by_another_worker" && outcome.fresh && outcome.fresh.status === "connected") {
        return {
          credentials: decryptCredentialBundle(outcome.fresh.access_token_ciphertext),
          token_expires_at: outcome.fresh.token_expires_at,
          refreshed: false,
          skipped: true
        };
      }
      error.reauthHandled = true;
    }
    throw error;
  } finally {
    await releaseAccountRefreshLease(account.id, claim);
  }
}

async function ensureFreshAccountCredentials(job, bufferMs = DEFAULT_REFRESH_BUFFER_MS, options = {}) {
  let account = null;
  if (job.social_account_id && job.client_id) {
    const rows = await rest(
      "social_accounts?id=eq." + encodeURIComponent(job.social_account_id) +
      "&client_id=eq." + encodeURIComponent(job.client_id) +
      "&select=id,client_id,platform,status,auth_method,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,refresh_expires_at,updated_at&limit=1"
    );
    account = rows?.[0] || null;
    if (!account || account.status !== "connected") {
      throw Object.assign(new Error("Social account is not connected. Reconnect the account before publishing."), { status: 401 });
    }
  }

  const ciphertext = account?.access_token_ciphertext || job.credentials_ciphertext;
  let credentials;
  try {
    credentials = decryptCredentialBundle(ciphertext);
  } catch {
    throw Object.assign(new Error("Stored credentials could not be decrypted. Check the server encryption key and reconnect the account if needed."), { status: 422 });
  }

  if (!account || account.auth_method !== "oauth" || !isTokenExpiringSoon(account.token_expires_at, bufferMs)) {
    return credentials;
  }

  try {
    const refreshed = await refreshSocialAccountToken(account, options);
    return refreshed.credentials;
  } catch (error) {
    if (error.code === "OAUTH_REFRESH_IN_PROGRESS") {
      if (!isTokenExpired(account.token_expires_at)) {
        return credentials;
      }
      throw error;
    }
    const nowIso = new Date().toISOString();
    const filter = buildFencedAccountFilter(account, null);
    if (isPermanentRefreshError(error)) {
      if (!error.reauthHandled) {
        await safeMarkReauthorizationRequired(account, null, "OAUTH_REAUTH_REQUIRED").catch(() => {});
      }
      throw Object.assign(new Error("OAuth token expired and could not be refreshed. Reconnect the account."), { status: 401 });
    }

    await rest("social_accounts?" + filter, {
      method: "PATCH",
      body: JSON.stringify({
        last_error_code: "OAUTH_REFRESH_TEMPORARY_FAILURE",
        updated_at: nowIso
      }),
      prefer: "return=minimal"
    }).catch(() => {});

    if (!isTokenExpired(account.token_expires_at)) {
      return credentials;
    }
    throw Object.assign(new Error("OAuth token refresh temporarily failed before publishing. Retry once the provider recovers."), { status: 424 });
  }
}

module.exports = {
  DEFAULT_REFRESH_BUFFER_MS,
  encryptCredentialBundle,
  isTokenExpiringSoon,
  isTokenExpired,
  isPermanentRefreshError,
  isPermanentMetaRefreshFailure,
  claimAccountRefreshLease,
  releaseAccountRefreshLease,
  buildFencedAccountFilter,
  safeMarkReauthorizationRequired,
  resetRefreshLeaseStateForTests,
  refreshSocialAccountToken,
  ensureFreshAccountCredentials
};
