"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");

const studio = fs.readFileSync("marketing-studio.js", "utf8");
const home = fs.readFileSync("index.html", "utf8");
const i18n = fs.readFileSync("i18n.js", "utf8");
const menuCss = fs.readFileSync("site-menu.css", "utf8");

assert.ok((studio.match(/account_ids:\\s*accountIds/g) || []).length >= 4,
  "Every AI draft and publishing request must map the defined accountIds array.");
assert.doesNotMatch(studio, /\\baccount_ids\\s*,/,
  "No request may use an undefined account_ids shorthand.");
assert.match(studio, /async function generateAiDraft\\(/);
assert.match(studio, /async function generateCopilotDraft\\(/);

assert.match(home, /<li><b>8<\\/b><span>social platforms supported<\\/span><\\/li>/);
assert.match(i18n, /AIVANTA supports Instagram, Facebook, Threads, TikTok, YouTube, LinkedIn, X and Telegram\\./);
for (const phrase of ["All connected.", "Plans", "Reset password", "Forgot password?", "Token expired", "Connect your channels", "Analyze client ✦", "Generate with AI ✦"]) {
  assert.ok(i18n.includes('["' + phrase + '"'), "Missing translation dictionary entry: " + phrase);
}
assert.match(i18n, /const DICTIONARY = Object\\.fromEntries\\(ROWS\\.map/);

assert.ok(menuCss.includes(".avm-hidden-nav{display:none!important}"),
  "Page navigation must be replaced by the global drawer at all viewport widths.");

for (const page of ["brand-strategy.html", "brand-os.html", "creative-studio.html"]) {
  const html = fs.readFileSync(page, "utf8");
  assert.ok(html.includes('id="forgot-password"'), page + " must expose password recovery.");
}
for (const script of ["brand-strategy.js", "brand-os.js", "creative-studio.js"]) {
  const js = fs.readFileSync(script, "utf8");
  assert.ok(js.includes('onboarding.resetPassword(db,$("email").value)') ||
    js.includes('onboarding.resetPassword(db, $("email").value)'), script + " must use the shared reset flow.");
}
console.log("AIVANTA product quality checks: all assertions passed.");
