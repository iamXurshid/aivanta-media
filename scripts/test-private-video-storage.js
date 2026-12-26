"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function main() {
  // Video Library responses must never expose persisted public object URLs.
  // Rendered previews are created by the authenticated signed-URL helper only.
  const videosHandler = fs.readFileSync(path.join(__dirname, "../netlify/functions/videos.js"), "utf8");
  assert.match(videosHandler, /let videoUrl = null;/);
  assert.match(videosHandler, /createSignedVideoUrlForJob\(video, 300\)/);
  assert.doesNotMatch(videosHandler, /let videoUrl = video\.video_url/);
  const previous = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    fetch: global.fetch
  };
  process.env.SUPABASE_URL = "https://project.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-test-key";

  try {
    const storage = require("../netlify/functions/_shared/private-video-storage");
    assert.equal(storage.safeStoragePath("articles/a/video.mp4"), "articles/a/video.mp4");
    let active = 0, peak = 0;
    const ordered = await storage.mapWithConcurrency([0, 1, 2, 3, 4, 5], 2, async value => {
      active++;
      peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 2));
      active--;
      return value * 2;
    });
    assert.deepEqual(ordered, [0, 2, 4, 6, 8, 10]);
    assert.equal(peak, 2);
    for (const bad of ["", "../secret.mp4", "articles/../secret.mp4", "articles//video.mp4", "articles\\video.mp4", "https://evil.test/a.mp4"]) {
      assert.throws(() => storage.safeStoragePath(bad), /Invalid video storage path/);
    }

    let lastRequest;
    global.fetch = async (url, options = {}) => {
      lastRequest = { url: String(url), options };
      const objectPath = String(url).split("/object/sign/")[1];
      return {
        ok: true,
        status: 200,
        json: async () => ({ signedURL: "/object/sign/" + objectPath + "?token=temporary" }),
        headers: { get: () => "4" },
        arrayBuffer: async () => Uint8Array.from([1, 2, 3, 4]).buffer
      };
    };
    const signed = await storage.createSignedVideoUrl("articles/a/video.mp4", 9999);
    assert.equal(signed, "https://project.example/storage/v1/object/sign/aivanta-videos/articles/a/video.mp4?token=temporary");
    assert.match(lastRequest.url, /\/storage\/v1\/object\/sign\/aivanta-videos\/articles\/a\/video\.mp4$/);
    assert.equal(JSON.parse(lastRequest.options.body).expiresIn, 900);
    assert.equal(lastRequest.options.redirect, "error");
    assert.equal(lastRequest.options.headers.Authorization, "Bearer service-test-key");

    const legacyPreview = await storage.createSignedVideoUrlForJob({
      video_url: "https://project.example/storage/v1/object/public/aivanta-videos/legacy/old%20clip.mp4"
    }, 300);
    assert.match(legacyPreview, /^https:\/\/project\.example\/storage\/v1\/object\/sign\//);
    assert.match(lastRequest.url, /\/storage\/v1\/object\/sign\/aivanta-videos\/legacy\/old%20clip\.mp4$/);
    assert.equal(lastRequest.options.method, "POST");
    assert.equal(lastRequest.options.redirect, "error");
    await assert.rejects(() => storage.createSignedVideoUrlForJob({
      video_url: "https://project.example/storage/v1/object/public/aivanta-videos/%2e%2e/private.mp4"
    }), /invalid storage path/i);

    await storage.deleteVideoObject("articles/a/video.mp4");
    assert.equal(lastRequest.url, "https://project.example/storage/v1/object/aivanta-videos");
    assert.equal(lastRequest.options.method, "DELETE");
    assert.equal(lastRequest.options.redirect, "error");
    assert.equal(lastRequest.options.headers.Authorization, "Bearer service-test-key");
    assert.deepEqual(JSON.parse(lastRequest.options.body), { prefixes: ["articles/a/video.mp4"] });
    await assert.rejects(() => storage.deleteVideoObject("../outside.mp4"), /Invalid video storage path/);

    assert.equal(await storage.deleteVideoForJob({ id: "empty-legacy-record" }), false);
    await storage.deleteVideoForJob({ video_url: "https://project.example/storage/v1/object/public/aivanta-videos/legacy/old%20clip.mp4" });
    assert.equal(lastRequest.url, "https://project.example/storage/v1/object/aivanta-videos");
    assert.deepEqual(JSON.parse(lastRequest.options.body), { prefixes: ["legacy/old clip.mp4"] });
    assert.equal(lastRequest.options.redirect, "error");
    await assert.rejects(() => storage.deleteVideoForJob({
      video_url: "https://attacker.example/storage/v1/object/public/aivanta-videos/legacy.mp4"
    }), /not a trusted AIVANTA storage URL/);
    await assert.rejects(() => storage.deleteVideoForJob({
      video_url: "https://project.example/storage/v1/object/public/aivanta-videos/%2e%2e/private.mp4"
    }), /invalid storage path/i);
    await assert.rejects(() => storage.deleteVideoForJob({
      video_url: "https://project.example/storage/v1/object/public/aivanta-videos/a%2fb.mp4"
    }), /invalid storage path/);

    const bytes = await storage.downloadVideoForJob({ storage_path: "articles/a/video.mp4" });
    assert.deepEqual([...bytes], [1, 2, 3, 4]);
    assert.match(lastRequest.url, /\/storage\/v1\/object\/aivanta-videos\/articles\/a\/video\.mp4$/);
    assert.equal(lastRequest.options.headers.apikey, "service-test-key");
    assert.equal(lastRequest.options.redirect, "error");

    global.fetch = async () => ({
      ok: true, status: 200,
      json: async () => ({ signedURL: "https://attacker.example/object/sign/aivanta-videos/x?token=x" })
    });
    await assert.rejects(() => storage.createSignedVideoUrl("articles/a/video.mp4"), /untrusted signed video URL/);
    global.fetch = async () => ({
      ok: true, status: 200,
      json: async () => ({ signedURL: "/object/sign/aivanta-social/articles/a/video.mp4?token=x" })
    });
    await assert.rejects(() => storage.createSignedVideoUrl("articles/a/video.mp4"), /untrusted signed video URL/);

    global.fetch = async () => ({
      ok: true, status: 200,
      json: async () => ({ signedURL: "/object/sign/aivanta-videos/articles/other.mp4?token=x" })
    });
    await assert.rejects(() => storage.createSignedVideoUrl("articles/a/video.mp4"), /untrusted signed video URL/);

    global.fetch = async () => ({
      ok: true, status: 200,
      headers: { get: () => "99" },
      arrayBuffer: async () => new Uint8Array(99).buffer
    });
    await assert.rejects(() => storage.downloadVideoObject("articles/a/video.mp4", 10), /exceeds the upload size limit/);

    global.fetch = async () => ({
      ok: true, status: 200,
      headers: { get: () => null },
      arrayBuffer: async () => new Uint8Array([1]).buffer
    });
    await assert.rejects(() => storage.downloadVideoForJob({
      video_url: "https://attacker.example/storage/v1/object/public/aivanta-videos/x.mp4"
    }), /not a trusted AIVANTA storage URL/);

    global.fetch = async (url, options = {}) => {
      lastRequest = { url: String(url), options };
      return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => new Uint8Array([5]).buffer };
    };
    const legacyBytes = await storage.downloadVideoForJob({ video_url: "https://project.example/storage/v1/object/public/aivanta-videos/legacy/old%20clip.mp4" });
    assert.deepEqual([...legacyBytes], [5]);
    assert.equal(lastRequest.url, "https://project.example/storage/v1/object/aivanta-videos/legacy/old%20clip.mp4");
    assert.equal(lastRequest.options.headers.Authorization, "Bearer service-test-key");
    assert.equal(lastRequest.options.redirect, "error");
    await assert.rejects(() => storage.downloadVideoForJob({
      video_url: "https://project.example/storage/v1/object/public/aivanta-videos-evil/legacy.mp4"
    }), /not a trusted AIVANTA storage URL/);
    await assert.rejects(() => storage.downloadVideoForJob({
      video_url: "https://project.example/storage/v1/object/public/aivanta-videos/%2e%2e/private.mp4"
    }), /invalid storage path/i);
    await assert.rejects(() => storage.downloadVideoForJob({
      video_url: "https://project.example/storage/v1/object/public/aivanta-videos/folder%2fsecret.mp4"
    }), /invalid storage path/i);
    await assert.rejects(() => storage.downloadVideoForJob({
      video_url: "https://project.example/not-storage/v1/object/public/aivanta-videos/legacy.mp4"
    }), /not a trusted AIVANTA storage URL/);

    console.log("Private video storage tests passed.");
  } finally {
    global.fetch = previous.fetch;
    if (previous.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = previous.url;
    if (previous.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = previous.key;
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
