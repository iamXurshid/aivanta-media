const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const crypto = require("node:crypto");
const { json, rest, authenticate, audit } = require("./_shared/aivanta");
const { BUCKET, signedAssetUrl } = require("./_shared/creative-media");
const { verifyUserMediaUpload } = require("./_shared/creative-upload");

const WRITE_ROLES = new Set(["owner", "admin", "editor"]);
const ALLOWED_MIME = {
  "image/png": { ext: "png", type: "image", assetType: "social_image" },
  "image/jpeg": { ext: "jpg", type: "image", assetType: "social_image" },
  "image/webp": { ext: "webp", type: "image", assetType: "social_image" },
  "video/mp4": { ext: "mp4", type: "video", assetType: "social_video" }
};
// Netlify buffered function requests are capped at 6 MB; Base64 adds ~30% overhead.
// Keep the raw file below 4 MB so JSON + Base64 stays safely under the platform limit.
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
// Live brand_assets constraints (read 2026-12-21): asset_type allows only
// logo, logo_variant, brandbook, social_template, banner, product_image, ad_creative, font, other;
// status allows only brief, queued, generating, review, approved, rejected, failed, archived.
// Social media is stored as asset_type "other"; image/video stays in metadata.media_type
// and metadata.social_asset_type ("social_image" | "social_video").
const STORED_ASSET_TYPE = "other";
const SOCIAL_MEDIA_SOURCES = new Set(["social_media_manager", "social_ai_crud"]);
const ALLOWED_STATUS = new Set(["approved", "archived"]);

function isSocialMediaAsset(row) {
  return Boolean(row && row.metadata && SOCIAL_MEDIA_SOURCES.has(row.metadata.source));
}

function isVisibleMediaLibraryAsset(row) {
  const meta = row?.metadata && typeof row.metadata === "object" ? row.metadata : {};
  const mime = String(meta.mime_type || row?.mime_type || "").toLowerCase();
  // Social Manager URL assets may not have a storage_path; keep them visible.
  // Generic Media Library uploads must have a stored file and a supported MIME type.
  return isSocialMediaAsset(row) || Boolean(
    row?.storage_path && ["image/png", "image/jpeg", "image/webp", "video/mp4"].includes(mime)
  );
}

function clean(value, max = 500) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
}

function refersToAsset(item, assetId) {
  return Boolean(item && (item.asset_id === assetId || item.social_asset_id === assetId));
}

// Checks the file bytes against the declared MIME type, so a renamed or mislabeled file is rejected.
function contentMatchesMime(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  if (mimeType === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mimeType === "image/jpeg") return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimeType === "image/webp") return buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP";
  if (mimeType === "video/mp4") return buffer.toString("latin1", 4, 8) === "ftyp";
  return false;
}

// Strict allowlist for stored social media deletes. Upload writes exactly
// "<client_id>/social-media/<uuid>.<ext>", so anything else is unsafe or ambiguous:
// percent-encoding (%2e, %252e, %2f), dot segments, extra folders, backslashes.
// Such a path is rejected and nothing is deleted.
function isStrictSocialStoragePath(clientId, path) {
  const value = String(path || "");
  // Small files are stored by the server in social-media/, larger ones by the browser in uploads/.
  const prefix = ["/social-media/", "/uploads/"].map(folder => String(clientId) + folder).find(p => value.startsWith(p));
  if (!prefix) return false;
  const name = value.slice(prefix.length);
  return /^[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9]+)?$/.test(name);
}

function safeSocialStoragePath(clientId, path) {
  return safeStoragePath(clientId, path) && String(path).startsWith(String(clientId) + "/social-media/");
}

function safeStoragePath(clientId, path) {
  const value = String(path || "");
  if (!value || value.includes("..") || value.startsWith("/") || /[\\\u0000-\u001f?#]/.test(value)) return false;
  return value.startsWith(String(clientId) + "/");
}

function validateHttpsUrl(raw) {
  const text = clean(raw, 2000);
  if (!text) return null;
  let parsed;
  try { parsed = new URL(text); } catch { return { error: "Media URL must be a valid https:// URL." }; }
  if (parsed.protocol !== "https:") return { error: "Media URL must use https://." };
  return { value: parsed.toString() };
}

async function getClientAccess(clientId, userId, write = false) {
  if (!clientId) return null;
  const rows = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) +
    "&select=id,workspace_id,name,status,approval_required&limit=1");
  const client = rows?.[0];
  if (!client || client.status !== "active") return null;
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  const role = members?.[0]?.role;
  if (!role || (write && !WRITE_ROLES.has(role))) return null;
  return { ...client, role };
}

