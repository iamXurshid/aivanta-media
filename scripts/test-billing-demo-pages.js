"use strict";
// Static checks for the billing demo pages and the public build allowlist.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { PUBLIC_FILES } = require("./build-public-site");
const pages = ["pricing", "plans", "billing", "upgrade", "checkout", "subscription"];
let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log("ok -", name); };
for (const p of pages) {
  const html = fs.readFileSync(p + ".html", "utf8");
  ok(p + ": in public allowlist", () => assert.ok(PUBLIC_FILES.includes(p + ".html")));
  ok(p + ": demo notice", () => assert.match(html, /Demo \/ test mode\./));
  ok(p + ": noindex", () => assert.match(html, /noindex,nofollow/));
  ok(p + ": no form or payment fields", () => assert.doesNotMatch(html, /<form|<input|stripe|paypal|card-number/i));
  ok(p + ": buttons disabled", () => { for (const b of html.match(/<button[^>]*>/g) || []) assert.match(b, /\sdisabled/); });
  ok(p + ": links to other demo pages resolve to published files", () => {
    for (const m of html.matchAll(/href="\/([a-z-]+\.html)"/g)) assert.ok(PUBLIC_FILES.includes(m[1]), m[1]);
  });
}
ok("billing.css published", () => assert.ok(PUBLIC_FILES.includes("billing.css")));
ok("pricing and plans label prices as proposals", () => { for (const p of ["pricing", "plans"]) assert.match(fs.readFileSync(p + ".html", "utf8"), /proposals/); });
ok("pricing and plans show usage limits", () => { for (const p of ["pricing", "plans"]) assert.match(fs.readFileSync(p + ".html", "utf8"), /Proposed usage limits/); });
ok("internal files stay out of allowlist", () => { for (const f of PUBLIC_FILES) assert.doesNotMatch(f, /^(docs|scripts|supabase|automation|netlify)\/|\.sql$|\.md$/); });
console.log("Billing demo page tests: " + passed + "/" + passed + " passed.");
