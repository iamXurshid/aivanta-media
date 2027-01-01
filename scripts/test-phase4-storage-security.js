"use strict";
// Phase 4 storage security regression tests (no network, no database).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("../netlify/functions/_shared/storage-security");

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("PASS", name); }
  catch (e) { console.error("FAIL", name, e && e.message); process.exitCode = 1; }
}

const CLIENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const BASE = "https://proj.supabase.co";

(async () => {
  await test("TTL clamp keeps normal preview and publish lifetimes", () => {
    assert.equal(S.clampSignedUrlTtl(3600), 3600);
    assert.equal(S.clampSignedUrlTtl(21600, S.PUBLISH_TTL_SECONDS, S.PUBLISH_TTL_SECONDS), 21600);
    assert.equal(S.clampSignedUrlTtl(300), 300);
  });
  await test("TTL clamp reduces excessive lifetimes", () => {
    assert.equal(S.clampSignedUrlTtl(31536000), 3600);
    assert.equal(S.clampSignedUrlTtl(7 * 24 * 3600, S.PUBLISH_TTL_SECONDS), S.PUBLISH_TTL_SECONDS);
  });
  await test("TTL clamp replaces invalid lifetimes with the default", () => {
    for (const v of [undefined, null, 0, -5, NaN, "abc", Infinity]) assert.equal(S.clampSignedUrlTtl(v), 3600);
    assert.equal(S.clampSignedUrlTtl(undefined, S.PUBLISH_TTL_SECONDS, S.PUBLISH_TTL_SECONDS), 21600);
    assert.equal(S.clampSignedUrlTtl(1), 60);
  });
  await test("safe path accepts real AIVANTA path conventions", () => {
    for (const p of [CLIENT + "/uploads/a.jpg", CLIENT + "/social-media/a.mp4", CLIENT + "/video-scenes/a.mp4",
      CLIENT + "/music/a.mp3", CLIENT + "/video-renders/final.mp4", CLIENT + "/a.svg",
      "articles/" + CLIENT + "/1797315150836-" + OTHER + ".mp4"]) assert.equal(S.isSafeObjectPath(p), true, p);
  });
  await test("safe path rejects traversal, encoding and injection", () => {
    for (const p of ["", null, 42, "/a/b", CLIENT + "/../" + OTHER + "/a.jpg", CLIENT + "/./a.jpg", CLIENT + "//a.jpg",
      CLIENT + "/%2e%2e/a.jpg", CLIENT + "/a%2fb.jpg", CLIENT + "/a\\b.jpg", CLIENT + "/a.jpg?x=1", CLIENT + "/a.jpg#x",
      CLIENT + "/a\u0000.jpg", "single", CLIENT + "/"]) assert.equal(S.isSafeObjectPath(p), false, String(p));
  });
  await test("client ownership requires the exact client folder", () => {
    assert.equal(S.isClientOwnedPath(CLIENT, CLIENT + "/uploads/a.jpg"), true);
    assert.equal(S.isClientOwnedPath(CLIENT, OTHER + "/uploads/a.jpg"), false);
    assert.equal(S.isClientOwnedPath(CLIENT, CLIENT + "x/uploads/a.jpg"), false);
    assert.equal(S.isClientOwnedPath(CLIENT + "/uploads", CLIENT + "/uploads/a.jpg"), false);
    assert.equal(S.isClientOwnedPath("", "/a.jpg"), false);
    assert.equal(S.isClientOwnedPath(CLIENT, CLIENT + "/../" + OTHER + "/a.jpg"), false);
  });
  await test("encode refuses unsafe paths", () => {
    assert.equal(S.encodeStoragePath(CLIENT + "/uploads/a.jpg"), CLIENT + "/uploads/a.jpg");
    assert.throws(() => S.encodeStoragePath(CLIENT + "/../x.jpg"));
  });
  await test("signed URL response must target the same project, bucket and object", () => {
    const p = CLIENT + "/uploads/a.jpg";
    const rel = "/object/sign/aivanta-creative-assets/" + p + "?token=t";
    assert.equal(S.resolveSignedStorageUrl(BASE, "aivanta-creative-assets", p, rel), BASE + "/storage/v1" + rel);
    assert.equal(S.resolveSignedStorageUrl(BASE, "aivanta-creative-assets", p, "/storage/v1" + rel), BASE + "/storage/v1" + rel);
    assert.equal(S.resolveSignedStorageUrl(BASE, "aivanta-creative-assets", p, BASE + "/storage/v1" + rel), BASE + "/storage/v1" + rel);
    for (const bad of ["https://evil.example/storage/v1" + rel,
      "/object/sign/aivanta-videos/" + p + "?token=t",
      "/object/sign/aivanta-creative-assets/" + OTHER + "/uploads/a.jpg?token=t",
      "/object/public/aivanta-creative-assets/" + p,
      "/object/sign/aivanta-creative-assets/" + p,
      "http://proj.supabase.co/storage/v1" + rel, "", null]) {
      assert.throws(() => S.resolveSignedStorageUrl(BASE, "aivanta-creative-assets", p, bad), String(bad));
    }
  });

  // creative-media signedAssetUrl behaviour with a mocked fetch.
  const creative = require("../netlify/functions/_shared/creative-media");
  const realFetch = global.fetch;
  async function withFetch(impl, fn) {
    const calls = [];
    process.env.SUPABASE_URL = BASE;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
    global.fetch = async (url, opts) => { calls.push({ url, opts, body: JSON.parse(opts.body) }); return impl(url, opts); };
    try { return await fn(calls); } finally { global.fetch = realFetch; }
  }
  const okResponse = (p) => ({ ok: true, json: async () => ({ signedURL: "/object/sign/aivanta-creative-assets/" + p + "?token=t" }) });

  await test("signedAssetUrl keeps 1h preview and 6h publish lifetimes", async () => {
    const p = CLIENT + "/social-media/a.jpg";
    await withFetch(() => okResponse(p), async calls => {
      assert.equal(await creative.signedAssetUrl(p, 3600), BASE + "/storage/v1/object/sign/aivanta-creative-assets/" + p + "?token=t");
      await creative.signedAssetUrl(p);
      assert.deepEqual(calls.map(c => c.body.expiresIn), [3600, 21600]);
    });
  });
  await test("signedAssetUrl caps excessive lifetime and rejects unsafe path before any request", async () => {
    const p = CLIENT + "/social-media/a.jpg";
    await withFetch(() => okResponse(p), async calls => {
      await creative.signedAssetUrl(p, 99999999);
      assert.equal(calls[0].body.expiresIn, 21600);
      await assert.rejects(() => creative.signedAssetUrl(CLIENT + "/../" + OTHER + "/a.jpg", 3600));
      await assert.rejects(() => creative.signedAssetUrl(CLIENT + "/%2e%2e/a.jpg", 3600));
      assert.equal(calls.length, 1);
    });
  });
  await test("signedAssetUrl rejects a signed URL for another object or host", async () => {
    const p = CLIENT + "/social-media/a.jpg";
    await withFetch(() => ({ ok: true, json: async () => ({ signedURL: "/object/sign/aivanta-creative-assets/" + OTHER + "/x.jpg?token=t" }) }), async () => {
      await assert.rejects(() => creative.signedAssetUrl(p, 3600));
    });
    await withFetch(() => ({ ok: true, json: async () => ({ signedURL: "https://evil.example/storage/v1/object/sign/aivanta-creative-assets/" + p + "?token=t" }) }), async () => {
      await assert.rejects(() => creative.signedAssetUrl(p, 3600));
    });
  });

  await test("Creative Studio and Brand OS sign only client-owned paths through the shared helper", () => {
    for (const f of ["creative-studio.js", "brand-os.js"]) {
      const src = fs.readFileSync(path.join(__dirname, "../netlify/functions", f), "utf8");
      assert.match(src, /require\("\.\/_shared\/storage-security"\)/, f);
      assert.match(src, /async function signedUrl\(clientId,path\)\{\s*if\(!isClientOwnedPath\(clientId,path\)\)/, f);
      assert.match(src, /clampSignedUrlTtl\(PREVIEW_TTL_SECONDS\)/, f);
      assert.match(src, /resolveSignedStorageUrl\(/, f);
      assert.doesNotMatch(src, /signedUrl\((?:path|a\.storage_path|asset\.storage_path)\)/, f);
      assert.doesNotMatch(src, /object\/sign\/"\+BUCKET\+"\/"\+path/, f);
    }
  });
  await test("shared helper never reads or exposes a service key", () => {
    const src = fs.readFileSync(path.join(__dirname, "../netlify/functions/_shared/storage-security.js"), "utf8");
    assert.doesNotMatch(src, /SERVICE_ROLE|process\.env/);
  });
  console.log("phase4 storage security: " + passed + " passed" + (process.exitCode ? ", with failures" : ""));
})();
