"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

const root = path.join(__dirname, "..");
const currentKey = crypto.randomBytes(32).toString("base64");
const otherKey = crypto.randomBytes(32).toString("base64");
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.AIVANTA_RUNTIME_CONTEXT = "deploy-preview";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = currentKey;
delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS;
process.env.TIKTOK_CLIENT_KEY = "test-production-client";
process.env.TIKTOK_CLIENT_SECRET = "test-production-secret";
process.env.TIKTOK_SANDBOX_CLIENT_KEY = "test-sandbox-client";
process.env.TIKTOK_SANDBOX_CLIENT_SECRET = "test-sandbox-secret";
process.env.YOUTUBE_CLIENT_ID = "test-youtube-client";
process.env.YOUTUBE_CLIENT_SECRET = "test-youtube-secret";


const vault = require(path.join(root, "netlify/functions/_shared/credential-crypto.js"));
const manager = require(path.join(root, "netlify/functions/social-account-manager.js"));
const refresh = require(path.join(root, "netlify/functions/_shared/oauth-token-refresh.js"));
const worker = require(path.join(root, "netlify/functions/marketing-publish-worker.js"));

let account, calls, patches, options;
function encryptWithOtherKey(value) {
  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = otherKey;
  try { return vault.encryptCredentialBundle(value); }
  finally { process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = currentKey; }
}

function reset(overrides = {}, bundleOverrides = {}) {
  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = currentKey;
  delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS;
  calls = []; patches = []; options = {};
  account = {
    id: "account-1", client_id: "client-1", platform: "tiktok", external_account_id: "open-1",
    account_name: "Test", account_handle: "@existing", account_url: "https://www.tiktok.com/@existing",
    status: "connected", auth_method: "oauth", scopes: ["user.info.basic", "video.publish", "video.upload"],
    access_token_ciphertext: vault.encryptCredentialBundle({
      access_token: "test-access", provider: "tiktok", scope: "user.info.basic,video.publish,video.upload",
      oauth_environment: "sandbox", ...bundleOverrides
    }),
    refresh_token_ciphertext: vault.encryptCredentialBundle({ refresh_token: "test-refresh" }),
    token_expires_at: new Date(Date.now() + 3600000).toISOString(),
    refresh_expires_at: new Date(Date.now() + 86400000).toISOString(),
    updated_at: "2026-12-24T06:48:47.435Z", last_error_code: null
  };
  Object.assign(account, overrides);
}

const response = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json" }
});

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const method = init.method || "GET";
  calls.push({ url: url.origin + url.pathname, method });
  if (url.hostname === "avzwtwbwzbzsbaknpoxm.supabase.co") {
    if (url.pathname === "/auth/v1/user") return response(200, { id: "user-1" });
    const table = url.pathname.replace("/rest/v1/", "");
    if (table === "workspace_clients") return response(200, [{ id: "client-1", workspace_id: "ws-1", status: "active" }]);
    if (table === "workspace_members") return response(200, [{ role: "owner" }]);
    if (table === "audit_events") return response(201, []);
    if (table === "social_accounts") {
      if (method === "GET") {
        const select = url.searchParams.get("select");
        if (!select || select === "*") return response(200, [account]);
        const row = {};
        for (const key of select.split(",")) if (key in account) row[key] = account[key];
        return response(200, [row]);
      }
      if (method === "PATCH") {
        const patch = JSON.parse(init.body);
        patches.push(patch);
        Object.assign(account, patch);
        return response(200, [account]);
      }
    }
  }
  if (url.origin === "https://open.tiktokapis.com") {
    if (url.pathname === "/v2/oauth/token/") {
      const form = new URLSearchParams(String(init.body));
      calls[calls.length - 1].client = form.get("client_key");
      const expected = options.tokenEnvironment === "production" ? "test-production-client" : "test-sandbox-client";
      if (form.get("client_key") !== expected || options.refreshFailure) {
        return response(400, { error: "invalid_grant", error_description: "Refresh token is invalid." });
      }
      return response(200, { access_token: "test-new-access", refresh_token: "test-new-refresh", expires_in: 7200, refresh_expires_in: 86400 });
    }
    if (url.pathname === "/v2/user/info/") {
      const fields = (url.searchParams.get("fields") || "").split(",");
      calls[calls.length - 1].fields = fields;
      if (options.userInfoError) return response(401, { error: { code: options.userInfoError, message: "Unauthorized" } });
      if (fields.includes("username") && !account.scopes.includes("user.info.profile")) {
        return response(401, { error: { code: "scope_not_authorized", message: "Scope not authorized" } });
      }
      const user = { open_id: "open-1", display_name: "TikTok Test", avatar_url: "https://example.test/avatar.jpg" };
      if (fields.includes("username")) user.username = "profile_user";
      return response(200, { data: { user }, error: { code: "ok" } });
    }
  }
  if (url.href === "https://oauth2.googleapis.com/token") {
    return response(200, { access_token: "test-youtube-new", expires_in: 3600 });
  }
  throw new Error("Unexpected mocked request: " + method + " " + url.origin + url.pathname);
};

async function action(name) {
  const res = await manager.handler({
    httpMethod: "POST",
    headers: { authorization: "Bearer test-session" },
    body: JSON.stringify({ action: name, account_id: account.id })
  });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}
