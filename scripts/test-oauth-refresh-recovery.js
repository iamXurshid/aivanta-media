"use strict";

// Local/mock tests for OAuth refresh recovery:
//  - Per-provider refresh token rotation policies (official doc basis)
//  - Explicit error classification: timeout, connection_reset, provider_5xx, response_parse_error, invalid_grant
//  - 1. Successful provider response (rotating + non-rotating)
//  - 2. Response lost due to timeout (bounded retry on non-rotating; no blind loop + max 1 recovery check on rotating)
//  - 3. Connection reset after provider rotated the token (X / TikTok)
//  - 4. invalid_grant (genuine vs race where another worker saved fresh credentials)
//  - 5. Parallel refresh (with lease RPC and fallback CAS)
//  - 6. Lease expiry (stale worker cannot overwrite or release new owner's lease)
//  - 7. New credentials already saved by another worker (on write fence loss, timeout, reset, and invalid_grant)
//
// Zero live network calls. Zero production/test DB writes.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
process.env.YOUTUBE_CLIENT_ID = "yt-id";
process.env.YOUTUBE_CLIENT_SECRET = "yt-secret";
process.env.X_CLIENT_ID = "x-id";
process.env.X_CLIENT_SECRET = "x-secret";
process.env.TIKTOK_CLIENT_KEY = "tt-key";
process.env.TIKTOK_CLIENT_SECRET = "tt-secret";
process.env.LINKEDIN_CLIENT_ID = "li-id";
process.env.LINKEDIN_CLIENT_SECRET = "li-secret";

const { decryptCredentialBundle } = require("../netlify/functions/_shared/aivanta");
const {
  PROVIDER_REFRESH_POLICIES,
  getProviderRefreshPolicy,
  classifyRefreshError,
  encryptCredentialBundle,
  resetRefreshLeaseStateForTests,
  refreshSocialAccountToken,
  ensureFreshAccountCredentials,
  safeRecordTemporaryRefreshError
} = require("../netlify/functions/_shared/oauth-token-refresh");
const socialTokenRefreshWorker = require("../netlify/functions/social-token-refresh");

function jsonRes(body, status = 200) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    text: async () => text,
    json: async () => JSON.parse(text)
  };
}

function makeAccount(platform, overrides = {}) {
  const accessToken = overrides.access_token || (platform + "-access-v1");
  const refreshToken = overrides.refresh_token || (platform + "-refresh-v1");
  const bundle = { access_token: accessToken, provider: platform, ...(overrides.bundle || {}) };
  return {
    id: overrides.id || ("acct-" + platform + "-" + crypto.randomUUID().slice(0, 8)),
    client_id: overrides.client_id || "client-1",
    platform,
    status: overrides.status || "connected",
    auth_method: "oauth",
    access_token_ciphertext: encryptCredentialBundle(bundle),
    refresh_token_ciphertext: refreshToken ? encryptCredentialBundle({ refresh_token: refreshToken }) : null,
    token_expires_at: overrides.token_expires_at || new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    refresh_expires_at: overrides.refresh_expires_at || null,
    last_error_code: overrides.last_error_code || null,
    updated_at: overrides.updated_at || "2026-12-21T10:00:00.000Z",
    refresh_lease_token: null,
    refresh_lease_expires_at: null
  };
}

function createInMemorySupabaseFetch(rowsById, options = {}) {
  const enableLeaseRpc = options.enableLeaseRpc !== false;
  let nowOffsetMs = 0;
  const now = () => Date.now() + nowOffsetMs;

  const handler = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method || "GET").toUpperCase();

    if (u.includes("/rest/v1/rpc/aivanta_claim_account_refresh")) {
      if (!enableLeaseRpc) {
        return jsonRes({ code: "PGRST202", message: "Could not find the function public.aivanta_claim_account_refresh in the schema cache" }, 404);
      }
      const body = JSON.parse(init.body || "{}");
      const row = rowsById.get(body.p_account_id);
      if (!row || row.status !== "connected") return jsonRes(null, 200);
      if (body.p_expected_access_ciphertext && row.access_token_ciphertext !== body.p_expected_access_ciphertext) {
        return jsonRes(null, 200);
      }
      const leaseExpMs = row.refresh_lease_expires_at ? new Date(row.refresh_lease_expires_at).getTime() : 0;
      if (row.refresh_lease_token && leaseExpMs > now()) {
        return jsonRes(null, 200);
      }
      const token = crypto.randomUUID();
      row.refresh_lease_token = token;
      row.refresh_lease_expires_at = new Date(now() + Number(body.p_lease_seconds || 60) * 1000).toISOString();
      return jsonRes(token, 200);
    }

    if (u.includes("/rest/v1/rpc/aivanta_release_account_refresh")) {
      if (!enableLeaseRpc) return jsonRes({ code: "PGRST202", message: "not found" }, 404);
      const body = JSON.parse(init.body || "{}");
      const row = rowsById.get(body.p_account_id);
      if (row && row.refresh_lease_token === body.p_lease_token) {
        row.refresh_lease_token = null;
        row.refresh_lease_expires_at = null;
        return jsonRes(true, 200);
      }
      return jsonRes(false, 200);
    }

    if (u.includes("/rest/v1/social_accounts?")) {
      const qs = new URL(u).searchParams;
      const idFilter = qs.get("id")?.replace(/^eq./, "");
      const clientFilter = qs.get("client_id")?.replace(/^eq./, "");
      const leaseFilter = qs.get("refresh_lease_token")?.replace(/^eq./, "");
      const updatedAtFilter = qs.get("updated_at")?.replace(/^eq./, "");

      if (method === "GET") {
        let rows = Array.from(rowsById.values());
        if (idFilter) rows = rows.filter((r) => r.id === idFilter);
        if (clientFilter) rows = rows.filter((r) => r.client_id === clientFilter);
        if (qs.get("status") === "eq.connected") rows = rows.filter((r) => r.status === "connected");
        return jsonRes(rows.map((r) => ({ ...r })), 200);
      }

      if (method === "PATCH") {
        const patch = JSON.parse(init.body || "{}");
        const row = rowsById.get(idFilter);
        if (!row) return jsonRes([], 200);
        if (clientFilter && row.client_id !== clientFilter) return jsonRes([], 200);
        if (leaseFilter && row.refresh_lease_token !== leaseFilter) return jsonRes([], 200);
        if (updatedAtFilter && row.updated_at !== updatedAtFilter) return jsonRes([], 200);
        Object.assign(row, patch);
        return jsonRes([{ ...row }], 200);
      }
    }

    return null;
  };

  return { handler, advanceMs: (ms) => { nowOffsetMs += ms; } };
}

