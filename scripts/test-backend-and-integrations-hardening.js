"use strict";

// Offline/mocked regression tests for Area B (Backend) & Area D (Integrations) hardening.
// Zero real network, provider, or Supabase calls are made.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const key = crypto.randomBytes(32);

process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = key.toString("base64");
process.env.AIVANTA_MEDIA_HOSTS = "cdn.aivanta.test";
process.env.AIVANTA_PUBLISH_POLL_MS = "1";
process.env.URL = "https://aivanta-news.netlify.app";
process.env.TIKTOK_CLIENT_KEY = "tt-key";
process.env.TIKTOK_CLIENT_SECRET = "tt-secret";

function reply(body, status = 200, headers = {}) {
  return new Response(
    body === null ? null : typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body),
    { status, headers: { "content-type": "application/json", ...headers } }
  );
}

let passed = 0;
function ok(name) {
  passed++;
  console.log("  ok - " + name);
}

async function testVideoRenderWorkerOriginGuard() {
  const res = spawnSync(process.execPath, [path.join(root, "automation/video-render-worker.mjs")], {
    env: {
      ...process.env,
      SUPABASE_URL: "https://avzwtwbwzbzsbaknpoxm.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "dummy-service-key"
    },
    encoding: "utf8",
    timeout: 15000
  });
  assert.notEqual(res.status, 0, "video-render-worker must exit non-zero on non-production Supabase URL");
  const output = (res.stderr || "") + (res.stdout || "");
  assert.match(output, /not the production Supabase project/, "error must come from assertProductionSupabaseUrl");
  ok("video-render-worker.mjs blocks non-production SUPABASE_URL before any network call");
}

async function testYoutubeResumableUrlValidation() {
  delete require.cache[require.resolve("../netlify/functions/marketing-publish-worker.js")];
  const worker = require("../netlify/functions/marketing-publish-worker.js");
  const { youtubePublish } = worker.__test;

  const putCalls = [];
  global.fetch = async (input, options = {}) => {
    const url = String(input);
    const method = options.method || "GET";
    if (url === "https://cdn.aivanta.test/video.mp4") {
      assert.ok(options.signal, "media download must set AbortSignal timeout");
      return new Response(Buffer.from("00000018ftypmp42"), {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": "16" }
      });
    }
    if (url.startsWith("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable")) {
      assert.ok(options.signal, "YouTube init must set AbortSignal timeout");
      return new Response(null, { status: 200, headers: { location: "https://evil.example/steal-video" } });
    }
    putCalls.push({ url, method });
    return reply({ id: "should-not-happen" });
  };

  await assert.rejects(
    () => youtubePublish(
      { title: "Test", content: "Desc", media: [{ type: "video", url: "https://cdn.aivanta.test/video.mp4" }] },
      { access_token: "yt-tok" }
    ),
    /untrusted resumable upload URL/i
  );
  assert.equal(putCalls.length, 0, "must never PUT video bytes to an untrusted resumable URL");
  ok("youtubePublish rejects untrusted resumable upload Location URL before uploading bytes");

  // Valid resumable URL succeeds with timeout
  let putSignalSeen = false;
  global.fetch = async (input, options = {}) => {
    const url = String(input);
    if (url === "https://cdn.aivanta.test/video.mp4") {
      return new Response(Buffer.from("00000018ftypmp42"), {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": "16" }
      });
    }
    if (url.startsWith("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable")) {
      return new Response(null, {
        status: 200,
        headers: { location: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc123" }
      });
    }
    if (url === "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc123") {
      putSignalSeen = Boolean(options.signal);
      return reply({ id: "yt-vid-1" });
    }
    throw new Error("Unexpected fetch: " + url);
  };
  const ytRes = await youtubePublish(
    { title: "Test", content: "Desc", media: [{ type: "video", url: "https://cdn.aivanta.test/video.mp4" }] },
    { access_token: "yt-tok" }
  );
  assert.equal(ytRes.external_post_id, "yt-vid-1");
  assert.equal(putSignalSeen, true, "YouTube PUT upload must set AbortSignal timeout");
  ok("youtubePublish accepts trusted googleapis resumable upload URL with timeout");
}

async function testTiktokPublicPostIdArrayHandling() {
  const worker = require("../netlify/functions/marketing-publish-worker.js");
  const { tiktokPublish } = worker.__test;

  async function runTiktokWithStatus(statusData) {
    global.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/creator_info/query/")) {
        return reply({ data: { privacy_level_options: ["SELF_ONLY"] }, error: { code: "ok", message: "" } });
      }
      if (url.includes("/video/init/")) {
        return reply({ data: { publish_id: "pub_fallback_1" }, error: { code: "ok", message: "" } });
      }
      if (url.includes("/status/fetch/")) {
        return reply({ data: statusData, error: { code: "ok", message: "" } });
      }
      throw new Error("Unexpected fetch: " + url);
    };
    return tiktokPublish(
      {
        content: "TikTok test",
        account_handle: "@aivanta",
        platform_variant: { tiktok_privacy_level: "SELF_ONLY" },
        media: [{ type: "video", url: "https://cdn.aivanta.test/clip.mp4" }]
      },
      { access_token: "tt-tok" }
    );
  }

  const r1 = await runTiktokWithStatus({ status: "PUBLISH_COMPLETE", publicaly_available_post_id: ["71234567890"] });
  assert.equal(r1.external_post_id, "71234567890");
  assert.equal(r1.permalink, "https://www.tiktok.com/@aivanta/video/71234567890");
  ok("tiktokPublish unwraps non-empty publicaly_available_post_id array");

  const r2 = await runTiktokWithStatus({ status: "PUBLISH_COMPLETE", publicaly_available_post_id: [] });
  assert.equal(r2.external_post_id, "pub_fallback_1");
  assert.equal(r2.permalink, "https://www.tiktok.com/@aivanta/video/pub_fallback_1");
  ok("tiktokPublish falls back to publishId when publicaly_available_post_id is an empty array");
}

