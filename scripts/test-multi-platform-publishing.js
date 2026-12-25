"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const worker = fs.readFileSync("netlify/functions/marketing-publish-worker.js", "utf8");
const publisher = fs.readFileSync("netlify/functions/marketing-publisher.js", "utf8");
const accountManager = fs.readFileSync("netlify/functions/social-account-manager.js", "utf8");
const queue = fs.readFileSync("supabase/migrations/202612180004_marketing_publishing_engine.sql", "utf8");
for (const adapter of ["telegramPublish", "youtubePublish", "instagramPublish", "facebookPublish", "threadsPublish", "tiktokPublish", "xPublish"]) {
  assert.match(worker, new RegExp("async function " + adapter + "\\("), "missing adapter " + adapter);
}
assert.match(accountManager, /const PLATFORMS = new Set\(\[[^\]]*\]\);/);
assert.doesNotMatch(accountManager.match(/const PLATFORMS = new Set\(\[[^\]]*\]\);/)[0], /linkedin/i, "LinkedIn must remain unavailable for new social account connections");
assert.ok(!worker.includes('job.platform === "linkedin"'), "LinkedIn must not be dispatched by the publishing worker");
for (const platform of ["instagram", "facebook", "threads", "tiktok", "x", "youtube", "telegram"]) {
  assert.ok(worker.includes('job.platform === "' + platform + '"'), "missing worker dispatch for " + platform);
}
for (const contract of ["threads_publish", "media_publish", "/post/publish/video/init/", "/post/publish/status/fetch/", "https://api.x.com/2/tweets", "https://api.linkedin.com/rest/posts", "tiktok_privacy_level", "review_required"]) {
  assert.ok(worker.includes(contract), "missing publishing contract: " + contract);
}
const mediaUrlGuard = fs.readFileSync("netlify/functions/_shared/publish-media-url.js", "utf8");
assert.ok(mediaUrlGuard.includes("AIVANTA_MEDIA_HOSTS"), "shared media URL guard must use the configured host allowlist");
assert.ok(queue.includes("mp.approval_status in ('approved','not_required')"), "queue must preserve approval gates");
assert.ok(publisher.includes("approval_required") && publisher.includes("awaiting_approval"), "publisher must preserve approval gates");
assert.ok(worker.includes("Reconcile before retrying"), "ambiguous deliveries must not be blindly retried");
assert.ok(worker.includes("async function clientPolicy(job)"), "worker must re-check the live client approval policy before delivery");
assert.ok(worker.includes('status: "awaiting_approval"') && worker.includes("CLIENT_APPROVAL_REQUIRED"), "worker must return queued deliveries to approval when Copilot is enabled");
assert.ok(worker.includes("await holdForApproval(job)") && worker.indexOf("await holdForApproval(job)") < worker.indexOf("await deliver(job)"), "approval policy must be enforced before provider delivery");

console.log("Multi-platform publishing adapter contract tests passed.");

