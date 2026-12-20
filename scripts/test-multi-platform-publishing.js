"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const worker = fs.readFileSync("netlify/functions/marketing-publish-worker.js", "utf8");
const publisher = fs.readFileSync("netlify/functions/marketing-publisher.js", "utf8");
const queue = fs.readFileSync("supabase/migrations/202612180004_marketing_publishing_engine.sql", "utf8");
for (const adapter of ["telegramPublish", "youtubePublish", "instagramPublish", "facebookPublish", "threadsPublish", "tiktokPublish", "linkedinPublish", "xPublish"]) {
  assert.match(worker, new RegExp("async function " + adapter + "\\("), "missing adapter " + adapter);
}
for (const platform of ["instagram", "facebook", "threads", "tiktok", "linkedin", "x", "youtube", "telegram"]) {
  assert.match(worker, new RegExp('job\\.platform === "' + platform + '"'), "missing worker dispatch for " + platform);
}
assert.match(worker, /threads_publish/);
assert.match(worker, /media_publish/);
assert.match(worker, /post\\/publish\\/video\\/init/);
assert.match(worker, /post\\/publish\\/status\\/fetch/);
assert.match(worker, /api\\.x\\.com\\/2\\/tweets/);
assert.match(worker, /api\\.linkedin\\.com\\/rest\\/posts/);
assert.match(worker, /AIVANTA_MEDIA_HOSTS/);
assert.match(worker, /tiktok_privacy_level/);
assert.match(worker, /LINKEDIN_API_VERSION/);
assert.match(worker, /review_required/);
assert.match(queue, /approval_status in \\('approved','not_required'\\)/);
assert.match(publisher, /approval_required/);
assert.match(publisher, /awaiting_approval/);
assert.match(worker, /Reconcile before retrying/);
console.log("Multi-platform publishing adapter contract tests passed.");
