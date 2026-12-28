"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const pages = [
  "404.html", "admin.html", "agents.html", "analytics.html", "article.html",
  "billing-admin.html", "billing.html", "brand-os.html", "brand-strategy.html",
  "checkout.html", "creative-studio.html", "index.html", "marketing-connections.html",
  "marketing-studio.html", "plans.html", "platform.html", "pricing.html",
  "privacy.html", "reset-password.html", "social.html", "subscription.html",
  "terms.html", "upgrade.html"
];
const css = fs.readFileSync(path.join(root, "site-menu.css"), "utf8");
const js = fs.readFileSync(path.join(root, "site-menu.js"), "utf8");
for (const page of pages) {
  const html = fs.readFileSync(path.join(root, page), "utf8");
  assert.ok(html.includes("/site-menu.css"), page + " must load the shared navigation styles");
  assert.ok(html.includes("/site-menu.js"), page + " must load the shared navigation behavior");
}
assert.ok(js.includes('class: "avm-toggle"'), "shared menu toggle must be created on every page");
assert.ok(js.includes('class="avm-toggle-label">Menu</span>'), "desktop menu toggle must have a visible text label");
assert.ok(js.includes('"aria-expanded": "false"') && js.includes('toggle.setAttribute("aria-expanded", "true")'), "menu toggle must expose expanded state");
assert.ok(js.includes('if (event.key === "Escape")') && js.includes('event.key !== "Tab"'), "menu must support Escape and keyboard focus trapping");
for (const route of ["/marketing-studio.html", "/marketing-studio.html#recent-posts-panel", "/marketing-studio.html#calendar", "/creative-studio.html", "/marketing-connections.html", "/marketing-studio.html#analytics", "/marketing-studio.html#copilot-panel", "/plans.html", "/brand-strategy.html", "/brand-os.html"]) {
  assert.ok(js.includes(route), "global navigation missing " + route);
}
assert.ok(js.includes('/marketing-studio.html#analytics'), "Analytics must deep-link into the live workspace panel");
assert.ok(!js.includes('"/agents.html"') && !js.includes('"/platform.html"'), "Admin-only pages must be separated from normal user navigation");
assert.ok(!js.includes('"/billing.html"') && !js.includes('"/upgrade.html"'), "Demo billing pages must not appear in normal user navigation");
const desktopStart = css.lastIndexOf("@media(min-width:761px){");
assert.ok(desktopStart >= 0, "desktop navigation rule must exist");
const desktop = css.slice(desktopStart);
assert.ok(desktop.includes(".avm-toggle,.avm-panel,.avm-overlay{display:none!important}"), "hamburger menu must be phone-only and hidden on tablet/desktop");
assert.ok(desktop.includes(".avm-tools{display:inline-flex!important}"), "desktop/tablet header language and account tools must remain visible");
assert.ok(desktop.includes(".avm-desktop-nav{display:inline-flex}"), "desktop/tablet long navigation must stay visible and responsive");
assert.ok(css.includes(".avm-panel.is-open") && css.includes(".avm-overlay.is-open"), "drawer and overlay need explicit open states");
assert.ok(css.includes("@media(max-width:760px){.avm-hidden-nav,.avm-desktop-nav{display:none!important}}"), "page nav must collapse into the drawer on phones only");
console.log("PASS: all 23 pages share the desktop/mobile navigation and accessible drawer contract.");
