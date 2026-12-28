const { assertRuntimeSupabase } = require("./runtime-supabase-guard");
const { decryptCredentialBundle } = require("./credential-crypto");
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const DEFAULT_ALLOWED_ORIGINS = Object.freeze({
  production: Object.freeze([
    "https://aivanta-news.netlify.app",
    "https://aivanta.uz",
    "https://www.aivanta.uz"
  ]),
  staging: Object.freeze([
    "https://staging--aivanta-news.netlify.app"
  ]),
  development: Object.freeze([
    "http://localhost:8888",
    "http://127.0.0.1:8888",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:4173",
    "http://127.0.0.1:4173"
  ])
});

function normalizeOrigin(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "*" || trimmed.includes("*")) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.pathname !== "/" || parsed.search || parsed.hash) return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function resolveCorsEnvironment(env = process.env) {
  const explicit = String(env.AIVANTA_ENV || "").trim().toLowerCase();
  if (explicit) {
    if (explicit === "production" || explicit === "prod") return { env: "production", valid: true };
    if (explicit === "staging" || explicit === "stage" || explicit === "preview") return { env: "staging", valid: true };
    if (explicit === "development" || explicit === "dev" || explicit === "local" || explicit === "test") return { env: "development", valid: true };
    return { env: explicit, valid: false };
  }

  const context = String(env.CONTEXT || "").trim().toLowerCase();
  if (context) {
    if (context === "production") return { env: "production", valid: true };
    if (context === "deploy-preview" || context === "branch-deploy" || context === "staging") return { env: "staging", valid: true };
    if (context === "dev" || context === "development" || context === "local") return { env: "development", valid: true };
    return { env: context, valid: false };
  }

  const nodeEnv = String(env.NODE_ENV || "").trim().toLowerCase();
  if (nodeEnv === "development" || nodeEnv === "test") return { env: "development", valid: true };
  if (!nodeEnv || nodeEnv === "production") return { env: "production", valid: true };
  return { env: nodeEnv, valid: false };
}

function getAllowedOrigins(env = process.env) {
  const envInfo = resolveCorsEnvironment(env);
  if (!envInfo.valid) return [];

  const configuredRaw = [env.AIVANTA_ALLOWED_ORIGINS, env.AIVANTA_ALLOWED_ORIGIN]
    .filter((v) => typeof v === "string" && v.trim().length > 0)
    .join(",");

  if (configuredRaw) {
    const out = [];
    for (const part of configuredRaw.split(",")) {
      const normalized = normalizeOrigin(part);
      if (!normalized) continue;
      if (envInfo.env === "production" && !normalized.startsWith("https://")) continue;
      if (!out.includes(normalized)) out.push(normalized);
    }
    return out;
  }

  const defaults = [...(DEFAULT_ALLOWED_ORIGINS[envInfo.env] || [])];
  if (envInfo.env === "staging" && env.DEPLOY_PRIME_URL) {
    const prime = normalizeOrigin(env.DEPLOY_PRIME_URL);
    if (prime && prime.startsWith("https://") && prime.endsWith(".netlify.app") && !defaults.includes(prime)) {
      defaults.push(prime);
    }
  }
  return defaults;
}

function extractRequestOrigin(event) {
  const h = event?.headers || {};
  return h.origin || h.Origin || "";
}

function isOriginAllowed(origin, env = process.env) {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  const allowlist = getAllowedOrigins(env);
  return allowlist.includes(normalized);
}

function getCorsHeaders(event = null, { env = process.env, credentials = false, extraHeaders = {} } = {}) {
  const base = {
    "Content-Type": "application/json",
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization,content-type",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    ...extraHeaders
  };

  const requestOrigin = extractRequestOrigin(event);
  if (requestOrigin && isOriginAllowed(requestOrigin, env)) {
    const normalized = normalizeOrigin(requestOrigin);
    base["Access-Control-Allow-Origin"] = normalized;
    if (credentials) {
      base["Access-Control-Allow-Credentials"] = "true";
    }
  }
  return base;
}

function handleCorsPreflight(event = null, options = {}) {
  const env = options.env || process.env;
  const requestOrigin = extractRequestOrigin(event);
  if (requestOrigin && !isOriginAllowed(requestOrigin, env)) {
    return {
      statusCode: 403,
      headers: getCorsHeaders(event, options),
      body: JSON.stringify({
        error: "Origin not allowed by CORS policy.",
        code: "CORS_ORIGIN_DENIED"
      })
    };
  }
  return {
    statusCode: 204,
    headers: {
      ...getCorsHeaders(event, options),
      "Access-Control-Max-Age": "600"
    },
    body: ""
  };
}

// Safe static base headers — NEVER emits Access-Control-Allow-Origin: *
const headers = Object.freeze({
  "Content-Type": "application/json",
  "Vary": "Origin",
  "Access-Control-Allow-Headers": "authorization,content-type",
  "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS"
});

function json(statusCode, body, eventOrOptions = null) {
  let responseHeaders = headers;
  if (eventOrOptions && typeof eventOrOptions === "object") {
    if (eventOrOptions.headers || eventOrOptions.httpMethod) {
      responseHeaders = getCorsHeaders(eventOrOptions);
    } else if (eventOrOptions.event || eventOrOptions.env || eventOrOptions.credentials || eventOrOptions.extraHeaders) {
      responseHeaders = getCorsHeaders(eventOrOptions.event || null, eventOrOptions);
    }
  }
  return { statusCode, headers: responseHeaders, body: JSON.stringify(body) };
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
  const baseUrl = SUPABASE_URL.replace(/\/+$/, "");
  const response = await fetch(`${baseUrl}/rest/v1/${path}`, {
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
    throw error;
  }
  return data;
}


async function authenticate(event) {
  assertRuntimeSupabase();
  if (!envReady()) return { error: json(503, { error: "Server database configuration is missing." }, event) };
  const token = (event.headers?.authorization || event.headers?.Authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return { error: json(401, { error: "Sign in is required." }, event) };
  const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` }
  });
  if (!userResponse.ok) return { error: json(401, { error: "Your session is invalid or expired." }, event) };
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
  if (!envReady()) return { error: json(503, { error: "Server database configuration is missing." }, event) };
  const token = (event.headers?.authorization || event.headers?.Authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return { error: json(401, { error: "Sign in is required." }, event) };

  const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` }
  });
  if (!userResponse.ok) return { error: json(401, { error: "Your session is invalid or expired." }, event) };
  const user = await userResponse.json();

  const admins = await rest(`admin_users?user_id=eq.${encodeURIComponent(user.id)}&select=user_id&limit=1`);
  if (!admins?.length) return { error: json(403, { error: "Administrator access is required." }, event) };
  return { user };
}

async function audit(userId, action, resourceType, resourceId, details = {}) {
  try {
    await rest("audit_events", {
      method: "POST",
      body: JSON.stringify({
        user_id: userId,
        action,
        resource_type: resourceType,
        resource_id: resourceId ? String(resourceId) : null,
        details
      })
    });
  } catch (error) {
    console.warn("Audit write skipped:", error.message);
  }
}

module.exports = {
  headers,
  DEFAULT_ALLOWED_ORIGINS,
  normalizeOrigin,
  resolveCorsEnvironment,
  getAllowedOrigins,
  extractRequestOrigin,
  isOriginAllowed,
  getCorsHeaders,
  handleCorsPreflight,
  json,
  rest,
  authenticate,
  authorize,
  audit,
  envReady,
  getSocialAccountCredentials,
  decryptCredentialBundle
};
