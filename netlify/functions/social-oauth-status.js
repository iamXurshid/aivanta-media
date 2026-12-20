"use strict";
const { json, rest, authenticate } = require("./_shared/aivanta");

const PROVIDERS = {
  instagram: () => Boolean(process.env.META_INSTAGRAM_APP_ID && (process.env.META_INSTAGRAM_APP_SECRET || process.env.META_APP_SECRET)),
  facebook: () => Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET),
  threads: () => Boolean(process.env.THREADS_APP_ID && process.env.THREADS_APP_SECRET),
  tiktok: () => Boolean(process.env.TIKTOK_CLIENT_KEY && process.env.TIKTOK_CLIENT_SECRET),
  youtube: () => Boolean(process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET),
  linkedin: () => Boolean(process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET),
  x: () => Boolean(process.env.X_CLIENT_ID)
};

exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(204, {});
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authenticate(event);
    if (auth.error) return auth.error;
    const clientId = String(event.queryStringParameters?.client_id || "");
    if (!clientId) return json(400, { error: "Select a client first." });
    const client = (await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) + "&select=id,workspace_id,status&limit=1"))?.[0];
    if (!client || client.status !== "active") return json(404, { error: "Client not found." });
    const member = (await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) + "&user_id=eq." + encodeURIComponent(auth.user.id) + "&select=role&limit=1"))?.[0];
    if (!["owner", "admin", "editor"].includes(member?.role)) return json(403, { error: "You cannot view connection settings for this client." });

    const encryptionKeyReady = Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY || "", "base64").length === 32;
    const databaseReady = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
    const oauthBase = process.env.URL || process.env.DEPLOY_PRIME_URL || "https://aivanta-media.netlify.app";
    const genericCallbackUri = new URL("/.netlify/functions/social-oauth-callback", oauthBase).toString();
    const genericCallbackReady = Boolean(process.env.URL || process.env.DEPLOY_PRIME_URL);
    const metaCallbackReady = Boolean(process.env.META_OAUTH_REDIRECT_URI || process.env.URL);
    const providers = Object.fromEntries(Object.entries(PROVIDERS).map(([name, check]) => {
      const appConfigured = check();
      const callbackConfigured = name === "instagram" || name === "facebook" ? metaCallbackReady : genericCallbackReady;
      return [name, {
        app_configured: appConfigured,
        callback_configured: callbackConfigured,
        ready: appConfigured && callbackConfigured && encryptionKeyReady && databaseReady
      }];
    }));
    return json(200, {
      providers,
      callback_uris: { generic: genericCallbackUri, meta: process.env.META_OAUTH_REDIRECT_URI || (process.env.URL ? new URL("/.netlify/functions/meta-oauth-callback", process.env.URL).toString() : null) },
      shared: { encryption_key_configured: encryptionKeyReady, database_configured: databaseReady },
      note: "These are AIVANTA developer-app settings. Each customer's social account is connected separately through OAuth consent."
    });
  } catch (error) {
    console.error("Social OAuth status failed:", error.message);
    return json(500, { error: "Could not check social connection readiness." });
  }
};
