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
ok("pricing and plans show the new three-tier catalog", () => { for (const p of ["pricing", "plans"]) { const html = fs.readFileSync(p + ".html", "utf8"); for (const token of ["$99", "$49", "$199", "$99", "$399", "$249", "Starter", "Growth", "Business"]) assert.ok(html.includes(token), token); } });
ok("pricing and plans show exact usage limits", () => { for (const p of ["pricing", "plans"]) { const html = fs.readFileSync(p + ".html", "utf8"); for (const token of ["10 AI videos", "50 AI images", "30 Stories", "30 AI videos", "150 AI images", "90 Stories", "80 AI videos", "400 AI images", "240 Stories"]) assert.ok(html.includes(token), token); } });

ok("global site menu exposes pricing on every public HTML page", () => {
  const htmlFiles = fs.readdirSync(".").filter(name => name.endsWith(".html"));
  for (const name of htmlFiles) {
    const html = fs.readFileSync(name, "utf8");
    assert.match(html, /site-menu\.js/, name + " must load the shared menu");
  }
  const menu = fs.readFileSync("site-menu.js", "utf8");
  assert.match(menu, /\/pricing\.html/);
  assert.match(menu, /Pricing & plans/);
});
ok("plan cards lead to the selected demo checkout", () => {
  for (const [page, plan] of [["pricing.html", "starter"], ["plans.html", "starter"]]) {
    const html = fs.readFileSync(page, "utf8");
    for (const tier of ["starter", "growth", "business"]) assert.ok(html.includes("/checkout.html?plan=" + tier), page + " " + tier);
  }
  const checkout = fs.readFileSync("checkout.html", "utf8");
  assert.match(checkout, /new URLSearchParams\(location\.search\)/);
  assert.match(checkout, /checkout-plan-name/);
});

console.log("Billing demo page tests: " + passed + "/" + passed + " passed.");
