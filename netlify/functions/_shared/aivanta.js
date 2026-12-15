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
  return Boolean(SUPABASE_URL && SERVICE_KEY);
}

async function rest(path, options = {}) {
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
    throw error;
  }
  return data;
}

async function authorize(event) {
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

module.exports = { json, rest, authorize, audit, envReady };
