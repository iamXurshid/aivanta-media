"use strict";
// Content Operations Center 2.0 — Media Library API
// Private Supabase Storage bucket: aivanta-creative-assets
// Enforces workspace membership, role-based writes (owner/admin/editor), MIME allowlist, size limits, and signed URLs.
const aivanta = require("./_shared/aivanta");
const { verifyStoredFile } = require("./_shared/stored-file");

const BUCKET = "aivanta-creative-assets";
const ALLOWED_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "video/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav"
]);

// Uploads by an owner or admin are ready to use; an editor's upload waits for review.
const APPROVER_ROLES = new Set(["owner", "admin"]);

const SIZE_LIMITS = {
  image: 20 * 1024 * 1024,   // 20 MB
  audio: 50 * 1024 * 1024,   // 50 MB
  video: 250 * 1024 * 1024   // 250 MB
};

const VALID_ASSET_TYPES = new Set([
  "logo", "logo_variant", "brandbook", "social_template",
  "banner", "product_image", "ad_creative", "font", "other"
]);

function clean(v, max = 300) {
  return String(v ?? "").trim().slice(0, max);
}

function isUuid(v) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ""));
}

function mimeCategory(mime) {
  const m = String(mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "other";
}

function validateUploadInput(clientId, body) {
  const storagePath = clean(body.storage_path, 500);
  if (!storagePath || storagePath.includes("..") || storagePath.startsWith("/") || !storagePath.startsWith(clientId + "/")) {
    return { error: "Invalid storage_path: asset must be stored under the active client folder." };
  }
  const mime = clean(body.mime_type, 100).toLowerCase();
  if (!ALLOWED_MIMES.has(mime)) {
    return { error: "Unsupported file type. Allowed: PNG, JPEG, WEBP, MP4, MP3, WAV." };
  }
  const cat = mimeCategory(mime);
  const size = Number(body.file_size_bytes || 0);
  if (!Number.isFinite(size) || size < 0) {
    return { error: "Invalid file_size_bytes." };
  }
  const maxBytes = SIZE_LIMITS[cat] || SIZE_LIMITS.image;
  if (size > maxBytes) {
    return { error: `File exceeds maximum allowed size for ${cat} (${Math.round(maxBytes / (1024 * 1024))} MB).` };
  }
  const title = clean(body.title, 180) || storagePath.split("/").pop() || "Uploaded media";
  const assetType = VALID_ASSET_TYPES.has(body.asset_type) ? body.asset_type : (cat === "image" ? "product_image" : "other");
  const width = body.width != null ? Math.round(Number(body.width)) : null;
  const height = body.height != null ? Math.round(Number(body.height)) : null;
  const duration = body.duration_seconds != null ? Number(body.duration_seconds) : null;
  if (width !== null && (!Number.isFinite(width) || width <= 0)) return { error: "Invalid width." };
  if (height !== null && (!Number.isFinite(height) || height <= 0)) return { error: "Invalid height." };
  if (duration !== null && (!Number.isFinite(duration) || duration < 0)) return { error: "Invalid duration_seconds." };
  return {
    ok: true,
    storagePath,
    mime,
    cat,
    size: Math.round(size),
    title,
    assetType,
    width,
    height,
    duration
  };
}

function classifyMediaKind(asset) {
  const meta = asset.metadata && typeof asset.metadata === "object" ? asset.metadata : {};
  const mime = String(asset.mime_type || meta.mime_type || "").toLowerCase();
  const provider = String(asset.provider || "").toLowerCase();
  const type = String(asset.asset_type || "").toLowerCase();
  const isAi = provider && !["user_upload", "upload", "manual", "local"].includes(provider);
  if (mime.startsWith("audio/") || meta.media_kind === "audio") return "audio";
  if (meta.is_thumbnail || meta.media_kind === "thumbnail") return "thumbnail";
  if (["logo", "logo_variant", "brandbook", "font"].includes(type)) return "brand_asset";
  if (mime.startsWith("video/") || meta.media_kind === "video" || meta.video_plan) {
    return isAi ? "ai_video" : "user_video";
  }
  if (mime.startsWith("image/") || asset.storage_path) {
    return isAi ? "ai_image" : "user_image";
  }
  return "brand_asset";
}

function normalizeTags(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of input) {
    const t = clean(raw, 40).toLowerCase().replace(/^#+/, "");
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
      if (out.length >= 20) break;
    }
  }
  return out;
}

