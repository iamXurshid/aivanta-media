const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";
const { rest } = require("./_shared/aivanta");
const { encryptCredentialBundle } = require("./_shared/credential-crypto");
const { refreshSocialAccountToken, isPermanentRefreshError } = require("./_shared/oauth-token-refresh");

exports.config = { schedule: "31 5 * * *" };

exports.handler = async () => {
  const result = { checked: 0, refreshed: 0, reauthorization_required: 0, failed: 0, skipped: 0 };
  try {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error("Database configuration is missing.");
    }
    encryptCredentialBundle({ key_check: true });
    const cutoff = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const rows = await rest(
      "social_accounts?platform=in.(youtube,tiktok,threads,linkedin,x)&status=eq.connected&auth_method=eq.oauth" +
      "&token_expires_at=not.is.null&token_expires_at=lt." + encodeURIComponent(cutoff) +
      "&select=id,client_id,platform,status,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,refresh_expires_at,updated_at" +
      "&order=token_expires_at.asc&limit=500"
    );
    for (const row of rows || []) {
      result.checked++;
      try {
        await refreshSocialAccountToken(row);
        result.refreshed++;
      } catch (error) {
        if (Number(error?.status) === 409) {
          result.skipped++;
          continue;
        }
        const filter = "id=eq." + encodeURIComponent(row.id) +
          (row.client_id ? "&client_id=eq." + encodeURIComponent(row.client_id) : "") +
          (row.updated_at ? "&updated_at=eq." + encodeURIComponent(row.updated_at) : "&updated_at=is.null");
        if (isPermanentRefreshError(error)) {
          const changed = await rest("social_accounts?" + filter, {
            method: "PATCH",
            body: JSON.stringify({
              status: "reauthorization_required",
              last_error_code: "OAUTH_REAUTH_REQUIRED",
              updated_at: new Date().toISOString()
            }),
            prefer: "return=representation"
          }).catch(() => []);
          if (changed?.length === 1) result.reauthorization_required++;
          else result.skipped++;
        } else {
          result.failed++;
          console.error("OAuth refresh failed for account", row.id, row.platform, error.message);
          await rest("social_accounts?" + filter, {
            method: "PATCH",
            body: JSON.stringify({
              last_error_code: "OAUTH_REFRESH_TEMPORARY_FAILURE",
              updated_at: new Date().toISOString()
            }),
            prefer: "return=representation"
          }).catch(() => []);
        }
      }
    }
  } catch (error) {
    result.failed++;
    console.error("Social token refresh engine failed:", error.message);
  }
  console.log("Social token refresh summary:", JSON.stringify(result));
  return { statusCode: 200, body: JSON.stringify({ ok: result.failed === 0, ...result }) };
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
