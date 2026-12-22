const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize, audit } = require("./_shared/aivanta");
const { encryptTokenValue, decryptTokenValue } = require("./_shared/token-value-crypto");

async function accessToken() {
  const rows = await rest("video_platform_tokens?platform=eq.youtube&select=refresh_token&limit=1");
  const refresh = rows?.[0]?.refresh_token ? decryptTokenValue(rows[0].refresh_token) : null;
  if (!refresh || !process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) {
    throw new Error("YouTube OAuth credentials are unavailable. Reconnect YouTube in Admin.");
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.YOUTUBE_CLIENT_ID,
      client_secret: process.env.YOUTUBE_CLIENT_SECRET,
      refresh_token: refresh,
      grant_type: "refresh_token"
    }),
    signal: AbortSignal.timeout(20000)
  });
  const token = await response.json().catch(() => ({}));
  if (!response.ok || !token.access_token) throw new Error("Google could not refresh the YouTube connection. Reconnect YouTube in Admin.");
  await rest("video_platform_tokens?platform=eq.youtube", {
    method: "PATCH",
    body: JSON.stringify({
      access_token: encryptTokenValue(token.access_token),
      expires_at: new Date(Date.now() + (token.expires_in || 3600) * 1000).toISOString(),
      updated_at: new Date().toISOString()
    })
  });
  return token.access_token;
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    const uploadId = String(JSON.parse(event.body || "{}").upload_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(uploadId)) return json(400, { error: "A valid private test upload ID is required." });
    const rows = await rest(`youtube_private_test_uploads?id=eq.${encodeURIComponent(uploadId)}&admin_user_id=eq.${encodeURIComponent(auth.user.id)}&select=id,status,youtube_video_id&limit=1`);
    const row = rows?.[0];
    if (!row) return json(404, { error: "Your private test upload was not found." });
    if (!row.youtube_video_id || !["uploaded", "published"].includes(row.status)) {
      return json(409, { error: "Only a completed private test upload can be published." });
    }
    const permalink = `https://www.youtube.com/shorts/${row.youtube_video_id}`;
    if (row.status === "published") return json(200, { ok: true, status: "published", video_id: row.youtube_video_id, permalink });

    const token = await accessToken();
    const response = await fetch("https://www.googleapis.com/youtube/v3/videos?part=status", {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ id: row.youtube_video_id, status: { privacyStatus: "public" } }),
      signal: AbortSignal.timeout(30000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const reason = result.error?.errors?.[0]?.reason || result.error?.status || "";
      const message = reason === "insufficientPermissions"
        ? "YouTube permission is insufficient. Reconnect the channel to grant the requested video-management permission."
        : `YouTube could not make this video public (HTTP ${response.status}): ${result.error?.message || "Unknown error"}`;
      throw new Error(message);
    }
    await rest(`youtube_private_test_uploads?id=eq.${encodeURIComponent(uploadId)}&admin_user_id=eq.${encodeURIComponent(auth.user.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "published", published_at: new Date().toISOString(), updated_at: new Date().toISOString(), error_message: null })
    });
    await audit(auth.user.id, "youtube.private_test.published_public", "youtube_video", row.youtube_video_id, { upload_id: uploadId });
    return json(200, { ok: true, status: "published", video_id: row.youtube_video_id, permalink });
  } catch (error) {
    console.error("YouTube public release failed:", error.message);
    return json(500, { error: error.message || "Could not publish the YouTube video." });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
