const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";
const { json, rest, authorize, audit } = require("./_shared/aivanta");
const { encryptTokenValue, decryptTokenValue } = require("./_shared/token-value-crypto");
const PERIODS = new Set([7, 28, 90]);
const ANALYTICS_URL = "https://youtubeanalytics.googleapis.com/v2/reports";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
function utcDate(date) { return date.toISOString().slice(0, 10); }
function getDateRange(days, now = new Date()) {
  const end = new Date(now); end.setUTCHours(0, 0, 0, 0); end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - (days - 1));
  return { start_date: utcDate(start), end_date: utcDate(end) };
}
function normalizeReport(payload, range, channel) {
  const rows = (payload.rows || []).map(row => ({
    date: String(row[0]), views: Number(row[1] || 0),
    estimated_minutes_watched: Number(row[2] || 0),
    average_view_duration_seconds: Number(row[3] || 0),
    subscribers_gained: Number(row[4] || 0), subscribers_lost: Number(row[5] || 0)
  }));
  const totals = rows.reduce((sum, row) => {
    sum.views += row.views; sum.estimated_minutes_watched += row.estimated_minutes_watched;
    sum.subscribers_gained += row.subscribers_gained; sum.subscribers_lost += row.subscribers_lost; return sum;
  }, { views: 0, estimated_minutes_watched: 0, subscribers_gained: 0, subscribers_lost: 0 });
  const weighted = rows.reduce((sum, row) => sum + row.average_view_duration_seconds * row.views, 0);
  totals.average_view_duration_seconds = totals.views ? Math.round(weighted / totals.views) : 0;
  totals.net_subscribers = totals.subscribers_gained - totals.subscribers_lost;
  totals.estimated_hours_watched = Math.round(totals.estimated_minutes_watched / 60 * 10) / 10;
  return {
    source: "youtube_analytics_api", period_days: range.days,
    start_date: range.start_date, end_date: range.end_date, channel,
    metrics: totals, by_day: rows,
    limitations: [
      "YouTube Analytics data may be delayed and can change as YouTube finalizes reporting.",
      "Views and watch-time metrics are channel-level totals for the selected date range.",
      "Audience retention, traffic sources, revenue and per-video attribution are not included in this report."
    ]
  };
}
async function refreshAccessToken(row) {
  const response = await fetch(TOKEN_URL, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.YOUTUBE_CLIENT_ID || "", client_secret: process.env.YOUTUBE_CLIENT_SECRET || "",
      refresh_token: row.refresh_token || "", grant_type: "refresh_token"
    }), signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    const error = new Error(data.error_description || data.error || "YouTube token refresh failed.");
    error.code = data.error || "TOKEN_REFRESH_FAILED"; throw error;
  }
  const expiresAt = new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000).toISOString();
  await rest("video_platform_tokens?platform=eq.youtube", {
    method: "PATCH", body: JSON.stringify({ access_token: encryptTokenValue(data.access_token), expires_at: expiresAt, updated_at: new Date().toISOString() }),
    prefer: "return=minimal"
  });
  return { ...row, access_token: data.access_token, expires_at: expiresAt };
}
async function fetchReport(accessToken, range) {
  const url = new URL(ANALYTICS_URL);
  url.search = new URLSearchParams({
    ids: "channel==MINE", startDate: range.start_date, endDate: range.end_date,
    metrics: "views,estimatedMinutesWatched,averageViewDuration,subscribersGained,subscribersLost",
    dimensions: "day", sort: "day", maxResults: "90"
  }).toString();
  const response = await fetch(url, { headers: { Authorization: "Bearer " + accessToken }, signal: AbortSignal.timeout(25000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || "YouTube Analytics request failed.");
    error.status = response.status; error.reason = payload.error?.errors?.[0]?.reason || payload.error?.status || ""; throw error;
  }
  return payload;
}
exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  const auth = await authorize(event); if (auth.error) return auth.error;
  const requestedDays = Number(event.queryStringParameters?.days || 28);
  const days = PERIODS.has(requestedDays) ? requestedDays : 28;
  const range = { ...getDateRange(days), days };
  try {
    const rows = await rest("video_platform_tokens?platform=eq.youtube&select=access_token,refresh_token,expires_at,channel_id,channel_title,channel_url,connected_by&limit=1");
    let row = rows?.[0];
    if (!row) return json(404, { connected: false, error: "Connect a YouTube channel first." });
    row = { ...row, access_token: decryptTokenValue(row.access_token), refresh_token: decryptTokenValue(row.refresh_token) };
    const expiry = row.expires_at ? new Date(row.expires_at).getTime() : 0;
    if (!row.access_token || !expiry || expiry <= Date.now() + 120000) {
      if (!row.refresh_token || !process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET)
        return json(409, { connected: true, reconnect_required: true, error: "Reconnect YouTube to refresh channel access." });
      try { row = await refreshAccessToken(row); }
      catch (error) {
        console.error("YouTube Analytics token refresh failed:", error.code || error.message);
        return json(409, { connected: true, reconnect_required: true, error: "YouTube authorization expired. Reconnect the channel and try again." });
      }
    }
    const report = await fetchReport(row.access_token, range);
    const result = normalizeReport(report, range, { id: row.channel_id, title: row.channel_title || "YouTube channel", url: row.channel_url || null });
    await audit(auth.user.id, "youtube.analytics.read", "social_account", "youtube", { days, start_date: range.start_date, end_date: range.end_date });
    return json(200, { connected: true, ...result });
  } catch (error) {
    if (error.status === 403 && /insufficientPermissions|forbidden/i.test(error.reason || "")) return json(409, {
      connected: true, reconnect_required: true,
      error: "YouTube Analytics permission is missing. Reauthorize YouTube and grant the new Analytics read-only permission."
    });
    if (error.status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(error.reason || "")) return json(503, {
      connected: true, api_not_enabled: true, error: "Enable YouTube Analytics API in the Google Cloud project used by this OAuth client."
    });
    console.error("YouTube Analytics failed:", error.reason || error.message);
    return json(error.status === 429 ? 429 : 502, { connected: true, error: error.status === 429 ? "YouTube Analytics rate limit reached. Try again later." : "YouTube Analytics could not be loaded." });
  }
};
exports.getDateRange = getDateRange;
exports.normalizeReport = normalizeReport;

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
