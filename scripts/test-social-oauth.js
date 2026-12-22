"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs");
const read=p=>fs.readFileSync(p,"utf8");
const start=read("netlify/functions/social-oauth-start.js"),callback=read("netlify/functions/social-oauth-callback.js");
const cryptoHelper=read("netlify/functions/_shared/credential-crypto.js");
const migration=read("supabase/migrations/202612200002_social_oauth_states.sql"),html=read("marketing-connections.html"),browser=read("marketing-connections.js"),manager=read("netlify/functions/social-account-manager.js");
for(const provider of ["youtube","tiktok","linkedin","x","threads"])assert.match(start,new RegExp(provider+":\\{"));
assert.match(start,/randomBytes\(32\)/);assert.match(start,/createHash\("sha256"\)/);assert.match(start,/code_challenge_method/);assert.match(start,/600000/);
assert.match(start,/threads_basic/);assert.match(start,/video\.publish/);assert.match(start,/w_member_social/);assert.match(start,/tweet\.write/);
assert.match(migration,/state_hash text primary key/);assert.match(migration,/code_verifier text/);assert.match(migration,/enable row level security/i);assert.match(migration,/revoke all/i);
assert.match(callback,/used_at=is\.null/);assert.match(cryptoHelper,/aes-256-gcm/);assert.match(callback,/access_token_ciphertext/);assert.match(callback,/threads\.net\/oauth\/access_token/);assert.match(callback,/open\.tiktokapis\.com\/v2\/oauth\/token/);assert.match(callback,/linkedin\.com\/oauth\/v2\/accessToken/);assert.match(callback,/api\.x\.com\/2\/oauth2\/token/);assert.match(callback,/googleapis\.com\/youtube\/v3\/channels/);
for(const provider of ["instagram","facebook","threads","tiktok","youtube","linkedin","x","telegram"]){const marker=provider==="instagram"?'data-meta-provider="instagram_login"':provider==="facebook"?'data-meta-provider="facebook_login"':provider==="telegram"?"telegram-setup":'data-social-provider="'+provider+'"';assert.ok(html.includes(marker),"missing "+provider+" connection card");}
assert.match(browser,/social-oauth-start/);assert.match(browser,/data-social-provider/);assert.match(manager,/account\.platform === "tiktok"/);assert.match(manager,/account\.platform === "threads"/);assert.match(manager,/account\.platform === "linkedin"/);assert.match(manager,/account\.platform === "x"/);
assert.doesNotMatch(browser,/META_APP_SECRET|TIKTOK_CLIENT_SECRET|LINKEDIN_CLIENT_SECRET|X_CLIENT_SECRET|THREADS_APP_SECRET/);
console.log("Social OAuth contract tests passed.");

