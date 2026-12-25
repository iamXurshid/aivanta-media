"use strict";

const assert = require("node:assert/strict");

process.env.SUPABASE_URL = "https://project.supabase.co";
process.env.AIVANTA_MEDIA_HOSTS = "cdn.example.test";

const { __test } = require("../netlify/functions/marketing-publish-worker.js");
const download = __test.downloadPublishMedia;
assert.equal(typeof download, "function", "worker must expose the media download validation seam");

function response(status, headers = {}, bytes = Buffer.from("test-bytes")) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headers[String(name).toLowerCase()] || null },
    arrayBuffer: async () => bytes
  };
}

async function withFetch(result, run) {
  const original = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    return typeof result === "function" ? result(url, options) : result;
  };
  try { return await run(requests); }
  finally { global.fetch = original; }
}

async function rejectsStatus(promise, status, pattern) {
  await assert.rejects(promise, error => error.status === status && pattern.test(error.message));
}

async function main() {
  await withFetch(response(200, { "content-type": "image/jpeg; charset=binary", "content-length": "9" }), async () => {
    const item = { url: "https://cdn.example.test/image.jpg?token=valid", type: "image", mime_type: "image/jpeg" };
    const result = await download(item, 1024, "test");
    assert.equal(result.mime, "image/jpeg");
    assert.equal(result.bytes.length, 9);
  });

  await withFetch(response(200, { "content-type": "video/mp4", "content-length": "9" }), async () => {
    const result = await download({ url: "https://cdn.example.test/video.mp4", type: "video", mime_type: "video/mp4" }, 1024, "test");
    assert.equal(result.mime, "video/mp4");
  });

  await withFetch(response(200, { "content-type": "text/html", "content-length": "9" }), async () => {
    await rejectsStatus(download({ url: "https://cdn.example.test/fake.jpg", type: "image", mime_type: "image/jpeg" }, 1024, "test"), 422, /Content-Type/);
  });

  await withFetch(response(200, { "content-type": "image/png", "content-length": "9" }), async () => {
    await rejectsStatus(download({ url: "https://cdn.example.test/mismatch.jpg", type: "image", mime_type: "image/jpeg" }, 1024, "test"), 422, /does not match/);
  });

  await withFetch(response(200, { "content-type": "application/octet-stream", "content-length": "9" }), async () => {
    await rejectsStatus(download({ url: "https://cdn.example.test/unknown", type: "image" }, 1024, "test"), 422, /unsupported or missing/);
  });

  await withFetch(response(200, { "content-type": "image/jpeg", "content-length": "2048" }), async requests => {
    await rejectsStatus(download({ url: "https://cdn.example.test/large.jpg", type: "image", mime_type: "image/jpeg" }, 1024, "test"), 422, /exceeds/);
    assert.equal(requests.length, 1);
  });

  await withFetch(response(200, { "content-type": "image/jpeg", "content-length": "3" }, Buffer.alloc(2048)), async () => {
    await rejectsStatus(download({ url: "https://cdn.example.test/large-body.jpg", type: "image", mime_type: "image/jpeg" }, 1024, "test"), 422, /between 1 byte/);
  });

  await withFetch(response(403), async requests => {
    await rejectsStatus(download({ url: "https://cdn.example.test/expired.jpg?token=expired", type: "image", mime_type: "image/jpeg" }, 1024, "test"), 422, /HTTP 403/);
    assert.equal(requests.length, 1, "expired signed media URL must fail before any provider upload request");
  });

  await withFetch(response(503), async () => {
    await assert.rejects(download({ url: "https://cdn.example.test/temporary.jpg", type: "image", mime_type: "image/jpeg" }, 1024, "test"),
      error => error.status === 424 && error.retryable === true);
  });

  console.log("Publishing media expiry, MIME, declared-size and actual-size checks passed.");
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
