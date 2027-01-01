"use strict";

// Phase 4 storage hardening: shared checks for private Storage access.
//
// Server functions sign private objects with the service role, which bypasses
// Storage RLS. Before signing, the object path must therefore be proven to be a
// plain relative path inside the requesting client's own folder, and the URL
// returned by Storage must point back at the same project, bucket and object.

const PREVIEW_TTL_SECONDS = 60 * 60;          // browser previews
const PUBLISH_TTL_SECONDS = 6 * 60 * 60;      // social platforms fetch media at delivery time
const MIN_TTL_SECONDS = 60;
const MAX_PATH_LENGTH = 1024;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// Caps a signed URL lifetime. Invalid, zero or negative values fall back to the
// default; values above the maximum are reduced to the maximum.
function clampSignedUrlTtl(value, maxSeconds = PREVIEW_TTL_SECONDS, fallbackSeconds = PREVIEW_TTL_SECONDS) {
  const max = Math.max(MIN_TTL_SECONDS, Math.floor(Number(maxSeconds) || PREVIEW_TTL_SECONDS));
  const fallback = Math.min(max, Math.max(MIN_TTL_SECONDS, Math.floor(Number(fallbackSeconds) || PREVIEW_TTL_SECONDS)));
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(MIN_TTL_SECONDS, Math.min(max, Math.floor(n)));
}

// True only for a relative path of two or more plain segments, with no empty,
// "." or ".." segment, no percent-encoding, backslash, query, fragment or
// control character.
function isSafeObjectPath(path) {
  if (typeof path !== "string") return false;
  if (!path || path.length > MAX_PATH_LENGTH || path.startsWith("/")) return false;
  if (/[%\\?#\u0000-\u001f\u007f]/.test(path)) return false;
  const parts = path.split("/");
  if (parts.length < 2) return false;
  return parts.every(part => part !== "." && part !== ".." && SEGMENT.test(part));
}

// True when the path is safe and its first folder is exactly this client id.
// Creative Studio, Brand OS and social media uploads all write "<client_id>/...".
function isClientOwnedPath(clientId, path) {
  if (typeof clientId !== "string" || !SEGMENT.test(clientId)) return false;
  if (!isSafeObjectPath(path)) return false;
  return path.split("/")[0] === clientId;
}

function encodeStoragePath(path) {
  if (!isSafeObjectPath(path)) {
    throw Object.assign(new Error("Invalid storage path."), { status: 400 });
  }
  return path.split("/").map(encodeURIComponent).join("/");
}

// Builds the absolute signed URL and verifies that it targets the configured
// Supabase origin and exactly this bucket/object under /object/sign/.
function resolveSignedStorageUrl(supabaseUrl, bucket, path, signed) {
  if (typeof signed !== "string" || !signed) throw new Error("Storage did not return a signed URL.");
  const base = new URL(String(supabaseUrl || ""));
  if (base.protocol !== "https:") throw new Error("Storage requires HTTPS.");
  let relative = signed;
  if (/^https:\/\//i.test(signed)) {
    const absolute = new URL(signed);
    if (absolute.origin !== base.origin) throw new Error("Storage returned an untrusted signed URL.");
    relative = absolute.pathname + absolute.search;
  }
  if (relative.startsWith("/storage/v1/")) {
    relative = relative.slice("/storage/v1".length);
  } else if (!relative.startsWith("/")) {
    relative = "/" + relative;
  }
  const expected = "/object/sign/" + bucket + "/" + encodeStoragePath(path);
  const pathname = relative.split("?")[0];
  if (pathname !== expected || !/[?&]token=/.test(relative)) {
    throw new Error("Storage returned an untrusted signed URL.");
  }
  return base.origin + "/storage/v1" + relative;
}

module.exports = {
  PREVIEW_TTL_SECONDS,
  PUBLISH_TTL_SECONDS,
  MIN_TTL_SECONDS,
  clampSignedUrlTtl,
  isSafeObjectPath,
  isClientOwnedPath,
  encodeStoragePath,
  resolveSignedStorageUrl
};
