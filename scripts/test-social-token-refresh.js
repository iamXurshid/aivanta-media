"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs");
const code=fs.readFileSync("netlify/functions/social-token-refresh.js","utf8");
const cryptoHelper=fs.readFileSync("netlify/functions/_shared/credential-crypto.js","utf8");
const workflow=fs.readFileSync(".github/workflows/site-quality.yml","utf8");
const oauthRefresh=fs.readFileSync("netlify/functions/_shared/oauth-token-refresh.js","utf8");
const oauthCallback=fs.readFileSync("netlify/functions/social-oauth-callback.js","utf8");
const accountManager=fs.readFileSync("netlify/functions/social-account-manager.js","utf8");
assert.match(accountManager,/async function markReauthRequired\(accountId, errorCode, expectedUpdatedAt\)/,"reauthorization updates must use an account-version guard");
assert.match(accountManager,/updated_at=eq\." \+ encodeURIComponent\(expectedUpdatedAt\)/,"stale refresh failures must not revoke a newly reconnected account");
assert.match(accountManager,/refresh_expires_at,updated_at&limit=1/,"manual refresh must load updated_at for compare-and-swap");
assert.match(accountManager,/refresh_expires_at,updated_at&limit=1/,"account verification must load updated_at for compare-and-swap");
assert.match(accountManager,/return json\(409, \{ error: "This account changed during token refresh/,"refresh races must ask the client to reload instead of marking a new session revoked");
assert.ok(code.includes("refreshSocialAccountToken") && code.includes("isPermanentRefreshError"),"scheduled worker must use shared refresh implementation");
for(const contract of ["refresh_token_ciphertext","token_expires_at","reauthorization_required","OAUTH_REFRESH_TEMPORARY_FAILURE","31 5 * * *"])assert.ok(code.includes(contract),"missing refresh safety contract "+contract);
assert.ok(cryptoHelper.includes("aes-256-gcm"),"shared credential helper must use authenticated AES-256-GCM");
assert.ok(code.includes("platform=in.(youtube,tiktok,threads,linkedin,x)"),"only supported generic OAuth providers should be refreshed here");
assert.ok(!code.includes("console.log(JSON.stringify(bundle))"),"never log credentials");
assert.ok(workflow.includes("social-token-refresh.js")||workflow.includes("test-social-token-refresh.js"),"workflow must include refresh tests");
assert.ok(oauthRefresh.includes("!latest || isTokenExpired(latest.token_expires_at)"),"a CAS loser must not return an expired concurrent token");
assert.ok(oauthRefresh.includes("TIKTOK_SANDBOX_CLIENT_KEY") && oauthRefresh.includes("bundle.oauth_environment"),"TikTok refresh must select credentials from stored environment");
assert.ok(oauthCallback.includes("oauth_environment:sandbox?"),"OAuth callback must persist TikTok environment in encrypted credentials");
console.log("Social token refresh contract tests passed.");

// Behavior tests: publish-time OAuth token refresh
async function runPublishTimeRefreshTests() {
  const crypto = require("node:crypto");
  const key = crypto.randomBytes(32);
  process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
  process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = key.toString("base64");
  process.env.YOUTUBE_CLIENT_ID = "yt-client-id";
  process.env.YOUTUBE_CLIENT_SECRET = "yt-client-secret";
  process.env.X_CLIENT_ID = "x-client-id";
  process.env.X_CLIENT_SECRET = "x-client-secret";

  const { decryptCredentialBundle } = require("../netlify/functions/_shared/aivanta");
  const { encryptCredentialBundle, ensureFreshAccountCredentials } = require("../netlify/functions/_shared/oauth-token-refresh");

  const originalFetch = global.fetch;
  const makeResponse = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    text: async () => JSON.stringify(body),
    json: async () => body
  });

  try {
    // A corrupt/old-key credential is an account-authentication failure, not a provider HTTP 422.
    {
      const calls = [];
      global.fetch = async url => {
        calls.push(String(url));
        return makeResponse([{
          id: "acct-unreadable", client_id: "client-1", platform: "youtube", status: "connected",
          auth_method: "oauth", access_token_ciphertext: "broken-envelope",
          token_expires_at: null, updated_at: "2026-12-25T05:00:00.000Z"
        }]);
      };
      await assert.rejects(
        () => ensureFreshAccountCredentials({ social_account_id: "acct-unreadable", client_id: "client-1", platform: "youtube" }),
        err => err.status === 401 && err.code === "SOCIAL_CREDENTIALS_DECRYPTION_FAILED"
      );
      assert.equal(calls.length, 1, "credential decryption failure must stop before any provider token request");
    }

    // A missing server key is a configuration outage, not a customer reauthorization failure.
    {
      const currentKey = process.env.AIVANTA_TOKEN_ENCRYPTION_KEY;
      const validEnvelope = encryptCredentialBundle({ access_token: "missing-key-test" });
      delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY;
      try {
        await assert.rejects(
          () => ensureFreshAccountCredentials({ credentials_ciphertext: validEnvelope }),
          err => err.status === 503 && err.code === "CREDENTIAL_ENCRYPTION_CONFIG_INVALID"
        );
      } finally {
        process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = currentKey;
      }
    }

    // A previous-key token can be read, but rotation must stop safely if the primary write key is missing.
    {
      const currentKey = process.env.AIVANTA_TOKEN_ENCRYPTION_KEY;
      const previousKey = process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS;
      const legacyKey = require("node:crypto").randomBytes(32).toString("base64");
      const calls = [];
      let legacyAccess, legacyRefresh;
      process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = legacyKey;
      delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS;
      legacyAccess = encryptCredentialBundle({ access_token: "legacy-access", provider: "youtube" });
      legacyRefresh = encryptCredentialBundle({ refresh_token: "legacy-refresh" });
      process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS = legacyKey;
      delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY;
      const accountRow = {
        id: "acct-missing-primary", client_id: "client-1", platform: "youtube", status: "connected",
        auth_method: "oauth", access_token_ciphertext: legacyAccess, refresh_token_ciphertext: legacyRefresh,
        token_expires_at: new Date(Date.now() - 60000).toISOString(), refresh_expires_at: null,
        updated_at: "2026-12-25T05:00:00.000Z"
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        calls.push({ target, method: options.method || "GET" });
        if (target.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") return makeResponse([accountRow]);
        if (target === "https://oauth2.googleapis.com/token") return makeResponse({ access_token: "fresh-but-unpersistable", expires_in: 3600, token_type: "Bearer" });
        throw new Error("Unexpected fetch: " + target);
      };
      try {
        await assert.rejects(
          () => ensureFreshAccountCredentials({ social_account_id: "acct-missing-primary", client_id: "client-1", platform: "youtube" }),
          err => err.status === 503 && err.code === "CREDENTIAL_ENCRYPTION_CONFIG_INVALID"
        );
        assert.equal(calls.filter(call => call.method === "PATCH").length, 0,
          "never persist refreshed tokens when the active encryption key is missing");
      } finally {
        if (currentKey == null) delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY;
        else process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = currentKey;
        if (previousKey == null) delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS;
        else process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS = previousKey;
      }
    }

    // 1. Expired YouTube token is refreshed at publish time and re-encrypted in Supabase
    {
      const patches = [];
      const accountRow = {
        id: "acct-yt",
        client_id: "client-1",
        platform: "youtube",
        status: "connected",
        auth_method: "oauth",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "old-yt-token", provider: "youtube", scope: "youtube.upload" }),
        refresh_token_ciphertext: encryptCredentialBundle({ refresh_token: "yt-refresh-1" }),
        token_expires_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
        refresh_expires_at: null,
        updated_at: "2026-12-22T10:00:00.000Z"
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") {
          return makeResponse([accountRow]);
        }
        if (target === "https://oauth2.googleapis.com/token") {
          return makeResponse({ access_token: "fresh-yt-token", expires_in: 3600, token_type: "Bearer" });
        }
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          const patch = JSON.parse(options.body);
          patches.push({ url: target, body: patch });
          return makeResponse([{ ...accountRow, ...patch }]);
        }
        throw new Error("Unexpected fetch: " + target);
      };
      const creds = await ensureFreshAccountCredentials({ social_account_id: "acct-yt", client_id: "client-1", platform: "youtube", credentials_ciphertext: accountRow.access_token_ciphertext });
      assert.equal(creds.access_token, "fresh-yt-token");
      assert.equal(patches.length, 1);
      assert.ok(patches[0].url.includes("client_id=eq.client-1"), "token update must be tenant-scoped");
      assert.ok(patches[0].url.includes("updated_at=eq.2026-12-22T10%3A00%3A00.000Z"), "token update must compare-and-swap the source version");
      const savedBundle = decryptCredentialBundle(patches[0].body.access_token_ciphertext);
      assert.equal(savedBundle.access_token, "fresh-yt-token");
      assert.equal(savedBundle.provider, "youtube");
      assert.equal(patches[0].body.status, "connected");
    }

    // 2. Near-expiry X token refreshes and stores rotated refresh token encrypted
    {
      const patches = [];
      const accountRow = {
        id: "acct-x",
        client_id: "client-1",
        platform: "x",
        status: "connected",
        auth_method: "oauth",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "old-x-token", provider: "x" }),
        refresh_token_ciphertext: encryptCredentialBundle({ refresh_token: "x-refresh-1" }),
        token_expires_at: new Date(Date.now() + 3 * 60 * 1000).toISOString(),
        refresh_expires_at: null,
        updated_at: "2026-12-22T10:00:00.000Z"
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") {
          return makeResponse([accountRow]);
        }
        if (target === "https://api.x.com/2/oauth2/token") {
          return makeResponse({ access_token: "fresh-x-token", refresh_token: "x-refresh-2", expires_in: 7200, token_type: "bearer" });
        }
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          const patch = JSON.parse(options.body);
          patches.push({ url: target, body: patch });
          return makeResponse([{ ...accountRow, ...patch }]);
        }
        throw new Error("Unexpected fetch: " + target);
      };
      const creds = await ensureFreshAccountCredentials({ social_account_id: "acct-x", client_id: "client-1", platform: "x", credentials_ciphertext: accountRow.access_token_ciphertext });
      assert.equal(creds.access_token, "fresh-x-token");
      const savedRefresh = decryptCredentialBundle(patches[0].body.refresh_token_ciphertext);
      assert.equal(savedRefresh.refresh_token, "x-refresh-2");
    }


    // 7. A stale provider response loses CAS and must use the newer stored token.
    {
      const patches = [];
      const accountRow = {
        id: "acct-race", client_id: "client-1", platform: "youtube", status: "connected", auth_method: "oauth",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "old-race-token", provider: "youtube" }),
        refresh_token_ciphertext: encryptCredentialBundle({ refresh_token: "race-refresh" }),
        token_expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
        refresh_expires_at: null, updated_at: "2026-12-22T10:00:00.000Z"
      };
      const latestRow = {
        status: "connected",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "winner-token", provider: "youtube" }),
        token_expires_at: new Date(Date.now() + 3600 * 1000).toISOString()
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/social_accounts?") && options.method !== "PATCH") {
          return makeResponse(target.includes("select=access_token_ciphertext") ? [latestRow] : [accountRow]);
        }
        if (target === "https://oauth2.googleapis.com/token") {
          return makeResponse({ access_token: "stale-provider-token", expires_in: 3600, token_type: "Bearer" });
        }
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          patches.push({ url: target, body: JSON.parse(options.body) });
          return makeResponse([]); // CAS lost: another request changed updated_at.
        }
        throw new Error("Unexpected fetch: " + target);
      };
      const creds = await ensureFreshAccountCredentials({
        social_account_id: "acct-race", client_id: "client-1", platform: "youtube",
        credentials_ciphertext: accountRow.access_token_ciphertext
      });
      assert.equal(creds.access_token, "winner-token", "must return the concurrent winner, never stale provider credentials");
      assert.equal(patches.length, 1);
      assert.ok(patches[0].url.includes("updated_at=eq.2026-12-22T10%3A00%3A00.000Z"));
    }


    // 8. A stale invalid_grant cannot mark a concurrently reconnected account as revoked.
    {
      const accountRow = {
        id: "acct-reconnected", client_id: "client-1", platform: "youtube", status: "connected", auth_method: "oauth",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "old-revoked-token", provider: "youtube" }),
        refresh_token_ciphertext: encryptCredentialBundle({ refresh_token: "old-revoked-refresh" }),
        token_expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
        refresh_expires_at: null, updated_at: "2026-12-22T10:00:00.000Z"
      };
      const latestRow = {
        status: "connected",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "reconnected-token", provider: "youtube" }),
        token_expires_at: new Date(Date.now() + 3600 * 1000).toISOString()
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/social_accounts?") && options.method !== "PATCH") {
          return makeResponse(target.includes("select=access_token_ciphertext") ? [latestRow] : [accountRow]);
        }
        if (target === "https://oauth2.googleapis.com/token") {
          return makeResponse({ error: "invalid_grant", error_description: "Old refresh token revoked." }, 400);
        }
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") return makeResponse([]);
        throw new Error("Unexpected fetch: " + target);
      };
      const creds = await ensureFreshAccountCredentials({
        social_account_id: "acct-reconnected", client_id: "client-1", platform: "youtube",
        credentials_ciphertext: accountRow.access_token_ciphertext
      });
      assert.equal(creds.access_token, "reconnected-token");
    }

    // 9. If another writer wins CAS but leaves an expired token, fail with a retry instead of using it.
    {
      const accountRow = {
        id: "acct-expired-winner", client_id: "client-1", platform: "youtube", status: "connected", auth_method: "oauth",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "old-expired-token", provider: "youtube" }),
        refresh_token_ciphertext: encryptCredentialBundle({ refresh_token: "expired-winner-refresh" }),
        token_expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
        refresh_expires_at: null, updated_at: "2026-12-22T10:00:00.000Z"
      };
      const latestRow = {
        status: "connected",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "still-expired-winner", provider: "youtube" }),
        token_expires_at: new Date(Date.now() - 60 * 1000).toISOString()
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/social_accounts?") && options.method !== "PATCH") {
          return makeResponse(target.includes("select=access_token_ciphertext") ? [latestRow] : [accountRow]);
        }
        if (target === "https://oauth2.googleapis.com/token") {
          return makeResponse({ access_token: "stale-provider-token", expires_in: 3600 }, 200);
        }
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") return makeResponse([]);
        throw new Error("Unexpected fetch: " + target);
      };
      await assert.rejects(
        () => ensureFreshAccountCredentials({
          social_account_id: "acct-expired-winner", client_id: "client-1", platform: "youtube",
          credentials_ciphertext: accountRow.access_token_ciphertext
        }),
        (err) => err.status === 409
      );
    }

    // 9. If the account was disconnected during refresh, never fall back to its stale token.
    {
      const accountRow = {
        id: "acct-disconnected", client_id: "client-1", platform: "youtube", status: "connected", auth_method: "oauth",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "stale-disconnected-token", provider: "youtube" }),
        refresh_token_ciphertext: encryptCredentialBundle({ refresh_token: "disconnect-refresh" }),
        token_expires_at: new Date(Date.now() + 2 * 60 * 1000).toISOString(),
        refresh_expires_at: null, updated_at: "2026-12-22T10:00:00.000Z"
      };
      const latestRow = { status: "disconnected", access_token_ciphertext: accountRow.access_token_ciphertext, token_expires_at: accountRow.token_expires_at };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/social_accounts?") && options.method !== "PATCH") {
          return makeResponse(target.includes("select=access_token_ciphertext") ? [latestRow] : [accountRow]);
        }
        if (target === "https://oauth2.googleapis.com/token") {
          return makeResponse({ access_token: "late-stale-token", expires_in: 3600 }, 200);
        }
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") return makeResponse([]);
        throw new Error("Unexpected fetch: " + target);
      };
      await assert.rejects(
        () => ensureFreshAccountCredentials({
          social_account_id: "acct-disconnected", client_id: "client-1", platform: "youtube",
          credentials_ciphertext: accountRow.access_token_ciphertext
        }),
        (err) => err.status === 409
      );
    }

    // 3. Unexpired token is used directly without calling provider refresh endpoint
    {
      let providerCalled = false;
      const accountRow = {
        id: "acct-yt-valid",
        client_id: "client-1",
        platform: "youtube",
        status: "connected",
        auth_method: "oauth",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "still-valid-token", provider: "youtube" }),
        refresh_token_ciphertext: encryptCredentialBundle({ refresh_token: "yt-refresh-1" }),
        token_expires_at: new Date(Date.now() + 45 * 60 * 1000).toISOString(),
        refresh_expires_at: null
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/social_accounts?")) return makeResponse([accountRow]);
        providerCalled = true;
        throw new Error("Should not refresh unexpired token: " + target);
      };
      const creds = await ensureFreshAccountCredentials({ social_account_id: "acct-yt-valid", client_id: "client-1", platform: "youtube", credentials_ciphertext: accountRow.access_token_ciphertext });
      assert.equal(creds.access_token, "still-valid-token");
      assert.equal(providerCalled, false);
    }

    // 4. Permanent refresh failure (invalid_grant) marks account reauthorization_required and throws 401
    {
      const patches = [];
      const accountRow = {
        id: "acct-revoked",
        client_id: "client-1",
        platform: "youtube",
        status: "connected",
        auth_method: "oauth",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "expired-token", provider: "youtube" }),
        refresh_token_ciphertext: encryptCredentialBundle({ refresh_token: "revoked-refresh" }),
        token_expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
        refresh_expires_at: null
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") return makeResponse([accountRow]);
        if (target === "https://oauth2.googleapis.com/token") return makeResponse({ error: "invalid_grant", error_description: "Token has been revoked." }, 400);
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          const patch = JSON.parse(options.body);
          patches.push(patch);
          return makeResponse([{ ...accountRow, ...patch }]);
        }
        throw new Error("Unexpected fetch: " + target);
      };
      await assert.rejects(
        () => ensureFreshAccountCredentials({ social_account_id: "acct-revoked", client_id: "client-1", platform: "youtube", credentials_ciphertext: accountRow.access_token_ciphertext }),
        (err) => err.status === 401
      );
      assert.equal(patches[0]?.status, "reauthorization_required");
      assert.equal(patches[0]?.last_error_code, "OAUTH_REAUTH_REQUIRED");
    }

    // 5. Temporary provider 503 during refresh does NOT mark reauthorization_required
    {
      const patches = [];
      const accountRow = {
        id: "acct-temp",
        client_id: "client-1",
        platform: "youtube",
        status: "connected",
        auth_method: "oauth",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "expired-token", provider: "youtube" }),
        refresh_token_ciphertext: encryptCredentialBundle({ refresh_token: "valid-refresh" }),
        token_expires_at: new Date(Date.now() - 60 * 1000).toISOString(),
        refresh_expires_at: null
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") return makeResponse([accountRow]);
        if (target === "https://oauth2.googleapis.com/token") return makeResponse({ error: "temporarily_unavailable" }, 503);
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          const patch = JSON.parse(options.body);
          patches.push(patch);
          return makeResponse([{ ...accountRow, ...patch }]);
        }
        throw new Error("Unexpected fetch: " + target);
      };
      await assert.rejects(
        () => ensureFreshAccountCredentials({ social_account_id: "acct-temp", client_id: "client-1", platform: "youtube", credentials_ciphertext: accountRow.access_token_ciphertext }),
        (err) => err.status === 424
      );
      assert.equal(patches[0]?.last_error_code, "OAUTH_REFRESH_TEMPORARY_FAILURE");
      assert.equal(patches[0]?.status, undefined, "temporary failure must not force reauthorization");
    }

    // 6. Temporary 503 when token is near expiry but still valid falls back to current token
    {
      const patches = [];
      const accountRow = {
        id: "acct-fallback",
        client_id: "client-1",
        platform: "youtube",
        status: "connected",
        auth_method: "oauth",
        access_token_ciphertext: encryptCredentialBundle({ access_token: "nearly-expired-but-valid", provider: "youtube" }),
        refresh_token_ciphertext: encryptCredentialBundle({ refresh_token: "valid-refresh" }),
        token_expires_at: new Date(Date.now() + 2 * 60 * 1000).toISOString(),
        refresh_expires_at: null
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") return makeResponse([accountRow]);
        if (target === "https://oauth2.googleapis.com/token") return makeResponse({ error: "temporarily_unavailable" }, 503);
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          const patch = JSON.parse(options.body);
          patches.push(patch);
          return makeResponse([{ ...accountRow, ...patch }]);
        }
        throw new Error("Unexpected fetch: " + target);
      };
      const creds = await ensureFreshAccountCredentials({ social_account_id: "acct-fallback", client_id: "client-1", platform: "youtube", credentials_ciphertext: accountRow.access_token_ciphertext });
      assert.equal(creds.access_token, "nearly-expired-but-valid");
      assert.equal(patches[0]?.last_error_code, "OAUTH_REFRESH_TEMPORARY_FAILURE");
      assert.equal(patches[0]?.status, undefined);
    }
  } finally {
    global.fetch = originalFetch;
  }
}

