"use strict";
const crypto = require("node:crypto");
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest } = require("./_shared/aivanta");
const { requireSuperAdmin, writeSuperAdminAudit } = require("./_shared/super-admin-auth");

const PROVIDERS = new Set(["click", "payme", "stripe"]);
const STATUSES = new Set(["paid", "pending", "failed", "cancelled", "refunded"]);
const MAX_BYTES = 1024 * 1024;
const MAX_ROWS = 500;

function parseCsv(source) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some(value => value.trim() !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  row.push(field);
  if (row.some(value => value.trim() !== "")) rows.push(row);
  if (rows.length < 2) throw new Error("CSV must contain a header and at least one transaction.");
  const headers = rows.shift().map(value => value.trim().replace(/^\uFEFF/, "").toLowerCase());
  const required = ["provider_transaction_id", "order_code", "amount_minor", "currency", "occurred_at", "status"];
  const missing = required.filter(name => !headers.includes(name));
  if (missing.length) throw new Error("Missing required CSV columns: " + missing.join(", "));
  return rows.map((values, index) => {
    if (values.length !== headers.length) throw new Error("CSV row " + (index + 2) + " has an incorrect column count.");
    return Object.fromEntries(headers.map((header, i) => [header, String(values[i] ?? "").trim()]));
  });
}

function normalizeRow(row, provider, index) {
  const transactionId = row.provider_transaction_id;
  const orderCode = row.order_code;
  const amount = Number(row.amount_minor);
  const currency = String(row.currency).toLowerCase();
  const status = String(row.status).toLowerCase();
  const date = new Date(row.occurred_at);
  if (!transactionId || transactionId.length > 180) throw new Error("Row " + (index + 2) + ": invalid provider_transaction_id.");
  if (!orderCode || orderCode.length > 120) throw new Error("Row " + (index + 2) + ": invalid order_code.");
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Row " + (index + 2) + ": amount_minor must be a positive integer in the currency's smallest unit.");
  if (!["uzs", "usd"].includes(currency)) throw new Error("Row " + (index + 2) + ": currency must be uzs or usd.");
  if (!STATUSES.has(status)) throw new Error("Row " + (index + 2) + ": status must be paid, pending, failed, cancelled or refunded.");
  if (!Number.isFinite(date.getTime())) throw new Error("Row " + (index + 2) + ": occurred_at must be a valid date.");
  return { provider, external_transaction_id: transactionId, order_code: orderCode,
    amount_minor: amount, currency, provider_status: status, occurred_at: date.toISOString(), raw_fields: row };
}



