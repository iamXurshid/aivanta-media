const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { resolveOAuthSiteOrigin } = require("./_shared/oauth-site-url");
const { json, rest } = require("./_shared/aivanta");
const { encryptTokenValue, decryptTokenValue } = require("./_shared/token-value-crypto");
const { callbackStateHash, clearCookie, withCookie } = require("./_shared/oauth-browser-binding");

function redirect(location) {
  return { statusCode: 302, headers: { Location: location, "Cache-Control": "no-store" }, body: "" };
}
async function exchangeCode(code, clientId, clientSecret, redirectUri) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: clientId, client_secret: clientSecret,
      redirect_uri: redirectUri, grant_type: "authorization_code"
    }),
    signal: AbortSignal.timeout(30000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error("Google token exchange failed.");
  return data;
}
exports.handler = async (event) => {
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  const query = event.rawQuery || new URLSearchParams(event.queryStringParameters || {}).toString();
  const params = new URLSearchParams(query);
  const code = params.get("code");
  const state = params.get("state");
  const site = resolveOAuthSiteOrigin();
  if (!site.ok) return json(503, { error: "YouTube connection is not available on this site.", code: site.code });
  const adminUrl = new URL("/admin.html", site.origin);
  if (params.get("error")) {
    adminUrl.searchParams.set("youtube", "denied");
    return redirect(adminUrl.toString());
  }
  if (!code || !state || !process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) {
    adminUrl.searchParams.set("youtube", "error");
    return redirect(adminUrl.toString());
  }
  try {
    const stateHash = callbackStateHash(event, "youtube", state);
    if (!stateHash) {
      adminUrl.searchParams.set("youtube", "invalid_state");
      return redirect(adminUrl.toString());
    }
    const states = await rest(`youtube_oauth_states?state_hash=eq.${stateHash}&used_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=state_hash,user_id,redirect_uri&limit=1`);
    const saved = states?.[0];
    if (!saved) {
      adminUrl.searchParams.set("youtube", "invalid_state");
      return redirect(adminUrl.toString());
    }
    const consumed = await rest(`youtube_oauth_states?state_hash=eq.${stateHash}&used_at=is.null`, {
      method: "PATCH",
      body: JSON.stringify({ used_at: new Date().toISOString() })
    });
    if (!consumed?.length) {
      adminUrl.searchParams.set("youtube", "invalid_state");
      return redirect(adminUrl.toString());
    }
    const tokens = await exchangeCode(code, process.env.YOUTUBE_CLIENT_ID, process.env.YOUTUBE_CLIENT_SECRET, saved.redirect_uri);
    if (!tokens.refresh_token) {
      const existing = await rest("video_platform_tokens?platform=eq.youtube&select=refresh_token&limit=1");
      tokens.refresh_token = existing?.[0]?.refresh_token ? decryptTokenValue(existing[0].refresh_token) : null;
      if (!tokens.refresh_token) throw new Error("Google did not return a refresh token. Revoke the existing AIVANTA grant and reconnect.");
    }
    const channelResponse = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(30000)
    });
    const channelPayload = await channelResponse.json().catch(() => ({}));
    if (!channelResponse.ok || !channelPayload.items?.length) throw new Error("No YouTube channel was returned for this Google account.");
    const channel = channelPayload.items[0];
    await rest("video_platform_tokens?on_conflict=platform", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        platform: "youtube",
        access_token: encryptTokenValue(tokens.access_token),
        refresh_token: encryptTokenValue(tokens.refresh_token),
        expires_at: new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString(),
        channel_id: channel.id,
        channel_title: channel.snippet?.title || "YouTube channel",
        channel_url: `https://www.youtube.com/channel/${channel.id}`,
        connected_by: saved.user_id,
        updated_at: new Date().toISOString()
      })
    });
    adminUrl.searchParams.set("youtube", "connected");
    adminUrl.searchParams.set("channel", channel.snippet?.title || "YouTube channel");
    return withCookie(redirect(adminUrl.toString()), clearCookie("youtube"));
  } catch (error) {
    console.error("YouTube OAuth callback failed:", error.message);
    adminUrl.searchParams.set("youtube", "error");
    return redirect(adminUrl.toString());
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
