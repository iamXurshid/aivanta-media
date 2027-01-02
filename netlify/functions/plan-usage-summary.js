const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const { json, rest, authenticate } = require("./_shared/aivanta");
const { PLANS } = require("./_shared/billing-plans");

// Read every page or fail closed; never display a silently truncated usage total.
async function fetchAllRows(path, order, pageSize = 500, maxPages = 100, fetchRows = rest) {
  const rows = [];
  const separator = path.includes("?") ? "&" : "?";
  for (let page = 0; page < maxPages; page++) {
    const query = path + separator + "order=" + encodeURIComponent(order) +
      "&limit=" + pageSize + "&offset=" + (page * pageSize);
    const batch = await fetchRows(query);
    if (!Array.isArray(batch)) throw new Error("Usage query returned an invalid page.");
    rows.push(...batch);
    if (batch.length < pageSize) return rows;
  }
  throw new Error("Usage query exceeded the safe pagination ceiling; refusing to show partial totals.");
}

// Free has no billing period, so its monthly allowance follows the calendar month.
function usagePeriodStart(subscription, now = new Date()) {
  if (subscription.plan_id !== "free") return subscription.current_period_start;
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  return Date.parse(subscription.current_period_start) > Date.parse(month) ? subscription.current_period_start : month;
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authenticate(event);
    if (auth.error) return auth.error;
    const memberships = await fetchAllRows("workspace_members?user_id=eq." +
      encodeURIComponent(auth.user.id) + "&select=workspace_id,role", "workspace_id.asc", 100, 20);
    if (!memberships?.length) return json(200, { workspaces: [] });

    const workspaces = await Promise.all(memberships.map(async membership => {
      const id = membership.workspace_id;
      const [workspaceRows, subscriptionRows] = await Promise.all([
        rest("workspaces?id=eq." + encodeURIComponent(id) + "&select=id,name&limit=1"),
        rest("workspace_subscriptions?workspace_id=eq." + encodeURIComponent(id) +
          "&select=plan_id,status,current_period_start,current_period_end,cancel_at_period_end,cancellation_requested_at,past_due_since,grace_period_end&limit=1")
      ]);
      const workspace = workspaceRows?.[0];
      const subscription = subscriptionRows?.[0];
      if (!workspace || !subscription) return null;

      const plan = PLANS[subscription.plan_id] || null;
      const [events, brands] = await Promise.all([
        fetchAllRows("workspace_usage_events?workspace_id=eq." + encodeURIComponent(id) +
          "&created_at=gte." + encodeURIComponent(usagePeriodStart(subscription)) +
          "&select=id,metric,units", "id.asc", 500, 100),
        fetchAllRows("workspace_clients?workspace_id=eq." + encodeURIComponent(id) + "&select=id", "id.asc", 100, 100)
      ]);
      const used = { monthly_videos: 0, monthly_images: 0, monthly_stories: 0, monthly_ai_requests: 0 };
      for (const row of events || []) {
        if (Object.prototype.hasOwnProperty.call(used, row.metric)) used[row.metric] += Number(row.units) || 0;
      }
      used.brands = (brands || []).length;
      const limits = plan?.limits || { monthly_videos: null, monthly_images: null, monthly_stories: null, monthly_ai_requests: null, brands: null };
      const effectiveStatus = subscription.plan_id === "free" ? "active" : subscription.status === "active" &&
        Date.parse(subscription.current_period_end) <= Date.now()
        ? (subscription.cancel_at_period_end ? "cancelled" : "past_due") : subscription.status;
      return {
        id, name: workspace.name || "Workspace", role: membership.role,
        plan_id: subscription.plan_id, status: effectiveStatus,
        current_period_start: subscription.plan_id === "free" ? null : subscription.current_period_start,
        current_period_end: subscription.plan_id === "free" ? null : subscription.current_period_end,
        cancel_at_period_end: subscription.plan_id === "free" ? false : subscription.cancel_at_period_end,
        cancellation_requested_at: subscription.cancellation_requested_at,
        past_due_since: subscription.past_due_since,
        grace_period_end: subscription.grace_period_end,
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

// Export the pure paging helper for deterministic tests; the request handler remains guarded.
exports.__test = { fetchAllRows, usagePeriodStart };

// Runtime context guard: blocks Supabase access unless runtime and project match.
exports.handler = withRuntimeGuard(exports.handler);
