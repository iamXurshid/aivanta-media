"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = rel => fs.readFileSync(path.join(root, rel), "utf8");

// 1. Unified 5-step workflow page & script: goal and network come first
const wfHtml = read("workflow.html");
const wfJs = read("workflow.js");
for (const step of ['data-wf-step="goal"', 'data-wf-step="create"', 'data-wf-step="edit"', 'data-wf-step="description"', 'data-wf-step="social"']) {
  assert.ok(wfHtml.includes(step), "workflow.html missing step button: " + step);
}
assert.deepEqual([...wfHtml.matchAll(/data-wf-step="(\w+)"/g)].map(m => m[1]), ["goal", "create", "edit", "description", "social"], "the steps of a post must keep this order");
for (const tab of ['data-source-tab="upload-video"', 'data-source-tab="ai-video"', 'data-source-tab="ai-image"', 'data-source-tab="upload-image"']) {
  assert.ok(wfHtml.includes(tab), "workflow.html missing Create source tab: " + tab);
}
for (const nav of ['data-wf-next="create"', 'data-wf-prev="goal"', 'data-wf-next="edit"', 'data-wf-prev="create"', 'data-wf-next="description"', 'data-wf-prev="edit"', 'data-wf-next="social"', 'data-wf-prev="description"']) {
  assert.ok(wfHtml.includes(nav), "workflow.html missing Back/Next navigation: " + nav);
}
assert.ok(wfJs.includes("aivanta_workflow_draft_v1:"), "workflow.js must persist per-user auto-save drafts");
assert.ok(wfJs.includes("creative-studio") && wfJs.includes("marketing-content") && wfJs.includes("social-account-manager") && wfJs.includes("marketing-publisher"), "workflow.js must wire into existing backend functions");

// 2. Separate Account pages (Profile, AI Usage, Settings must not be mixed)
const profileHtml = read("profile.html");
const aiUsageHtml = read("ai-usage.html");
const settingsHtml = read("settings.html");
assert.ok(profileHtml.includes('data-account-page="profile"') && !profileHtml.includes("au-kpis"), "profile.html must stay separate from AI Usage");
assert.ok(aiUsageHtml.includes('data-account-page="ai-usage"') && aiUsageHtml.includes("au-kpis") && aiUsageHtml.includes("au-history") && aiUsageHtml.includes("au-breakdown"), "ai-usage.html must expose credits, history, and breakdown");
assert.ok(settingsHtml.includes('data-account-page="settings"') && settingsHtml.includes("st-lang") && !settingsHtml.includes("pf-form"), "settings.html must stay separate from Profile");

// 3. Branding remains separate
const brandOsHtml = read("brand-os.html");
assert.ok(brandOsHtml.includes("/site-menu.js") && brandOsHtml.includes("Visual identity studio"), "brand-os.html must remain a separate Branding section");

console.log("PASS: sequential 4-step workflow, auto-save persistence, separate Account pages, and Branding checks passed.");
