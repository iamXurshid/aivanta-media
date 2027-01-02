const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { resolveOAuthSiteOrigin, validateExplicitRedirectUri } = require("./_shared/oauth-site-url");
const crypto = require("node:crypto");
const { json, rest, authorize, audit } = require("./_shared/aivanta");
const { createBinding, withCookie } = require("./_shared/oauth-browser-binding");

const SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.force-ssl",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly"
];

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    const clientId = process.env.YOUTUBE_CLIENT_ID;
    const site = resolveOAuthSiteOrigin();
    if (!site.ok) return json(503, { error: "YouTube connection is not available on this site.", code: site.code });
    let redirectUri = new URL("/.netlify/functions/youtube-oauth-callback", site.origin).toString();
    if (process.env.YOUTUBE_REDIRECT_URI) {
      const explicit = validateExplicitRedirectUri(process.env.YOUTUBE_REDIRECT_URI, "youtube");
      if (!explicit.ok) return json(503, { error: "YouTube OAuth callback URL is not on the confirmed production domain.", code: explicit.code });
      redirectUri = explicit.uri;
    }
    if (!clientId || !process.env.YOUTUBE_CLIENT_SECRET || !redirectUri) {
      return json(503, { error: "This channel is not available yet. Please try another one." });
    }
    const state = crypto.randomBytes(32).toString("hex");
    const { stateHash, setCookie } = createBinding("youtube", state);
    await rest("youtube_oauth_states", {
      method: "POST",
      body: JSON.stringify({
        state_hash: stateHash,
        user_id: auth.user.id,
        redirect_uri: redirectUri,
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString()
      })
    });
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPES.join(" "));
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("include_granted_scopes", "true");
    url.searchParams.set("state", state);
    await audit(auth.user.id, "youtube.oauth.started", "social_account", "youtube");
    return withCookie(json(200, { authorization_url: url.toString() }), setCookie);
  } catch (error) {
    console.error("YouTube OAuth start failed:", error.message);
    return json(500, { error: "Could not start YouTube connection." });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
