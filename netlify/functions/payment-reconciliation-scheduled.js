"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { scanPayments } = require("./_shared/payment-reconciliation");

exports.handler = async () => {
  const result = await scanPayments(null);
  console.log("[AIVANTA] Scheduled payment reconciliation completed:", JSON.stringify(result));
  return { statusCode: 200, body: JSON.stringify({ ok: true, scan: result }) };
};

// Netlify executes this cron in UTC. Runs only on published deploys.
exports.config = { schedule: "*/15 * * * *" };
exports.handler = withRuntimeGuard(exports.handler);
