"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");

const api = fs.readFileSync("netlify/functions/marketing-reconciliation.js", "utf8");
const ui = fs.readFileSync("marketing-studio.js", "utf8");
const html = fs.readFileSync("marketing-studio.html", "utf8");

assert.match(api, /event\.httpMethod !== "GET"/, "reconciliation endpoint must be read-only");
assert.match(api, /status=in\.\(review_required,failed\)/, "endpoint must return uncertain and failed deliveries");
assert.match(api, /workspace_members\?workspace_id=/, "endpoint must verify workspace membership");
assert.match(api, /marketing_publication_attempts\?publication_id=/, "endpoint must include attempt history");
assert.match(api, /limit=100/, "endpoint must bound publication rows");
assert.match(api, /list\.length < 10/, "attempt history per publication must be bounded");
assert.match(api, /read_only: true/, "response must explicitly declare read-only behavior");
assert.doesNotMatch(api, /method:\s*"PATCH"|method:\s*"POST"|marketing_publications.*PATCH/, "endpoint must not mutate publishing state");

assert.match(html, /id="reconciliation-list"/, "analytics page must include reconciliation list");
assert.match(html, /id="reconciliation-refresh"/, "analytics page must include refresh control");
assert.match(ui, /call\("marketing-reconciliation", "GET"/, "UI must load the read-only reconciliation endpoint");
assert.match(ui, /data\.items \|\| \[\]/, "UI must render returned records");
assert.match(ui, /loadReconciliation\(\)/, "workspace changes must refresh reconciliation");
assert.doesNotMatch(ui, /retry-publication|force-publish|requeue-publication/, "UI must not offer blind retries");

console.log("Marketing reconciliation dashboard regression checks passed.");
