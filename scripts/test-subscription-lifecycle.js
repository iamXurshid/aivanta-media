"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");

const expirySql = fs.readFileSync("supabase/migrations/202612230001_subscription_expiry_and_renewal.sql", "utf8");
const lifecycleSql = fs.readFileSync("supabase/migrations/202612230002_subscription_cancellation_retention.sql", "utf8");
const checkout = fs.readFileSync("netlify/functions/payment-checkout.js", "utf8");
const summary = fs.readFileSync("netlify/functions/plan-usage-summary.js", "utf8");
const api = fs.readFileSync("netlify/functions/subscription-management.js", "utf8");
const worker = fs.readFileSync("netlify/functions/subscription-lifecycle-scheduled.js", "utf8");
const page = fs.readFileSync("subscription.html", "utf8");
const client = fs.readFileSync("subscription.js", "utf8");
const paymentSql = fs.readFileSync("supabase/migrations/202612220012_multi_provider_payments.sql", "utf8");
const workflow = fs.readFileSync(".github/workflows/plan-usage-quality.yml", "utf8");
const runbook = fs.readFileSync("docs/payment-staging-runbook.md", "utf8");

const checks = [];
function check(name, fn) { fn(); checks.push(name); }

check("expired paid periods never roll forward for free", () => {
  assert.match(expirySql, /now\(\)\s*>=\s*sub\.current_period_end/);
  assert.match(expirySql, /subscription_expired/);
  assert.doesNotMatch(expirySql, /date_trunc\('month',\s*now\(\)\)/);
  assert.match(expirySql, /created_at\s*<\s*sub\.current_period_end/);
});
check("usage reservation is row-locked and service-role only", () => {
  assert.match(expirySql, /where workspace_id\s*=\s*p_workspace_id\s+for update/i);
  assert.match(expirySql, /revoke all on function public\.aivanta_reserve_usage[\s\S]*to service_role/i);
});
check("next-period plan changes and renewals are charged correctly", () => {
  assert.match(checkout, /current_period_end,activated_at/);
  assert.match(checkout, /previouslyActivated=Boolean\(current\.activated_at\)/);
  assert.doesNotMatch(checkout, /PLAN_CHANGE_REQUIRES_PREVIEW/);
  assert.match(checkout, /const periodStart=active\?new Date\(current\.current_period_end\):now/);
  assert.match(checkout, /Number\(plan\.monthly_usd\)\+\(previouslyActivated\?0:Number\(plan\.activation_usd\)\)/);
  assert.match(checkout, /PENDING_PAYMENT_EXISTS/);
});
check("verified payment callback is the only automatic activation path", () => {
  assert.match(paymentSql, /aivanta_complete_payment_order/);
  assert.match(paymentSql, /current_period_start=ord\.period_start,current_period_end=ord\.period_end/);
});
check("cancellation is scheduled for paid period end and role-gated", () => {
  assert.match(lifecycleSql, /aivanta_request_subscription_cancellation/);
  assert.match(lifecycleSql, /role in \('owner','admin'\)/);
  assert.match(lifecycleSql, /cancel_at_period_end=true/);
  assert.match(lifecycleSql, /access_until/);
  assert.match(lifecycleSql, /aivanta_reinstate_subscription/);
  assert.match(lifecycleSql, /renewal_required/);
});
check("grace period is exactly three days and remains quota-limited", () => {
  assert.match(lifecycleSql, /current_period_end\+interval '3 days'/);
  assert.match(lifecycleSql, /grace_period_end/);
  assert.match(lifecycleSql, /status='past_due'/);
  assert.match(lifecycleSql, /created_at<case when sub\.status='past_due' then sub\.grace_period_end else sub\.current_period_end end/);
  assert.match(lifecycleSql, /now\(\)>=sub\.grace_period_end/);
});
check("renewal reminders are deduplicated at 7, 3 and 1 days", () => {
  assert.match(lifecycleSql, /renewal_7_days/);
  assert.match(lifecycleSql, /renewal_3_days/);
  assert.match(lifecycleSql, /renewal_1_day/);
  assert.match(lifecycleSql, /unique\(workspace_id, notification_type, period_end\)/);
});
check("verified renewal clears cancellation and dunning state", () => {
  assert.match(lifecycleSql, /aivanta_reset_subscription_lifecycle_after_payment/);
  assert.match(lifecycleSql, /new\.current_period_end>old\.current_period_end/);
  assert.match(lifecycleSql, /new\.cancel_at_period_end=false/);
  assert.match(lifecycleSql, /new\.grace_period_end=null/);
});
check("lifecycle worker is scheduled hourly", () => {
  assert.match(worker, /rpc\/aivanta_process_subscription_lifecycle/);
  assert.match(worker, /schedule: "0 \* \* \* \*"/);
});
check("workspace subscription API authenticates and authorizes owner/admin", () => {
  assert.match(api, /authenticate\(event\)/);
  assert.match(api, /workspace_members/);
  assert.match(api, /\["owner", "admin"\]/);
  assert.match(api, /aivanta_request_subscription_cancellation/);
  assert.match(api, /aivanta_reinstate_subscription/);
  assert.match(api, /audit\(/);
});
check("subscription page exposes status, cancellation, reinstatement and history", () => {
  for (const id of ["subscription-workspace","subscription-status","cancel-subscription","reinstate-subscription","subscription-history"]) {
    assert.ok(page.includes(id), id);
  }
  assert.match(page, /subscription\.js/);
  assert.match(client, /subscription-management/);
  assert.match(client, /signInWithPassword/);
  assert.match(client, /window\.confirm/);
});
check("plan usage summary reports expiry and cancellation state", () => {
  assert.match(summary, /effectiveStatus/);
  assert.match(summary, /cancel_at_period_end/);
  assert.match(summary, /grace_period_end/);
});
check("CI runs subscription lifecycle tests and syntax checks once", () => {
  assert.equal((workflow.match(/Run subscription lifecycle checks/g) || []).length, 1);
  assert.match(workflow, /node --check netlify\/functions\/subscription-management\.js/);
  assert.match(workflow, /node --check netlify\/functions\/subscription-lifecycle-scheduled\.js/);
  assert.match(workflow, /node --check subscription\.js/);
  assert.match(workflow, /node scripts\/test-subscription-lifecycle\.js/);
});
check("staging runbook includes migrations and acceptance cases", () => {
  assert.match(runbook, /202612230001_subscription_expiry_and_renewal\.sql/);
  assert.match(runbook, /202612230002_subscription_cancellation_retention\.sql/);
  assert.match(runbook, /three-day grace period/);
  assert.match(runbook, /in-app reminders/);
});
console.log("Subscription lifecycle checks: " + checks.length + "/" + checks.length + " passed.");
