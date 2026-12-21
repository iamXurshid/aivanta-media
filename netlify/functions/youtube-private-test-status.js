const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize } = require("./_shared/aivanta");
exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    const id = String(event.queryStringParameters?.id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json(400, { error: "A valid upload ID is required." });
    const rows = await rest(`youtube_private_test_uploads?id=eq.${encodeURIComponent(id)}&admin_user_id=eq.${encodeURIComponent(auth.user.id)}&select=id,status,youtube_video_id,error_message,updated_at&limit=1`);
    if (!rows?.[0]) return json(404, { error: "Private test upload was not found." });
    const row = rows[0];
    return json(200, { id: row.id, status: row.status, video_id: row.youtube_video_id, error: row.error_message, permalink: row.youtube_video_id ? `https://www.youtube.com/watch?v=${row.youtube_video_id}` : null });
  } catch (error) {
    console.error("YouTube private test status failed:", error.message);
    return json(500, { error: "Could not load private YouTube upload status." });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
