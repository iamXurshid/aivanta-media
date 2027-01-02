const { currentCors } = require("./cors");
const { assertRuntimeSupabase } = require("./runtime-supabase-guard");
const { decryptCredentialBundle } = require("./credential-crypto");
const { logger, errorFields } = require("./observability");
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const headers = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Headers": "authorization,content-type",
  "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS"
};

function json(statusCode, body) {
  return { statusCode, headers: { ...headers, ...currentCors() }, body: JSON.stringify(body) };
}

function envReady() {
  return checkRuntimeSupabaseSafe() && Boolean(SUPABASE_URL && SERVICE_KEY);
}

function checkRuntimeSupabaseSafe() {
  try { assertRuntimeSupabase(); return true; } catch { return false; }
}

// Texts that our own database functions raise for the customer. Everything else is internal.
const CUSTOMER_DATABASE_MESSAGES = new Set([
  "Selected campaign does not belong to this client.",
  "Select at least one connected account before submitting this draft.",
  "One or more selected accounts are not connected to this client.",
  "Editable draft not found."
]);

// Table, column and constraint names stay in the server log (error.databaseMessage).
function publicDatabaseMessage(status, code, message) {
  if (CUSTOMER_DATABASE_MESSAGES.has(message)) return message;
  if (code === "23505") return "This record already exists.";
  if (code === "23503") return "A linked record was not found. Refresh the page and try again.";
  if (/^2[23]/.test(code)) return "Some of the submitted values are not valid.";
  if (status === 401 || status === 403) return "Access denied.";
  return "Database request failed.";
}

async function rawRest(path, options = {}) {
  assertRuntimeSupabase();
  if (!envReady()) throw new Error("Server database configuration is missing.");
  const baseUrl = SUPABASE_URL.replace(/\/+$/, "");
  const target = String(path).split("?")[0].slice(0, 80);
  let response;
  try {
    response = await fetch(`${baseUrl}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      Prefer: options.prefer || "return=representation",
      ...(options.headers || {})
    }
  });
  } catch (networkError) {
    // Observability only: the original error is rethrown unchanged.
    logger.category("db_connection_failure", "db.request_unreachable", { ...errorFields(networkError), target, method: options.method || "GET" });
    throw networkError;
  }
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) {
    const databaseMessage = String(data?.message || data?.hint || "");
    const databaseCode = typeof data?.code === "string" ? data.code : "";
    const error = new Error(publicDatabaseMessage(response.status, databaseCode, databaseMessage));
    error.status = response.status;
    error.databaseMessage = databaseMessage;
    error.databaseCode = databaseCode;
    logger.category("db_connection_failure", "db.request_rejected", {
      target, method: options.method || "GET", error_status: response.status,
      error_code: databaseCode || undefined,
      error_message: databaseMessage || error.message
    }, response.status >= 500 ? "error" : "warn");
    throw error;
  }
  return data;
}


const approvalGuard = require("./post-approval").createApprovalGuard(rawRest);
async function rest(path, options = {}) {
  const guarded = await approvalGuard(path, options);
  if (guarded) return guarded.value;
  return rawRest(path, options);
}

async function authenticate(event) {
  assertRuntimeSupabase();
  if (!envReady()) return { error: json(503, { error: "Server database configuration is missing." }) };
  const token = (event.headers?.authorization || event.headers?.Authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) {
    logger.category("auth_failure", "auth.missing_token", { status: 401 }, "warn");
    return { error: json(401, { error: "Sign in is required." }) };
  }
  const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` }
  });
  if (!userResponse.ok) {
    logger.category("auth_failure", "auth.invalid_session", { status: 401, auth_status: userResponse.status }, "warn");
    return { error: json(401, { error: "Your session is invalid or expired." }) };
  }
  return { user: await userResponse.json() };
}

async function getSocialAccountCredentials(accountId) {
  const rows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) +
    "&status=eq.connected&select=id,client_id,platform,access_token_ciphertext,refresh_token_ciphertext&limit=1");
  const row = rows?.[0];
  if (!row) throw new Error("Connected social account not found.");
  return { account: { id: row.id, client_id: row.client_id, platform: row.platform },
    credentials: decryptCredentialBundle(row.access_token_ciphertext),
    refresh_token: row.refresh_token_ciphertext ? decryptCredentialBundle(row.refresh_token_ciphertext) : null };
}

async function authorize(event) {
  assertRuntimeSupabase();
  if (!envReady()) return { error: json(503, { error: "Server database configuration is missing." }) };
  const token = (event.headers?.authorization || event.headers?.Authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) {
    logger.category("auth_failure", "auth.missing_token", { status: 401, admin: true }, "warn");
    return { error: json(401, { error: "Sign in is required." }) };
  }

  const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` }
  });
  if (!userResponse.ok) {
    logger.category("auth_failure", "auth.invalid_session", { status: 401, admin: true, auth_status: userResponse.status }, "warn");
    return { error: json(401, { error: "Your session is invalid or expired." }) };
  }
  const user = await userResponse.json();

  const admins = await rest(`admin_users?user_id=eq.${encodeURIComponent(user.id)}&select=user_id&limit=1`);
  if (!admins?.length) {
    logger.category("auth_failure", "auth.admin_required", { status: 403, user_id: user.id }, "warn");
    return { error: json(403, { error: "Administrator access is required." }) };
  }
  return { user };
}

async function audit(userId, action, resourceType, resourceId, details = {}) {
  try {
    await rest("audit_events", {
      method: "POST",
      body: JSON.stringify({
        actor_user_id: userId,
        action,
        resource_type: resourceType,
        resource_id: resourceId || null,
        details
      })
    });
  } catch (error) {
    console.error("AIVANTA audit write failed:", error.message);
    logger.warn("audit.write_failed", { ...errorFields(error), action: String(action || "").slice(0, 80) });
  }
}

module.exports = { json, rest, authenticate, authorize, audit, envReady, decryptCredentialBundle, getSocialAccountCredentials };
