#!/usr/bin/env node
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(REPO, rel), "utf8");

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log("PASS:", name);
  } catch (err) {
    console.error("FAIL:", name, "-", err.message);
    process.exitCode = 1;
  }
}

test("1. netlify.toml enforces X-Frame-Options, HSTS, and Permissions-Policy", () => {
  const toml = read("netlify.toml");
  assert.match(toml, /X-Frame-Options\s*=\s*"DENY"/);
  assert.match(toml, /Strict-Transport-Security\s*=\s*"max-age=31536000; includeSubDomains"/);
  assert.match(toml, /Permissions-Policy\s*=/);
  assert.match(toml, /X-Content-Type-Options\s*=\s*"nosniff"/);
});

test("2. social.js guards postCard against undefined/null post_type", () => {
  const js = read("social.js");
  assert.ok(js.includes("String(p.post_type||'post')"), "postCard must coerce missing post_type safely");
});

test("3. social.js guards navigate('profile') against null state.profile", () => {
  const js = read("social.js");
  assert.ok(!js.includes("$('profileView').dataset.username!==state.profile.username"), "Unchecked state.profile.username access must be removed");
  assert.ok(js.includes("state.profile&&state.profile.username"), "navigate('profile') must check state.profile before reading username");
});

test("4. social.css gives .text-button an accessible >=36px touch target height", () => {
  const css = read("social.css");
  assert.match(css, /\.text-button\{[^}]*min-height:\s*36px/);
});

test("5. marketing-studio.html provides #schedule-timezone defaulting to Asia/Tashkent", () => {
  const html = read("marketing-studio.html");
  assert.ok(html.includes('id="schedule-timezone"'), "#schedule-timezone select must exist");
  assert.ok(html.includes('<option value="Asia/Tashkent" selected>'), "Asia/Tashkent must be the selected default");
});

test("6. marketing-studio.js resolves datetime-local wall time in the selected IANA zone", () => {
  const js = read("marketing-studio.js");
  assert.ok(js.includes('const DEFAULT_TIMEZONE = "Asia/Tashkent"'), "DEFAULT_TIMEZONE must be Asia/Tashkent");
  assert.ok(js.includes("wallTimeInZoneToIso(localSchedule, activeTimeZone())"), "Schedule input must be converted using the selected IANA timezone");
  assert.ok(js.includes("sameWallMinute(zonedParts(epoch, timeZone), wall)"), "Conversion must validate the requested wall-clock time");
  assert.ok(js.includes("matches.length > 1"), "Ambiguous DST fold times must be rejected");
  assert.ok(js.includes("!matches.length"), "Nonexistent DST gap times must be rejected");
  assert.ok(!js.includes("new Date(localSchedule)"), "Browser-local Date parsing must not be used for selected-zone input");
  assert.ok(js.includes('tr("Schedule time must be in the future.")'), "Past-date error must be localized");
  assert.ok(js.includes('hour12: false'), "Date formatter must use 24-hour clock");
  assert.ok(js.includes("zonedParts(Date.now() + 60000, activeTimeZone())"), "Minimum schedule time must use the selected timezone");
  assert.ok(js.includes('el.min ='), "datetime-local input must set dynamic min attribute");
  assert.ok(!js.includes('$("publish-button").textContent = "Add to publishing queue"'), "Publish button reset must use tr()");
});

test("7. i18n.js translates workspace, billing, and scheduling labels in UZ and RU", () => {
  const i18n = read("i18n.js");
  for (const key of [
    "AIVANTA / WORKSPACE",
    "MARKETING WORKSPACE",
    "AIVANTA · WORKSPACE BILLING",
    "Time zone",
    "Schedule time must be in the future.",
    "Invalid schedule date.",
    "Add to publishing queue"
  ]) {
    assert.ok(i18n.includes('["' + key + '"'), "Missing i18n key: " + key);
  }
});

test("8. site-publish/ contains zero actual service_role JWTs or API secret keys", () => {
  const pubDir = path.join(REPO, "site-publish");
  const files = fs.readdirSync(pubDir).filter(f => fs.statSync(path.join(pubDir, f)).isFile());
  for (const f of files) {
    const content = fs.readFileSync(path.join(pubDir, f), "utf8");
    assert.ok(!/sk_live_[A-Za-z0-9]{16,}/.test(content), "Live Stripe key in " + f);
    assert.ok(!/-----BEGIN (RSA |EC )?PRIVATE KEY-----/.test(content), "Private key in " + f);
    assert.ok(!/eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]*c2VydmljZV9yb2xl/.test(content), "Encoded service_role JWT in " + f);
  }
});

if (!process.exitCode) {
  console.log("ALL " + passed + " ZERO-KNOWLEDGE AUDIT REGRESSION TESTS PASSED.");
}
