"use strict";
// User-upload registration used by Create workflow and AIVANTA AI.
// Objects remain in the private bucket and require the existing asset approval.
const crypto = require("node:crypto");
const { rest, audit } = require("./aivanta");
const { BUCKET, signedAssetUrl } = require("./creative-media");
const USER_UPLOAD_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/mp4": "mp4" };
const USER_UPLOAD_MAX_BYTES = 100 * 1024 * 1024;

function uploadError(message, status = 400) { return Object.assign(new Error(message), { status }); }
function storageAuthHeaders() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return { apikey: key, Authorization: "Bearer " + key };
}
function validateUploadDeclaration(body) {
  const mime = typeof body.mime_type === "string" ? body.mime_type.trim().toLowerCase() : "";
  if (!Object.prototype.hasOwnProperty.call(USER_UPLOAD_TYPES, mime)) throw uploadError("Upload a PNG, JPG, WebP image or MP4 video.");
  const size = body.size_bytes;
  if (!Number.isSafeInteger(size) || size <= 0) throw uploadError("Media file must be between 1 byte and 100 MB.");
  if (size > USER_UPLOAD_MAX_BYTES) throw uploadError("Media file must be between 1 byte and 100 MB.", 413);
  return { mime, size, ext: USER_UPLOAD_TYPES[mime] };
}
async function requirePrivateUploadBucket() {
  const r = await fetch(process.env.SUPABASE_URL + "/storage/v1/bucket/" + BUCKET, { headers: storageAuthHeaders() });
  const bucket = await r.json().catch(() => null);
  if (!r.ok || !bucket || bucket.public !== false) throw uploadError("Private media storage is unavailable.", 503);
}
async function prepareUserMediaUpload(clientId, body) {
  const { mime, size, ext } = validateUploadDeclaration(body);
  await requirePrivateUploadBucket();
  return { bucket: BUCKET, storage_path: clientId + "/uploads/" + crypto.randomUUID() + "." + ext, mime_type: mime, size_bytes: size };
}
function uploadContentMatches(buffer, mime) {
  if (buffer.length < 12) return false;
  if (mime === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === "image/jpeg") return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === "image/webp") return buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP";
  if (mime === "video/mp4") return buffer.toString("latin1", 4, 8) === "ftyp";
  return false;
}
async function registerUserMediaUpload(clientId, userId, body) {
  const { mime } = validateUploadDeclaration(body);
  const path = typeof body.storage_path === "string" ? body.storage_path : "";
  const segments = path.split("/");
  if (segments[0] !== clientId) throw uploadError("Upload path does not belong to this client.", 403);
  if (segments.length !== 3 || segments[1] !== "uploads" || segments.some(part => !/^[A-Za-z0-9._-]+$/.test(part)) || segments[2].includes("..")) throw uploadError("Invalid upload path.");
  const ext = path.split(".").pop().toLowerCase();
  if (ext !== USER_UPLOAD_TYPES[mime]) throw uploadError("File extension does not match its media type.");
  await requirePrivateUploadBucket();

  const encoded = segments.map(encodeURIComponent).join("/");
  const objectUrl = process.env.SUPABASE_URL + "/storage/v1/object/" + BUCKET + "/" + encoded;
  const check = await fetch(objectUrl, { method: "HEAD", headers: storageAuthHeaders() });
  if (!check.ok) throw uploadError("Uploaded file was not found in private storage. Please retry.");
  const size = Number(check.headers.get("content-length") || 0);
  const storedMime = String(check.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const existing = await rest("brand_assets?client_id=eq." + encodeURIComponent(clientId) +
    "&storage_path=eq." + encodeURIComponent(path) +
    "&select=id,client_id,title,status,storage_path,asset_type,metadata&limit=1");

  async function rejectStored(message, status) {
    if (!existing?.length) {
      await fetch(process.env.SUPABASE_URL + "/storage/v1/object/" + BUCKET, {
        method: "DELETE",
        headers: { ...storageAuthHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: [path] })
      }).catch(() => {});
    }
    throw uploadError(message, status);
  }
  if (!Number.isSafeInteger(size) || size <= 0) await rejectStored("Media file must be between 1 byte and 100 MB.", 400);
  if (size > USER_UPLOAD_MAX_BYTES) await rejectStored("Media file must be between 1 byte and 100 MB.", 413);
  if (storedMime !== mime) await rejectStored("Stored file type does not match its declared media type.", 400);

  const sample = await fetch(objectUrl, { method: "GET", headers: { ...storageAuthHeaders(), Range: "bytes=0-15" } });
  if (!sample.ok || !sample.body) throw uploadError("Could not verify the uploaded file. Please retry.");
  const reader = sample.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (length < 16) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = Buffer.from(value);
      chunks.push(part);
      length += part.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!uploadContentMatches(Buffer.concat(chunks).subarray(0, 16), mime)) {
    await rejectStored("Uploaded file content does not match its declared media type.", 400);
  }

  if (existing?.length) {
    const asset = existing[0];
    if (asset.metadata?.mime_type !== mime || asset.metadata?.size_bytes !== size) {
      throw uploadError("This upload is already registered with different media details.", 409);
    }
    return { asset, message: "Media uploaded privately and added to Creative Assets. Approve it before attaching it to a post." };
  }
  const kind = mime.startsWith("video/") ? "video" : "image";
  const title = String(body.title ?? "").trim().slice(0, 160) || "Uploaded media";
  const rows = await rest("brand_assets", {
    method: "POST",
    body: JSON.stringify({
      client_id: clientId,
      asset_type: kind === "image" ? "social_template" : "other",
      title,
      status: "review",
      prompt: "User-uploaded media. Review usage rights and content before approval.",
      provider: "user_upload",
      storage_path: path,
      created_by: userId,
      metadata: { media_type: mime, mime_type: mime, size_bytes: size, review_required: true, source: "user_upload" }
    })
  });
  const asset = rows?.[0];
  if (!asset) throw new Error("Media uploaded but its asset record could not be created. Contact support before retrying.");
  await audit(userId, "creative.media.uploaded", "brand_asset", asset.id, { client_id: clientId, size_bytes: size, mime_type: mime });
  return {
    asset: { ...asset, preview_url: await signedAssetUrl(path, 3600).catch(() => null) },
    message: "Media uploaded privately and added to Creative Assets. Approve it before attaching it to a post."
  };
}

module.exports = { prepareUserMediaUpload, registerUserMediaUpload };
