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
const domNodes = [];
const makeDomNode = () => ({
  className: "", id: "", hidden: false, style: {}, dataset: {}, handlers: {},
  classList: { add() {}, remove() {} },
  setAttribute() {},
  addEventListener(type, handler) { this.handlers[type] = handler; },
  focus() {},
  getBoundingClientRect() { return { top: 0, right: 0, bottom: 0, left: 0, width: 0, height: 0 }; },
  closest() { return null; }
});
const sandbox = {
  window: {},
  document: {
    documentElement: { lang: "uz", clientWidth: 1280 },
    body: { append(...nodes) { domNodes.push(...nodes); } },
    createElement: makeDomNode,
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, activeElement: null
  },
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
  addEventListener() {},
  removeEventListener() {},
  innerWidth: 1280,
  innerHeight: 800,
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

// 4a. Exercise the actual tutorial controls and durable user-metadata persistence.
const completedUser = { id: "u-flow-complete", created_at: new Date().toISOString(), user_metadata: {} };
const completedDb = { auth: { updateUser: ({ data }) => {
  metaUpdates.push(data);
  completedUser.user_metadata = { ...completedUser.user_metadata, ...data };
  return Promise.resolve({ data: { user: completedUser } });
} } };
onb.open({ user: completedUser, db: completedDb });
assert.equal(onb.isOpen(), true, "open must display the tutorial");
assert.equal(onb.getCurrentStep(), 0, "tutorial must start at the welcome step");
onb.next();
assert.equal(onb.getCurrentStep(), 1, "Next must advance one step");
onb.back();
assert.equal(onb.getCurrentStep(), 0, "Back must return to the previous step");
for (let i = 0; i < 8; i++) onb.next();
assert.equal(onb.getCurrentStep(), 8, "Next must reach the final step");
onb.finish();
assert.equal(onb.isOpen(), false, "Finish must close the tutorial");
assert.equal(onb.getState(completedUser)?.status, "completed", "Finish must persist completed state");
assert.equal(completedUser.user_metadata.aivanta_onboarding_v1?.status, "completed",
  "completion must be written to durable Supabase user metadata");
assert.ok(metaUpdates.some(update => update.aivanta_onboarding_v1?.status === "completed"),
  "completion must call auth.updateUser");

const skippedFlowUser = { id: "u-flow-skip", created_at: new Date().toISOString(), user_metadata: {} };
const skippedFlowDb = { auth: { updateUser: ({ data }) => {
  metaUpdates.push(data);
  skippedFlowUser.user_metadata = { ...skippedFlowUser.user_metadata, ...data };
  return Promise.resolve({ data: { user: skippedFlowUser } });
} } };
onb.open({ user: skippedFlowUser, db: skippedFlowDb });
onb.next();
onb.skip();
assert.equal(onb.isOpen(), false, "Skip must close the tutorial immediately");
assert.equal(onb.getState(skippedFlowUser)?.status, "skipped", "Skip must persist skipped state");
assert.equal(skippedFlowUser.user_metadata.aivanta_onboarding_v1?.status, "skipped",
  "Skip must persist to durable Supabase user metadata");
assert.equal(onb.shouldAutoOpen({ user: skippedFlowUser, accounts: [], posts: [] }), false,
  "a skipped tutorial must not auto-open again");

const resumeUser = { id: "u-flow-resume", created_at: new Date().toISOString(), user_metadata: {} };
const resumeDb = { auth: { updateUser: ({ data }) => {
  metaUpdates.push(data);
  resumeUser.user_metadata = { ...resumeUser.user_metadata, ...data };
  return Promise.resolve({ data: { user: resumeUser } });
} } };
onb.open({ user: resumeUser, db: resumeDb });
onb.next();
onb.close();
assert.equal(onb.getState(resumeUser)?.status, "in_progress", "closing mid-tour must preserve progress");
assert.equal(onb.maybeStart({ user: resumeUser, db: resumeDb, accounts: [], posts: [] }), true,
  "an in-progress tutorial must resume on a later login");
assert.equal(onb.getCurrentStep(), 1, "resume must restore the last completed step");
onb.skip();

const reloadSandbox = {
  window: {},
  document: { documentElement: { lang: "uz" }, body: { append() {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null, activeElement: null },
  location: { search: "", href: "https://aivanta.uz/marketing-studio.html", pathname: "/marketing-studio.html", hash: "" },
  history: { replaceState() {} },
  localStorage: {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k)
  },
  URL, URLSearchParams, requestAnimationFrame: cb => cb(), setTimeout: () => 0, console
};
reloadSandbox.window = reloadSandbox;
vm.runInNewContext(tutorialCode, reloadSandbox);
assert.equal(reloadSandbox.AIVANTA_ONBOARDING.shouldAutoOpen({ user: completedUser, accounts: [], posts: [] }), false,
  "completed tutorial must not auto-open in a fresh page context");
assert.equal(reloadSandbox.AIVANTA_ONBOARDING.shouldAutoOpen({ user: skippedFlowUser, accounts: [], posts: [] }), false,
  "skipped tutorial must not auto-open in a fresh page context");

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
