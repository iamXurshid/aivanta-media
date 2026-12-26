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


const translations = [
  "The platform did not confirm the result. Your post may already be live.",
  "Reconnect the social account and approve the requested publishing permissions.",
  "The platform temporarily limited requests.",
  "Review the media file, format, size and caption requirements for this platform.",
  "AIVANTA could not access the encrypted publishing credentials.",
  "The platform rejected the request.",
  "Platforma natijani tasdiqlamadi. Postingiz allaqachon e’lon qilingan bo‘lishi mumkin.",
  "Платформа не подтвердила результат. Публикация уже может быть размещена.",
  "Do not retry until you have confirmed the post is not already live."
];
for (const phrase of translations) assert.ok(ui.includes(phrase), "missing localized recovery guidance: " + phrase);
assert.ok(ui.includes("function reconciliationGuide(item)"), "error guidance must be selected from safe error categories");
assert.match(ui, /PROVIDER_OUTCOME_UNKNOWN/, "unknown provider outcomes must be treated as ambiguous");
assert.ok(ui.indexOf('if (code === "OAUTH_REFRESH_TEMPORARY_FAILURE"') < ui.indexOf('if (/401|403|OAUTH|TOKEN|AUTH|PERMISSION/'), "temporary OAuth refresh errors must not be mislabeled as revoked permissions");
assert.match(ui, /WORKER_LEASE_EXPIRED/, "expired worker leases must be treated as ambiguous");
assert.ok(ui.includes('window.addEventListener("aivanta:languagechange"'), "guidance must rerender when the user changes locale");
assert.doesNotMatch(ui, /retry-publication|force-publish|requeue-publication/, "guidance must not add blind retry actions");

console.log("Marketing reconciliation dashboard regression checks passed.");
