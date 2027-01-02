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
  if (file !== "superadmin.html") assert.ok(html.includes("/i18n.js"), file + " missing /i18n.js");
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

// 4. Single source of truth menu order: brand, create, content, channels and results, account, Logout
const orderedMarkers = [
  'href: "/marketing-studio.html", label: "Home"',
  'href: "/brand-strategy.html", label: "Brand strategy"',
  'href: "/brand-os.html", label: "Branding"',
  'href: "/workflow.html?step=goal", label: "Create post"',
  'href: "/ai-chat.html", label: "AI Assistant"',
  'href: "/content-planner.html", label: "Content plan"',
  'href: "/content-calendar.html", label: "Calendar"',
  'href: "/content-manager.html", label: "Posts"',
  'href: "/media-library.html", label: "Media Library"',
  'href: "/marketing-connections.html", label: "Channels"',
  'href: "/marketing-studio.html#analytics", label: "Results"',
  'title: "ACCOUNT"',
  'href: "/profile.html", label: "Profile"',
  'href: "/plans.html", label: "Plans & billing"',
  'href: "/settings.html", label: "Settings"',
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
const { checkNavigationMenu, readNavigationConfig } = require("./navigation-contract");
const menuViolations = checkNavigationMenu(js, "site-menu.js");
assert.deepEqual(menuViolations, [], menuViolations.join("\n"));

function mutateMenu(change) {
  const config = readNavigationConfig(js);
  change(config);
  const start = js.indexOf("const NAV_CONFIG = {");
  const end = js.indexOf("window.AIVANTA_NAV_CONFIG = NAV_CONFIG;", start);
  return js.slice(0, start) + "const NAV_CONFIG = " + JSON.stringify(config) + ";\n  " + js.slice(end);
}
for (const [name, changed] of [
  ["duplicate CONTENT group", mutateMenu(c => c.groups.splice(1, 0, structuredClone(c.groups[2])))],
  ["ACCOUNT group before CONTENT", mutateMenu(c => c.groups.splice(2, 0, c.groups.pop()))],
  ["missing content item", mutateMenu(c => c.groups[2].items.splice(2, 1))],
  ["duplicate destination", mutateMenu(c => { c.groups[2].items[2].href = c.groups[2].items[1].href; })],
  ["separate Dashboard group", js.replace('    const lang = el(', '    const extra = el("div", { class: "avm-group avm-dashboard-sections" });\n    const lang = el(')]
]) assert.ok(checkNavigationMenu(changed, "site-menu.js").length > 0, "navigation contract must reject " + name);
assert.ok(checkNavigationMenu('window.AIVANTA_NAV_CONFIG = {};', "future-page.html").length > 0);

// 7. Scan every HTML page and every published frontend script, including JS-injected shells.
const { scanNavigation } = require("./navigation-contract");
const { PUBLIC_FILES, injectGlobalNavAssets } = require("./build-public-site");
const vm = require("node:vm");
const frontendScripts = [...new Set([
  ...PUBLIC_FILES.filter(f => f.endsWith(".js")),
  ...htmlFiles.flatMap(f => [...fs.readFileSync(path.join(root, f), "utf8").matchAll(/<script\b[^>]*\bsrc=["']\/?([^"'?#:]+\.js)(?:[?#][^"']*)?["']/gi)].map(m => m[1]))
])].filter(f => fs.existsSync(path.join(root, f)));
const navigationSources = [...new Set([...htmlFiles, ...frontendScripts])];
const violations = navigationSources.flatMap(f => {
  const source = fs.readFileSync(path.join(root, f), "utf8");
  return [...scanNavigation(source, f), ...(f === "site-menu.js" ? [] : checkNavigationMenu(source, f))];
});
assert.deepEqual(violations, [], "only the shared burger menu may provide site navigation:\n" + violations.join("\n"));

// Negative cases ensure the scanner itself detects each forbidden pattern.
for (const sample of [
  '<nav class="secondary"><a href="/plans.html">Plans</a></nav>',
  '<nav class="billing-tabs"><a href="/billing.html">Billing</a></nav>',
  '<div class="billing-tabs"></div>',
  '<aside><nav role="tablist"><button>One</button></nav></aside>',
  '<aside aria-label="Workspace navigation"></aside>',
  '<div class="app-sidebar"></div>',
  '<div id="av-workspace-nav"></div>',
  '<div role="navigation"></div>',
  '<nav role="tablist"><a href="/settings.html">Settings</a></nav>',
  '<div role="tablist"><a href="/billing.html">Billing</a></div>',
  'const n = document.createElement("nav");',
  'node.id = "av-workspace-nav";'
]) assert.ok(scanNavigation(sample, "future-page.html").length > 0, "scanner must reject: " + sample);
assert.ok(scanNavigation('<header><div class="co-actions"><a href="/content-calendar.html">Calendar</a><a href="/media-library.html">Media</a></div></header>', "future-page.html").length > 0,
  "scanner must reject secondary header link groups made of divs");
assert.ok(scanNavigation('<header class="co-header"><a href="/workflow.html?step=create">Create</a></header>', "future-page.html").length > 0,
  "scanner must reject even a single cross-page link in a Content Operations header");
assert.deepEqual(scanNavigation('<header class="co-header"><a class="co-brand" href="/marketing-studio.html">AIVANTA</a><div class="co-actions"><button id="calNewPostBtn">+ New post</button></div></header>', "future-page.html"), []);
assert.deepEqual(scanNavigation('<div class="views" role="tablist"><button role="tab">One</button></div>', "future-page.html"), []);
assert.deepEqual(scanNavigation('<aside class="notes"><p>Helpful notes</p></aside>', "future-page.html"), []);

// 8. A newly published page automatically receives the shared navigation and translations.
const newPage = '<!doctype html><html><head><title>New page</title></head><body><main>New</main></body></html>';
const injected = injectGlobalNavAssets(newPage, "future-page.html");
for (const asset of ['href="/site-menu.css"', 'src="/site-menu.js"', 'src="/i18n.js"']) {
  assert.equal(injected.split(asset).length - 1, 1, "new page must receive " + asset + " once");
}
assert.ok(injected.indexOf('src="/i18n.js"') < injected.indexOf('src="/site-menu.js"'), "translations must load before the menu");
assert.equal(injectGlobalNavAssets(injected, "future-page.html"), injected, "navigation injection must be idempotent");
assert.equal(injectGlobalNavAssets(newPage, "future-page.js"), newPage);
assert.match(buildJs, /fs\.writeFileSync\(path\.join\(out, f\),\s*injectGlobalNavAssets\(/, "public build must inject navigation into published HTML");
for (const f of PUBLIC_FILES.filter(f => f.endsWith(".html"))) {
  assert.ok(htmlFiles.includes(f), "published page missing: " + f);
  const built = injectGlobalNavAssets(fs.readFileSync(path.join(root, f), "utf8"), f);
  assert.equal(injectGlobalNavAssets(built, f), built, f + ": repeated injection changed the page");
}

// 9. Menu order, billing sub-items, and translations in Uzbek, Russian and English.
const navConfig = readNavigationConfig(js);
const allMenuItems = [...navConfig.groups.flatMap(g => [...g.items]), navConfig.logoutItem];
const labels = allMenuItems.flatMap(i => [i.label, ...[...(i.children || [])].map(c => c.label)]);
assert.equal(new Set(labels).size, labels.length, "a menu item must appear only once");
assert.equal(labels.filter(l => /workflow|edit|description/i.test(l)).length, 0, "the steps of a post belong inside Create post");
const plansItem = navConfig.groups.find(g => g.id === "account").items.find(i => i.key === "plans");
assert.deepEqual([...plansItem.children].map(c => [c.href, c.label]), [
  ["/subscription.html", "Subscription"],
  ["/ai-usage.html", "AI Usage"]
], "subscription and AI usage must be available under ACCOUNT > Plans & billing");

const rowsStart = js.indexOf("const ROWS = [");
const rowsEnd = js.indexOf("\n  ];", rowsStart);
const menuRows = vm.runInNewContext(js.slice(rowsStart, rowsEnd + "\n  ];".length) + "\nROWS");
const menuDictionary = new Map([...menuRows].map(r => [r[0], r]));
const menuLabels = [
  ...navConfig.groups.map(g => g.title),
  ...allMenuItems.map(i => i.label),
  ...allMenuItems.flatMap(i => i.children ? [...i.children].map(c => c.label) : []),
  "Menu", "Close menu", "Open menu", "Language"
];
for (const label of menuLabels) {
  const row = menuDictionary.get(label);
  assert.ok(row && row.length === 3 && row.every(v => typeof v === "string" && v.trim()), "menu label needs EN/UZ/RU translations: " + label);
  // Brand names that are identical in every language are exempt from the Cyrillic check.
  if (label !== "Creative Studio") assert.match(row[2], /[А-Яа-яЁё]/, "menu label needs Russian translation: " + label);
}
for (const phrase of ["Plans & billing", "Back to Settings", "Billing preview", "Upgrade preview", "Explore the demo using the controls above"]) {
  const i18n = fs.readFileSync(path.join(root, "i18n.js"), "utf8");
  const line = i18n.split("\n").find(l => l.trim().startsWith("[\"" + phrase + "\","));
  assert.ok(line, "missing central translation: " + phrase);
  const row = JSON.parse(line.trim().replace(/,$/, ""));
  assert.ok(row[1] && row[2] && row[0] !== row[1] && /[А-Яа-яЁё]/.test(row[2]), "incomplete translation: " + phrase);
}

console.log("PASS: all " + htmlFiles.length + " pages share the burger-only global navigation, exact 1-9 menu order, and zero-sidebar contract.");
