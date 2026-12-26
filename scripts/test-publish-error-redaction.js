"use strict";

const assert = require("node:assert/strict");
const { sanitizeProviderErrorMessage } = require("../netlify/functions/_shared/publish-error-sanitizer");
const { __test } = require("../netlify/functions/marketing-publish-worker");

const raw = [
  "Provider rejected request.",
  "Authorization: Bearer abc.def.ghi",
  "access_token=secret-access",
  '"refresh_token":"secret-refresh"',
  "client_secret:secret-client",
  "https://provider.example/callback?access_token=secret-query&state=public",
  "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijk",
  "eyJabcdefghijk.eyJabcdefghijk.eyJabcdefghijk"
].join(" ");

const safe = sanitizeProviderErrorMessage(raw);
for (const secret of [
  "abc.def.ghi", "secret-access", "secret-refresh", "secret-client",
  "secret-query", "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijk",
  "eyJabcdefghijk.eyJabcdefghijk.eyJabcdefghijk"
]) assert.ok(!safe.includes(secret), "provider error leaked a credential: " + secret);
assert.ok(safe.includes("https://provider.example/callback"), "safe URL context should remain useful");
assert.ok(safe.includes("[REDACTED]"), "redaction marker should be visible");
assert.ok(sanitizeProviderErrorMessage("x".repeat(900)).length <= 500, "error text must be bounded");
assert.equal(sanitizeProviderErrorMessage("   "), "Provider rejected the request.");

const workerFailure = __test.errorResult(Object.assign(new Error(raw), { status: 401 }));
assert.equal(workerFailure.outcome, "failed");
assert.equal(workerFailure.message, safe, "worker must sanitize before persisting provider errors");

console.log("Publishing provider error redaction tests passed.");
