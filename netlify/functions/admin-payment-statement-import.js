"use strict";
const crypto = require("node:crypto");
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize, audit } = require("./_shared/aivanta");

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

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (!["GET", "POST"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });
  try {
    const auth = await authorize(event);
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
    await audit(auth.user.id, "billing.statement.imported", "payment_statement", batchId, {
      provider, rows_received: records.length, rows_inserted: inserted, match_counts: counts
    });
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
