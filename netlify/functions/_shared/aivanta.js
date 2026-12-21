const { assertRuntimeSupabase } = require("./runtime-supabase-guard");
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const headers = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": process.env.AIVANTA_ALLOWED_ORIGIN || "*",
  "Access-Control-Allow-Headers": "authorization,content-type",
  "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS"
};

function json(statusCode, body) {
  return { statusCode, headers, body: JSON.stringify(body) };
}

function envReady() {
  return checkRuntimeSupabaseSafe() && Boolean(SUPABASE_URL && SERVICE_KEY);
}

function checkRuntimeSupabaseSafe() {
  try { assertRuntimeSupabase(); return true; } catch { return false; }
}

async function rest(path, options = {}) {
  assertRuntimeSupabase();
  if (!envReady()) throw new Error("Server database configuration is missing.");
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      Prefer: options.prefer || "return=representation",
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) {
    const error = new Error(data?.message || data?.hint || "Database request failed.");
    error.status = response.status;
    if (data && typeof data === "object" && data.code) error.code = data.code;
    throw error;
  }
  return data;
}


async function authenticate(event) {
  assertRuntimeSupabase();
  if (!envReady()) return { error: json(503, { error: "Server database configuration is missing." }) };
  const token = (event.headers?.authorization || event.headers?.Authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return { error: json(401, { error: "Sign in is required." }) };
  const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` }
  });
  if (!userResponse.ok) return { error: json(401, { error: "Your session is invalid or expired." }) };
  return { user: await userResponse.json() };
}

function decryptCredentialBundle(envelope) {
  const [version, ivText, tagText, dataText] = String(envelope || "").split(".");
  if (version !== "v1" || !ivText || !tagText || !dataText) throw new Error("Unsupported credential envelope.");
  const key = Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32) throw new Error("AIVANTA_TOKEN_ENCRYPTION_KEY is not configured.");
  const decipher = require("node:crypto").createDecipheriv("aes-256-gcm", key, Buffer.from(ivText, "base64"));
  decipher.setAuthTag(Buffer.from(tagText, "base64"));
  const clear = Buffer.concat([decipher.update(Buffer.from(dataText, "base64")), decipher.final()]);
  return JSON.parse(clear.toString("utf8"));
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
  if (!token) return { error: json(401, { error: "Sign in is required." }) };

  const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` }
  });
  if (!userResponse.ok) return { error: json(401, { error: "Your session is invalid or expired." }) };
  const user = await userResponse.json();

  const admins = await rest(`admin_users?user_id=eq.${encodeURIComponent(user.id)}&select=user_id&limit=1`);
  if (!admins?.length) return { error: json(403, { error: "Administrator access is required." }) };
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
  }
}

module.exports = { json, rest, authenticate, authorize, audit, envReady, decryptCredentialBundle, getSocialAccountCredentials };
