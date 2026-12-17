# AIVANTA Social Platform — MVP Architecture

## Product
AIVANTA Social is a unified creator and community product inside the existing AIVANTA website. It supports one identity and a shared content model for text posts, photos, short vertical videos (Reels), long videos, and articles. The existing AI Newsroom remains an editorial publisher and can be integrated as a verified system creator in a later phase.

## Runtime
- Static responsive web app: `/social.html` with `social.css` and `social.js`.
- Supabase Auth for registration and sessions.
- Supabase Postgres with Row Level Security for profiles, posts, follows, likes, comments, bookmarks and notifications.
- Supabase Storage bucket `aivanta-social` for creator media.
- Existing Netlify hosting and existing Newsroom routes/functions remain in place.

## Data model
- `social_profiles`: public creator identity, unique username, display name, bio and avatar URL.
- `social_posts`: unified text/photo/reel/video/article content, audience visibility and publication state.
- `social_follows`: follower relationships.
- `social_likes`: unique user/post reactions.
- `social_comments`: comments and threaded replies.
- `social_bookmarks`: private saved posts.
- `social_notifications`: private notification inbox.

## Security model
- Browser uses only the existing Supabase publishable key; no service-role key is added to frontend code.
- RLS is enabled for every social table.
- Users can only write as their own auth user ID.
- Private bookmarks and notifications are owner-readable.
- Media upload paths are scoped to the authenticated user's UUID folder.
- Public media bucket has a 100 MB object limit and a MIME allowlist. Public reads are required for feed playback in this first web MVP.
- Public feed reads only published public posts; follower-only posts are visible to the author and their followers; private posts are visible only to the author.
- This first release is not a full video CDN/transcoding pipeline. Large-scale video delivery, adaptive streaming, content moderation queues, live streaming, DMs, creator analytics and recommendation ranking are later phases.

## Deployment
1. Review and apply `supabase/migrations/202612160004_social_creator_platform.sql` in the Supabase SQL Editor.
2. Ensure Supabase Auth email sign-up is enabled and configure the desired email confirmation policy.
3. Deploy the branch through the existing Netlify Git integration.
4. Open `/social.html`, create an account and test profile, post, media, likes, comments, follow and notifications.
5. Do not merge or apply production schema changes until the preview is reviewed.

## Important limitations
- Reels and long videos upload and play as original files. No transcoding, adaptive bitrate, captions, automated safety scanning or CDN optimization is included in this MVP.
- Email confirmation must complete before a user has an authenticated session if Supabase requires it.
- The first feed uses chronological ordering and basic following filters; it does not claim to be a trained recommendation algorithm.


## Creator Studio (Phase 2)
- The Social app includes a private Creator Studio view for the signed-in creator.
- The overview summarizes published post count, likes, comments, follower/following counts, content-type mix, and recent publishing history using existing RLS-protected tables.
- Views and reach are deliberately excluded until trustworthy view tracking is implemented; the UI states this limitation rather than presenting misleading numbers.
- No new database migration is required.


## Recommendation Engine v2
- First-party preference signals are stored in `social_recommendation_events`, scoped by RLS to the signed-in user.
- Events include meaningful views, video watch milestones, likes, comments, shares and saves; no precise location or cross-site tracking is collected.
- For You ranks a bounded recent candidate pool using followed creators, recent creator and format affinities, engagement, freshness, seen-post penalties and a light creator-diversity adjustment.
- If the event migration is not applied or signals cannot be read, the client falls back to engagement and recency ranking.
- This is an explainable rules-based recommender, not a trained machine-learning model. Signal weights can be tuned after observing real usage.


## Reels Studio (Phase 1)
- Media selection shows a local preview, filename, file size, MIME type, video dimensions, orientation and duration before publishing.
- Creators can scrub a video to a frame and save a JPEG cover image to the existing creator-scoped storage bucket.
- The optional `media_thumbnail_url` column stores the public cover URL; feed and Reels players use it as the video poster.
- Original video files remain unchanged. This phase does not transcode, compress, or generate adaptive streams.


## Creator Analytics v2
- Creator Studio uses the authenticated `get_creator_analytics(p_days)` database function to return aggregate analytics for the signed-in creator's published posts.
- The function exposes totals, daily meaningful views, and top posts without exposing individual viewer identities or raw event rows to creators.
- Impressions count recorded feed impressions; meaningful views count `view_3s` events; reach counts distinct signed-in accounts with a meaningful view; near-completions count `watch_95` events.
- The dashboard shows a 30-day activity chart, top posts, audience totals, content mix and publishing history.
- Apply `supabase/migrations/202612170005_creator_analytics_v2.sql` in Supabase SQL Editor before expecting audience metrics. Until then, publishing and community metrics remain available and the UI explains the missing migration.
- Metrics are first-party event-based signals, not estimates of external-platform reach. Anonymous viewers are not counted as unique accounts.
