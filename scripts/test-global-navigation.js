"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const htmlFiles = fs.readdirSync(root).filter(f => f.endsWith(".html")).sort();
assert.ok(htmlFiles.length >= 27, "expected at least 27 HTML pages including workflow and account pages");

const js = fs.readFileSync(path.join(root, "site-menu.js"), "utf8");
const css = fs.readFileSync(path.join(root, "site-menu.css"), "utf8");
const buildJs = fs.readFileSync(path.join(root, "scripts/build-public-site.js"), "utf8");
const wsJs = fs.readFileSync(path.join(root, "workspace-shell.js"), "utf8");

// 1. Every HTML page loads the single shared burger navigation + CSS + i18n, and has no old permanent sidebar
for (const file of htmlFiles) {
  const html = fs.readFileSync(path.join(root, file), "utf8");
  assert.ok(html.includes("/site-menu.css"), file + " missing /site-menu.css");
  assert.ok(html.includes("/site-menu.js"), file + " missing /site-menu.js");
  assert.ok(html.includes("/i18n.js"), file + " missing /i18n.js");
  assert.ok(!/<aside[^>]*class=["'][^"']*(?:av-workspace-nav|side-rail|admin-sidebar)[^"']*["']/i.test(html), file + " must not contain old permanent sidebar markup");
}
assert.ok(!/<aside[^>]*class=["']av-workspace-nav["']/i.test(wsJs), "workspace-shell.js must not inject old permanent desktop sidebar");
assert.ok(buildJs.includes("injectGlobalNavAssets"), "build-public-site.js must auto-inject global navigation assets for future HTML pages");

// 2. Auth-only page uses minimal header mode
const resetHtml = fs.readFileSync(path.join(root, "reset-password.html"), "utf8");
assert.ok(resetHtml.includes('data-avm-mode="auth"'), "reset-password.html must declare minimal auth header mode");

// 3. Burger-only on ALL devices (Desktop, Tablet, Mobile) — no desktop horizontal nav bar
assert.ok(!css.includes(".avm-toggle,.avm-panel,.avm-overlay{display:none!important}"), "burger toggle must NOT be hidden on tablet/desktop");
assert.ok(!js.includes("avm-desktop-nav"), "site-menu.js must not inject a separate desktop horizontal nav bar");
assert.ok(css.includes(".avm-hidden-nav{display:none!important}"), "legacy inline header nav must be hidden on all devices");
assert.ok(css.includes(".avm-panel.is-open") && css.includes(".avm-overlay.is-open"), "drawer and overlay need explicit open states");
assert.ok(js.includes('if (event.key === "Escape")') && js.includes('event.key !== "Tab"'), "menu must support Escape and keyboard focus trapping");

// 4. Single source of truth menu order: WORKFLOW (Create, Edit, Description, Social Networks), ACCOUNT (Profile, AI Usage, Settings), BRAND (Branding), Logout
const orderedMarkers = [
  'title: "WORKFLOW"',
  'href: "/ai-chat.html", label: "AIVANTA AI"',
  'href: "/workflow.html?step=create", label: "Create"',
  'href: "/workflow.html?step=edit", label: "Edit"',
  'href: "/workflow.html?step=description", label: "Description"',
  'href: "/workflow.html?step=social", label: "Social Networks"',
  'title: "ACCOUNT"',
  'href: "/profile.html", label: "Profile"',
  'href: "/ai-usage.html", label: "AI Usage"',
  'href: "/settings.html", label: "Settings"',
  'title: "BRAND"',
  'href: "/brand-os.html", label: "Branding"',
  'label: "Logout"'
];
let prevIdx = -1;
for (const marker of orderedMarkers) {
  const idx = js.indexOf(marker);
  assert.ok(idx > prevIdx, "global burger menu missing or out-of-order item: " + marker);
  prevIdx = idx;
}

// 5. Admin & demo pages remain excluded from normal user menu
for (const forbidden of ['"/admin.html"', '"/billing-admin.html"', '"/agents.html"', '"/platform.html"', '"/billing.html"', '"/upgrade.html"']) {
  assert.ok(!js.includes(forbidden), "normal user navigation must not expose " + forbidden);
}

// 6. No permanent workspace navigation may be generated on any public page.
for (const source of [wsJs, ...fs.readdirSync(root).filter(f => ["workspace-shell.js", "marketing-studio.js", "marketing-studio.html", "site-menu.js", ...htmlFiles].includes(f)).map(f => fs.readFileSync(path.join(root, f), "utf8"))]) {
  assert.ok(!/av-workspace-tabs|id=["']av-workspace-nav|aria-label=["']Workspace sections|<aside[^>]*class=["'][^"']*av-workspace-nav/i.test(source),
    "permanent workspace navigation must not reappear");
}
assert.deepEqual(
  [...js.matchAll(/\["(content|calendar|agents|social|analytics)",\s*"([^"]+)"\]/g)].map(m => m[1]),
  ["content", "calendar", "agents", "social", "analytics"],
  "shared burger menu must retain all Dashboard sections"
);
assert.ok(js.includes('/marketing-studio.html#') && js.includes('data-dashboard-section'), "Dashboard sections must be linked from the shared burger menu");

console.log("PASS: all " + htmlFiles.length + " pages share the burger-only global navigation, exact 1-9 menu order, and zero-sidebar contract.");
