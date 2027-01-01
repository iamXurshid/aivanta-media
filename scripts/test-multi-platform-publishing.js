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

  async function runScenario({ client, post, loseLease = false, expireLease = false, providerStatus = 200, platform = "telegram", media = [], planId = "growth", subscriptionStatus = "active", connectedAccounts = 1, repeatAfterSuccess = false }) {
    const calls = [];
    let publicationStatus = "queued";
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      const method = options.method || "GET";
      const body = options.body ? (() => { try { return JSON.parse(options.body); } catch { return options.body; } })() : null;
      calls.push({ url: target, method, body });

      if (target.includes("/rest/v1/rpc/aivanta_claim_marketing_publications")) {
        return makeResponse(publicationStatus === "queued" ? [{ ...baseJob, platform, media }] : []);
      }
      if (target.includes("/rest/v1/workspace_clients?")) {
        return makeResponse([{ ...client, workspace_id: client.workspace_id || "workspace-1" }]);
      }
      if (target.includes("/rest/v1/workspace_subscriptions?")) {
        return makeResponse([{ plan_id: planId, status: subscriptionStatus, grace_period_end: subscriptionStatus === "past_due" ? "2099-01-01T00:00:00.000Z" : null }]);
      }
      if (target.includes("/rest/v1/marketing_posts?id=eq.post-1&client_id=eq.client-1")) {
        if (target.includes("select=*") && post) {
          return makeResponse([{ content: baseJob.content, title: baseJob.title, content_type: baseJob.content_type, media, platform_variants: {}, ...post }]);
        }
        return makeResponse([post]);
      }
      if (method === "GET" && target.includes("/rest/v1/marketing_publications?id=eq.pub-1&post_id=eq.post-1")) {
        return makeResponse([{ id: "pub-1", post_id: "post-1", client_id: "client-1", social_account_id: "acct-1", platform, scheduled_at: null, status: "publishing", lease_token: "lease-1" }]);
      }
      // Model PostgREST return=representation for the lease-token guarded update.
      if (method === "PATCH" && target.includes("/rest/v1/marketing_publications?id=eq.pub-1&lease_token=eq.lease-1")) {
        if (loseLease || expireLease) return makeResponse([]);
        publicationStatus = body?.status || publicationStatus;
        return makeResponse([{ id: "pub-1", status: body?.status }]);
      }
      if (target.includes("/rest/v1/brand_assets?")) {
        return makeResponse([{
          id: "11111111-1111-4111-8111-111111111111",
          client_id: "client-1",
          title: "Approved test creative",
          status: "approved",
          storage_path: "client-1/assets/approved.png",
          asset_type: "image",
          metadata: { mime_type: "image/png" }
        }]);
      }
      if (target.includes("/storage/v1/object/sign/aivanta-creative-assets/") && method === "POST") {
        return makeResponse({ signedURL: "https://avzwtwbwzbzsbaknpoxm.supabase.co/storage/v1/object/sign/aivanta-creative-assets/client-1/assets/approved.png?token=fresh-test-token" });
      }
      if (target.includes("/rest/v1/social_accounts?")) {
        return makeResponse(Array.from({ length: connectedAccounts }, (_, index) => ({
          id: "acct-" + (index + 1), client_id: "client-1", platform, status: "connected",
          auth_method: "manual_token", access_token_ciphertext: baseJob.credentials_ciphertext, token_expires_at: null
        })));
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
    const duplicateResponse = repeatAfterSuccess ? await publishWorker.handler() : null;
    return { response, body: JSON.parse(response.body), duplicateResponse, duplicateBody: duplicateResponse ? JSON.parse(duplicateResponse.body) : null, calls };
  }

  try {
    // 1. Copilot mode + already approved post MUST publish, not reset to awaiting_approval
    const approvedRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: true },
      post: { id: "post-1", status: "approved", approval_status: "approved", approved_at: "2026-12-20T10:00:00Z" },
      media: [{ source: "creative_studio", asset_id: "11111111-1111-4111-8111-111111111111", type: "image", mime_type: "image/png", title: "Approved test creative", url: "https://attacker.invalid/untrusted-client-url.png" }],
      repeatAfterSuccess: true
    });
    assert.equal(approvedRun.response.statusCode, 200);
    assert.equal(approvedRun.body.results[0].status, "published", "approved post in Copilot mode must publish");
    assert.equal(approvedRun.duplicateResponse?.statusCode, 200, "a second worker tick after successful delivery should complete cleanly");
    assert.equal(approvedRun.duplicateBody?.processed, 0, "a published publication must not be claimed again");
    assert.equal(approvedRun.calls.filter(c => c.url.startsWith("https://api.telegram.org/bot")).length, 1, "a repeated worker tick must not duplicate the provider publication");
    assert.ok(approvedRun.calls.some(c => c.url.startsWith("https://api.telegram.org/bot")), "provider API must be called for approved post");
    const assetLookup = approvedRun.calls.find(c => c.url.includes("/rest/v1/brand_assets?"));
    assert.ok(assetLookup?.url.includes("client_id=eq.client-1"), "Creative Studio asset must be re-checked against the publication client");
    const signedUrlCall = approvedRun.calls.find(c => c.method === "POST" && c.url.includes("/storage/v1/object/sign/aivanta-creative-assets/"));
    assert.equal(signedUrlCall?.body?.expiresIn, 6 * 60 * 60, "worker must request a fresh six-hour signed media URL at delivery time");
    const telegramMediaCall = approvedRun.calls.find(c => c.url.startsWith("https://api.telegram.org/bot"));
    assert.equal(telegramMediaCall?.body?.photo, "https://avzwtwbwzbzsbaknpoxm.supabase.co/storage/v1/object/sign/aivanta-creative-assets/client-1/assets/approved.png?token=fresh-test-token", "provider must receive the freshly signed Creative Studio URL");
    assert.ok(!JSON.stringify(telegramMediaCall?.body || {}).includes("attacker.invalid"), "client-supplied media URL must never reach the provider");
    assert.ok(!approvedRun.calls.some(c => c.body?.status === "awaiting_approval"), "approved post must not be reset to awaiting_approval");

    // End-to-end delivery record -> analytics contract: the final persisted publication
    // state is the exact source consumed by Marketing analytics.
    const finalPublicationPatch = approvedRun.calls.find(call =>
      call.method === "PATCH" &&
      call.url.includes("/rest/v1/marketing_publications?id=eq.pub-1&lease_token=eq.lease-1") &&
      call.body?.status === "published"
    );
    assert.ok(finalPublicationPatch, "successful provider delivery must persist published state under the active lease");
    assert.ok(finalPublicationPatch.body.external_post_id, "published state must retain the provider external ID");
    assert.ok(finalPublicationPatch.body.published_at, "published state must record its delivery timestamp");

    const analytics = require("../netlify/functions/marketing-analytics.js").summarizeAnalytics;
    const analyticsSnapshot = analytics(
      [{ id: "post-1", campaign_id: null, content_type: "post", status: "published", created_at: "2026-12-25T08:00:00.000Z" }],
      [{ id: "pub-1", post_id: "post-1", platform: "telegram", status: finalPublicationPatch.body.status, created_at: "2026-12-25T08:00:00.000Z", published_at: finalPublicationPatch.body.published_at }],
      [],
      7,
      new Date("2026-12-25T12:00:00.000Z")
    );
    assert.equal(analyticsSnapshot.metrics.posts_published, 1);
    assert.equal(analyticsSnapshot.metrics.destinations_published, 1);
    assert.equal(analyticsSnapshot.metrics.delivery_completion_rate, 100);
    assert.equal(analyticsSnapshot.by_platform[0].platform, "telegram");
    assert.equal(analyticsSnapshot.by_platform[0].published, 1);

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

    // 4. A queued post must not publish after the workspace loses its Growth entitlement.
    const downgradedRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: false },
      post: { id: "post-1", status: "approved", approval_status: "approved", approved_at: "2026-12-20T10:00:00Z" },
      planId: "free"
    });
    assert.equal(downgradedRun.response.statusCode, 200);
    assert.notEqual(downgradedRun.body.results[0].status, "published", "Free plan must not publish queued posts");
    assert.ok(!downgradedRun.calls.some(c => c.url.startsWith("https://api.telegram.org/bot")), "provider must not be called after plan downgrade");

    // Multi-account publishing requires Business even if a Growth workspace has queued work.
    const multiAccountRun = await runScenario({
      client: { id: "client-1", status: "active", approval_required: false },
      post: { id: "post-1", status: "approved", approval_status: "approved", approved_at: "2026-12-20T10:00:00Z" },
      planId: "growth",
      connectedAccounts: 2
    });
    assert.equal(multiAccountRun.response.statusCode, 200);
    assert.notEqual(multiAccountRun.body.results[0].status, "published", "Growth must not publish queued multi-account posts");
    assert.ok(!multiAccountRun.calls.some(c => c.url.startsWith("https://api.telegram.org/bot")), "provider must not be called for multi-account posts below Business");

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
  } finally {
    global.fetch = originalFetch;
  }
}

runWorkerApprovalBehaviorTests()
  .then(() => console.log("Multi-platform publishing approval behavior tests passed."))
  .catch((error) => { console.error(error); process.exit(1); });
