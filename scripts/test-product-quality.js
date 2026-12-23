"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");

const studio = fs.readFileSync("marketing-studio.js", "utf8");
const home = fs.readFileSync("index.html", "utf8");
const i18n = fs.readFileSync("i18n.js", "utf8");
const menuCss = fs.readFileSync("site-menu.css", "utf8");
const authPages = ["brand-strategy.html", "brand-os.html", "creative-studio.html"];
const authScripts = ["brand-strategy.js", "brand-os.js", "creative-studio.js"];
const menuCss = fs.readFileSync("site-menu.css", "utf8");
const authPages = ["brand-strategy.html", "brand-os.html", "creative-studio.html"];
const authScripts = ["brand-strategy.js", "brand-os.js", "creative-studio.js"];

assert.ok((studio.match(/account_ids:\s*accountIds/g) || []).length >= 4,
  "Both Marketing Studio AI draft requests must map accountIds to the API's account_ids field.");
assert.doesNotMatch(studio, /\baccount_ids\s*,/,
  "No AI request may reference an undefined account_ids shorthand.");
assert.match(studio, /async function generateAiDraft\(/);
assert.match(studio, /async function generateCopilotDraft\(/);
assert.match(home, /<li><b>8<\/b><span>social platforms supported<\/span><\/li>/);
assert.match(i18n, /AIVANTA supports Instagram, Facebook, Threads, TikTok, YouTube, LinkedIn, X and Telegram\./);
for (const phrase of ["All connected.", "Plans", "Reset password", "Forgot password?", "Token expired", "Connect your channels", "Analyze client ✦", "Generate with AI ✦"]) {
  assert.ok(i18n.includes('["' + phrase + '"'), "Missing translation dictionary entry: " + phrase);
}
assert.match(i18n, /const DICTIONARY = Object\.fromEntries\(ROWS\.map/);
console.log("AIVANTA product quality checks: 4 groups passed.");
