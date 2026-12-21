# Social integrations readiness and configuration (GB-23, Dec 21, 2026)

Status of this document: prepared from the code on \`main\` (407c203). No provider console, Netlify
environment variable, production database, or live OAuth endpoint was changed or called while preparing it.
No App ID, secret, or token is recorded here. Values must be entered by the AIVANTA operator in
Netlify environment variables (production context) only.

## Callback URLs (confirmed production host only)

| Flow | Exact callback URL to register |
| --- | --- |
| YouTube, TikTok, LinkedIn, X, Threads (Connections page) | \`https://aivanta-news.netlify.app/.netlify/functions/social-oauth-callback\` |
| Instagram Login, Facebook Login | \`https://aivanta-news.netlify.app/.netlify/functions/meta-oauth-callback\` |
| Admin YouTube channel connection (admin console) | \`https://aivanta-news.netlify.app/.netlify/functions/youtube-oauth-callback\` |
| Telegram | none (bot token, no OAuth redirect) |

The code derives callbacks from Netlify \`URL\` and only accepts \`https://aivanta-news.netlify.app\`
when \`AIVANTA_RUNTIME_CONTEXT=production\`. Deploy previews fail closed, so OAuth connections cannot be
tested on previews. \`META_OAUTH_REDIRECT_URI\` / \`YOUTUBE_REDIRECT_URI\`, if set, must equal the exact
registered URI above (no trailing slash, query, or other host).

## Shared server requirements (all platforms)

- \`SUPABASE_URL\`, \`SUPABASE_SERVICE_ROLE_KEY\`
- \`AIVANTA_TOKEN_ENCRYPTION_KEY\`: base64 of exactly 32 bytes (AES-256-GCM token encryption)
- \`AIVANTA_RUNTIME_CONTEXT=production\` on the production site
- \`AIVANTA_MEDIA_HOSTS\`: comma-separated HTTPS hosts allowed for media URLs used in publishing

## Per-platform configuration

| Platform | Connection method in code | Netlify variables | Provider-side setup required | Scopes requested by code |
| --- | --- | --- | --- | --- |
| YouTube | OAuth (social-oauth-start/callback); admin flow youtube-oauth-* | \`YOUTUBE_CLIENT_ID\`, \`YOUTUBE_CLIENT_SECRET\` | Google Cloud project with OAuth web client; enable YouTube Data API v3 and YouTube Analytics API; consent screen lists the scopes; add the callback URLs above; add test users while the consent screen is in Testing | \`youtube.upload\`, \`youtube.readonly\`, \`yt-analytics.readonly\` (offline access, consent prompt) |
| Instagram | Instagram Login (meta-oauth-start \`instagram_login\`) | \`META_INSTAGRAM_APP_ID\`, \`META_INSTAGRAM_APP_SECRET\` (falls back to \`META_APP_SECRET\`); optional \`META_GRAPH_API_VERSION\` (default \`v27.0\`), optional \`META_OAUTH_REDIRECT_URI\` | Meta app with the "Instagram API with Instagram Login" product; Instagram business login redirect = Meta callback above; account must be a professional (Business/Creator) account; Advanced Access / App Review for publishing for non-role users | \`instagram_business_basic\`, \`instagram_business_manage_insights\`, \`instagram_business_content_publishing\` |
| Facebook Pages | Facebook Login (meta-oauth-start \`facebook_login\`) | \`META_APP_ID\`, \`META_APP_SECRET\`; optional \`META_GRAPH_API_VERSION\`, \`META_OAUTH_REDIRECT_URI\` | Meta app with Facebook Login; valid OAuth redirect = Meta callback above; connecting user must manage at least one Page; App Review / Advanced Access for \`pages_manage_posts\` for non-role users | \`pages_show_list\`, \`pages_read_engagement\`, \`pages_manage_posts\`, \`instagram_basic\`, \`instagram_manage_insights\`, \`instagram_content_publish\` |
| Threads | OAuth (social-oauth-*) | \`THREADS_APP_ID\`, \`THREADS_APP_SECRET\` | Meta app with the Threads API use case; Threads redirect callback = generic callback above; Threads tester accounts while in development; App Review for publishing for other users | \`threads_basic\`, \`threads_content_publish\`, \`threads_manage_insights\` |
| TikTok | OAuth (social-oauth-*) | \`TIKTOK_CLIENT_KEY\`, \`TIKTOK_CLIENT_SECRET\` | TikTok developer app with Login Kit and Content Posting API (Direct Post); redirect = generic callback above; verify the media URL domain/prefix in TikTok; Content Posting audit approval, otherwise posts are restricted to private | \`user.info.basic\`, \`video.publish\`, \`video.upload\` |
| LinkedIn | OAuth (social-oauth-*) | \`LINKEDIN_CLIENT_ID\`, \`LINKEDIN_CLIENT_SECRET\`; publishing also needs \`LINKEDIN_API_VERSION\` (supported \`YYYYMM\`) | LinkedIn app with "Sign In with LinkedIn using OpenID Connect" and "Share on LinkedIn" products; authorized redirect = generic callback above; organization/page posting needs separate Community Management access and is not supported by this code | \`openid\`, \`profile\`, \`w_member_social\` |
| X | OAuth 2.0 with PKCE (social-oauth-*) | \`X_CLIENT_ID\`; \`X_CLIENT_SECRET\` optional (confidential client if set, public client if not) | X developer app with OAuth 2.0 user authentication, type matching whether a secret is used, Read and Write permissions; callback = generic callback above; API access tier must allow creating posts | \`tweet.read\`, \`tweet.write\`, \`users.read\`, \`media.write\`, \`offline.access\` |
| Telegram | Bot token entered by the customer (social-account-manager \`connect_account\`) | none provider-specific | Customer creates a bot with BotFather, adds it as channel administrator with "Post messages", and enters the bot token and channel ID/username in Connections. AIVANTA verifies the bot and admin rights and stores the token encrypted. | n/a |

Reported today: only YouTube has \`app_configured: true\`; Instagram, Facebook, Threads, TikTok,
LinkedIn and X report \`app_configured: false\`, which means the corresponding Netlify variables above
are missing in production. This branch did not re-query the production status endpoint.

## Token handling (as implemented)

- Authorization \`state\` is random, stored hashed, single-use, expires after 10 minutes; X also uses PKCE (S256).
- Callback re-checks that the client is active and the user still has owner/admin/editor role.
- Access and refresh tokens are stored AES-256-GCM encrypted in \`social_accounts\`.
- Threads short-lived tokens are exchanged for long-lived tokens in the callback.
- \`social-token-refresh\` (scheduled) refreshes tokens expiring within seven days. It was not called.
- \`youtube-analytics\` reads the admin YouTube token from \`video_platform_tokens\` and refreshes it
  itself when it expires within 120 seconds, writing the new token back. Calling that endpoint can
  therefore perform an OAuth refresh.

## Change in this branch

\`social-oauth-status\` and the Connections readiness panel now include Telegram. Telegram needs no
developer app, so it is reported with \`connection_method: "bot_token"\` and is ready when token
encryption and database configuration are present.

## YouTube Analytics API: 503 \`api_not_enabled\`

Code path (\`netlify/functions/youtube-analytics.js\`): after the admin check, the function loads the
YouTube token, optionally refreshes it, and calls
\`https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE\`. If Google answers HTTP 403 with
reason \`accessNotConfigured\` or status \`SERVICE_DISABLED\`, the function returns HTTP 503 with
\`api_not_enabled: true\` and the message "Enable YouTube Analytics API in the Google Cloud project used
by this OAuth client." This means the OAuth client and token work, but the YouTube Analytics API is not
enabled in that Google Cloud project. It is not a token or permission problem: a missing
\`yt-analytics.readonly\` scope returns 409 \`reconnect_required\` instead.

No saved production log of the 503 was found on the work machine, and the endpoint was deliberately not
called because it can refresh and rewrite the stored token.

Steps to enable (Google Cloud project owner):
1. Open https://console.cloud.google.com/ and select the project that owns the OAuth client whose
   client ID is configured as \`YOUTUBE_CLIENT_ID\` (APIs & Services > Credentials shows which project owns it).
2. Go to APIs & Services > Library, search for "YouTube Analytics API", open it and click Enable.
3. Also confirm "YouTube Data API v3" is enabled in the same project.
4. Wait a few minutes for the change to propagate.
5. If the connected channel was authorized before \`yt-analytics.readonly\` was requested, reconnect
   YouTube and grant the Analytics read-only permission.
6. Verify from the admin console YouTube Analytics panel. Loading it may refresh the stored access
   token if it is near expiry; do this only when an OAuth refresh is acceptable.
7. If 503 persists, check that the enabled API is in the same project as the OAuth client, and check
   APIs & Services > Enabled APIs.

## Remaining gaps

- Instagram, Facebook, Threads, TikTok, LinkedIn and X cannot be connected until the operator creates
  the provider apps and sets the variables above. Provider review/approval is separate.
- LinkedIn and X publishing support text only in the current worker; LinkedIn needs \`LINKEDIN_API_VERSION\`.
- No live OAuth connection or test post was performed for any platform.
