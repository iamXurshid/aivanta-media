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
