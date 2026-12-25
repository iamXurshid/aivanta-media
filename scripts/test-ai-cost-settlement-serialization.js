"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");

const baseMigration = fs.readFileSync(
  "supabase/migrations/20261225131000_workspace_ai_cost_guard.sql",
  "utf8"
);
const settlementMigration = fs.readFileSync(
  "supabase/migrations/20261225131100_ai_cost_settlement_serialization.sql",
  "utf8"
);

function functionBody(sql, name) {
  const start = sql.toLowerCase().indexOf(`create or replace function public.${name.toLowerCase()}`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const next = sql.indexOf("$$;", start);
  assert.notEqual(next, -1, `unterminated function ${name}`);
  return sql.slice(start, next + 3);
}

const reserve = functionBody(baseMigration, "aivanta_reserve_ai_cost");
const settle = functionBody(settlementMigration, "aivanta_settle_ai_cost");

const reserveBudgetLock = reserve.search(/from public\.workspace_ai_cost_budgets[\s\S]*?for update/i);
const settleBudgetLock = settle.search(/from public\.workspace_ai_cost_budgets[\s\S]*?for update/i);
const settleEventLock = settle.search(/from public\.workspace_ai_cost_events[\s\S]*?for update/i);

assert.ok(reserveBudgetLock >= 0, "reservation must lock the workspace budget");
assert.ok(settleBudgetLock >= 0, "settlement must lock the same workspace budget");
assert.ok(settleEventLock > settleBudgetLock, "settlement must lock budget before reservation event");
assert.match(settle, /status\s*=\s*'settled'/i, "settlement must close the reservation");
assert.match(settle, /actual_usd\s*=\s*p_actual_usd/i, "settlement must preserve provider actual cost");
assert.match(settle, /input_tokens\s*=\s*p_input_tokens/i, "settlement must preserve input tokens");
assert.match(settle, /output_tokens\s*=\s*p_output_tokens/i, "settlement must preserve output tokens");
assert.match(settle, /budget_exceeded_after_settlement/i, "settlement must expose an over-budget result");
assert.match(settle, /committed\s*>\s*budget\.monthly_budget_usd/i, "over-budget signal must compare committed spend to budget");
assert.match(settlementMigration, /revoke all on function public\.aivanta_settle_ai_cost[\s\S]*from public, anon, authenticated/i, "settlement RPC must not be public");
assert.match(settlementMigration, /grant execute on function public\.aivanta_settle_ai_cost[\s\S]*to service_role/i, "settlement RPC must remain service-role only");

console.log("AI cost settlement serialization contract tests: 11/11 passed.");
