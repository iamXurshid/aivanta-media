"use strict";

const crypto = require("node:crypto");
const { rest, decryptCredentialBundle } = require("./aivanta");

const DEFAULT_REFRESH_BUFFER_MS = 10 * 60 * 1000;
const DEFAULT_LEASE_SECONDS = 60;

// Per-provider OAuth refresh recovery policies based on official provider docs:
// - youtube (Google OAuth 2.0): refresh_token is NOT rotated on refresh; safe for bounded retry on unknown outcome.
// - linkedin (OAuth 2.0): refresh_token is NOT rotated on refresh (365-day fixed TTL); safe for bounded retry.
// - threads (Meta Threads API): refreshes unexpired long-lived access_token (no rotating refresh_token); safe for bounded retry.
// - instagram (Meta Instagram Login): refreshes unexpired long-lived access_token (no rotating refresh_token); safe for bounded retry.
// - x (X OAuth 2.0): single-use rotating refresh_token, NO provider token-recovery API.
//   On unknown outcome (timeout / connection reset / parse error), do NOT immediately mark reauthorization_required
//   and do NOT resend indefinitely: record OAUTH_REFRESH_OUTCOME_UNKNOWN_* and allow at most 1 bounded recovery check.
// - tiktok (TikTok OAuth v2): rotating refresh_token (previous token stops working once a new one is issued), NO recovery API.
//   Same strict rotating-token policy as X.
const PROVIDER_REFRESH_POLICIES = Object.freeze({
  youtube: Object.freeze({
    provider: "youtube",
    rotatesRefreshToken: false,
    supportsTokenRecoveryApi: false,
    maxRetriesOnUnknownOutcome: 2,
    maxRetriesOnTransient5xx: 2,
    baseBackoffMs: 250,
    maxBackoffMs: 2000
  }),
  linkedin: Object.freeze({
    provider: "linkedin",
    rotatesRefreshToken: false,
    supportsTokenRecoveryApi: false,
    maxRetriesOnUnknownOutcome: 2,
    maxRetriesOnTransient5xx: 2,
    baseBackoffMs: 250,
    maxBackoffMs: 2000
  }),
  threads: Object.freeze({
    provider: "threads",
    rotatesRefreshToken: false,
    supportsTokenRecoveryApi: false,
    maxRetriesOnUnknownOutcome: 2,
    maxRetriesOnTransient5xx: 2,
    baseBackoffMs: 250,
    maxBackoffMs: 2000
  }),
  instagram: Object.freeze({
    provider: "instagram",
    rotatesRefreshToken: false,
    supportsTokenRecoveryApi: false,
    maxRetriesOnUnknownOutcome: 2,
    maxRetriesOnTransient5xx: 2,
    baseBackoffMs: 250,
    maxBackoffMs: 2000
  }),
  x: Object.freeze({
    provider: "x",
    rotatesRefreshToken: true,
    supportsTokenRecoveryApi: false,
    maxRetriesOnUnknownOutcome: 0,
    maxRetriesOnTransient5xx: 2,
    baseBackoffMs: 250,
    maxBackoffMs: 2000
  }),
  tiktok: Object.freeze({
    provider: "tiktok",
    rotatesRefreshToken: true,
    supportsTokenRecoveryApi: false,
    maxRetriesOnUnknownOutcome: 0,
    maxRetriesOnTransient5xx: 2,
    baseBackoffMs: 250,
    maxBackoffMs: 2000
  })
});

function getProviderRefreshPolicy(provider) {
  const key = String(provider || "").toLowerCase();
  return PROVIDER_REFRESH_POLICIES[key] || {
    provider: key || "unknown",
    rotatesRefreshToken: true,
    supportsTokenRecoveryApi: false,
    maxRetriesOnUnknownOutcome: 0,
    maxRetriesOnTransient5xx: 1,
    baseBackoffMs: 250,
    maxBackoffMs: 2000
  };
}

// In-process single-flight lock: prevents concurrent refresh calls for the same
// account within one Node process. Cross-instance exclusion requires the DB
// lease RPC (aivanta_claim_account_refresh) from docs/proposals/scheduled-dispatch-idempotency-proposal.sql.
const inFlightAccountRefreshes = new Set();
let loggedMissingLeaseRpcWarning = false;

