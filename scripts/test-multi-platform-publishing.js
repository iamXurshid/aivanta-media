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
  assert.ok(worker.includes('job.platform === "' + platform + '"'), "missing worker dispatch for " + platform);
}
for (const contract of ["threads_publish", "media_publish", "/post/publish/video/init/", "/post/publish/status/fetch/", "https://api.x.com/2/tweets", "https://api.linkedin.com/rest/posts", "AIVANTA_MEDIA_HOSTS", "tiktok_privacy_level", "LINKEDIN_API_VERSION", "review_required"]) {
  assert.ok(worker.includes(contract), "missing publishing contract: " + contract);
}
assert.ok(queue.includes("mp.approval_status in ('approved','not_required')"), "queue must preserve approval gates");
assert.ok(publisher.includes("approval_required") && publisher.includes("awaiting_approval"), "publisher must preserve approval gates");
assert.ok(worker.includes("Reconcile before retrying"), "ambiguous deliveries must not be blindly retried");
assert.ok(worker.includes("async function clientPolicy(job)"), "worker must re-check the live client approval policy before delivery");
assert.ok(worker.includes('status: "awaiting_approval"') && worker.includes("CLIENT_APPROVAL_REQUIRED"), "worker must return queued deliveries to approval when Copilot is enabled");
assert.ok(worker.includes("await holdForApproval(job)") && worker.indexOf("await holdForApproval(job)") < worker.indexOf("await deliver(job)"), "approval policy must be enforced before provider delivery");

console.log("Multi-platform publishing adapter contract tests passed.");
