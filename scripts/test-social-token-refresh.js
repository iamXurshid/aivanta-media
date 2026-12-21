"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs");
const code=fs.readFileSync("netlify/functions/social-token-refresh.js","utf8");
const sharedCode=fs.readFileSync("netlify/functions/_shared/oauth-token-refresh.js","utf8");
const combined=code+"\n"+sharedCode;
const workflow=fs.readFileSync(".github/workflows/site-quality.yml","utf8");
for(const provider of ["youtube","tiktok","x","linkedin","threads"])assert.ok(combined.includes('provider === "'+provider+'"')||combined.includes('provider==="'+provider+'"'),"missing "+provider+" refresh adapter");
for(const contract of ["decryptCredentialBundle","aes-256-gcm","refresh_token_ciphertext","token_expires_at","reauthorization_required","OAUTH_REFRESH_TEMPORARY_FAILURE","invalid_grant"])assert.ok(combined.includes(contract),"missing refresh safety contract "+contract);
const cronCode=fs.readFileSync("netlify/functions/cron-social-token-refresh.mjs","utf8");
assert.ok(cronCode.includes("31 5 * * *"),"missing cron-social-token-refresh schedule 31 5 * * *");
assert.ok(code.includes("platform=in.(youtube,tiktok,threads,linkedin,x)"),"only supported generic OAuth providers should be refreshed here");
assert.ok(!code.includes("console.log(JSON.stringify(bundle))"),"never log credentials");
assert.ok(workflow.includes("social-token-refresh.js")||workflow.includes("test-social-token-refresh.js"),"workflow must include refresh tests");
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
        refresh_expires_at: null
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/rpc/aivanta_claim_account_refresh")) return makeResponse({ code: "PGRST202", message: "Could not find the function public.aivanta_claim_account_refresh in the schema cache" }, 404);
        if (target.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") {
          return makeResponse([accountRow]);
        }
        if (target === "https://oauth2.googleapis.com/token") {
          return makeResponse({ access_token: "fresh-yt-token", expires_in: 3600, token_type: "Bearer" });
        }
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          patches.push({ url: target, body: JSON.parse(options.body) });
          return makeResponse([]);
        }
        throw new Error("Unexpected fetch: " + target);
      };
      const creds = await ensureFreshAccountCredentials({ social_account_id: "acct-yt", client_id: "client-1", platform: "youtube", credentials_ciphertext: accountRow.access_token_ciphertext });
      assert.equal(creds.access_token, "fresh-yt-token");
      assert.equal(patches.length, 1);
      assert.ok(patches[0].url.includes("client_id=eq.client-1"), "token update must be tenant-scoped");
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
        refresh_expires_at: null
      };
      global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.includes("/rest/v1/rpc/aivanta_claim_account_refresh")) return makeResponse({ code: "PGRST202", message: "Could not find the function public.aivanta_claim_account_refresh in the schema cache" }, 404);
        if (target.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") {
          return makeResponse([accountRow]);
        }
        if (target === "https://api.x.com/2/oauth2/token") {
          return makeResponse({ access_token: "fresh-x-token", refresh_token: "x-refresh-2", expires_in: 7200, token_type: "bearer" });
        }
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          patches.push({ url: target, body: JSON.parse(options.body) });
          // PostgREST with Prefer: return=representation returns the updated row.
          return makeResponse([{ ...accountRow, ...JSON.parse(options.body) }]);
        }
        throw new Error("Unexpected fetch: " + target);
      };
      const creds = await ensureFreshAccountCredentials({ social_account_id: "acct-x", client_id: "client-1", platform: "x", credentials_ciphertext: accountRow.access_token_ciphertext });
      assert.equal(creds.access_token, "fresh-x-token");
      const tokenPatch = patches.find((x) => x.body.refresh_token_ciphertext);
      assert.ok(tokenPatch, "rotated refresh token must be stored");
      const savedRefresh = decryptCredentialBundle(tokenPatch.body.refresh_token_ciphertext);
      assert.equal(savedRefresh.refresh_token, "x-refresh-2");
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
        if (target.includes("/rest/v1/rpc/aivanta_claim_account_refresh")) return makeResponse({ code: "PGRST202", message: "Could not find the function public.aivanta_claim_account_refresh in the schema cache" }, 404);
        if (target.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") return makeResponse([accountRow]);
        if (target === "https://oauth2.googleapis.com/token") return makeResponse({ error: "invalid_grant", error_description: "Token has been revoked." }, 400);
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          patches.push(JSON.parse(options.body));
          return makeResponse([]);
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
        if (target.includes("/rest/v1/rpc/aivanta_claim_account_refresh")) return makeResponse({ code: "PGRST202", message: "Could not find the function public.aivanta_claim_account_refresh in the schema cache" }, 404);
        if (target.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") return makeResponse([accountRow]);
        if (target === "https://oauth2.googleapis.com/token") return makeResponse({ error: "temporarily_unavailable" }, 503);
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          patches.push(JSON.parse(options.body));
          return makeResponse([]);
        }
        throw new Error("Unexpected fetch: " + target);
      };
      await assert.rejects(
        () => ensureFreshAccountCredentials({ social_account_id: "acct-temp", client_id: "client-1", platform: "youtube", credentials_ciphertext: accountRow.access_token_ciphertext }),
        (err) => err.status === 424
      );
      assert.equal(patches[0]?.last_error_code, "OAUTH_REFRESH_PROVIDER_5XX");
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
        if (target.includes("/rest/v1/rpc/aivanta_claim_account_refresh")) return makeResponse({ code: "PGRST202", message: "Could not find the function public.aivanta_claim_account_refresh in the schema cache" }, 404);
        if (target.includes("/rest/v1/social_accounts?") && (options.method || "GET") === "GET") return makeResponse([accountRow]);
        if (target === "https://oauth2.googleapis.com/token") return makeResponse({ error: "temporarily_unavailable" }, 503);
        if (target.includes("/rest/v1/social_accounts?") && options.method === "PATCH") {
          patches.push(JSON.parse(options.body));
          return makeResponse([]);
        }
        throw new Error("Unexpected fetch: " + target);
      };
      const creds = await ensureFreshAccountCredentials({ social_account_id: "acct-fallback", client_id: "client-1", platform: "youtube", credentials_ciphertext: accountRow.access_token_ciphertext });
      assert.equal(creds.access_token, "nearly-expired-but-valid");
      assert.equal(patches[0]?.last_error_code, "OAUTH_REFRESH_PROVIDER_5XX");
      assert.equal(patches[0]?.status, undefined);
    }
  } finally {
    global.fetch = originalFetch;
  }
}

runPublishTimeRefreshTests()
  .then(() => console.log("Publish-time OAuth token refresh behavior tests passed."))
  .catch((error) => { console.error(error); process.exit(1); });
