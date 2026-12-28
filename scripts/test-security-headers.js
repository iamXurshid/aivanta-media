"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");

assert.match(toml, /^"\$schema"\s*=\s*"https:\/\/open-api\.netlify\.com\/netlify\.schema\.json"/m,
  "netlify.toml must declare the official Netlify JSON schema");
assert.match(toml, /Strict-Transport-Security\s*=\s*"max-age=31536000; includeSubDomains"/,
  "HSTS header must enforce HTTPS for at least 1 year");
assert.match(toml, /X-Content-Type-Options\s*=\s*"nosniff"/,
  "X-Content-Type-Options must be nosniff");
assert.match(toml, /X-Frame-Options\s*=\s*"DENY"/,
  "X-Frame-Options must prevent clickjacking");
assert.match(toml, /Referrer-Policy\s*=\s*"strict-origin-when-cross-origin"/,
  "Referrer-Policy must be strict-origin-when-cross-origin");
assert.match(toml, /Permissions-Policy\s*=\s*"[^"]*camera=\(\)[^"]*microphone=\(\)[^"]*geolocation=\(\)/,
  "Permissions-Policy must disable unused sensitive browser sensors");

// Ensure defense-in-depth 404 rules for internal paths remain intact
for (const internalPath of ["/docs/*", "/supabase/*", "/scripts/*", "/netlify/*", "/.github/*", "/*.sql"]) {
  assert.ok(toml.includes('from = "' + internalPath + '"'), "Internal path must remain blocked: " + internalPath);
}

console.log("Netlify security headers contract tests passed.");
