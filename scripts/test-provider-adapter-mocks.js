"use strict";

const assert = require("node:assert/strict");

process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_MEDIA_HOSTS = "media.test";
process.env.AIVANTA_PUBLISH_POLL_MS = "0";

const adapters = require("../netlify/functions/marketing-publish-worker.js").__test;
assert.ok(adapters, "worker must expose the private provider-adapter test seam");

const calls = [];
const jsonResponse = (body, status = 200, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (name) => headers[String(name).toLowerCase()] || null },
  json: async () => body,
  text: async () => JSON.stringify(body),
  arrayBuffer: async () => Buffer.from("mock-video-bytes")
});

async function withMockFetch(fn) {
  const originalFetch = global.fetch;
  calls.length = 0;
  global.fetch = async (url, options = {}) => {
    const target = String(url);
    const method = options.method || "GET";
    calls.push({ url: target, method, options });

    if (target === "https://media.test/video.mp4" || target === "https://media.test/image.jpg") {
      return jsonResponse({}, 200, { "content-type": target.endsWith(".mp4") ? "video/mp4" : "image/jpeg" });
    }
    if (target.includes("api.telegram.org")) {
      return jsonResponse({ ok: true, result: { message_id: 12345 } });
    }
    if (target.includes("youtube/v3/videos?uploadType=resumable")) {
      return jsonResponse({}, 200, { location: "https://upload.youtube.test/session/abc" });
    }
    if (target === "https://upload.youtube.test/session/abc") {
      return jsonResponse({ id: "yt-video-1" });
    }
    if (target === "https://api.x.com/2/tweets") {
      return jsonResponse({ data: { id: "x-post-1" } });
    }
    if (target.endsWith("/threads_publish")) {
      return jsonResponse({ id: "threads-post-1" });
    }
    if (target.endsWith("/threads")) {
      return jsonResponse({ id: "threads-container-1" });
    }
    if (target.includes("graph.threads.net") && target.includes("fields=id,permalink")) {
      return jsonResponse({ id: "threads-post-1", permalink: "https://threads.net/@test/post-1" });
    }
    if (target.endsWith("/feed")) {
      return jsonResponse({ id: "page-1_post-1" });
    }
    if (target.endsWith("/media_publish")) {
      return jsonResponse({ id: "ig-media-1" });
    }
    if (target.includes("graph.instagram.com") && target.endsWith("/media")) {
      return jsonResponse({ id: "ig-container-1" });
    }
    if (target.includes("graph.instagram.com") && target.includes("fields=id,permalink")) {
      return jsonResponse({ id: "ig-media-1", permalink: "https://instagram.com/p/mock1/" });
    }
    if (target.includes("/creator_info/query/")) {
      return jsonResponse({ data: { privacy_level_options: ["PUBLIC_TO_EVERYONE"] } });
    }
    if (target.endsWith("/video/init/")) {
      return jsonResponse({ data: { publish_id: "tt-publish-1" } });
    }
    if (target.endsWith("/status/fetch/")) {
      return jsonResponse({ data: { status: "PUBLISH_COMPLETE", publicaly_available_post_id: "tt-video-1" } });
    }
    throw new Error("Unexpected mocked provider request: " + method + " " + target);
  };
  try { return await fn(); }
  finally { global.fetch = originalFetch; }
}

