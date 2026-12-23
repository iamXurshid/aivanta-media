"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authenticate, audit } = require("./_shared/aivanta");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (!["GET", "POST"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });
  try {
    const auth = await authenticate(event);
    if (auth.error) return auth.error;
    let body = {};
    if (event.httpMethod === "POST") {
      try { body = JSON.parse(event.body || "{}"); }
      catch { return json(400, { error: "Request body must be valid JSON." }); }
    }
    const workspaceId = String(event.httpMethod === "GET"
      ? event.queryStringParameters?.workspace_id || ""
      : body.workspace_id || "").trim();
    if (!UUID.test(workspaceId)) return json(400, { error: "A valid workspace_id is required." });

    const memberships = await rest("workspace_members?workspace_id=eq." +
      encodeURIComponent(workspaceId) + "&user_id=eq." + encodeURIComponent(auth.user.id) +
      "&select=role&limit=1");
    const role = memberships?.[0]?.role;
    if (!["owner", "admin"].includes(role)) return json(403, { error: "Workspace owner or admin access is required." });

    if (event.httpMethod === "GET") {
      const [rows, notifications] = await Promise.all([
        rest("workspace_subscriptions?workspace_id=eq." + encodeURIComponent(workspaceId) +
          "&select=workspace_id,plan_id,status,current_period_start,current_period_end,cancel_at_period_end,cancellation_requested_at,cancellation_reason,past_due_since,grace_period_end&limit=1"),
        rest("workspace_billing_notifications?workspace_id=eq." + encodeURIComponent(workspaceId) +
          "&select=id,notification_type,period_end,payload,created_at&order=created_at.desc&limit=20")
      ]);
      if (!rows?.[0]) return json(404, { error: "Workspace subscription was not found." });
      const sub = rows[0];
      const effectiveStatus = sub.status === "active" && Date.parse(sub.current_period_end) <= Date.now()
        ? (sub.cancel_at_period_end ? "cancelled" : "past_due") : sub.status;
      const graceEnd = sub.grace_period_end || (effectiveStatus === "past_due"
        ? new Date(Date.parse(sub.current_period_end) + 3 * 24 * 60 * 60 * 1000).toISOString() : null);
      return json(200, { subscription: { ...sub, status: effectiveStatus, grace_period_end: graceEnd }, notifications: notifications || [] });
    }

    const action = String(body.action || "");
    const reason = String(body.reason || "").trim();
    if (reason.length > 500) return json(400, { error: "Cancellation reason must be 500 characters or fewer." });
    const rpc = action === "cancel"
      ? ["aivanta_request_subscription_cancellation", {
          p_workspace_id: workspaceId, p_actor_user_id: auth.user.id, p_reason: reason || null
        }]
      : action === "reinstate"
        ? ["aivanta_reinstate_subscription", {
            p_workspace_id: workspaceId, p_actor_user_id: auth.user.id
          }]
        : null;
    if (!rpc) return json(400, { error: "Unsupported subscription action." });
    const result = await rest("rpc/" + rpc[0], {
      method: "POST", body: JSON.stringify(rpc[1])
    });
    const outcome = Array.isArray(result) ? result[0] : result;
    if (!outcome?.ok) {
      const reasonCode = outcome?.reason || "subscription_action_failed";
      const status = reasonCode === "not_authorized" ? 403 :
        reasonCode === "subscription_not_found" ? 404 :
        reasonCode === "subscription_not_active" || reasonCode === "renewal_required" ? 409 : 422;
      return json(status, { error: reasonCode, code: reasonCode });
    }
    await audit(auth.user.id, action === "cancel" ? "billing.subscription.cancellation_scheduled" :
      "billing.subscription.cancellation_reversed", "workspace_subscription", workspaceId, {
        reason: action === "cancel" ? reason || null : undefined,
        period_end: outcome.period_end || outcome.access_until || null
      });
    return json(200, { ok: true, ...outcome });
  } catch (error) {
    console.error("AIVANTA subscription management failed:", error.message);
    return json(503, { error: "Subscription management is temporarily unavailable." });
  }
};
exports.handler = withRuntimeGuard(exports.handler);
