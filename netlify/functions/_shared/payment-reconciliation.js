"use strict";
const { rest, audit } = require("./aivanta");

const MAX_SCAN_ORDERS = 500;
const EXPIRY_GRACE_MS = 15 * 60 * 1000;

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

async function scanPayments(actorId = null) {
  const orders = await rest("aivanta_payment_orders?select=id,order_code,workspace_id,plan_id,provider,amount_minor,currency,status,provider_transaction_id,created_at,expires_at,paid_at&order=created_at.desc&limit=" + MAX_SCAN_ORDERS);
  const ids = (orders || []).map(row => row.id).filter(Boolean);
  if (!ids.length) {
    if (actorId) await audit(actorId, "billing.reconciliation.scan_completed", "payment_reconciliation", null,
      { scanned_orders: 0, findings: 0 });
    return { scanned_orders: 0, findings: 0, created_or_updated: 0, by_issue: {} };
  }

  // Keep PostgREST URLs below common proxy limits by batching order IDs.
  const batches = [];
  for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
  const results = await Promise.all(batches.map(async batch => {
    const idFilter = batch.map(id => encodeURIComponent(id)).join(",");
    const [transactions, billingEvents] = await Promise.all([
      rest("aivanta_payment_provider_transactions?select=id,payment_order_id,provider,provider_transaction_id,amount_minor,state,provider_created_at,perform_time,cancel_time,reason&payment_order_id=in.(" + idFilter + ")&order=created_at.desc&limit=1000"),
      rest("aivanta_billing_events?select=id,payment_order_id,provider,provider_transaction_id,amount_minor,currency&payment_order_id=in.(" + idFilter + ")&limit=500")
    ]);
    return { transactions: transactions || [], billingEvents: billingEvents || [] };
  }));
  const transactions = results.flatMap(result => result.transactions);
  const billingEvents = results.flatMap(result => result.billingEvents);

  const txByOrder = new Map();
  for (const tx of transactions) {
    if (!txByOrder.has(tx.payment_order_id)) txByOrder.set(tx.payment_order_id, []);
    txByOrder.get(tx.payment_order_id).push(tx);
  }
  const eventByOrder = new Map(billingEvents.map(event => [event.payment_order_id, event]));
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
  if (actorId) await audit(actorId, "billing.reconciliation.scan_completed", "payment_reconciliation", null,
    { scanned_orders: orders.length, findings: findings.length, created_or_updated: Array.isArray(saved) ? saved.length : 0, by_issue: byIssue });
  return {
    scanned_orders: orders.length,
    truncated: orders.length === MAX_SCAN_ORDERS,
    findings: findings.length,
    created_or_updated: Array.isArray(saved) ? saved.length : 0,
    by_issue: byIssue
  };
}

module.exports = { scanPayments };
