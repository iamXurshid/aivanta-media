"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize, audit } = require("./_shared/aivanta");

const PROVIDERS = new Set(["click", "payme", "stripe"]);
const STATUSES = new Set(["pending", "paid", "failed", "expired", "refunded"]);
const MAX_SCAN_ORDERS = 500;
const EXPIRY_GRACE_MS = 15 * 60 * 1000;

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : false;
}
function parseBody(event) {
  try { return JSON.parse(event.body || "{}"); } catch { return null; }
}
function issue(order, issueCode, severity, summary, evidence) {
  return {
    payment_order_id: order.id,
    workspace_id: order.workspace_id,
    provider: order.provider,
    order_code: order.order_code,
    issue_code: issueCode,
    severity,
    status: "open",
    summary,
    evidence,
    last_seen_at: new Date().toISOString()
  };
}

async function scanPayments(actorId) {
  const orders = await rest("aivanta_payment_orders?select=id,order_code,workspace_id,plan_id,provider,amount_minor,currency,status,provider_transaction_id,created_at,expires_at,paid_at&order=created_at.desc&limit=" + MAX_SCAN_ORDERS);
  const ids = (orders || []).map(row => row.id).filter(Boolean);
  if (!ids.length) {
    await audit(actorId, "billing.reconciliation.scan_completed", "payment_reconciliation", null,
      { scanned_orders: 0, findings: 0 });
    return { scanned_orders: 0, findings: 0, created_or_updated: 0, by_issue: {} };
  }

  const idFilter = ids.map(id => encodeURIComponent(id)).join(",");
  const [transactions, billingEvents] = await Promise.all([
    rest("aivanta_payment_provider_transactions?select=id,payment_order_id,provider,provider_transaction_id,amount_minor,state,provider_created_at,perform_time,cancel_time,reason&payment_order_id=in.(" + idFilter + ")&order=created_at.desc&limit=2000"),
    rest("aivanta_billing_events?select=id,payment_order_id,provider,provider_transaction_id,amount_minor,currency&payment_order_id=in.(" + idFilter + ")&limit=1000")
  ]);

  const txByOrder = new Map();
  for (const tx of transactions || []) {
    if (!txByOrder.has(tx.payment_order_id)) txByOrder.set(tx.payment_order_id, []);
    txByOrder.get(tx.payment_order_id).push(tx);
  }
  const eventByOrder = new Map((billingEvents || []).map(event => [event.payment_order_id, event]));
  const now = Date.now();
  const findings = [];

  for (const order of orders || []) {
    const txs = txByOrder.get(order.id) || [];
    const performed = txs.filter(tx => Number(tx.state) === 2);
    const prepared = txs.filter(tx => Number(tx.state) === 1);
    const cancelled = txs.filter(tx => Number(tx.state) < 0);
    const mismatch = txs.find(tx => tx.provider !== order.provider ||
      Number(tx.amount_minor) !== Number(order.amount_minor));

    if (order.status === "paid" && (!order.provider_transaction_id || !order.paid_at)) {
      findings.push(issue(order, "paid_missing_reference", "critical",
        "Paid order is missing its provider transaction reference or paid timestamp.",
        { provider_transaction_id: order.provider_transaction_id || null, paid_at: order.paid_at || null }));
    }
    if (order.status === "paid" && !eventByOrder.has(order.id)) {
      findings.push(issue(order, "paid_missing_billing_event", "critical",
        "Paid order has no corresponding immutable billing event.",
        { provider_transaction_id: order.provider_transaction_id || null, provider: order.provider }));
    }
    if (order.status === "pending" && Date.parse(order.expires_at) < now - EXPIRY_GRACE_MS &&
        prepared.length === 0 && performed.length === 0) {
      findings.push(issue(order, "pending_expired_unprepared", "warning",
        "Pending invoice expired beyond the grace period without a prepared provider transaction.",
        { expires_at: order.expires_at, grace_minutes: 15 }));
    }
    if (performed.length && order.status !== "paid") {
      findings.push(issue(order, "provider_performed_unpaid", "critical",
        "Provider reports a performed transaction but the AIVANTA order is not paid.",
        { provider_transactions: performed.map(tx => ({ id: tx.provider_transaction_id, amount_minor: Number(tx.amount_minor), state: Number(tx.state) })) }));
    }
    if (mismatch) {
      findings.push(issue(order, "provider_amount_mismatch", "critical",
        "Provider transaction provider or amount differs from the immutable payment order.",
        { order_provider: order.provider, order_amount_minor: Number(order.amount_minor),
          transaction_provider: mismatch.provider, transaction_amount_minor: Number(mismatch.amount_minor),
          transaction_id: mismatch.provider_transaction_id }));
    }
    if (order.status === "paid" && cancelled.length) {
      findings.push(issue(order, "cancelled_paid_order", "critical",
        "A paid order also has a cancelled provider transaction; confirm the provider's final funds state.",
        { provider_transactions: cancelled.map(tx => ({ id: tx.provider_transaction_id, reason: tx.reason, state: Number(tx.state) })) }));
    }
  }

  let saved = [];
  if (findings.length) {
    saved = await rest("aivanta_payment_reconciliation_incidents?on_conflict=payment_order_id,issue_code", {
      method: "POST",
      body: JSON.stringify(findings),
      prefer: "resolution=merge-duplicates,return=representation"
    });
  }
  const byIssue = {};
  for (const finding of findings) byIssue[finding.issue_code] = (byIssue[finding.issue_code] || 0) + 1;
  await audit(actorId, "billing.reconciliation.scan_completed", "payment_reconciliation", null,
    { scanned_orders: orders.length, findings: findings.length, created_or_updated: Array.isArray(saved) ? saved.length : 0, by_issue: byIssue });
  return {
    scanned_orders: orders.length,
    truncated: orders.length === MAX_SCAN_ORDERS,
    findings: findings.length,
    created_or_updated: Array.isArray(saved) ? saved.length : 0,
    by_issue: byIssue
  };
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (!["GET", "POST"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });

  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;

    if (event.httpMethod === "POST") {
      const body = parseBody(event);
      if (!body || body.action !== "scan") return json(400, { error: "Only the reconciliation scan action is supported." });
      const result = await scanPayments(auth.user.id);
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
