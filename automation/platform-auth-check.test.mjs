import test from "node:test";
import assert from "node:assert/strict";
import { runPlatformAuthChecks, renderAuthReport } from "./platform-auth-check.mjs";

test("checks optional shared YouTube, Facebook, Instagram and TikTok identity without publishing", async () => {
  const calls = [];
  const request = {
    async postForm(url) {
      calls.push(["POST", url]);
      return { access_token: "temporary-access" };
    },
    async getJson(url) {
      calls.push(["GET", url]);
      if (url.includes("youtube")) return { items: [{ id: "channel-1" }] };
      if (url.includes("page-1")) return { id: "page-1", name: "AIVANTA" };
      if (url.includes("ig-1")) return { id: "ig-1", username: "aivanta" };
      return { data: { user: { open_id: "tt-1" } } };
    },
  };
  const env = {
    YOUTUBE_CLIENT_ID: "id", YOUTUBE_CLIENT_SECRET: "secret", YOUTUBE_REFRESH_TOKEN: "refresh",
    FACEBOOK_PAGE_ID: "page-1", FACEBOOK_PAGE_ACCESS_TOKEN: "page-token",
    INSTAGRAM_USER_ID: "ig-1", INSTAGRAM_ACCESS_TOKEN: "ig-token",
    TIKTOK_ACCESS_TOKEN: "tt-token",
  };
  const results = await runPlatformAuthChecks(env, request);
  assert.equal(results.length, 4);
  assert.ok(results.every(item => item.status === "healthy"));
  assert.equal(calls.filter(call => call[0] === "POST").length, 1);
});

test("missing global tokens are optional and do not mean customer OAuth is disconnected", async () => {
  const results = await runPlatformAuthChecks({}, {
    async getJson() { throw new Error("must not call"); },
    async postForm() { throw new Error("must not call"); },
  });
  assert.ok(results.length === 4);
  assert.ok(results.every(item => item.status === "not_configured_optional"));
  assert.ok(results.every(item => /per account in AIVANTA/.test(item.detail)));
});

test("does not rotate a shared TikTok refresh token during diagnostics", async () => {
  const results = await runPlatformAuthChecks({ TIKTOK_REFRESH_TOKEN: "refresh-only" }, {
    async getJson() { throw new Error("must not call"); },
    async postForm() { throw new Error("must not call"); },
  });
  const tiktok = results.find(item => item.name.includes("TikTok"));
  assert.equal(tiktok.status, "credentials_present_unverified");
  assert.match(tiktok.detail, /rotating credentials/);
});

test("does not expose token values in the report", () => {
  const report = renderAuthReport([{ name: "TikTok", status: "healthy", detail: "Identity verified." }]);
  assert.doesNotMatch(report, /access-token|refresh-token/);
  assert.match(report, /do not publish/);
  assert.match(report, /per-user OAuth connections are stored separately/);
});
