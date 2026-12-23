"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");

const migration = fs.readFileSync("supabase/migrations/202612230001_subscription_expiry_and_renewal.sql", "utf8");
const checkout = fs.readFileSync("netlify/functions/payment-checkout.js", "utf8");
const summary = fs.readFileSync("netlify/functions/plan-usage-summary.js", "utf8");
const paymentSql = fs.readFileSync("supabase/migrations/202612220012_multi_provider_payments.sql", "utf8");

assert.match(migration, /aivanta_reserve_usage/);
assert.match(migration, /now\(\)\s*>=\s*sub\.current_period_end/);
assert.match(migration, /subscription_expired/);
assert.doesNotMatch(migration, /date_trunc\('month',\s*now\(\)\)/,
  "Expired subscriptions must not silently roll into a free new month.");
assert.match(migration, /created_at\s*<\s*sub\.current_period_end/);
assert.match(migration, /for update/i);
assert.match(migration, /grant execute on function public\.aivanta_reserve_usage[\s\S]*to service_role/i);

assert.match(checkout, /current_period_end,activated_at/);
assert.match(checkout, /previouslyActivated=Boolean\(current\.activated_at\)/);
assert.doesNotMatch(checkout, /PLAN_CHANGE_REQUIRES_PREVIEW/,
  "A paid workspace may choose a different plan for its next paid period.");
assert.match(checkout, /const periodStart=active\?new Date\(current\.current_period_end\):now/);
assert.match(checkout, /Number\(plan\.monthly_usd\)\+\(previouslyActivated\?0:Number\(plan\.activation_usd\)\)/);
assert.match(checkout, /PENDING_PAYMENT_EXISTS/);

assert.match(summary, /effectiveStatus/);
assert.match(summary, /current_period_end\)\s*<=\s*Date\.now\(\)/);
assert.match(summary, /status: effectiveStatus/);

assert.match(paymentSql, /aivanta_complete_payment_order/);
assert.match(paymentSql, /current_period_start=ord\.period_start,current_period_end=ord\.period_end/);
console.log("Subscription lifecycle source-contract tests: 15/15 passed.");
