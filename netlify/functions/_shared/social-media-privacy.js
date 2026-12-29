"use strict";

// Wave 5.3: visibility rules and path compatibility for aivanta-social media.
// Pure functions, no I/O, no secrets. Used by netlify/functions/social-media-url.js
// and by scripts/test-wave5-3-social-media-privacy.js. social.js keeps an inline copy
// of socialMediaPathFromValue (browsers cannot require this file); the test asserts
// both behave the same.

const BUCKET = "aivanta-social";
const SIGNED_URL_TTL_SECONDS = 300; // short-lived: 5 minutes
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Accepts a bare object path, "storage://aivanta-social/<path>", or a full Supabase Storage
// URL for this bucket in the public, sign, or authenticated form. Returns the decoded
// object path, or null when the value is not an aivanta-social reference.
function socialMediaPathFromValue(value) {
  if (typeof value !== "string") return null;
  let v = value.trim();
  if (!v) return null;
  const ref = "storage://" + BUCKET + "/";
  let path = null;
  if (v.startsWith(ref)) {
    path = v.slice(ref.length);
  } else if (/^https?:\/\//i.test(v)) {
    let url;
    try { url = new URL(v); } catch { return null; }
    const m = url.pathname.match(/^\/storage\/v1\/object\/(?:public|sign|authenticated)\/aivanta-social\/(.+)$/);
    if (!m) return null;
    path = m[1];
  } else if (v.includes("://")) {
    return null;
  } else {
    path = v.replace(/^\/+/, "");
  }
  try { path = decodeURIComponent(path); } catch { return null; }
  path = path.split("?")[0];
  if (!path || path.length > 1024) return null;
  if (path.includes("\\") || path.includes("\0")) return null;
  const parts = path.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
  return path;
}

function folderOf(path) {
  const i = path.indexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

// Media path of a post: media_path first, then a legacy media_url.
function postMediaPath(post) {
  if (!post) return null;
  return socialMediaPathFromValue(post.media_path) || socialMediaPathFromValue(post.media_url);
}

function postThumbnailPath(post) {
  if (!post) return null;
  return socialMediaPathFromValue(post.media_thumbnail_url);
}

// Same rule as the social_posts SELECT policy "public can read public published posts".
// viewerId: authenticated user id or null for anonymous. followsAuthor: viewer follows author.
function canViewSocialPost(post, viewerId, followsAuthor) {
  if (!post) return false;
  if (viewerId && post.author_id === viewerId) return true;
  if (post.status !== "published") return false;
  if (post.visibility === "public") return true;
  if (post.visibility === "followers") return Boolean(viewerId && followsAuthor);
  return false; // private ("Only me") and unknown values
}

// The object must sit in the author's folder, so a post cannot expose another user's object.
function pathBelongsToAuthor(path, post) {
  return Boolean(path && post && post.author_id && folderOf(path) === String(post.author_id));
}

// Decide whether viewer may receive a signed URL for post[kind].
// Returns { allowed, path, reason }.
function authorizeSocialMedia(post, kind, viewerId, followsAuthor) {
  if (!post) return { allowed: false, path: null, reason: "not_found" };
  const path = kind === "thumbnail" ? postThumbnailPath(post) : postMediaPath(post);
  if (!path) return { allowed: false, path: null, reason: "no_media" };
  if (!pathBelongsToAuthor(path, post)) return { allowed: false, path: null, reason: "foreign_path" };
  if (!canViewSocialPost(post, viewerId || null, Boolean(followsAuthor))) return { allowed: false, path: null, reason: "not_visible" };
  return { allowed: true, path, reason: "ok" };
}

module.exports = {
  BUCKET,
  SIGNED_URL_TTL_SECONDS,
  UUID,
  socialMediaPathFromValue,
  postMediaPath,
  postThumbnailPath,
  canViewSocialPost,
  pathBelongsToAuthor,
  authorizeSocialMedia
};
