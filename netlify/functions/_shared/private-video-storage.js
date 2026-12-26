"use strict";

const BUCKET = "aivanta-videos";
const MAX_VIDEO_BYTES = 64 * 1024 * 1024;

function config() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Private video storage is not configured.");
  }
  const base = process.env.SUPABASE_URL.replace(/\/+$/, "");
  const parsed = new URL(base);
  if (parsed.protocol !== "https:") throw new Error("Private video storage requires HTTPS.");
  return { base, key: process.env.SUPABASE_SERVICE_ROLE_KEY, origin: parsed.origin };
}

function safeStoragePath(value) {
  const path = String(value || "").replace(/^\/+/, "");
  if (!path || path.length > 1024 || path.includes("\\") || path.includes("?") || path.includes("#") ||
      path.split("/").some(part => !part || part === "." || part === "..")) {
    throw Object.assign(new Error("Invalid video storage path."), { status: 400 });
  }
  return path;
}

function encodedPath(path) {
  return safeStoragePath(path).split("/").map(encodeURIComponent).join("/");
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const source = Array.from(items || []);
  const results = new Array(source.length);
  const workerCount = Math.max(1, Math.min(source.length || 1, Math.floor(Number(concurrency) || 1)));
  let nextIndex = 0;
  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= source.length) return;
      results[index] = await mapper(source[index], index);
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

function storageError(response, fallback) {
  return new Error(fallback + " (HTTP " + response.status + ").");
}

async function deleteVideoObject(storagePath) {
  const { base, key } = config();
  const path = safeStoragePath(storagePath);
  const response = await fetch(base + "/storage/v1/object/" + BUCKET, {
    method: "DELETE",
    redirect: "error",
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ prefixes: [path] }),
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok && response.status !== 404) {
    throw storageError(response, "Storage delete failed");
  }
}

async function deleteVideoForJob(job) {
  if (job?.storage_path) {
    await deleteVideoObject(job.storage_path);
    return true;
  }
  const raw = String(job?.video_url || "");
  if (!raw) return false;
  const { origin } = config();
  const rawPathMatch = raw.match(/^https:\/\/[^/?#]+([^?#]*)/i);
  const rawPath = rawPathMatch?.[1] || "";
  const prefix = "/storage/v1/object/public/" + BUCKET + "/";
  if (!rawPath.startsWith(prefix)) {
    throw Object.assign(new Error("The legacy video URL is not a trusted AIVANTA storage URL."), { status: 400 });
  }
  const encoded = rawPath.slice(prefix.length);
  if (/%2f|%5c/i.test(encoded)) {
    throw Object.assign(new Error("The legacy video URL contains an invalid storage path."), { status: 400 });
  }
  let path;
  try {
    path = encoded.split("/").map(segment => decodeURIComponent(segment)).join("/");
  } catch {
    throw Object.assign(new Error("The legacy video URL contains an invalid storage path."), { status: 400 });
  }
  const segments = path.split("/");
  if (segments.some(segment => !segment || segment === "." || segment === ".." || segment.includes("\\"))) {
    throw Object.assign(new Error("The legacy video URL contains an invalid storage path."), { status: 400 });
  }
  let source;
  try { source = new URL(raw); }
  catch { throw Object.assign(new Error("The legacy video URL is invalid."), { status: 400 }); }
  if (source.protocol !== "https:" || source.origin !== origin ||
      source.username || source.password || source.hash) {
    throw Object.assign(new Error("The legacy video URL is not a trusted AIVANTA storage URL."), { status: 400 });
  }
  await deleteVideoObject(path);
  return true;
}

async function createSignedVideoUrl(storagePath, expiresIn = 300) {
  const { base, key, origin } = config();
  const path = encodedPath(storagePath);
  const response = await fetch(base + "/storage/v1/object/sign/" + BUCKET + "/" + path, {
    method: "POST",
    redirect: "error",
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: Math.max(60, Math.min(900, Number(expiresIn) || 300)) }),
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !(data.signedURL || data.signedUrl)) {
    throw storageError(response, "Could not create a temporary video URL");
  }
  const raw = data.signedURL || data.signedUrl;
  let url;
  if (/^https:\/\//i.test(raw)) url = new URL(raw);
  else if (raw.startsWith("/storage/v1/")) url = new URL(raw, origin);
  else if (raw.startsWith("/")) url = new URL("/storage/v1" + raw, origin);
  else url = new URL("/storage/v1/" + raw, origin);
  if (url.protocol !== "https:" || url.origin !== origin) {
    throw new Error("Storage returned an untrusted signed video URL.");
  }
  return url.toString();
}

async function downloadVideoObject(storagePath, maxBytes = MAX_VIDEO_BYTES) {
  const { base, key } = config();
  const path = encodedPath(storagePath);
  const response = await fetch(base + "/storage/v1/object/" + BUCKET + "/" + path, {
    headers: { apikey: key, Authorization: "Bearer " + key },
    redirect: "error",
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw storageError(response, "Could not download MP4 from private storage");
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) throw Object.assign(new Error("MP4 exceeds the upload size limit."), { status: 413 });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > maxBytes) {
    throw Object.assign(new Error("MP4 is empty or exceeds the upload size limit."), { status: 413 });
  }
  return bytes;
}

async function downloadVideoForJob(job, maxBytes = MAX_VIDEO_BYTES) {
  if (job?.storage_path) return downloadVideoObject(job.storage_path, maxBytes);
  // Backward compatibility for legacy rows that predate storage_path.
  const { base, key, origin } = config();
  let source;
  try { source = new URL(String(job?.video_url || "")); }
  catch { throw Object.assign(new Error("Rendered video storage path is missing."), { status: 404 }); }
  if (source.protocol !== "https:" || source.origin !== origin ||
      !source.pathname.includes("/storage/v1/object/public/" + BUCKET + "/")) {
    throw Object.assign(new Error("The legacy video URL is not a trusted AIVANTA storage URL."), { status: 400 });
  }
  const response = await fetch(source, {
    headers: { apikey: key, Authorization: "Bearer " + key },
    redirect: "error",
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw storageError(response, "Could not download legacy MP4 from storage");
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > maxBytes) throw Object.assign(new Error("MP4 exceeds the upload size limit."), { status: 413 });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > maxBytes) throw Object.assign(new Error("MP4 is empty or exceeds the upload size limit."), { status: 413 });
  return bytes;
}

module.exports = { BUCKET, MAX_VIDEO_BYTES, safeStoragePath, mapWithConcurrency, createSignedVideoUrl, deleteVideoObject, deleteVideoForJob, downloadVideoObject, downloadVideoForJob };
