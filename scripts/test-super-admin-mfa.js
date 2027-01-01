"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const auth = read("netlify/functions/super-admin-auth.js");
const shared = read("netlify/functions/_shared/super-admin-auth.js");
const api = read("netlify/functions/super-admin-api.js");
const ui = read("superadmin.js");
const html = read("superadmin.html");

assert.match(auth, /action: "auth\.login_succeeded"/, "password login must write a success audit event");
assert.match(auth, /checkBruteForce\(/, "password login must retain brute-force protection");
assert.match(auth, /recordAuthAttempt\(/, "password login must retain persistent attempt recording");
assert.match(shared, /BRUTE_FORCE_MAX_FAILURES/, "shared Super Admin auth must retain rate limiting");

for (const [name, source] of Object.entries({ auth, shared, api, ui, html })) {
  assert.doesNotMatch(source, /SUPER_ADMIN_REQUIRE_MFA|mfa_required|mfa_enroll|mfa_verify|MFA_REQUIRED|TOTP|totp|sa-mfa|Two-factor authentication/i,
    `${name} must not contain a Super Admin MFA flow`);
}

assert.match(ui, /Sign in to Control Center|gate\.submit/, "Super Admin UI must retain the password sign-in form");
assert.doesNotMatch(html, /sa-mfa|one-time-code|authenticator/i, "Super Admin HTML must not render an authenticator challenge");

console.log("Super Admin password-only auth and guarded-handler checks passed.");
