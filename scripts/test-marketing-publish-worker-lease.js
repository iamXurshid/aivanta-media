"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = fs.readFileSync("netlify/functions/marketing-publish-worker.js", "utf8");

const holdStart = source.indexOf("async function holdForApproval(job)");
const finishStart = source.indexOf("async function finish(job, result)");
const handlerStart = source.indexOf("exports.handler = async");
assert.ok(holdStart >= 0 && finishStart > holdStart && handlerStart > finishStart, "worker functions must remain present");

const hold = source.slice(holdStart, finishStart);
assert.match(hold, /prefer:\s*"return=representation"/, "approval hold must return the updated publication row");
assert.match(hold, /updated\.length !== 1/, "approval hold must detect a lost lease");
assert.match(hold, /lease_expires_at=gt\./, "approval hold must reject expired leases");
assert.ok(hold.indexOf("return false") < hold.indexOf('rest("marketing_posts?'), "stale approval worker must not mutate the post");

const finish = source.slice(finishStart, handlerStart);
assert.match(finish, /outcome=in\.\(started,ambiguous\)/, "attempt finalization must not overwrite a terminal attempt result");
assert.match(finish, /prefer:\s*"return=representation"/, "publication finalization must return the updated row");
assert.match(finish, /updated\.length !== 1/, "publication finalization must detect a lost lease");
assert.match(finish, /lease_expires_at=gt\./, "publication finalization must reject expired leases");
assert.ok(finish.indexOf("return { lease_lost: true") < finish.indexOf('rest("marketing_posts?'), "stale publisher must not mark the parent post published");

const handler = source.slice(handlerStart);
assert.match(handler, /finalized\.lease_lost \? "review_required"/, "handler must surface stale-lease outcomes for reconciliation");
assert.match(handler, /held \? "awaiting_approval" : "review_required"/, "handler must not claim approval hold succeeded after lease loss");

console.log("Marketing publish worker lease ownership regression checks passed.");


// Provider contract matrix: every advertised publisher must be wired to the
// delivery dispatcher, refresh credentials before provider calls, and return
// a provider identifier so the publication can be reconciled safely.
const deliverStart = source.indexOf("async function deliver(job)");
const deliverEnd = source.indexOf("async function clientPolicy(job)");
assert.ok(deliverStart >= 0 && deliverEnd > deliverStart, "delivery dispatcher must remain present");
const deliver = source.slice(deliverStart, deliverEnd);
const supportedProviders = ["telegram", "youtube", "x", "threads", "facebook", "instagram", "tiktok"];
for (const provider of supportedProviders) {
  assert.ok(deliver.includes('job.platform === "' + provider + '"'), provider + " must be dispatched");
  assert.ok(source.includes("async function " + provider + "Publish("), provider + " adapter must exist");
  const adapterStart = source.indexOf("async function " + provider + "Publish(");
  const nextFunction = source.indexOf("\nasync function ", adapterStart + 1);
  const adapter = source.slice(adapterStart, nextFunction < 0 ? source.length : nextFunction);
  assert.ok(adapter.includes("external_post_id"), provider + " must expose a provider post identifier");
}
assert.ok(!deliver.includes('job.platform === "linkedin"'), "LinkedIn must not be advertised as enabled until wired into delivery");
assert.ok(source.includes("async function linkedinPublish("), "LinkedIn dormant adapter must remain visible to the audit");
assert.ok(deliver.indexOf("ensureFreshAccountCredentials(job)") < deliver.indexOf('job.platform === "telegram"'), "credentials must be refreshed before provider dispatch");
assert.ok(deliver.includes("assertAllowedPublishMediaUrl"), "all delivery media URLs must pass the allow-list guard");

// Retry classification is intentionally conservative: retry only when the
// request is known not to have been delivered; ambiguous provider outcomes
// require reconciliation to avoid duplicate posts.
const errorStart = source.indexOf("function errorResult(error)");
const errorEnd = source.indexOf("\nfunction sleep(", errorStart);
const errorResultSource = source.slice(errorStart, errorEnd);
assert.ok(errorResultSource.includes('if (status === 429) return { outcome: "retry"'), "rate limits must be retried");
assert.ok(errorResultSource.includes('if (status >= 500) return { outcome: "ambiguous"'), "provider 5xx responses must be reconciled");
assert.ok(errorResultSource.includes("PROVIDER_OUTCOME_UNKNOWN") && errorResultSource.includes('outcome: "ambiguous"'), "unknown network outcomes must not be blindly retried");
assert.ok(errorResultSource.includes("SOCIAL_CREDENTIALS_DECRYPTION_FAILED") && errorResultSource.includes('outcome: "failed"'), "credential decryption failures must not retry");
assert.ok(errorResultSource.includes('if (status === 424) return { outcome: "retry"'), "pre-delivery media or OAuth transient failures may retry");

console.log("Marketing publish provider contract matrix regression checks passed.");
