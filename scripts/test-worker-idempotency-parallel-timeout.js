"use strict";

// Local/mock-only tests for:
//  - Duplicate execution protection
//  - Parallel multi-instance invocation (simulating Postgres FOR UPDATE SKIP LOCKED,
//    lease_token fencing, and conditional PATCH CAS without touching any live DB)
//  - Timeout, 30s scheduled budget deferral, and retry / pause behavior
//
// Zero network calls. Zero production/test DB access.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";
process.env.AIVANTA_INTERNAL_TRIGGER_SECRET = "mock-internal-trigger-secret";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.GEMINI_API_KEY = "mock-gemini-key";
process.env.ELEVENLABS_API_KEY = "mock-elevenlabs-key";

const agentWorker = require("../netlify/functions/agent-worker");
const publishWorker = require("../netlify/functions/marketing-publish-worker");
const videoWorker = require("../netlify/functions/video-batch-worker");
const {
  dispatchScheduledWorker,
  resetDispatcherStateForTests
} = require("../netlify/functions/_shared/internal-worker-dispatcher");
const { resetTriggerStateForTests } = require("../netlify/functions/_shared/internal-trigger-auth");

function jsonRes(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    text: async () => JSON.stringify(body),
    json: async () => body
  };
}

function encryptBundle(obj) {
  const key = Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY, "base64");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(".");
}

// ---------------------------------------------------------------------------
// 1. PARALLEL INVOCATION: agent-worker (2 instances racing on 1 queued job)
// ---------------------------------------------------------------------------
async function testAgentWorkerParallelAndTimeout() {
  const dbRuns = [
    {
      id: "run-1",
      agent_id: "agent-1",
      status: "queued",
      attempts: 0,
      max_attempts: 3,
      input_summary: { prompt: "Summarize today's campaign metrics." }
    }
  ];
  let geminiCalls = 0;

  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/rest/v1/rpc/aivanta_claim_agent_run")) {
      // Atomic FOR UPDATE SKIP LOCKED simulation
      const row = dbRuns.find((r) => r.status === "queued");
      if (!row) return jsonRes(null);
      row.status = "running";
      row.attempts += 1;
      return jsonRes({
        run: { ...row },
        agent: { id: "agent-1", model: "gemini-2.5-flash", timeout_seconds: 30, config: {} }
      });
    }
    if (u.includes("/rest/v1/agent_runs?id=eq.")) {
      const id = decodeURIComponent(u.split("id=eq.")[1].split("&")[0]);
      const patch = JSON.parse(init.body || "{}");
      const row = dbRuns.find((r) => r.id === id);
      if (row) Object.assign(row, patch);
      return jsonRes([row]);
    }
    if (u.includes("generativelanguage.googleapis.com")) {
      geminiCalls++;
      await new Promise((r) => setTimeout(r, 20));
      return jsonRes({
        candidates: [{ content: { parts: [{ text: "Done." }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 }
      });
    }
    throw new Error("Unexpected URL in agent parallel test: " + u);
  };

  // Two parallel instances invoke runWorker simultaneously
  const [resA, resB] = await Promise.all([
    agentWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 }),
    agentWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 })
  ]);
  assert.equal(resA.statusCode, 200);
  assert.equal(resB.statusCode, 200);
  const totalProcessed = JSON.parse(resA.body).processed + JSON.parse(resB.body).processed;
  assert.equal(totalProcessed, 1, "Exact-once processing across 2 parallel agent-worker instances");
  assert.equal(geminiCalls, 1, "Provider called exactly once across parallel instances");
  assert.equal(dbRuns[0].status, "succeeded");

  // Timeout + retry: AbortError re-queues when attempts < max_attempts, fails at max_attempts
  dbRuns[0] = {
    id: "run-timeout",
    agent_id: "agent-1",
    status: "queued",
    attempts: 0,
    max_attempts: 2,
    input_summary: { prompt: "Slow task" }
  };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/rest/v1/rpc/aivanta_claim_agent_run")) {
      const row = dbRuns.find((r) => r.status === "queued");
      if (!row) return jsonRes(null);
      row.status = "running";
      row.attempts += 1;
      return jsonRes({
        run: { ...row },
        agent: { id: "agent-1", model: "gemini-2.5-flash", timeout_seconds: 10, config: {} }
      });
    }
    if (u.includes("/rest/v1/agent_runs?id=eq.")) {
      const patch = JSON.parse(init.body || "{}");
      Object.assign(dbRuns[0], patch);
      return jsonRes([dbRuns[0]]);
    }
    if (u.includes("generativelanguage.googleapis.com")) {
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      throw err;
    }
    throw new Error("Unexpected URL: " + u);
  };

  // Attempt 1 (of 2) times out -> re-queued with TIMEOUT code, then attempt 2 fails permanently
  // Note: runAgentWorker claims up to 2 runs in scheduled mode; since attempt 1 re-queues
  // immediately in our mock (ignoring future next_run_at), let's test attempt 1 alone by honoring next_run_at!
  let attempt1State = null;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/rest/v1/rpc/aivanta_claim_agent_run")) {
      const now = Date.now();
      const row = dbRuns.find((r) => r.status === "queued" && (!r.next_run_at || Date.parse(r.next_run_at) <= now));
      if (!row) return jsonRes(null);
      row.status = "running";
      row.attempts += 1;
      return jsonRes({
        run: { ...row },
        agent: { id: "agent-1", model: "gemini-2.5-flash", timeout_seconds: 10, config: {} }
      });
    }
    if (u.includes("/rest/v1/agent_runs?id=eq.")) {
      const patch = JSON.parse(init.body || "{}");
      Object.assign(dbRuns[0], patch);
      if (dbRuns[0].attempts === 1) attempt1State = { ...dbRuns[0] };
      return jsonRes([dbRuns[0]]);
    }
    if (u.includes("generativelanguage.googleapis.com")) {
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      throw err;
    }
    throw new Error("Unexpected URL: " + u);
  };

  await agentWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 });
  assert.equal(attempt1State.status, "queued", "Timeout on attempt 1/2 must re-queue");
  assert.equal(attempt1State.error_code, "TIMEOUT");
  assert.ok(Date.parse(attempt1State.next_run_at) > Date.now(), "Retry backoff must be in the future");

  // Simulate backoff elapsed -> attempt 2/2 times out -> failed permanently
  dbRuns[0].next_run_at = new Date(Date.now() - 1000).toISOString();
  await agentWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 });
  assert.equal(dbRuns[0].status, "failed", "Timeout on attempt 2/2 must fail permanently");
  assert.equal(dbRuns[0].error_code, "TIMEOUT");

  // Tight timeBudgetMs (< 5000ms) defers immediately without claiming
  let claimCalled = false;
  globalThis.fetch = async (url) => {
    if (String(url).includes("aivanta_claim_agent_run")) claimCalled = true;
    return jsonRes(null);
  };
  const deferRes = await agentWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 3000 });
  assert.equal(deferRes.statusCode, 200);
  assert.equal(JSON.parse(deferRes.body).deferred, true);
  assert.equal(claimCalled, false, "Must defer before claiming when budget < 5s");
}

