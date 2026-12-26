const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const { json, rest, authenticate } = require("./_shared/aivanta");
const { requireFeatureAccess } = require("./_shared/usage-limits");

const ALLOWED_DAYS = new Set([7, 30, 90]);
const POST_STATES = ["draft", "in_review", "approved", "scheduled", "publishing", "published", "rejected", "archived"];
const DELIVERY_STATES = ["queued", "awaiting_approval", "publishing", "published", "failed", "review_required", "cancelled"];

function summarizeAnalytics(posts, publications, campaigns, days, now = new Date()) {
  const postCounts = Object.fromEntries(POST_STATES.map(status => [status, 0]));
  const deliveryCounts = Object.fromEntries(DELIVERY_STATES.map(status => [status, 0]));
  const platformMap = new Map();
  const typeMap = new Map();
  const campaignMap = new Map();
  const dailyMap = new Map();
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  for (let i = 0; i < days; i++) {
    const day = new Date(start);
    day.setUTCDate(start.getUTCDate() + i);
    dailyMap.set(day.toISOString().slice(0, 10), { date: day.toISOString().slice(0, 10), posts_created: 0, destinations_published: 0 });
  }

  const campaignNames = new Map((campaigns || []).map(item => [item.id, item.name]));
  const postIds = new Set((posts || []).map(post => post.id));
  for (const post of posts || []) {
    if (postCounts[post.status] !== undefined) postCounts[post.status]++;
    typeMap.set(post.content_type || "post", (typeMap.get(post.content_type || "post") || 0) + 1);
    const day = String(post.created_at || "").slice(0, 10);
    if (dailyMap.has(day)) dailyMap.get(day).posts_created++;
    if (post.campaign_id) {
      const row = campaignMap.get(post.campaign_id) || { id: post.campaign_id, name: campaignNames.get(post.campaign_id) || "Campaign", posts: 0, published_destinations: 0, total_destinations: 0 };
      row.posts++;
      campaignMap.set(post.campaign_id, row);
    }
  }

  for (const publication of publications || []) {
    if (deliveryCounts[publication.status] !== undefined) deliveryCounts[publication.status]++;
    const platform = publication.platform || "unknown";
    const platformRow = platformMap.get(platform) || { platform, total: 0, published: 0, queued: 0, failed: 0, needs_review: 0 };
    platformRow.total++;
    if (publication.status === "published") platformRow.published++;
    if (["queued", "awaiting_approval"].includes(publication.status)) platformRow.queued++;
    if (publication.status === "failed") platformRow.failed++;
    if (publication.status === "review_required") platformRow.needs_review++;
    platformMap.set(platform, platformRow);

    const postId = publication.post_id;
    const post = (posts || []).find(item => item.id === postId);
    if (post?.campaign_id) {
      const row = campaignMap.get(post.campaign_id);
      if (row) {
        row.total_destinations++;
        if (publication.status === "published") row.published_destinations++;
      }
    }
    const publishedDay = String(publication.published_at || "").slice(0, 10);
    if (publication.status === "published" && dailyMap.has(publishedDay)) dailyMap.get(publishedDay).destinations_published++;
  }

  const totalDestinations = (publications || []).length;
  const published = deliveryCounts.published;
  const completedOrFailed = published + deliveryCounts.failed;
  return {
    period_days: days,
    generated_at: now.toISOString(),
    data_scope: "marketing_os_delivery_records",
    metrics: {
      posts_created: (posts || []).length,
      posts_published: postCounts.published,
      drafts: postCounts.draft,
      awaiting_approval: postCounts.in_review,
      total_destinations: totalDestinations,
      destinations_published: published,
      destinations_queued: deliveryCounts.queued + deliveryCounts.awaiting_approval,
      destinations_failed: deliveryCounts.failed,
      destinations_needing_review: deliveryCounts.review_required,
      destinations_cancelled: deliveryCounts.cancelled,
      delivery_completion_rate: totalDestinations ? Math.round(published / totalDestinations * 1000) / 10 : 0,
      failure_rate_of_resolved: completedOrFailed ? Math.round(deliveryCounts.failed / completedOrFailed * 1000) / 10 : 0
    },
    post_status: postCounts,
    delivery_status: deliveryCounts,
    by_platform: [...platformMap.values()].sort((a, b) => b.total - a.total),
    by_content_type: [...typeMap.entries()].map(([content_type, count]) => ({ content_type, count })).sort((a, b) => b.count - a.count),
    by_day: [...dailyMap.values()],
    top_campaigns: [...campaignMap.values()].sort((a, b) => b.published_destinations - a.published_destinations || b.posts - a.posts).slice(0, 5),
    insights: buildInsights({ postCounts, deliveryCounts, totalDestinations, postsCount: (posts || []).length }),
    limitations: [
      "These are publishing workflow and delivery metrics, not audience performance metrics.",
      "Reach, impressions, views, clicks, watch time and conversions are not included unless a platform analytics integration is added.",
      "The dashboard reads up to 1,000 posts and 1,000 publication destinations for the selected period."
    ],
    truncated: (posts || []).length >= 1000 || (publications || []).length >= 1000
  };
}

