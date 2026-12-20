"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs");
const read=p=>fs.readFileSync(p,"utf8");
const start=read("netlify/functions/social-oauth-start.js"),callback=read("netlify/functions/social-oauth-callback.js");
const migration=read("supabase/migrations/202612200002_social_oauth_states.sql"),html=read("marketing-connections.html"),browser=read("marketing-connections.js"),manager=read("netlify/functions/social-account-manager.js");
for(const provider of ["youtube","tiktok","linkedin","x","threads"])assert.match(start,new RegExp(provider+":\\{"));
assert.match(start,/randomBytes\(32\)/);assert.match(start,/createHash\("sha256"\)/);assert.match(start,/code_challenge_method/);assert.match(start,/600000/);
assert.match(start,/threads_basic/);assert.match(start,/video\.publish/);assert.match(start,/w_member_social/);assert.match(start,/tweet\.write/);
assert.match(migration,/state_hash text primary key/);assert.match(migration,/code_verifier text/);assert.match(migration,/enable row level security/i);assert.match(migration,/revoke all/i);
assert.match(callback,/used_at=is\.null/);assert.match(callback,/aes-256-gcm/);assert.match(callback,/access_token_ciphertext/);assert.match(callback,/threads\.net\/oauth\/access_token/);assert.match(callback,/open\.tiktokapis\.com\/v2\/oauth\/token/);assert.match(callback,/linkedin\.com\/oauth\/v2\/accessToken/);assert.match(callback,/api\.x\.com\/2\/oauth2\/token/);assert.match(callback,/googleapis\.com\/youtube\/v3\/channels/);
for(const provider of ["instagram","facebook","threads","tiktok","youtube","linkedin","x","telegram"]){const marker=provider==="instagram"?"data-meta-provider=\\\"instagram_login\\\"":provider==="facebook"?"data-meta-provider=\\\"facebook_login\\\"":provider==="telegram"?"telegram-setup":`data-social-provider=\\\"${provider}\\\"`;assert.ok(html.includes(marker),`missing ${provider} connection card`);}
assert.match(browser,/social-oauth-start/);assert.match(browser,/data-social-provider/);assert.match(manager,/account\.platform === "tiktok"/);assert.match(manager,/account\.platform === "threads"/);assert.match(manager,/account\.platform === "linkedin"/);assert.match(manager,/account\.platform === "x"/);
assert.doesNotMatch(browser,/META_APP_SECRET|TIKTOK_CLIENT_SECRET|LINKEDIN_CLIENT_SECRET|X_CLIENT_SECRET|THREADS_APP_SECRET/);
console.log("Social OAuth contract tests passed.");
