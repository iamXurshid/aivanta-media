const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const crypto = require("node:crypto");
const { json, rest, authenticate, decryptCredentialBundle, audit } = require("./_shared/aivanta");
const { requireFeatureAccess } = require("./_shared/usage-limits");

const ALLOWED_DAYS = new Set([7, 30, 90]);
const METRICS = [
  "views", "reach", "accounts_engaged", "total_interactions",
  "likes", "comments", "shares", "saves", "follows_and_unfollows"
];
const SUM_METRICS = new Set(["views", "total_interactions", "likes", "comments", "shares", "saves"]);

function dateWindow(days, now = new Date()) {
  const end = new Date(now);
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() - 2); // Meta insights can lag; avoid the latest 48 hours.
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { since: start.toISOString().slice(0, 10), until: end.toISOString().slice(0, 10) };
}

function normalizeMetric(metric, payload) {
  const row = (payload?.data || []).find(item => item.name === metric) || payload?.data?.[0];
  const values = (row?.values || []).map(item => ({
    end_time: item.end_time || null,
    value: item.value ?? null
  }));
  const numeric = values.map(item => Number(item.value)).filter(Number.isFinite);
  const latest = values.length ? values[values.length - 1].value : null;
  return {
    metric,
    period: row?.period || "day",
    daily: values,
    latest_value: latest,
    period_total: SUM_METRICS.has(metric) && numeric.length ? numeric.reduce((sum, value) => sum + value, 0) : null,
    aggregation: SUM_METRICS.has(metric) ? "sum_of_daily_values" : "latest_daily_value"
  };
}

async function fetchMetric(host, version, accountId, token, metric, window) {
  const url = new URL("https://" + host + "/" + version + "/" + encodeURIComponent(accountId) + "/insights");
  url.searchParams.set("metric", metric);
  url.searchParams.set("period", "day");
  url.searchParams.set("since", String(Math.floor(new Date(window.since + "T00:00:00Z").getTime() / 1000)));
  url.searchParams.set("until", String(Math.floor(new Date(window.until + "T00:00:00Z").getTime() / 1000)));
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(20000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || "Meta Insights request failed.");
    error.code = payload.error?.code || response.status;
    error.subcode = payload.error?.error_subcode || null;
    throw error;
  }
  return normalizeMetric(metric, payload);
}

async function membership(clientId, userId) {
  const clients = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) +
    "&select=id,workspace_id,status&limit=1");
  const client = clients?.[0];
  if (!client || client.status !== "active") return false;
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  return members?.[0]?.role ? client : null;
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  const auth = await authenticate(event);
  if (auth.error) return auth.error;

  const params = event.queryStringParameters || {};
  const accountId = String(params.account_id || "");
  const daysInput = Number(params.days || 30);
  const days = ALLOWED_DAYS.has(daysInput) ? daysInput : 30;
  if (!accountId) return json(400, { error: "account_id is required." });

  try {
    const rows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) +
      "&platform=eq.instagram&status=eq.connected&select=id,client_id,external_account_id,account_name,account_handle,scopes,access_token_ciphertext&limit=1");
    const account = rows?.[0];
    const access = account && await membership(account.client_id, auth.user.id);
    if (!account || !access) {
      return json(404, { error: "Connected Instagram account not found or access denied." });
    }
    await requireFeatureAccess(access.workspace_id, "advanced_analytics");

    const credentials = decryptCredentialBundle(account.access_token_ciphertext);
    const token = credentials.access_token || credentials.instagram_access_token || credentials.token;
    if (!token) return json(422, { error: "Instagram credential bundle must contain access_token." });
    const loginType = String(credentials.login_type || "instagram_login").toLowerCase();
    const host = loginType === "facebook_login" ? "graph.facebook.com" :
      loginType === "instagram_login" ? "graph.instagram.com" : null;
    if (!host) return json(422, { error: "Set credentials.login_type to instagram_login or facebook_login." });
    const igUserId = String(credentials.instagram_user_id || credentials.ig_user_id || account.external_account_id || "");
    if (!igUserId) return json(422, { error: "Instagram professional account ID is missing." });
    const requiredScope = loginType === "facebook_login" ? "instagram_manage_insights" : "instagram_business_manage_insights";
    const granted = Array.isArray(account.scopes) ? account.scopes : [];
    if (granted.length && !granted.includes(requiredScope)) {
      return json(403, { error: "The connected token does not list the required " + requiredScope + " permission. Reconnect with Insights access." });
    }

    const version = String(process.env.META_GRAPH_API_VERSION || "v24.0").replace(/^v?/, "v");
    if (!/^v\d+\.\d+$/.test(version)) return json(503, { error: "META_GRAPH_API_VERSION must look like v24.0." });
    const window = dateWindow(days);
    const results = await Promise.all(METRICS.map(async metric => {
      try { return { ok: true, result: await fetchMetric(host, version, igUserId, token, metric, window) }; }
      catch (error) { return { ok: false, metric, code: error.code || "META_API_ERROR", message: String(error.message || "Metric unavailable").slice(0, 220) }; }
    }));
    const metrics = results.filter(item => item.ok).map(item => item.result);
    const unavailable = results.filter(item => !item.ok).map(({ metric, code, message }) => ({ metric, code, message }));
    if (!metrics.length) {
      const permissionFailure = unavailable.some(item => /permission|insufficient|OAuth|access token/i.test(item.message));
      return json(permissionFailure ? 403 : 422, {
        error: "Meta returned no Instagram Insights metrics. Check account type, token, API access and granted permissions.",
        unavailable
      });
    }
    await audit(auth.user.id, "marketing.instagram_insights.read", "social_account", account.id, {
      client_id: account.client_id, days, metrics_returned: metrics.map(item => item.metric),
      metrics_unavailable: unavailable.map(item => item.metric)
    });
    return json(200, {
      platform: "instagram",
      source: "Meta Instagram Insights API",
      account: { id: account.id, name: account.account_name, handle: account.account_handle, instagram_user_id: igUserId },
      period_days: days,
      since: window.since,
      until: window.until,
      data_delay_note: "The requested window ends two days ago because Meta insights can be delayed.",
      metrics,
      unavailable,
      limitations: [
        "Only Instagram Business and Creator accounts are supported; personal accounts are not eligible.",
        "The token must have the Insights permission for its login type and the Meta app must have the required access level.",
        "Daily reach and accounts_engaged are shown as the latest available daily value, not a unique deduplicated total for the whole period.",
        "An empty metric response means data is unavailable; it is not treated as zero."
      ]
    });
  } catch (error) {
    console.error("Instagram Insights failed:", error.message);
    return json(error.status && error.status < 500 ? error.status : 500, {
      error: error.status && error.status < 500 ? error.message : "Instagram Insights could not be loaded.",
      code: error.code || undefined, upgrade: error.upgrade || undefined
    });
  }
};

exports.dateWindow = dateWindow;
exports.normalizeMetric = normalizeMetric;
exports.fetchMetric = fetchMetric;

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