runPublishTimeRefreshTests()
  .then(() => console.log("Publish-time OAuth token refresh behavior tests passed."))
  .then(() => runTikTokEnvironmentTests())
  .then(() => console.log("TikTok Production/Sandbox/legacy/rotation tests passed."))
  .then(() => runMetaRefreshClassificationTests())
  .then(() => console.log("Meta refresh transient/permanent classification tests passed."))
  .catch((error) => { console.error(error); process.exit(1); });


// TikTok Production/Sandbox/legacy environment selection and refresh-token rotation.
async function runTikTokEnvironmentTests() {
  const crypto = require("node:crypto");
  const key = crypto.randomBytes(32);
  process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
  process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = key.toString("base64");
  process.env.TIKTOK_CLIENT_KEY = "production-client-key";
  process.env.TIKTOK_CLIENT_SECRET = "production-client-secret";
  process.env.TIKTOK_SANDBOX_CLIENT_KEY = "sandbox-client-key";
  process.env.TIKTOK_SANDBOX_CLIENT_SECRET = "sandbox-client-secret";
  const { encryptCredentialBundle, decryptCredentialBundle } = require("../netlify/functions/_shared/credential-crypto");
  const { refreshSocialAccountToken } = require("../netlify/functions/_shared/oauth-token-refresh");
  const originalFetch = global.fetch;
  const response = (body, status = 200) => ({
    ok: status >= 200 && status < 300, status,
    headers: { get: () => "application/json" },
    text: async () => JSON.stringify(body), json: async () => body
  });
  try {
    const scenarios = [
      { name: "production", marker: "production", expectedKey: "production-client-key", expectedSecret: "production-client-secret" },
      { name: "sandbox", marker: "sandbox", expectedKey: "sandbox-client-key", expectedSecret: "sandbox-client-secret" },
      { name: "legacy defaults to production", marker: undefined, expectedKey: "production-client-key", expectedSecret: "production-client-secret" }
    ];
    for (const scenario of scenarios) {
      let sentForm;
      let savedPatch;
      const account = {
        id: "tiktok-" + scenario.name.replace(/[^a-z]+/g, "-"),
        client_id: "client-1", platform: "tiktok", status: "connected",
        access_token_ciphertext: encryptCredentialBundle({
          access_token: "old-access", provider: "tiktok",
          ...(scenario.marker ? { oauth_environment: scenario.marker } : {})
        }),
        refresh_token_ciphertext: encryptCredentialBundle({ refresh_token: "old-refresh" }),
        token_expires_at: new Date(Date.now() - 60000).toISOString(),
        refresh_expires_at: null, updated_at: "2026-12-25T05:00:00.000Z"
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target === "https://open.tiktokapis.com/v2/oauth/token/") {
          sentForm = new URLSearchParams(options.body);
          return response({ data: { access_token: "new-access", refresh_token: "rotated-refresh", expires_in: 3600, refresh_expires_in: 86400 } });
        }
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          savedPatch = JSON.parse(options.body);
          return response([{ ...account, ...savedPatch }]);
        }
        throw new Error("Unexpected fetch: " + target);
      };
      const refreshed = await refreshSocialAccountToken(account);
      assert.equal(sentForm.get("client_key"), scenario.expectedKey, scenario.name + " must choose correct client key");
      assert.equal(sentForm.get("client_secret"), scenario.expectedSecret, scenario.name + " must choose correct client secret");
      assert.equal(refreshed.credentials.access_token, "new-access");
      assert.equal(refreshed.credentials.oauth_environment, scenario.marker || undefined);
      assert.equal(decryptCredentialBundle(savedPatch.refresh_token_ciphertext).refresh_token, "rotated-refresh", "rotated refresh token must be encrypted and persisted");
    }
  } finally {
    global.fetch = originalFetch;
  }
}



