"use strict";
// Regression: content-ops must import quota helpers that usage-limits really exports,
// and AI planning must reserve quota before any provider call (fail closed).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const usage = require(path.join(root, "netlify/functions/_shared/usage-limits"));
const src = fs.readFileSync(path.join(root, "netlify/functions/content-ops.js"), "utf8");
const m = src.match(/const \{([^}]+)\} = require\("\.\/_shared\/usage-limits"\)/);
assert.ok(m, "content-ops must import from usage-limits");
for (const name of m[1].split(",").map(s => s.trim()).filter(Boolean)) {
  assert.equal(typeof usage[name], "function", "usage-limits must export " + name);
}
assert.ok(!/typeof reserveAiQuota === "function"/.test(src), "AI quota reservation must not be silently skipped");
assert.match(src, /releaseUsage\(workspaceId, "monthly_ai_requests", referenceKey\)/);
console.log("PASS: content-ops AI quota wiring uses real usage-limits exports and fails closed.");
