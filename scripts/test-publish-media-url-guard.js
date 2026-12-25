"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { assertAllowedPublishMediaUrl } = require("../netlify/functions/_shared/publish-media-url");

const env = {
  SUPABASE_URL: "https://project.supabase.co",
  AIVANTA_MEDIA_HOSTS: "cdn.example.com, uploads.example.net"
};
assert.equal(assertAllowedPublishMediaUrl("https://cdn.example.com/file.mp4?token=abc", "test", env).hostname, "cdn.example.com");
assert.equal(assertAllowedPublishMediaUrl("https://project.supabase.co/storage/file.png", "test", env).hostname, "project.supabase.co");
for (const url of [
  "http://cdn.example.com/file.mp4",
  "https://cdn.example.com.evil.test/file.mp4",
  "https://evil.example/file.mp4",
  "https://user:pass@cdn.example.com/file.mp4",
  "not a url"
]) {
  assert.throws(() => assertAllowedPublishMediaUrl(url, "test", env), error => error.status === 422);
}
assert.throws(() => assertAllowedPublishMediaUrl("https://project.supabase.co/a", "test", {
  SUPABASE_URL: "not a url", AIVANTA_MEDIA_HOSTS: ""
}), error => error.status === 422);

const worker = fs.readFileSync(path.join(__dirname, "../netlify/functions/marketing-publish-worker.js"), "utf8");
assert.match(worker, /for \(const item of mediaItems\(job\)\) assertAllowedPublishMediaUrl\(item\.url, job\.platform\)/,
  "all URL-consuming adapters must pass the central media-host guard");
assert.match(worker, /current = assertAllowedPublishMediaUrl\(new URL\(location, current\)\.toString\(\), "redirected media"\)/,
  "every redirect destination must be revalidated against the allowlist");

console.log("Publishing media URL allowlist tests passed.");
