const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { resolveOAuthSiteOrigin } = require("./_shared/oauth-site-url");
"use strict";
const { json, rest, audit } = require("./_shared/aivanta");
const { encryptCredentialBundle } = require("./_shared/credential-crypto");
const { callbackStateHash, clearCookie, withCookie } = require("./_shared/oauth-browser-binding");

function redirect(location) {
  return { statusCode: 302, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }, body: "" };
}
function graphVersion() {
  const version = String(process.env.META_GRAPH_API_VERSION || "v27.0").replace(/^v?/, "v");
  if (!/^v\d+\.\d+$/.test(version)) throw new Error("Invalid Meta Graph API version.");
  return version;
}
async function graphGet(path, params, token) {
  const url = new URL("https://graph.facebook.com/" + graphVersion() + "/" + path.replace(/^\//, ""));
  for (const [key, value] of Object.entries(params || {})) url.searchParams.set(key, String(value));
  const response = await fetch(url, { headers: token ? { Authorization: "Bearer " + token } : {}, signal: AbortSignal.timeout(25000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || "Meta Graph API request failed.");
  return data;
}
async function exchangeFacebookCode(code, redirectUri) {
  const params = {
    client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET,
    redirect_uri: redirectUri, code
  };
  const shortToken = await graphGet("oauth/access_token", params);
  if (!shortToken.access_token) throw new Error("Meta did not return a Facebook access token.");
  const longToken = await graphGet("oauth/access_token", {
    grant_type: "fb_exchange_token", client_id: process.env.META_APP_ID,
    client_secret: process.env.META_APP_SECRET, fb_exchange_token: shortToken.access_token
  });
  return longToken.access_token ? longToken : shortToken;
}
async function exchangeInstagramCode(code, redirectUri) {
  const appId = process.env.META_INSTAGRAM_APP_ID || "";
  const appSecret = process.env.META_INSTAGRAM_APP_SECRET || process.env.META_APP_SECRET || "";
  const form = new FormData();
  form.set("client_id", appId);
  form.set("client_secret", appSecret);
  form.set("grant_type", "authorization_code");
  form.set("redirect_uri", redirectUri);
  form.set("code", code.replace(/#_$/, ""));
  const response = await fetch("https://api.instagram.com/oauth/access_token", {
    method: "POST", body: form, signal: AbortSignal.timeout(25000)
  });
  const shortToken = await response.json().catch(() => ({}));
  if (!response.ok || !shortToken.access_token) throw new Error("Instagram authorization-code exchange failed.");
  const url = new URL("https://graph.instagram.com/access_token");
  url.searchParams.set("grant_type", "ig_exchange_token");
  url.searchParams.set("client_secret", appSecret);
  url.searchParams.set("access_token", shortToken.access_token);
  const longResponse = await fetch(url, { signal: AbortSignal.timeout(25000) });
  const longToken = await longResponse.json().catch(() => ({}));
  if (!longResponse.ok || !longToken.access_token) throw new Error("Instagram long-lived token exchange failed.");
  return { ...longToken, user_id: shortToken.user_id || longToken.user_id };
}
async function assertClientAccess(clientId, userId) {
  const clients = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) +
    "&select=id,workspace_id,status&limit=1");
  const client = clients?.[0];
  if (!client || client.status !== "active") throw new Error("The selected client is no longer active.");
  const members = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  if (!["owner", "admin", "editor"].includes(members?.[0]?.role)) throw new Error("Your access to this client changed during Meta authorization.");
}
async function upsertAccount({ clientId, userId, platform, externalId, name, handle, url, avatar, scopes, credentials, expiresAt }) {
  const rows = await rest("social_accounts?on_conflict=client_id,platform,external_account_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({
      client_id: clientId, platform, external_account_id: String(externalId),
      account_name: String(name || platform).slice(0, 160),
      account_handle: handle || null, account_url: url || null, avatar_url: avatar || null,
      scopes: Array.isArray(scopes) ? scopes : [],
      access_token_ciphertext: encryptCredentialBundle(credentials), refresh_token_ciphertext: null,
      token_expires_at: expiresAt || null, refresh_expires_at: null,
      auth_method: "oauth", credential_format: "oauth_bundle",
      credential_label: "Meta OAuth", status: "connected", last_error_code: null,
      connected_by: userId, connected_at: new Date().toISOString(), updated_at: new Date().toISOString()
    })
  });
  const saved = rows?.[0];
  if (!saved?.id) throw new Error("Connected social account could not be confirmed as saved.");
  return saved;
}
exports.handler = async event => {
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });
  const query = event.rawQuery || new URLSearchParams(event.queryStringParameters || {}).toString();
  const params = new URLSearchParams(query);
  const site = resolveOAuthSiteOrigin();
  if (!site.ok) return json(503, { error: "Meta account connection is not available on this site.", code: site.code });
  const resultUrl = new URL("/marketing-connections.html", site.origin);
  const errorParam = params.get("error");
  if (errorParam) {
    resultUrl.searchParams.set("meta", "denied");
    return redirect(resultUrl.toString());
  }
  const code = params.get("code"), state = params.get("state");
  if (!code || !state) {
    resultUrl.searchParams.set("meta", "invalid_callback");
    return redirect(resultUrl.toString());
  }
  try {
    const stateHash = callbackStateHash(event, "meta", state);
    if (!stateHash) {
      resultUrl.searchParams.set("meta", "invalid_state");
      return redirect(resultUrl.toString());
    }
    const rows = await rest("meta_oauth_states?state_hash=eq." + stateHash +
      "&used_at=is.null&expires_at=gt." + encodeURIComponent(new Date().toISOString()) +
      "&select=state_hash,user_id,client_id,provider,redirect_uri&limit=1");
    const saved = rows?.[0];
    if (!saved) {
      resultUrl.searchParams.set("meta", "invalid_state");
      return redirect(resultUrl.toString());
    }
    const consumed = await rest("meta_oauth_states?state_hash=eq." + stateHash + "&used_at=is.null", {
      method: "PATCH", body: JSON.stringify({ used_at: new Date().toISOString() })
    });
    if (!consumed?.length) {
      resultUrl.searchParams.set("meta", "invalid_state");
      return redirect(resultUrl.toString());
    }

    await assertClientAccess(saved.client_id, saved.user_id);

    if (saved.provider === "instagram_login") {
      const tokens = await exchangeInstagramCode(code, saved.redirect_uri);
      const token = tokens.access_token;
      const userId = String(tokens.user_id || "");
      if (!userId) throw new Error("Instagram did not return a professional account ID.");
      const profile = await fetch("https://graph.instagram.com/" + graphVersion() + "/me?fields=user_id,username", {
          headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(20000)
        });
      const data = await profile.json().catch(() => ({}));
      const instagramId = String(data.user_id || data.id || userId);
      if (!profile.ok || !instagramId) throw new Error(data.error?.message || "Could not read the authorized Instagram profile.");
      const expiresAt = tokens.expires_in ? new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString() : null;
      await upsertAccount({
        clientId: saved.client_id, userId: saved.user_id, platform: "instagram",
        externalId: instagramId, name: data.username || "Instagram",
        handle: data.username ? "@" + data.username : null,
        url: data.username ? "https://www.instagram.com/" + encodeURIComponent(data.username) + "/" : null,
        avatar: null, scopes: Array.isArray(tokens.permissions) ? tokens.permissions : [],
        credentials: { access_token: token, login_type: "instagram_login", instagram_user_id: instagramId },
        expiresAt
      });
      await audit(saved.user_id, "meta.oauth.connected", "social_account", instagramId, { client_id: saved.client_id, platform: "instagram", provider: saved.provider });
      resultUrl.searchParams.set("meta", "connected");
      resultUrl.searchParams.set("provider", "instagram");
    } else {
      const tokens = await exchangeFacebookCode(code, saved.redirect_uri);
      const pages = await graphGet("me/accounts", {
        fields: "id,name,access_token,tasks,instagram_business_account{id,username,profile_picture_url}"
      }, tokens.access_token);
      const granted = await graphGet("me/permissions", {}, tokens.access_token);
      const grantedScopes = (granted.data || []).filter(item => item.status === "granted").map(item => item.permission);
      const required = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"];
      if (!required.every(scope => grantedScopes.includes(scope))) throw new Error("Meta login did not grant the required Page permissions. Reconnect and approve the requested permissions.");
      if (!Array.isArray(pages.data) || !pages.data.length) throw new Error("No Facebook Pages were available. Give this Facebook user access to a Page and try again.");
      let connectedCount = 0;
      const userExpiresAt = tokens.expires_in ? new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString() : null;
      for (const page of pages.data) {
        if (!page.id || !page.access_token) continue;
        await upsertAccount({
          clientId: saved.client_id, userId: saved.user_id, platform: "facebook",
          externalId: page.id, name: page.name || "Facebook Page",
          handle: null, url: "https://www.facebook.com/" + page.id, scopes: grantedScopes,
          credentials: { access_token: page.access_token, user_access_token: tokens.access_token, user_token_expires_at: userExpiresAt, login_type: "facebook_login", page_id: page.id },
          expiresAt: null
        });
        connectedCount++;
        const ig = page.instagram_business_account;
        const instagramScopesReady = ["instagram_basic", "instagram_content_publish"].every(scope => grantedScopes.includes(scope));
        if (ig?.id && instagramScopesReady) {
          await upsertAccount({
            clientId: saved.client_id, userId: saved.user_id, platform: "instagram",
            externalId: ig.id, name: ig.username || page.name || "Instagram",
            handle: ig.username ? "@" + ig.username : null,
            url: ig.username ? "https://www.instagram.com/" + encodeURIComponent(ig.username) + "/" : null,
            avatar: ig.profile_picture_url, scopes: grantedScopes,
            credentials: { access_token: page.access_token, user_access_token: tokens.access_token, user_token_expires_at: userExpiresAt, login_type: "facebook_login", instagram_user_id: ig.id, page_id: page.id },
            expiresAt: null
          });
          connectedCount++;
        }
      }
      if (!connectedCount) throw new Error("Meta returned no usable Page or Instagram account.");
      await audit(saved.user_id, "meta.oauth.connected", "workspace_client", saved.client_id, { provider: saved.provider, connected_accounts: connectedCount });
      resultUrl.searchParams.set("meta", "connected");
      resultUrl.searchParams.set("provider", "facebook");
      resultUrl.searchParams.set("count", String(connectedCount));
    }
  } catch (error) {
    console.error("Meta OAuth callback failed:", error.message);
    resultUrl.searchParams.set("meta", "error");
  }
  return withCookie(redirect(resultUrl.toString()), clearCookie("meta"));
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
