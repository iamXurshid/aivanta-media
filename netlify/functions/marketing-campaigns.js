const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const { json, rest, authenticate, audit } = require("./_shared/aivanta");

async function membership(clientId, userId, write = false) {
  const clients = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) + "&select=id,workspace_id,status&limit=1");
  const client = clients?.[0];
  if (!client || client.status !== "active") return null;
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  const role = members?.[0]?.role;
  if (!role || (write && !["owner", "admin", "editor"].includes(role))) return null;
  return { ...client, role };
}

function parseBody(event) {
  try { return event.body ? JSON.parse(event.body) : {}; }
  catch { return null; }
}

function dateValue(value, label) {
  if (value === undefined || value === null || value === "") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw Object.assign(new Error(label + " must be a valid date."), { status: 400 });
  return date.toISOString();
}

function safeCampaign(row, stats = {}) {
  return {
    id: row.id, client_id: row.client_id, name: row.name, objective: row.objective,
    brief: row.brief, start_at: row.start_at, end_at: row.end_at,
    status: row.status, created_at: row.created_at, updated_at: row.updated_at,
    post_count: stats.post_count || 0,
    published_destinations: stats.published_destinations || 0,
    queued_destinations: stats.queued_destinations || 0,
    failed_destinations: stats.failed_destinations || 0
  };
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (!["GET", "POST", "PATCH"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });
  const auth = await authenticate(event);
  if (auth.error) return auth.error;
  const body = parseBody(event);
  if (!body) return json(400, { error: "Request body must be valid JSON." });

  try {
    if (event.httpMethod === "GET") {
      const clientId = String(event.queryStringParameters?.client_id || "");
      if (!clientId || !(await membership(clientId, auth.user.id, false))) return json(404, { error: "Client not found or access denied." });
      const rows = await rest("marketing_campaigns?client_id=eq." + encodeURIComponent(clientId) +
        "&select=id,client_id,name,objective,brief,start_at,end_at,status,created_at,updated_at&order=created_at.desc&limit=100");
      const posts = await rest("marketing_posts?client_id=eq." + encodeURIComponent(clientId) +
        "&select=id,campaign_id&limit=1000");
      const postIds = (posts || []).map(post => post.id);
      const publications = postIds.length
        ? await rest("marketing_publications?client_id=eq." + encodeURIComponent(clientId) +
          "&post_id=in.(" + postIds.map(encodeURIComponent).join(",") + ")&select=post_id,status&limit=2000")
        : [];
      const postCampaign = new Map((posts || []).filter(post => post.campaign_id).map(post => [post.id, post.campaign_id]));
      const stats = Object.create(null);
      for (const post of posts || []) {
        if (!post.campaign_id) continue;
        const item = stats[post.campaign_id] || (stats[post.campaign_id] = {
          post_count: 0, published_destinations: 0, queued_destinations: 0, failed_destinations: 0
        });
        item.post_count += 1;
      }
      for (const publication of publications || []) {
        const campaignId = postCampaign.get(publication.post_id);
        if (!campaignId) continue;
        const item = stats[campaignId];
        if (publication.status === "published") item.published_destinations += 1;
        else if (["queued", "awaiting_approval", "publishing"].includes(publication.status)) item.queued_destinations += 1;
        else if (["failed", "review_required"].includes(publication.status)) item.failed_destinations += 1;
      }
      return json(200, { campaigns: (rows || []).map(row => safeCampaign(row, stats[row.id])) });
    }

    const clientId = String(body.client_id || "");
    if (!clientId || !(await membership(clientId, auth.user.id, true))) return json(404, { error: "Client not found or you do not have editor access." });

    if (event.httpMethod === "POST") {
      const name = String(body.name || "").trim().slice(0, 180);
      if (name.length < 2) return json(400, { error: "Campaign name must contain at least 2 characters." });
      const startAt = dateValue(body.start_at, "Start date");
      const endAt = dateValue(body.end_at, "End date");
      if (startAt && endAt && new Date(endAt) < new Date(startAt)) return json(400, { error: "End date cannot be before start date." });
      const rows = await rest("marketing_campaigns", {
        method: "POST", headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          client_id: clientId, name, objective: String(body.objective || "").trim().slice(0, 500),
          brief: String(body.brief || "").trim().slice(0, 5000),
          start_at: startAt, end_at: endAt, status: "draft", created_by: auth.user.id
        })
      });
      const campaign = rows?.[0];
      if (!campaign) throw new Error("Campaign could not be created.");
      await audit(auth.user.id, "marketing.campaign.created", "marketing_campaign", campaign.id, { client_id: clientId });
      return json(201, { campaign: safeCampaign(campaign), message: "Campaign created." });
    }

    const campaignId = String(body.campaign_id || "");
    if (!campaignId) return json(400, { error: "campaign_id is required." });
    const existing = await rest("marketing_campaigns?id=eq." + encodeURIComponent(campaignId) +
      "&client_id=eq." + encodeURIComponent(clientId) + "&select=id,name,objective,brief,start_at,end_at,status&limit=1");
    if (!existing?.[0]) return json(404, { error: "Campaign not found." });
    const current = existing[0], patch = { updated_at: new Date().toISOString() };
    if (body.name !== undefined) {
      const name = String(body.name || "").trim().slice(0, 180);
      if (name.length < 2) return json(400, { error: "Campaign name must contain at least 2 characters." });
      patch.name = name;
    }
    if (body.objective !== undefined) patch.objective = String(body.objective || "").trim().slice(0, 500);
    if (body.brief !== undefined) patch.brief = String(body.brief || "").trim().slice(0, 5000);
    if (body.start_at !== undefined) patch.start_at = dateValue(body.start_at, "Start date");
    if (body.end_at !== undefined) patch.end_at = dateValue(body.end_at, "End date");
    if (body.status !== undefined) {
      const status = String(body.status);
      if (!["draft", "active", "paused", "completed", "archived"].includes(status)) return json(400, { error: "Unsupported campaign status." });
      const transitions = {
        draft: ["active", "archived"],
        active: ["paused", "completed", "archived"],
        paused: ["active", "completed", "archived"],
        completed: ["archived"],
        archived: []
      };
      if (status !== current.status && !transitions[current.status]?.includes(status)) {
        return json(409, { error: "Campaign cannot move from " + current.status + " to " + status + "." });
      }
      patch.status = status;
    }
    const startAt = patch.start_at === undefined ? current.start_at : patch.start_at;
    const endAt = patch.end_at === undefined ? current.end_at : patch.end_at;
    if (startAt && endAt && new Date(endAt) < new Date(startAt)) return json(400, { error: "End date cannot be before start date." });
    const rows = await rest("marketing_campaigns?id=eq." + encodeURIComponent(campaignId) +
      "&client_id=eq." + encodeURIComponent(clientId), {
        method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(patch)
      });
    const campaign = rows?.[0];
    // Never report success (or write an audit event) when the scoped update matched no row.
    if (!campaign) return json(404, { error: "Campaign not found." });
    await audit(auth.user.id, "marketing.campaign.updated", "marketing_campaign", campaignId, { client_id: clientId });
    return json(200, { campaign: safeCampaign(campaign), message: "Campaign updated." });
  } catch (error) {
    console.error("Marketing campaigns API failed:", error.message);
    return json(error.status && error.status < 500 ? error.status : 500, {
      error: error.status && error.status < 500 ? error.message : "Marketing campaign request failed."
    });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
