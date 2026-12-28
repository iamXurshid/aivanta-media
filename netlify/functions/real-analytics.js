"use strict";
const { json, rest, authenticate } = require("./_shared/aivanta");
const { checkRateLimit } = require("./_shared/rate-limiter");
const { computeWorkspaceAnalytics } = require("./_shared/real-analytics-engine");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  const ipLimit = checkRateLimit({ endpoint: "real-analytics", event, limit: 60, windowMs: 60_000 });
  if (!ipLimit.allowed) return ipLimit.response;
  try {

  const auth = await authenticate(event);
  if (auth.error) return auth.error;

    const workspaceId = String(event.queryStringParameters?.workspace_id || "").trim();
    if (!workspaceId) return json(400, { error: "workspace_id is required." });

    const mem = await rest(`workspace_members?workspace_id=eq.${encodeURIComponent(workspaceId)}&user_id=eq.${encodeURIComponent(auth.user.id)}&select=workspace_id&limit=1`);
    if (!mem?.length) return json(403, { error: "Workspace access denied." });

    const [publications, communityItems, videoJobs] = await Promise.all([
      rest(`marketing_publications?workspace_id=eq.${encodeURIComponent(workspaceId)}&select=id,platform,status,campaign_id,created_at&limit=200`).catch(() => []),
      rest(`community_inbox_items?workspace_id=eq.${encodeURIComponent(workspaceId)}&select=id,platform,sentiment,escalated,approval_status,created_at&limit=200`).catch(() => []),
      rest(`video_render_jobs?workspace_id=eq.${encodeURIComponent(workspaceId)}&select=id,status,actual_cost_usd,created_at&limit=100`).catch(() => [])
    ]);

    const analytics = computeWorkspaceAnalytics({
      publications: publications || [],
      communityItems: communityItems || [],
      videoRenderJobs: videoJobs || [],
      platformSnapshots: []
    });

    return json(200, { ok: true, workspace_id: workspaceId, analytics });
  } catch (err) {
    return json(err.status || err.guard?.status || 500, { error: err.message || "Analytics computation failed." });
  }
};