// Behavior tests: execute the real publish worker handler with mocked Supabase & provider HTTP
async function runWorkerApprovalBehaviorTests() {
  const crypto = require("node:crypto");
  const key = crypto.randomBytes(32);
  const encrypt = (value) => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
    return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
  };

  process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";

  process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = key.toString("base64");

  const originalFetch = global.fetch;
  const makeResponse = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    text: async () => JSON.stringify(body),
    json: async () => body
  });

  const baseJob = {
    publication_id: "pub-1",
    client_id: "client-1",
    post_id: "post-1",
    social_account_id: "acct-1",
    platform: "telegram",
    attempt_number: 1,
    lease_token: "lease-1",
    content: "Approved launch post",
    title: "Launch",
    content_type: "post",
    platform_variant: {},
    media: [],
    external_account_id: "@aivanta_test",
    account_name: "Aivanta Test",
    credentials_ciphertext: encrypt({ bot_token: "bot-token-123", chat_id: "@aivanta_test" })
  };

  async function runScenario({ client, post, loseLease = false, expireLease = false, providerStatus = 200, platform = "telegram", media = [], credentialsBundle = { bot_token: "bot-token-123", chat_id: "@aivanta_test" }, mediaFetchStatus = 200, mediaContentType = "image/jpeg", mediaBytes = Buffer.from("mock-media") }) {
    const calls = [];
    const scenarioCiphertext = encrypt(credentialsBundle);
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      const method = options.method || "GET";
      const body = options.body ? (() => { try { return JSON.parse(options.body); } catch { return options.body; } })() : null;
      calls.push({ url: target, method, body });

      if (target.includes("/rest/v1/rpc/aivanta_claim_marketing_publications")) {
        return makeResponse([{ ...baseJob, platform, media, credentials_ciphertext: scenarioCiphertext }]);
      }
      if (target.includes("/rest/v1/workspace_clients?")) {
        return makeResponse([client]);
      }
      if (target.includes("/rest/v1/marketing_posts?id=eq.post-1&client_id=eq.client-1")) {
        return makeResponse([post]);
      }
      // Model PostgREST return=representation for the lease-token guarded update.
      if (method === "PATCH" && target.includes("/rest/v1/marketing_publications?id=eq.pub-1&lease_token=eq.lease-1")) {
        if (loseLease || expireLease) return makeResponse([]);
        return makeResponse([{ id: "pub-1", status: body?.status }]);
      }
      if (target.includes("/rest/v1/social_accounts?")) {
        return makeResponse([{ id: "acct-1", client_id: "client-1", platform, status: "connected", auth_method: "manual_token", access_token_ciphertext: scenarioCiphertext, token_expires_at: null }]);
      }
      if (target.startsWith("https://avzwtwbwzbzsbaknpoxm.supabase.co/storage/")) {
        return {
          ok: mediaFetchStatus >= 200 && mediaFetchStatus < 300,
          status: mediaFetchStatus,
          headers: { get: (name) => name.toLowerCase() === "content-type" ? mediaContentType : null },
          text: async () => "mock media response",
          arrayBuffer: async () => mediaBytes.buffer.slice(mediaBytes.byteOffset, mediaBytes.byteOffset + mediaBytes.byteLength)
        };
      }
      if (target.startsWith("https://api.telegram.org/bot")) {
        return providerStatus === 200
          ? makeResponse({ ok: true, result: { message_id: 9876 } })
          : makeResponse({ ok: false, description: "Mock Telegram provider response" }, providerStatus);
      }
      if (target.includes("/rest/v1/marketing_publications?post_id=eq.post-1&status=not.eq.published")) {
        return makeResponse([]);
      }
      if (target.includes("/rest/v1/")) {
        return makeResponse([]);
      }
      throw new Error("Unexpected fetch: " + method + " " + target);
    };

    delete require.cache[require.resolve("../netlify/functions/marketing-publish-worker.js")];
    delete require.cache[require.resolve("../netlify/functions/_shared/aivanta.js")];
    const publishWorker = require("../netlify/functions/marketing-publish-worker.js");
    const response = await publishWorker.handler();
    return { response, body: JSON.parse(response.body), calls };
  }

  try {
    // 1. Copilot mode + already approved post MUST publish, not reset to awaiting_approval
    const approvedRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: true },
      post: { id: "post-1", status: "approved", approval_status: "approved", approved_at: "2026-12-20T10:00:00Z" }
    });
    assert.equal(approvedRun.response.statusCode, 200);
    assert.equal(approvedRun.body.results[0].status, "published", "approved post in Copilot mode must publish");
    assert.ok(approvedRun.calls.some(c => c.url.startsWith("https://api.telegram.org/bot")), "provider API must be called for approved post");
    assert.ok(!approvedRun.calls.some(c => c.body?.status === "awaiting_approval"), "approved post must not be reset to awaiting_approval");

    // 2. Copilot mode + post queued under Autopilot (approval_status = not_required) MUST be held for approval
    const heldRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: true },
      post: { id: "post-1", status: "scheduled", approval_status: "not_required", approved_at: null }
    });
    assert.equal(heldRun.response.statusCode, 200);
    assert.equal(heldRun.body.results[0].status, "awaiting_approval", "unapproved post after switching to Copilot must be held");
    assert.ok(!heldRun.calls.some(c => c.url.startsWith("https://api.telegram.org/bot")), "provider API must not be called when held for approval");
    const pubHoldPatch = heldRun.calls.find(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_publications?id=eq.pub-1"));
    assert.equal(pubHoldPatch?.body?.status, "awaiting_approval");
    assert.equal(pubHoldPatch?.body?.last_error_code, "CLIENT_APPROVAL_REQUIRED");
    const postHoldPatch = heldRun.calls.find(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_posts?id=eq.post-1"));
    assert.equal(postHoldPatch?.body?.approval_status, "pending");

    // 3. Autopilot mode + not_required post MUST publish
    const autopilotRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: false },
      post: { id: "post-1", status: "approved", approval_status: "not_required", approved_at: null }
    });
    assert.equal(autopilotRun.response.statusCode, 200);
    assert.equal(autopilotRun.body.results[0].status, "published", "Autopilot post with not_required must publish");

    // 4. Rejected post MUST fail and never call provider
    const rejectedRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: true },
      post: { id: "post-1", status: "rejected", approval_status: "rejected", approved_at: null }
    });
    assert.equal(rejectedRun.response.statusCode, 200);
    assert.equal(rejectedRun.body.results[0].status, "failed", "rejected post must fail");
    assert.ok(!rejectedRun.calls.some(c => c.url.startsWith("https://api.telegram.org/bot")), "provider API must not be called for rejected post");

    // 5. Provider succeeded but the worker lost its lease: do not mark the parent post published.
    const lostFinishRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: false },
      post: { id: "post-1", status: "approved", approval_status: "not_required", approved_at: null },
      loseLease: true
    });
    assert.equal(lostFinishRun.response.statusCode, 200);
    assert.equal(lostFinishRun.body.results[0].status, "review_required", "lost lease after provider success must require reconciliation");
    assert.ok(lostFinishRun.calls.some(c => c.url.startsWith("https://api.telegram.org/bot")), "mock provider should confirm the ambiguous real-world delivery boundary");
    assert.ok(!lostFinishRun.calls.some(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_posts?id=eq.post-1&") && c.body?.status === "published"),
      "stale worker must not mark the parent post published");
    assert.ok(lostFinishRun.calls.some(c => c.method === "PATCH" && c.url.includes("lease_expires_at=gt.")),
      "finalization must require an unexpired lease, not only a matching lease token");

    // 6. Lost lease while holding for approval must not reset the post approval state.
    const lostHoldRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: true },
      post: { id: "post-1", status: "scheduled", approval_status: "not_required", approved_at: null },
      loseLease: true
    });
    assert.equal(lostHoldRun.response.statusCode, 200);
    assert.equal(lostHoldRun.body.results[0].status, "review_required", "lost lease during approval hold must require reconciliation");
    assert.ok(!lostHoldRun.calls.some(c => c.url.startsWith("https://api.telegram.org/bot")), "provider must not be called for approval hold");
    assert.ok(!lostHoldRun.calls.some(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_posts?id=eq.post-1") && c.body?.approval_status === "pending"),
      "stale approval worker must not mutate post approval state");

    // 7. Provider 429 is a bounded safe retry; the post is not marked published.
    const rateLimitedRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: false },
      post: { id: "post-1", status: "approved", approval_status: "not_required", approved_at: null },
      providerStatus: 429
    });
    assert.equal(rateLimitedRun.body.results[0].status, "retry_scheduled", "provider 429 should schedule a bounded retry");
    assert.ok(rateLimitedRun.calls.some(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_publications?id=eq.pub-1") && c.body?.status === "queued"),
      "429 retry should return the owned publication to queued state");
    assert.ok(!rateLimitedRun.calls.some(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_posts?id=eq.post-1&") && c.body?.status === "published"),
      "429 retry must not mark the post published");

    // 8. Provider 5xx is ambiguous and must not be blindly retried.
    const ambiguousRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: false },
      post: { id: "post-1", status: "approved", approval_status: "not_required", approved_at: null },
      providerStatus: 500
    });
    assert.equal(ambiguousRun.body.results[0].status, "review_required", "provider 5xx must require reconciliation");
    assert.ok(ambiguousRun.calls.some(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_publications?id=eq.pub-1") && c.body?.status === "review_required"),
      "ambiguous provider outcome must be preserved for reconciliation");
    assert.ok(!ambiguousRun.calls.some(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_publications?id=eq.pub-1") && c.body?.status === "queued"),
      "ambiguous provider outcome must never be automatically requeued");

    // 9. Even before another worker reclaims it, an expired lease cannot finalize.
    const expiredLeaseRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: false },
      post: { id: "post-1", status: "approved", approval_status: "not_required", approved_at: null },
      expireLease: true
    });
    assert.equal(expiredLeaseRun.body.results[0].status, "review_required", "expired lease must require reconciliation");
    assert.ok(!expiredLeaseRun.calls.some(c => c.method === "PATCH" && c.url.includes("/rest/v1/marketing_posts?id=eq.post-1&") && c.body?.status === "published"),
      "expired lease must never mark parent post published");

    // 10. The shared URL guard must reject untrusted media before every in-scope provider adapter.
    // These are mocked worker runs only; no provider request is allowed to escape.
    for (const platform of ["telegram", "youtube", "x", "threads", "facebook", "instagram", "tiktok"]) {
      const blockedRun = await runScenario({
        platform,
        media: [{ url: "https://attacker.invalid/payload.mp4", type: platform === "youtube" || platform === "tiktok" ? "video" : "image", mime_type: platform === "youtube" || platform === "tiktok" ? "video/mp4" : "image/jpeg" }],
        client: { id: "client-1", status: "active", approval_required: false },
        post: { id: "post-1", status: "approved", approval_status: "not_required", approved_at: null }
      });
      assert.equal(blockedRun.response.statusCode, 200, platform + " blocked-media scenario should be handled by the worker");
      assert.equal(blockedRun.body.results[0].status, "failed", platform + " must fail closed for an unapproved media host");
      assert.ok(!blockedRun.calls.some(c => !c.url.includes("/rest/v1/")), platform + " must not call its provider for an unapproved media URL");
    }

    // 11. Expired signed media URLs must fail before any provider request.
    const mediaUrl = "https://avzwtwbwzbzsbaknpoxm.supabase.co/storage/v1/object/sign/aivanta-creative-assets/mock.jpg?token=expired";
    const expiredMediaRun = await runScenario({
      platform: "x",
      credentialsBundle: { access_token: "x-test-token", scope: "media.write" },
      media: [{ url: mediaUrl, type: "image" }],
      mediaFetchStatus: 403,
      client: { id: "client-1", status: "active", approval_required: false },
      post: { id: "post-1", status: "approved", approval_status: "not_required", approved_at: null }
    });
    assert.equal(expiredMediaRun.body.results[0].status, "failed", "expired signed media URL must fail closed");
    assert.ok(!expiredMediaRun.calls.some(c => c.url.includes("api.x.com")), "expired signed URL must not reach X");

    // 12. Unsupported image content types must fail before X media upload or post creation.
    const invalidMimeRun = await runScenario({
      platform: "x",
      credentialsBundle: { access_token: "x-test-token", scope: "media.write" },
      media: [{ url: mediaUrl, type: "image" }],
      mediaContentType: "text/html",
      client: { id: "client-1", status: "active", approval_required: false },
      post: { id: "post-1", status: "approved", approval_status: "not_required", approved_at: null }
    });
    assert.equal(invalidMimeRun.body.results[0].status, "failed", "unsupported image MIME must fail closed");
    assert.ok(!invalidMimeRun.calls.some(c => c.url.includes("api.x.com")), "invalid MIME must not reach X");

    // 13. Oversized image payloads must be rejected before provider upload.
    const oversizedMediaRun = await runScenario({
      platform: "x",
      credentialsBundle: { access_token: "x-test-token", scope: "media.write" },
      media: [{ url: mediaUrl, type: "image" }],
      mediaBytes: Buffer.alloc(5 * 1024 * 1024 + 1),
      client: { id: "client-1", status: "active", approval_required: false },
      post: { id: "post-1", status: "approved", approval_status: "not_required", approved_at: null }
    });
    assert.equal(oversizedMediaRun.body.results[0].status, "failed", "oversized image must fail closed");
    assert.ok(!oversizedMediaRun.calls.some(c => c.url.includes("api.x.com")), "oversized image must not reach X");
  } finally {
    global.fetch = originalFetch;
  }
}

runWorkerApprovalBehaviorTests()
  .then(() => console.log("Multi-platform publishing approval behavior tests passed."))
  .catch((error) => { console.error(error); process.exit(1); });