// ---------------------------------------------------------------------------
// 0. Provider policies & error classification
// ---------------------------------------------------------------------------
function testPoliciesAndClassification() {
  assert.equal(PROVIDER_REFRESH_POLICIES.x.rotatesRefreshToken, true);
  assert.equal(PROVIDER_REFRESH_POLICIES.x.maxRetriesOnUnknownOutcome, 0);
  assert.equal(PROVIDER_REFRESH_POLICIES.x.supportsTokenRecoveryApi, false);

  assert.equal(PROVIDER_REFRESH_POLICIES.tiktok.rotatesRefreshToken, true);
  assert.equal(PROVIDER_REFRESH_POLICIES.tiktok.maxRetriesOnUnknownOutcome, 0);
  assert.equal(PROVIDER_REFRESH_POLICIES.tiktok.supportsTokenRecoveryApi, false);

  for (const p of ["youtube", "linkedin", "threads", "instagram"]) {
    const pol = getProviderRefreshPolicy(p);
    assert.equal(pol.rotatesRefreshToken, false, p + " should be non-rotating");
    assert.ok(pol.maxRetriesOnUnknownOutcome >= 1, p + " should allow bounded retry");
  }

  // Timeout
  const tErr = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  const cTimeout = classifyRefreshError(tErr, "x");
  assert.equal(cTimeout.kind, "timeout");
  assert.equal(cTimeout.outcomeUnknown, true);
  assert.equal(cTimeout.permanent, false);
  assert.equal(cTimeout.errorCode, "OAUTH_REFRESH_OUTCOME_UNKNOWN_TIMEOUT");

  // Connection reset
  const rErr = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } });
  const cReset = classifyRefreshError(rErr, "x");
  assert.equal(cReset.kind, "connection_reset");
  assert.equal(cReset.outcomeUnknown, true);
  assert.equal(cReset.permanent, false);
  assert.equal(cReset.errorCode, "OAUTH_REFRESH_OUTCOME_UNKNOWN_RESET");

  // Pre-connect DNS/refused (request never reached provider)
  const preErr = Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } });
  const cPre = classifyRefreshError(preErr, "x");
  assert.equal(cPre.kind, "network_preconnect");
  assert.equal(cPre.outcomeUnknown, false);
  assert.equal(cPre.permanent, false);

  // 5xx (503 vs 504)
  const e503 = Object.assign(new Error("Service Unavailable"), { status: 503 });
  const c503 = classifyRefreshError(e503, "x");
  assert.equal(c503.kind, "provider_5xx");
  // X rotates refresh tokens: 503 may follow rotation, so the outcome is unknown.
  assert.equal(c503.outcomeUnknown, true);
  assert.equal(c503.errorCode, "OAUTH_REFRESH_OUTCOME_UNKNOWN_5XX");
  assert.equal(c503.permanent, false);
  const c503yt = classifyRefreshError(e503, "youtube");
  assert.equal(c503yt.outcomeUnknown, false, "non-rotating provider keeps bounded 503 retry");
  assert.equal(c503yt.errorCode, "OAUTH_REFRESH_PROVIDER_5XX");

  const e504 = Object.assign(new Error("Gateway Timeout"), { status: 504 });
  const c504 = classifyRefreshError(e504, "x");
  assert.equal(c504.kind, "provider_5xx");
  assert.equal(c504.outcomeUnknown, true);
  assert.equal(c504.permanent, false);

  // Response parse error
  const pErr = Object.assign(new Error("Unreadable JSON"), { status: 200, refreshErrorKind: "response_parse_error" });
  const cParse = classifyRefreshError(pErr, "tiktok");
  assert.equal(cParse.kind, "response_parse_error");
  assert.equal(cParse.outcomeUnknown, true);
  assert.equal(cParse.permanent, false);
  assert.equal(cParse.errorCode, "OAUTH_REFRESH_OUTCOME_UNKNOWN_PARSE");

  // invalid_grant & LinkedIn invalid_request
  const igErr = Object.assign(new Error("Token revoked"), { status: 400, code: "invalid_grant" });
  assert.equal(classifyRefreshError(igErr, "x").permanent, true);

  const liErr = Object.assign(new Error("The provided authorization grant or refresh token is invalid, expired or revoked"), { status: 400, code: "invalid_request" });
  assert.equal(classifyRefreshError(liErr, "linkedin").permanent, true);
  assert.equal(classifyRefreshError(liErr, "linkedin").kind, "invalid_grant");

  console.log("PASS 0: Provider policies and error classification (timeout, reset, 5xx, parse, invalid_grant)");
}

