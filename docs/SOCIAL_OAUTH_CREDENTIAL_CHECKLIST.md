# AIVANTA Social OAuth & External Credentials Checklist (AUD-04, AUD-06)

This checklist documents the external credentials and dashboard settings required in **Netlify Production** and **Supabase Production** to unblock external-provider features. Do **not** commit real secret values to git.

## 1. Supabase Auth Dashboard (AUD-01, AUD-02)
- **Site URL**: `https://aivanta-news.netlify.app`
- **Additional Redirect URLs**:
  - `https://aivanta-news.netlify.app/**`
  - `https://aivanta-news.netlify.app/reset-password.html`
  - `https://aivanta-news.netlify.app/marketing-studio.html`
  - `https://aivanta-news.netlify.app/marketing-connections.html`
  - `https://aivanta-news.netlify.app/social.html`

## 2. AI Generation Quota (AUD-04, AUD-05)
- **Provider**: Google Gemini API (`GEMINI_API_KEY`)
- **Action required**: Verify active billing and image-generation quota for `gemini-3.1-flash-image` (Creative Studio) and text/JSON quota for `gemini-3.5-flash-lite` / `GEMINI_MODEL` (Brand OS & Brand Strategy).

## 3. Social Platform OAuth Credentials (AUD-06)
Platforms with `app_configured: false` return HTTP 503 and remain explicitly disconnected until their developer app credentials are configured in Netlify production env vars:

| Platform | Status in Production | Required Netlify Env Vars | OAuth Callback URL |
|---|---|---|---|
| **YouTube** | App configured | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | `https://aivanta-news.netlify.app/.netlify/functions/social-oauth-callback` (or YouTube callback) |
| **Instagram / Facebook / Threads (Meta)** | Not configured (503) | `META_APP_ID`, `META_APP_SECRET` | `https://aivanta-news.netlify.app/.netlify/functions/meta-oauth-callback` |
| **TikTok** | Not configured (503) | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | `https://aivanta-news.netlify.app/.netlify/functions/social-oauth-callback` |
| **LinkedIn** | Not configured (503) | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | `https://aivanta-news.netlify.app/.netlify/functions/social-oauth-callback` |
| **X (Twitter)** | Not configured (503) | `X_CLIENT_ID`, `X_CLIENT_SECRET` | `https://aivanta-news.netlify.app/.netlify/functions/social-oauth-callback` |
| **Telegram** | Bot form available | Client bot token entered per workspace (stored server-side) | N/A (Bot API) |
