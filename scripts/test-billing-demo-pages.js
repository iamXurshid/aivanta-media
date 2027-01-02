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
  ok(p + ": customers never see a demo label", () => assert.doesNotMatch(html, />[^<]*\bDEMO\b[^<]*</i));
  if (p === "billing") ok(p + ": shows the workspace plan and says that payment is closed", () => {
    assert.match(html, /data-plan-name/);
    assert.match(html, /Online payment is not open yet/);
    assert.doesNotMatch(html, /No plan \(demo\)/);
  });
  if (p === "subscription") ok(p + ": authenticated lifecycle controls", () => {
    assert.match(html, /subscription.js/);
    assert.match(html, /cancel-subscription/);
    assert.match(html, /reinstate-subscription/);
    assert.match(html, /subscription-history/);
  });
  else if (p === "checkout") ok(p + ": secure checkout form", () => {
    assert.match(html, /checkout-login-form/);
    assert.match(html, /payment-providers/);
    assert.match(html, /checkout.js/);
    assert.doesNotMatch(html, /card-number|<input[^>]+name="card/i);
  });
  else if (["pricing","plans"].includes(p)) ok(p + ": says that payment is closed and there is no activation fee", () => {
    assert.match(html, /Online payment is not open yet/);
    assert.match(html, /No activation fee/);
    assert.doesNotMatch(html, /\$(199|399)\b|Most popular/i);
  });
  ok(p + ": noindex", () => assert.match(html, /noindex,nofollow/));
  if (p !== "checkout" && p !== "subscription") ok(p + ": no payment form", () => assert.doesNotMatch(html, /<form|<input|card-number/i));
  if (["billing","upgrade"].includes(p)) ok(p + ": buttons disabled", () => {
    for (const b of html.match(/<button[^>]*>/g) || []) assert.match(b, /\sdisabled/);
  });
  ok(p + ": links to other demo pages resolve to published files", () => {
    for (const m of html.matchAll(/href="\/([a-z-]+\.html)"/g)) assert.ok(PUBLIC_FILES.includes(m[1]), m[1]);
  });
}
ok("billing.css published", () => assert.ok(PUBLIC_FILES.includes("billing.css")));
ok("checkout.js published", () => assert.ok(PUBLIC_FILES.includes("checkout.js")));
ok("subscription.js published", () => assert.ok(PUBLIC_FILES.includes("subscription.js")));
ok("billing admin page and script are published", () => {
  assert.ok(PUBLIC_FILES.includes("billing-admin.html"));
  assert.ok(PUBLIC_FILES.includes("billing-admin.js"));
});
ok("pricing and plans expose the Free Brand Profile tier", () => { for (const p of ["pricing", "plans"]) { const html = fs.readFileSync(p + ".html", "utf8"); for (const token of ["Free", "$0"]) assert.ok(html.includes(token), token); assert.match(html, /AI images, videos and publishing are in the paid plans/i); assert.match(html, /Create free account/); assert.match(html, /<li>1 brand<\/li>/); } });
ok("pricing and plans show the new three-tier catalog", () => { for (const p of ["pricing", "plans"]) { const html = fs.readFileSync(p + ".html", "utf8"); for (const token of ["$49", "$99", "$249", "Starter", "Growth", "Business"]) assert.ok(html.includes(token), token); } });
ok("pricing and plans show exact usage limits", () => { for (const p of ["pricing", "plans"]) { const html = fs.readFileSync(p + ".html", "utf8"); for (const token of ["10 AI videos", "50 AI images", "30 Stories", "30 AI videos", "150 AI images", "90 Stories", "80 AI videos", "400 AI images", "240 Stories"]) assert.ok(html.includes(token), token); } });

ok("global site menu exposes pricing on every public HTML page", () => {
  const htmlFiles = fs.readdirSync(".").filter(name => name.endsWith(".html") && name !== "superadmin.html");
  for (const name of htmlFiles) {
    const html = fs.readFileSync(name, "utf8");
    assert.match(html, /site-menu\.js/, name + " must load the shared menu");
  }
  const menu = fs.readFileSync("site-menu.js", "utf8");
  assert.match(menu, /\/pricing\.html/);
  assert.match(menu, /Pricing & plans/);
});
ok("plan cards lead to the selected checkout", () => {
  for (const [page, plan] of [["pricing.html", "starter"], ["plans.html", "starter"]]) {
    const html = fs.readFileSync(page, "utf8");
    for (const tier of ["starter", "growth", "business"]) assert.ok(html.includes("/checkout.html?plan=" + tier), page + " " + tier);
  }
  const checkout = fs.readFileSync("checkout.html", "utf8");
  const checkoutJs = fs.readFileSync("checkout.js", "utf8");
  assert.match(checkout, /checkout-plan/);
  assert.match(checkoutJs, /new URLSearchParams/);
  assert.match(checkoutJs, /payment-providers/);
});

console.log("Billing demo page tests: " + passed + "/" + passed + " passed.");
