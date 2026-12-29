const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

// Wave 5.3: visibility-checked, short-lived signed URLs for aivanta-social media.
//
// Safe default: social.js does NOT call this endpoint unless
// window.AIVANTA_SOCIAL_MEDIA_SERVER_SIGNING === true. The existing client-side
// createSignedUrl flow stays the default and keeps working with both the current
// public bucket (Staging) and a private bucket (Production), because Storage
// evaluates storage.objects SELECT policies for signed URL creation either way.
//
// This endpoint uses the service role to sign, so it enforces post visibility itself
// (Everyone / Followers / Only me, plus follower relationship) with the same rule as
// the social_posts SELECT policy. It never returns a public URL.
// Anonymous callers are allowed only for published Everyone posts.

const { json, rest, envReady } = require("./_shared/aivanta");
const {
  BUCKET,
  SIGNED_URL_TTL_SECONDS,
  UUID,
  authorizeSocialMedia
} = require("./_shared/social-media-privacy");

const NO_STORE = { "Cache-Control": "no-store" };

function reply(status, body) {
  const r = json(status, body);
  return { ...r, headers: { ...r.headers, ...NO_STORE } };
}

async function optionalViewer(event) {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  if (!token) return { viewerId: null };
  const base = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const response = await fetch(base + "/auth/v1/user", {
    headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, Authorization: "Bearer " + token }
  });
  if (!response.ok) return { error: reply(401, { error: "Your session is invalid or expired." }) };
  const user = await response.json();
  return { viewerId: user && typeof user.id === "string" ? user.id : null };
}

async function signPath(path, ttl) {
  const base = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(base + "/storage/v1/object/sign/" + BUCKET + "/" + encoded, {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: ttl })
  });
  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  const signed = data && (data.signedURL || data.signedUrl);
  if (typeof signed !== "string" || !signed) return null;
  // Storage returns a relative path such as /object/sign/<bucket>/<path>?token=...
  if (/^https?:\/\//i.test(signed)) return signed;
  return base + "/storage/v1" + (signed.startsWith("/") ? signed : "/" + signed);
}

async function handler(event) {
  if (event.httpMethod === "OPTIONS") return reply(204, {});
  if (event.httpMethod !== "GET" && event.httpMethod !== "POST") return reply(405, { error: "Method not allowed." });
  if (!envReady()) return reply(503, { error: "Server database configuration is missing." });

  let input = event.queryStringParameters || {};
  if (event.httpMethod === "POST") {
    try { input = JSON.parse(event.body || "{}"); } catch { return reply(400, { error: "Invalid JSON." }); }
  }
  const postId = String(input.post_id || "");
  const kind = input.kind === "thumbnail" ? "thumbnail" : "media";
  if (!UUID.test(postId)) return reply(400, { error: "A valid post_id is required." });

  const viewer = await optionalViewer(event);
  if (viewer.error) return viewer.error;
  const viewerId = viewer.viewerId;

  try {
    const rows = await rest("social_posts?id=eq." + encodeURIComponent(postId) +
      "&select=id,author_id,status,visibility,media_path,media_url,media_thumbnail_url&limit=1");
    const post = rows && rows[0];
    // Same 404 for missing and not-visible posts, so the endpoint does not reveal private posts.
    if (!post) return reply(404, { error: "Media not found." });

    let follows = false;
    if (viewerId && viewerId !== post.author_id && post.visibility === "followers") {
      const f = await rest("social_follows?follower_id=eq." + encodeURIComponent(viewerId) +
        "&following_id=eq." + encodeURIComponent(post.author_id) + "&select=follower_id&limit=1");
      follows = Boolean(f && f.length);
    }

    const decision = authorizeSocialMedia(post, kind, viewerId, follows);
    if (!decision.allowed) {
      if (decision.reason === "no_media") return reply(404, { error: "Media not found." });
      return reply(404, { error: "Media not found." });
    }

    const url = await signPath(decision.path, SIGNED_URL_TTL_SECONDS);
    if (!url) return reply(404, { error: "Media not found." });
    return reply(200, { url, expires_in: SIGNED_URL_TTL_SECONDS, kind });
  } catch (error) {
    return reply(500, { error: "Media could not be loaded." });
  }
}

exports.handler = withRuntimeGuard(handler);
exports._handler = handler;