async function getConnectedAccount(clientId, accountId) {
  if (!accountId) return null;
  const rows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) +
    "&client_id=eq." + encodeURIComponent(clientId) +
    "&select=id,client_id,platform,account_name,status&limit=1");
  return rows?.[0] || null;
}

async function uploadToStorage(storagePath, buffer, mimeType) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw Object.assign(new Error("Media storage is temporarily unavailable. Please try again later."), { status: 503 });
  const encoded = storagePath.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(base + "/storage/v1/object/" + BUCKET + "/" + encoded, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": mimeType,
      "x-upsert": "true"
    },
    body: buffer,
    signal: AbortSignal.timeout(25000)
  });
  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw Object.assign(new Error("Storage upload failed: " + clean(errText, 160)), { status: 502 });
  }
}

async function deleteFromStorage(storagePath) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key || !storagePath) return false;
  const encoded = storagePath.split("/").map(encodeURIComponent).join("/");
  try {
    const response = await fetch(base + "/storage/v1/object/" + BUCKET + "/" + encoded, {
      method: "DELETE",
      headers: { apikey: key, Authorization: "Bearer " + key },
      signal: AbortSignal.timeout(25000)
    });
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}

async function attachAssetToDraft(clientId, postId, asset, mediaType, mimeType) {
  const rows = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) +
    "&client_id=eq." + encodeURIComponent(clientId) +
    "&select=id,media,status,approval_status&limit=1");
  const draft = rows?.[0];
  if (!draft || draft.status !== "draft" || draft.approval_status !== "pending") {
    throw Object.assign(new Error("Editable pending draft not found for this client."), { status: 404 });
  }
  const existing = Array.isArray(draft.media) ? draft.media : [];
  // Stored uploads are resolved by the publish worker through their brand_assets id.
  // Linked media has no stored file, so it is attached as a plain URL item: an asset_id
  // would make the worker treat it as a Creative Studio file and fail ("no stored media file").
  // social_asset_id keeps detach/delete able to find the link.
  const nextRef = asset.storage_path
    ? { source: "creative_studio", asset_id: asset.id, type: mediaType, mime_type: mimeType, title: asset.title || null }
    : { source: "social_media_url", social_asset_id: asset.id, type: mediaType, mime_type: mimeType, url: asset.public_url, title: asset.title || null };
  const filtered = existing.filter(item => !refersToAsset(item, asset.id));
  const nextMedia = [...filtered, nextRef].slice(0, 10);
  const updatedRows = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) + "&client_id=eq." + encodeURIComponent(clientId) + "&status=eq.draft&approval_status=eq.pending", {
    method: "PATCH",
    body: JSON.stringify({ media: nextMedia, updated_at: new Date().toISOString() }),
    prefer: "return=representation"
  });
  if (!Array.isArray(updatedRows) || updatedRows.length !== 1) {
    throw Object.assign(new Error("Draft changed before media could be attached. Reload and try again."), { status: 409 });
  }
  return nextMedia;
}

async function detachAssetFromDraft(clientId, postId, assetId) {
  const rows = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) +
    "&client_id=eq." + encodeURIComponent(clientId) +
    "&select=id,media,status,approval_status&limit=1");
  const draft = rows?.[0];
  if (!draft || draft.status !== "draft" || draft.approval_status !== "pending") {
    throw Object.assign(new Error("Editable pending draft not found for this client."), { status: 404 });
  }
  const existing = Array.isArray(draft.media) ? draft.media : [];
  const nextMedia = existing.filter(item => !refersToAsset(item, assetId));
  const updatedRows = await rest("marketing_posts?id=eq." + encodeURIComponent(postId) + "&client_id=eq." + encodeURIComponent(clientId) + "&status=eq.draft&approval_status=eq.pending", {
    method: "PATCH",
    body: JSON.stringify({ media: nextMedia, updated_at: new Date().toISOString() }),
    prefer: "return=representation"
  });
  if (!Array.isArray(updatedRows) || updatedRows.length !== 1) {
    throw Object.assign(new Error("Draft changed before media could be detached. Reload and try again."), { status: 409 });
  }
  return nextMedia;
}

