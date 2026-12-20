const crypto = require("node:crypto");
const { json, rest, authorize, audit } = require("./_shared/aivanta");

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
    const redirectUri = process.env.YOUTUBE_REDIRECT_URI || (process.env.URL
      ? new URL("/.netlify/functions/youtube-oauth-callback", process.env.URL).toString()
      : null);
    if (!clientId || !process.env.YOUTUBE_CLIENT_SECRET || !redirectUri) {
      return json(503, { error: "YouTube OAuth is not configured on the server." });
    }
    const state = crypto.randomBytes(32).toString("hex");
    const stateHash = crypto.createHash("sha256").update(state).digest("hex");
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
    return json(200, { authorization_url: url.toString() });
  } catch (error) {
    console.error("YouTube OAuth start failed:", error.message);
    return json(500, { error: "Could not start YouTube connection." });
  }
};