function resetRefreshLeaseStateForTests() {
  inFlightAccountRefreshes.clear();
  loggedMissingLeaseRpcWarning = false;
  unpersistedRotatingUnknownOutcomes.clear();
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

async function readFreshAccountRow(account) {
  const readFilter = "id=eq." + encodeURIComponent(account.id) +
    (account.client_id ? "&client_id=eq." + encodeURIComponent(account.client_id) : "") +
    "&select=id,status,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,last_error_code,updated_at&limit=1";
  const rows = await rest("social_accounts?" + readFilter);
  return Array.isArray(rows) ? rows[0] || null : null;
}

// Never blindly mark an account reauthorization_required after invalid_grant / permanent error.
// Re-read the row first; if another worker already refreshed the credentials, leave the
// healthy account untouched. Otherwise issue a fenced PATCH (by lease_token or updated_at CAS).
async function safeMarkReauthorizationRequired(account, leaseToken = null, errorCode = "OAUTH_REAUTH_REQUIRED") {
  let fresh = null;
  try {
    fresh = await readFreshAccountRow(account);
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

async function safeRecordTemporaryRefreshError(account, leaseToken, errorCode) {
  const filter = buildFencedAccountFilter(account, leaseToken);
  const nowIso = new Date().toISOString();
  let updated;
  try {
    updated = await rest("social_accounts?" + filter, {
      method: "PATCH",
      body: JSON.stringify({
        last_error_code: errorCode,
        updated_at: nowIso
      }),
      prefer: "return=representation"
    });
  } catch (error) {
    return { recorded: false, reason: "write_failed", status: error && error.status ? error.status : null };
  }
  // Only a returned representation proves the write matched a row. A missing or
  // non-array body is NOT treated as success (it used to return true).
  if (!Array.isArray(updated)) return { recorded: false, reason: "unexpected_response" };
  if (updated.length === 0) return { recorded: false, reason: "fence_lost" };
  return { recorded: true, reason: "written" };
}

// Process-local fallback for a rotating-token unknown outcome whose marker could
// not be written to the DB. It keeps the recovery state for later calls inside the
// same Node process only; it does not survive a cold start or reach other instances.
const unpersistedRotatingUnknownOutcomes = new Map();

function credentialFingerprint(account) {
  return String(account && account.access_token_ciphertext || "") + "|" + String(account && account.refresh_token_ciphertext || "");
}

function rememberUnpersistedUnknownOutcome(account, code) {
  if (!account || !account.id) return;
  unpersistedRotatingUnknownOutcomes.set(account.id, { code, fingerprint: credentialFingerprint(account) });
}

function lookupUnpersistedUnknownOutcome(account) {
  if (!account || !account.id) return null;
  const saved = unpersistedRotatingUnknownOutcomes.get(account.id);
  if (!saved) return null;
  if (saved.fingerprint !== credentialFingerprint(account)) {
    unpersistedRotatingUnknownOutcomes.delete(account.id);
    return null;
  }
  return saved.code;
}

function forgetUnpersistedUnknownOutcome(account) {
  if (account && account.id) unpersistedRotatingUnknownOutcomes.delete(account.id);
}

// Write the unknown-outcome marker, confirm it, and retry boundedly.
// Returns { recorded, reason, fresh? }. reason "already_refreshed_by_another_worker"
// means fresh credentials exist and the marker must not be written.
// Durable write-ahead marker for rotating-token providers (X, TikTok).
// Written to the existing social_accounts.last_error_code column BEFORE the provider
// is called. If the process dies, cold-starts, or the later marker write fails, the
// next run (any instance) still sees an OAUTH_REFRESH_OUTCOME_UNKNOWN* code in the DB.
// The code carries the write time so another instance can tell a refresh that is
// still in flight from one that was abandoned.
const ROTATING_INTENT_PREFIX = "OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_";
const ROTATING_INTENT_IN_FLIGHT_MS = 90 * 1000;

function buildRotatingIntentCode(nowMs = Date.now()) {
  return ROTATING_INTENT_PREFIX + Math.floor(nowMs / 1000).toString(36);
}

function parseRotatingIntentTime(code) {
  const text = String(code || "");
  if (!text.startsWith(ROTATING_INTENT_PREFIX)) return null;
  const seconds = parseInt(text.slice(ROTATING_INTENT_PREFIX.length), 36);
  return Number.isFinite(seconds) ? seconds * 1000 : null;
}

function isUnknownOutcomeCode(code) {
  const text = String(code || "");
  return text.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN") || text === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED";
}

// X/TikTok 429 Retry-After handling.
// X (https://docs.x.com/fundamentals/rate-limits): "retry-after: Sent on 429 Too Many
// Requests with delta seconds until the blocking window (1s, 15m, or 24h) resets".
// TikTok (rate limit doc) documents 429 + rate_limit_exceeded and no Retry-After, so a
// TikTok header is ignored. The value is stored in the existing last_error_code column as
//   OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED_RA_<deadline unix seconds, base36>_<retry-after seconds, base36>
// The deadline uses the clock of the instance that received the 429. 429 stays an unknown
// outcome: waiting only postpones the single bounded recovery check, it never adds retries.
const RATE_LIMITED_CODE = "OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED";
const RATE_LIMITED_RA_PREFIX = RATE_LIMITED_CODE + "_RA_";
const X_RETRY_AFTER_MAX_SECONDS = 24 * 3600;

function parseXRetryAfterSeconds(headerValue) {
  const text = String(headerValue === null || headerValue === undefined ? "" : headerValue).trim();
  if (!/^\d{1,7}$/.test(text)) return null; // only documented delta-seconds form
  const seconds = Number(text);
  if (seconds > X_RETRY_AFTER_MAX_SECONDS) return null; // outside documented windows: ignore
  return seconds;
}

function buildRateLimitedCode(provider, error, nowMs = Date.now()) {
  if (String(provider || "").toLowerCase() !== "x") return RATE_LIMITED_CODE;
  const seconds = parseXRetryAfterSeconds(error && error.retryAfterHeader);
  if (seconds === null || seconds === 0) return RATE_LIMITED_CODE;
  const deadline = Math.floor(nowMs / 1000) + seconds;
  return RATE_LIMITED_RA_PREFIX + deadline.toString(36) + "_" + seconds.toString(36);
}

function parseRateLimitWaitUntil(code) {
  const text = String(code || "");
  if (!text.startsWith(RATE_LIMITED_RA_PREFIX)) return null;
  const deadline = parseInt(text.slice(RATE_LIMITED_RA_PREFIX.length).split("_")[0], 36);
  return Number.isFinite(deadline) ? deadline * 1000 : null;
}

// Public (UI-safe) view of social_accounts.last_error_code. Internal recovery markers
// must not reach the account owner. Returns { last_error_code, refresh_status }.
function publicAccountErrorView(code) {
  const text = String(code || "");
  if (!text) return { last_error_code: null, refresh_status: null };
  if (text.startsWith(ROTATING_INTENT_PREFIX)) return { last_error_code: null, refresh_status: "refresh_in_progress" };
  if (text === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED") return { last_error_code: null, refresh_status: "refresh_unconfirmed" };
  if (text.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN")) return { last_error_code: null, refresh_status: "refresh_pending" };
  return { last_error_code: text, refresh_status: null };
}

const INTERNAL_REFRESH_CONTROL_CODES = new Set([
  "OAUTH_REFRESH_IN_PROGRESS", "OAUTH_REFRESH_INTENT_NOT_RECORDED", "OAUTH_REFRESH_PREREAD_FAILED"
]);

// Public view of a publication error code that may carry an internal refresh code.
function publicPublicationErrorCode(code) {
  const text = String(code || "");
  if (!text) return code === undefined ? undefined : code;
  if (text.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN") || text === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED" ||
      INTERNAL_REFRESH_CONTROL_CODES.has(text)) {
    return "OAUTH_REFRESH_TEMPORARY_FAILURE";
  }
  return text;
}

// Returns { recorded, reason, row? }. On success the returned row carries the new
// updated_at, which the fallback CAS fence must use for the later token write.
async function writeRotatingRefreshIntent(account, leaseToken) {
  const filter = buildFencedAccountFilter(account, leaseToken);
  let updated;
  try {
    updated = await rest("social_accounts?" + filter, {
      method: "PATCH",
      body: JSON.stringify({ last_error_code: buildRotatingIntentCode(), updated_at: new Date().toISOString() }),
      prefer: "return=representation"
    });
  } catch (error) {
    return { recorded: false, reason: "write_failed" };
  }
  if (!Array.isArray(updated)) return { recorded: false, reason: "unexpected_response" };
  if (updated.length === 0) return { recorded: false, reason: "fence_lost" };
  return { recorded: true, reason: "written", row: updated[0] };
}

async function persistUnknownOutcomeMarker(account, leaseToken, recordedCode, policy) {
  let last = await safeRecordTemporaryRefreshError(account, leaseToken, recordedCode);
  if (last.recorded) {
    forgetUnpersistedUnknownOutcome(account);
    return { recorded: true, reason: "written" };
  }

  let fresh = await readFreshAccountRow(account).catch(() => null);
  if (fresh && fresh.status === "connected" && hasCredentialsChangedSinceRead(account, fresh)) {
    forgetUnpersistedUnknownOutcome(account);
    return { recorded: false, reason: "already_refreshed_by_another_worker", fresh };
  }
  const freshCode = String(fresh && fresh.last_error_code || "");
  if (fresh && (freshCode === recordedCode || freshCode === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED" ||
      (freshCode.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN") && recordedCode.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN")))) {
    forgetUnpersistedUnknownOutcome(account);
    return { recorded: true, reason: "confirmed_by_reread", fresh };
  }

  for (let i = 0; i < 2 && !last.recorded; i++) {
    let target = account;
    if (!leaseToken && last.reason === "fence_lost" && fresh && fresh.updated_at) {
      // Fallback CAS: updated_at moved but credentials are unchanged. Retry against the fresh row.
      target = { ...account, updated_at: fresh.updated_at };
    } else if (leaseToken && last.reason === "fence_lost") {
      // Lease no longer ours: never write without the fence.
      break;
    }
    last = await safeRecordTemporaryRefreshError(target, leaseToken, recordedCode);
    if (!last.recorded) {
      fresh = await readFreshAccountRow(account).catch(() => fresh);
      if (fresh && fresh.status === "connected" && hasCredentialsChangedSinceRead(account, fresh)) {
        forgetUnpersistedUnknownOutcome(account);
        return { recorded: false, reason: "already_refreshed_by_another_worker", fresh };
      }
      const code = String(fresh && fresh.last_error_code || "");
      if (fresh && (code === recordedCode || code === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED")) {
        forgetUnpersistedUnknownOutcome(account);
        return { recorded: true, reason: "confirmed_by_reread", fresh };
      }
    }
  }

  if (last.recorded) {
    forgetUnpersistedUnknownOutcome(account);
    return { recorded: true, reason: "written_after_retry" };
  }

  if (policy && policy.rotatesRefreshToken) {
    rememberUnpersistedUnknownOutcome(account, recordedCode);
  }
  return { recorded: false, reason: last.reason || "write_failed", fresh };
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

function classifyRefreshError(error, provider = null) {
  if (!error) {
    return {
      kind: "transient_unknown",
      permanent: false,
      retryable: true,
      outcomeUnknown: false,
      errorCode: "OAUTH_REFRESH_TEMPORARY_FAILURE"
    };
  }

  const explicitKind = String(error.refreshErrorKind || "").toLowerCase();
  const status = Number(error.status || 0);
  const codeUpper = String(error.code || "").toUpperCase();
  const causeCodeUpper = String(error.cause?.code || "").toUpperCase();
  const name = String(error.name || "");
  const message = String(error.message || "");

  if (codeUpper === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED" || explicitKind === "rotation_retry_exhausted") {
    return {
      kind: "rotation_retry_exhausted",
      permanent: false,
      retryable: false,
      outcomeUnknown: true,
      errorCode: "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED"
    };
  }

  if (explicitKind === "response_parse_error") {
    return {
      kind: "response_parse_error",
      permanent: false,
      retryable: true,
      outcomeUnknown: true,
      errorCode: "OAUTH_REFRESH_OUTCOME_UNKNOWN_PARSE"
    };
  }

  if (
    explicitKind === "timeout" ||
    name === "TimeoutError" ||
    name === "AbortError" ||
    ["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].includes(codeUpper) ||
    ["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].includes(causeCodeUpper) ||
    status === 408 ||
    /(timed?s*out|timeout)/i.test(message)
  ) {
    return {
      kind: "timeout",
      permanent: false,
      retryable: true,
      outcomeUnknown: true,
      errorCode: "OAUTH_REFRESH_OUTCOME_UNKNOWN_TIMEOUT"
    };
  }

  if (
    ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH"].includes(codeUpper) ||
    ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH"].includes(causeCodeUpper)
  ) {
    return {
      kind: "network_preconnect",
      permanent: false,
      retryable: true,
      outcomeUnknown: false,
      errorCode: "OAUTH_REFRESH_NETWORK_ERROR"
    };
  }

  if (
    explicitKind === "connection_reset" ||
    ["ECONNRESET", "EPIPE", "UND_ERR_SOCKET", "ECONNABORTED", "ERR_SOCKET_CLOSED"].includes(codeUpper) ||
    ["ECONNRESET", "EPIPE", "UND_ERR_SOCKET", "ECONNABORTED", "ERR_SOCKET_CLOSED"].includes(causeCodeUpper) ||
    /(econnreset|connection reset|socket hang up|other side closed|fetch failed|premature close|unexpected end of)/i.test(message)
  ) {
    return {
      kind: "connection_reset",
      permanent: false,
      retryable: true,
      outcomeUnknown: true,
      errorCode: "OAUTH_REFRESH_OUTCOME_UNKNOWN_RESET"
    };
  }

  if (status >= 500 && status <= 599) {
    const rotating = Boolean(getProviderRefreshPolicy(provider).rotatesRefreshToken);
    // 502/504 gateway errors can happen after upstream processed rotation.
    // On rotating-token providers (X, TikTok, unknown providers) a 500/503 can also be
    // returned AFTER the provider already issued a new refresh token, so the outcome is
    // unknown and the old refresh token must not be resent inside the same run.
    const outcomeUnknown = status === 502 || status === 504 || rotating;
    return {
      kind: "provider_5xx",
      permanent: false,
      retryable: true,
      outcomeUnknown,
      errorCode: outcomeUnknown && rotating ? "OAUTH_REFRESH_OUTCOME_UNKNOWN_5XX" : "OAUTH_REFRESH_PROVIDER_5XX"
    };
  }

  if (status === 429) {
    // Rate limiting. Neither X nor TikTok documents whether a 429 on the token
    // endpoint can be returned after a refresh token was rotated, so on rotating
    // providers (X, TikTok, unknown providers) it is classified conservatively as an
    // unknown outcome: no same-run retry, durable marker, at most one later recovery check.
    // Non-rotating providers keep the bounded transient retry.
    const rotating = Boolean(getProviderRefreshPolicy(provider).rotatesRefreshToken);
    return {
      kind: "provider_rate_limit",
      permanent: false,
      retryable: !rotating,
      outcomeUnknown: rotating,
      errorCode: rotating ? "OAUTH_REFRESH_OUTCOME_UNKNOWN_RATE_LIMITED" : "OAUTH_REFRESH_RATE_LIMITED"
    };
  }

  // LinkedIn documents HTTP 400 invalid_request for expired/revoked refresh tokens.
  if (
    String(provider || "").toLowerCase() === "linkedin" &&
    status === 400 &&
    String(error.code || "").toLowerCase() === "invalid_request" &&
    /(refresh token|authorization grant)/i.test(message) &&
    /(invalid|expired|revoked)/i.test(message)
  ) {
    return {
      kind: "invalid_grant",
      permanent: true,
      retryable: false,
      outcomeUnknown: false,
      errorCode: "OAUTH_REAUTH_REQUIRED"
    };
  }

  if (isPermanentRefreshError(error)) {
    return {
      kind: "invalid_grant",
      permanent: true,
      retryable: false,
      outcomeUnknown: false,
      errorCode: "OAUTH_REAUTH_REQUIRED"
    };
  }

  if (/not configured/i.test(message)) {
    return {
      kind: "configuration_error",
      permanent: false,
      retryable: false,
      outcomeUnknown: false,
      errorCode: "OAUTH_PROVIDER_NOT_CONFIGURED"
    };
  }

  return {
    kind: "transient_unknown",
    permanent: false,
    retryable: true,
    outcomeUnknown: false,
    errorCode: "OAUTH_REFRESH_TEMPORARY_FAILURE"
  };
}

async function readJsonResponse(response) {
  let rawText = "";
  try {
    if (typeof response.text === "function") {
      rawText = await response.text();
    } else if (typeof response.json === "function") {
      const obj = await response.json();
      return { data: obj && typeof obj === "object" ? obj : {}, parseError: !obj || typeof obj !== "object", rawText: "" };
    }
  } catch (readErr) {
    const err = new Error(readErr?.message || "Failed reading provider token response body.");
    err.cause = readErr;
    err.code = readErr?.code || readErr?.cause?.code || null;
    err.name = readErr?.name || "Error";
    if (!err.code && err.name !== "TimeoutError" && err.name !== "AbortError") {
      err.refreshErrorKind = "connection_reset";
    }
    throw err;
  }

  if (!rawText || !rawText.trim()) {
    return { data: {}, parseError: true, rawText };
  }
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object") {
      return { data: {}, parseError: true, rawText };
    }
    return { data: parsed, parseError: false, rawText };
  } catch {
    return { data: {}, parseError: true, rawText };
  }
}

async function postForm(url, values, headers = {}, options = {}) {
  const timeoutMs = Number(options.timeoutMs || 25000);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(values),
    signal: AbortSignal.timeout(timeoutMs)
  });
  const { data, parseError } = await readJsonResponse(response);
  const errCode = data?.error?.code || (typeof data?.error === "string" ? data.error : null) || data?.data?.error;
  if (!response.ok || (errCode && errCode !== "ok")) {
    const error = new Error(String(data?.error_description || data?.error?.message || errCode || ("Provider token refresh failed (HTTP " + response.status + ").")));
    error.status = response.status;
    error.code = errCode || null;
    // Kept for rate-limit handling. X documents "retry-after" (delta seconds) on 429.
    try {
      const ra = response.headers && typeof response.headers.get === "function" ? response.headers.get("retry-after") : null;
      if (ra !== null && ra !== undefined) error.retryAfterHeader = String(ra);
    } catch {}
    const errLower = String(errCode || "").toLowerCase();
    if (
      response.status === 401 ||
      ["invalid_grant", "invalid_token", "expired_token", "unauthorized_client"].includes(errLower)
    ) {
      error.reauthorize = true;
    }
    throw error;
  }
  if (parseError) {
    const error = new Error("Provider returned an unreadable token refresh response.");
    error.status = response.status;
    error.refreshErrorKind = "response_parse_error";
    throw error;
  }
  return data;
}

async function callProviderTokenEndpoint(provider, bundle, refreshToken, options = {}) {
  const timeoutMs = Number(options.timeoutMs || 25000);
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
    }, {}, { timeoutMs });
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
    }, {}, { timeoutMs });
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
      headers,
      { timeoutMs }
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
    }, {}, { timeoutMs });
  } else if (provider === "threads") {
    if (!bundle.access_token) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
    const url = new URL("https://graph.threads.net/refresh_access_token");
    url.searchParams.set("grant_type", "th_refresh_token");
    url.searchParams.set("access_token", bundle.access_token);
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const { data, parseError } = await readJsonResponse(response);
    if (!response.ok) {
      const error = new Error(String(data?.error?.message || ("Threads token refresh failed (HTTP " + response.status + ").")));
      error.status = response.status;
      error.code = data?.error?.code ?? null;
      if (isPermanentMetaRefreshFailure(response.status, data)) error.reauthorize = true;
      throw error;
    }
    if (parseError || !data.access_token) {
      const error = new Error(parseError ? "Threads returned an unreadable token refresh response." : "Threads did not return a new access token.");
      error.status = response.status;
      error.refreshErrorKind = "response_parse_error";
      throw error;
    }
    next = data;
  } else if (provider === "instagram" && String(bundle.login_type || "").toLowerCase() === "instagram_login") {
    if (!bundle.access_token) throw Object.assign(new Error("Reauthorization required"), { reauthorize: true });
    const url = new URL("https://graph.instagram.com/refresh_access_token");
    url.searchParams.set("grant_type", "ig_refresh_token");
    url.searchParams.set("access_token", bundle.access_token);
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const { data, parseError } = await readJsonResponse(response);
    if (!response.ok) {
      const error = new Error(String(data?.error?.message || ("Instagram token refresh failed (HTTP " + response.status + ").")));
      error.status = response.status;
      error.code = data?.error?.code ?? null;
      if (isPermanentMetaRefreshFailure(response.status, data)) error.reauthorize = true;
      throw error;
    }
    if (parseError || !data.access_token) {
      const error = new Error(parseError ? "Instagram returned an unreadable token refresh response." : "Instagram did not return a new access token.");
      error.status = response.status;
      error.refreshErrorKind = "response_parse_error";
      throw error;
    }
    next = data;
  } else {
    throw Object.assign(new Error("Provider token refresh is not supported; reauthorization is required."), { reauthorize: true });
  }

  if (!next?.access_token) {
    const err = new Error("Provider did not return a new access token.");
    err.refreshErrorKind = "response_parse_error";
    throw err;
  }
  const expiresIn = Number(next.expires_in || 0);
  if (!expiresIn) {
    const err = new Error("Provider did not return token expiry.");
    err.refreshErrorKind = "response_parse_error";
    throw err;
  }
  return next;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function refreshSocialAccountToken(account, options = {}) {
  const provider = String(account.platform || "").toLowerCase();
  const policy = getProviderRefreshPolicy(provider);

  // Never send a refresh token for an account that is not connected (for example
  // already reauthorization_required). social-account-manager refresh_account loads
  // the row by id without a status filter.
  if (account.status && account.status !== "connected") {
    throw Object.assign(new Error("Social account is not connected. Reconnect the account before refreshing."), {
      status: 401, retryable: false, code: "OAUTH_ACCOUNT_NOT_CONNECTED", statusRecorded: true
    });
  }

  // Recovery marker that could not be persisted to the DB earlier in this process.
  const memoryUnknownCode = policy.rotatesRefreshToken ? lookupUnpersistedUnknownOutcome(account) : null;
  const effectiveLastErrorCode = String(account.last_error_code || "").startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN") ||
    account.last_error_code === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED"
    ? account.last_error_code
    : (memoryUnknownCode || account.last_error_code || null);

  // Stop infinite retries of a potentially rotated refresh token on rotating providers.
  if (
    policy.rotatesRefreshToken &&
    effectiveLastErrorCode === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED" &&
    !options.forceRecoveryAttempt
  ) {
    throw Object.assign(
      new Error("OAuth refresh halted after repeated unknown outcomes on a rotating-token provider; verify account or reconnect."),
      {
        status: 424,
        retryable: false,
        outcomeUnknown: true,
        refreshErrorKind: "rotation_retry_exhausted",
        code: "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED",
        statusRecorded: true
      }
    );
  }

  const claim = await claimAccountRefreshLease(account.id, account.access_token_ciphertext, options);
  if (!claim.claimed) {
    // Another worker either holds the refresh lease or already rotated the token.
    const fresh = await readFreshAccountRow(account).catch(() => null);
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

  let hadPriorUnknownOutcome = Boolean(
    policy.rotatesRefreshToken &&
    String(effectiveLastErrorCode || "").startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN")
  );
  // True once the durable write-ahead marker is stored for this attempt.
  let rotatingIntentWritten = false;
  let priorErrorCodeBeforeIntent = account.last_error_code || null;
  let providerCallStarted = false;

  try {
    if (policy.rotatesRefreshToken) {
      // Re-read the durable marker: the caller's snapshot may be stale, and the
      // marker may have been written by another instance or before a cold start.
      let current = null;
      try {
        current = await readFreshAccountRow(account);
      } catch (readErr) {
        throw Object.assign(new Error("Could not read the account before refresh; provider was not called."), {
          status: 424, retryable: true, code: "OAUTH_REFRESH_PREREAD_FAILED", statusRecorded: true
        });
      }
      if (current && current.status === "connected" && hasCredentialsChangedSinceRead(account, current)) {
        return {
          credentials: decryptCredentialBundle(current.access_token_ciphertext),
          token_expires_at: current.token_expires_at,
          refreshed: false,
          skipped: true
        };
      }
      if (current) {
        const dbCode = String(current.last_error_code || "");
        if (dbCode === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED" && !options.forceRecoveryAttempt) {
          throw Object.assign(
            new Error("OAuth refresh halted after repeated unknown outcomes on a rotating-token provider; verify account or reconnect."),
            { status: 424, retryable: false, outcomeUnknown: true, refreshErrorKind: "rotation_retry_exhausted",
              code: "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED", statusRecorded: true }
          );
        }
        const waitUntil = parseRateLimitWaitUntil(dbCode);
        if (waitUntil !== null && Date.now() < waitUntil) {
          // X answered 429 with a documented retry-after and that window has not reset.
          // Do not send the refresh token again before then.
          throw Object.assign(new Error("OAuth refresh is waiting for the provider rate-limit window to reset; retry later."), {
            status: 424, retryable: true, code: "OAUTH_REFRESH_RATE_LIMIT_WAIT", statusRecorded: true
          });
        }
        const intentAt = parseRotatingIntentTime(dbCode);
        if (intentAt !== null && Date.now() - intentAt < ROTATING_INTENT_IN_FLIGHT_MS && Date.now() - intentAt > -ROTATING_INTENT_IN_FLIGHT_MS) {
          // Another refresh of this account started recently and has not finished.
          throw Object.assign(new Error("OAuth token refresh already in progress by another worker; retry shortly."), {
            status: 424, retryable: true, code: "OAUTH_REFRESH_IN_PROGRESS", statusRecorded: true
          });
        }
        if (isUnknownOutcomeCode(dbCode)) hadPriorUnknownOutcome = true;
        priorErrorCodeBeforeIntent = current.last_error_code || null;
        if (current.updated_at && !claim.leaseToken) account = { ...account, updated_at: current.updated_at };
      }

      const intent = await writeRotatingRefreshIntent(account, claim.leaseToken);
      if (!intent.recorded) {
        const fresh = await readFreshAccountRow(account).catch(() => null);
        if (fresh && fresh.status === "connected" && hasCredentialsChangedSinceRead(account, fresh)) {
          return {
            credentials: decryptCredentialBundle(fresh.access_token_ciphertext),
            token_expires_at: fresh.token_expires_at,
            refreshed: false,
            skipped: true
          };
        }
        // Without a durable marker the provider must not be called: a lost response
        // could otherwise be forgotten after a cold start or by another instance.
        throw Object.assign(new Error("OAuth refresh was not started because its recovery marker could not be stored; retry later."), {
          status: 424, retryable: true, code: "OAUTH_REFRESH_INTENT_NOT_RECORDED", statusRecorded: true,
          intentWriteFailure: intent.reason
        });
      }
      rotatingIntentWritten = true;
      if (intent.row && intent.row.updated_at) account = { ...account, updated_at: intent.row.updated_at };
    }
    const bundle = decryptCredentialBundle(account.access_token_ciphertext);
    const savedRefresh = account.refresh_token_ciphertext ? decryptCredentialBundle(account.refresh_token_ciphertext) : null;
    const refreshToken = savedRefresh?.refresh_token || bundle.refresh_token || null;

    if (account.refresh_expires_at && isTokenExpired(account.refresh_expires_at)) {
      throw Object.assign(new Error("Refresh token has expired; reauthorization is required."), { reauthorize: true });
    }

    const deadline = typeof options.deadline === "number" ? options.deadline : null;
    const retryDelayOverride = typeof options.retryDelayMs === "number" ? options.retryDelayMs : null;
    let attempt = 0;
    let next = null;

    while (true) {
      attempt += 1;
      providerCallStarted = true;
      const reqTimeoutMs = deadline
        ? Math.max(1500, Math.min(Number(options.timeoutMs || 25000), deadline - Date.now() - 1000))
        : Number(options.timeoutMs || 25000);
      try {
        next = await callProviderTokenEndpoint(provider, bundle, refreshToken, { timeoutMs: reqTimeoutMs });
        break;
      } catch (callErr) {
        const classified = classifyRefreshError(callErr, provider);
        callErr.refreshErrorKind = classified.kind;
        callErr.outcomeUnknown = classified.outcomeUnknown;
        callErr.errorCode = classified.errorCode;

        if (classified.permanent || !classified.retryable) {
          throw callErr;
        }

        const maxRetries = classified.outcomeUnknown
          ? policy.maxRetriesOnUnknownOutcome
          : policy.maxRetriesOnTransient5xx;
        const allowedRetries = typeof options.maxRetries === "number"
          ? Math.min(options.maxRetries, maxRetries)
          : maxRetries;

        if (attempt > allowedRetries) {
          throw callErr;
        }

        const backoffMs = retryDelayOverride !== null
          ? retryDelayOverride
          : Math.min(policy.maxBackoffMs, policy.baseBackoffMs * Math.pow(2, attempt - 1));
        if (deadline && (deadline - Date.now()) < backoffMs + 2000) {
          throw callErr;
        }
        if (backoffMs > 0) {
          await sleep(backoffMs);
        }
      }
    }

    const expiresIn = Number(next.expires_in || 0);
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
    const refreshExpiresIn = Number(next.refresh_expires_in || next.refresh_token_expires_in || 0);
    if (refreshExpiresIn > 0) {
      patch.refresh_expires_at = new Date(Date.now() + refreshExpiresIn * 1000).toISOString();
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
      const fresh = await readFreshAccountRow(account).catch(() => null);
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
        code: "OAUTH_REFRESH_WRITE_SKIPPED",
        statusRecorded: true
      });
    }

    forgetUnpersistedUnknownOutcome(account);
    return { credentials: updatedBundle, token_expires_at: tokenExpiresAt, refreshed: true };
  } catch (error) {
    if (["OAUTH_REFRESH_IN_PROGRESS", "OAUTH_REFRESH_INTENT_NOT_RECORDED", "OAUTH_REFRESH_PREREAD_FAILED",
         "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED",
         "OAUTH_REFRESH_RATE_LIMIT_WAIT"].includes(error && error.code) && error.statusRecorded) {
      // Control-flow exits before any provider call: never overwrite the durable marker.
      throw error;
    }
    const classified = classifyRefreshError(error, provider);
    error.refreshErrorKind = classified.kind;
    error.outcomeUnknown = classified.outcomeUnknown;
    error.errorCode = classified.errorCode;

    if (classified.permanent) {
      const reauthCode = hadPriorUnknownOutcome
        ? "OAUTH_REAUTH_REQUIRED_AFTER_UNKNOWN_OUTCOME"
        : "OAUTH_REAUTH_REQUIRED";
      const outcome = await safeMarkReauthorizationRequired(account, claim.leaseToken, reauthCode)
        .catch(() => ({ marked: false, reason: "error", fresh: null }));
      if (outcome.reason === "already_refreshed_by_another_worker" && outcome.fresh && outcome.fresh.status === "connected") {
        return {
          credentials: decryptCredentialBundle(outcome.fresh.access_token_ciphertext),
          token_expires_at: outcome.fresh.token_expires_at,
          refreshed: false,
          skipped: true
        };
      }
      error.reauthorize = true;
      error.reauthHandled = true;
      error.reauthMarked = Boolean(outcome.marked);
      error.reauthReason = outcome.reason;
      error.statusRecorded = true;
      throw error;
    }

    if (classified.outcomeUnknown && !error.statusRecorded) {
      // Before recording unknown outcome, check if another worker already saved fresh credentials.
      const fresh = await readFreshAccountRow(account).catch(() => null);
      if (fresh && fresh.status === "connected" && hasCredentialsChangedSinceRead(account, fresh)) {
        return {
          credentials: decryptCredentialBundle(fresh.access_token_ciphertext),
          token_expires_at: fresh.token_expires_at,
          refreshed: false,
          skipped: true
        };
      }
      let firstUnknownCode = classified.errorCode;
      if (firstUnknownCode === RATE_LIMITED_CODE) firstUnknownCode = buildRateLimitedCode(provider, error);
      const recordedCode = (policy.rotatesRefreshToken && hadPriorUnknownOutcome)
        ? "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED"
        : firstUnknownCode;
      const persisted = await persistUnknownOutcomeMarker(account, claim.leaseToken, recordedCode, policy);
      if (persisted.reason === "already_refreshed_by_another_worker" && persisted.fresh) {
        return {
          credentials: decryptCredentialBundle(persisted.fresh.access_token_ciphertext),
          token_expires_at: persisted.fresh.token_expires_at,
          refreshed: false,
          skipped: true
        };
      }
      error.errorCode = recordedCode;
      error.unknownOutcomeRecorded = Boolean(persisted.recorded);
      if (persisted.recorded) {
        error.statusRecorded = true;
        error.recoveryStatePreserved = "database";
      } else {
        // Leave statusRecorded false so an outer caller may retry the write.
        error.statusRecorded = false;
        error.unknownOutcomeNotRecorded = true;
        error.recoveryStatePreserved = policy.rotatesRefreshToken ? "process_memory" : "none";
        error.unknownOutcomeWriteFailure = persisted.reason;
      }
      throw error;
    }

    if (!error.statusRecorded && classified.kind !== "configuration_error") {
      await safeRecordTemporaryRefreshError(account, claim.leaseToken, classified.errorCode);
      error.statusRecorded = true;
    } else if (!error.statusRecorded && rotatingIntentWritten && !providerCallStarted) {
      // Configuration error before any provider call: the refresh token was not sent,
      // so restore the previous code instead of leaving the intent marker.
      await safeRecordTemporaryRefreshError(account, claim.leaseToken, priorErrorCodeBeforeIntent).catch(() => null);
    }

    if (rotatingIntentWritten && providerCallStarted && !classified.outcomeUnknown && !classified.permanent &&
        classified.kind === "network_preconnect") {
      // Documented pre-connect failures (DNS, refused, unreachable) mean the request
      // never reached the provider, so the refresh token was not rotated. Restore the
      // previous code so this does not consume the single recovery check.
      await safeRecordTemporaryRefreshError(account, claim.leaseToken, priorErrorCodeBeforeIntent).catch(() => null);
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
      "&select=id,client_id,platform,status,auth_method,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,refresh_expires_at,last_error_code,updated_at&limit=1"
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
    if (isPermanentRefreshError(error)) {
      if (!error.reauthHandled) {
        await safeMarkReauthorizationRequired(account, null, "OAUTH_REAUTH_REQUIRED").catch(() => {});
      }
      throw Object.assign(new Error("OAuth token expired and could not be refreshed. Reconnect the account."), { status: 401 });
    }

    if (!error.statusRecorded) {
      if (error.outcomeUnknown && account) {
        const provider = String(account.platform || "").toLowerCase();
        const policy = getProviderRefreshPolicy(provider);
        const retryWrite = await persistUnknownOutcomeMarker(
          account,
          null,
          error.errorCode || "OAUTH_REFRESH_TEMPORARY_FAILURE",
          policy
        ).catch(() => ({ recorded: false, reason: "write_failed" }));
        if (retryWrite.recorded) {
          error.unknownOutcomeRecorded = true;
          error.unknownOutcomeNotRecorded = false;
          error.recoveryStatePreserved = "database";
          error.statusRecorded = true;
        } else if (retryWrite.reason !== "already_refreshed_by_another_worker") {
          error.unknownOutcomeRecorded = false;
          error.unknownOutcomeNotRecorded = true;
          error.recoveryStatePreserved = policy.rotatesRefreshToken ? "process_memory" : "none";
        }
      } else {
        await safeRecordTemporaryRefreshError(account, null, error.errorCode || "OAUTH_REFRESH_TEMPORARY_FAILURE").catch(() => null);
      }
    }

    if (!isTokenExpired(account.token_expires_at)) {
      return credentials;
    }
    throw Object.assign(new Error("OAuth token refresh temporarily failed before publishing. Retry once the provider recovers."), { status: 424 });
  }
}

module.exports = {
  DEFAULT_REFRESH_BUFFER_MS,
  PROVIDER_REFRESH_POLICIES,
  getProviderRefreshPolicy,
  encryptCredentialBundle,
  isTokenExpiringSoon,
  isTokenExpired,
  isPermanentRefreshError,
  isPermanentMetaRefreshFailure,
  classifyRefreshError,
  readJsonResponse,
  claimAccountRefreshLease,
  releaseAccountRefreshLease,
  buildFencedAccountFilter,
  safeMarkReauthorizationRequired,
  safeRecordTemporaryRefreshError,
  persistUnknownOutcomeMarker,
  resetRefreshLeaseStateForTests,
  refreshSocialAccountToken,
  ensureFreshAccountCredentials,
  publicAccountErrorView,
  publicPublicationErrorCode,
  parseXRetryAfterSeconds,
  parseRateLimitWaitUntil
};
