import test from "node:test";
import assert from "node:assert/strict";
import { runPlatformAuthChecks, renderAuthReport } from "./platform-auth-check.mjs";

test("checks YouTube, Meta and TikTok identity without publishing", async () => {
  const calls = [];
  const request = {
    async postForm(url, values) {
      calls.push(["POST", url]);
      return { access_token: "temporary-access" };
    },
    async getJson(url) {
      calls.push(["GET", url]);
      if (url.includes("youtube")) return { items: [{ id: "channel-1" }] };
      if (url.includes("facebook")) return { id: "page-1", name: "AIVANTA" };
      if (url.includes("instagram")) return { id: "ig-1", username: "aivanta" };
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

test("does not rotate a TikTok refresh token during diagnostics", async () => {
  const results = await runPlatformAuthChecks({ TIKTOK_REFRESH_TOKEN: "refresh-only" }, {
    async getJson() { throw new Error("must not call"); },
    async postForm() { throw new Error("must not call"); },
  });
  const tiktok = results.find(item => item.name.startsWith("TikTok"));
  assert.equal(tiktok.status, "credentials_present_unverified");
  assert.match(tiktok.detail, /rotating credentials/);
});

test("does not expose token values in the report", () => {
  const report = renderAuthReport([{ name: "TikTok", status: "healthy", detail: "Identity verified." }]);
  assert.doesNotMatch(report, /access-token|refresh-token/);
  assert.match(report, /do not publish/);
});