// ---------------------------------------------------------------------------
// 2. PARALLEL INVOCATION + RETRY + NO-ORPHAN BUDGET: marketing-publish-worker
// ---------------------------------------------------------------------------
async function testMarketingPublishParallelAndRetry() {
  const encryptedCreds = encryptBundle({ bot_token: "12345:mock-telegram-token" });
  const dbPubs = [
    {
      publication_id: "pub-1",
      client_id: "client-1",
      post_id: "post-1",
      social_account_id: "acct-1",
      platform: "telegram",
      status: "queued",
      attempt_number: 0,
      lease_token: null,
      content: "Launch announcement",
      title: "Launch",
      content_type: "text",
      platform_variant: {},
      media: [],
      external_account_id: "@aivanta_test_channel",
      account_name: "Test Channel",
      credentials_ciphertext: encryptedCreds
    }
  ];
  let telegramSends = 0;

  function mockPublishFetch({ telegramStatus = 200 } = {}) {
    return async (url, init = {}) => {
      const u = String(url);
      if (u.includes("/rest/v1/rpc/aivanta_claim_marketing_publications")) {
        const body = JSON.parse(init.body || "{}");
        const limit = Number(body.batch_size || 5);
        const claimed = [];
        for (const row of dbPubs) {
          if (claimed.length >= limit) break;
          if (row.status === "queued" && (!row.next_attempt_at || Date.parse(row.next_attempt_at) <= Date.now())) {
            row.status = "publishing";
            row.lease_token = crypto.randomUUID();
            row.attempt_number += 1;
            claimed.push({ ...row });
          }
        }
        return jsonRes(claimed);
      }
      if (u.includes("/rest/v1/social_accounts?")) {
        return jsonRes([{ id: "acct-1", platform: "telegram", status: "connected", access_token_ciphertext: encryptedCreds, token_expires_at: new Date(Date.now() + 86400000).toISOString() }]);
      }
      if (u.includes("/rest/v1/workspace_clients?")) {
        return jsonRes([{ id: "client-1", status: "active", approval_required: false }]);
      }
      if (u.includes("/rest/v1/marketing_posts?")) {
        if ((init.method || "GET") === "PATCH") return jsonRes([]);
        return jsonRes([{ id: "post-1", status: "scheduled", approval_status: "approved", approved_at: new Date().toISOString() }]);
      }
      if (u.includes("/rest/v1/marketing_publications?")) {
        if ((init.method || "GET") === "PATCH") {
          // Enforce lease_token fencing!
          const idMatch = u.match(/id=eq\.([^&]+)/);
          const leaseMatch = u.match(/lease_token=eq\.([^&]+)/);
          const row = dbPubs.find((p) => p.publication_id === decodeURIComponent(idMatch[1]));
          if (row && (!leaseMatch || row.lease_token === decodeURIComponent(leaseMatch[1]))) {
            Object.assign(row, JSON.parse(init.body || "{}"));
          }
          return jsonRes([]);
        }
        return jsonRes([]);
      }
      if (u.includes("/rest/v1/marketing_publication_attempts") || u.includes("/rest/v1/audit_events")) {
        return jsonRes([]);
      }
      if (u.includes("api.telegram.org")) {
        telegramSends++;
        await new Promise((r) => setTimeout(r, 20));
        if (telegramStatus !== 200) {
          return jsonRes({ ok: false, description: "Service Unavailable" }, telegramStatus);
        }
        return jsonRes({ ok: true, result: { message_id: 999 } }, 200);
      }
      throw new Error("Unexpected URL in marketing publish test: " + u);
    };
  }

  // Parallel: 2 instances race for 1 publication -> exact 1 delivery
  globalThis.fetch = mockPublishFetch({ telegramStatus: 200 });
  const [pA, pB] = await Promise.all([
    publishWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 }),
    publishWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 })
  ]);
  assert.equal(pA.statusCode, 200);
  assert.equal(pB.statusCode, 200);
  assert.equal(JSON.parse(pA.body).processed + JSON.parse(pB.body).processed, 1);
  assert.equal(telegramSends, 1, "Exact-once delivery across 2 parallel publish worker instances");
  assert.equal(dbPubs[0].status, "published");

  // Retry & exhaustion on rate-limit 429 (safe to retry)
  dbPubs[0].status = "queued";
  dbPubs[0].attempt_number = 0;
  dbPubs[0].lease_token = null;
  dbPubs[0].next_attempt_at = null;
  globalThis.fetch = mockPublishFetch({ telegramStatus: 429 });

  await publishWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 });
  assert.equal(dbPubs[0].status, "queued", "429 on attempt 1/3 must re-queue for retry");
  assert.ok(Date.parse(dbPubs[0].next_attempt_at) > Date.now(), "Retry must set future next_attempt_at");

  dbPubs[0].next_attempt_at = new Date(Date.now() - 1000).toISOString();
  await publishWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 });
  assert.equal(dbPubs[0].status, "queued", "429 on attempt 2/3 must re-queue for retry");

  dbPubs[0].next_attempt_at = new Date(Date.now() - 1000).toISOString();
  await publishWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 });
  assert.equal(dbPubs[0].status, "failed", "429 on attempt 3/3 must exhaust retries and fail");

  // Ambiguous 503 after publish POST -> review_required (no blind retry / no duplicate post)
  dbPubs[0].status = "queued";
  dbPubs[0].attempt_number = 0;
  dbPubs[0].lease_token = null;
  dbPubs[0].next_attempt_at = null;
  globalThis.fetch = mockPublishFetch({ telegramStatus: 503 });
  await publishWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 });
  assert.equal(dbPubs[0].status, "review_required", "Ambiguous 503 must enter review_required instead of blind retry");

  // Tight timeBudgetMs (< 6000ms) must NOT claim any publication (zero orphaned publishing rows)
  dbPubs[0].status = "queued";
  dbPubs[0].attempt_number = 0;
  dbPubs[0].next_attempt_at = null;
  const budgetRes = await publishWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 4000 });
  assert.equal(budgetRes.statusCode, 200);
  const budgetBody = JSON.parse(budgetRes.body);
  assert.equal(budgetBody.deferred, true);
  assert.equal(budgetBody.processed, 0);
  assert.equal(dbPubs[0].status, "queued", "Publication must remain queued (not orphaned in publishing)");
}

