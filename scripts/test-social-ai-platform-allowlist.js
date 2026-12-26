"use strict";

const assert = require("node:assert/strict");
const { __test } = require("../netlify/functions/social-ai-crud");

const { selectDraftPlatforms } = __test;

const unsupported = selectDraftPlatforms(["linkedin"], []);
assert.deepEqual(unsupported.error.unsupported_platforms, ["linkedin"]);
assert.ok(unsupported.error.supported_platforms.includes("instagram"));
assert.equal(unsupported.platforms, undefined);

const legacyOnly = selectDraftPlatforms(undefined, [
  { platform: "linkedin", status: "connected" }
]);
assert.deepEqual(legacyOnly.platforms, ["instagram"]);

const mixedLegacyAndSupported = selectDraftPlatforms(undefined, [
  { platform: "linkedin", status: "connected" },
  { platform: "youtube", status: "connected" },
  { platform: "x", status: "reauthorization_required" }
]);
assert.deepEqual(mixedLegacyAndSupported.platforms, ["youtube"]);

const supportedRequest = selectDraftPlatforms(["instagram", "youtube", "instagram"], []);
assert.deepEqual(supportedRequest.platforms, ["instagram", "youtube"]);

console.log("Social AI supported-platform allowlist checks passed.");