// Behavior tests: TikTok OAuth callback supports both top-level and nested .data token responses
async function runTikTokCallbackBehaviorTests() {
  const crypto = require("node:crypto");
  const key = crypto.randomBytes(32);
  process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
  process.env.AIVANTA_RUNTIME_CONTEXT = "production";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
  process.env.AIVANTA_TOKEN_ENCRYPTION_KEY = key.toString("base64");
  process.env.TIKTOK_CLIENT_KEY = "tt-client-key";
  process.env.TIKTOK_CLIENT_SECRET = "tt-client-secret";
  process.env.URL = "https://aivanta-news.netlify.app";

  const { decryptCredentialBundle } = require("../netlify/functions/_shared/aivanta");
  const originalFetch = global.fetch;
  const makeResponse = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    text: async () => JSON.stringify(body),
    json: async () => body
  });

  async function runCallback(tokenPayload) {
    let savedRow = null;
    global.fetch = async (url, options = {}) => {
      const target = String(url);
      const method = options.method || "GET";
      if (target.includes("/rest/v1/social_oauth_states?") && method === "GET") {
        return makeResponse([{ state_hash: "h", user_id: "user-1", client_id: "client-1", provider: "tiktok", redirect_uri: "https://aivanta-news.netlify.app/.netlify/functions/social-oauth-callback", code_verifier: "v" }]);
      }
      if (target.includes("/rest/v1/social_oauth_states?") && method === "PATCH") {
        return makeResponse([{ state_hash: "h" }]);
      }
      if (target.includes("/rest/v1/workspace_clients?")) {
        return makeResponse([{ id: "client-1", workspace_id: "ws-1", status: "active" }]);
      }
      if (target.includes("/rest/v1/workspace_members?")) {
        return makeResponse([{ role: "owner" }]);
      }
      if (target === "https://open.tiktokapis.com/v2/oauth/token/") {
        return makeResponse(tokenPayload);
      }
      if (target.startsWith("https://open.tiktokapis.com/v2/user/info/")) {
        return makeResponse({ data: { user: { open_id: "tt-user-1", display_name: "Aivanta TikTok", username: "aivantatest", avatar_url: "https://cdn.example/a.jpg" } } });
      }
      if (target.includes("/rest/v1/social_accounts?")) {
        savedRow = JSON.parse(options.body);
        return makeResponse([{ id: "acct-tt-1" }]);
      }
      if (target.includes("/rest/v1/audit_events")) {
        return makeResponse([]);
      }
      throw new Error("Unexpected fetch: " + method + " " + target);
    };

    delete require.cache[require.resolve("../netlify/functions/social-oauth-callback.js")];
    delete require.cache[require.resolve("../netlify/functions/_shared/aivanta.js")];
    const handler = require("../netlify/functions/social-oauth-callback.js").handler;
    const response = await handler({
      httpMethod: "GET",
      rawQuery: "code=auth-code-123&state=raw-state-123"
    });
    return { response, savedRow };
  }

  try {
    // 1. Documented TikTok v2 top-level token response
    const topLevel = await runCallback({
      open_id: "tt-open-top",
      access_token: "tt-act-top",
      refresh_token: "tt-rft-top",
      expires_in: 86400,
      refresh_expires_in: 31536000,
      scope: "user.info.basic,video.publish",
      token_type: "Bearer"
    });
    assert.equal(topLevel.response.statusCode, 302);
    assert.ok(topLevel.response.headers.Location.startsWith("https://aivanta-news.netlify.app/marketing-connections.html"), "redirect must stay on the confirmed production host");
    assert.ok(topLevel.response.headers.Location.includes("social=connected"), "top-level TikTok token must succeed");
    assert.ok(topLevel.savedRow, "social account row must be saved");
    const topBundle = decryptCredentialBundle(topLevel.savedRow.access_token_ciphertext);
    const topRefresh = decryptCredentialBundle(topLevel.savedRow.refresh_token_ciphertext);
    assert.equal(topBundle.access_token, "tt-act-top");
    assert.equal(topBundle.open_id, "tt-open-top");
    assert.equal(topRefresh.refresh_token, "tt-rft-top");
    assert.ok(topLevel.savedRow.token_expires_at);
    assert.ok(topLevel.savedRow.refresh_expires_at);

    // 2. Legacy/wrapped nested .data TikTok token response
    const nested = await runCallback({
      data: {
        open_id: "tt-open-nested",
        access_token: "tt-act-nested",
        refresh_token: "tt-rft-nested",
        expires_in: 86400,
        scope: "user.info.basic,video.publish",
        token_type: "Bearer"
      }
    });
    assert.equal(nested.response.statusCode, 302);
    assert.ok(nested.response.headers.Location.includes("social=connected"), "nested .data TikTok token must succeed");
    const nestedBundle = decryptCredentialBundle(nested.savedRow.access_token_ciphertext);
    const nestedRefresh = decryptCredentialBundle(nested.savedRow.refresh_token_ciphertext);
    assert.equal(nestedBundle.access_token, "tt-act-nested");
    assert.equal(nestedBundle.open_id, "tt-open-nested");
    assert.equal(nestedRefresh.refresh_token, "tt-rft-nested");

    // 3. Missing access_token fails cleanly without saving an account
    const missing = await runCallback({ open_id: "tt-open-missing" });
    assert.equal(missing.response.statusCode, 302);
    assert.ok(missing.response.headers.Location.includes("social=error"));
    assert.equal(missing.savedRow, null);
  } finally {
    global.fetch = originalFetch;
  }
}

runTikTokCallbackBehaviorTests()
  .then(() => console.log("TikTok OAuth callback behavior tests passed."))
  .catch((error) => { console.error(error); process.exit(1); });