function buildInsights({ postCounts, deliveryCounts, totalDestinations, postsCount }) {
  const insights = [];
  if (!postsCount) insights.push({ type: "info", title: "No content in this period", detail: "Create a post or campaign to start building a delivery history." });
  if (deliveryCounts.failed) insights.push({ type: "warning", title: "Failed deliveries need attention", detail: deliveryCounts.failed + " destination(s) failed. Review the error details before retrying." });
  if (deliveryCounts.review_required) insights.push({ type: "warning", title: "Manual reconciliation required", detail: deliveryCounts.review_required + " destination(s) have an uncertain provider outcome. Verify the destination before retrying." });
  if (deliveryCounts.awaiting_approval || postCounts.in_review) insights.push({ type: "info", title: "Approvals are pending", detail: (deliveryCounts.awaiting_approval + postCounts.in_review) + " item(s) are waiting for approval." });
  if (totalDestinations && deliveryCounts.published === totalDestinations) insights.push({ type: "success", title: "All destinations published", detail: "Every destination in this period is marked as published." });
  if (!insights.length) insights.push({ type: "success", title: "No delivery issues detected", detail: "No failed or review-required destinations are recorded for this period." });
  return insights.slice(0, 5);
}

async function membership(clientId, userId) {
  const clients = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) + "&select=id,workspace_id,status&limit=1");
  const client = clients?.[0];
  if (!client || client.status !== "active") return false;
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) + "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  return members?.[0]?.role ? client : null;
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  const auth = await authenticate(event);
  if (auth.error) return auth.error;
  const clientId = String(event.queryStringParameters?.client_id || "");
  if (!clientId) return json(400, { error: "client_id is required." });
  const requestedDays = Number(event.queryStringParameters?.days || 30);
  const days = ALLOWED_DAYS.has(requestedDays) ? requestedDays : 30;

  try {
    const access = await membership(clientId, auth.user.id);
    if (!access) return json(404, { error: "Client not found or access denied." });
    await requireFeatureAccess(access.workspace_id, "marketing_analytics");
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const filter = "&client_id=eq." + encodeURIComponent(clientId) + "&created_at=gte." + encodeURIComponent(since) + "&order=created_at.desc&limit=1000";
    // Include destinations created during the period OR published during the period.
    // A post may have been scheduled long ago and only become published now.
    const publicationFilter = "&client_id=eq." + encodeURIComponent(clientId) +
      "&or=(created_at.gte." + encodeURIComponent(since) + ",published_at.gte." + encodeURIComponent(since) + ")" +
      "&order=created_at.desc&limit=1000";
    const [posts, publications, campaigns] = await Promise.all([
      rest("marketing_posts?select=id,campaign_id,title,content_type,status,created_at" + filter),
      rest("marketing_publications?select=id,post_id,platform,status,created_at,published_at" + publicationFilter),
      rest("marketing_campaigns?client_id=eq." + encodeURIComponent(clientId) + "&select=id,name&limit=1000")
    ]);
    return json(200, summarizeAnalytics(posts || [], publications || [], campaigns || [], days));
  } catch (error) {
    console.error("Marketing analytics failed:", error.message);
    return json(error.status && error.status < 500 ? error.status : 500, {
      error: error.status && error.status < 500 ? error.message : "Marketing analytics could not be loaded.",
      code: error.code || undefined, upgrade: error.upgrade || undefined
    });
  }
};

exports.summarizeAnalytics = summarizeAnalytics;
exports.buildInsights = buildInsights;

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
