const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const { json, rest, authenticate, envReady } = require("./_shared/aivanta");
const { getPlan, PLAN_ORDER, FEATURE_REQUIREMENTS } = require("./_shared/billing-plans");

const TABLES = [
  ["workspaces", "Agency workspaces", "core", "id"],
  ["workspace_clients", "Client workspaces", "core", "id"],
  ["workspace_members", "Workspace memberships", "core", "workspace_id"],
  ["marketing_campaigns", "Marketing campaigns", "marketing"],
  ["marketing_strategies", "Saved AI strategies", "marketing"],
  ["social_accounts", "Connected social accounts", "publishing"],
  ["marketing_posts", "Marketing posts", "publishing"],
  ["marketing_publications", "Publishing queue", "publishing"],
  ["marketing_publication_attempts", "Publishing attempt history", "publishing"],
  ["brand_identity_versions", "Brand identity versions", "creative"],
  ["brand_assets", "Brand assets and logos", "creative"],
  ["creative_generation_jobs", "Creative generation jobs", "creative"],
  ["video_generation_batches", "Video generation batches", "creative"]
];

const CREDENTIAL_ERROR = /DECRYPT|401|UNAUTHORIZED|REAUTH|INVALID_GRANT|TOKEN_EXPIRED|TOKEN_REVOKED/i;
function accountIsExpired(account) {
  if (String(account.status || "").toLowerCase() === "expired") return true;
  if (!account.token_expires_at) return false;
  const time = new Date(account.token_expires_at).getTime();
  return Number.isFinite(time) && time <= Date.now();
}
function accountIsHealthy(account) {
  return String(account.status || "connected").toLowerCase() === "connected" &&
    !accountIsExpired(account) &&
    !CREDENTIAL_ERROR.test(String(account.last_error_code || ""));
}

