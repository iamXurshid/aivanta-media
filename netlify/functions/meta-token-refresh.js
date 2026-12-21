const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { withWorkerAuth } = require("./_shared/internal-trigger-auth");
"use strict";
const { rest, decryptCredentialBundle } = require("./_shared/aivanta");
const {
  isPermanentMetaRefreshFailure,
  classifyRefreshError,
  readJsonResponse,
  getProviderRefreshPolicy,
  claimAccountRefreshLease,
  releaseAccountRefreshLease,
  buildFencedAccountFilter,
  safeMarkReauthorizationRequired,
  safeRecordTemporaryRefreshError,
  persistUnknownOutcomeMarker
} = require("./_shared/oauth-token-refresh");
const crypto = require("node:crypto");

function encrypt(value) {
  const key = Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32) throw new Error("Token encryption key is not configured.");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(".");
}

// Record a temporary / unknown-outcome refresh failure and CHECK the write result,
// the same way social-token-refresh reports an unrecorded unknown outcome.
async function recordMetaTemporaryFailure(row, claim, classified, results) {
  const leaseToken = claim ? claim.leaseToken : null;
  if (classified && classified.outcomeUnknown) {
    const persisted = await persistUnknownOutcomeMarker(row, leaseToken, classified.errorCode, getProviderRefreshPolicy("instagram"))
      .catch(() => ({ recorded: false, reason: "write_failed" }));
    if (persisted.reason === "already_refreshed_by_another_worker") {
      results.skipped++;
      return;
    }
    if (!persisted.recorded) {
      results.unknown_outcome_not_recorded = (results.unknown_outcome_not_recorded || 0) + 1;
      console.error("Meta token refresh unknown outcome was NOT recorded in DB for account", row.id,
        classified.errorCode || "unknown", "write_failure=" + (persisted.reason || "unknown"));
    }
    return;
  }
  const written = await safeRecordTemporaryRefreshError(row, leaseToken, "META_TOKEN_REFRESH_TEMPORARY_FAILURE")
    .catch(() => ({ recorded: false, reason: "write_failed" }));
  if (written && !written.recorded && written.reason !== "fence_lost") {
    results.temporary_error_not_recorded = (results.temporary_error_not_recorded || 0) + 1;
    console.error("Meta token refresh temporary failure was NOT recorded in DB for account", row.id,
      "write_failure=" + ((written && written.reason) || "unknown"));
  }
}

