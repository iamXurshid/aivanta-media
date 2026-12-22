"use strict";
const assert = require("node:assert/strict");
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.YOUTUBE_CLIENT_ID = "client-id";
process.env.YOUTUBE_CLIENT_SECRET = "client-secret";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = require("node:crypto").randomBytes(32).toString("base64");
const { encryptTokenValue } = require("../netlify/functions/_shared/token-value-crypto");
const { handler, getDateRange, normalizeReport } = require("../netlify/functions/youtube-analytics");
const now = new Date("2026-12-20T12:00:00.000Z");
assert.deepEqual(getDateRange(7, now), { start_date: "2026-12-13", end_date: "2026-12-19" });
const report = normalizeReport({ rows: [
  ["2026-12-18", 100, 50, 30, 4, 1], ["2026-12-19", 300, 150, 60, 8, 2]
]}, { days: 7, start_date: "2026-12-13", end_date: "2026-12-19" }, { id: "channel-1", title: "AIVANTA" });
assert.equal(report.metrics.views, 400);
assert.equal(report.metrics.estimated_hours_watched, 3.3);
assert.equal(report.metrics.average_view_duration_seconds, 53);
assert.equal(report.metrics.subscribers_gained, 12);
assert.equal(report.metrics.subscribers_lost, 3);
assert.equal(report.metrics.net_subscribers, 9);
assert.equal(report.by_day.length, 2);
const originalFetch = global.fetch;
global.fetch = async input => {
  const url = String(input);
  if (url.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "admin-1" }), { status: 200 });
  if (url.includes("/rest/v1/admin_users")) return new Response(JSON.stringify([{ user_id: "admin-1" }]), { status: 200 });
  if (url.includes("/rest/v1/video_platform_tokens")) return new Response(JSON.stringify([{
    access_token: encryptTokenValue("access-token"), refresh_token: encryptTokenValue("refresh-token"), expires_at: "2027-01-01T00:00:00.000Z",
    channel_id: "channel-1", channel_title: "AIVANTA", channel_url: "https://youtube.com/channel/channel-1"
  }]), { status: 200 });
  if (url.startsWith("https://youtubeanalytics.googleapis.com/v2/reports")) { assert.equal(arguments[0], arguments[0]); return new Response(JSON.stringify({
    rows: [["2026-12-19", 25, 10, 24, 2, 1]]
  }), { status: 200 }); }
  throw new Error("Unexpected request: " + url);
};
(async () => {
  const response = await handler({ httpMethod: "GET", headers: { authorization: "Bearer admin-session" }, queryStringParameters: { days: "7" } });
  assert.equal(response.statusCode, 200);
  const body = JSON.parse(response.body);
  assert.equal(body.source, "youtube_analytics_api");
  assert.equal(body.metrics.views, 25);
  assert.equal(body.channel.title, "AIVANTA");
  global.fetch = async input => {
    if (String(input).includes("/auth/v1/user")) return new Response("{}", { status: 401 });
    throw new Error("Unexpected unauthorized request");
  };
  const unauthorized = await handler({ httpMethod: "GET", headers: {}, queryStringParameters: {} });
  assert.equal(unauthorized.statusCode, 401);
  global.fetch = originalFetch;
  process.stdout.write("YouTube analytics tests passed.\\n");
})().catch(error => { console.error(error); process.exitCode = 1; });
