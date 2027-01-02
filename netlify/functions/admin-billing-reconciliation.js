"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest } = require("./_shared/aivanta");
const { requireSuperAdmin, writeSuperAdminAudit } = require("./_shared/super-admin-auth");

const PROVIDERS = new Set(["click", "payme", "stripe"]);
const STATUSES = new Set(["pending", "paid", "failed", "expired", "refunded"]);

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : false;
}
function parseBody(event) {
  try { return JSON.parse(event.body || "{}"); } catch { return null; }
}
const { scanPayments } = require("./_shared/payment-reconciliation");

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (!["GET", "POST"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });

  try {
    const auth = await requireSuperAdmin(event);
    if (auth.error) return auth.error;

    if (event.httpMethod === "POST") {
      const body = parseBody(event);
      if (!body || body.action !== "scan") return json(400, { error: "Only the reconciliation scan action is supported." });
      const result = await scanPayments(auth.user.id);
      await writeSuperAdminAudit({ actor_user_id: auth.user.id, actor_email: auth.user.email,
        action: "billing.reconciliation.manual_scan", target_type: "payment_reconciliation", target_id: null,
        outcome: "success", ip_hash: auth.ipHash, user_agent: auth.userAgent, metadata: result || {} });
      return json(200, { ok: true, scan: result, message: "Scan completed. Findings are review tasks only; payment state was not changed." });
    }

    const query = event.queryStringParameters || {};
    const provider = String(query.provider || "").trim().toLowerCase();
    const status = String(query.status || "").trim().toLowerCase();
    const search = String(query.q || "").trim().slice(0, 80);
    const from = validDate(query.from);
    const to = validDate(query.to);
    if ((provider && !PROVIDERS.has(provider)) || (status && !STATUSES.has(status)) ||
        from === false || to === false || (from && to && from > to)) {
      return json(400, { error: "Invalid billing filter." });
    }

    const filters = [
      "select=id,order_code,workspace_id,plan_id,provider,amount_minor,currency,status,provider_transaction_id,created_at,expires_at,paid_at,updated_at,workspaces(name,slug)",
      "order=created_at.desc",
      "limit=100"
    ];
    if (provider) filters.push("provider=eq." + provider);
    if (status) filters.push("status=eq." + status);
    if (from) filters.push("created_at=gte." + encodeURIComponent(from));
    if (to) filters.push("created_at=lte." + encodeURIComponent(to));
    if (search) {
      const safe = search.replace(/[,%()]/g, "");
      if (safe) filters.push("order_code=ilike.*" + encodeURIComponent(safe) + "*");
    }

    const orders = await rest("aivanta_payment_orders?" + filters.join("&"));
    const ids = (orders || []).map(row => row.id).filter(Boolean);
    let transactions = [];
    if (ids.length) {
      transactions = await rest("aivanta_payment_provider_transactions?select=id,payment_order_id,provider,provider_transaction_id,amount_minor,state,provider_created_at,perform_time,cancel_time,reason,updated_at&payment_order_id=in.(" +
        ids.map(id => encodeURIComponent(id)).join(",") + ")&order=created_at.desc");
    }
    const txByOrder = new Map();
    for (const tx of transactions || []) {
      if (!txByOrder.has(tx.payment_order_id)) txByOrder.set(tx.payment_order_id, []);
      txByOrder.get(tx.payment_order_id).push(tx);
    }
    const now = Date.now();
    const rows = (orders || []).map(order => {
      const providerTransactions = txByOrder.get(order.id) || [];
      const prepared = providerTransactions.some(tx => Number(tx.state) === 1);
      const performed = providerTransactions.some(tx => Number(tx.state) === 2);
      const cancelled = providerTransactions.some(tx => Number(tx.state) < 0);
      const expiredPending = order.status === "pending" && Date.parse(order.expires_at) < now && !prepared;
      const inconsistent = (performed && order.status !== "paid") ||
        (order.status === "paid" && !order.provider_transaction_id);
      const attention = Boolean(expiredPending || inconsistent || cancelled);
      return {
        id: order.id, order_code: order.order_code, workspace_id: order.workspace_id,
        workspace_name: order.workspaces?.name || order.workspaces?.slug || "Workspace",
        plan_id: order.plan_id, provider: order.provider, amount_minor: Number(order.amount_minor),
        currency: order.currency, status: order.status, provider_transaction_id: order.provider_transaction_id,
        created_at: order.created_at, expires_at: order.expires_at, paid_at: order.paid_at, updated_at: order.updated_at,
        provider_transactions: providerTransactions.map(tx => ({
          provider: tx.provider, transaction_id: tx.provider_transaction_id, state: Number(tx.state),
          amount_minor: Number(tx.amount_minor), provider_created_at: tx.provider_created_at,
          perform_time: tx.perform_time, cancel_time: tx.cancel_time, reason: tx.reason
        })),
        reconciliation: { needs_attention: attention,
          reason: inconsistent ? "Provider transaction and order state disagree." :
            expiredPending ? "Pending order has expired without a prepared provider transaction." :
            cancelled ? "Provider transaction was cancelled; confirm whether funds were captured." : null }
      };
    });

    const incidents = await rest("aivanta_payment_reconciliation_incidents?select=id,payment_order_id,workspace_id,provider,order_code,issue_code,severity,status,summary,evidence,first_seen_at,last_seen_at,resolved_at,resolution_note&order=last_seen_at.desc&limit=100");
    const openIncidents = (incidents || []).filter(row => row.status !== "resolved");
    return json(200, {
      ok: true, generated_at: new Date().toISOString(), count: rows.length, truncated: rows.length === 100,
      summary: {
        pending: rows.filter(row => row.status === "pending").length,
        paid: rows.filter(row => row.status === "paid").length,
        failed: rows.filter(row => row.status === "failed").length,
        expired: rows.filter(row => row.status === "expired").length,
        needs_attention: openIncidents.length
      },
      incidents: incidents || [],
      orders: rows
    });
  } catch (error) {
    console.error("AIVANTA billing reconciliation failed:", error.message);
    return json(503, { error: "Billing reconciliation is temporarily unavailable." });
  }
};

exports.handler = withRuntimeGuard(exports.handler);
