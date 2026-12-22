"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize, audit } = require("./_shared/aivanta");

const PLAN_IDS = new Set(["starter", "growth", "business"]);

function parseBody(event) {
  try { return JSON.parse(event.body || "{}"); }
  catch { return null; }
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });

  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;

    const body = parseBody(event);
    if (!body) return json(400, { error: "Request body must be valid JSON." });
    if (body.action !== "activate") return json(400, { error: "Unsupported subscription action." });

    const workspaceId = String(body.workspace_id || "").trim();
    const planId = String(body.plan_id || "").trim().toLowerCase();
    const paymentReference = String(body.payment_reference || "").trim();
    const periodEnd = new Date(body.period_end);
    if (!/^[0-9a-f-]{36}$/i.test(workspaceId) || !PLAN_IDS.has(planId) ||
        paymentReference.length < 8 || paymentReference.length > 180 ||
        !Number.isFinite(periodEnd.getTime()) || periodEnd <= new Date() ||
        periodEnd > new Date(Date.now() + 366 * 24 * 60 * 60 * 1000)) {
      return json(400, { error: "Valid workspace, paid plan, verified payment reference and period end (within 366 days) are required." });
    }

    const result = await rest("rpc/aivanta_admin_activate_subscription", {
      method: "POST",
      body: JSON.stringify({
        p_workspace_id: workspaceId,
        p_plan_id: planId,
        p_payment_reference: paymentReference,
        p_period_end: periodEnd.toISOString(),
        p_actor_user_id: auth.user.id
      })
    });
    const activation = Array.isArray(result) ? result[0] : result;
    if (!activation || activation.ok !== true) {
      const reason = activation?.reason || "activation_failed";
      const status = reason === "duplicate_payment_reference" ? 409 :
        reason === "subscription_not_found" ? 404 : 422;
      return json(status, { error: reason === "duplicate_payment_reference"
        ? "This payment reference has already been used for this workspace."
        : reason === "subscription_not_found"
          ? "Workspace subscription record was not found."
          : "Subscription activation was rejected.", code: reason });
    }

    await audit(auth.user.id, "billing.subscription.manually_activated",
      "workspace_subscription", workspaceId, {
        event_id: activation.event_id,
        plan_id: planId,
        payment_reference: paymentReference,
        period_end: periodEnd.toISOString()
      });

    return json(200, { ok: true, activation,
      message: "Subscription activated from administrator-confirmed payment evidence." });
  } catch (error) {
    console.error("AIVANTA subscription activation failed:", error.message);
    return json(503, { error: "Subscription activation is temporarily unavailable." });
  }
};

exports.handler = withRuntimeGuard(exports.handler);
