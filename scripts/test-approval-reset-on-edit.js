"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const key = crypto.randomBytes(32);
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = key.toString("base64");

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}
const credentials = encrypt({ bot_token: "bot-token-test", chat_id: "@test" });

let db, sent, beforeRequest, forceClaim;
function reset() {
  db = {
    workspace_clients: [{ id: "client-1", workspace_id: "ws-1", status: "active", approval_required: true }],
    workspace_members: [{ workspace_id: "ws-1", user_id: "user-1", role: "owner" }],
    workspace_subscriptions: [{ workspace_id: "ws-1", plan_id: "growth", status: "active", grace_period_end: null }],
    social_accounts: [{ id: "acct-1", client_id: "client-1", platform: "telegram", status: "connected",
      external_account_id: "@test", access_token_ciphertext: credentials }],
    marketing_posts: [{
      id: "post-1", client_id: "client-1", campaign_id: null, title: "Launch", content: "Approved content",
      media: [], platform_variants: {}, content_type: "post", status: "scheduled",
      approval_status: "approved", approved_by: "user-1", approved_at: "2026-12-20T10:00:00.000Z",
      updated_at: "2026-12-20T10:00:00.000Z"
    }],
    marketing_publications: [{
      id: "pub-1", client_id: "client-1", post_id: "post-1", social_account_id: "acct-1", platform: "telegram",
      scheduled_at: "2026-12-21T10:00:00.000Z", status: "queued", lease_token: null, lease_expires_at: null,
      updated_at: "2026-12-20T10:00:00.000Z"
    }],
    marketing_publication_attempts: [], audit_events: [], marketing_campaigns: []
  };
  sent = []; beforeRequest = null; forceClaim = false;
}
const post = () => db.marketing_posts[0];
const pub = () => db.marketing_publications[0];

function matches(row, params) {
  for (const [field, filter] of params) {
    if (["select", "limit", "order", "offset"].includes(field)) continue;
    const value = row[field];
    if (filter.startsWith("eq.")) {
      if (String(value) !== filter.slice(3)) return false;
    } else if (filter.startsWith("not.eq.")) {
      if (String(value) === filter.slice(7)) return false;
    } else if (filter === "is.null") {
      if (value != null) return false;
    } else if (filter.startsWith("in.(")) {
      if (!filter.slice(4, -1).split(",").includes(String(value))) return false;
    } else if (filter.startsWith("gt.")) {
      if (!(Date.parse(value) > Date.parse(filter.slice(3)))) return false;
    } else {
      throw new Error("Unsupported mock filter: " + field + "=" + filter);
    }
  }
  return true;
}

function claim(force = false) {
  const p = pub(), m = post();
  if (!force) {
    if (p.status !== "queued" || !["approved", "not_required"].includes(m.approval_status)) return [];
    if (p.scheduled_at && Date.parse(p.scheduled_at) > Date.now()) return [];
  }
  Object.assign(p, { status: "publishing", lease_token: "lease-1", lease_expires_at: new Date(Date.now() + 240000).toISOString() });
  return [structuredClone({
    publication_id: p.id, client_id: p.client_id, post_id: p.post_id, social_account_id: p.social_account_id,
    platform: p.platform, attempt_number: 1, lease_token: p.lease_token, content: m.content, title: m.title,
    content_type: m.content_type, platform_variant: m.platform_variants?.[p.platform] || {}, media: m.media,
    external_account_id: "@test", account_name: "Test", credentials_ciphertext: credentials
  })];
}

let preclaimed = null;
global.fetch = async (input, options = {}) => {
  const url = new URL(String(input));
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : null;
  const reply = (data, status = 200) => new Response(data === null ? null : JSON.stringify(data), { status });
  if (beforeRequest) {
    const hook = beforeRequest;
    const result = await hook({ url, method, body });
    if (result) return result;
  }
  if (url.pathname === "/auth/v1/user") return reply({ id: "user-1" });
  if (url.hostname === "api.telegram.org") {
    sent.push(body);
    return reply({ ok: true, result: { message_id: 1 } });
  }
  if (!url.pathname.startsWith("/rest/v1/")) throw new Error("Unexpected request: " + method + " " + url.hostname + url.pathname);
  const table = url.pathname.slice("/rest/v1/".length);
  if (table === "rpc/aivanta_claim_marketing_publications") {
    if (preclaimed) { const jobs = preclaimed; preclaimed = null; return reply(jobs); }
    return reply(claim(forceClaim));
  }
  if (table === "rpc/aivanta_submit_marketing_draft") return reply({ message: "Not found" }, 404);
  if (!db[table]) throw new Error("Unexpected table: " + table);
  const rows = db[table].filter(row => matches(row, url.searchParams));
  const minimal = String(options.headers?.Prefer || "").includes("return=minimal");
  if (method === "GET") {
    const limit = Number(url.searchParams.get("limit") || rows.length);
    return reply(rows.slice(0, limit));
  }
  if (method === "PATCH") {
    for (const row of rows) Object.assign(row, structuredClone(body));
    return reply(minimal ? null : rows, minimal ? 204 : 200);
  }
  if (method === "POST") {
    const added = (Array.isArray(body) ? body : [body]).map((row, i) => ({ id: table + "-" + (db[table].length + i + 1), ...row }));
    db[table].push(...added);
    return reply(minimal ? null : added, minimal ? 204 : 201);
  }
  if (method === "DELETE") {
    db[table] = db[table].filter(row => !rows.includes(row));
    return reply(minimal ? null : rows, minimal ? 204 : 200);
  }
  throw new Error("Unsupported method " + method);
};