function createHandler(deps = {}) {
  const {
    authenticate = aivanta.authenticate,
    rest = aivanta.rest,
    json = aivanta.json,
    audit = aivanta.audit,
    fetchImpl = global.fetch,
    supabaseUrl = process.env.SUPABASE_URL,
    serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  } = deps;

  async function getClient(clientId, userId, write = false) {
    if (!isUuid(clientId)) return null;
    const clients = await rest(`workspace_clients?id=eq.${encodeURIComponent(clientId)}&select=id,workspace_id,name,timezone&limit=1`);
    const client = clients?.[0];
    if (!client) return null;
    const members = await rest(`workspace_members?workspace_id=eq.${encodeURIComponent(client.workspace_id)}&user_id=eq.${encodeURIComponent(userId)}&select=role&limit=1`);
    const role = members?.[0]?.role;
    if (!role) return null;
    if (write && !["owner", "admin", "editor"].includes(role)) return null;
    return { ...client, role };
  }

  // Paths that Storage reported as "not found": the record exists, the file does not.
  const missingPaths = new Set();
  async function signStoragePath(storagePath, download = false) {
    if (!storagePath || !supabaseUrl || !serviceKey) return null;
    const encoded = storagePath.split("/").map(encodeURIComponent).join("/");
    const base = supabaseUrl.replace(/\/+$/, "");
    const res = await fetchImpl(`${base}/storage/v1/object/sign/${BUCKET}/${encoded}`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ expiresIn: 3600, ...(download ? { download: true } : {}) })
    });
    if (!res.ok) {
      const reason = await res.text?.().catch(() => "") || "";
      if (res.status === 404 || /not.?found/i.test(reason)) missingPaths.add(storagePath);
      console.error("Media preview could not be signed:", res.status, String(reason).slice(0, 120));
      return null;
    }
    missingPaths.delete(storagePath);
    const data = await res.json().catch(() => ({}));
    const url = data?.signedURL || data?.signedUrl;
    return url ? (url.startsWith("http") ? url : `${base}/storage/v1${url}`) : null;
  }

  // Perf: sign many previews with one Storage request (POST /object/sign/{bucket}
  // with { paths }) instead of one request per asset. Falls back to per-path
  // signing if the batch endpoint is unavailable or returns an unexpected shape.
  async function signStoragePaths(paths) {
    const out = new Map();
    const clean = [...new Set((paths || []).filter(Boolean))];
    if (!clean.length || !supabaseUrl || !serviceKey) return out;
    const base = supabaseUrl.replace(/\/+$/, "");
    try {
      const res = await fetchImpl(`${base}/storage/v1/object/sign/${BUCKET}`, {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ expiresIn: 3600, paths: clean })
      });
      const data = res.ok ? await res.json().catch(() => null) : null;
      if (Array.isArray(data)) {
        for (const row of data) {
          const signed = row?.signedURL || row?.signedUrl;
          if (!row?.path || row?.error || !signed) continue;
          out.set(row.path, signed.startsWith("http") ? signed : `${base}/storage/v1${signed}`);
        }
        // Some Storage deployments return a partial (or empty) batch response
        // without failing the request. Fall back for paths that were not signed.
        if (out.size === clean.length) return out;
      }
    } catch {
      // fall through to per-path signing
    }
    const missing = clean.filter(p => !out.has(p));
    await Promise.all(missing.map(async p => {
      const url = await signStoragePath(p, false).catch(() => null);
      if (url) out.set(p, url);
    }));
    return out;
  }

  async function removeStoragePaths(paths) {
    const cleanPaths = paths.filter(Boolean);
    if (!cleanPaths.length || !supabaseUrl || !serviceKey) return;
    const base = supabaseUrl.replace(/\/+$/, "");
    await fetchImpl(`${base}/storage/v1/object/${BUCKET}`, {
      method: "DELETE",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ prefixes: cleanPaths })
    }).catch(() => null);
  }

  async function listAssetsWithFallback(clientId) {
    const fullSelect = "id,client_id,asset_type,title,status,prompt,storage_path,provider,metadata,folder_id,tags,is_favorite,last_used_at,file_size_bytes,mime_type,width,height,duration_seconds,created_at,updated_at";
    try {
      return await rest(`brand_assets?client_id=eq.${encodeURIComponent(clientId)}&select=${fullSelect}&order=created_at.desc&limit=500`);
    } catch (err) {
      // Backward-compatible fallback if 20270101000100 migration is not yet applied
      const fallbackSelect = "id,client_id,asset_type,title,status,prompt,storage_path,provider,metadata,created_at,updated_at";
      const rows = await rest(`brand_assets?client_id=eq.${encodeURIComponent(clientId)}&select=${fallbackSelect}&order=created_at.desc&limit=500`);
      return (rows || []).map(r => {
        const m = r.metadata || {};
        return {
          ...r,
          folder_id: m.folder_id || null,
          tags: Array.isArray(m.tags) ? m.tags : [],
          is_favorite: Boolean(m.is_favorite),
          last_used_at: m.last_used_at || null,
          file_size_bytes: m.file_size_bytes ?? null,
          mime_type: m.mime_type || null,
          width: m.width ?? null,
          height: m.height ?? null,
          duration_seconds: m.duration_seconds ?? null
        };
      });
    }
  }

  async function listFoldersSafe(clientId) {
    try {
      return (await rest(`media_folders?client_id=eq.${encodeURIComponent(clientId)}&select=id,client_id,parent_id,name,created_at,updated_at&order=name.asc&limit=200`)) || [];
    } catch {
      return [];
    }
  }

  return async function handler(event) {
    if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
    if (!["GET", "POST"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });

    try {
      const auth = await authenticate(event);
      if (auth.error) return auth.error;
      const user = auth.user;

      if (event.httpMethod === "GET") {
        const q = event.queryStringParameters || {};
        const clientId = clean(q.client_id, 64);
        if (!clientId) return json(400, { error: "client_id is required." });
        const client = await getClient(clientId, user.id, false);
        if (!client) return json(403, { error: "Workspace access denied." });

        const [rawAssets, folders] = await Promise.all([
          listAssetsWithFallback(clientId),
          listFoldersSafe(clientId)
        ]);

        let items = (rawAssets || []).map(a => {
          const meta = a.metadata && typeof a.metadata === "object" ? a.metadata : {};
          return {
            ...a,
            media_kind: classifyMediaKind(a),
            tags: Array.isArray(a.tags) ? a.tags : (Array.isArray(meta.tags) ? meta.tags : []),
            is_favorite: Boolean(a.is_favorite ?? meta.is_favorite),
            file_size_bytes: a.file_size_bytes ?? meta.file_size_bytes ?? null,
            mime_type: a.mime_type || meta.mime_type || null,
            width: a.width ?? meta.width ?? null,
            height: a.height ?? meta.height ?? null,
            duration_seconds: a.duration_seconds ?? meta.duration_seconds ?? null,
            last_used_at: a.last_used_at || meta.last_used_at || null
          };
        });

        // Server-side filters
        const search = clean(q.q, 120).toLowerCase();
        const typeFilter = clean(q.type, 40).toLowerCase();
        const folderId = clean(q.folder_id, 64);
        const tagFilter = clean(q.tag, 40).toLowerCase();
        const favOnly = q.favorite === "true" || q.favorite === "1";
        const recentOnly = q.recent === "true" || q.recent === "1";
        const dateFrom = clean(q.date_from, 30);
        const dateTo = clean(q.date_to, 30);

        if (search) {
          items = items.filter(a =>
            String(a.title || "").toLowerCase().includes(search) ||
            String(a.prompt || "").toLowerCase().includes(search) ||
            (a.tags || []).some(t => t.includes(search))
          );
        }
        if (typeFilter && typeFilter !== "all") {
          items = items.filter(a => a.media_kind === typeFilter || (typeFilter === "used_media" && Boolean(a.last_used_at)));
        }
        if (folderId) {
          items = folderId === "unfiled"
            ? items.filter(a => !a.folder_id)
            : items.filter(a => a.folder_id === folderId);
        }
        if (tagFilter) {
          items = items.filter(a => (a.tags || []).includes(tagFilter));
        }
        if (favOnly) items = items.filter(a => a.is_favorite);
        if (recentOnly) {
          items = items.filter(a => a.last_used_at).sort((a, b) => String(b.last_used_at).localeCompare(String(a.last_used_at)));
        }
        if (dateFrom) items = items.filter(a => String(a.created_at || "").slice(0, 10) >= dateFrom);
        if (dateTo) items = items.filter(a => String(a.created_at || "").slice(0, 10) <= dateTo);

        // Sign URLs for top 60 previewable assets
        const signIds = new Set(items.filter(a => a.storage_path).slice(0, 60).map(a => a.id));
        const signedMap = await signStoragePaths(items.filter(a => a.storage_path && signIds.has(a.id)).map(a => a.storage_path));
        const enriched = items.map(a => ({
          ...a,
          preview_url: a.storage_path && signIds.has(a.id) ? (signedMap.get(a.storage_path) || null) : null,
          file_missing: Boolean(a.storage_path && signIds.has(a.id) && !signedMap.get(a.storage_path) && missingPaths.has(a.storage_path))
        }));

        const totalBytes = (rawAssets || []).reduce((acc, a) => acc + (Number(a.file_size_bytes || a.metadata?.file_size_bytes || 0) || 0), 0);
        return json(200, {
          assets: enriched,
          folders,
          summary: {
            total_assets: (rawAssets || []).length,
            filtered_count: enriched.length,
            total_bytes: totalBytes
          }
        });
      }

      // POST actions (write permission required)
      let body;
      try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Invalid JSON body." }); }
      const clientId = clean(body.client_id, 64);
      const action = clean(body.action, 50);
      if (!clientId || !action) return json(400, { error: "client_id and action are required." });

      const client = await getClient(clientId, user.id, true);
      if (!client) return json(403, { error: "Editor access to this workspace is required." });

      if (action === "register_upload") {
        const v = validateUploadInput(clientId, body);
        if (v.error) return json(400, { error: v.error });
        const folderId = isUuid(body.folder_id) ? body.folder_id : null;
        if (folderId) {
          const f = await rest(`media_folders?id=eq.${encodeURIComponent(folderId)}&client_id=eq.${encodeURIComponent(clientId)}&select=id&limit=1`);
          if (!f?.length) return json(404, { error: "Folder not found in this workspace." });
        }
        if (!supabaseUrl || !serviceKey) return json(503, { error: "Media storage is unavailable." });
        const stored = await verifyStoredFile({
          fetchImpl, supabaseUrl, serviceKey, bucket: BUCKET, path: v.storagePath, mime: v.mime,
          maxBytes: SIZE_LIMITS[v.cat] || SIZE_LIMITS.image
        });
        if (stored.error) return json(stored.status, { error: stored.error });
        const tags = normalizeTags(body.tags);
        const meta = {
          mime_type: v.mime,
          file_size_bytes: stored.size,
          width: v.width,
          height: v.height,
          duration_seconds: v.duration,
          media_kind: v.cat,
          tags,
          folder_id: folderId,
          is_favorite: Boolean(body.is_favorite)
        };
        const payload = {
          client_id: clientId,
          asset_type: v.assetType,
          title: v.title,
          status: APPROVER_ROLES.has(client.role) ? "approved" : "review",
          prompt: "",
          storage_path: v.storagePath,
          provider: "user_upload",
          metadata: meta,
          folder_id: folderId,
          tags,
          is_favorite: Boolean(body.is_favorite),
          file_size_bytes: stored.size,
          mime_type: v.mime,
          width: v.width,
          height: v.height,
          duration_seconds: v.duration,
          created_by: user.id
        };
        const inserted = await rest("brand_assets", { method: "POST", body: JSON.stringify(payload) });
        const asset = inserted?.[0];
        await audit(user.id, "media_library.register_upload", "brand_assets", asset?.id, { client_id: clientId, mime: v.mime, bytes: stored.size });
        const preview_url = asset?.storage_path ? await signStoragePath(asset.storage_path).catch(() => null) : null;
        return json(201, { asset: { ...asset, media_kind: classifyMediaKind(asset || payload), preview_url } });
      }

      if (action === "rename") {
        const assetId = clean(body.asset_id, 64);
        const title = clean(body.title, 180);
        if (!isUuid(assetId) || !title) return json(400, { error: "Valid asset_id and title are required." });
        const updated = await rest(
          `brand_assets?id=eq.${encodeURIComponent(assetId)}&client_id=eq.${encodeURIComponent(clientId)}`,
          { method: "PATCH", body: JSON.stringify({ title, updated_at: new Date().toISOString() }) }
        );
        if (!updated?.length) return json(404, { error: "Asset not found in this workspace." });
        return json(200, { asset: updated[0] });
      }

      if (action === "update_meta") {
        const assetId = clean(body.asset_id, 64);
        if (!isUuid(assetId)) return json(400, { error: "Valid asset_id is required." });
        const patch = { updated_at: new Date().toISOString() };
        if (body.folder_id !== undefined) {
          if (body.folder_id === null || body.folder_id === "") {
            patch.folder_id = null;
          } else if (isUuid(body.folder_id)) {
            const f = await rest(`media_folders?id=eq.${encodeURIComponent(body.folder_id)}&client_id=eq.${encodeURIComponent(clientId)}&select=id&limit=1`);
            if (!f?.length) return json(404, { error: "Folder not found in this workspace." });
            patch.folder_id = body.folder_id;
          } else {
            return json(400, { error: "Invalid folder_id." });
          }
        }
        if (body.tags !== undefined) patch.tags = normalizeTags(body.tags);
        if (body.is_favorite !== undefined) patch.is_favorite = Boolean(body.is_favorite);
        if (body.mark_used) patch.last_used_at = new Date().toISOString();

        const updated = await rest(
          `brand_assets?id=eq.${encodeURIComponent(assetId)}&client_id=eq.${encodeURIComponent(clientId)}`,
          { method: "PATCH", body: JSON.stringify(patch) }
        );
        if (!updated?.length) return json(404, { error: "Asset not found in this workspace." });
        return json(200, { asset: updated[0] });
      }

      if (action === "duplicate") {
        const assetId = clean(body.asset_id, 64);
        if (!isUuid(assetId)) return json(400, { error: "Valid asset_id is required." });
        const rows = await rest(`brand_assets?id=eq.${encodeURIComponent(assetId)}&client_id=eq.${encodeURIComponent(clientId)}&limit=1`);
        const src = rows?.[0];
        if (!src) return json(404, { error: "Asset not found in this workspace." });
        const copyPayload = {
          client_id: clientId,
          asset_type: src.asset_type,
          title: clean(`${src.title} (Copy)`, 180),
          status: src.status || "approved",
          prompt: src.prompt || "",
          storage_path: src.storage_path || null,
          provider: src.provider || "user_upload",
          metadata: { ...(src.metadata || {}), duplicated_from: src.id },
          folder_id: src.folder_id || null,
          tags: Array.isArray(src.tags) ? src.tags : [],
          is_favorite: false,
          file_size_bytes: src.file_size_bytes ?? null,
          mime_type: src.mime_type || null,
          width: src.width ?? null,
          height: src.height ?? null,
          duration_seconds: src.duration_seconds ?? null,
          created_by: user.id
        };
        const inserted = await rest("brand_assets", { method: "POST", body: JSON.stringify(copyPayload) });
        return json(201, { asset: inserted?.[0] });
      }

      if (action === "delete" || action === "bulk_delete") {
        const ids = action === "delete"
          ? [clean(body.asset_id, 64)].filter(isUuid)
          : (Array.isArray(body.asset_ids) ? body.asset_ids.map(x => clean(x, 64)).filter(isUuid).slice(0, 100) : []);
        if (!ids.length) return json(400, { error: "At least one valid asset id is required." });

        const filter = ids.map(encodeURIComponent).join(",");
        const existing = await rest(`brand_assets?id=in.(${filter})&client_id=eq.${encodeURIComponent(clientId)}&select=id,storage_path`);
        const ownedIds = (existing || []).map(r => r.id);
        if (!ownedIds.length) return json(404, { error: "No matching assets found in this workspace." });

        const ownedFilter = ownedIds.map(encodeURIComponent).join(",");
        await rest(`brand_assets?id=in.(${ownedFilter})&client_id=eq.${encodeURIComponent(clientId)}`, { method: "DELETE" });

        // Remove unreferenced storage objects safely
        const paths = [...new Set((existing || []).map(r => r.storage_path).filter(p => p && p.startsWith(clientId + "/")))];
        if (paths.length) {
          const remaining = await rest(`brand_assets?client_id=eq.${encodeURIComponent(clientId)}&select=storage_path`);
          const stillUsed = new Set((remaining || []).map(r => r.storage_path).filter(Boolean));
          const toDelete = paths.filter(p => !stillUsed.has(p));
          if (toDelete.length) await removeStoragePaths(toDelete);
        }
        await audit(user.id, `media_library.${action}`, "brand_assets", ownedIds[0], { client_id: clientId, count: ownedIds.length });
        return json(200, { deleted_ids: ownedIds, deleted_count: ownedIds.length });
      }

      if (action === "bulk_download") {
        const ids = Array.isArray(body.asset_ids) ? body.asset_ids.map(x => clean(x, 64)).filter(isUuid).slice(0, 50) : [];
        if (!ids.length) return json(400, { error: "Select at least one asset to download." });
        const filter = ids.map(encodeURIComponent).join(",");
        const rows = await rest(`brand_assets?id=in.(${filter})&client_id=eq.${encodeURIComponent(clientId)}&select=id,title,storage_path,mime_type`);
        const downloads = [];
        for (const r of rows || []) {
          if (!r.storage_path) continue;
          const url = await signStoragePath(r.storage_path, true).catch(() => null);
          if (url) downloads.push({ id: r.id, title: r.title, mime_type: r.mime_type, url });
        }
        return json(200, { downloads });
      }

      if (action === "create_folder") {
        const name = clean(body.name, 120);
        if (!name) return json(400, { error: "Folder name is required." });
        const parentId = isUuid(body.parent_id) ? body.parent_id : null;
        const inserted = await rest("media_folders", {
          method: "POST",
          body: JSON.stringify({ client_id: clientId, parent_id: parentId, name, created_by: user.id })
        });
        return json(201, { folder: inserted?.[0] });
      }

      if (action === "rename_folder") {
        const folderId = clean(body.folder_id, 64);
        const name = clean(body.name, 120);
        if (!isUuid(folderId) || !name) return json(400, { error: "Valid folder_id and name are required." });
        const updated = await rest(
          `media_folders?id=eq.${encodeURIComponent(folderId)}&client_id=eq.${encodeURIComponent(clientId)}`,
          { method: "PATCH", body: JSON.stringify({ name, updated_at: new Date().toISOString() }) }
        );
        if (!updated?.length) return json(404, { error: "Folder not found." });
        return json(200, { folder: updated[0] });
      }

      if (action === "delete_folder") {
        const folderId = clean(body.folder_id, 64);
        if (!isUuid(folderId)) return json(400, { error: "Valid folder_id is required." });
        await rest(`media_folders?id=eq.${encodeURIComponent(folderId)}&client_id=eq.${encodeURIComponent(clientId)}`, { method: "DELETE" });
        return json(200, { deleted_folder_id: folderId });
      }

      return json(400, { error: `Unsupported action: ${action}` });
    } catch (err) {
      console.error("media-library error:", err.message);
      return json(err.status || 500, { error: err.message || "Media Library request failed." });
    }
  };
}

const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
exports.handler = withRuntimeGuard(createHandler());
exports._internals = { createHandler, validateUploadInput, classifyMediaKind, normalizeTags, ALLOWED_MIMES, SIZE_LIMITS };
