import test from "node:test";
import assert from "node:assert/strict";
import { credentialStatus, oauthAppStatus, renderReport } from "./platform-health.mjs";

test("distinguishes present credentials from verified connectivity", () => {
  const result = credentialStatus({ A: "secret", B: "secret" }, ["A", "B"]);
  assert.equal(result.status, "credentials_present_unverified");
  assert.match(result.detail, /not verified/);
});

test("reports missing credentials without exposing values", () => {
  const result = credentialStatus({ A: "private-value" }, ["A", "B"]);
  assert.equal(result.status, "missing_credentials");
  assert.doesNotMatch(JSON.stringify(result), /private-value/);
});

test("treats provider app configuration separately from per-user account tokens", () => {
  const ready = oauthAppStatus({ YOUTUBE_CLIENT_ID: "id", YOUTUBE_CLIENT_SECRET: "secret" }, "YouTube", ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"]);
  assert.equal(ready.status, "app_configured");
  assert.match(ready.detail, /each user's account connection is separate/);
  const missing = oauthAppStatus({ YOUTUBE_CLIENT_ID: "id" }, "YouTube", ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"]);
  assert.equal(missing.status, "missing_app_configuration");
  assert.match(missing.detail, /YOUTUBE_CLIENT_SECRET/);
  assert.doesNotMatch(JSON.stringify(missing), /private-value|secret/);
});

test("renders account-scoped OAuth explanation and publishing limitation", () => {
  const report = renderReport([{ name: "YouTube OAuth app configuration", status: "app_configured", detail: "Developer app credentials are present." }], new Date("2026-12-16T00:00:00Z"));
  assert.match(report, /AIVANTA Integration Diagnostics/);
  assert.match(report, /per-user tokens are stored in AIVANTA/);
  assert.match(report, /performs no content publishing/);
});
