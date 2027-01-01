"use strict";

// Creative Studio media referenced from Marketing OS posts.
//
// Creative Studio stores generated images, scene clips and rendered MP4s in the
// PRIVATE bucket "aivanta-creative-assets" and records them in public.brand_assets
// (client_id, status, storage_path, metadata). Social networks need a URL they can
// fetch, and signed links expire, so a post stores only a reference:
//   { source: "creative_studio", asset_id, type, mime_type, title }
// and the publish worker turns it into a fresh signed URL right before delivery.

const { rest } = require("./aivanta");
const { isSafeObjectPath, encodeStoragePath, clampSignedUrlTtl, resolveSignedStorageUrl, PUBLISH_TTL_SECONDS } = require("./storage-security");

const BUCKET = "aivanta-creative-assets";
const SIGNED_URL_TTL_SECONDS = 6 * 60 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function isCreativeMediaRef(item) {
  return Boolean(item && typeof item === "object" && (item.asset_id || item.source === "creative_studio"));
}

function assetMime(asset) {
  const meta = asset?.metadata && typeof asset.metadata === "object" ? asset.metadata : {};
  const explicit = String(meta.mime_type || "").toLowerCase();
  if (explicit) return explicit;
  const mediaType = String(meta.media_type || "").toLowerCase();
  if (mediaType.includes("/")) return mediaType;
  const path = String(asset?.storage_path || "").toLowerCase();
  if (path.endsWith(".mp4")) return "video/mp4";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  if (path.endsWith(".webp")) return "image/webp";
  return mediaType;
}

function publishableType(asset) {
  const mime = assetMime(asset);
  if (mime === "video/mp4") return "video";
  if (IMAGE_MIME.has(mime)) return "image";
  return null;
}

function safeStoragePath(clientId, path) {
  const value = String(path || "");
  if (!value || value.includes("..") || value.startsWith("/") || /[\\\u0000-\u001f?#]/.test(value)) return false;
  // Every Creative Studio upload is written under "<client_id>/...".
  return value.startsWith(String(clientId) + "/");
}

// Loads an asset only if it belongs to clientId, is approved, and holds a
// publishable image or MP4 in that client's private folder.
async function loadAttachableAsset(clientId, assetId, { notFoundStatus = 400 } = {}) {
  const id = String(assetId || "").trim().toLowerCase();
  if (!UUID.test(id)) throw fail("Creative Studio asset id is invalid.");
  if (!clientId) throw fail("client_id is required.");
  const rows = await rest("brand_assets?id=eq." + encodeURIComponent(id) +
    "&client_id=eq." + encodeURIComponent(clientId) +
    "&select=id,client_id,title,status,storage_path,asset_type,metadata&limit=1");
  const asset = rows?.[0];
  if (!asset || asset.client_id !== clientId) throw fail("Creative Studio asset was not found for this client.", notFoundStatus);
  if (asset.status !== "approved") throw fail("Only approved Creative Studio assets can be used in a post. Approve it in Creative Studio first.", 409);
  if (!safeStoragePath(clientId, asset.storage_path)) throw fail("This Creative Studio asset has no stored media file.", 409);
  const type = publishableType(asset);
  if (!type) throw fail("This Creative Studio asset is not a PNG, JPEG, WebP or MP4 file that can be published.", 409);
  return { asset, type, mime_type: assetMime(asset) };
}

function mediaReference(asset, type, mime) {
  return {
    source: "creative_studio",
    asset_id: asset.id,
    type,
    mime_type: mime || null,
    title: asset.title ? String(asset.title).slice(0, 160) : null
  };
}

// Normalizes the media array a composer sends. Items with asset_id are checked
// against the post's client and replaced by a canonical reference (any
// client-supplied url/storage_path on them is dropped). Items without asset_id
// are returned unchanged so the existing manual URL path keeps working.
async function normalizePostMedia(clientId, media) {
  const items = Array.isArray(media) ? media.slice(0, 10) : [];
  const out = [];
  for (const item of items) {
    if (!isCreativeMediaRef(item)) { out.push(item); continue; }
    const { asset, type, mime_type } = await loadAttachableAsset(clientId, item.asset_id);
    out.push(mediaReference(asset, type, mime_type));
  }
  return out;
}

// Phase 4 storage hardening: refuse unsafe paths, cap the lifetime at the
// 6-hour publish TTL, and verify the URL Storage returns.
async function signedAssetUrl(path, expiresIn = SIGNED_URL_TTL_SECONDS) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!isSafeObjectPath(path)) throw fail("Creative Studio media path is invalid.", 422);
  const encoded = encodeStoragePath(path);
  const ttl = clampSignedUrlTtl(expiresIn, PUBLISH_TTL_SECONDS, SIGNED_URL_TTL_SECONDS);
  let response;
  try {
    response = await fetch(base + "/storage/v1/object/sign/" + BUCKET + "/" + encoded, {
      method: "POST",
      redirect: "error",
      headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: ttl })
    });
  } catch {
    throw fail("Could not create a media link for the attached Creative Studio asset.", 422);
  }
  const payload = await response.json().catch(() => ({}));
  const signed = payload.signedURL || payload.signedUrl;
  if (!response.ok || !signed) throw fail("Could not create a media link for the attached Creative Studio asset.", 422);
  try {
    return resolveSignedStorageUrl(base, BUCKET, path, signed);
  } catch {
    throw fail("Creative Studio media link is not HTTPS.", 422);
  }
}

// Called by the publish worker before delivery. Re-checks ownership and approval
// at publish time, then swaps each reference for a fresh signed URL.
async function resolveCreativeMediaForPublish(clientId, media) {
  const items = Array.isArray(media) ? media : [];
  if (!items.some(isCreativeMediaRef)) return items;
  const out = [];
  for (const item of items) {
    if (!isCreativeMediaRef(item)) { out.push(item); continue; }
    let loaded;
    try {
      loaded = await loadAttachableAsset(clientId, item.asset_id, { notFoundStatus: 422 });
    } catch (error) {
      if (!error.status || error.status >= 500) throw fail("Could not verify the attached Creative Studio asset.", 422);
      throw fail("Attached Creative Studio media is unavailable: " + error.message, 422);
    }
    const url = await signedAssetUrl(loaded.asset.storage_path);
    out.push({ ...mediaReference(loaded.asset, loaded.type, loaded.mime_type), url });
  }
  return out;
}

module.exports = {
  BUCKET,
  isCreativeMediaRef,
  loadAttachableAsset,
  normalizePostMedia,
  resolveCreativeMediaForPublish,
  signedAssetUrl,
  publishableType
};
