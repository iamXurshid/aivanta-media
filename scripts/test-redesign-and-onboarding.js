#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = rel => fs.readFileSync(path.join(root, rel), "utf8");

// 1. Complete Newsroom UI removal check across user-facing files
for (const file of ["marketing-studio.html", "marketing-studio.js", "workspace-shell.js", "marketing-ui.css", "site-menu.js", "i18n.js", "analytics.html", "analytics.js", "admin.html", "admin.css"]) {
  const text = read(file);
  assert.ok(!/newsroom/i.test(text), file + " must not contain Newsroom UI remnants");
}

// 2. Clean everyday-language navigation & admin/demo separation in site-menu.js
const siteMenu = read("site-menu.js");
for (const item of [
  'href: "/workflow.html?step=create", label: "Create"',
  'href: "/workflow.html?step=edit", label: "Edit"',
  'href: "/workflow.html?step=description", label: "Description"',
  'href: "/workflow.html?step=social", label: "Social Networks"',
  'href: "/profile.html", label: "Profile"',
  'href: "/ai-usage.html", label: "AI Usage"',
  'href: "/settings.html", label: "Settings"',
  'href: "/brand-os.html", label: "Branding"'
]) {
  assert.ok(siteMenu.includes(item), "site-menu.js missing redesigned nav item: " + item);
}
for (const forbidden of ["/admin.html", "/billing-admin.html", "/agents.html", "/platform.html", "/billing.html", "/upgrade.html"]) {
  assert.ok(!siteMenu.includes('"' + forbidden + '"'), "user menu must not expose admin/demo route: " + forbidden);
}

// 3. Build allowlist includes onboarding-tutorial.js & onboarding-tutorial.css
const buildScript = read("scripts/build-public-site.js");
assert.ok(buildScript.includes('"onboarding-tutorial.js"'), "build-public-site.js must include onboarding-tutorial.js");
assert.ok(buildScript.includes('"onboarding-tutorial.css"'), "build-public-site.js must include onboarding-tutorial.css");

// 4. 9-step Interactive Onboarding Tutorial logic tests (new user vs existing user, persistence, Skip, Finish, Replay)
const tutorialCode = read("onboarding-tutorial.js");
const store = new Map();
const metaUpdates = [];
const sandbox = {
  window: {},
  document: { documentElement: { lang: "uz" }, body: { append() {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null, activeElement: null },
  location: { search: "", href: "https://aivanta.uz/marketing-studio.html", pathname: "/marketing-studio.html", hash: "" },
  history: { replaceState() {} },
  localStorage: {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k)
  },
  URL,
  URLSearchParams,
  requestAnimationFrame: cb => cb(),
  setTimeout: () => 0,
  console
};
sandbox.window = sandbox;
vm.runInNewContext(tutorialCode, sandbox);
const onb = sandbox.AIVANTA_ONBOARDING;
assert.equal(onb.TOTAL_STEPS, 9, "onboarding must have 9 steps");

// New user (created 5 mins ago, 0 accounts, 0 posts) -> MUST auto-open
const newUser = { id: "u-new-1", created_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(), user_metadata: {} };
assert.equal(onb.shouldAutoOpen({ user: newUser, accounts: [], posts: [] }), true, "new user must auto-open tutorial");

// Existing user (created 10 days ago with data) -> MUST NOT auto-open
const oldUser = { id: "u-old-1", created_at: new Date(Date.now() - 10 * 864e5).toISOString(), user_metadata: {} };
assert.equal(onb.shouldAutoOpen({ user: oldUser, accounts: [{ id: "a1" }], posts: [{ id: "p1" }] }), false, "existing user must not auto-open tutorial");

// User who already skipped in user_metadata -> MUST NOT auto-open
const skippedUser = { id: "u-skip-1", created_at: new Date().toISOString(), user_metadata: { aivanta_onboarding_v1: { status: "skipped", step: 2 } } };
assert.equal(onb.shouldAutoOpen({ user: skippedUser, accounts: [], posts: [] }), false, "skipped user must not be forced into tutorial again");

// User who completed in localStorage -> MUST NOT auto-open after reload
store.set("aivanta_onboarding_v1:u-done-1", JSON.stringify({ status: "completed", step: 8 }));
const doneUser = { id: "u-done-1", created_at: new Date().toISOString(), user_metadata: {} };
assert.equal(onb.shouldAutoOpen({ user: doneUser, accounts: [], posts: [] }), false, "completed user must not auto-open after reload");

// Explicit ?tutorial=1 replay param -> MUST open even for completed user
sandbox.location.search = "?tutorial=1";
assert.equal(onb.shouldAutoOpen({ user: doneUser, accounts: [], posts: [] }), true, "manual replay via ?tutorial=1 must open");
sandbox.location.search = "";

// 5. Home Getting Started checklist contract in workspace-shell.js
const ws = read("workspace-shell.js");
for (const phrase of [
  "Connect a social account",
  "Create your first content",
  "Set a publish time",
  "Track your results",
  "All setup steps completed",
  "Replay tutorial"
]) {
  assert.ok(ws.includes(phrase), "workspace-shell.js missing checklist/tutorial item: " + phrase);
}

// 6. UZ / RU / EN translations present in i18n.js & onboarding-tutorial.js
for (const lang of ["uz:", "ru:", "en:"]) {
  assert.ok(tutorialCode.includes(lang), "onboarding-tutorial.js missing language block: " + lang);
}
const i18n = read("i18n.js");
for (const phrase of [
  "Ijtimoiy tarmoqni ulang",
  "Birinchi kontentingizni yarating",
  "Nashr vaqtini belgilang",
  "Natijalaringizni kuzating",
  "Qo‘llanmani qayta ko‘rish"
]) {
  assert.ok(i18n.includes(phrase), "i18n.js missing Uzbek redesign translation: " + phrase);
}

console.log("PASS: AIVANTA redesign, Newsroom removal, 9-step onboarding tutorial, and Home checklist checks passed.");
