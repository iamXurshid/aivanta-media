"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const migration = fs.readFileSync("supabase/migrations/202612220011_admin_subscription_activation.sql", "utf8");
const endpoint = fs.readFileSync("netlify/functions/admin-subscription-management.js", "utf8");

assert.match(migration, /workspace_subscription_admin_events/);
assert.match(migration, /unique \(workspace_id, payment_reference\)/i);
assert.match(migration, /for update/i);
assert.match(migration, /provider = 'manual_admin_verified'/);
assert.match(migration, /status = 'active'/);
assert.match(migration, /grant execute on function public\.aivanta_admin_activate_subscription[\s\S]*to service_role/i);
assert.match(endpoint, /requireSuperAdmin\(event\)/);
assert.match(endpoint, /rpc\/aivanta_admin_activate_subscription/);
assert.match(endpoint, /duplicate_payment_reference/);
assert.match(endpoint, /billing\.subscription\.manually_activated/);
assert.doesNotMatch(endpoint, /authenticate\(event\)/);
console.log("Admin subscription activation source tests: 11/11 passed.");