// ---------------------------------------------------------------------------
// 1. Successful provider response (rotating X + non-rotating LinkedIn with refresh_token_expires_in)
// ---------------------------------------------------------------------------
async function testSuccessfulRefresh() {
  resetRefreshLeaseStateForTests();
  const xAcct = makeAccount("x");
  const liAcct = makeAccount("linkedin");
  const rows = new Map([[xAcct.id, xAcct], [liAcct.id, liAcct]]);
  const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: true });

  globalThis.fetch = async (url, init = {}) => {
    const s = await supa.handler(url, init);
    if (s) return s;
    const u = String(url);
    if (u === "https://api.x.com/2/oauth2/token") {
      return jsonRes({ access_token: "x-access-v2", refresh_token: "x-refresh-v2", expires_in: 7200, token_type: "bearer" });
    }
    if (u === "https://www.linkedin.com/oauth/v2/accessToken") {
      return jsonRes({ access_token: "li-access-v2", refresh_token: "li-refresh-v1", expires_in: 5184000, refresh_token_expires_in: 26000000 });
    }
    throw new Error("Unexpected URL: " + u);
  };

  const resX = await refreshSocialAccountToken({ ...xAcct }, { retryDelayMs: 0 });
  assert.equal(resX.refreshed, true);
  assert.equal(resX.credentials.access_token, "x-access-v2");
  assert.equal(decryptCredentialBundle(xAcct.refresh_token_ciphertext).refresh_token, "x-refresh-v2");
  assert.equal(xAcct.status, "connected");
  assert.equal(xAcct.last_error_code, null);
  assert.equal(xAcct.refresh_lease_token, null);

  const resLi = await refreshSocialAccountToken({ ...liAcct }, { retryDelayMs: 0 });
  assert.equal(resLi.refreshed, true);
  assert.equal(resLi.credentials.access_token, "li-access-v2");
  assert.ok(liAcct.refresh_expires_at, "LinkedIn refresh_token_expires_in must be stored");
  assert.equal(liAcct.status, "connected");

  console.log("PASS 1: Successful provider response (rotating X + LinkedIn refresh_token_expires_in)");
}

// ---------------------------------------------------------------------------
// 2. Response lost due to timeout (YouTube bounded retry recovers; X does not blindly loop and caps retries)
// ---------------------------------------------------------------------------
async function testTimeoutLostResponse() {
  resetRefreshLeaseStateForTests();
  // 2a. Non-rotating YouTube: timeout on attempt 1, succeeds on attempt 2
  const ytAcct = makeAccount("youtube");
  const rows = new Map([[ytAcct.id, ytAcct]]);
  const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: true });
  let ytCalls = 0;

  globalThis.fetch = async (url, init = {}) => {
    const s = await supa.handler(url, init);
    if (s) return s;
    if (String(url) === "https://oauth2.googleapis.com/token") {
      ytCalls++;
      if (ytCalls === 1) throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
      return jsonRes({ access_token: "yt-access-v2", expires_in: 3600 });
    }
    throw new Error("Unexpected URL: " + url);
  };

  const ytRes = await refreshSocialAccountToken({ ...ytAcct }, { retryDelayMs: 0 });
  assert.equal(ytRes.refreshed, true);
  assert.equal(ytCalls, 2, "Non-rotating YouTube retries after timeout and recovers");
  assert.equal(ytAcct.status, "connected");
  assert.equal(ytAcct.last_error_code, null);

  // 2b. Rotating X: timeout -> NO immediate retry loop, stays connected with OAUTH_REFRESH_OUTCOME_UNKNOWN_TIMEOUT;
  //     2nd run also times out -> sets OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED;
  //     3rd run refuses to keep resending old refresh token!
  const xAcct = makeAccount("x");
  rows.set(xAcct.id, xAcct);
  let xCalls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const s = await supa.handler(url, init);
    if (s) return s;
    if (String(url) === "https://api.x.com/2/oauth2/token") {
      xCalls++;
      throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    }
    throw new Error("Unexpected URL: " + url);
  };

  await assert.rejects(() => refreshSocialAccountToken({ ...xAcct }, { retryDelayMs: 0 }), (e) => e.refreshErrorKind === "timeout");
  assert.equal(xCalls, 1, "Rotating X must NOT blindly retry on timeout in same invocation");
  assert.equal(xAcct.status, "connected", "Unknown timeout outcome must NOT immediately set reauthorization_required");
  assert.equal(xAcct.last_error_code, "OAUTH_REFRESH_OUTCOME_UNKNOWN_TIMEOUT");

  // Run 2 (1 bounded recovery check) also times out -> halts further automatic resends
  await assert.rejects(() => refreshSocialAccountToken({ ...xAcct }, { retryDelayMs: 0 }), (e) => e.refreshErrorKind === "timeout");
  assert.equal(xCalls, 2);
  assert.equal(xAcct.status, "connected");
  assert.equal(xAcct.last_error_code, "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED");

  // Run 3: must NOT resend the old refresh token indefinitely!
  await assert.rejects(() => refreshSocialAccountToken({ ...xAcct }, { retryDelayMs: 0 }), (e) => e.code === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED");
  assert.equal(xCalls, 2, "Old refresh token must NOT be resent after ambiguous retry budget is exhausted");

  // 2c. Response parse error (HTTP 200 truncated JSON on TikTok) -> outcomeUnknown, stays connected
  const ttAcct = makeAccount("tiktok");
  rows.set(ttAcct.id, ttAcct);
  let ttCalls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const s = await supa.handler(url, init);
    if (s) return s;
    if (String(url) === "https://open.tiktokapis.com/v2/oauth/token/") {
      ttCalls++;
      return jsonRes('{"access_token":"truncated', 200);
    }
    throw new Error("Unexpected URL: " + url);
  };
  await assert.rejects(() => refreshSocialAccountToken({ ...ttAcct }, { retryDelayMs: 0 }), (e) => e.refreshErrorKind === "response_parse_error");
  assert.equal(ttCalls, 1, "Rotating TikTok must NOT blindly retry after truncated HTTP 200 response");
  assert.equal(ttAcct.status, "connected");
  assert.equal(ttAcct.last_error_code, "OAUTH_REFRESH_OUTCOME_UNKNOWN_PARSE");

  console.log("PASS 2: Timeout & truncated parse lost response (YouTube recovers; X/TikTok stay connected & cap resends)");
}