// ---------------------------------------------------------------------------
// 3. PARALLEL CAS + DUPLICATE SCENE IDEMPOTENCY + UNCERTAIN 5xx PAUSE: video-batch-worker
// ---------------------------------------------------------------------------
async function testVideoBatchParallelDuplicateAndRetry() {
  const batches = [
    {
      id: "batch-1",
      client_id: "client-1",
      plan_asset_id: "plan-1",
      scene_numbers: [1, 2],
      next_index: 0,
      clip_limit: 2,
      submitted_count: 0,
      status: "queued",
      current_job_id: null,
      lease_expires_at: null,
      created_by: "user-1"
    }
  ];
  const jobs = [];
  let providerCalls = 0;

  function mockVideoFetch({ providerStatus = 200, providerThrow = false } = {}) {
    return async (url, init = {}) => {
      const u = String(url);
      const method = (init.method || "GET").toUpperCase();

      if (u.includes("/rest/v1/video_generation_batches?")) {
        if (method === "GET") {
          if (u.includes("status=eq.running&lease_expires_at=lt.")) return jsonRes([]);
          if (u.includes("status=eq.queued")) return jsonRes(batches.filter((b) => b.status === "queued").map((b) => ({ ...b })));
          if (u.includes("id=eq.")) {
            const id = decodeURIComponent(u.split("id=eq.")[1].split("&")[0]);
            return jsonRes(batches.filter((b) => b.id === id).map((b) => ({ ...b })));
          }
        }
        if (method === "PATCH") {
          const id = decodeURIComponent(u.split("id=eq.")[1].split("&")[0]);
          const b = batches.find((x) => x.id === id);
          if (!b) return jsonRes([]);
          // Enforce CAS filters (&status=eq.queued, &status=eq.running, &next_index=eq.N)
          const statusFilter = u.match(/status=eq\.([^&]+)/);
          if (statusFilter && b.status !== decodeURIComponent(statusFilter[1])) return jsonRes([]);
          const idxFilter = u.match(/next_index=eq\.([^&]+)/);
          if (idxFilter && String(b.next_index) !== decodeURIComponent(idxFilter[1])) return jsonRes([]);
          Object.assign(b, JSON.parse(init.body || "{}"));
          return jsonRes([{ ...b }]);
        }
      }
      if (u.includes("/rest/v1/brand_assets")) {
        if (method === "GET") {
          return jsonRes([{
            id: "plan-1",
            title: "Promo Plan",
            metadata: {
              video_plan: {
                format: "reels",
                scenes: [
                  { scene_number: 1, visual_description: "Scene 1", duration_seconds: 8 },
                  { scene_number: 2, visual_description: "Scene 2", duration_seconds: 8 }
                ]
              }
            }
          }]);
        }
        if (method === "POST") return jsonRes([{ id: "asset-" + (jobs.length + 1) }]);
        if (method === "PATCH") return jsonRes([{ id: "asset-1" }]);
      }
      if (u.includes("/rest/v1/creative_generation_jobs")) {
        if (method === "GET" && u.includes("idempotency_key=eq.")) {
          const key = decodeURIComponent(u.split("idempotency_key=eq.")[1].split("&")[0]);
          return jsonRes(jobs.filter((j) => j.idempotency_key === key));
        }
        if (method === "POST") {
          const row = { id: "job-" + (jobs.length + 1), ...JSON.parse(init.body || "{}") };
          jobs.push(row);
          return jsonRes([row]);
        }
        if (method === "PATCH") {
          const id = decodeURIComponent(u.split("id=eq.")[1].split("&")[0]);
          const j = jobs.find((x) => x.id === id);
          if (j) Object.assign(j, JSON.parse(init.body || "{}"));
          return jsonRes(j ? [j] : []);
        }
      }
      if (u.includes("api.elevenlabs.io")) {
        providerCalls++;
        await new Promise((r) => setTimeout(r, 20));
        if (providerThrow) throw new Error("socket hang up");
        if (providerStatus !== 200) return jsonRes({ detail: { message: "Provider error" } }, providerStatus);
        return jsonRes({ id: "prov-" + providerCalls, status: "pending" }, 200);
      }
      throw new Error("Unexpected URL in video batch test: " + method + " " + u);
    };
  }

  // Parallel: 2 instances race to claim batch-1 -> exact 1 CAS winner & 1 provider call
  globalThis.fetch = mockVideoFetch({ providerStatus: 200 });
  const [vA, vB] = await Promise.all([
    videoWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 }),
    videoWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 })
  ]);
  assert.equal(vA.statusCode, 200);
  assert.equal(vB.statusCode, 200);
  assert.equal(providerCalls, 1, "Exact-once provider submission across 2 parallel video-batch-worker instances");
  assert.equal(batches[0].next_index, 1);
  assert.equal(batches[0].status, "queued");

  // Duplicate scene idempotency_key: scene 2 already has a confirmed provider_job_id -> advances without calling provider
  jobs.push({
    id: "job-existing-scene-2",
    client_id: "client-1",
    idempotency_key: "plan-1:scene:2",
    provider_job_id: "prov-already-exists",
    status: "running"
  });
  await videoWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 });
  assert.equal(providerCalls, 1, "Duplicate scene idempotency_key must NOT submit a second paid provider call");
  assert.equal(batches[0].next_index, 2);
  assert.equal(batches[0].status, "completed");

  // Uncertain 5xx / network error pauses batch instead of blindly retrying and double-charging
  batches[0] = {
    id: "batch-uncertain",
    client_id: "client-1",
    plan_asset_id: "plan-2",
    scene_numbers: [1],
    next_index: 0,
    clip_limit: 1,
    submitted_count: 0,
    status: "queued",
    current_job_id: null,
    lease_expires_at: null,
    created_by: "user-1"
  };
  globalThis.fetch = mockVideoFetch({ providerStatus: 502 });
  await videoWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 });
  assert.equal(batches[0].status, "paused", "Uncertain 502 after submission must pause batch to prevent double charge");

  // Definite 4xx rejection marks batch failed
  batches[0] = {
    id: "batch-4xx",
    client_id: "client-1",
    plan_asset_id: "plan-3",
    scene_numbers: [1],
    next_index: 0,
    clip_limit: 1,
    submitted_count: 0,
    status: "queued",
    current_job_id: null,
    lease_expires_at: null,
    created_by: "user-1"
  };
  globalThis.fetch = mockVideoFetch({ providerStatus: 400 });
  await videoWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000 });
  assert.equal(batches[0].status, "failed", "4xx rejection must mark batch failed");
}