const job = () => ({ social_account_id: account.id, client_id: account.client_id });
const expired = () => new Date(Date.now() - 60000).toISOString();

(async () => {
  const tests = [
    ["TikTok verification uses fields covered by user.info.basic", async () => {
      reset();
      const res = await action("verify_account");
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(account.status, "connected");
      assert.deepEqual(calls.find(c => c.fields).fields, ["open_id", "display_name", "avatar_url"]);
      assert.equal(account.account_handle, "@existing");
      assert.equal(account.account_url, "https://www.tiktok.com/@existing");
    }],
    ["TikTok verification reads username when user.info.profile is granted", async () => {
      reset({ scopes: ["user.info.basic", "user.info.profile"] });
      const res = await action("verify_account");
      assert.equal(res.status, 200);
      assert.equal(account.account_handle, "@profile_user");
    }],
    ["TikTok verification distinguishes a real invalid token from a missing scope", async () => {
      reset();
      options.userInfoError = "scope_not_authorized";
      let res = await action("verify_account");
      assert.equal(res.status, 422);
      assert.equal(res.body.code, "TIKTOK_SCOPE_NOT_AUTHORIZED");
      assert.equal(account.status, "connected");
      reset();
      options.userInfoError = "access_token_invalid";
      res = await action("verify_account");
      assert.equal(res.status, 401);
      assert.equal(account.status, "reauthorization_required");
      assert.equal(account.last_error_code, "TIKTOK_TOKEN_INVALID");
    }],
    ["Expired TikTok sandbox token refreshes with sandbox credentials", async () => {
      reset({ token_expires_at: expired() });
      const res = await action("verify_account");
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.token_refreshed, true);
      assert.equal(calls.find(c => c.client).client, "test-sandbox-client");
      assert.equal(vault.decryptCredentialBundle(account.refresh_token_ciphertext).refresh_token, "test-new-refresh");
    }],
    ["Permanent refresh failure keeps its reauthorization code", async () => {
      reset({ token_expires_at: expired() });
      options.refreshFailure = true;
      let caught;
      try { await refresh.ensureFreshAccountCredentials(job()); } catch (e) { caught = e; }
      assert.ok(caught);
      assert.equal(worker.__test.errorResult(caught).code, "OAUTH_REAUTH_REQUIRED");
      assert.equal(worker.__test.errorResult(caught).outcome, "failed");
      assert.equal(account.status, "reauthorization_required");
      caught = null;
      try { await refresh.ensureFreshAccountCredentials(job()); } catch (e) { caught = e; }
      assert.ok(caught);
      assert.equal(worker.__test.errorResult(caught).code, "SOCIAL_ACCOUNT_NOT_CONNECTED");
      assert.deepEqual(worker.__test.errorResult(Object.assign(new Error("Provider rejected"), { status: 401 })),
        { outcome: "failed", code: "PROVIDER_HTTP_401", message: "Provider rejected" });
    }],
    ["Unreadable YouTube credentials return an actionable reconnect error", async () => {
      for (const name of ["verify_account", "refresh_account"]) {
        reset({ platform: "youtube", token_expires_at: expired(), access_token_ciphertext: encryptWithOtherKey({ access_token: "test-old" }) });
        let res = await action(name);
        assert.equal(res.status, 422, JSON.stringify(res.body));
        assert.equal(res.body.code, "SOCIAL_CREDENTIALS_DECRYPTION_FAILED");
        assert.match(res.body.error, /Reconnect this social account/);
        assert.equal(calls.some(c => !c.url.includes(".supabase.co")), false);
        assert.equal(patches.length, 0);

        reset({ platform: "youtube", token_expires_at: expired(), refresh_token_ciphertext: encryptWithOtherKey({ refresh_token: "test-old-refresh" }) });
        res = await action(name);
        assert.equal(res.status, 422, JSON.stringify(res.body));
        assert.equal(res.body.code, "SOCIAL_CREDENTIALS_DECRYPTION_FAILED");
      }
    }],
    ["Missing encryption configuration is not reported as a user reconnect error", async () => {
      reset({ platform: "youtube", token_expires_at: expired() });
      delete process.env.AIVANTA_TOKEN_ENCRYPTION_KEY;
      const res = await action("verify_account");
      assert.equal(res.status, 503);
      assert.equal(res.body.code, "CREDENTIAL_ENCRYPTION_CONFIG_INVALID");
      assert.equal(patches.length, 0);
    }],
    ["Previous encryption key still allows YouTube refresh", async () => {
      reset({
        platform: "youtube", token_expires_at: expired(),
        access_token_ciphertext: encryptWithOtherKey({ access_token: "test-old" }),
        refresh_token_ciphertext: encryptWithOtherKey({ refresh_token: "test-old-refresh" })
      });
      process.env.AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS = otherKey;
      const res = await action("refresh_account");
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(vault.decryptCredentialBundleWithKey(account.access_token_ciphertext).keyIndex, 0);
    }]
  ];

  const originalError = console.error;
  console.error = () => {};
  let failed = 0;
  try {
    for (const [name, run] of tests) {
      try { await run(); console.log("PASS: " + name); }
      catch (e) { failed++; console.log("FAIL: " + name + "\n" + (e.stack || e)); }
    }
  } finally { console.error = originalError; }
  console.log((tests.length - failed) + "/" + tests.length + " passed");
  if (failed) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