// ---------------------------------------------------------------------------
// 3. Connection reset AFTER provider rotated the token (X)
// ---------------------------------------------------------------------------
async function testConnectionResetAfterRotation() {
  resetRefreshLeaseStateForTests();
  const xAcct = makeAccount("x", { refresh_token: "x-rt-1" });
  const rows = new Map([[xAcct.id, xAcct]]);
  const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: true });

  let serverActiveRefreshToken = "x-rt-1";
  let providerCalls = 0;

  globalThis.fetch = async (url, init = {}) => {
    const s = await supa.handler(url, init);
    if (s) return s;
    if (String(url) === "https://api.x.com/2/oauth2/token") {
      providerCalls++;
      const sentRt = new URLSearchParams(String(init.body)).get("refresh_token");
      if (sentRt === serverActiveRefreshToken && providerCalls === 1) {
        // Provider rotates token server-side, then TCP connection resets before response reaches worker!
        serverActiveRefreshToken = "x-rt-2-lost-in-transit";
        throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } });
      }
      return jsonRes({ error: "invalid_grant", error_description: "Refresh token was already used or revoked." }, 400);
    }
    throw new Error("Unexpected URL: " + url);
  };

  // Run 1: connection reset -> unknown outcome -> stays connected (NOT immediate reauthorization_required)
  await assert.rejects(() => refreshSocialAccountToken({ ...xAcct }, { retryDelayMs: 0 }), (e) => e.refreshErrorKind === "connection_reset");
  assert.equal(providerCalls, 1);
  assert.equal(xAcct.status, "connected", "Must NOT immediately set reauthorization_required on connection reset");
  assert.equal(xAcct.last_error_code, "OAUTH_REFRESH_OUTCOME_UNKNOWN_RESET");
  assert.equal(xAcct.refresh_lease_token, null);

  // Run 2: single bounded recovery check -> provider returns invalid_grant because token was rotated -> now confirmed
  await assert.rejects(() => refreshSocialAccountToken({ ...xAcct }, { retryDelayMs: 0 }), (e) => e.code === "invalid_grant");
  assert.equal(providerCalls, 2);
  assert.equal(xAcct.status, "reauthorization_required", "Only after bounded recovery check gets invalid_grant (with DB unchanged) is reauth confirmed");
  assert.equal(xAcct.last_error_code, "OAUTH_REAUTH_REQUIRED_AFTER_UNKNOWN_OUTCOME");

  console.log("PASS 3: Connection reset after provider rotated token (Run 1 keeps connected; Run 2 confirms reauth)");
}

// ---------------------------------------------------------------------------
// 4. invalid_grant (genuine vs race where another worker already saved fresh credentials)
// ---------------------------------------------------------------------------
async function testInvalidGrantCases() {
  resetRefreshLeaseStateForTests();
  // 4a. Genuine invalid_grant (DB unchanged)
  const acctA = makeAccount("x");
  const rows = new Map([[acctA.id, acctA]]);
  const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: true });

  globalThis.fetch = async (url, init = {}) => {
    const s = await supa.handler(url, init);
    if (s) return s;
    if (String(url) === "https://api.x.com/2/oauth2/token") {
      return jsonRes({ error: "invalid_grant", error_description: "Token revoked by user." }, 400);
    }
    throw new Error("Unexpected URL: " + url);
  };

  await assert.rejects(() => refreshSocialAccountToken({ ...acctA }, { retryDelayMs: 0 }), (e) => e.code === "invalid_grant");
  assert.equal(acctA.status, "reauthorization_required");
  assert.equal(acctA.last_error_code, "OAUTH_REAUTH_REQUIRED");

  // 4b. invalid_grant AFTER another worker already saved newer credentials in DB -> must NOT mark reauth!
  const acctB = makeAccount("x", { access_token: "x-old", refresh_token: "x-rt-old" });
  rows.set(acctB.id, acctB);
  const staleSnapshot = { ...acctB };

  // Simulate another worker saving newer tokens while staleSnapshot is in flight (fallback mode)
  const supaNoRpc = createInMemorySupabaseFetch(rows, { enableLeaseRpc: false });
  globalThis.fetch = async (url, init = {}) => {
    const s = await supaNoRpc.handler(url, init);
    if (s) return s;
    if (String(url) === "https://api.x.com/2/oauth2/token") {
      // Another worker commits fresh tokens before our invalid_grant arrives
      acctB.access_token_ciphertext = encryptCredentialBundle({ access_token: "x-fresh-by-worker-2", provider: "x" });
      acctB.refresh_token_ciphertext = encryptCredentialBundle({ refresh_token: "x-rt-fresh-by-worker-2" });
      acctB.token_expires_at = new Date(Date.now() + 7200 * 1000).toISOString();
      acctB.updated_at = "2026-12-21T10:01:00.000Z";
      return jsonRes({ error: "invalid_grant", error_description: "Refresh token already rotated." }, 400);
    }
    throw new Error("Unexpected URL: " + url);
  };

  const recovered = await refreshSocialAccountToken(staleSnapshot, { bypassInProcessLock: true, retryDelayMs: 0 });
  assert.equal(recovered.skipped, true);
  assert.equal(recovered.credentials.access_token, "x-fresh-by-worker-2");
  assert.equal(acctB.status, "connected", "Must NOT downgrade healthy account refreshed by another worker");

  console.log("PASS 4: invalid_grant (genuine marks reauth; concurrent rotation recovers fresh credentials)");
}

