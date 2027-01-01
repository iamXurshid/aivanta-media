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
  if (["billing","upgrade"].includes(p)) ok(p + ": demo notice", () => assert.match(html, /Demo \/ test mode\./));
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
  else if (["pricing","plans"].includes(p)) ok(p + ": secure checkout notice", () => assert.match(html, /Secure checkout|SECURE CHECKOUT/));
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
ok("pricing and plans expose the Free Brand Profile tier", () => { for (const p of ["pricing", "plans"]) { const html = fs.readFileSync(p + ".html", "utf8"); for (const token of ["Free", "$0"]) assert.ok(html.includes(token), token); assert.match(html, /AI (?:strategy )?generation and publishing (?:not included|require a paid plan)/i); assert.match(html, /(?:Create free brand|Open free Brand Profile)/i); assert.match(html, /1(?: editable)? Brand Profile/); } });
ok("pricing and plans show the new three-tier catalog", () => { for (const p of ["pricing", "plans"]) { const html = fs.readFileSync(p + ".html", "utf8"); for (const token of ["$99", "$49", "$199", "$99", "$399", "$249", "Starter", "Growth", "Business"]) assert.ok(html.includes(token), token); } });
ok("pricing and plans show exact usage limits", () => { for (const p of ["pricing", "plans"]) { const html = fs.readFileSync(p + ".html", "utf8"); for (const token of ["10 AI videos", "50 AI images", "30 Stories", "30 AI videos", "150 AI images", "90 Stories", "80 AI videos", "400 AI images", "240 Stories"]) assert.ok(html.includes(token), token); } });

ok("global site menu exposes plans through Settings on every public HTML page", () => {
  const htmlFiles = fs.readdirSync(".").filter(name => name.endsWith(".html"));
  for (const name of htmlFiles) {
    const html = fs.readFileSync(name, "utf8");
    assert.match(html, /site-menu\.js/, name + " must load the shared menu");
  }
  const menu = fs.readFileSync("site-menu.js", "utf8");
  assert.match(menu, /key:\s*"settings",\s*href:\s*"\/settings\.html",\s*label:\s*"Settings"/);
  const settings = fs.readFileSync("settings.html", "utf8");
  assert.match(settings, /<a\b[^>]*href="\/plans\.html"[^>]*>/);
  assert.match(settings, /<a\b[^>]*href="\/subscription\.html"[^>]*>/);
  const aiUsage = fs.readFileSync("ai-usage.html", "utf8");
  assert.match(aiUsage, /<a\b[^>]*href="\/plans\.html"[^>]*>/);
  for (const page of ["settings.html", "ai-usage.html", "plans.html", "subscription.html", "pricing.html"]) {
    assert.ok(PUBLIC_FILES.includes(page), page + " must be published");
  }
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

ok("billing pages have no secondary navigation bar", () => {
  const { scanNavigation } = require("./navigation-contract");
  for (const p of pages) {
    const html = fs.readFileSync(p + ".html", "utf8");
    assert.doesNotMatch(html, /billing-tabs|aria-label=["']Billing (?:demo )?pages["']/i, p + " must not contain billing navigation tabs");
    assert.deepEqual(scanNavigation(html, p + ".html"), [], p + " must not contain secondary navigation");
    if (p !== "checkout") assert.match(html, /<p class="billing-back"><a href="\/settings\.html">/, p + " must link back to Settings");
  }
  for (const sample of [
    '<nav class="billing-tabs"><a href="/pricing.html">Pricing</a></nav>',
    '<nav aria-label="Billing"><a href="/pricing.html">Pricing</a><a href="/plans.html">Plans</a></nav>',
    '<div role="tablist"><a href="/pricing.html">Pricing</a><a href="/plans.html">Plans</a></div>'
  ]) assert.ok(scanNavigation(sample, "plans.html").length > 0, "secondary billing navigation must fail");
});
ok("billing access is preserved in the burger menu and Settings", () => {
  const menu = fs.readFileSync("site-menu.js", "utf8");
  const settings = fs.readFileSync("settings.html", "utf8");
  for (const p of ["plans", "subscription"]) assert.ok(menu.includes('{ href: "/' + p + '.html", label:'), "burger menu missing " + p);
  for (const p of pages) assert.ok(settings.includes('href="/' + p + '.html"'), "Settings missing link to " + p);
});

console.log("Billing demo page tests: " + passed + "/" + passed + " passed.");
