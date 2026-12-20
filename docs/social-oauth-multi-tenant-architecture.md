# AIVANTA social OAuth: app credentials vs customer accounts

AIVANTA uses one developer application per provider (or provider login product) at the platform/operator level. These app credentials identify AIVANTA to the provider; they do **not** connect the operator's personal social account.

When a customer clicks Connect:
1. The customer is authenticated in AIVANTA and chooses a workspace client/brand.
2. AIVANTA redirects the customer to the provider's official OAuth consent screen.
3. The customer signs into their own provider account and grants the requested permissions.
4. The provider redirects to AIVANTA's callback with a short-lived authorization code.
5. AIVANTA exchanges the code using its server-side developer app credentials, fetches the authorized profile, and encrypts the customer's resulting token.
6. The token is saved against the selected `client_id`; it is not shared with other customers or clients.

## Operator-only environment variables

These are configured once in Netlify by the AIVANTA operator. Never ask customers to enter these values.

| Provider | Netlify variables |
| --- | --- |
| Instagram Login | `META_INSTAGRAM_APP_ID`, `META_INSTAGRAM_APP_SECRET` (or shared `META_APP_SECRET`) |
| Facebook Login | `META_APP_ID`, `META_APP_SECRET` |
| Threads | `THREADS_APP_ID`, `THREADS_APP_SECRET` |
| TikTok | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` |
| YouTube | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` |
| LinkedIn | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` |
| X | `X_CLIENT_ID` (and optional `X_CLIENT_SECRET`) |

Shared requirements:
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- `AIVANTA_TOKEN_ENCRYPTION_KEY` (base64-encoded 32-byte key)
- Netlify `URL` (automatically supplied in deployed Functions), or the appropriate explicit callback URL.
- Register the exact callback URLs in each provider's developer console:
  - `https://YOUR_DOMAIN/.netlify/functions/meta-oauth-callback`
  - `https://YOUR_DOMAIN/.netlify/functions/social-oauth-callback`

## Readiness panel

The Connections page calls `social-oauth-status` for the selected client. It returns only boolean readiness indicators (app configured, callback configured, encryption/database ready). It never returns app secrets, OAuth access tokens, or refresh tokens.

A provider marked ready means AIVANTA's server-side app configuration exists. It does not mean provider review, permissions, account eligibility, or publishing access have been approved. Those are verified through the actual OAuth consent and provider API flow.
