"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

const wsJs = read("workspace-shell.js");
const wsCss = read("workspace-shell.css");
const msJs = read("marketing-studio.js");
const msHtml = read("marketing-studio.html");
const mcCss = read("marketing-connections.css");
const mcJs = read("marketing-connections.js");
const mcHtml = read("marketing-connections.html");
const mktUiCss = read("marketing-ui.css");
const smCss = read("site-menu.css");
const smJs = read("site-menu.js");
const uiPolishCss = read("ui-polish.css");
const onbJs = read("onboarding-tutorial.js");
const onbCss = read("onboarding-tutorial.css");
const subHtml = read("subscription.html");
const billCss = read("billing.css");
const legalCss = read("legal.css");
const homeCss = read("home.css");

// 1. Sidebar navigation scrolls to real section & hides inactive panels
assert.match(wsCss, /\.av-workspace-panel\{display:none/, "inactive workspace panels must be hidden");
assert.match(wsCss, /\.av-workspace-panel\.is-active\{display:block\}/, "active workspace panel must be displayed");
assert.match(wsJs, /function scrollToElement\(/, "workspace shell must scroll to real section with sticky offset");
assert.match(wsJs, /show\(tab\.dataset\.workspaceTab,\s*\{\s*scroll:\s*true/, "clicking sidebar tab must scroll to section");

// 2. #calendar anchor and all nav anchors exist and resolve properly
assert.ok(wsJs.includes('id="calendar"'), "Schedule panel must expose id=calendar");
assert.match(wsJs, /if \(target === "calendar" \|\| target === "campaign-panel"\)\s*\{\s*return \{\s*tab:\s*"calendar",\s*target\s*\};/, "#calendar must resolve to calendar target");
for (const anchor of ["recent-posts-panel", "analytics", "copilot-panel", "content-composer", "campaign-panel"]) {
  assert.ok(msHtml.includes('id="' + anchor + '"'), "marketing-studio.html must define #" + anchor);
}
assert.match(msJs, /showFromHash\?\.\(location\.hash/, "marketing-studio boot must respect URL hash instead of clobbering it");

// 3. Sticky header height:auto on all screens + dynamic header height variable
assert.match(mcCss, /header\{min-height:68px;height:auto;/, "marketing-connections.css header must use height:auto");
assert.match(mktUiCss, /header,\.bar\{position:sticky;top:0;z-index:30;height:auto;min-height:68px;/, "marketing-ui.css sticky header must use height:auto");
assert.match(smCss, /header\.avm-header,header\.wrap\.avm-header,\.bar\.avm-header\{height:auto!important;/, "site-menu.css must enforce height:auto on wrapped headers");
assert.match(legalCss, /header\{min-height:76px;height:auto;/, "legal.css header must use height:auto");
assert.ok(smJs.includes("--av-header-height"), "site-menu.js must sync --av-header-height CSS variable");

// 4. Marketing connections OAuth readiness balanced grid
assert.match(mcCss, /#oauth-readiness\{display:flex;flex-direction:column;align-items:stretch/, "#oauth-readiness must stack vertically");
assert.match(mcCss, /#oauth-readiness-list\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/, "#oauth-readiness-list must use balanced 2-column grid");

// 5. Post schedule cards & filter buttons spacing
assert.match(wsCss, /\.av-filter-group\{display:flex;align-items:center;gap:8px/, "calendar filters must have gap spacing");
assert.match(wsCss, /\.av-calendar-card>div\{min-width:0;display:flex;flex-direction:column;gap:6px\}/, "calendar card title and metadata must stack with gap");

// 6. Onboarding tutorial highlight visibility & post-scroll positioning
assert.match(onbJs, /rect\.right <= 4 \|\| rect\.left >= vw - 4/, "onboarding isVisible must reject off-screen drawer targets");
assert.match(onbJs, /el\.closest\("\.av-workspace-nav"\) && window\.innerWidth <= 760/, "onboarding must ignore hidden mobile sidebar tabs");
assert.match(onbCss, /\.avo-spotlight:not\(\.is-visible\)\{box-shadow:none/, "hidden spotlight must not bleed box-shadow on centered steps");

// 7. Subscription cancel/keep spacing, textarea width & select styling
assert.ok(subHtml.includes('class="subscription-actions"'), "subscription.html must wrap cancel/keep buttons in .subscription-actions");
assert.match(billCss, /\.subscription-actions\{display:flex;flex-wrap:wrap;align-items:center;gap:12px/, "subscription cancel/keep buttons must have safe gap");
assert.match(billCss, /#subscription-workspace,#cancellation-reason\{[^}]*width:100%/, "subscription workspace select and feedback textarea must be styled full width");

// 8. Brand OS toolbar spacing
assert.match(mktUiCss, /\.toolbar\{display:flex;align-items:center;gap:14px;flex-wrap:wrap\}/, "shared .toolbar must be flex with gap");
assert.match(mktUiCss, /\.toolbar>a\{[^}]*min-height:44px/, "toolbar links must have proper spacing and touch height");

// 9. [hidden] CSS override fix
assert.ok(mcCss.includes("[hidden]{display:none!important}"), "marketing-connections.css must enforce [hidden]{display:none!important}");
assert.ok(mcCss.includes(".form:not([hidden]),.client-form:not([hidden])"), "marketing-connections.css must scope .form display:grid to :not([hidden])");
assert.ok(uiPolishCss.includes("[hidden]{display:none!important}"), "ui-polish.css must enforce [hidden]{display:none!important}");
assert.ok(billCss.includes("[hidden]{display:none!important}"), "billing.css must enforce [hidden]{display:none!important}");

// 10. Single coherent mobile menu (no duplicate Menu on marketing-studio)
assert.match(wsCss, /@media\(max-width:760px\)\{[\s\S]*?\.av-mobile-menu,\.av-workspace-nav,\.av-mobile-scrim\{display:none!important\}/, "duplicate mobile Menu button must be hidden on <=760px");

// 11. Breadcrumb & Create post bar layout
assert.match(wsCss, /\.av-workspace-bar\{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap/, "workspace bar must lay out breadcrumb and actions without collision");

// 12. Responsive touch targets
assert.match(mktUiCss, /\.account-pick input\[type="checkbox"\],\.check input\[type="checkbox"\]\{width:22px;height:22px/, "checkbox touch targets must be enlarged");
assert.match(homeCss, /footer a\{display:inline-flex;align-items:center;min-height:44px/, "homepage footer links must have 44px touch height on touch viewports");
assert.match(legalCss, /footer a,\.legal-nav a,\.legal-links a\{display:inline-flex;align-items:center;min-height:44px/, "legal/billing footer links must have 44px touch height on touch viewports");

// 13. Telegram setup accordion opens on hash/click
assert.ok(mcHtml.includes('id="telegram-setup"'), "marketing-connections.html must contain #telegram-setup details");
assert.match(mcJs, /function openTelegramSetup/, "marketing-connections.js must define openTelegramSetup()");
assert.match(mcJs, /a\[href="#telegram-setup"\]/, "marketing-connections.js must handle #telegram-setup link clicks");

console.log("PASS: Wave 5.0 P1 browser UI & navigation contract tests passed (all 13+ checks).");