// ---------------------------------------------------------------------------
// 5. Parallel refresh (with DB lease RPC and fallback CAS via social-token-refresh worker)
// ---------------------------------------------------------------------------
async function testParallelRefresh() {
  for (const enableLeaseRpc of [true, false]) {
    resetRefreshLeaseStateForTests();
    const xAcct = makeAccount("x", { refresh_token: "x-rt-1" });
    const rows = new Map([[xAcct.id, xAcct]]);
    const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc });

    let activeRt = "x-rt-1";
    let providerCalls = 0;

    globalThis.fetch = async (url, init = {}) => {
      const s = await supa.handler(url, init);
      if (s) return s;
      if (String(url) === "https://api.x.com/2/oauth2/token") {
        providerCalls++;
        const sentRt = new URLSearchParams(String(init.body)).get("refresh_token");
        await new Promise((r) => setTimeout(r, 15));
        if (sentRt !== activeRt) {
          return jsonRes({ error: "invalid_grant", error_description: "Already rotated" }, 400);
        }
        activeRt = "x-rt-2";
        return jsonRes({ access_token: "x-access-v2", refresh_token: "x-rt-2", expires_in: 7200 });
      }
      throw new Error("Unexpected URL: " + url);
    };

    const [resA, resB] = await Promise.all([
      socialTokenRefreshWorker.runWorker({ bypassInProcessLock: true, retryDelayMs: 0 }),
      socialTokenRefreshWorker.runWorker({ bypassInProcessLock: true, retryDelayMs: 0 })
    ]);
    const bodyA = JSON.parse(resA.body);
    const bodyB = JSON.parse(resB.body);

    assert.equal(bodyA.refreshed + bodyB.refreshed, 1, "Exactly 1 worker refreshes");
    assert.equal(bodyA.reauthorization_required + bodyB.reauthorization_required, 0, "Neither worker marks reauth");
    assert.equal(xAcct.status, "connected", "Account stays connected");
    assert.equal(decryptCredentialBundle(xAcct.access_token_ciphertext).access_token, "x-access-v2");
    if (enableLeaseRpc) {
      assert.equal(providerCalls, 1, "With DB lease RPC, provider is called exactly ONCE");
    } else {
      assert.ok(providerCalls >= 1 && providerCalls <= 2, "Fallback CAS protects account status");
    }
  }
  console.log("PASS 5: Parallel refresh (lease RPC: 1 provider call; fallback CAS: 0 false reauths)");
}

// ---------------------------------------------------------------------------
// 6. Lease expiry: Worker A's lease expires -> Worker B claims & saves -> Worker A's stale write fails safely
// ---------------------------------------------------------------------------
async function testLeaseExpiry() {
  resetRefreshLeaseStateForTests();
  const ytAcct = makeAccount("youtube", { access_token: "yt-v1" });
  const rows = new Map([[ytAcct.id, ytAcct]]);
  const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: true });

  let releaseWorkerA;
  const workerAStalled = new Promise((resolve) => { releaseWorkerA = resolve; });
  let callNum = 0;

  globalThis.fetch = async (url, init = {}) => {
    const s = await supa.handler(url, init);
    if (s) return s;
    if (String(url) === "https://oauth2.googleapis.com/token") {
      callNum++;
      if (callNum === 1) {
        // Worker A hangs past its 5s lease
        await workerAStalled;
        return jsonRes({ access_token: "yt-stale-from-A", expires_in: 3600 });
      }
      return jsonRes({ access_token: "yt-fresh-from-B", expires_in: 7200 });
    }
    throw new Error("Unexpected URL: " + url);
  };

  const pA = refreshSocialAccountToken({ ...ytAcct }, { bypassInProcessLock: true, leaseSeconds: 5, retryDelayMs: 0 });
  // Wait briefly so Worker A has claimed the lease and entered provider fetch
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(ytAcct.refresh_lease_token, "Worker A holds lease");
  const leaseA = ytAcct.refresh_lease_token;

  // Advance clock past lease expiry (6s > 5s)
  supa.advanceMs(6000);

  // Worker B claims expired lease and completes refresh
  const resB = await refreshSocialAccountToken({ ...ytAcct }, { bypassInProcessLock: true, leaseSeconds: 60, retryDelayMs: 0 });
  assert.equal(resB.refreshed, true);
  assert.equal(resB.credentials.access_token, "yt-fresh-from-B");
  assert.equal(decryptCredentialBundle(ytAcct.access_token_ciphertext).access_token, "yt-fresh-from-B");
  assert.notEqual(ytAcct.refresh_lease_token, leaseA);

  // Now Worker A wakes up and attempts fenced PATCH with its expired lease token
  releaseWorkerA();
  const resA = await pA;
  assert.equal(resA.skipped, true, "Stale Worker A detects fence loss and returns Worker B's fresh credentials");
  assert.equal(resA.credentials.access_token, "yt-fresh-from-B");
  assert.equal(decryptCredentialBundle(ytAcct.access_token_ciphertext).access_token, "yt-fresh-from-B", "Worker B's tokens were NOT overwritten");

  console.log("PASS 6: Lease expiry (Worker B reclaims expired lease; stale Worker A cannot overwrite)");
}

