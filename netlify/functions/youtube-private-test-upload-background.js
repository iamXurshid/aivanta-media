const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { rest } = require("./_shared/aivanta");
const { encryptTokenValue, decryptTokenValue } = require("./_shared/token-value-crypto");
const { downloadVideoForJob, MAX_VIDEO_BYTES } = require("./_shared/private-video-storage");
const { validateYoutubeResumableUploadUrl } = require("./_shared/youtube-resumable-url");
async function patchUpload(id, patch, filter = "") {
  return rest(`youtube_private_test_uploads?id=eq.${encodeURIComponent(id)}${filter}`, { method: "PATCH", body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }) });
}
async function accessToken() {
  const rows = await rest("video_platform_tokens?platform=eq.youtube&select=refresh_token&limit=1");
  const refresh = rows?.[0]?.refresh_token ? decryptTokenValue(rows[0].refresh_token) : null;
  if (!refresh || !process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) throw new Error("YouTube OAuth credentials are unavailable. Reconnect YouTube in Admin.");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.YOUTUBE_CLIENT_ID, client_secret: process.env.YOUTUBE_CLIENT_SECRET, refresh_token: refresh, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(20000)
  });
  const token = await response.json().catch(() => ({}));
  if (!response.ok || !token.access_token) throw new Error("Google could not refresh the YouTube connection. Reconnect YouTube in Admin.");
  await rest("video_platform_tokens?platform=eq.youtube", { method: "PATCH", body: JSON.stringify({ access_token: encryptTokenValue(token.access_token), expires_at: new Date(Date.now() + (token.expires_in || 3600) * 1000).toISOString(), updated_at: new Date().toISOString() }) });
  return token.access_token;
}
exports.handler = async (event) => {
  let id = "";
  try {
    id = String(JSON.parse(event.body || "{}").upload_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return;
    const claimed = await patchUpload(id, { status: "uploading", error_message: null }, "&status=eq.queued");
    if (!claimed?.length) return;
    const requests = await rest(`youtube_private_test_uploads?id=eq.${encodeURIComponent(id)}&select=video_job_id&limit=1`);
    if (!requests?.[0]) throw new Error("Upload request was not found.");
    const jobs = await rest(`video_jobs?id=eq.${encodeURIComponent(requests[0].video_job_id)}&status=eq.rendered&select=id,video_url,storage_path,script,articles(title,excerpt)&limit=1`);
    const job = jobs?.[0];
    if (!job?.storage_path && !job?.video_url) throw new Error("Rendered video is no longer available.");
    const bytes = await downloadVideoForJob(job, MAX_VIDEO_BYTES);
    const token = await accessToken(), article = Array.isArray(job.articles) ? job.articles[0] : job.articles, script = job.script || {};
    const title = String(script.title || article?.title || "AIVANTA").slice(0, 100);
    const description = String(script.caption || article?.excerpt || "AIVANTA").slice(0, 4500);
    const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": String(bytes.length) },
      body: JSON.stringify({ snippet: { title, description, tags: ["AIVANTA", "AI", "Technology", "Shorts"], categoryId: "28" }, status: { privacyStatus: "public", selfDeclaredMadeForKids: false } }),
      signal: AbortSignal.timeout(30000)
    });
    if (!init.ok) throw new Error(`YouTube upload initialization failed (HTTP ${init.status}): ${(await init.text()).slice(0, 500)}`);
    const url = validateYoutubeResumableUploadUrl(init.headers.get("location"));
    const uploaded = await fetch(url, { method: "PUT", redirect: "error", headers: { "Content-Type": "video/mp4", "Content-Length": String(bytes.length) }, body: bytes, signal: AbortSignal.timeout(180000) });
    const result = await uploaded.json().catch(() => ({}));
    if (!uploaded.ok || !result.id) throw new Error(`YouTube upload failed (HTTP ${uploaded.status}): ${JSON.stringify(result).slice(0, 600)}`);
    await patchUpload(id, { status: "published", youtube_video_id: result.id, published_at: new Date().toISOString(), error_message: null });
  } catch (error) {
    console.error("YouTube public upload failed:", error.message);
    if (id) try { await patchUpload(id, { status: "failed", error_message: String(error.message).slice(0, 800) }); } catch (e) { console.error("Could not save upload failure:", e.message); }
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
