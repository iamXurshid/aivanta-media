"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = path => fs.readFileSync(path, "utf8");
const start = read("netlify/functions/meta-oauth-start.js");
const callback = read("netlify/functions/meta-oauth-callback.js");
const cryptoHelper = read("netlify/functions/_shared/credential-crypto.js");
const refresh = read("netlify/functions/meta-token-refresh.js");
const migration = read("supabase/migrations/202612200001_meta_oauth_states.sql");
const connections = read("marketing-connections.html");
const browser = read("marketing-connections.js");
const accountManager = read("netlify/functions/social-account-manager.js");

assert.match(migration, /state_hash text primary key/);
assert.match(migration, /user_id uuid not null/);
assert.match(migration, /client_id uuid not null/);
assert.match(migration, /expires_at timestamptz not null/);
assert.match(migration, /used_at timestamptz/);
assert.match(migration, /enable row level security/i);
assert.match(migration, /revoke all on public\.meta_oauth_states from public, anon, authenticated/i);

assert.match(start, /randomBytes\(32\)/);
assert.match(start, /createBinding\("meta", state\)/);
assert.match(callback, /callbackStateHash\(event, "meta", state\)/);
assert.match(start, /10 \* 60 \* 1000/);
assert.match(start, /owner.*admin.*editor/);
assert.match(start, /instagram_business_basic/);
assert.match(start, /instagram_business_manage_insights/);
assert.match(start, /instagram_business_content_publishing/);
assert.match(start, /pages_show_list/);
assert.match(start, /instagram_manage_insights/);
assert.match(start, /meta_oauth_states/);
assert.match(start, /instagram\.com\/oauth\/authorize/);
assert.match(start, /dialog\/oauth/);

assert.match(callback, /used_at=is\.null/);
assert.match(callback, /method: "PATCH".*used_at/s);
assert.match(callback, /pages_manage_posts/, "Facebook account connection must verify publishing permission");
assert.match(callback, /instagramScopesReady.*instagram_basic.*instagram_content_publish/s, "Instagram Page connection must verify both required publishing scopes");
assert.match(callback, /api\.instagram\.com\/oauth\/access_token/);
assert.match(callback, /grant_type=ig_exchange_token|ig_exchange_token/);
assert.match(callback, /fb_exchange_token/);
assert.match(callback, /me\/accounts/);
assert.match(callback, /instagram_business_account/);
assert.match(cryptoHelper, /aes-256-gcm/);
assert.match(callback, /access_token_ciphertext/);
assert.match(callback, /if \(!saved\?\.id\) throw new Error\("Connected social account could not be confirmed as saved\."\)/);
assert.match(callback, /await upsertAccount\([\s\S]*?connectedCount\+\+/);
assert.match(callback, /Cache-Control.*no-store/);
assert.match(callback, /Referrer-Policy.*no-referrer/);
assert.match(callback, /\/me\?fields=user_id,username/);

assert.match(refresh, /schedule: "17 4 \* \* \*"/);
assert.match(refresh, /login_type !== "instagram_login"/);
assert.match(refresh, /refresh_access_token/);
assert.match(refresh, /reauthorization_required/);
assert.match(refresh, /access_token_ciphertext/);

assert.match(connections, /data-meta-provider="instagram_login"/);
assert.match(connections, /data-meta-provider="facebook_login"/);
assert.match(browser, /meta-oauth-start/);
assert.match(browser, /authorization_url/);
assert.match(accountManager, /account\.platform === "facebook"/);
assert.match(accountManager, /profilePath = loginType === "instagram_login" \? "me\?fields=user_id/);
assert.doesNotMatch(browser, /META_APP_SECRET|META_INSTAGRAM_APP_SECRET/);

console.log("Meta OAuth contract tests passed.");