// What the workspace plan allows. A configured provider is not enough to call a feature ready.
async function planAccess(workspaceId) {
  const rows = await rest("workspace_subscriptions?workspace_id=eq." + encodeURIComponent(workspaceId) +
    "&select=plan_id,status&limit=1");
  const subscription = rows?.[0] || {};
  if (subscription.plan_id === "internal" && subscription.status === "grandfathered") return { ai: true, images: true, publishing: true };
  const plan = ["active", "trialing"].includes(subscription.status) || subscription.plan_id === "free" ? getPlan(subscription.plan_id) : null;
  const level = PLAN_ORDER.indexOf(plan?.id);
  return {
    ai: Boolean(plan?.limits.monthly_ai_requests),
    images: Boolean(plan?.limits.monthly_images),
    publishing: level >= PLAN_ORDER.indexOf(FEATURE_REQUIREMENTS.social_publishing.minimum_plan)
  };
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });

  const auth = await authenticate(event);
  if (auth.error) return auth.error;

  try {
    const clientId = String(event.queryStringParameters?.client_id || "").trim();
    if (!clientId) return json(400, { error: "client_id is required to scope diagnostics to one client." });
    const clients = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) +
      "&select=id,workspace_id,status&limit=1");
    const client = clients?.[0];
    if (!client || client.status !== "active") return json(404, { error: "Client not found or access denied." });
    const admins = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
      "&user_id=eq." + encodeURIComponent(auth.user.id) +
      "&role=in.(owner,admin)&select=role&limit=1");
    if (!admins?.length) return json(403, { error: "Owner or admin access is required for this client's diagnostics." });

    const checks = [];
    const add = (id, label, status, detail, group) => checks.push({ id, label, status, detail, group });
    add("supabase", "Supabase server connection", envReady() ? "ok" : "missing",
      envReady() ? "Authenticated server connection is available." : "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.", "core");

    const geminiReady = Boolean(process.env.GEMINI_API_KEY);
    add("gemini", "Gemini API configuration", geminiReady ? "ok" : "missing",
      geminiReady ? "Server key is configured; live quota and generation were not tested." : "GEMINI_API_KEY is missing from Netlify server environment.", "ai");

    const encryptionKey = Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY || "", "base64");
    const encryptionReady = encryptionKey.length === 32;
    add("token-encryption", "Social credential encryption", encryptionReady ? "ok" : "missing",
      encryptionReady ? "A 32-byte server-side encryption key is configured." : "AIVANTA_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.", "publishing");

    const tableStatus = {};
    const tableResults = await Promise.all(TABLES.map(async ([table, label, group, column = "id"]) => {
      try {
        await rest(table + "?select=" + column + "&limit=1");
        return { table, label, group, ok: true };
      } catch (error) {
        return { table, label, group, ok: false, detail: String(error.message || "").slice(0, 140) };
      }
    }));
    for (const result of tableResults) {
      tableStatus[result.table] = result.ok;
      add("table-" + result.table, result.label, result.ok ? "ok" : "missing",
        result.ok ? "Database table is reachable." : "Table unavailable. Check the required Supabase migrations. " + result.detail,
        result.group);
    }

    const has = (...names) => names.every(name => tableStatus[name]);
    const aiDraftsConfigured = geminiReady && has("workspaces", "workspace_clients", "workspace_members", "marketing_strategies");
    const publishingStorageReady = encryptionReady && has("workspaces", "workspace_clients", "workspace_members", "social_accounts", "marketing_posts", "marketing_publications", "marketing_publication_attempts");
    const creativeStorageReady = geminiReady && has("brand_identity_versions", "brand_assets", "creative_generation_jobs");
    const videoReady = has("video_generation_batches", "brand_assets", "creative_generation_jobs");
    let connectedAccountsCount = 0, supportedConnectedAccountsCount = 0, unhealthyAccountsCount = 0;
    if (tableStatus.social_accounts) {
      try {
        const accounts = await rest("social_accounts?client_id=eq." + encodeURIComponent(clientId) + "&status=eq.connected&select=id,platform,status,token_expires_at,last_error_code&limit=100");
        // Accounts whose credentials are expired or flagged with a credential
        // error are not usable connections, even if their status says connected.
        const healthy = (accounts || []).filter(account => accountIsHealthy(account));
        connectedAccountsCount = healthy.length;
        supportedConnectedAccountsCount = healthy.filter(account => ["telegram", "youtube", "x", "threads", "facebook", "instagram", "tiktok"].includes(account.platform)).length;
        add("connected-accounts", "Supported connected social accounts", supportedConnectedAccountsCount ? "ok" : "warning",
          supportedConnectedAccountsCount
            ? supportedConnectedAccountsCount + " account(s) found for an implemented publishing adapter; provider tokens, scopes and live delivery have not been tested."
            : "No connected account for an implemented publishing adapter. Connect a supported platform before attempting a live post.",
          "publishing");
        // Report stored connection failures (for example PROVIDER_HTTP_401 or
        // credentials that could not be decrypted) instead of reporting success.
        try {
          const allAccounts = await rest("social_accounts?client_id=eq." + encodeURIComponent(clientId) + "&select=id,platform,status,token_expires_at,last_error_code&limit=200");
          const unhealthy = (allAccounts || []).filter(account => !accountIsHealthy(account) && String(account.status || "").toLowerCase() !== "disconnected");
          unhealthyAccountsCount = unhealthy.length;
          if (unhealthy.length) {
            const summary = unhealthy.slice(0, 10).map(account =>
              String(account.platform || "social") + " (" + (account.last_error_code || (accountIsExpired(account) ? "token expired" : String(account.status || "not connected"))) + ")"
            ).join(", ");
            add("account-credentials", "Social account credential health", "error",
              unhealthy.length + " account(s) need to be reconnected: " + summary + ". Stored status alone does not confirm working credentials.",
              "publishing");
          } else {
            add("account-credentials", "Social account credential health", "ok", "No stored credential errors or expired tokens were found.", "publishing");
          }
        } catch (error) {
          add("account-credentials", "Social account credential health", "warning", "Could not check account credential health: " + String(error.message || "").slice(0, 120), "publishing");
        }
      } catch (error) {
        add("connected-accounts", "Supported connected social accounts", "warning", "Could not count connected accounts: " + String(error.message || "").slice(0, 120), "publishing");
      }
    }
    const failingChecks = checks.filter(item => item.status !== "ok" && item.status !== "warning");
    const overallReady = aiDraftsConfigured && publishingStorageReady && creativeStorageReady && videoReady && supportedConnectedAccountsCount > 0 && failingChecks.length === 0;

    const plan = await planAccess(client.workspace_id).catch(() => null);

    return json(200, {
      plan_access: plan,
      ok: overallReady,
      status: overallReady ? "ready" : "needs_attention",
      ai_drafts_configured: aiDraftsConfigured,
      publishing_storage_ready: publishingStorageReady,
      creative_storage_ready: creativeStorageReady,
      video_pipeline_tables_ready: videoReady,
      connected_accounts_count: connectedAccountsCount,
      unhealthy_accounts_count: unhealthyAccountsCount,
      supported_connected_accounts_count: supportedConnectedAccountsCount,
      live_publication_verified: false,
      checks,
      supported_publishers: ["telegram", "youtube", "x", "threads", "facebook", "instagram", "tiktok"],
      not_yet_supported_publishers: ["linkedin"],
      limitations: [
        "This diagnostic checks configuration presence and database table reachability, not provider quotas, OAuth scopes, token validity or live publication.",
        "Publishing adapters are implemented for Telegram, YouTube, X, Threads, Facebook, Instagram and TikTok. Adapter presence does not confirm provider app approval, granted OAuth scopes, valid credentials, account eligibility, or successful live delivery."
      ]
    });
  } catch (error) {
    console.error("Marketing readiness diagnostic failed:", error.message);
    return json(500, { error: "System diagnostics could not complete." });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
