"use strict";
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

const htmlFiles = fs.readdirSync(ROOT).filter((f) => f.endsWith(".html")).sort();
const cssFiles = fs.readdirSync(ROOT).filter((f) => f.endsWith(".css")).sort();

assert.ok(htmlFiles.length >= 23, "Expected all public HTML pages to be present, got " + htmlFiles.length);

// 1. Every HTML page must have a proper responsive viewport meta tag (without disabling zoom)
for (const file of htmlFiles) {
  const html = fs.readFileSync(path.join(ROOT, file), "utf8");
  assert.ok(
    /<meta\s+name=["']viewport["'][^>]*width=device-width/i.test(html),
    file + " is missing responsive viewport meta tag"
  );
  assert.ok(
    !/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/i.test(html),
    file + " must not disable user pinch-zoom"
  );
}

// 2. Every CSS file must have balanced { } braces (prevents silent media-query trapping like social.css L195)
for (const file of cssFiles) {
  const css = fs.readFileSync(path.join(ROOT, file), "utf8");
  const opens = (css.match(/\{/g) || []).length;
  const closes = (css.match(/\}/g) || []).length;
  assert.strictEqual(opens, closes, file + " has unbalanced CSS braces: {=" + opens + " }=" + closes);
}

// 3. Shared ui-polish.css invariants: iOS/iPadOS 16px input zoom prevention up to 1024px, media/dialog/table containment
const uiPolish = fs.readFileSync(path.join(ROOT, "ui-polish.css"), "utf8");
assert.ok(
  uiPolish.includes("@media(max-width:1024px)") && uiPolish.includes("font-size:16px!important"),
  "ui-polish.css must prevent iOS/iPadOS input zoom (16px) across phones and tablets (<=1024px)"
);
assert.ok(
  uiPolish.includes("max-width:calc(100vw - 24px)") && uiPolish.includes("max-height:calc(100dvh - 24px)"),
  "ui-polish.css must bound dialogs/modals within the viewport"
);
assert.ok(
  uiPolish.includes(":where(img,svg,canvas,video,iframe){max-width:100%}"),
  "ui-polish.css must constrain media/charts/SVGs within containers"
);
assert.ok(
  uiPolish.includes(":where(.table-wrap,.ba-table-wrap){max-width:100%;overflow-x:auto"),
  "ui-polish.css must ensure table wrappers scroll horizontally cleanly"
);

// 4. billing-admin.html must not use an inline grid-template-columns override that breaks mobile stacking
const billingAdmin = fs.readFileSync(path.join(ROOT, "billing-admin.html"), "utf8");
assert.ok(
  !billingAdmin.includes('style="grid-template-columns:'),
  "billing-admin.html must not hardcode inline grid-template-columns (breaks <=520px media queries)"
);
assert.ok(
  billingAdmin.includes(".ba-statement-filters") && billingAdmin.includes("@media(max-width:520px)"),
  "billing-admin.html must use responsive .ba-statement-filters class with mobile stacking"
);

// 5. social.css must protect 768px/820px topbar, .auth-card h2, .top-create-button, and mobile-nav
const socialCss = fs.readFileSync(path.join(ROOT, "social.css"), "utf8");
assert.ok(
  socialCss.includes("@media(max-width:1120px)") && socialCss.includes(".auth-card{grid-template-columns:1fr"),
  "social.css must stack .auth-card below 1120px so .auth-art h2 is never crushed"
);
assert.ok(
  socialCss.includes("@media(max-width:900px)") && socialCss.includes(".search-box{flex:1 1"),
  "social.css must keep .topbar and .search-box flexible at 768px-900px across UZ/RU/EN"
);
assert.ok(
  socialCss.includes(".top-create-button{"),
  "social.css must explicitly style .top-create-button in AIVANTA's dark theme"
);

// 6. marketing-studio.html must stack studio-grid, analytics-layout, campaign-form-grid, and analytics-grid
const studioHtml = fs.readFileSync(path.join(ROOT, "marketing-studio.html"), "utf8");
assert.ok(
  studioHtml.includes("@media(max-width:1024px){.studio-grid{grid-template-columns:1fr}}"),
  "marketing-studio.html must stack .studio-grid at <=1024px"
);
assert.ok(
  studioHtml.includes(".analytics-layout{grid-template-columns:1fr}") &&
    studioHtml.includes(".campaign-form-grid{grid-template-columns:1fr}") &&
    studioHtml.includes("@media(max-width:380px){.analytics-grid{grid-template-columns:1fr}}"),
  "marketing-studio.html must stack analytics and campaign grids on small viewports"
);

// 7. analytics.css and agents.css must use minmax(0, ...) grid tracks
const analyticsCss = fs.readFileSync(path.join(ROOT, "analytics.css"), "utf8");
const agentsCss = fs.readFileSync(path.join(ROOT, "agents.css"), "utf8");
assert.ok(analyticsCss.includes("repeat(4,minmax(0,1fr))"), "analytics.css must use minmax(0,1fr) for .stats");
assert.ok(agentsCss.includes("minmax(0,.85fr) minmax(0,1.4fr)"), "agents.css must use minmax(0,...) for .layout");

console.log("PASS: responsive regression structural checks passed across " + htmlFiles.length + " HTML pages and " + cssFiles.length + " CSS files.");
