# Social account OAuth setup (AIVANTA operators)

Customers only see a platform sign-in and consent screen. Keep all app credentials in Netlify environment variables; never expose them in browser code or ask customers for them.

Shared callback for the new providers:
`https://YOUR_PRODUCTION_DOMAIN/.netlify/functions/social-oauth-callback`

| Provider | Netlify variables | App product / access needed |
|---|---|---|
| YouTube | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | Google OAuth web client; YouTube Data API enabled |
| TikTok | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | Login Kit + Content Posting API; approved `video.publish` / `video.upload` scopes |
| LinkedIn | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | Sign In with LinkedIn using OpenID Connect; Share on LinkedIn for `w_member_social` |
| X | `X_CLIENT_ID`, optional `X_CLIENT_SECRET` | OAuth 2.0 Authorization Code with PKCE; user scopes `tweet.read tweet.write users.read offline.access` |
| Threads | `THREADS_APP_ID`, `THREADS_APP_SECRET` | Threads API product and approved `threads_basic`, `threads_content_publish`, `threads_manage_insights` |

The existing Meta flow continues to use `META_APP_ID`, `META_APP_SECRET`, `META_INSTAGRAM_APP_ID`, optional `META_INSTAGRAM_APP_SECRET`, and its existing callback.

Telegram is different: channel posting is performed by a bot, not by a user OAuth grant. The customer creates a bot with BotFather, adds it as a channel admin with post permission, and enters the bot token in the guided Telegram setup. AIVANTA encrypts that bot token server-side.

Provider approval is separate from OAuth implementation. Until a provider approves the app/scopes, some users or publishing actions may remain unavailable. TikTok Direct Post may be private-only until Content Posting API audit approval. LinkedIn organization publishing requires additional product permissions and is not implied by member-level OAuth.


## Token lifetime and automatic refresh

AIVANTA stores each customer's OAuth access token and refresh token encrypted per connected client. The scheduled Netlify function `social-token-refresh` runs daily and checks OAuth accounts whose access token expires within seven days.

- YouTube (Google), TikTok, LinkedIn and X use their provider refresh-token grant when the customer originally granted a refresh token.
- Threads uses the Threads long-lived access-token refresh endpoint.
- Instagram Login continues to use the existing `meta-token-refresh` function.
- Facebook Page tokens are managed by the Meta flow and are not refreshed by this generic job.
- If a provider says the refresh grant is invalid, or the customer did not grant a refresh capability, the account is marked `reauthorization_required`. The customer must sign in again.
- Temporary provider/network failures are recorded without discarding the current encrypted token.

The generic refresh function requires the same shared Supabase and encryption variables listed above, plus the relevant provider's app ID/secret. It does not require a new database migration. A connected account's status and expiry are visible in the Connections UI; do not treat an OAuth connection as proof of publishing permission.