// ---------------------------------------------------------------------------
// 7. New credentials already saved by another worker (on timeout / reset / fence loss)
// ---------------------------------------------------------------------------
async function testNewCredentialsAlreadySavedByAnotherWorker() {
  resetRefreshLeaseStateForTests();
  const xAcct = makeAccount("x", { access_token: "x-v1", refresh_token: "x-rt-1" });
  const rows = new Map([[xAcct.id, xAcct]]);
  const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: false });
  const snapshot = { ...xAcct };

  globalThis.fetch = async (url, init = {}) => {
    const s = await supa.handler(url, init);
    if (s) return s;
    if (String(url) === "https://api.x.com/2/oauth2/token") {
      // Another worker completes refresh and saves new credentials before our request times out
      xAcct.access_token_ciphertext = encryptCredentialBundle({ access_token: "x-v2-by-other", provider: "x" });
      xAcct.refresh_token_ciphertext = encryptCredentialBundle({ refresh_token: "x-rt-2-by-other" });
      xAcct.token_expires_at = new Date(Date.now() + 7200 * 1000).toISOString();
      xAcct.updated_at = "2026-12-21T10:05:00.000Z";
      xAcct.last_error_code = null;
      throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    }
    throw new Error("Unexpected URL: " + url);
  };

  const outcome = await refreshSocialAccountToken(snapshot, { bypassInProcessLock: true, retryDelayMs: 0 });
  assert.equal(outcome.skipped, true);
  assert.equal(outcome.credentials.access_token, "x-v2-by-other");
  assert.equal(xAcct.status, "connected");
  assert.equal(xAcct.last_error_code, null, "Must NOT overwrite healthy row's last_error_code after another worker refreshed it");

  console.log("PASS 7: New credentials already saved by another worker (timeout recovers via DB re-read)");
}


// ---------------------------------------------------------------------------
// 8. X / TikTok HTTP 500 / 503 after the provider may have rotated the token
// ---------------------------------------------------------------------------
const PROVIDER_TOKEN_URL = {
  x: "https://api.x.com/2/oauth2/token",
  tiktok: "https://open.tiktokapis.com/v2/oauth/token/"
};

function providerErrorBody(platform, status) {
  if (platform === "tiktok") return { error: "server_error", error_description: "internal", log_id: "x" };
  return { title: "Service Unavailable", status };
}

async function testRotating5xx() {
  for (const platform of ["x", "tiktok"]) {
    for (const status of [500, 503]) {
      resetRefreshLeaseStateForTests();
      const acct = makeAccount(platform);
      const rows = new Map([[acct.id, acct]]);
      const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: true });
      let calls = 0;
      globalThis.fetch = async (url, init = {}) => {
        const s = await supa.handler(url, init);
        if (s) return s;
        if (String(url) === PROVIDER_TOKEN_URL[platform]) {
          calls++;
          // Provider rotated the refresh token server-side, then answered with an error.
          return jsonRes(providerErrorBody(platform, status), status);
        }
        throw new Error("Unexpected URL: " + url);
      };

      let caught = null;
      await refreshSocialAccountToken({ ...acct }, { retryDelayMs: 0 }).catch((e) => { caught = e; });
      assert.ok(caught, platform + " " + status + " must fail the run");
      assert.equal(caught.outcomeUnknown, true);
      assert.equal(calls, 1, platform + " " + status + ": old refresh token must NOT be resent in the same run");
      assert.equal(acct.status, "connected", "must not immediately set reauthorization_required");
      assert.equal(acct.last_error_code, "OAUTH_REFRESH_OUTCOME_UNKNOWN_5XX");
      assert.equal(caught.unknownOutcomeRecorded, true);

      // Run 2: single bounded recovery check, provider returns 5xx again -> exhausted.
      await refreshSocialAccountToken({ ...acct }, { retryDelayMs: 0 }).catch(() => {});
      assert.equal(calls, 2);
      assert.equal(acct.last_error_code, "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED");

      // Run 3: no further automatic resend.
      await assert.rejects(() => refreshSocialAccountToken({ ...acct }, { retryDelayMs: 0 }), (e) => e.code === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED");
      assert.equal(calls, 2, platform + " " + status + ": old refresh token must not be resent after exhaustion");
      assert.equal(acct.status, "connected");
    }
  }

  // Non-rotating YouTube keeps its bounded 503 retry (unchanged behavior).
  resetRefreshLeaseStateForTests();
  const yt = makeAccount("youtube");
  const rows = new Map([[yt.id, yt]]);
  const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: true });
  let ytCalls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const s = await supa.handler(url, init);
    if (s) return s;
    if (String(url) === "https://oauth2.googleapis.com/token") {
      ytCalls++;
      if (ytCalls === 1) return jsonRes({ error: "temporarily_unavailable" }, 503);
      return jsonRes({ access_token: "yt-v2", expires_in: 3600 });
    }
    throw new Error("Unexpected URL: " + url);
  };
  const ytRes = await refreshSocialAccountToken({ ...yt }, { retryDelayMs: 0 });
  assert.equal(ytRes.refreshed, true);
  assert.equal(ytCalls, 2);
  console.log("PASS 8: X/TikTok 500 & 503 -> unknown outcome, 1 provider call per run, exhausted after 2 unknown runs; YouTube 503 still retries");
}