// ---------------------------------------------------------------------------
// 4. DISPATCHER DUPLICATE SLOT + FAILED SLOT RETRY + OVERLAP 409
// ---------------------------------------------------------------------------
async function testDispatcherDuplicateAndRetry() {
  resetTriggerStateForTests();
  resetDispatcherStateForTests();
  let calls = 0;
  let failOnce = true;
  const fakeWorker = {
    runWorker: async () => {
      calls++;
      if (failOnce) {
        failOnce = false;
        return { statusCode: 503, body: JSON.stringify({ ok: false }) };
      }
      return { statusCode: 200, body: JSON.stringify({ ok: true }) };
    }
  };
  const slot = "2026-12-21T15:00:00.000Z";
  const rFail = await dispatchScheduledWorker("agent-worker", fakeWorker, { nextRun: slot });
  assert.equal(rFail.statusCode, 503);
  const rRetry = await dispatchScheduledWorker("agent-worker", fakeWorker, { nextRun: slot });
  assert.equal(rRetry.statusCode, 200);
  assert.equal(JSON.parse(rRetry.body).skipped, undefined, "Retry after 503 must execute");
  const rDup = await dispatchScheduledWorker("agent-worker", fakeWorker, { nextRun: slot });
  assert.equal(rDup.statusCode, 200);
  assert.equal(JSON.parse(rDup.body).skipped, true, "Duplicate delivery after 200 must skip");
  assert.equal(calls, 2);
}


