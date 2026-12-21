"use strict";
// Static regression test for public.aivanta_client_workspace(uuid).
// Checks the migration keeps EXECUTE limited to service_role and that no application
// code calls the RPC directly (so revoking anon/authenticated EXECUTE breaks nothing).
// No network access.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");

const migration = fs.readFileSync(path.join(root, "supabase/migrations/202612180002_marketing_os_core.sql"), "utf8");
const body = migration.match(/create or replace function public\.aivanta_client_workspace\(target_client_id uuid\)[\s\S]*?\$\$;/i);
assert.ok(body, "migration defines aivanta_client_workspace");
assert.match(body[0], /security definer/i);
assert.match(migration, /revoke all on function public\.aivanta_client_workspace\(uuid\) from public;/i);
const grants = [...migration.matchAll(/grant execute on function public\.aivanta_client_workspace\(uuid\) to ([^;]+);/gi)].map(m => m[1].trim());
assert.deepEqual(grants, ["service_role"], "migration grants EXECUTE only to service_role");

// Later migrations must not grant it to anon/authenticated/public.
const migDir = path.join(root, "supabase/migrations");
for (const f of fs.readdirSync(migDir)) {
  const sql = fs.readFileSync(path.join(migDir, f), "utf8");
  for (const m of sql.matchAll(/grant\s+(?:execute|all)[^;]*on\s+function\s+public\.aivanta_client_workspace\s*\([^)]*\)\s+to\s+([^;]+);/gi)) {
    assert.ok(!/\b(anon|authenticated|public)\b/i.test(m[1]), f + " grants aivanta_client_workspace to " + m[1]);
  }
}

// No application caller of the RPC.
const callers = [];
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === ".git" || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!/\.(js|mjs|cjs|py|html)$/.test(e.name)) continue;
    if (p === __filename) continue;
    const src = fs.readFileSync(p, "utf8");
    if (/aivanta_client_workspace/.test(src)) callers.push(path.relative(root, p));
  }
}
walk(root);
assert.deepEqual(callers, [], "no application code calls aivanta_client_workspace: " + callers.join(", "));

console.log("aivanta_client_workspace privilege contract tests passed.");
