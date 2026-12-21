const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize } = require("./_shared/aivanta");
exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    const rows = await rest(`youtube_private_test_uploads?admin_user_id=eq.${encodeURIComponent(auth.user.id)}&select=id,video_job_id,status,youtube_video_id,published_at,created_at&order=created_at.desc&limit=500`);
    return json(200, { uploads: rows || [] });
  } catch (error) {
    console.error("YouTube private upload list failed:", error.message);
    return json(500, { error: "Could not load YouTube upload history." });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
