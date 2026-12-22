const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const { json, rest, authenticate } = require("./_shared/aivanta");
const { PLANS } = require("./_shared/billing-plans");

async function fetchAllRows(path, pageSize = 1000, maxPages = 100) {
  const rows = [];
  for (let page = 0; page < maxPages; page++) {
    const batch = await rest(path + "&limit=" + pageSize + "&offset=" + (page * pageSize));
    if (!Array.isArray(batch)) throw new Error("Usage query returned an invalid page.");
    rows.push(...batch);
    if (batch.length < pageSize) return rows;
  }
  throw new Error("Usage query exceeded the safe pagination ceiling; refusing to show partial totals.");
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authenticate(event);
    if (auth.error) return auth.error;
    const memberships = await fetchAllRows("workspace_members?user_id=eq." +
      encodeURIComponent(auth.user.id) + "&select=workspace_id,role", 500, 20);
    if (!memberships.length) return json(200, { workspaces: [] });

    const workspaces = await Promise.all(memberships.map(async membership => {
      const id = membership.workspace_id;
      const [workspaceRows, subscriptionRows] = await Promise.all([
        rest("workspaces?id=eq." + encodeURIComponent(id) + "&select=id,name&limit=1"),
        rest("workspace_subscriptions?workspace_id=eq." + encodeURIComponent(id) +
          "&select=plan_id,status,current_period_start,current_period_end&limit=1")
      ]);
      const workspace = workspaceRows?.[0];
      const subscription = subscriptionRows?.[0];
      if (!workspace || !subscription) return null;

      const plan = PLANS[subscription.plan_id] || null;
      const [events, brands] = await Promise.all([
        fetchAllRows("workspace_usage_events?workspace_id=eq." + encodeURIComponent(id) +
          "&created_at=gte." + encodeURIComponent(subscription.current_period_start) +
          "&select=metric,units", 1000, 100),
        fetchAllRows("workspace_clients?workspace_id=eq." + encodeURIComponent(id) + "&select=id", 1000, 100)
      ]);
      const used = { monthly_videos: 0, monthly_images: 0, monthly_stories: 0, monthly_ai_requests: 0 };
      for (const row of events) {
        if (Object.prototype.hasOwnProperty.call(used, row.metric)) used[row.metric] += Number(row.units) || 0;
      }
      used.brands = brands.length;
      const limits = plan?.limits || { monthly_videos: null, monthly_images: null, monthly_stories: null, monthly_ai_requests: null, brands: null };
      return {
        id, name: workspace.name || "Workspace", role: membership.role,
        plan_id: subscription.plan_id, status: subscription.status,
        current_period_start: subscription.current_period_start,
        current_period_end: subscription.current_period_end,
        unlimited: subscription.plan_id === "internal" && subscription.status === "grandfathered",
        limits, used
      };
    }));
    return json(200, { workspaces: workspaces.filter(Boolean) });
  } catch (error) {
    console.error("AIVANTA plan usage summary failed:", error.message);
    return json(503, { error: "Plan usage is temporarily unavailable." });
  }
};

// Runtime context guard: blocks Supabase access unless runtime and project match.
exports.handler = withRuntimeGuard(exports.handler);