async function runMetaTokenRefresh(options = {}) {
  const timeBudgetMs = typeof options?.timeBudgetMs === "number" && options.timeBudgetMs > 0 ? options.timeBudgetMs : null;
  const deadline = timeBudgetMs ? Date.now() + timeBudgetMs : null;
  const leaseOptions = { bypassInProcessLock: Boolean(options?.bypassInProcessLock) };
  const retryDelayOverride = typeof options?.retryDelayMs === "number" ? options.retryDelayMs : null;
  const policy = getProviderRefreshPolicy("instagram");
  const rows = await rest("social_accounts?platform=eq.instagram&status=eq.connected&auth_method=eq.oauth&select=id,client_id,external_account_id,access_token_ciphertext,token_expires_at,last_error_code,updated_at&limit=500");
  const results = { checked: 0, refreshed: 0, skipped: 0, failed: 0, deferred: 0 };
  for (const row of rows || []) {
    if (deadline && (deadline - Date.now()) < 4000) {
      results.deferred++;
      continue;
    }
    results.checked++;
    let claim = null;
    try {
      const credentials = decryptCredentialBundle(row.access_token_ciphertext);
      if (credentials.login_type !== "instagram_login") { results.skipped++; continue; }
      const expiry = row.token_expires_at ? new Date(row.token_expires_at).getTime() : 0;
      if (!expiry || expiry > Date.now() + 14 * 24 * 60 * 60 * 1000) { results.skipped++; continue; }

      claim = await claimAccountRefreshLease(row.id, row.access_token_ciphertext, leaseOptions);
      if (!claim.claimed) { results.skipped++; continue; }

      const url = new URL("https://graph.instagram.com/refresh_access_token");
      url.searchParams.set("grant_type", "ig_refresh_token");
      url.searchParams.set("access_token", credentials.access_token);

      let data = null;
      let attempt = 0;
      while (true) {
        attempt += 1;
        const reqTimeout = deadline ? Math.max(2000, Math.min(20000, deadline - Date.now() - 1000)) : 20000;
        try {
          const response = await fetch(url, { signal: AbortSignal.timeout(reqTimeout) });
          const parsed = await readJsonResponse(response);
          if (!response.ok) {
            const err = new Error(String(parsed.data?.error?.message || ("Instagram token refresh failed (HTTP " + response.status + ").")));
            err.status = response.status;
            err.code = parsed.data?.error?.code ?? null;
            if (isPermanentMetaRefreshFailure(response.status, parsed.data)) err.reauthorize = true;
            throw err;
          }
          if (parsed.parseError || !parsed.data?.access_token) {
            const err = new Error(parsed.parseError ? "Instagram returned an unreadable token refresh response." : "Instagram did not return a new access token.");
            err.status = response.status;
            err.refreshErrorKind = "response_parse_error";
            throw err;
          }
          data = parsed.data;
          break;
        } catch (callErr) {
          const classified = classifyRefreshError(callErr, "instagram");
          if (classified.permanent) {
            // Safely mark reauthorization_required only if credentials were not already refreshed by another worker.
            const outcome = await safeMarkReauthorizationRequired(row, claim.leaseToken, "META_TOKEN_REFRESH_FAILED");
            if (outcome.marked) results.failed++;
            else results.skipped++;
            data = null;
            break;
          }
          const maxRetries = classified.outcomeUnknown
            ? policy.maxRetriesOnUnknownOutcome
            : policy.maxRetriesOnTransient5xx;
          if (attempt > maxRetries) {
            results.failed++;
            results.temporary_failed = (results.temporary_failed || 0) + 1;
            await recordMetaTemporaryFailure(row, claim, classified, results);
            data = null;
            break;
          }
          const backoffMs = retryDelayOverride !== null
            ? retryDelayOverride
            : Math.min(policy.maxBackoffMs, policy.baseBackoffMs * Math.pow(2, attempt - 1));
          if (deadline && (deadline - Date.now()) < backoffMs + 2000) {
            results.failed++;
            results.temporary_failed = (results.temporary_failed || 0) + 1;
            await recordMetaTemporaryFailure(row, claim, classified, results);
            data = null;
            break;
          }
          if (backoffMs > 0) await new Promise((r) => setTimeout(r, backoffMs));
        }
      }

      if (!data) continue;

      const next = { ...credentials, access_token: data.access_token };
      const expiresAt = new Date(Date.now() + Number(data.expires_in || 5184000) * 1000).toISOString();
      const filter = buildFencedAccountFilter(row, claim.leaseToken);
      const updated = await rest("social_accounts?" + filter, {
        method: "PATCH",
        body: JSON.stringify({
          access_token_ciphertext: encrypt(next), token_expires_at: expiresAt,
          status: "connected", last_error_code: null, updated_at: new Date().toISOString()
        }),
        prefer: "return=representation"
      });
      if (Array.isArray(updated) && updated.length === 0 && (claim.leaseToken || row.updated_at)) {
        results.skipped++;
      } else {
        results.refreshed++;
      }
    } catch (error) {
      results.failed++;
      console.error("Meta token refresh failed for account", row.id, error.message);
    } finally {
      if (claim) await releaseAccountRefreshLease(row.id, claim);
    }
  }
  console.log("Meta scheduled token refresh:", JSON.stringify(results));
  return { statusCode: 200, body: JSON.stringify({ ok: true, ...results }) };
}

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.runWorker = withRuntimeGuard(runMetaTokenRefresh);
exports.handler = withRuntimeGuard(withWorkerAuth("meta-token-refresh", runMetaTokenRefresh));
