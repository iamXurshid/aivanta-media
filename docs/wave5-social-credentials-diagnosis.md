# Wave 5 social credentials diagnosis

Read-only diagnosis on 2026-12-29 against main `3f91da71`. All times are Tashkent (UTC+5). No credentials or environment variable values are recorded here.

## Encryption and refresh

- `netlify/functions/social-oauth-callback.js` stores OAuth credentials in `social_accounts`. `social-account-manager.js` stores manually entered credentials. `meta-oauth-callback.js` stores Meta credentials.
- `_shared/credential-crypto.js` uses AES-256-GCM with a 12-byte IV and 16-byte tag. The envelope is `v1.<iv>.<tag>.<ciphertext>` (base64). New values use `AIVANTA_TOKEN_ENCRYPTION_KEY`. Decryption tries that key, then optional `AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS`. The `v1` prefix and database column `encryption_key_version='v1'` identify the format, not a specific key.
- `_shared/oauth-token-refresh.js` refreshes tokens that expire within 10 minutes. It uses the separate refresh-token envelope first, falls back to the bundle, and saves a rotated refresh token when the provider returns one.
- TikTok refresh uses `TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET`, or `TIKTOK_SANDBOX_CLIENT_KEY` / `TIKTOK_SANDBOX_CLIENT_SECRET` when the encrypted bundle records `oauth_environment=sandbox`.
- YouTube refresh uses `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`.

## Findings

### TikTok: historical code bug, already fixed in main, plus a verification bug

The successful TikTok OAuth state on Dec 24 at 11:48 was a Sandbox connection. The access token expired at 13:48 that day; the refresh token is recorded as valid until Jun 22, 2027. The old refresh code always used production TikTok credentials. Commit `32bdd00` (Dec 25, 10:50) fixed this, 44 minutes after the publishing failure. Older saved bundles have no environment marker and still default to production, so this account must be reconnected.

The displayed `PROVIDER_HTTP_401` came from local errors: the first publication recorded a failed token refresh, and the second recorded that the account was no longer connected. The worker converted both 401 errors into provider errors.

Separately, Verify requested TikTok's `username` field, which requires `user.info.profile`. The OAuth flow requests only `user.info.basic`, `video.publish`, and `video.upload`. TikTok returns 401 `scope_not_authorized` for a missing scope.

This change requests only basic fields unless the profile scope was granted, and keeps the distinct codes `OAUTH_REAUTH_REQUIRED` and `SOCIAL_ACCOUNT_NOT_CONNECTED` for local connection failures.

### YouTube: stored credential / encryption key mismatch (ops/config), secondary error-handling bug

Production has two YouTube connections, created Dec 23 at 14:30 and Dec 25 at 11:04. Both are still marked connected. All access and refresh envelopes have the expected four-part `v1` structure. The Dec 25 publishing failure was on the Dec 23 connection, although that connection had verified successfully on Dec 23. The published worker reached the decryption step and could not decrypt the access credential.

`AIVANTA_TOKEN_ENCRYPTION_KEY` exists for production, deploy-preview, and branch-deploy with builds, functions, and runtime scopes. Netlify reports its last update as Dec 23 at 14:19, before both current YouTube connections. `AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS` is not set. Netlify masks secret values, so equality between contexts cannot be confirmed from those values. The timestamp does not prove a rotation after these connections were created. The exact reason the keys differ remains unconfirmed without decrypting credentials or reviewing operator history.

Connections verifies and refreshes now return a distinct reconnection error for unreadable credentials, or a configuration error when the server key is missing or invalid.

### Instagram, Facebook, Threads: missing configuration

None of `META_APP_ID`, `META_APP_SECRET`, `META_INSTAGRAM_APP_ID`, `META_INSTAGRAM_APP_SECRET`, `THREADS_APP_ID`, or `THREADS_APP_SECRET` exists in the site's Netlify variables. No shared team variables were returned. `social-oauth-status.js` and the OAuth start functions use these same names.

## Operator steps

1. Do not generate or replace `AIVANTA_TOKEN_ENCRYPTION_KEY` casually. Check Netlify's configuration history and Functions logs for `social-token-refresh`, `marketing-publish-worker`, and `social-account-manager`.
2. If an administrator still securely holds the old key that encrypted the YouTube credentials, keep the current primary key and set the old key as `AIVANTA_TOKEN_ENCRYPTION_KEY_PREVIOUS`, following `docs/social-token-encryption-key-rotation.md`. Otherwise reconnect YouTube through the UI, which writes a new credential with the current key.
3. On production `/marketing-connections.html`, select the client and use **Reconnect**. For TikTok, first choose **Sandbox** if continuing to test (the account must be a Sandbox Target User), or **Production** for an approved app. The reconnect overwrites the matching connection; disconnecting first is not required. Reconnect each affected client separately.
4. If Meta connections are needed, create or configure the Meta apps and add the variables below in Netlify for the intended contexts, available to Functions and runtime:
   - Facebook: `META_APP_ID`, `META_APP_SECRET`.
   - Instagram Login: `META_INSTAGRAM_APP_ID` and `META_INSTAGRAM_APP_SECRET` (or `META_APP_SECRET`).
   - Threads: `THREADS_APP_ID`, `THREADS_APP_SECRET`.
   - Register `https://aivanta-news.netlify.app/.netlify/functions/meta-oauth-callback` for Instagram and Facebook, and `https://aivanta-news.netlify.app/.netlify/functions/social-oauth-callback` for Threads, TikTok, and YouTube.
5. Configuration and code changes take effect only after a separately approved deployment. Then use **Verify** on the dedicated test accounts. Do not publish to real customer accounts to test.

Never send keys or tokens through chat.
