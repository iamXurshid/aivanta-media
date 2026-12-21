const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize } = require("./_shared/aivanta");
exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    const rows = await rest("video_platform_tokens?platform=eq.youtube&select=channel_id,channel_title,channel_url,expires_at,updated_at,connected_by&limit=1");
    const row = rows?.[0];
    return json(200, { connected: Boolean(row), channel: row ? {
      id: row.channel_id, title: row.channel_title, url: row.channel_url,
      token_expires_at: row.expires_at, connected_at: row.updated_at,
      connected_by_current_admin: row.connected_by === auth.user.id
    } : null });
  } catch (error) {
    console.error("YouTube status failed:", error.message);
    return json(500, { error: "Could not load YouTube connection status." });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