// ---------------------------------------------------------------------------
// 5. PARALLEL TOKEN REFRESH RACE CONDITION (X rotating tokens, Meta, Cross-caller)
// ---------------------------------------------------------------------------
async function testTokenRefreshParallelRace() {
  const socialRefreshWorker = require("../netlify/functions/social-token-refresh");
  const metaRefreshWorker = require("../netlify/functions/meta-token-refresh");
  const { decryptCredentialBundle } = require("../netlify/functions/_shared/aivanta");
  const {
    ensureFreshAccountCredentials,
    resetRefreshLeaseStateForTests
  } = require("../netlify/functions/_shared/oauth-token-refresh");

  process.env.X_CLIENT_ID = "mock-x-client-id";
  process.env.X_CLIENT_SECRET = "mock-x-client-secret";

  function createRotatingXMockDb({ enableLeaseRpc = true, providerDelayMs = 25 } = {}) {
    const nowIso = "2026-12-21T12:00:00.000Z";
    const account = {
      id: "acct-x-race-1",
      client_id: "client-1",
      platform: "x",
      status: "connected",
      auth_method: "oauth",
      access_token_ciphertext: encryptBundle({ access_token: "old-x-access", provider: "x" }),
      refresh_token_ciphertext: encryptBundle({ refresh_token: "rt-1" }),
      token_expires_at: new Date(Date.now() + 2 * 60 * 1000).toISOString(),
      refresh_expires_at: null,
      updated_at: nowIso,
      refresh_lease_token: null,
      refresh_lease_expires_at: null
    };
    let activeRefreshToken = "rt-1";
    let providerCalls = 0;
    let reauthWrites = 0;
    let seq = 0;

    function mockFetch(url, init = {}) {
      const u = String(url);
      const method = (init.method || "GET").toUpperCase();

      if (u.includes("/rest/v1/rpc/aivanta_claim_account_refresh")) {
        if (!enableLeaseRpc) {
          return Promise.resolve(jsonRes({
            code: "PGRST202",
            message: "Could not find the function public.aivanta_claim_account_refresh in the schema cache"
          }, 404));
        }
        const body = JSON.parse(init.body || "{}");
        const expired = !account.refresh_lease_expires_at || Date.parse(account.refresh_lease_expires_at) < Date.now();
        const leaseFree = !account.refresh_lease_token || expired;
        const ctMatch = !body.p_expected_access_ciphertext || account.access_token_ciphertext === body.p_expected_access_ciphertext;
        if (account.id === body.p_account_id && account.status === "connected" && leaseFree && ctMatch) {
          const token = "lease-" + (++seq);
          account.refresh_lease_token = token;
          account.refresh_lease_expires_at = new Date(Date.now() + (body.p_lease_seconds || 60) * 1000).toISOString();
          return Promise.resolve(jsonRes(token));
        }
        return Promise.resolve(jsonRes(null));
      }

      if (u.includes("/rest/v1/rpc/aivanta_release_account_refresh")) {
        const body = JSON.parse(init.body || "{}");
        if (account.id === body.p_account_id && account.refresh_lease_token === body.p_lease_token) {
          account.refresh_lease_token = null;
          account.refresh_lease_expires_at = null;
          return Promise.resolve(jsonRes(true));
        }
        return Promise.resolve(jsonRes(false));
      }

      if (u.includes("/rest/v1/social_accounts?")) {
        if (method === "GET") {
          return Promise.resolve(jsonRes([{ ...account }]));
        }
        if (method === "PATCH") {
          const leaseFilter = u.match(/refresh_lease_token=eq\.([^&]+)/);
          if (leaseFilter && account.refresh_lease_token !== decodeURIComponent(leaseFilter[1])) {
            return Promise.resolve(jsonRes([]));
          }
          const updatedFilter = u.match(/updated_at=eq\.([^&]+)/);
          if (updatedFilter && account.updated_at !== decodeURIComponent(updatedFilter[1])) {
            return Promise.resolve(jsonRes([]));
          }
          const patch = JSON.parse(init.body || "{}");
          if (patch.status === "reauthorization_required") reauthWrites++;
          Object.assign(account, patch);
          return Promise.resolve(jsonRes([{ ...account }]));
        }
      }

      if (u === "https://api.x.com/2/oauth2/token") {
        providerCalls++;
        const params = new URLSearchParams(String(init.body || ""));
        const sentRt = params.get("refresh_token");
        return new Promise((resolve) => setTimeout(() => {
          if (sentRt === activeRefreshToken) {
            activeRefreshToken = "rt-2";
            resolve(jsonRes({
              access_token: "fresh-x-access-2",
              refresh_token: "rt-2",
              expires_in: 7200,
              token_type: "bearer"
            }, 200));
          } else {
            resolve(jsonRes({ error: "invalid_grant", error_description: "Refresh token already rotated." }, 400));
          }
        }, providerDelayMs));
      }

      throw new Error("Unexpected URL in token refresh race test: " + u);
    }

    return {
      account,
      mockFetch,
      getProviderCalls: () => providerCalls,
      getReauthWrites: () => reauthWrites
    };
  }

  // 5A. DB Lease RPC active: 2 parallel instances (bypassInProcessLock: true) race on 1 X account
  {
    resetRefreshLeaseStateForTests();
    const sim = createRotatingXMockDb({ enableLeaseRpc: true });
    globalThis.fetch = sim.mockFetch;

    const [rA, rB] = await Promise.all([
      socialRefreshWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000, bypassInProcessLock: true }),
      socialRefreshWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000, bypassInProcessLock: true })
    ]);
    assert.equal(rA.statusCode, 200);
    assert.equal(rB.statusCode, 200);
    const bA = JSON.parse(rA.body);
    const bB = JSON.parse(rB.body);
    assert.equal(bA.refreshed + bB.refreshed, 1, "Exactly one worker must refresh the account");
    assert.equal(bA.skipped + bB.skipped, 1, "Second worker must skip when lease is held");
    assert.equal(bA.reauthorization_required + bB.reauthorization_required, 0, "Healthy account must never be marked reauthorization_required");
    assert.equal(sim.getProviderCalls(), 1, "OAuth provider must be called exactly once");
    assert.equal(sim.getReauthWrites(), 0, "Zero reauthorization_required writes");
    assert.equal(sim.account.status, "connected");
    assert.equal(sim.account.refresh_lease_token, null, "Lease must be released after refresh");
    assert.equal(decryptCredentialBundle(sim.account.access_token_ciphertext).access_token, "fresh-x-access-2");
    assert.equal(decryptCredentialBundle(sim.account.refresh_token_ciphertext).refresh_token, "rt-2");
  }

  // 5B. Stale list read after Worker A already finished and released lease
  {
    resetRefreshLeaseStateForTests();
    const sim = createRotatingXMockDb({ enableLeaseRpc: true, providerDelayMs: 5 });
    const staleSnapshot = { ...sim.account };
    let firstList = true;
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.includes("/rest/v1/social_accounts?") && (init.method || "GET") === "GET" && u.includes("platform=in.")) {
        if (firstList) {
          firstList = false;
          return jsonRes([{ ...staleSnapshot }]);
        }
        // Second worker returns the stale snapshot captured BEFORE Worker A finished
        return jsonRes([{ ...staleSnapshot }]);
      }
      return sim.mockFetch(url, init);
    };

    const r1 = await socialRefreshWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000, bypassInProcessLock: true });
    assert.equal(JSON.parse(r1.body).refreshed, 1);
    assert.equal(sim.account.refresh_lease_token, null);

    // Worker B now runs with staleSnapshot (rt-1) after lease was already released
    const r2 = await socialRefreshWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000, bypassInProcessLock: true });
    const b2 = JSON.parse(r2.body);
    assert.equal(b2.refreshed, 0);
    assert.equal(b2.skipped, 1, "Stale ciphertext must be rejected by claim RPC");
    assert.equal(b2.reauthorization_required, 0);
    assert.equal(sim.getProviderCalls(), 1, "Stale worker must not call provider");
    assert.equal(sim.account.status, "connected");
  }

  // 5C. Fallback mode (DB lease RPC absent / 404 PGRST202, unapplied migration):
  //     Worker A succeeds (rt-1 -> rt-2), Worker B gets invalid_grant from X.
  //     Re-read + CAS guard must prevent Worker B from writing reauthorization_required!
  {
    resetRefreshLeaseStateForTests();
    const sim = createRotatingXMockDb({ enableLeaseRpc: false, providerDelayMs: 15 });
    globalThis.fetch = sim.mockFetch;

    const [rA, rB] = await Promise.all([
      socialRefreshWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000, bypassInProcessLock: true }),
      socialRefreshWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000, bypassInProcessLock: true })
    ]);
    const bA = JSON.parse(rA.body);
    const bB = JSON.parse(rB.body);
    assert.equal(bA.refreshed + bB.refreshed, 1, "One worker refreshes successfully");
    assert.equal(bA.reauthorization_required + bB.reauthorization_required, 0, "Second worker must NOT mark reauthorization_required after invalid_grant when account was refreshed");
    assert.equal(sim.getReauthWrites(), 0, "Zero reauthorization_required writes in fallback mode");
    assert.equal(sim.account.status, "connected", "Account must remain connected");
    assert.equal(decryptCredentialBundle(sim.account.access_token_ciphertext).access_token, "fresh-x-access-2");
    assert.equal(decryptCredentialBundle(sim.account.refresh_token_ciphertext).refresh_token, "rt-2");
  }

  // 5D. Parallel meta-token-refresh (2 instances racing on 1 Instagram account with DB lease active)
  {
    resetRefreshLeaseStateForTests();
    const igAccount = {
      id: "acct-ig-race-1",
      client_id: "client-1",
      platform: "instagram",
      external_account_id: "ig-123",
      status: "connected",
      auth_method: "oauth",
      access_token_ciphertext: encryptBundle({ access_token: "old-ig-token", login_type: "instagram_login" }),
      token_expires_at: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
      updated_at: "2026-12-21T12:00:00.000Z",
      refresh_lease_token: null,
      refresh_lease_expires_at: null
    };
    let igCalls = 0;
    let leaseSeq = 0;
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      const method = (init.method || "GET").toUpperCase();
      if (u.includes("/rest/v1/rpc/aivanta_claim_account_refresh")) {
        const body = JSON.parse(init.body || "{}");
        if (!igAccount.refresh_lease_token && (!body.p_expected_access_ciphertext || igAccount.access_token_ciphertext === body.p_expected_access_ciphertext)) {
          igAccount.refresh_lease_token = "ig-lease-" + (++leaseSeq);
          igAccount.refresh_lease_expires_at = new Date(Date.now() + 60000).toISOString();
          return jsonRes(igAccount.refresh_lease_token);
        }
        return jsonRes(null);
      }
      if (u.includes("/rest/v1/rpc/aivanta_release_account_refresh")) {
        const body = JSON.parse(init.body || "{}");
        if (igAccount.refresh_lease_token === body.p_lease_token) {
          igAccount.refresh_lease_token = null;
          igAccount.refresh_lease_expires_at = null;
          return jsonRes(true);
        }
        return jsonRes(false);
      }
      if (u.includes("/rest/v1/social_accounts?")) {
        if (method === "GET") return jsonRes([{ ...igAccount }]);
        if (method === "PATCH") {
          const leaseFilter = u.match(/refresh_lease_token=eq\.([^&]+)/);
          if (leaseFilter && igAccount.refresh_lease_token !== decodeURIComponent(leaseFilter[1])) return jsonRes([]);
          Object.assign(igAccount, JSON.parse(init.body || "{}"));
          return jsonRes([{ ...igAccount }]);
        }
      }
      if (u.startsWith("https://graph.instagram.com/refresh_access_token")) {
        igCalls++;
        await new Promise((r) => setTimeout(r, 20));
        return jsonRes({ access_token: "fresh-ig-token", expires_in: 5184000 }, 200);
      }
      throw new Error("Unexpected URL in Meta parallel refresh test: " + u);
    };

    const [mA, mB] = await Promise.all([
      metaRefreshWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000, bypassInProcessLock: true }),
      metaRefreshWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000, bypassInProcessLock: true })
    ]);
    assert.equal(JSON.parse(mA.body).refreshed + JSON.parse(mB.body).refreshed, 1);
    assert.equal(JSON.parse(mA.body).skipped + JSON.parse(mB.body).skipped, 1);
    assert.equal(igCalls, 1, "Instagram refresh endpoint called exactly once");
    assert.equal(igAccount.status, "connected");
    assert.equal(igAccount.refresh_lease_token, null);
  }

  // 5E. Cross-caller race: scheduled social-token-refresh vs publish-time ensureFreshAccountCredentials
  {
    resetRefreshLeaseStateForTests();
    const sim = createRotatingXMockDb({ enableLeaseRpc: true, providerDelayMs: 25 });
    globalThis.fetch = sim.mockFetch;

    const [schedRes, pubCreds] = await Promise.all([
      socialRefreshWorker.runWorker({ trigger: "scheduled", timeBudgetMs: 22000, bypassInProcessLock: true }),
      ensureFreshAccountCredentials(
        { social_account_id: sim.account.id, client_id: sim.account.client_id, platform: "x", credentials_ciphertext: sim.account.access_token_ciphertext },
        10 * 60 * 1000,
        { bypassInProcessLock: true }
      )
    ]);
    assert.equal(schedRes.statusCode, 200);
    assert.equal(sim.getProviderCalls(), 1, "Cross-caller race must trigger exactly 1 provider refresh");
    assert.equal(sim.getReauthWrites(), 0);
    assert.equal(sim.account.status, "connected");
    assert.ok(pubCreds && pubCreds.access_token, "Publish caller must receive valid credentials without forcing reauth");
  }
}

async function main() {
  await testAgentWorkerParallelAndTimeout();
  await testMarketingPublishParallelAndRetry();
  await testVideoBatchParallelDuplicateAndRetry();
  await testDispatcherDuplicateAndRetry();
  await testTokenRefreshParallelRace();
  console.log("PASS: duplicate execution, parallel multi-instance claim, token refresh race, timeout & retry tests (5/5 suites)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