async function main() {
  await withMockFetch(async () => {
    const telegram = await adapters.telegramPublish(
      { content: "Telegram test", external_account_id: "@aivanta_test" },
      { bot_token: "mock-token", chat_id: "@aivanta_test" }
    );
    assert.equal(telegram.external_post_id, "12345");
    assert.ok(calls.some(c => c.url.endsWith("/sendMessage")));
    assert.equal(JSON.parse(calls.find(c => c.url.endsWith("/sendMessage")).options.body).text, "Telegram test");

    const youtube = await adapters.youtubePublish(
      { title: "YouTube test", content: "Video description", media: [{ type: "video", mime_type: "video/mp4", url: "https://media.test/video.mp4" }] },
      { access_token: "mock-token" }
    );
    assert.equal(youtube.external_post_id, "yt-video-1");
    assert.ok(calls.some(c => c.url.includes("youtube/v3/videos?uploadType=resumable")));
    assert.ok(calls.some(c => c.method === "PUT" && c.url.includes("upload.youtube.test")));

    const x = await adapters.xPublish({ content: "X contract test" }, { access_token: "mock-token" });
    assert.equal(x.external_post_id, "x-post-1");
    assert.ok(calls.some(c => c.url === "https://api.x.com/2/tweets"));

    const threads = await adapters.threadsPublish(
      { content: "Threads contract test", external_account_id: "threads-user-1", media: [] },
      { access_token: "mock-token", user_id: "threads-user-1" }
    );
    assert.equal(threads.external_post_id, "threads-post-1");
    assert.ok(calls.some(c => c.url.endsWith("/threads")));
    assert.ok(calls.some(c => c.url.endsWith("/threads_publish")));

    const facebook = await adapters.facebookPublish(
      { content: "Facebook contract test", external_account_id: "page-1", media: [] },
      { access_token: "mock-token", page_id: "page-1" }
    );
    assert.equal(facebook.external_post_id, "page-1_post-1");
    assert.ok(calls.some(c => c.url.endsWith("/page-1/feed")));

    const instagram = await adapters.instagramPublish(
      { content: "Instagram contract test", external_account_id: "ig-user-1", media: [{ type: "image", mime_type: "image/jpeg", url: "https://media.test/image.jpg" }] },
      { access_token: "mock-token", instagram_user_id: "ig-user-1", login_type: "instagram_login" }
    );
    assert.equal(instagram.external_post_id, "ig-media-1");
    assert.ok(calls.some(c => c.url.endsWith("/ig-user-1/media")));
    assert.ok(calls.some(c => c.url.endsWith("/ig-user-1/media_publish")));

    const tiktok = await adapters.tiktokPublish(
      { content: "TikTok contract test", external_account_id: "tt-user-1", account_handle: "@aivanta", media: [{ type: "video", mime_type: "video/mp4", url: "https://media.test/video.mp4" }], platform_variant: { tiktok_privacy_level: "PUBLIC_TO_EVERYONE" } },
      { access_token: "mock-token", username: "aivanta" }
    );
    assert.equal(tiktok.external_post_id, "tt-video-1");
    assert.ok(calls.some(c => c.url.endsWith("/creator_info/query/")));
    assert.ok(calls.some(c => c.url.endsWith("/video/init/")));
    assert.ok(calls.some(c => c.url.endsWith("/status/fetch/")));
  });

  const ambiguousHttp = adapters.errorResult(Object.assign(new Error("provider timeout"), { status: 503 }));
  assert.equal(ambiguousHttp.outcome, "ambiguous", "provider 5xx after a publish request must require reconciliation");
  const ambiguousNetwork = adapters.errorResult(new Error("socket hang up"));
  assert.equal(ambiguousNetwork.outcome, "ambiguous", "unknown provider outcome must require reconciliation");
  const rateLimited = adapters.errorResult(Object.assign(new Error("rate limited"), { status: 429 }));
  assert.equal(rateLimited.outcome, "retry", "provider 429 is a bounded retry outcome");
  const preflightRetry = adapters.errorResult(Object.assign(new Error("media download failed"), { retryable: true, status: 0, code: "MEDIA_DOWNLOAD_FAILED" }));
  assert.equal(preflightRetry.outcome, "retry", "pre-provider media download failures may be retried");

  console.log("Provider-specific mocked adapter contracts passed for Telegram, YouTube, X, Threads, Facebook, Instagram and TikTok.");
  console.log("Ambiguous provider outcomes are held for reconciliation; preflight/rate-limit retries remain classified separately.");
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
