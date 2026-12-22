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
  if (["billing","upgrade","subscription"].includes(p)) ok(p + ": demo notice", () => assert.match(html, /Demo \/ test mode\./));
  else ok(p + ": secure checkout notice", () => assert.match(html, /Secure checkout|SECURE CHECKOUT/));
  ok(p + ": noindex", () => assert.match(html, /noindex,nofollow/));
  if (p !== "checkout") ok(p + ": no form or payment fields", () => assert.doesNotMatch(html, /<form|<input|card-number/i));
  else ok(p + ": authenticated checkout form", () => { assert.match(html, /checkout-login-form/); assert.match(html, /payment-providers/); assert.match(html, /checkout.js/); assert.doesNotMatch(html, /card-number|<input[^>]+name="card/i); });
  if (["billing","upgrade","subscription"].includes(p)) ok(p + ": buttons disabled", () => { for (const b of html.match(/<button[^>]*>/g) || []) assert.match(b, /\sdisabled/); });
  ok(p + ": links to other demo pages resolve to published files", () => {
    for (const m of html.matchAll(/href="\/([a-z-]+\.html)"/g)) assert.ok(PUBLIC_FILES.includes(m[1]), m[1]);
  });
}
ok("billing.css published", () => assert.ok(PUBLIC_FILES.includes("billing.css")));\nok("checkout.js published", () => assert.ok(PUBLIC_FILES.includes("checkout.js")));
ok("pricing and plans show the new three-tier catalog", () => { for (const p of ["pricing", "plans"]) { const html = fs.readFileSync(p + ".html", "utf8"); for (const token of ["$99", "$49", "$199", "$399", "$249", "Starter", "Growth", "Business"]) assert.ok(html.includes(token), token); } });
ok("pricing and plans link each tier to checkout", () => { for (const p of ["pricing", "plans"]) { const html = fs.readFileSync(p + ".html", "utf8"); for (const plan of ["starter","growth","business"]) assert.ok(html.includes("/checkout.html?plan="+plan), plan); } });
ok("pricing and plans show exact usage limits", () => { for (const p of ["pricing", "plans"]) { const html = fs.readFileSync(p + ".html", "utf8"); for (const token of ["10 AI videos", "50 AI images", "30 Stories", "30 AI videos", "150 AI images", "90 Stories", "80 AI videos", "400 AI images", "240 Stories"]) assert.ok(html.includes(token), token); } });
console.log("Billing demo page tests: " + passed + "/" + passed + " passed.");