async function testTelegramValidationAndTimeout() {
  const worker = require("../netlify/functions/marketing-publish-worker.js");
  const { telegramPublish } = worker.__test;

  let called = false;
  global.fetch = async () => { called = true; return reply({ ok: true, result: {} }); };
  await assert.rejects(
    () => telegramPublish({ content: "   ", media: [] }, { bot_token: "tg-tok", chat_id: "@aivanta" }),
    /text is required/i
  );
  assert.equal(called, false, "empty Telegram text post must fail before network call");

  let signalSeen = false;
  global.fetch = async (input, options = {}) => {
    signalSeen = Boolean(options.signal);
    return reply({ ok: true, result: {} });
  };
  const res = await telegramPublish({ content: "Hello", media: [] }, { bot_token: "tg-tok", chat_id: "@aivanta" });
  assert.equal(signalSeen, true, "telegramPublish must set AbortSignal timeout");
  assert.equal(res.permalink, null, "permalink must be null when message_id is absent");
  ok("telegramPublish validates empty text, sets timeout, and guards missing message_id permalink");
}

async function testSocialOAuthCallbackTiktokOkAndErrorReset() {
  const prevCtx = process.env.AIVANTA_RUNTIME_CONTEXT;
  const prevUrl = process.env.SUPABASE_URL;
  process.env.AIVANTA_RUNTIME_CONTEXT = "production";
  process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
  try {
  delete require.cache[require.resolve("../netlify/functions/social-oauth-callback.js")];
  const cb = require("../netlify/functions/social-oauth-callback.js");

  const rawState = "test-state-tiktok-ok";
  const stateHash = crypto.createHash("sha256").update(rawState).digest("hex");
  let savedAccountBody = null;

  global.fetch = async (input, options = {}) => {
    const url = String(input);
    const method = options.method || "GET";
    if (url.includes("/rest/v1/social_oauth_states?") && method === "GET") {
      return reply([{
        state_hash: stateHash, user_id: "user-1", client_id: "client-1",
        provider: "tiktok", redirect_uri: "https://aivanta-news.netlify.app/.netlify/functions/social-oauth-callback",
        code_verifier: null
      }]);
    }
    if (url.includes("/rest/v1/social_oauth_states?") && method === "PATCH") {
      return reply([{ state_hash: stateHash }]);
    }
    if (url.includes("/rest/v1/workspace_clients?")) {
      return reply([{ id: "client-1", workspace_id: "ws-1", status: "active" }]);
    }
    if (url.includes("/rest/v1/workspace_members?")) {
      return reply([{ role: "owner" }]);
    }
    if (url === "https://open.tiktokapis.com/v2/oauth/token/") {
      return reply({
        data: { access_token: "tt-access", refresh_token: "tt-refresh", expires_in: 86400, open_id: "tt-open-1", scope: "user.info.basic,video.publish" },
        error: { code: "ok", message: "" }
      });
    }
    if (url.startsWith("https://open.tiktokapis.com/v2/user/info/")) {
      return reply({ data: { user: { open_id: "tt-open-1", display_name: "Aivanta TT", avatar_url: "https://cdn.aivanta.test/a.png" } } });
    }
    if (url.includes("/rest/v1/social_accounts?on_conflict=")) {
      savedAccountBody = JSON.parse(options.body);
      return reply([{ id: "acct-tt-1" }]);
    }
    if (url.includes("/rest/v1/")) return reply([]);
    throw new Error("Unexpected fetch: " + method + " " + url);
  };

  const res = await cb.handler({
    httpMethod: "GET",
    rawQuery: "code=auth-code-1&state=" + encodeURIComponent(rawState),
    headers: { host: "aivanta-news.netlify.app", cookie: "__Secure-aivanta_oauth_social=" + "b".repeat(43) }
  });
  assert.equal(res.statusCode, 302);
  assert.match(res.headers.Location, /social=connected/, "TikTok { error: { code: 'ok' } } must succeed");
  assert.equal(savedAccountBody.last_error_code, null, "reconnect must clear last_error_code");
  ok("social-oauth-callback accepts TikTok v2 error.code='ok' envelope and clears last_error_code on reconnect");
  } finally {
    process.env.AIVANTA_RUNTIME_CONTEXT = prevCtx;
    process.env.SUPABASE_URL = prevUrl;
  }
}