function safeAsset(row, previewUrl = null) {
  const meta = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
  return {
    id: row.id,
    client_id: row.client_id,
    asset_type: row.asset_type,
    title: row.title,
    status: row.status,
    storage_path: row.storage_path || null,
    public_url: row.public_url || null,
    preview_url: previewUrl || row.public_url || null,
    social_account_id: meta.social_account_id || null,
    platform: meta.platform || null,
    media_type: meta.media_type || (String(meta.mime_type || row.mime_type || "").startsWith("video/") ? "video" : "image"),
    mime_type: meta.mime_type || row.mime_type || null,
    alt_text: meta.alt_text || null,
    caption: meta.caption || null,
    managed_by_social_manager: isSocialMediaAsset(row),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (!["GET", "POST", "PATCH", "DELETE"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });

  const auth = await authenticate(event);
  if (auth.error) return auth.error;
  const user = auth.user;

  try {
    if (event.httpMethod === "GET") {
      const params = event.queryStringParameters || {};
      const clientId = clean(params.client_id, 80);
      const accountId = clean(params.social_account_id, 80);
      const client = await getClientAccess(clientId, user.id, false);
      if (!client) return json(404, { error: "Client not found or access denied." });

      const rows = await rest("brand_assets?client_id=eq." + encodeURIComponent(clientId) +
        "&select=id,client_id,asset_type,title,status,storage_path,public_url,metadata,created_at,updated_at&order=created_at.desc&limit=60");
      const filtered = (rows || []).filter(isVisibleMediaLibraryAsset).filter(row => {
        if (!accountId) return true;
        return row.metadata?.social_account_id === accountId;
      });
      const assets = await Promise.all(filtered.map(async row => {
        let previewUrl = null;
        if (row.storage_path && safeStoragePath(clientId, row.storage_path)) {
          previewUrl = await signedAssetUrl(row.storage_path, 3600).catch(() => null);
        }
        return safeAsset(row, previewUrl);
      }));
      return json(200, { ok: true, client_id: clientId, social_account_id: accountId || null, media: assets });
    }

    let body;
    try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Request body must be valid JSON." }); }
    const clientId = clean(body.client_id, 80);
    const client = await getClientAccess(clientId, user.id, true);
    if (!client) return json(404, { error: "Client not found or write access denied." });

    if (event.httpMethod === "POST" && body.action !== "update_media") {
      const title = clean(body.title, 160);
      if (!title) return json(400, { error: "Media title is required." });

      const accountId = clean(body.social_account_id, 80);
      let account = null;
      if (accountId) {
        account = await getConnectedAccount(clientId, accountId);
        if (!account) return json(404, { error: "Connected social account not found for this client." });
      }

      const mimeType = clean(body.mime_type || "", 100).toLowerCase();
      const base64Input = typeof body.file_base64 === "string" ? body.file_base64.trim() : "";
      const urlInput = body.media_url || body.public_url;

      let storagePath = null;
      let publicUrl = null;
      let mediaType = "image";
      let assetType = "social_image";
      let resolvedMime = mimeType;

      if (body.storage_path) {
        const stored = await verifyUserMediaUpload(clientId, body);
        if (stored.existing) return json(409, { error: "This upload is already registered with different media details." });
        storagePath = stored.path;
        resolvedMime = stored.mime;
        mediaType = ALLOWED_MIME[stored.mime].type;
        assetType = ALLOWED_MIME[stored.mime].assetType;
      } else if (base64Input) {
        const mimeInfo = ALLOWED_MIME[mimeType];
        if (!mimeInfo) return json(400, { error: "Supported upload MIME types are image/png, image/jpeg, image/webp, and video/mp4." });
        const stripped = base64Input.replace(/^data:[^;]+;base64,/i, "");
        const buffer = Buffer.from(stripped, "base64");
        if (!buffer.length || buffer.length > MAX_UPLOAD_BYTES) {
          return json(400, { error: "Uploaded file must be non-empty and no larger than 4 MB for this upload method." });
        }
        if (!contentMatchesMime(buffer, mimeType)) {
          return json(400, { error: "Uploaded file content does not match the declared type (" + mimeType + ")." });
        }
        storagePath = clientId + "/social-media/" + crypto.randomUUID() + "." + mimeInfo.ext;
        await uploadToStorage(storagePath, buffer, mimeType);
        mediaType = mimeInfo.type;
        assetType = mimeInfo.assetType;
      } else if (urlInput) {
        const checked = validateHttpsUrl(urlInput);
        if (checked.error) return json(400, { error: checked.error });
        publicUrl = checked.value;
        mediaType = body.media_type === "video" || mimeType === "video/mp4" ? "video" : "image";
        assetType = mediaType === "video" ? "social_video" : "social_image";
        resolvedMime = mimeType || (mediaType === "video" ? "video/mp4" : "image/jpeg");
      } else {
        return json(400, { error: "Choose a file or paste a link that starts with https://." });
      }

      const now = new Date().toISOString();
      const metadata = {
        source: "social_media_manager",
        social_asset_type: assetType,
        social_account_id: account ? account.id : null,
        platform: account ? account.platform : (clean(body.platform, 40) || null),
        media_type: mediaType,
        mime_type: resolvedMime,
        alt_text: clean(body.alt_text, 400) || null,
        caption: clean(body.caption, 2000) || null
      };

      const rows = await rest("brand_assets", {
        method: "POST",
        body: JSON.stringify({
          client_id: clientId,
          asset_type: STORED_ASSET_TYPE,
          title,
          status: "approved",
          storage_path: storagePath,
          public_url: publicUrl,
          provider: "user_upload",
          metadata,
          created_by: user.id,
          created_at: now,
          updated_at: now
        })
      });
      const asset = rows?.[0];
      if (!asset) {
        if (storagePath) await deleteFromStorage(storagePath);
        throw new Error("Media asset could not be saved.");
      }
      const postId = clean(body.post_id, 80);
      if (asset && postId) {
        await attachAssetToDraft(clientId, postId, asset, mediaType, resolvedMime);
      }
      const previewUrl = asset?.storage_path ? await signedAssetUrl(asset.storage_path, 3600).catch(() => null) : publicUrl;
      await audit(user.id, "marketing.social_media.created", "brand_asset", asset?.id, {
        client_id: clientId,
        social_account_id: account?.id || null,
        post_id: postId || null,
        media_type: mediaType
      });
      return json(201, {
        ok: true,
        media: asset ? safeAsset(asset, previewUrl) : null,
        attached_post_id: postId || null,
        message: postId ? "Media saved and attached to draft." : "Media saved for this client."
      });
    }

    if (event.httpMethod === "PATCH" || (event.httpMethod === "POST" && body.action === "update_media")) {
      const assetId = clean(body.id || body.asset_id, 80);
      if (!assetId) return json(400, { error: "Media asset id is required." });
      const rows = await rest("brand_assets?id=eq." + encodeURIComponent(assetId) +
        "&client_id=eq." + encodeURIComponent(clientId) +
        "&select=id,client_id,asset_type,title,status,storage_path,public_url,metadata,created_at,updated_at&limit=1");
      const existing = rows?.[0];
      if (!existing || !isSocialMediaAsset(existing)) return json(404, { error: "Media asset not found for this client." });

      const patch = {};
      const nextMeta = { ...(existing.metadata && typeof existing.metadata === "object" ? existing.metadata : {}) };
      const updatedFields = [];

      if (Object.prototype.hasOwnProperty.call(body, "title")) {
        const title = clean(body.title, 160);
        if (!title) return json(400, { error: "Media title cannot be empty." });
        patch.title = title;
        updatedFields.push("title");
      }
      if (Object.prototype.hasOwnProperty.call(body, "status")) {
        const st = clean(body.status, 40);
        if (!ALLOWED_STATUS.has(st)) return json(400, { error: "status must be approved or archived." });
        patch.status = st;
        updatedFields.push("status");
      }
      if (Object.prototype.hasOwnProperty.call(body, "alt_text")) {
        nextMeta.alt_text = clean(body.alt_text, 400) || null;
        updatedFields.push("alt_text");
      }
      if (Object.prototype.hasOwnProperty.call(body, "caption")) {
        nextMeta.caption = clean(body.caption, 2000) || null;
        updatedFields.push("caption");
      }
      if (Object.prototype.hasOwnProperty.call(body, "social_account_id")) {
        const nextAccId = clean(body.social_account_id, 80);
        if (!nextAccId) {
          nextMeta.social_account_id = null;
          nextMeta.platform = null;
        } else {
          const acc = await getConnectedAccount(clientId, nextAccId);
          if (!acc) return json(404, { error: "Connected social account not found for this client." });
          nextMeta.social_account_id = acc.id;
          nextMeta.platform = acc.platform;
        }
        updatedFields.push("social_account_id");
      }

      const attachPostId = clean(body.attach_post_id, 80);
      const detachPostId = clean(body.detach_post_id, 80);
      if (!updatedFields.length && !attachPostId && !detachPostId) {
        return json(400, { error: "Provide at least one media field to update or a draft to attach/detach." });
      }

      let updated = existing;
      if (updatedFields.length) {
        patch.metadata = nextMeta;
        patch.updated_at = new Date().toISOString();
        const patchedRows = await rest("brand_assets?id=eq." + encodeURIComponent(assetId) + "&client_id=eq." + encodeURIComponent(clientId), {
          method: "PATCH",
          body: JSON.stringify(patch),
          prefer: "return=representation"
        });
        updated = patchedRows?.[0];
        if (!updated) return json(409, { error: "Media asset changed before the update was applied. Reload and try again." });
      }

      if (attachPostId) {
        const mediaType = nextMeta.media_type || (String(nextMeta.mime_type || "").startsWith("video/") ? "video" : "image");
        await attachAssetToDraft(clientId, attachPostId, updated, mediaType, nextMeta.mime_type || null);
      }
      if (detachPostId) {
        await detachAssetFromDraft(clientId, detachPostId, assetId);
      }

      const previewUrl = updated.storage_path ? await signedAssetUrl(updated.storage_path, 3600).catch(() => null) : updated.public_url;
      await audit(user.id, "marketing.social_media.updated", "brand_asset", assetId, {
        client_id: clientId,
        updated_fields: updatedFields,
        attach_post_id: attachPostId || null,
        detach_post_id: detachPostId || null
      });
      return json(200, {
        ok: true,
        media: safeAsset(updated, previewUrl),
        updated_fields: updatedFields,
        message: "Media asset updated."
      });
    }

    if (event.httpMethod === "DELETE") {
      const assetId = clean(body.id || body.asset_id, 80);
      if (!assetId) return json(400, { error: "Media asset id is required." });
      const rows = await rest("brand_assets?id=eq." + encodeURIComponent(assetId) +
        "&client_id=eq." + encodeURIComponent(clientId) +
        "&select=id,client_id,storage_path,metadata&limit=1");
      const existing = rows?.[0];
      if (!existing || !isSocialMediaAsset(existing)) return json(404, { error: "Media asset not found for this client." });

      // Only delete files inside this client's social-media folder, same rule as the AI delete.
      if (existing.storage_path && !isStrictSocialStoragePath(clientId, existing.storage_path)) {
        return json(409, { error: "Stored file path is not a recognized social media file. Nothing was deleted.", code: "UNSAFE_STORAGE_PATH" });
      }
      const drafts = await rest("marketing_posts?client_id=eq." + encodeURIComponent(clientId) +
        "&status=eq.draft&approval_status=eq.pending&select=id,media&limit=100").catch(() => []);
      for (const draft of drafts || []) {
        if (Array.isArray(draft.media) && draft.media.some(item => refersToAsset(item, assetId))) {
          const nextMedia = draft.media.filter(item => !refersToAsset(item, assetId));
          const detached = await rest("marketing_posts?id=eq." + encodeURIComponent(draft.id) + "&client_id=eq." + encodeURIComponent(clientId) + "&status=eq.draft&approval_status=eq.pending", {
            method: "PATCH",
            body: JSON.stringify({ media: nextMedia, updated_at: new Date().toISOString() }),
            prefer: "return=representation"
          });
          if (!Array.isArray(detached) || detached.length !== 1) {
            return json(409, { error: "A linked draft changed before the media could be removed. Refresh and try again." });
          }
        }
      }

      const deleted = await rest("brand_assets?id=eq." + encodeURIComponent(assetId) + "&client_id=eq." + encodeURIComponent(clientId), {
        method: "DELETE",
        prefer: "return=representation"
      });
      if (!Array.isArray(deleted) || deleted.length !== 1) {
        return json(409, { error: "Media asset changed before deletion. Nothing was reported as deleted." });
      }
      let storageCleanupPending = false;
      if (existing.storage_path) {
        storageCleanupPending = !(await deleteFromStorage(existing.storage_path));
      }
      await audit(user.id, "marketing.social_media.deleted", "brand_asset", assetId, { client_id: clientId, storage_cleanup_pending: storageCleanupPending });
      return json(200, { ok: true, deleted: true, asset_id: assetId, storage_cleanup_pending: storageCleanupPending, message: "Media asset deleted." });
    }

    return json(400, { error: "Unsupported action." });
  } catch (error) {
    console.error("Social media manager failed:", error.message);
    const status = error.status && error.status < 500 ? error.status : 500;
    return json(status, { error: status < 500 ? clean(error.message, 220) : "Could not manage media assets." });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
