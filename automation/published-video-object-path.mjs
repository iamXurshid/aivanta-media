const BUCKET = "aivanta-videos";
const STORAGE_PREFIX = "/storage/v1/object/public/" + BUCKET + "/";

function validateObjectPath(value) {
  const path = String(value || "");
  const segments = path.split("/");
  if (!path.startsWith("articles/") || !path.endsWith(".mp4") ||
      segments.some(segment => !segment || segment === "." || segment === ".." || segment.includes("\\\\") || /[%\\u0000-\\u001f\\u007f]/.test(segment))) {
    throw new Error("Video object path is outside the expected articles MP4 location.");
  }
  return path;
}

export function getPublishedVideoObjectPath(job, supabaseUrl) {
  if (job?.storage_path) return validateObjectPath(job.storage_path);
  const raw = String(job?.video_url || "");
  if (!raw) return null;

  const rawPathMatch = raw.match(/^https:\\/\\/[^/?#]+([^?#]*)/i);
  const rawPath = rawPathMatch?.[1] || "";
  if (!rawPath.startsWith(STORAGE_PREFIX)) {
    throw new Error("Legacy video URL does not use the expected public storage path.");
  }
  const encodedPath = rawPath.slice(STORAGE_PREFIX.length);
  if (/%2f|%5c/i.test(encodedPath)) {
    throw new Error("Legacy video URL contains an encoded path separator.");
  }

  let source;
  try { source = new URL(raw); }
  catch { throw new Error("Legacy video URL is invalid."); }
  let expectedOrigin;
  try { expectedOrigin = new URL(supabaseUrl).origin; }
  catch { throw new Error("Configured Supabase URL is invalid."); }
  if (source.protocol !== "https:" || source.origin !== expectedOrigin ||
      source.username || source.password || source.hash) {
    throw new Error("Legacy video URL is not from the configured Supabase project.");
  }

  let decoded;
  try { decoded = encodedPath.split("/").map(segment => decodeURIComponent(segment)).join("/"); }
  catch { throw new Error("Legacy video URL contains malformed encoding."); }
  return validateObjectPath(decoded);
}
