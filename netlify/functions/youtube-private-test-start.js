const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const crypto = require("node:crypto");
const { json, rest, authorize } = require("./_shared/aivanta");
const { signInternalTrigger } = require("./_shared/internal-trigger-auth");
exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    const jobId = String(JSON.parse(event.body || "{}").video_job_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(jobId)) return json(400, { error: "A valid video job ID is required." });
    const jobs = await rest(`video_jobs?id=eq.${encodeURIComponent(jobId)}&status=eq.rendered&select=id,video_url&limit=1`);
    if (!jobs?.[0]?.video_url) return json(404, { error: "Rendered video was not found." });
    const uploadId = crypto.randomUUID();
    await rest("youtube_private_test_uploads", { method: "POST", body: JSON.stringify({ id: uploadId, video_job_id: jobId, admin_user_id: auth.user.id, status: "queued" }) });
    // Only the Netlify-provided site URL is used. The request Host header is caller-controlled
    // and must not choose where this server-side request goes.
    const origin = process.env.URL;
    if (!origin) throw new Error("The site URL is not available to this function.");
    const trigger = await fetch(new URL("/.netlify/functions/youtube-private-test-upload-background", origin), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...signInternalTrigger(uploadId, { target: "youtube-private-test-upload-background" }) },
      body: JSON.stringify({ upload_id: uploadId }),
      signal: AbortSignal.timeout(10000)
    });
    if (!trigger.ok && trigger.status !== 202) {
      await rest(`youtube_private_test_uploads?id=eq.${uploadId}`, { method: "PATCH", body: JSON.stringify({ status: "failed", error_message: "Could not start background upload.", updated_at: new Date().toISOString() }) });
      throw new Error("Could not start the public YouTube upload task.");
    }
    return json(202, { ok: true, upload_id: uploadId, status: "queued" });
  } catch (error) {
    console.error("YouTube public upload start failed:", error.message);
    return json(500, { error: "Could not start the public YouTube upload." });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
