# Social publishing provider setup

The Marketing OS queue supports eight destinations. A connected account is not proof that the provider has granted publishing access; verify each provider app, scope, and account before enabling customer publishing.

## Worker configuration

Required shared configuration:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `AIVANTA_TOKEN_ENCRYPTION_KEY` (base64-encoded 32-byte key)
- `AIVANTA_MEDIA_HOSTS` (comma-separated HTTPS hostnames used for media URLs; Supabase Storage host is also allowed when `SUPABASE_URL` is configured)

Provider configuration:
- Meta: existing `META_GRAPH_API_VERSION` (defaults to `v27.0`), Facebook Page access tokens and Instagram professional-account publishing permissions.
- TikTok: Content Posting API product, Direct Post enabled, approved `video.publish` scope, and a media host/domain verified in TikTok Developer Portal.
- LinkedIn: `LINKEDIN_API_VERSION` must be set to a currently supported six-digit `YYYYMM` version; app must have `w_member_social` access.
- X: X API app with user-context OAuth 2.0 `tweet.write` scope and an API access plan that permits creating posts.
- Threads: Threads API app with `threads_content_publish` scope.

## Supported formats in this stage

| Platform | Supported | Notes |
| --- | --- | --- |
| Instagram | Image and video/Reels | Public media URL required; video processing is polled before publishing. |
| Facebook Pages | Text, image, video | Uses the Page access token saved by Meta OAuth. |
| Threads | Text, image, video | Creates a container, then publishes it. |
| TikTok | Video Direct Post | Requires explicit `platform_variants.tiktok.tiktok_privacy_level` selected from creator privacy options. |
| LinkedIn | Text | Media upload is not included in this stage. |
| X | Text | Media upload is not included in this stage. |
| YouTube | Video | Existing resumable upload path; defaults to private unless the approved platform variant selects another visibility. |
| Telegram | Text, image, video | Existing Bot API path. |

## Safety and delivery behavior

- Queue claiming still requires the post's approval status to be `approved` or `not_required`.
- TikTok's Direct Post audit status can restrict direct posts to private visibility until TikTok approves the app.
- Media URLs must be public HTTPS URLs on an allowlisted host. TikTok additionally requires the URL domain to be verified with TikTok.
- LinkedIn API version is intentionally explicit because LinkedIn versions are time-bound.
- A provider 5xx response, timeout, or unknown outcome is marked `review_required`; the worker does not blindly retry a potentially successful publication.
- A successful API response is recorded as delivery confirmation, not audience reach or engagement analytics.

## Rollout checklist

1. Configure the provider app products, redirect URLs, scopes, and reviews.
2. Set the environment variables above in Netlify.
3. Connect a test account for each provider and verify it in AIVANTA.
4. Publish one approved test post per supported format, initially using private/restricted visibility where available.
5. Confirm the provider post ID/permalink and reconcile any `review_required` item before retrying.
6. Only then enable the provider for customer workspaces.
