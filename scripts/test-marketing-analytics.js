"use strict";

const assert = require("node:assert/strict");
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
const { summarizeAnalytics, buildInsights, handler } = require("../netlify/functions/marketing-analytics");

const now = new Date("2026-12-20T12:00:00.000Z");
const posts = [
  { id: "p1", campaign_id: "c1", content_type: "reel", status: "published", created_at: "2026-12-20T10:00:00Z" },
  { id: "p2", campaign_id: "c1", content_type: "post", status: "in_review", created_at: "2026-12-19T10:00:00Z" },
  { id: "p3", campaign_id: null, content_type: "story", status: "draft", created_at: "2026-12-18T10:00:00Z" }
];
const publications = [
  { id: "d1", post_id: "p1", platform: "youtube", status: "published", published_at: "2026-12-20T11:00:00Z" },
  { id: "d2", post_id: "p1", platform: "telegram", status: "failed" },
  { id: "d3", post_id: "p2", platform: "youtube", status: "awaiting_approval" },
  { id: "d4", post_id: "p2", platform: "telegram", status: "review_required" },
  { id: "d5", post_id: "p3", platform: "youtube", status: "cancelled" },
  // Created before the selected period but published inside it: must be included.
  { id: "d6", post_id: "p1", platform: "youtube", status: "published", created_at: "2026-12-10T10:00:00Z", published_at: "2026-12-19T15:00:00Z" }
];

const result = summarizeAnalytics(posts, publications, [{ id: "c1", name: "Launch" }], 7, now);
assert.equal(result.metrics.posts_created, 3);
assert.equal(result.metrics.total_destinations, 6);
assert.equal(result.metrics.destinations_published, 2);
assert.equal(result.metrics.destinations_failed, 1);
assert.equal(result.metrics.destinations_queued, 1);
assert.equal(result.metrics.destinations_needing_review, 1);
assert.equal(result.metrics.delivery_completion_rate, 33.3);
assert.equal(result.by_platform.find(row => row.platform === "youtube").total, 4);
assert.equal(result.top_campaigns[0].name, "Launch");
assert.equal(result.top_campaigns[0].published_destinations, 2);
assert.equal(result.by_day.find(row => row.date === "2026-12-20").destinations_published, 1);

// Large workspaces keep campaign attribution correct without repeated linear scans.
const manyPosts = Array.from({ length: 2500 }, (_, index) => ({
  id: "bulk-" + index, campaign_id: index % 2 ? "c1" : null,
  content_type: "post", status: "published", created_at: "2026-12-20T10:00:00Z"
}));
const manyDestinations = manyPosts.map((post, index) => ({
  id: "destination-" + index, post_id: post.id, platform: "youtube",
  status: "published", published_at: "2026-12-20T11:00:00Z"
}));
const bulk = summarizeAnalytics(manyPosts, manyDestinations, [{ id: "c1", name: "Launch" }], 7, now);
assert.equal(bulk.metrics.total_destinations, 2500);
assert.equal(bulk.top_campaigns[0].posts, 1250);
assert.equal(bulk.top_campaigns[0].published_destinations, 1250);
assert.match(result.limitations[0], /not audience performance/i);
assert.equal(buildInsights({ postCounts: { in_review: 0 }, deliveryCounts: { failed: 2, review_required: 1, awaiting_approval: 0, published: 0 }, totalDestinations: 3, postsCount: 1 }).length, 2);

let planId = "growth";
global.fetch = async (input) => {
  const url = String(input);
  if (url.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "user-1" }), { status: 200 });
  if (url.includes("/rest/v1/workspace_clients")) return new Response(JSON.stringify(url.includes("id=eq.client-1") ? [{ id: "client-1", workspace_id: "workspace-1", status: "active" }] : []), { status: 200 });
  if (url.includes("/rest/v1/workspace_members")) return new Response(JSON.stringify([{ role: "viewer" }]), { status: 200 });
  if (url.includes("/rest/v1/workspace_subscriptions")) return new Response(JSON.stringify([{ plan_id: planId, status: "active", grace_period_end: null }]), { status: 200 });
  if (url.includes("/rest/v1/marketing_posts")) return new Response(JSON.stringify(posts), { status: 200 });
  if (url.includes("/rest/v1/marketing_publications")) return new Response(JSON.stringify(publications), { status: 200 });
  if (url.includes("/rest/v1/marketing_campaigns")) return new Response(JSON.stringify([{ id: "c1", name: "Launch" }]), { status: 200 });
  throw new Error("Unexpected request: " + url);
};
(async () => {
  const response = await handler({ httpMethod: "GET", headers: { authorization: "Bearer test" }, queryStringParameters: { client_id: "client-1", days: "7" } });
  assert.equal(response.statusCode, 200);
  assert.equal(JSON.parse(response.body).metrics.posts_created, 3);
  planId = "starter";
  const upgrade = await handler({ httpMethod: "GET", headers: { authorization: "Bearer test" }, queryStringParameters: { client_id: "client-1", days: "7" } });
  assert.equal(upgrade.statusCode, 402);
  const upgradeBody = JSON.parse(upgrade.body);
  assert.equal(upgradeBody.code, "PLAN_UPGRADE_REQUIRED");
  assert.equal(upgradeBody.upgrade.recommended_plan.id, "growth");
  const denied = await handler({ httpMethod: "GET", headers: { authorization: "Bearer test" }, queryStringParameters: { client_id: "other-client" } });
  assert.equal(denied.statusCode, 404);
  process.stdout.write("Marketing analytics tests passed.\\n");
})().catch(error => { console.error(error); process.exitCode = 1; });
