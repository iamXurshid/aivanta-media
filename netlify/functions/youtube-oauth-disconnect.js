const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize, audit } = require("./_shared/aivanta");
exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    await rest("video_platform_tokens?platform=eq.youtube", { method: "DELETE", prefer: "return=minimal" });
    await audit(auth.user.id, "youtube.oauth.disconnected", "social_account", "youtube");
    return json(200, { ok: true, connected: false });
  } catch (error) {
    console.error("YouTube disconnect failed:", error.message);
    return json(500, { error: "Could not disconnect YouTube." });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
