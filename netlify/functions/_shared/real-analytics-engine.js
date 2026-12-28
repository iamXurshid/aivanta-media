"use strict";

function metric(value, provenance, note = null) {
  return { value: value === undefined ? null : value, provenance, note };
}

function pctChange(current, previous) {
  if (current === null || previous === null || previous === 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(2));
}

function computeWorkspaceAnalytics({
  publications = [],
  previousPublications = [],
  platformSnapshots = [],
  communityItems = [],
  videoRenderJobs = []
} = {}) {
  const hasRealApiSnapshots = Array.isArray(platformSnapshots) && platformSnapshots.length > 0;

  const sumField = (rows, field) => {
    const vals = rows.map((r) => r?.[field]).filter((v) => typeof v === "number" && Number.isFinite(v));
    if (!vals.length) return null;
    return vals.reduce((a, b) => a + b, 0);
  };

  const reachVal = hasRealApiSnapshots ? sumField(platformSnapshots, "reach") : null;
  const impressionsVal = hasRealApiSnapshots ? sumField(platformSnapshots, "impressions") : null;
  const viewsVal = hasRealApiSnapshots ? sumField(platformSnapshots, "views") : null;
  const followersVal = hasRealApiSnapshots ? sumField(platformSnapshots, "followers") : null;
  const likesVal = hasRealApiSnapshots ? sumField(platformSnapshots, "likes") : 0;
  const commentsVal = hasRealApiSnapshots ? sumField(platformSnapshots, "comments") : communityItems.length;
  const sharesVal = hasRealApiSnapshots ? sumField(platformSnapshots, "shares") : 0;

  const totalInteractions = hasRealApiSnapshots ? (likesVal || 0) + (commentsVal || 0) + (sharesVal || 0) : null;
  const engagementRate = (hasRealApiSnapshots && impressionsVal && impressionsVal > 0)
    ? Number(((totalInteractions / impressionsVal) * 100).toFixed(2))
    : null;

  const publishedCount = publications.filter((p) => p.status === "published" || p.status === "succeeded").length;
  const failedPubCount = publications.filter((p) => p.status === "failed").length;
  const prevPublishedCount = previousPublications.filter((p) => p.status === "published" || p.status === "succeeded").length;
  const completedRenders = videoRenderJobs.filter((j) => j.status === "completed").length;

  const byPlatform = {};
  for (const pub of publications) {
    const plat = pub.platform || "unknown";
    if (!byPlatform[plat]) byPlatform[plat] = { platform: plat, total: 0, published: 0, failed: 0 };
    byPlatform[plat].total += 1;
    if (pub.status === "published" || pub.status === "succeeded") byPlatform[plat].published += 1;
    if (pub.status === "failed") byPlatform[plat].failed += 1;
  }

  const byCampaign = {};
  for (const pub of publications) {
    const cid = pub.campaign_id || "unassigned";
    if (!byCampaign[cid]) byCampaign[cid] = { campaign_id: cid, posts: 0, published: 0, failed: 0 };
    byCampaign[cid].posts += 1;
    if (pub.status === "published" || pub.status === "succeeded") byCampaign[cid].published += 1;
    if (pub.status === "failed") byCampaign[cid].failed += 1;
  }

  const recommendations = [];
  if (!hasRealApiSnapshots) {
    recommendations.push({
      priority: "high",
      code: "CONNECT_OFFICIAL_ANALYTICS_API",
      message: "Connect authorized Meta/YouTube/TikTok/LinkedIn OAuth accounts to unlock real reach, impressions, views, and follower metrics."
    });
  }
  if (failedPubCount > 0) {
    recommendations.push({
      priority: "high",
      code: "RESOLVE_FAILED_PUBLICATIONS",
      message: `${failedPubCount} publication(s) failed in this period. Inspect OAuth token health and media format validation before retrying.`
    });
  }
  const escalatedComments = communityItems.filter((c) => c.escalated && c.approval_status === "pending").length;
  if (escalatedComments > 0) {
    recommendations.push({
      priority: "high",
      code: "RESPOND_TO_ESCALATED_COMMENTS",
      message: `${escalatedComments} escalated customer comment(s) await human approval in the Unified Inbox.`
    });
  }
  if (publishedCount === 0) {
    recommendations.push({
      priority: "medium",
      code: "SCHEDULE_FIRST_CAMPAIGN",
      message: "No published posts recorded in this period. Use the Autonomous AI Marketing Agent to generate and schedule your first campaign."
    });
  }

  return {
    summary: {
      reach: reachVal !== null ? metric(reachVal, "real_api") : metric(null, "unavailable", "No authorized platform analytics snapshot available."),
      impressions: impressionsVal !== null ? metric(impressionsVal, "real_api") : metric(null, "unavailable", "No authorized platform analytics snapshot available."),
      views: viewsVal !== null ? metric(viewsVal, "real_api") : metric(null, "unavailable", "No authorized platform analytics snapshot available."),
      followers: followersVal !== null ? metric(followersVal, "real_api") : metric(null, "unavailable", "No authorized platform analytics snapshot available."),
      engagement_rate_pct: engagementRate !== null ? metric(engagementRate, "real_api") : metric(null, "unavailable", "Requires real impressions and engagement counts from platform APIs."),
      published_posts: metric(publishedCount, "db_measured"),
      failed_posts: metric(failedPubCount, "db_measured"),
      community_messages: metric(communityItems.length, "db_measured"),
      completed_video_renders: metric(completedRenders, "db_measured")
    },
    historical_comparison: {
      published_posts_delta_pct: metric(
        pctChange(publishedCount, prevPublishedCount),
        prevPublishedCount > 0 ? "db_measured" : "unavailable",
        prevPublishedCount > 0 ? null : "No prior-period published posts to compare."
      )
    },
    content_performance: Object.values(byPlatform),
    campaign_performance: Object.values(byCampaign),
    ai_recommendations: recommendations
  };
}

module.exports = { computeWorkspaceAnalytics };