// Meta/Threads/Instagram refresh errors: transient API failures must not revoke accounts.
async function runMetaRefreshClassificationTests() {
  const { isPermanentMetaRefreshFailure } = require("../netlify/functions/_shared/oauth-token-refresh");
  const cases = [
    { name: "rate limit HTTP 429", status: 429, body: { error: { code: 4 } }, expected: false },
    { name: "server HTTP 503", status: 503, body: { error: { message: "Temporarily unavailable" } }, expected: false },
    { name: "Meta transient code 4", status: 400, body: { error: { code: 4, message: "Application request limit reached" } }, expected: false },
    { name: "Meta transient flag", status: 400, body: { error: { code: 999, is_transient: true } }, expected: false },
    { name: "invalid OAuth token code 190", status: 400, body: { error: { code: 190, message: "Invalid OAuth access token" } }, expected: true },
    { name: "expired token subcode 463", status: 400, body: { error: { code: 190, error_subcode: 463 } }, expected: true },
    { name: "explicit invalid OAuth session", status: 400, body: { error: { type: "OAuthException", message: "The access token has expired" } }, expected: true },
    { name: "unauthorized HTTP 401", status: 401, body: { error: { message: "Unauthorized" } }, expected: true }
  ];
  for (const item of cases) {
    assert.equal(
      isPermanentMetaRefreshFailure(item.status, item.body),
      item.expected,
      item.name + " must be classified correctly"
    );
  }
}