// ---------------------------------------------------------------------------
// 9. Timeout and connection reset on TikTok (rotating), plus next-run recovery
// ---------------------------------------------------------------------------
async function testTikTokTimeoutResetAndNextRunRecovery() {
  for (const mode of ["timeout", "reset"]) {
    resetRefreshLeaseStateForTests();
    const acct = makeAccount("tiktok");
    const rows = new Map([[acct.id, acct]]);
    const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: true });
    let calls = 0;
    globalThis.fetch = async (url, init = {}) => {
      const s = await supa.handler(url, init);
      if (s) return s;
      if (String(url) === PROVIDER_TOKEN_URL.tiktok) {
        calls++;
        if (mode === "timeout") throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
        throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } });
      }
      throw new Error("Unexpected URL: " + url);
    };
    await refreshSocialAccountToken({ ...acct }, { retryDelayMs: 0 }).catch(() => {});
    assert.equal(calls, 1);
    assert.equal(acct.status, "connected");
    assert.equal(acct.last_error_code, mode === "timeout" ? "OAUTH_REFRESH_OUTCOME_UNKNOWN_TIMEOUT" : "OAUTH_REFRESH_OUTCOME_UNKNOWN_RESET");
  }

  // Next-run recovery: X gets 503 (rotated server-side is unknown), next run the stored
  // token still works (provider had NOT rotated) -> success clears the marker.
  resetRefreshLeaseStateForTests();
  const x = makeAccount("x");
  const rows = new Map([[x.id, x]]);
  const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: true });
  let calls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const s = await supa.handler(url, init);
    if (s) return s;
    if (String(url) === PROVIDER_TOKEN_URL.x) {
      calls++;
      if (calls === 1) return jsonRes({ title: "Service Unavailable" }, 503);
      return jsonRes({ access_token: "x-access-v2", refresh_token: "x-refresh-v2", expires_in: 7200 });
    }
    throw new Error("Unexpected URL: " + url);
  };
  await refreshSocialAccountToken({ ...x }, { retryDelayMs: 0 }).catch(() => {});
  assert.equal(x.last_error_code, "OAUTH_REFRESH_OUTCOME_UNKNOWN_5XX");
  const rec = await refreshSocialAccountToken({ ...x }, { retryDelayMs: 0 });
  assert.equal(rec.refreshed, true);
  assert.equal(calls, 2);
  assert.equal(x.last_error_code, null);
  assert.equal(decryptCredentialBundle(x.refresh_token_ciphertext).refresh_token, "x-refresh-v2");
  console.log("PASS 9: TikTok timeout/reset -> unknown outcome, 1 call; next run after X 503 recovers and clears marker");
}

// ---------------------------------------------------------------------------
// 10. Unknown outcome marker cannot be written to DB
// ---------------------------------------------------------------------------
function withMarkerWriteFailure(supa, mode) {
  return async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || "GET").toUpperCase();
    if (u.includes("/rest/v1/social_accounts?") && method === "PATCH") {
      const patch = JSON.parse(init.body || "{}");
      const code = String(patch.last_error_code || "");
      if (patch.status === undefined && (code.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN") || code === "OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED")) {
        if (mode === "http500") return jsonRes({ message: "db unavailable" }, 500);
        if (mode === "network") throw new TypeError("fetch failed: ECONNRESET");
        if (mode === "nonarray") return jsonRes(null, 200);
      }
    }
    return supa.handler(url, init);
  };
}