const { rest } = require("../netlify/functions/_shared/aivanta");
const publisher = require("../netlify/functions/marketing-publisher");
const worker = require("../netlify/functions/marketing-publish-worker");

const patchPost = (body, filter = "id=eq.post-1&client_id=eq.client-1") =>
  rest("marketing_posts?" + filter, { method: "PATCH", body: JSON.stringify(body) });
const call = body => publisher.handler({
  httpMethod: "PATCH", headers: { authorization: "Bearer test" },
  body: JSON.stringify({ post_id: "post-1", ...body })
});
async function runWorker() {
  const response = await worker.handler();
  assert.equal(response.statusCode, 200, response.body);
  return JSON.parse(response.body);
}
let count = 0;
async function test(name, fn) {
  reset();
  await fn();
  count++;
  console.log("ok - " + name);
}
function assertPending() {
  assert.equal(post().approval_status, "pending");
  assert.equal(post().approved_by, null);
  assert.equal(post().approved_at, null);
}

(async () => {
  for (const change of [
    { content: "Changed content" },
    { title: "Changed title" },
    { media: [{ type: "image", url: "https://cdn.aivanta.test/new.png" }] },
    { platform_variants: { telegram: { content: "Different variant" } } },
    { content_type: "story" },
    { target_platforms: ["telegram", "instagram"] },
    { scheduled_at: "2099-01-01T00:00:00.000Z" }
  ]) {
    await test("approved edit resets approval: " + Object.keys(change)[0], async () => {
      const result = await patchPost({ ...change, approval_status: "approved", status: "approved" });
      assertPending();
      assert.equal(result[0].approval_status, "pending");
      assert.equal(post().status, "in_review");
      assert.equal(pub().status, "awaiting_approval");
      assert.equal((await runWorker()).processed, 0);
      assert.equal(sent.length, 0);
    });
  }

  await test("rescheduling through publisher requires reapproval", async () => {
    const response = await call({ action: "schedule", scheduled_at: "2099-01-01T00:00:00.000Z" });
    assert.equal(response.statusCode, 200, response.body);
    assertPending();
    assert.equal(pub().status, "awaiting_approval");
    assert.equal(pub().scheduled_at, "2099-01-01T00:00:00.000Z");
    forceClaim = true;
    assert.equal((await runWorker()).results[0].status, "awaiting_approval");
    assert.equal(sent.length, 0);
  });

  await test("metadata, unchanged content and status-only changes preserve approval", async () => {
    await patchPost({ campaign_id: "campaign-2", updated_at: new Date().toISOString() });
    await patchPost({ content: post().content, media: [] });
    await patchPost({ status: "scheduled" });
    assert.equal(post().approval_status, "approved");
    assert.equal(post().approved_by, "user-1");
    assert.equal(pub().status, "queued");

    Object.assign(post(), { status: "in_review", approval_status: "pending", approved_by: null, approved_at: null });
    pub().status = "awaiting_approval";
    const response = await call({ action: "approve" });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(post().approval_status, "approved");
    assert.equal(post().approved_by, "user-1");
    assert.equal(pub().status, "queued");
    assert.equal((await runWorker()).results[0].status, "published");
    assert.equal(sent.length, 1);
  });

  for (const state of ["pending", "rejected", null, "unknown", "not_required"]) {
    await test("publishing rejects unapproved state: " + String(state), async () => {
      post().approval_status = state;
      forceClaim = true;
      const result = await runWorker();
      assert.equal(sent.length, 0);
      assert.notEqual(result.results[0].status, "published");
      if (state === "rejected") return;
      pub().status = "failed";
      const retry = await call({ action: "retry", publication_id: "pub-1" });
      assert.equal(retry.statusCode, 409, retry.body);
    });
  }

  await test("final check holds a post whose approval is reset before delivery", async () => {
    beforeRequest = ({ url, method }) => {
      if (url.pathname.endsWith("/workspace_subscriptions")) {
        beforeRequest = null;
        Object.assign(post(), { approval_status: "pending", status: "in_review", approved_by: null, approved_at: null });
      }
    };
    const result = await runWorker();
    assert.equal(result.results[0].status, "awaiting_approval");
    assert.equal(sent.length, 0);
  });

  await test("stale claimed content is requeued after edit and reapproval", async () => {
    preclaimed = claim();
    Object.assign(post(), {
      content: "New approved content", approved_at: "2026-12-22T10:00:00.000Z"
    });
    const result = await runWorker();
    assert.equal(result.results[0].status, "queued");
    assert.equal(sent.length, 0);
    assert.equal((await runWorker()).results[0].status, "published");
    assert.equal(sent.length, 1);
  });

  await test("active publishing blocks approved content edits", async () => {
    claim();
    await assert.rejects(patchPost({ content: "Too late" }), error => error.status === 409);
    assert.equal(post().content, "Approved content");
    assert.equal(post().approval_status, "approved");
  });

  await test("draft edits cannot overwrite a concurrently approved post", async () => {
    Object.assign(post(), { status: "draft", approval_status: "pending", approved_by: null, approved_at: null });
    let reads = 0;
    beforeRequest = ({ url, method }) => {
      if (method === "GET" && url.pathname.endsWith("/marketing_posts") && ++reads === 2) {
        Object.assign(post(), { status: "approved", approval_status: "approved", approved_by: "user-1" });
      }
    };
    const response = await call({ action: "update_draft", content: "Stale draft edit", title: "Launch" });
    assert.equal(response.statusCode, 409, response.body);
    assert.equal(post().content, "Approved content");
    assert.equal(post().approval_status, "approved");
  });

  await test("concurrent approval between read and write fails closed", async () => {
    Object.assign(post(), { status: "in_review", approval_status: "pending" });
    beforeRequest = ({ url, method }) => {
      if (method === "PATCH" && url.pathname.endsWith("/marketing_posts")) {
        beforeRequest = null;
        Object.assign(post(), { status: "approved", approval_status: "approved" });
      }
    };
    await assert.rejects(patchPost({ content: "Concurrent edit" }), error => error.status === 409);
    assert.equal(post().content, "Approved content");
  });

  await test("approval cannot approve a concurrently edited version", async () => {
    Object.assign(post(), { status: "in_review", approval_status: "pending", approved_by: null, approved_at: null });
    pub().status = "awaiting_approval";
    beforeRequest = ({ url, method }) => {
      if (method === "PATCH" && url.pathname.endsWith("/marketing_posts")) {
        beforeRequest = null;
        Object.assign(post(), { content: "Edited during approval", updated_at: "2026-12-23T00:00:00.000Z" });
      }
    };
    const response = await call({ action: "approve" });
    assert.equal(response.statusCode, 409, response.body);
    assert.equal(post().approval_status, "pending");
    assert.equal(pub().status, "awaiting_approval");
  });

  await test("failed queue hold leaves parent post unapproved", async () => {
    beforeRequest = ({ url, method }) => {
      if (method === "PATCH" && url.pathname.endsWith("/marketing_publications")) {
        beforeRequest = null;
        return new Response(JSON.stringify({ message: "Database unavailable" }), { status: 500 });
      }
    };
    await assert.rejects(patchPost({ content: "Changed" }));
    assertPending();
    forceClaim = true;
    assert.equal((await runWorker()).results[0].status, "awaiting_approval");
    assert.equal(sent.length, 0);
  });

  await test("pending draft edit and fallback submission still work", async () => {
    Object.assign(post(), { status: "draft", approval_status: "pending", approved_by: null, approved_at: null });
    db.marketing_publications = [];
    let response = await call({ action: "update_draft", title: "Draft", content: "Edited draft" });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(post().content, "Edited draft");
    response = await call({ action: "submit_draft", title: "Draft", content: "Edited draft", account_ids: ["acct-1"] });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(post().approval_status, "pending");
    assert.equal(pub().status, "awaiting_approval");
  });

  await test("clients without required approval keep existing publishing behavior", async () => {
    db.workspace_clients[0].approval_required = false;
    post().approval_status = "not_required";
    await patchPost({ content: "Updated autopilot content" });
    assert.equal(post().approval_status, "not_required");
    assert.equal((await runWorker()).results[0].status, "published");
  });

  console.log("Approval reset tests passed: " + count);
})().catch(error => { console.error(error); process.exit(1); });