async function syncClickPaymentStatuses(auth) {
  const userId = auth.user.id;
  const merchantUserId = process.env.CLICK_MERCHANT_USER_ID || "";
  const secret = process.env.CLICK_SECRET_KEY || "";
  const serviceId = process.env.CLICK_SERVICE_ID || "";
  if (!merchantUserId || !secret || !serviceId) {
    return { statusCode: 503, body: { error: "CLICK_MERCHANT_USER_ID, CLICK_SECRET_KEY and CLICK_SERVICE_ID are required; Click status sync is unavailable." } };
  }

  const transactions = await rest("aivanta_payment_provider_transactions?provider=eq.click&state=in.(1,2)&select=provider_transaction_id,payment_order_id,amount_minor,provider_created_at,state&order=created_at.desc&limit=50");
  if (!transactions?.length) {
    return { statusCode: 200, body: { ok: true, provider: "click", transactions_checked: 0, rows_synced: 0,
      errors: [], match_counts: { matched: 0, unmatched: 0, amount_mismatch: 0, currency_mismatch: 0, provider_mismatch: 0 },
      note: "Click status lookup was read only. No AIVANTA payment or subscription state was changed." } };
  }
  const orderIds = [...new Set(transactions.map(tx => tx.payment_order_id).filter(Boolean))];
  const orderMap = new Map();
  for (let i = 0; i < orderIds.length; i += 100) {
    const ids = orderIds.slice(i, i + 100).map(id => encodeURIComponent(id)).join(",");
    const orders = await rest("aivanta_payment_orders?id=in.(" + ids + ")&provider=eq.click&select=id,order_code,amount_minor,currency,status");
    for (const order of orders || []) orderMap.set(order.id, order);
  }

  const batchId = crypto.randomUUID();
  const records = [];
  const errors = [];
  for (let i = 0; i < transactions.length; i += 5) {
    const batch = transactions.slice(i, i + 5);
    const results = await Promise.all(batch.map(async tx => {
      const order = orderMap.get(tx.payment_order_id);
      if (!order) {
        errors.push({ payment_id: tx.provider_transaction_id, error: "Linked AIVANTA Click order was not found." });
        return null;
      }
      try {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const digest = crypto.createHash("sha1").update(timestamp + secret).digest("hex");
        const authHeader = merchantUserId + ":" + digest + ":" + timestamp;
        const url = "https://api.click.uz/v2/merchant/payment/status/" +
          encodeURIComponent(serviceId) + "/" + encodeURIComponent(tx.provider_transaction_id);
        const response = await fetch(url, {
          method: "GET",
          headers: { Accept: "application/json", Auth: authHeader },
          signal: AbortSignal.timeout(10000)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error_note || result.message || "Click returned HTTP " + response.status);
        if (Number(result.error_code) !== 0) throw new Error(result.error_note || "Click status lookup returned error_code " + result.error_code);
        const clickStatus = Number(result.status ?? result.payment_status);
        if (!Number.isInteger(clickStatus)) throw new Error("Click status response did not contain a valid numeric status.");
        if (result.payment_id != null && String(result.payment_id) !== String(tx.provider_transaction_id)) {
          throw new Error("Click payment_id did not match the stored transaction.");
        }
        if (result.merchant_trans_id != null && String(result.merchant_trans_id) !== String(order.order_code)) {
          return {
            provider: "click", external_transaction_id: String(tx.provider_transaction_id),
            order_code: String(result.merchant_trans_id || order.order_code),
            amount_minor: Number(tx.amount_minor), currency: "uzs", provider_status: "pending",
            occurred_at: new Date(Number(tx.provider_created_at)).toISOString(),
            match_status: "unmatched", matched_payment_order_id: null,
            raw_fields: { click_status: clickStatus, error_code: Number(result.error_code),
              error_note: String(result.error_note || ""), merchant_trans_id: String(result.merchant_trans_id),
              payment_id: String(result.payment_id || tx.provider_transaction_id) },
            import_batch_id: batchId, imported_by: userId
          };
        }
        const status = clickStatus;
        const providerStatus = status > 0 ? "paid" : status < 0 ? "failed" : "pending";
        const providerAmount = result.amount == null ? Number(tx.amount_minor) : Math.round(Number(result.amount) * 100);
        if (!Number.isSafeInteger(providerAmount) || providerAmount <= 0) {
          throw new Error("Click status response returned an invalid amount.");
        }
        const matchStatus = providerAmount !== Number(order.amount_minor) ? "amount_mismatch" :
          String(order.currency).toLowerCase() !== "uzs" ? "currency_mismatch" : "matched";
        const providerDate = new Date(Number(tx.provider_created_at));
        if (!Number.isFinite(providerDate.getTime())) throw new Error("Click status response or stored transaction has an invalid date.");
        return {
          provider: "click", external_transaction_id: String(tx.provider_transaction_id),
          order_code: order.order_code, amount_minor: providerAmount, currency: "uzs",
          provider_status: providerStatus, occurred_at: providerDate.toISOString(),
          match_status: matchStatus, matched_payment_order_id: order.id,
          raw_fields: { click_payment_id: String(result.payment_id || tx.provider_transaction_id),
            click_status: status, error_code: Number(result.error_code),
            error_note: String(result.error_note || ""), merchant_trans_id: String(result.merchant_trans_id || order.order_code) },
          import_batch_id: batchId, imported_by: userId
        };
      } catch (error) {
        errors.push({ order_code: order.order_code, payment_id: tx.provider_transaction_id, error: error.message });
        return null;
      }
    }));
    records.push(...results.filter(Boolean));
  }

  let savedCount = 0;
  for (let i = 0; i < records.length; i += 100) {
    const saved = await rest("aivanta_payment_statement_lines?on_conflict=provider,external_transaction_id", {
      method: "POST", body: JSON.stringify(records.slice(i, i + 100)),
      prefer: "resolution=merge-duplicates,return=representation"
    });
    savedCount += Array.isArray(saved) ? saved.length : 0;
  }
  const counts = { matched: 0, unmatched: 0, amount_mismatch: 0, currency_mismatch: 0, provider_mismatch: 0 };
  for (const row of records) counts[row.match_status]++;
  await writeSuperAdminAudit({ actor_user_id: userId, actor_email: auth.user.email, action: "billing.statement.click_synced", target_type: "payment_statement", target_id: batchId, outcome: "success", ip_hash: auth.ipHash, user_agent: auth.userAgent, metadata: {
    transactions_checked: transactions.length, rows_saved: savedCount, errors: errors.length, match_counts: counts
  } });
  return { statusCode: 200, body: { ok: true, provider: "click", batch_id: batchId,
    transactions_checked: transactions.length, rows_synced: savedCount, errors, match_counts: counts,
    note: "Click payment status was read only. No AIVANTA payment or subscription state was changed." } };
}

async function syncStripeCheckoutSessions(auth) {
  const userId = auth.user.id;
  const secret = process.env.STRIPE_SECRET_KEY || "";
  if (!secret) return { statusCode: 503, body: { error: "STRIPE_SECRET_KEY is not configured; Stripe sync is unavailable." } };
  const orders = await rest("aivanta_payment_orders?provider=eq.stripe&provider_checkout_id=not.is.null&select=id,order_code,provider_checkout_id,amount_minor,currency,status&order=created_at.desc&limit=50");
  const batchId = crypto.randomUUID();
  const records = [];
  const errors = [];
  for (let i = 0; i < (orders || []).length; i += 5) {
    const batch = orders.slice(i, i + 5);
    const results = await Promise.all(batch.map(async order => {
      try {
        const response = await fetch("https://api.stripe.com/v1/checkout/sessions/" + encodeURIComponent(order.provider_checkout_id), {
          headers: { Authorization: "Bearer " + secret },
          signal: AbortSignal.timeout(10000)
        });
        const session = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(session.error?.message || "Stripe returned HTTP " + response.status);
        if (session.id !== order.provider_checkout_id) throw new Error("Stripe session ID did not match the stored checkout ID.");
        const clientOrderCode = String(session.client_reference_id || "");
        const amount = Number(session.amount_total);
        const currency = String(session.currency || "").toLowerCase();
        const providerStatus = session.payment_status === "paid" ? "paid" :
          session.status === "expired" ? "cancelled" : "pending";
        const occurredAt = new Date(Number(session.created) * 1000);
        if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isFinite(occurredAt.getTime())) {
          throw new Error("Stripe session returned invalid amount or creation time.");
        }
        let matchStatus = "matched", matchedId = order.id;
        if (clientOrderCode !== order.order_code) { matchStatus = "unmatched"; matchedId = null; }
        else if (amount !== Number(order.amount_minor)) matchStatus = "amount_mismatch";
        else if (currency !== String(order.currency).toLowerCase()) matchStatus = "currency_mismatch";
        return {
          provider: "stripe", external_transaction_id: session.id,
          order_code: clientOrderCode || order.order_code, amount_minor: amount,
          currency: currency || String(order.currency).toLowerCase(),
          provider_status: providerStatus, occurred_at: occurredAt.toISOString(),
          match_status: matchStatus, matched_payment_order_id: matchedId,
          raw_fields: {
            stripe_session_id: session.id, stripe_payment_intent: session.payment_intent || null,
            checkout_status: session.status || null, payment_status: session.payment_status || null,
            livemode: Boolean(session.livemode)
          },
          import_batch_id: batchId, imported_by: userId
        };
      } catch (error) {
        errors.push({ order_code: order.order_code, error: error.message });
        return null;
      }
    }));
    records.push(...results.filter(Boolean));
  }
  let inserted = 0;
  for (let i = 0; i < records.length; i += 100) {
    const saved = await rest("aivanta_payment_statement_lines?on_conflict=provider,external_transaction_id", {
      method: "POST", body: JSON.stringify(records.slice(i, i + 100)),
      prefer: "resolution=merge-duplicates,return=representation"
    });
    inserted += Array.isArray(saved) ? saved.length : 0;
  }
  const counts = { matched: 0, unmatched: 0, amount_mismatch: 0, currency_mismatch: 0, provider_mismatch: 0 };
  for (const row of records) counts[row.match_status]++;
  await writeSuperAdminAudit({ actor_user_id: userId, actor_email: auth.user.email, action: "billing.statement.stripe_synced", target_type: "payment_statement", target_id: batchId, outcome: "success", ip_hash: auth.ipHash, user_agent: auth.userAgent, metadata: {
    orders_checked: (orders || []).length, rows_saved: inserted, errors: errors.length, match_counts: counts
  } });
  return { statusCode: 200, body: {
    ok: true, batch_id: batchId, provider: "stripe", orders_checked: (orders || []).length,
    rows_synced: inserted, errors, match_counts: counts,
    note: "Stripe checkout status was read only. No AIVANTA payment or subscription state was changed."
  } };
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (!["GET", "POST"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });
  try {
    const auth = await requireSuperAdmin(event);
    if (auth.error) return auth.error;
    if (event.httpMethod === "GET") {
      const rows = await rest("aivanta_payment_statement_lines?select=id,provider,external_transaction_id,order_code,amount_minor,currency,provider_status,occurred_at,match_status,matched_payment_order_id,import_batch_id,created_at&order=created_at.desc&limit=100");
      return json(200, { ok: true, rows: rows || [] });
    }
    let body;
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : String(event.body || "");
      if (Buffer.byteLength(raw, "utf8") > MAX_BYTES) return json(413, { error: "CSV exceeds the 1 MB upload limit." });
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: "Send a JSON body containing provider and csv." });
    }
    if (body.action === "sync_click") {
      const result = await syncClickPaymentStatuses(auth);
      return json(result.statusCode, result.body);
    }
    if (body.action === "sync_stripe") {
      const result = await syncStripeCheckoutSessions(auth);
      return json(result.statusCode, result.body);
    }
    const provider = String(body.provider || "").toLowerCase();
    if (!PROVIDERS.has(provider)) return json(400, { error: "Choose Click, Payme or Stripe." });
    if (typeof body.csv !== "string" || !body.csv.trim()) return json(400, { error: "CSV content is required." });
    const parsed = parseCsv(body.csv.replace(/^\uFEFF/, ""));
    if (parsed.length > MAX_ROWS) return json(413, { error: "A single import is limited to 500 transactions." });
    const rows = parsed.map((row, index) => normalizeRow(row, provider, index));
    const seen = new Set();
    for (const row of rows) {
      const key = provider + ":" + row.external_transaction_id;
      if (seen.has(key)) return json(400, { error: "Duplicate provider_transaction_id inside the CSV: " + row.external_transaction_id });
      seen.add(key);
    }
    const codes = [...new Set(rows.map(row => row.order_code))];
    const orderByCode = new Map();
    for (let i = 0; i < codes.length; i += 100) {
      const filter = codes.slice(i, i + 100).map(code => encodeURIComponent(code)).join(",");
      const orders = await rest("aivanta_payment_orders?select=id,order_code,provider,amount_minor,currency&order_code=in.(" + filter + ")");
      for (const order of orders || []) orderByCode.set(order.order_code, order);
    }
    const batchId = crypto.randomUUID();
    const records = rows.map(row => {
      const order = orderByCode.get(row.order_code);
      let matchStatus = "unmatched", matchedId = null;
      if (order) {
        matchedId = order.id;
        if (order.provider !== provider) matchStatus = "provider_mismatch";
        else if (Number(order.amount_minor) !== row.amount_minor) matchStatus = "amount_mismatch";
        else if (String(order.currency).toLowerCase() !== row.currency) matchStatus = "currency_mismatch";
        else matchStatus = "matched";
      }
      return { ...row, match_status: matchStatus, matched_payment_order_id: matchedId,
        import_batch_id: batchId, imported_by: auth.user.id };
    });
    let inserted = 0;
    for (let i = 0; i < records.length; i += 100) {
      const saved = await rest("aivanta_payment_statement_lines?on_conflict=provider,external_transaction_id", {
        method: "POST", body: JSON.stringify(records.slice(i, i + 100)),
        prefer: "resolution=ignore-duplicates,return=representation"
      });
      inserted += Array.isArray(saved) ? saved.length : 0;
    }
    const counts = { matched: 0, unmatched: 0, amount_mismatch: 0, currency_mismatch: 0, provider_mismatch: 0 };
    for (const row of records) counts[row.match_status]++;
    await writeSuperAdminAudit({ actor_user_id: auth.user.id, actor_email: auth.user.email, action: "billing.statement.imported", target_type: "payment_statement", target_id: batchId, outcome: "success", ip_hash: auth.ipHash, user_agent: auth.userAgent, metadata: {
      provider, rows_received: records.length, rows_inserted: inserted, match_counts: counts
    } });
    return json(200, { ok: true, batch_id: batchId, provider, rows_received: records.length,
      rows_inserted: inserted, duplicates_skipped: records.length - inserted, match_counts: counts,
      note: "Imported statement rows are evidence only. No payment or subscription state was changed." });
  } catch (error) {
    console.error("AIVANTA statement import failed:", error.message);
    const badInput = /^(CSV|Missing required|Row |Duplicate provider_transaction_id)/.test(error.message);
    return json(badInput ? 400 : 503, { error: error.message || "Statement import is temporarily unavailable." });
  }
};
exports.handler = withRuntimeGuard(exports.handler);