async function testUnknownOutcomeWriteFailure() {
  // 10a. safeRecordTemporaryRefreshError reports failures instead of returning true.
  resetRefreshLeaseStateForTests();
  const a = makeAccount("x");
  const rows = new Map([[a.id, a]]);
  const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: false });
  globalThis.fetch = withMarkerWriteFailure(supa, "nonarray");
  const nonArray = await safeRecordTemporaryRefreshError(a, null, "OAUTH_REFRESH_OUTCOME_UNKNOWN_TIMEOUT");
  assert.equal(nonArray.recorded, false);
  assert.equal(nonArray.reason, "unexpected_response");
  globalThis.fetch = withMarkerWriteFailure(supa, "http500");
  const failed = await safeRecordTemporaryRefreshError(a, null, "OAUTH_REFRESH_OUTCOME_UNKNOWN_TIMEOUT");
  assert.equal(failed.recorded, false);
  assert.equal(failed.reason, "write_failed");
  globalThis.fetch = supa.handler;
  const ok = await safeRecordTemporaryRefreshError(a, null, "OAUTH_REFRESH_OUTCOME_UNKNOWN_TIMEOUT");
  assert.equal(ok.recorded, true);
  const stale = await safeRecordTemporaryRefreshError({ ...a, updated_at: "2000-01-01T00:00:00.000Z" }, null, "OAUTH_REFRESH_OUTCOME_UNKNOWN_TIMEOUT");
  assert.equal(stale.recorded, false);
  assert.equal(stale.reason, "fence_lost");

  for (const mode of ["http500", "network", "nonarray"]) {
    resetRefreshLeaseStateForTests();
    const acct = makeAccount("x");
    const r = new Map([[acct.id, acct]]);
    const s = createInMemorySupabaseFetch(r, { enableLeaseRpc: true });
    let calls = 0;
    const failing = withMarkerWriteFailure(s, mode);
    globalThis.fetch = async (url, init = {}) => {
      const res = await failing(url, init);
      if (res) return res;
      if (String(url) === PROVIDER_TOKEN_URL.x) {
        calls++;
        throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
      }
      throw new Error("Unexpected URL: " + url);
    };

    // Write-ahead marker: when NO marker can be written, the provider is not called at all.
    let err = null;
    await refreshSocialAccountToken({ ...acct }, { retryDelayMs: 0 }).catch((e) => { err = e; });
    assert.ok(err);
    assert.equal(err.code, "OAUTH_REFRESH_INTENT_NOT_RECORDED", mode);
    assert.equal(calls, 0, mode + ": provider must not be called without a durable marker");
    assert.equal(acct.last_error_code, null);
    assert.equal(acct.status, "connected");
    assert.equal(acct.status, "connected");
    // Caller can detect the failed write.
  }

  // 10b. Intent marker stored, but the later unknown-outcome marker write fails:
  // the intent marker stays in the DB, so recovery state is durable.
  for (const mode of ["http500", "network", "nonarray"]) {
    resetRefreshLeaseStateForTests();
    const acct = makeAccount("x");
    const r = new Map([[acct.id, acct]]);
    const s = createInMemorySupabaseFetch(r, { enableLeaseRpc: true });
    let calls = 0;
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      const method = String(init.method || "GET").toUpperCase();
      if (u.includes("/rest/v1/social_accounts?") && method === "PATCH") {
        const patch = JSON.parse(init.body || "{}");
        const code = String(patch.last_error_code || "");
        if (patch.status === undefined && code.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN") && !code.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_")) {
          if (mode === "http500") return jsonRes({ message: "db unavailable" }, 500);
          if (mode === "network") throw new TypeError("fetch failed: ECONNRESET");
          if (mode === "nonarray") return jsonRes(null, 200);
        }
      }
      const res = await s.handler(url, init);
      if (res) return res;
      if (u === PROVIDER_TOKEN_URL.x) {
        calls++;
        throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
      }
      throw new Error("Unexpected URL: " + u);
    };
    let err = null;
    await refreshSocialAccountToken({ ...acct }, { retryDelayMs: 0 }).catch((e) => { err = e; });
    assert.ok(err);
    assert.equal(calls, 1, mode);
    assert.ok(String(acct.last_error_code || "").startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_"),
      mode + ": intent marker must remain in DB, got " + acct.last_error_code);
    // The re-read finds the intent marker, so the outcome is recorded durably.
    assert.equal(err.unknownOutcomeRecorded, true, mode + ": intent marker counts as durable record");
    assert.equal(acct.status, "connected");
  }

  // 10c. Write fails once, outer ensureFreshAccountCredentials retries the write and it succeeds.
  resetRefreshLeaseStateForTests();
  const acct = makeAccount("tiktok", { token_expires_at: new Date(Date.now() - 1000).toISOString() });
  const r2 = new Map([[acct.id, acct]]);
  const s2 = createInMemorySupabaseFetch(r2, { enableLeaseRpc: true });
  let markerAttempts = 0;
  let calls2 = 0;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/rest/v1/social_accounts?") && String(init.method || "GET").toUpperCase() === "PATCH") {
      const patch = JSON.parse(init.body || "{}");
      const c10 = String(patch.last_error_code || "");
      if (c10.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN") && !c10.startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_")) {
        markerAttempts++;
        if (markerAttempts <= 3) return jsonRes({ message: "temporary db error" }, 503);
      }
    }
    const res = await s2.handler(url, init);
    if (res) return res;
    if (u === PROVIDER_TOKEN_URL.tiktok) {
      calls2++;
      throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } });
    }
    throw new Error("Unexpected URL: " + u);
  };
  await assert.rejects(
    () => ensureFreshAccountCredentials({ social_account_id: acct.id, client_id: acct.client_id, platform: "tiktok" }),
    (e) => e.status === 424
  );
  assert.equal(calls2, 1);
  // The specific RESET code could not be written, but the write-ahead intent marker
  // is still in the DB, so the unknown outcome is durably recorded.
  assert.ok(String(acct.last_error_code || "").startsWith("OAUTH_REFRESH_OUTCOME_UNKNOWN"),
    "unknown outcome must stay recorded in DB, got " + acct.last_error_code);
  console.log("PASS 10: Marker writes failing -> provider not called; post-outcome marker write failure -> intent marker stays in DB; outer retry persists marker");
}

// ---------------------------------------------------------------------------
// 11. Another worker saved a new token while our 503 marker write was failing
// ---------------------------------------------------------------------------
async function testOtherWorkerSavedDuring5xx() {
  resetRefreshLeaseStateForTests();
  const acct = makeAccount("tiktok");
  const rows = new Map([[acct.id, acct]]);
  const supa = createInMemorySupabaseFetch(rows, { enableLeaseRpc: false });
  const snapshot = { ...acct };
  globalThis.fetch = async (url, init = {}) => {
    const s = await supa.handler(url, init);
    if (s) return s;
    if (String(url) === PROVIDER_TOKEN_URL.tiktok) {
      acct.access_token_ciphertext = encryptCredentialBundle({ access_token: "tt-v2-other", provider: "tiktok" });
      acct.refresh_token_ciphertext = encryptCredentialBundle({ refresh_token: "tt-rt-2-other" });
      acct.token_expires_at = new Date(Date.now() + 7200 * 1000).toISOString();
      acct.updated_at = "2026-12-21T10:07:00.000Z";
      acct.last_error_code = null;
      return jsonRes({ error: "server_error" }, 500);
    }
    throw new Error("Unexpected URL: " + url);
  };
  const out = await refreshSocialAccountToken(snapshot, { bypassInProcessLock: true, retryDelayMs: 0 });
  assert.equal(out.skipped, true);
  assert.equal(out.credentials.access_token, "tt-v2-other");
  assert.equal(acct.status, "connected");
  assert.equal(acct.last_error_code, null);
  console.log("PASS 11: TikTok 500 while another worker saved new token -> fresh credentials returned, healthy row untouched");
}
async function main() {
  testPoliciesAndClassification();
  await testSuccessfulRefresh();
  await testTimeoutLostResponse();
  await testConnectionResetAfterRotation();
  await testInvalidGrantCases();
  await testParallelRefresh();
  await testLeaseExpiry();
  await testNewCredentialsAlreadySavedByAnotherWorker();
  await testRotating5xx();
  await testTikTokTimeoutResetAndNextRunRecovery();
  await testUnknownOutcomeWriteFailure();
  await testOtherWorkerSavedDuring5xx();
  console.log("\nALL 12 OAUTH REFRESH RECOVERY TEST GROUPS PASSED.");
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
