"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");

// 1. Contract checks on atomic migration SQL
const migration = fs.readFileSync("supabase/migrations/202612200003_atomic_draft_submission.sql", "utf8");
assert.ok(migration.includes("create or replace function public.aivanta_submit_marketing_draft"), "atomic draft submission RPC must be defined");
assert.ok(migration.includes("for update"), "RPC must lock draft row for update");
assert.ok(migration.includes("and client_id = p_client_id"), "RPC must enforce client_id tenant boundary");
assert.ok(migration.includes("and status = 'draft'"), "RPC must only submit drafts");
assert.ok(migration.includes("revoke all on function public.aivanta_submit_marketing_draft"), "RPC must revoke public/anon/authenticated execute");
assert.ok(migration.includes("grant execute on function public.aivanta_submit_marketing_draft") && migration.includes("to service_role"), "RPC must grant execute to service_role");

// 2. Behavior tests executing marketing-publisher.js handler
async function runDraftSubmissionBehaviorTests() {
  process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
  process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";

  const originalFetch = global.fetch;
  const makeResponse = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    text: async () => JSON.stringify(body),
    json: async () => body
  });

  function makeEvent(payload) {
    return {
      httpMethod: "PATCH",
      headers: { authorization: "Bearer user-jwt-token" },
      body: JSON.stringify(payload)
    };
  }

  async function invokeSubmit(mockHandler, subscription = [{ plan_id: "growth", status: "active", grace_period_end: null }]) {
    const calls = [];
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      const method = options.method || "GET";
      const body = options.body ? (() => { try { return JSON.parse(options.body); } catch { return options.body; } })() : null;
      calls.push({ url: target, method, body });

      if (target.endsWith("/auth/v1/user")) return makeResponse({ id: "user-1" });
      if (target.includes("/rest/v1/marketing_posts?id=eq.post-1&select=id,client_id,status,approval_status")) {
        return makeResponse([{ id: "post-1", client_id: "client-1", status: "draft", approval_status: "pending" }]);
      }
      if (target.includes("/rest/v1/workspace_clients?id=eq.client-1")) {
        return makeResponse([{ id: "client-1", workspace_id: "ws-1", approval_required: true, status: "active" }]);
      }
      if (target.includes("/rest/v1/workspace_members?workspace_id=eq.ws-1")) {
        return makeResponse([{ role: "editor" }]);
      }
      if (target.includes("/rest/v1/social_accounts?")) {
        return makeResponse([{ id: "acct-1", platform: "telegram" }]);
      }
      if (target.includes("/rest/v1/workspace_subscriptions?")) {
        assert.equal(method, "GET");
        assert.equal(target, process.env.SUPABASE_URL + "/rest/v1/workspace_subscriptions?workspace_id=eq.ws-1&select=plan_id,status,grace_period_end&limit=1");
        if (subscription === "error") return makeResponse({ message: "Subscription lookup failed" }, 503);
        return makeResponse(subscription);
      }
      if (target.includes("/rest/v1/audit_events")) return makeResponse([]);
      return mockHandler({ target, method, body });
    };

    delete require.cache[require.resolve("../netlify/functions/marketing-publisher.js")];
    delete require.cache[require.resolve("../netlify/functions/_shared/aivanta.js")];
    const { handler } = require("../netlify/functions/marketing-publisher.js");
    const response = await handler(makeEvent({
      action: "submit_draft",
      post_id: "post-1",
      title: "Launch",
      content: "Hello world",
      content_type: "post",
      account_ids: ["acct-1"]
    }));
    return { response, body: JSON.parse(response.body), calls };
  }

  try {
    // 2a. Atomic RPC succeeds
    const rpcOk = await invokeSubmit(({ target }) => {
      if (target.includes("/rest/v1/rpc/aivanta_submit_marketing_draft")) {
        return makeResponse({
          post_id: "post-1",
          status: "in_review",
          approval_status: "pending",
          publications: [{ id: "pub-1", post_id: "post-1", social_account_id: "acct-1", platform: "telegram", status: "awaiting_approval" }]
        });
      }
      throw new Error("Unexpected call: " + target);
    });
    assert.equal(rpcOk.response.statusCode, 200);
    assert.equal(rpcOk.body.publications.length, 1);
    const subscriptionIndex = rpcOk.calls.findIndex(c => c.url.includes("/rest/v1/workspace_subscriptions?"));
    const submitIndex = rpcOk.calls.findIndex(c => c.url.endsWith("/rest/v1/rpc/aivanta_submit_marketing_draft"));
    assert.ok(subscriptionIndex >= 0 && submitIndex > subscriptionIndex, "plan access must be checked before submitting");
    assert.deepEqual(rpcOk.calls[submitIndex].body, {
      p_post_id: "post-1",
      p_client_id: "client-1",
      p_user_id: "user-1",
      p_title: "Launch",
      p_content: "Hello world",
      p_content_type: "post",
      p_campaign_id: null,
      p_media: rpcOk.calls[submitIndex].body.p_media,
      p_account_ids: ["acct-1"],
      p_scheduled_at: null,
      p_needs_approval: true
    });
    assert.ok(!rpcOk.calls.some(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_posts?")), "atomic RPC must not separately PATCH marketing_posts");

    // 2b. Atomic RPC fails (e.g. constraint error): draft stays untouched, no separate PATCH
    const rpcFail = await invokeSubmit(({ target }) => {
      if (target.includes("/rest/v1/rpc/aivanta_submit_marketing_draft")) {
        return makeResponse({ message: "duplicate key value violates unique constraint" }, 409);
      }
      throw new Error("Unexpected call: " + target);
    });
    assert.equal(rpcFail.response.statusCode, 409);
    assert.ok(!rpcFail.calls.some(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_posts?")), "failed atomic RPC must never leave marketing_posts updated");

    // 2c. Fallback (RPC 404 before migration applied): publication insert fails -> marketing_posts is NEVER patched
    const fallbackPubFail = await invokeSubmit(({ target, method }) => {
      if (target.includes("/rest/v1/rpc/aivanta_submit_marketing_draft")) return makeResponse({ message: "Not found" }, 404);
      if (target.includes("/rest/v1/marketing_publications") && method === "POST") return makeResponse({ message: "Insert failed" }, 500);
      throw new Error("Unexpected call: " + method + " " + target);
    });
    assert.equal(fallbackPubFail.response.statusCode, 500);
    assert.ok(!fallbackPubFail.calls.some(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_posts?")), "if publication insert fails, post must remain draft");

    // 2d. Fallback (RPC 404 before migration applied): post PATCH fails after publication insert -> created publications are rolled back (deleted)
    const fallbackPatchFail = await invokeSubmit(({ target, method }) => {
      if (target.includes("/rest/v1/rpc/aivanta_submit_marketing_draft")) return makeResponse({ message: "Not found" }, 404);
      if (target.includes("/rest/v1/marketing_publications") && method === "POST") return makeResponse([{ id: "pub-rollback-1", post_id: "post-1" }]);
      if (target.includes("/rest/v1/marketing_posts?") && method === "PATCH") return makeResponse({ message: "Update failed" }, 500);
      if (target.includes("/rest/v1/marketing_publications?id=in.(pub-rollback-1)") && method === "DELETE") return makeResponse([]);
      throw new Error("Unexpected call: " + method + " " + target);
    });
    assert.equal(fallbackPatchFail.response.statusCode, 500);
    assert.ok(fallbackPatchFail.calls.some(c => c.method === "DELETE" && c.url.includes("pub-rollback-1")), "failed post update must roll back created publications");
    // 2e. Plans without social publishing, inactive subscriptions and lookup failures must not submit.
    for (const [subscription, status] of [
      [[], 402],
      [[{ plan_id: "free", status: "active", grace_period_end: null }], 402],
      [[{ plan_id: "starter", status: "active", grace_period_end: null }], 402],
      [[{ plan_id: "growth", status: "cancelled", grace_period_end: null }], 402],
      [[{ plan_id: "growth", status: "past_due", grace_period_end: "2020-01-01T00:00:00Z" }], 402],
      ["error", 500]
    ]) {
      const denied = await invokeSubmit(({ target }) => { throw new Error("Unexpected call: " + target); }, subscription);
      assert.equal(denied.response.statusCode, status, JSON.stringify(denied.body));
      assert.ok(denied.calls.some(c => c.url.includes("/rest/v1/workspace_subscriptions?")), "subscription must be checked");
      assert.ok(!denied.calls.some(c => c.method !== "GET"), "denied submission must not write or call an RPC");
    }

    const grace = await invokeSubmit(({ target }) => {
      if (target.endsWith("/rest/v1/rpc/aivanta_submit_marketing_draft")) {
        return makeResponse({ post_id: "post-1", status: "in_review", approval_status: "pending", publications: [] });
      }
      throw new Error("Unexpected call: " + target);
    }, [{ plan_id: "growth", status: "past_due", grace_period_end: new Date(Date.now() + 3600000).toISOString() }]);
    assert.equal(grace.response.statusCode, 200, "active grace period still permits submission");
  } finally {
    global.fetch = originalFetch;
  }
}

runDraftSubmissionBehaviorTests()
  .then(() => console.log("Atomic draft submission tests passed."))
  .catch((error) => { console.error(error); process.exit(1); });
