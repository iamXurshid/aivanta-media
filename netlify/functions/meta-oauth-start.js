const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { resolveOAuthSiteOrigin, validateExplicitRedirectUri } = require("./_shared/oauth-site-url");
"use strict";
const crypto = require("node:crypto");
const { json, rest, authenticate, audit } = require("./_shared/aivanta");
const { createBinding, withCookie } = require("./_shared/oauth-browser-binding");

const SCOPES = {
  instagram_login: ["instagram_business_basic", "instagram_business_manage_insights", "instagram_business_content_publishing"],
  facebook_login: ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "instagram_basic", "instagram_manage_insights", "instagram_content_publish"]
};

async function clientAccess(clientId, userId) {
  const clients = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) +
    "&select=id,workspace_id,status&limit=1");
  const client = clients?.[0];
  if (!client || client.status !== "active") return false;
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  return ["owner", "admin", "editor"].includes(members?.[0]?.role);
}

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authenticate(event);
    if (auth.error) return auth.error;
    let body;
    try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Request body must be valid JSON." }); }
    const clientId = String(body.client_id || "");
    const provider = String(body.provider || "");
    if (!clientId || !Object.hasOwn(SCOPES, provider)) return json(400, { error: "Choose a client and a supported Meta login method." });
    if (!(await clientAccess(clientId, auth.user.id))) return json(403, { error: "Client editor access is required." });

    const graphVersion = String(process.env.META_GRAPH_API_VERSION || "v27.0").replace(/^v?/, "v");
    if (!/^v\d+\.\d+$/.test(graphVersion)) return json(503, { error: "META_GRAPH_API_VERSION must look like v27.0." });
    const appId = provider === "instagram_login"
      ? (process.env.META_INSTAGRAM_APP_ID || "")
      : (process.env.META_APP_ID || "");
    const site = resolveOAuthSiteOrigin();
    if (!site.ok) return json(503, { error: "Meta account connection is not available on this site.", code: site.code });
    let redirectUri = new URL("/.netlify/functions/meta-oauth-callback", site.origin).toString();
    if (process.env.META_OAUTH_REDIRECT_URI) {
      const explicit = validateExplicitRedirectUri(process.env.META_OAUTH_REDIRECT_URI, "meta");
      if (!explicit.ok) return json(503, { error: "Meta OAuth callback URL is not on the confirmed production domain.", code: explicit.code });
      redirectUri = explicit.uri;
    }
    if (!appId || !redirectUri || !(provider === "instagram_login"
      ? (process.env.META_INSTAGRAM_APP_SECRET || process.env.META_APP_SECRET)
      : process.env.META_APP_SECRET)) {
      console.error("Meta OAuth start: app ID, app secret or callback URL is not configured.");
      return json(503, { error: "This channel is not available yet. Please try another one." });
    }

    const state = crypto.randomBytes(32).toString("base64url");
    const { stateHash, setCookie } = createBinding("meta", state);
    await rest("meta_oauth_states", {
      method: "POST",
      body: JSON.stringify({
        state_hash: stateHash, user_id: auth.user.id, client_id: clientId,
        provider, redirect_uri: redirectUri,
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString()
      })
    });

    const url = provider === "instagram_login"
      ? new URL("https://www.instagram.com/oauth/authorize")
      : new URL("https://www.facebook.com/" + graphVersion + "/dialog/oauth");
    url.searchParams.set("client_id", appId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);
    url.searchParams.set("scope", SCOPES[provider].join(","));
    if (provider === "instagram_login") url.searchParams.set("enable_fb_login", "0");
    await audit(auth.user.id, "meta.oauth.started", "workspace_client", clientId, { provider });
    return withCookie(json(200, { authorization_url: url.toString() }), setCookie);
  } catch (error) {
    console.error("Meta OAuth start failed:", error.message);
    return json(500, { error: "Could not start Meta account connection." });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
