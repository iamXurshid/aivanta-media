"use strict";
const assert = require("assert");
const wiz = require("../onboarding-wizard.js");

// 1. Default state & Central Asia localization (UZ/RU/EN)
for (const lang of ["uz", "ru", "en"]) {
  assert.strictEqual(wiz.COPY[lang].steps.length, 10, "Must have 10 onboarding steps in " + lang);
}
assert.ok(wiz.CENTRAL_ASIA_MARKETS.some((m) => m.code === "UZ" && m.currency === "UZS" && m.timezone === "Asia/Tashkent"));
assert.ok(wiz.CENTRAL_ASIA_MARKETS.some((m) => m.code === "KZ" && m.currency === "KZT"));

// 2. Validation & 10-step transitions
let state = wiz.createDefaultState("uz");
assert.strictEqual(state.step, 1);
let r = wiz.nextStep(state);
assert.strictEqual(r.ok, true);
state = r.state;
assert.strictEqual(state.step, 2);

// Step 2 requires workspaceName
r = wiz.nextStep(state);
assert.strictEqual(r.ok, false);
state.workspaceName = "Samarkand Artisans";
r = wiz.nextStep(state);
assert.strictEqual(r.ok, true);
state = r.state;
assert.strictEqual(state.step, 3);

// Step 3 -> 4
r = wiz.nextStep(state);
assert.strictEqual(r.ok, true);
state = r.state;
// Step 4 requires brandName
r = wiz.nextStep(state);
assert.strictEqual(r.ok, false);
state.brandName = "Samarkand Silk";
for (let expected = 5; expected <= 10; expected++) {
  r = wiz.nextStep(state);
  assert.strictEqual(r.ok, true, "Transition to step " + expected + " failed: " + r.error);
  state = r.state;
  assert.strictEqual(state.step, expected);
}
assert.ok(state.generatedStrategy && state.generatedStrategy.weekly_pillars.length >= 4);
assert.strictEqual(state.generatedStrategy.currency, "UZS");

// 3. Back transition
state = wiz.prevStep(state);
assert.strictEqual(state.step, 9);

// 4. Logo validation
assert.strictEqual(wiz.validateLogoFile({ name: "logo.png", type: "image/png", size: 120000 }).valid, true);
assert.strictEqual(wiz.validateLogoFile({ name: "bad.exe", type: "application/octet-stream", size: 500 }).valid, false);
assert.strictEqual(wiz.validateLogoFile({ name: "huge.png", type: "image/png", size: 5 * 1024 * 1024 }).valid, false);

// 5. Persistence for Skip & Finish
const mem = new Map();
const fakeStorage = { setItem: (k, v) => mem.set(k, v), getItem: (k) => mem.get(k) };
wiz.skipWizard(fakeStorage);
assert.strictEqual(fakeStorage.getItem(wiz.STORAGE_KEYS.WIZARD_DONE), "skipped");
const done = wiz.finishWizard(state, fakeStorage);
assert.strictEqual(done.completed, true);
assert.strictEqual(fakeStorage.getItem(wiz.STORAGE_KEYS.WIZARD_DONE), "completed");

console.log("PASS test-onboarding-wizard (all 5 suites verified)");
