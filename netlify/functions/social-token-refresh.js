const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { withWorkerAuth } = require("./_shared/internal-trigger-auth");
"use strict";

const { rest } = require("./_shared/aivanta");
const {
  isPermanentRefreshError,
  refreshSocialAccountToken
} = require("./_shared/oauth-token-refresh");

function assertEncryptionKeyConfigured() {
  const key = Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32) throw new Error("Token encryption key is not configured.");
}

async function runSocialTokenRefresh(options = {}) {
  const timeBudgetMs = typeof options?.timeBudgetMs === "number" && options.timeBudgetMs > 0 ? options.timeBudgetMs : null;
  const deadline = timeBudgetMs ? Date.now() + timeBudgetMs : null;
  const refreshOptions = {
    bypassInProcessLock: Boolean(options?.bypassInProcessLock),
    deadline,
    retryDelayMs: typeof options?.retryDelayMs === "number" ? options.retryDelayMs : undefined,
    timeoutMs: typeof options?.timeoutMs === "number" ? options.timeoutMs : undefined,
    leaseSeconds: typeof options?.leaseSeconds === "number" ? options.leaseSeconds : undefined
  };
  const result = { checked: 0, refreshed: 0, reauthorization_required: 0, failed: 0, skipped: 0, deferred: 0 };
  try {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error("Database configuration is missing.");
    }
    assertEncryptionKeyConfigured();
    const cutoff = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const rows = await rest(
      "social_accounts?platform=in.(youtube,tiktok,threads,linkedin,x)&status=eq.connected&auth_method=eq.oauth&token_expires_at=not.is.null&token_expires_at=lt." +
      encodeURIComponent(cutoff) +
      "&select=id,client_id,platform,status,auth_method,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,refresh_expires_at,last_error_code,updated_at&order=token_expires_at.asc&limit=500"
    );
    for (const row of rows || []) {
      if (deadline && (deadline - Date.now()) < 4000) {
        result.deferred++;
        continue;
      }
      result.checked++;
      try {
        const outcome = await refreshSocialAccountToken(row, refreshOptions);
        if (outcome.skipped) {
          result.skipped++;
        } else {
          result.refreshed++;
        }
      } catch (error) {
        if (error.code === "OAUTH_REFRESH_IN_PROGRESS") {
          result.skipped++;
        } else if (isPermanentRefreshError(error)) {
          if (error.reauthMarked) {
            result.reauthorization_required++;
          } else {
            result.skipped++;
          }
        } else {
          result.failed++;
          if (error.unknownOutcomeNotRecorded) {
            // The unknown-outcome marker could not be written to the DB. Surface it so the
            // failure is visible; rotating-token recovery state is kept in this process only.
            result.unknown_outcome_not_recorded = (result.unknown_outcome_not_recorded || 0) + 1;
            console.error("OAuth refresh unknown outcome was NOT recorded in DB for account", row.id, row.platform,
              error.errorCode || "unknown", "write_failure=" + (error.unknownOutcomeWriteFailure || "unknown"),
              "preserved=" + (error.recoveryStatePreserved || "none"));
          }
          console.error("OAuth refresh failed for account", row.id, row.platform, error.refreshErrorKind || "unknown", error.message);
        }
      }
    }
  } catch (error) {
    result.failed++;
    console.error("Social token refresh engine failed:", error.message);
  }
  console.log("Social token refresh summary:", JSON.stringify(result));
  return { statusCode: 200, body: JSON.stringify({ ok: result.failed === 0, ...result }) };
}

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.runWorker = withRuntimeGuard(runSocialTokenRefresh);
exports.handler = withRuntimeGuard(withWorkerAuth("social-token-refresh", runSocialTokenRefresh));
