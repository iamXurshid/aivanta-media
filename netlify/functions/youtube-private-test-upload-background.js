const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { rest } = require("./_shared/aivanta");
const { verifyInternalTrigger, hasAnyTriggerHeader, acquireInFlightLock, releaseInFlightLock, authErrorResponse } = require("./_shared/internal-trigger-auth");
async function patchUpload(id, patch, filter = "") {
  return rest(`youtube_private_test_uploads?id=eq.${encodeURIComponent(id)}${filter}`, { method: "PATCH", body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }) });
}
async function accessToken() {
  const rows = await rest("video_platform_tokens?platform=eq.youtube&select=refresh_token&limit=1");
  const refresh = rows?.[0]?.refresh_token;
  if (!refresh || !process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) throw new Error("YouTube OAuth credentials are unavailable. Reconnect YouTube in Admin.");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.YOUTUBE_CLIENT_ID, client_secret: process.env.YOUTUBE_CLIENT_SECRET, refresh_token: refresh, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(20000)
  });
  const token = await response.json().catch(() => ({}));
  if (!response.ok || !token.access_token) throw new Error("Google could not refresh the YouTube connection. Reconnect YouTube in Admin.");
  await rest("video_platform_tokens?platform=eq.youtube", { method: "PATCH", body: JSON.stringify({ access_token: token.access_token, expires_at: new Date(Date.now() + (token.expires_in || 3600) * 1000).toISOString(), updated_at: new Date().toISOString() }) });
  return token.access_token;
}
exports.handler = async (event) => {
  if (!event || event.httpMethod !== "POST") return authErrorResponse(405, "Method not allowed.");
  if (!hasAnyTriggerHeader(event.headers)) return authErrorResponse(401, "Unauthorized.");
  let parsed;
  try { parsed = JSON.parse(event.body || "{}"); } catch { return authErrorResponse(400, "Invalid JSON."); }
  const id = String(parsed.upload_id || "");
  const auth = verifyInternalTrigger(event, id, { target: "youtube-private-test-upload-background" });
  if (!auth.ok) return authErrorResponse(auth.statusCode, auth.reason);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return authErrorResponse(400, "Invalid upload ID.");
  const lockKey = `youtube-private-test-upload-background:${id}`;
  if (!acquireInFlightLock(lockKey)) return authErrorResponse(409, "Upload invocation already in progress.");
  try {
    const claimed = await patchUpload(id, { status: "uploading", error_message: null }, "&status=eq.queued");
    if (!claimed?.length) return;
    const requests = await rest(`youtube_private_test_uploads?id=eq.${encodeURIComponent(id)}&select=video_job_id&limit=1`);
    if (!requests?.[0]) throw new Error("Upload request was not found.");
    const jobs = await rest(`video_jobs?id=eq.${encodeURIComponent(requests[0].video_job_id)}&status=eq.rendered&select=id,video_url,script,articles(title,excerpt)&limit=1`);
    const job = jobs?.[0];
    if (!job?.video_url) throw new Error("Rendered video is no longer available.");
    const source = new URL(job.video_url), supabase = new URL(process.env.SUPABASE_URL);
    if (source.protocol !== "https:" || source.hostname !== supabase.hostname || !source.pathname.includes("/storage/v1/object/")) throw new Error("Video URL is not a trusted AIVANTA Supabase Storage URL.");
    const file = await fetch(source, { signal: AbortSignal.timeout(60000) });
    if (!file.ok) throw new Error(`Could not download MP4 from storage (HTTP ${file.status}).`);
    const max = 64 * 1024 * 1024, declared = Number(file.headers.get("content-length") || 0);
    if (declared > max) throw new Error("Private test uploader supports MP4 files up to 64 MB.");
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!bytes.length || bytes.length > max) throw new Error("MP4 is empty or exceeds the 64 MB limit.");
    const token = await accessToken(), article = Array.isArray(job.articles) ? job.articles[0] : job.articles, script = job.script || {};
    const title = String(script.title || article?.title || "AIVANTA").slice(0, 100);
    const description = String(script.caption || article?.excerpt || "AIVANTA").slice(0, 4500);
    const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": String(bytes.length) },
      body: JSON.stringify({ snippet: { title, description, tags: ["AIVANTA", "AI", "Technology", "Shorts"], categoryId: "28" }, status: { privacyStatus: "public", selfDeclaredMadeForKids: false } }),
      signal: AbortSignal.timeout(30000)
    });
    if (!init.ok) throw new Error(`YouTube upload initialization failed (HTTP ${init.status}): ${(await init.text()).slice(0, 500)}`);
    const url = init.headers.get("location");
    if (!url) throw new Error("YouTube did not return a resumable upload URL.");
    const uploaded = await fetch(url, { method: "PUT", headers: { "Content-Type": "video/mp4", "Content-Length": String(bytes.length) }, body: bytes, signal: AbortSignal.timeout(180000) });
    const result = await uploaded.json().catch(() => ({}));
    if (!uploaded.ok || !result.id) throw new Error(`YouTube upload failed (HTTP ${uploaded.status}): ${JSON.stringify(result).slice(0, 600)}`);
    await patchUpload(id, { status: "published", youtube_video_id: result.id, published_at: new Date().toISOString(), error_message: null });
  } catch (error) {
    console.error("YouTube public upload failed:", error.message);
    if (id) try { await patchUpload(id, { status: "failed", error_message: String(error.message).slice(0, 800) }); } catch (e) { console.error("Could not save upload failure:", e.message); }
  } finally {
    releaseInFlightLock(lockKey);
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
