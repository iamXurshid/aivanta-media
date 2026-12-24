# TikTok OAuth production configuration

AIVANTA's TikTok OAuth integration uses the Netlify site environment variables below.

- `TIKTOK_CLIENT_KEY`
- `TIKTOK_CLIENT_SECRET`

Both must be configured for the **production** context and available to **functions/runtime**. Keep both values secret; never commit credential values to this repository.

The registered TikTok redirect URI must exactly match:

`https://aivanta-news.netlify.app/.netlify/functions/social-oauth-callback`

The OAuth flow requests these scopes:

- `user.info.basic`
- `video.upload`
- `video.publish`

After changing either environment variable in Netlify, trigger a new production build/deploy so the Functions runtime receives the updated configuration. Verify OAuth start, TikTok authorization, callback/token exchange, and account connection before attempting a real publish.