function testStructuralTimeoutsAndMetaErrorReset() {
  const metaCb = fs.readFileSync(path.join(root, "netlify/functions/meta-oauth-callback.js"), "utf8");
  assert.match(metaCb, /status:\s*"connected",\s*last_error_code:\s*null/, "meta-oauth-callback must clear last_error_code on reconnect");

  const payCheckout = fs.readFileSync(path.join(root, "netlify/functions/payment-checkout.js"), "utf8");
  const payFetches = (payCheckout.match(/\bfetch\s*\(/g) || []).length;
  const payTimeouts = (payCheckout.match(/AbortSignal\.timeout\(/g) || []).length;
  assert.equal(payFetches, payTimeouts, "every fetch() in payment-checkout.js must have AbortSignal.timeout");

  const smm = fs.readFileSync(path.join(root, "netlify/functions/social-media-manager.js"), "utf8");
  const smmFetches = (smm.match(/\bfetch\s*\(/g) || []).length;
  const smmTimeouts = (smm.match(/AbortSignal\.timeout\(/g) || []).length;
  assert.equal(smmFetches, smmTimeouts, "every fetch() in social-media-manager.js must have AbortSignal.timeout");
  const worker = require("../netlify/functions/marketing-publish-worker.js");
  const conflictRes = worker.__test.errorResult(Object.assign(new Error("Social account changed during token refresh; retry publishing."), { status: 409, retryable: true, code: "OAUTH_REFRESH_CONFLICT" }));
  assert.equal(conflictRes.outcome, "retry", "pre-publish OAuth CAS conflict must be retried, not permanently failed");
  assert.equal(conflictRes.code, "OAUTH_REFRESH_CONFLICT");
  ok("meta-oauth-callback clears last_error_code, fetch timeouts enforced, and OAuth CAS 409 conflict is retryable");
}

async function main() {
  console.log("Running Area B & D backend/integrations hardening tests...");
  await testVideoRenderWorkerOriginGuard();
  await testYoutubeResumableUrlValidation();
  await testTiktokPublicPostIdArrayHandling();
  await testTelegramValidationAndTimeout();
  await testSocialOAuthCallbackTiktokOkAndErrorReset();
  testStructuralTimeoutsAndMetaErrorReset();
  console.log("PASS: " + passed + " backend & integrations hardening tests passed.");
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
