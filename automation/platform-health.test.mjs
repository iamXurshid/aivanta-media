import test from "node:test";
import assert from "node:assert/strict";
import { credentialStatus, renderReport } from "./platform-health.mjs";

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

test("renders a clear diagnostics report and publishing limitation", () => {
  const report = renderReport([{ name: "Telegram", status: "healthy", detail: "Bot verified." }], new Date("2026-12-16T00:00:00Z"));
  assert.match(report, /AIVANTA Integration Diagnostics/);
  assert.match(report, /Telegram/);
  assert.match(report, /performs no content publishing/);
});
