"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { rest } = require("./_shared/aivanta");

exports.handler = async () => {
  const result = await rest("rpc/aivanta_process_subscription_lifecycle", {
    method: "POST", body: "{}"
  });
  const outcome = Array.isArray(result) ? result[0] : result;
  if (!outcome?.ok) throw new Error("Subscription lifecycle processor did not confirm success.");
  console.log("[AIVANTA] Subscription lifecycle processed:", JSON.stringify(outcome));
  return { statusCode: 200, body: JSON.stringify(outcome) };
};

// Runs hourly in UTC; the database function deduplicates each reminder by workspace and period.
exports.config = { schedule: "0 * * * *" };
exports.handler = withRuntimeGuard(exports.handler);
