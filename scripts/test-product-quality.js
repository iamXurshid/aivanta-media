"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");

const studio = fs.readFileSync("marketing-studio.js", "utf8");
const sharedAivanta = fs.readFileSync("netlify/functions/_shared/aivanta.js", "utf8");
const netlifyConfig = fs.readFileSync("netlify.toml", "utf8");
const home = fs.readFileSync("index.html", "utf8");
const i18n = fs.readFileSync("i18n.js", "utf8");
const menuCss = fs.readFileSync("site-menu.css", "utf8");
const menuJs = fs.readFileSync("site-menu.js", "utf8");
const pricing = fs.readFileSync("pricing.html", "utf8");
const marketingHtml = fs.readFileSync("marketing-studio.html", "utf8");
const agentsHtml = fs.readFileSync("agents.html", "utf8");

assert.ok(sharedAivanta.includes('const baseUrl = SUPABASE_URL.replace(/\\/+$/, "");'),
  "Supabase REST requests must normalize a trailing slash in SUPABASE_URL.");
assert.ok(sharedAivanta.includes('fetch(`${baseUrl}/rest/v1/${path}`'),
  "Supabase REST requests must use the normalized base URL.");
assert.ok(netlifyConfig.includes('[functions."payment-reconciliation-scheduled"]\n  schedule = "*/15 * * * *"'),
  "Payment reconciliation must be registered as a scheduled Netlify Function.");
assert.ok(netlifyConfig.includes('[functions."subscription-lifecycle-scheduled"]\n  schedule = "0 * * * *"'),
  "Subscription lifecycle must be registered as an hourly Netlify Function.");

assert.ok(studio.split("account_ids: accountIds").length - 1 >= 4,
  "Every AI draft and publishing request must map the defined accountIds array.");
assert.ok(!studio.includes("account_ids,"),
  "No request may use an undefined account_ids shorthand.");
assert.ok(studio.includes("async function generateAiDraft("));
assert.ok(studio.includes("async function generateCopilotDraft("));

assert.ok(home.includes("<li><b>7</b><span>social platforms supported</span></li>"));
assert.ok(i18n.includes("7 social platforms supported"));
assert.ok(!i18n.includes("8 social platforms supported"));
assert.ok(menuJs.includes("AIVANTA supports Instagram, Facebook, Threads, TikTok, YouTube, X and Telegram."));
assert.ok(!menuJs.includes("AIVANTA supports Instagram, Facebook, Threads, TikTok, YouTube, LinkedIn"));
for (const phrase of ["All connected.", "Plans", "Reset password", "Forgot password?", "Token expired", "Connect your channels", "Analyze client ✦", "Generate with AI ✦"]) {
  assert.ok(i18n.includes('[ "' + phrase + '"') || i18n.includes('["' + phrase + '"'),
    "Missing translation dictionary entry: " + phrase);
}
assert.ok(i18n.includes("const DICTIONARY = Object.fromEntries(ROWS.map"));
assert.ok(menuCss.includes("@media(max-width:760px){.avm-hidden-nav,.avm-desktop-nav{display:none!important}}"),
  "Page navigation must collapse into the global drawer on phones only.");

for (const page of ["brand-strategy.html", "brand-os.html", "creative-studio.html"]) {
  const html = fs.readFileSync(page, "utf8");
  assert.ok(html.includes('id="forgot-password"'), page + " must expose password recovery.");
}
for (const script of ["brand-strategy.js", "brand-os.js", "creative-studio.js"]) {
  const js = fs.readFileSync(script, "utf8");
  assert.ok(js.includes("onboarding.resetPassword"), script + " must use the shared reset flow.");
}

assert.equal((pricing.match(/class="plan free-plan"/g) || []).length, 1, "Pricing must show exactly one Free plan card.");
assert.ok(menuJs.includes('["/marketing-studio.html#analytics", "Analytics", "chart"]'), "Analytics menu must deep-link into the live workspace analytics panel.");
assert.ok(marketingHtml.includes('<section id="analytics" class="panel analytics-panel">'), "Marketing Studio analytics section must expose a stable anchor.");
assert.ok(menuJs.includes('["/agents.html", "AI Agents · Admin", "bot"]'), "Admin-only agent manager must be labeled in navigation.");
assert.ok(menuJs.includes('["/billing.html", "Billing preview", "dollar"]'), "Demo billing page must be labeled as a preview.");
assert.ok(agentsHtml.includes("Administrator sign in"), "Agent Manager must remain clearly administrator-only.");

console.log("AIVANTA product quality checks: all assertions passed.");
