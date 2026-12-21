const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

// AUD-09: Brand Strategy re-syncs freshProfile and checks saved fields before printing "Brand profile loaded"
{
  const bs = read("brand-strategy.js");
  assert.ok(bs.includes("const PROFILE_FIELDS="), "brand-strategy.js must explicitly reset all profile fields");
  assert.ok(bs.includes("const freshProfile=p.client?.brand_profile||p.profile"), "brand-strategy.js must re-sync freshProfile on loadClient");
  assert.ok(bs.includes("const hasSavedFields=PROFILE_FIELDS.some"), "brand-strategy.js must check saved fields before showing loaded status");
}

// AUD-10: Delivery completion percentage never formats as NaN
{
  const ms = read("marketing-studio.js");
  assert.ok(ms.includes('typeof value === "string" ? value : Number(value || 0).toLocaleString()'), "marketing-studio.js fmt must pass through percentage strings");
  assert.ok(!ms.includes('(m.delivery_completion_rate || 0) + "%"'), "old NaN-causing concatenation must be removed");
}

// AUD-13: /analytics no longer calls retired 410 endpoints
{
  const anJs = read("analytics.js");
  const anHtml = read("analytics.html");
  assert.ok(!anJs.includes("/.netlify/functions/articles"), "analytics.js must not fetch retired 410 articles endpoint");
  assert.ok(!anJs.includes("/.netlify/functions/rss-monitor"), "analytics.js must not fetch retired 410 rss-monitor endpoint");
  assert.ok(anHtml.includes("/marketing-studio.html"), "analytics.html must link to Marketing Studio");
}

// AUD-14: Homepage AI agents links clarified
{
  const idx = read("index.html");
  assert.ok(!idx.includes("Meet the AI agents ↗"), "index.html must not mislead users with Meet the AI agents link to Marketing Studio");
}

// AUD-17: 404 page updated & social footer links wired
{
  const p404 = read("404.html");
  assert.ok(!p404.includes("INDEPENDENT AI &amp; TECH MEDIA"), "404.html must not show legacy newsroom header");
  assert.ok(!p404.includes('href="/admin.html"'), "404.html must not send regular visitors to /admin.html");
  const soc = read("social.html");
  assert.ok(soc.includes('<a href="/#how-it-works">About</a>'), "social.html footer About link must have href");
  assert.ok(soc.includes('<a href="/terms.html">Guidelines</a>'), "social.html footer Guidelines link must have href");
}

console.log("PASS: AUD-09, AUD-10, AUD-13, AUD-14, AUD-17 UI & analytics regression checks passed.");
