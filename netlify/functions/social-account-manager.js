const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const crypto = require("node:crypto");
const { json, rest, authenticate, audit, decryptCredentialBundle } = require("./_shared/aivanta");
const { requireFeatureAccess, upgradeContext } = require("./_shared/usage-limits");
const {
  isTokenExpiringSoon,
  isTokenExpired,
  isPermanentRefreshError,
  refreshSocialAccountToken
} = require("./_shared/oauth-token-refresh");

const PLATFORMS = new Set(["instagram", "facebook", "threads", "tiktok", "youtube", "telegram", "x"]);
const WRITE_ROLES = new Set(["owner", "admin", "editor"]);
const SAFE_ACCOUNT_FIELDS = ["account_name", "account_handle", "account_url", "credential_label"];

function encryptionKey() {
  const raw = process.env.AIVANTA_TOKEN_ENCRYPTION_KEY || "";
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("AIVANTA_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  return key;
}

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(".");
}

function cleanText(value, max = 160) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
}

function validateOptionalUrl(raw) {
  if (raw === null || raw === undefined) return { provided: false, value: null };
  const text = cleanText(raw, 500);
  if (!text) return { provided: true, value: null };
  let parsed;
  try { parsed = new URL(text); } catch { return { error: "Account URL must be a valid http(s) URL." }; }
  if (!["https:", "http:"].includes(parsed.protocol)) {
    return { error: "Account URL must start with https:// or http://." };
  }
  return { provided: true, value: parsed.toString().slice(0, 500) };
}

function buildSafeAccountPatch(body) {
  const patch = {};
  const updatedFields = [];

  if (Object.prototype.hasOwnProperty.call(body, "account_name")) {
    const name = cleanText(body.account_name, 160);
    if (!name) return { error: "Account name cannot be empty." };
    patch.account_name = name;
    updatedFields.push("account_name");
  }

  if (Object.prototype.hasOwnProperty.call(body, "account_handle")) {
    const handle = cleanText(body.account_handle, 120);
    patch.account_handle = handle || null;
    updatedFields.push("account_handle");
  }

  if (Object.prototype.hasOwnProperty.call(body, "account_url")) {
    const urlCheck = validateOptionalUrl(body.account_url);
    if (urlCheck.error) return { error: urlCheck.error };
    patch.account_url = urlCheck.value;
    updatedFields.push("account_url");
  }

  if (Object.prototype.hasOwnProperty.call(body, "credential_label")) {
    const label = cleanText(body.credential_label, 100);
    patch.credential_label = label || null;
    updatedFields.push("credential_label");
  }

  if (!updatedFields.length) {
    return { error: "Provide at least one editable setting: " + SAFE_ACCOUNT_FIELDS.join(", ") + "." };
  }

  return { patch, updatedFields };
}

function sanitizeBrandProfile(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const result = {};
  for (const [rawKey, rawVal] of Object.entries(input).slice(0, 24)) {
    const key = cleanText(rawKey, 64).replace(/[^a-zA-Z0-9_]/g, "");
    if (!key) continue;
    const val = cleanText(rawVal, 2000);
    if (val) result[key] = val;
  }
  return result;
}

function safeAccount(row) {
  return {
    id: row.id,
    client_id: row.client_id,
    platform: row.platform,
    external_account_id: row.external_account_id,
    account_name: row.account_name,
    account_handle: row.account_handle,
    account_url: row.account_url,
    avatar_url: row.avatar_url,
    scopes: row.scopes,
    status: row.status,
    auth_method: row.auth_method,
    credential_format: row.credential_format,
    credential_label: row.credential_label,
    token_expires_at: row.token_expires_at,
    token_expired: isTokenExpired(row.token_expires_at),
    token_expiring_soon: isTokenExpiringSoon(row.token_expires_at),
    last_verified_at: row.last_verified_at,
    last_error_code: row.last_error_code,
    connected_at: row.connected_at,
    updated_at: row.updated_at
  };
}

async function membership(workspaceId, userId, write = false) {
  const rows = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(workspaceId) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  const role = rows?.[0]?.role;
  return Boolean(role && (!write || WRITE_ROLES.has(role)));
}

async function clientAccess(clientId, userId, write = false) {
  if (!clientId) return null;
  const clients = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) +
    "&select=id,workspace_id,name,slug,status,timezone,brand_profile,approval_required&limit=1");
  const client = clients?.[0];
  if (!client) return null;
  const rows = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(client.workspace_id) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  const role = rows?.[0]?.role;
  if (!role || (write && !WRITE_ROLES.has(role))) return null;
  return { ...client, role };
}

async function markReauthRequired(accountId, errorCode, expectedUpdatedAt) {
  const filter = "id=eq." + encodeURIComponent(accountId) +
    (expectedUpdatedAt ? "&updated_at=eq." + encodeURIComponent(expectedUpdatedAt) : "&updated_at=is.null");
  const changed = await rest("social_accounts?" + filter, {
    method: "PATCH",
    body: JSON.stringify({
      status: "reauthorization_required",
      last_error_code: errorCode,
      updated_at: new Date().toISOString()
    }),
    prefer: "return=representation"
  });
  return changed?.length === 1;
}

function credentialFailureResponse(error) {
  if (["TOKEN_ENCRYPTION_KEY_NOT_CONFIGURED", "TOKEN_ENCRYPTION_KEY_INVALID"].includes(error?.code)) {
    return json(503, {
      error: "Server credential encryption configuration is unavailable. Contact an administrator; reconnecting the account will not fix this.",
      code: "CREDENTIAL_ENCRYPTION_CONFIG_INVALID"
    });
  }
  if (["TOKEN_CREDENTIAL_DECRYPTION_FAILED", "TOKEN_CREDENTIAL_ENVELOPE_INVALID"].includes(error?.code)) {
    return json(422, {
      error: "Stored credentials could not be decrypted. Reconnect this social account.",
      code: "SOCIAL_CREDENTIALS_DECRYPTION_FAILED"
    });
  }
  return null;
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (!["GET", "POST", "PATCH", "DELETE"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });
  try {
    const auth = await authenticate(event);
    if (auth.error) return auth.error;
    const user = auth.user;

    if (event.httpMethod === "GET") {
      const params = event.queryStringParameters || {};
      const workspaceId = String(params.workspace_id || "");
      if (!workspaceId || !(await membership(workspaceId, user.id))) return json(403, { error: "Workspace access denied." });
      const clients = await rest("workspace_clients?workspace_id=eq." + encodeURIComponent(workspaceId) +
        "&select=id,workspace_id,name,slug,status,timezone,brand_profile,approval_required,created_at&order=created_at.desc");
      const clientIds = (clients || []).map(c => c.id);
      const accounts = [];
      for (const clientId of clientIds) {
        const rows = await rest("social_accounts?client_id=eq." + encodeURIComponent(clientId) +
          "&status=neq.disconnected&select=id,client_id,platform,external_account_id,account_name,account_handle,account_url,avatar_url,scopes,status,auth_method,credential_format,credential_label,token_expires_at,last_verified_at,last_error_code,connected_at,updated_at&order=platform.asc");
        accounts.push(...(rows || []).map(safeAccount));
      }
      return json(200, { clients, accounts });
    }

    let body;
    try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Request body must be valid JSON." }); }

    if (event.httpMethod === "PATCH" || (event.httpMethod === "POST" && body.action === "update_account")) {
      const accountId = cleanText(body.id || body.account_id, 80);
      if (!accountId) return json(400, { error: "Account id is required." });
      const rows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) +
        "&select=id,client_id,platform,external_account_id,account_name,account_handle,account_url,avatar_url,scopes,status,auth_method,credential_format,credential_label,token_expires_at,last_verified_at,last_error_code,connected_at,updated_at&limit=1");
      const account = rows?.[0];
      if (!account || !(await clientAccess(account.client_id, user.id, true))) {
        return json(404, { error: "Connected account not found or access denied." });
      }
      const { patch, updatedFields, error } = buildSafeAccountPatch(body);
      if (error) return json(400, { error });
      patch.updated_at = new Date().toISOString();
      const updatedRows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) + "&client_id=eq." + encodeURIComponent(account.client_id), {
        method: "PATCH",
        body: JSON.stringify(patch),
        prefer: "return=representation"
      });
      const updated = updatedRows?.[0];
      if (!updated) return json(409, { error: "Connected account changed before the update could be saved. Refresh and try again." });
      await audit(user.id, "marketing.social_account.updated", "social_account", accountId, {
        client_id: account.client_id,
        platform: account.platform,
        updated_fields: updatedFields
      });
      return json(200, {
        ok: true,
        account: safeAccount(updated),
        updated_fields: updatedFields,
        message: "Connected account settings updated."
      });
    }

    if (event.httpMethod === "POST" && body.action === "create_client") {
      const workspaceId = String(body.workspace_id || "");
      const name = cleanText(body.name, 160);
      const slug = String(body.slug || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")).slice(0, 160);
      if (!workspaceId || name.length < 2 || !/^[a-z0-9]+([_-][a-z0-9]+)*$/.test(slug)) {
        return json(400, { error: "Valid workspace, client name and slug are required." });
      }
      if (!(await membership(workspaceId, user.id, true))) return json(403, { error: "Workspace owner, admin or editor access is required." });
      const brandProfile = sanitizeBrandProfile(body.brand_profile) || {};
      const result = await rest("rpc/aivanta_create_workspace_client", {
        method: "POST",
        body: JSON.stringify({
          p_workspace_id: workspaceId,
          p_name: name,
          p_slug: slug,
          p_timezone: cleanText(body.timezone || "UTC", 80) || "UTC",
          p_brand_profile: brandProfile,
          p_approval_required: body.approval_required !== false,
          p_created_by: user.id
        })
      });
      const created = Array.isArray(result) ? result[0] : result;
      if (!created || created.ok !== true) {
        const status = created?.reason === "limit_exceeded" ? 429 :
          created?.reason === "subscription_inactive" ? 402 : 503;
        const upgrade = ["limit_exceeded","subscription_inactive"].includes(created?.reason)
          ? await upgradeContext(workspaceId, "brands", created) : null;
        return json(status, {
          error: created?.reason === "limit_exceeded"
            ? "Your plan's brand limit has been reached. Upgrade to add another brand."
            : created?.reason === "subscription_inactive"
              ? "An active AIVANTA plan is required to add a brand."
              : "Could not verify your plan. The brand was not created.",
          code: upgrade ? (created?.reason === "limit_exceeded" ? "PLAN_LIMIT_REACHED" : "PLAN_UPGRADE_REQUIRED") : (created?.reason || "BRAND_CREATION_FAILED"),
          usage: created || null,
          upgrade: upgrade || undefined
        });
      }
      const client = created.client;
      await audit(user.id, "marketing.client.created", "workspace_client", client?.id, { workspace_id: workspaceId });
      return json(201, { client });
    }

    if (event.httpMethod === "POST" && body.action === "update_client") {
      const clientId = cleanText(body.client_id, 80);
      const client = await clientAccess(clientId, user.id, true);
      if (!client || client.status !== "active") return json(404, { error: "Client not found or access denied." });
      const patch = {};
      const updatedFields = [];
      if (Object.prototype.hasOwnProperty.call(body, "name")) {
        const name = cleanText(body.name, 160);
        if (name.length < 2) return json(400, { error: "Client name must be at least 2 characters." });
        patch.name = name;
        updatedFields.push("name");
      }
      if (Object.prototype.hasOwnProperty.call(body, "timezone")) {
        const timezone = cleanText(body.timezone, 80);
        if (!timezone) return json(400, { error: "Timezone cannot be empty." });
        patch.timezone = timezone;
        updatedFields.push("timezone");
      }
      if (typeof body.approval_required === "boolean") {
        if (!["owner", "admin"].includes(client.role)) {
          return json(403, { error: "Only a workspace owner or admin can change the approval requirement.", code: "APPROVAL_ROLE_REQUIRED" });
        }
        patch.approval_required = body.approval_required;
        updatedFields.push("approval_required");
      }
      if (Object.prototype.hasOwnProperty.call(body, "brand_profile")) {
        const sanitized = sanitizeBrandProfile(body.brand_profile);
        if (!sanitized) return json(400, { error: "brand_profile must be a valid object." });
        patch.brand_profile = { ...(client.brand_profile || {}), ...sanitized };
        updatedFields.push("brand_profile");
      }
      if (!updatedFields.length) return json(400, { error: "Provide at least one client field to update." });
      patch.updated_at = new Date().toISOString();
      const rows = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId), {
        method: "PATCH",
        body: JSON.stringify(patch),
        prefer: "return=representation"
      });
      if (!rows?.[0]) return json(409, { error: "Client changed before the update could be saved. Refresh and try again." });
      await audit(user.id, "marketing.client.updated", "workspace_client", clientId, { updated_fields: updatedFields });
      return json(200, { ok: true, client: rows[0], updated_fields: updatedFields, message: "Client profile updated." });
    }

    if (event.httpMethod === "POST" && body.action === "update_client_ai_mode") {
      const clientId = String(body.client_id || "");
      if (typeof body.approval_required !== "boolean") return json(400, { error: "Choose a valid AI control mode." });
      const client = await clientAccess(clientId, user.id, true);
      if (!client || client.status !== "active") return json(404, { error: "Client not found or access denied." });
      if (!["owner", "admin"].includes(client.role)) {
        return json(403, { error: "Only a workspace owner or admin can change the approval requirement.", code: "APPROVAL_ROLE_REQUIRED" });
      }
      const rows = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId), {
        method: "PATCH",
        body: JSON.stringify({ approval_required: body.approval_required }),
        prefer: "return=representation"
      });
      if (!rows?.[0]) return json(500, { error: "Could not save the AI control mode." });
      await audit(user.id, "marketing.client.ai_mode.updated", "workspace_client", clientId, {
        mode: body.approval_required ? "copilot_approval_required" : "autopilot_permission_gated"
      });
      return json(200, { client: { id: rows[0].id, approval_required: rows[0].approval_required } });
    }

    if (event.httpMethod === "POST" && body.action === "refresh_account") {
      const accountId = cleanText(body.account_id || body.id, 80);
      if (!accountId) return json(400, { error: "Account id is required." });
      const rows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) +
        "&select=id,client_id,platform,status,auth_method,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,refresh_expires_at,updated_at&limit=1");
      const account = rows?.[0];
      if (!account || !(await clientAccess(account.client_id, user.id, true))) {
        return json(404, { error: "Connected account not found or access denied." });
      }
      if (account.auth_method !== "oauth") {
        return json(400, { error: "Token refresh is only supported for OAuth-connected accounts." });
      }
      try {
        const refreshed = await refreshSocialAccountToken(account);
        await audit(user.id, "marketing.social_account.refreshed", "social_account", accountId, {
          client_id: account.client_id,
          platform: account.platform
        });
        return json(200, {
          ok: true,
          account_id: accountId,
          platform: account.platform,
          refreshed: true,
          token_expires_at: refreshed.token_expires_at,
          message: "OAuth access token refreshed."
        });
      } catch (error) {
        const credentialFailure = credentialFailureResponse(error);
        if (credentialFailure) return credentialFailure;
        if (isPermanentRefreshError(error)) {
          const changed = await markReauthRequired(accountId, "OAUTH_REAUTH_REQUIRED", account.updated_at).catch(() => false);
          if (!changed) return json(409, { error: "This account changed during token refresh. Refresh the account list and try again." });
          return json(401, { error: "OAuth token could not be refreshed. Please reconnect this account." });
        }
        return json(424, { error: cleanText(error.message || "Temporary OAuth refresh failure. Try again shortly.", 200) });
      }
    }

    if (event.httpMethod === "POST" && body.action === "verify_account") {
      const accountId = String(body.account_id || "");
      const rows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) +
        "&select=id,client_id,platform,external_account_id,account_name,account_handle,account_url,avatar_url,scopes,auth_method,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,refresh_expires_at,updated_at&limit=1");
      const account = rows?.[0];
      if (!account || !(await clientAccess(account.client_id, user.id, true))) return json(404, { error: "Connected account not found or access denied." });
      let credentials = decryptCredentialBundle(account.access_token_ciphertext);
      let refreshedBeforeVerify = false;

      if (account.auth_method === "oauth" && isTokenExpiringSoon(account.token_expires_at)) {
        try {
          const refreshed = await refreshSocialAccountToken(account);
          credentials = refreshed.credentials;
          refreshedBeforeVerify = true;
        } catch (refreshError) {
          const credentialFailure = credentialFailureResponse(refreshError);
          if (credentialFailure) return credentialFailure;
          if (isPermanentRefreshError(refreshError)) {
            const changed = await markReauthRequired(accountId, "OAUTH_REAUTH_REQUIRED", account.updated_at).catch(() => false);
            if (!changed) return json(409, { error: "This account changed during token refresh. Refresh the account list and try again." });
            return json(401, { error: "OAuth token expired and could not be refreshed. Reconnect this account." });
          }
          if (isTokenExpired(account.token_expires_at)) {
            return json(424, { error: "OAuth token is expired and refresh temporarily failed. Retry shortly or reconnect." });
          }
        }
      }

      let verified = null;

      if (account.platform === "telegram") {
        const token = credentials.bot_token || credentials.token || credentials.access_token;
        const chatId = credentials.chat_id || credentials.channel_id || account.external_account_id;
        if (!token || !chatId) return json(422, { error: "Telegram credentials need bot_token and chat_id (or channel_id)." });
        const base = "https://api.telegram.org/bot" + token + "/";
        const meResponse = await fetch(base + "getMe");
        const me = await meResponse.json().catch(() => ({}));
        if (!meResponse.ok || !me.ok) return json(422, { error: me.description || "Telegram bot token could not be verified." });
        const chatResponse = await fetch(base + "getChat?chat_id=" + encodeURIComponent(chatId));
        const chat = await chatResponse.json().catch(() => ({}));
        if (!chatResponse.ok || !chat.ok) return json(422, { error: chat.description || "Telegram bot cannot access the configured channel or chat." });
        const memberResponse = await fetch(base + "getChatMember?chat_id=" + encodeURIComponent(chat.result.id) + "&user_id=" + encodeURIComponent(me.result.id));
        const member = await memberResponse.json().catch(() => ({}));
        const status = member.result?.status;
        if (!memberResponse.ok || !member.ok || (chat.result.type === "channel" && (!["administrator", "creator"].includes(status) || member.result?.can_post_messages === false))) {
          return json(422, { error: "Add the Telegram bot as a channel administrator with permission to post, then verify again." });
        }
        verified = {
          external_account_id: String(chat.result.id),
          account_name: chat.result.title || chat.result.username || account.external_account_id,
          account_handle: chat.result.username ? "@" + chat.result.username : null,
          account_url: chat.result.username ? "https://t.me/" + chat.result.username : null
        };
      } else if (account.platform === "instagram") {
        const token = credentials.access_token || credentials.instagram_access_token || credentials.token;
        if (!token) return json(422, { error: "Instagram credentials need a valid access_token." });
        const loginType = String(credentials.login_type || "instagram_login").toLowerCase();
        const host = loginType === "facebook_login" ? "graph.facebook.com" : loginType === "instagram_login" ? "graph.instagram.com" : null;
        if (!host) return json(422, { error: "Set credentials.login_type to instagram_login or facebook_login." });
        const instagramUserId = String(credentials.instagram_user_id || credentials.ig_user_id || account.external_account_id || "");
        const version = String(process.env.META_GRAPH_API_VERSION || "v27.0").replace(/^v?/, "v");
        if (!instagramUserId || !/^v\d+\.\d+$/.test(version)) return json(422, { error: "A valid Instagram professional account ID and Meta Graph API version are required." });
        const profilePath = loginType === "instagram_login" ? "me?fields=user_id,username" : encodeURIComponent(instagramUserId) + "?fields=id,username,name,account_type,profile_picture_url";
        const response = await fetch("https://" + host + "/" + version + "/" + profilePath, {
          headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(20000)
        });
        const data = await response.json().catch(() => ({}));
        const returnedId = String(data.user_id || data.id || "");
        if (!response.ok || (returnedId && returnedId !== instagramUserId)) {
          if (response.status === 401) await markReauthRequired(accountId, "INSTAGRAM_TOKEN_INVALID", account.updated_at);
          return json(response.status === 401 ? 401 : 422, { error: data.error?.message || "Instagram professional account could not be verified. Check token, account ID and API permissions." });
        }
        verified = {
          external_account_id: instagramUserId,
          account_name: data.name || data.username || account.account_name,
          account_handle: data.username ? "@" + data.username : account.account_handle,
          account_url: data.username ? "https://www.instagram.com/" + encodeURIComponent(data.username) + "/" : account.account_url,
          avatar_url: data.profile_picture_url || account.avatar_url
        };
      } else if (account.platform === "facebook") {
        const token = credentials.access_token || credentials.token;
        if (!token) return json(422, { error: "Facebook Page credentials need a valid access_token." });
        const version = String(process.env.META_GRAPH_API_VERSION || "v24.0").replace(/^v?/, "v");
        if (!/^v\d+\.\d+$/.test(version)) return json(422, { error: "META_GRAPH_API_VERSION must look like v24.0." });
        const response = await fetch("https://graph.facebook.com/" + version + "/" + encodeURIComponent(account.external_account_id) + "?fields=id,name,picture", {
          headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(20000)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.id) {
          if (response.status === 401) await markReauthRequired(accountId, "FACEBOOK_PAGE_TOKEN_INVALID", account.updated_at);
          return json(response.status === 401 ? 401 : 422, { error: data.error?.message || "Facebook Page could not be verified. Check Page access and permissions." });
        }
        verified = {
          external_account_id: data.id,
          account_name: data.name || account.account_name,
          account_url: "https://www.facebook.com/" + data.id,
          avatar_url: data.picture?.data?.url || account.avatar_url
        };
      } else if (account.platform === "tiktok") {
        const token = credentials.access_token || credentials.token;
        if (!token) return json(422, { error: "TikTok connection needs a valid access token." });
        // username requires user.info.profile; OAuth normally grants only user.info.basic.
        const granted = Array.isArray(account.scopes) && account.scopes.length
          ? account.scopes
          : String(credentials.scope || "").split(/[ ,]+/);
        const fields = ["open_id", "display_name"];
        if (granted.includes("user.info.profile")) fields.push("username");
        fields.push("avatar_url");
        const response = await fetch("https://open.tiktokapis.com/v2/user/info/?fields=" + fields.join(","), { headers: { Authorization: "Bearer " + token } });
        const data = await response.json().catch(() => ({}));
        const profile = data.data?.user;
        if (!response.ok || !profile?.open_id) {
          if (["scope_not_authorized", "scope_permission_missed"].includes(data.error?.code)) {
            return json(422, { error: "TikTok did not grant a permission required to verify this account. Check the app permissions and reconnect.", code: "TIKTOK_SCOPE_NOT_AUTHORIZED" });
          }
          if (response.status === 401) await markReauthRequired(accountId, "TIKTOK_TOKEN_INVALID", account.updated_at);
          return json(response.status === 401 ? 401 : 422, { error: "TikTok account could not be verified." });
        }
        verified = {
          external_account_id: profile.open_id,
          account_name: profile.display_name || profile.username || account.account_name,
          account_handle: profile.username ? "@" + profile.username : account.account_handle || null,
          account_url: profile.username ? "https://www.tiktok.com/@" + profile.username : account.account_url || null,
          avatar_url: profile.avatar_url || account.avatar_url || null
        };
      } else if (account.platform === "threads") {
        const token = credentials.access_token || credentials.token;
        if (!token) return json(422, { error: "Threads connection needs a valid access token." });
        const response = await fetch("https://graph.threads.net/v1.0/me?fields=id,username,name,threads_profile_picture_url", { headers: { Authorization: "Bearer " + token } });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.id) {
          if (response.status === 401) await markReauthRequired(accountId, "THREADS_TOKEN_INVALID", account.updated_at);
          return json(response.status === 401 ? 401 : 422, { error: "Threads account could not be verified." });
        }
        verified = {
          external_account_id: String(data.id),
          account_name: data.name || data.username || account.account_name,
          account_handle: data.username ? "@" + data.username : null,
          account_url: data.username ? "https://www.threads.net/@" + data.username : null,
          avatar_url: data.threads_profile_picture_url || account.avatar_url
        };
      } else if (account.platform === "linkedin") {
        const token = credentials.access_token || credentials.token;
        if (!token) return json(422, { error: "LinkedIn connection needs a valid access token." });
        const response = await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: "Bearer " + token } });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.sub) {
          if (response.status === 401) await markReauthRequired(accountId, "LINKEDIN_TOKEN_INVALID", account.updated_at);
          return json(response.status === 401 ? 401 : 422, { error: "LinkedIn account could not be verified." });
        }
        verified = {
          external_account_id: String(data.sub),
          account_name: data.name || account.account_name,
          avatar_url: data.picture || account.avatar_url
        };
      } else if (account.platform === "x") {
        const token = credentials.access_token || credentials.token;
        if (!token) return json(422, { error: "X connection needs a valid access token." });
        const response = await fetch("https://api.x.com/2/users/me?user.fields=profile_image_url,username,name", { headers: { Authorization: "Bearer " + token } });
        const data = (await response.json().catch(() => ({}))).data;
        if (!response.ok || !data?.id) {
          if (response.status === 401) await markReauthRequired(accountId, "X_TOKEN_INVALID", account.updated_at);
          return json(response.status === 401 ? 401 : 422, { error: "X account could not be verified." });
        }
        verified = {
          external_account_id: String(data.id),
          account_name: data.name || data.username || account.account_name,
          account_handle: data.username ? "@" + data.username : null,
          account_url: data.username ? "https://x.com/" + data.username : null,
          avatar_url: data.profile_image_url || account.avatar_url
        };
      } else if (account.platform === "youtube") {
        const token = credentials.access_token || credentials.oauth_access_token;
        if (!token) return json(422, { error: "YouTube credentials need a valid OAuth access_token." });
        const response = await fetch("https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true", {
          headers: { Authorization: "Bearer " + token }
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.items?.length) {
          if (response.status === 401) await markReauthRequired(accountId, "YOUTUBE_TOKEN_INVALID", account.updated_at);
          return json(response.status === 401 ? 401 : 422, { error: data.error?.message || "YouTube channel could not be verified. Check OAuth scopes and account access." });
        }
        const channel = data.items[0];
        verified = {
          external_account_id: channel.id,
          account_name: channel.snippet?.title || account.external_account_id,
          account_url: "https://www.youtube.com/channel/" + channel.id
        };
      } else {
        return json(501, { error: "Verification adapter is not available for " + account.platform + " yet." });
      }

      const now = new Date().toISOString();
      const verifiedRows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) +
        "&client_id=eq." + encodeURIComponent(account.client_id), {
        method: "PATCH",
        body: JSON.stringify({ ...verified, status: "connected", last_verified_at: now, last_error_code: null, updated_at: now }),
        prefer: "return=representation"
      });
      if (!Array.isArray(verifiedRows) || verifiedRows.length !== 1) {
        return json(409, { error: "Connected account changed during verification. Refresh and verify again." });
      }
      await audit(user.id, "marketing.social_account.verified", "social_account", accountId, {
        client_id: account.client_id,
        platform: account.platform,
        token_refreshed: refreshedBeforeVerify
      });
      return json(200, {
        ok: true,
        account_id: accountId,
        platform: account.platform,
        token_refreshed: refreshedBeforeVerify,
        verified,
        message: refreshedBeforeVerify
          ? "OAuth token refreshed and platform account verified."
          : "Platform account and publishing access verified."
      });
    }

    if (event.httpMethod === "POST" && body.action === "connect_account") {
      const clientId = String(body.client_id || "");
      const client = await clientAccess(clientId, user.id, true);
      if (!client) return json(403, { error: "Client access denied. Workspace editor role or higher is required." });
      const existingAccounts = await rest("social_accounts?client_id=eq." + encodeURIComponent(clientId) +
        "&status=neq.disconnected&select=id,platform,external_account_id&limit=20");
      const externalIdCandidate = cleanText(body.external_account_id, 200);
      const platformCandidate = String(body.platform || "").toLowerCase();
      const isNewAccount = !(existingAccounts || []).some(row => String(row.platform).toLowerCase() === platformCandidate && String(row.external_account_id) === externalIdCandidate);
      if (isNewAccount && (existingAccounts || []).length > 0) {
        await requireFeatureAccess(client.workspace_id, "multi_account_management");
      }
      const platform = String(body.platform || "").toLowerCase();
      const accountName = cleanText(body.account_name, 160);
      const externalId = cleanText(body.external_account_id, 200);
      const credentials = body.credentials;
      if (!PLATFORMS.has(platform)) return json(400, { error: "Unsupported platform." });
      if (!accountName || !externalId) return json(400, { error: "Account name and platform account ID/handle are required." });
      if (!credentials || typeof credentials !== "object" || Array.isArray(credentials) || !Object.keys(credentials).length) {
        return json(400, { error: "Enter a credential object containing the token or API credentials." });
      }
      const encoded = JSON.stringify(credentials);
      if (Buffer.byteLength(encoded, "utf8") > 16000) return json(413, { error: "Credential bundle is too large (maximum 16 KB)." });
      const urlCheck = validateOptionalUrl(body.account_url);
      if (urlCheck.error) return json(400, { error: urlCheck.error });
      const encrypted = encrypt(credentials);
      const rows = await rest("social_accounts?on_conflict=client_id,platform,external_account_id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify({
          client_id: clientId,
          platform,
          external_account_id: externalId,
          account_name: accountName,
          account_handle: body.account_handle ? cleanText(body.account_handle, 120) : null,
          account_url: urlCheck.value,
          scopes: Array.isArray(body.scopes) ? body.scopes.map(x => String(x).slice(0, 120)).slice(0, 40) : [],
          access_token_ciphertext: encrypted,
          refresh_token_ciphertext: null,
          auth_method: "manual_token",
          credential_format: "json",
          credential_label: cleanText(body.credential_label || "User-provided credentials", 100) || "User-provided credentials",
          status: "connected",
          connected_by: user.id,
          connected_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
      });
      const row = rows?.[0];
      if (!row) throw new Error("Connected account could not be saved.");
      await audit(user.id, "marketing.social_account.connected", "social_account", row.id, { client_id: clientId, platform, auth_method: "manual_token" });
      return json(201, { account: safeAccount(row), message: "Credentials encrypted and stored. Platform permissions and token validity still need verification." });
    }

    if (event.httpMethod === "DELETE") {
      const accountId = String(body.id || "");
      if (!accountId) return json(400, { error: "Account id is required." });
      const rows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) + "&select=id,client_id,platform&limit=1");
      const account = rows?.[0];
      if (!account || !(await clientAccess(account.client_id, user.id, true))) return json(404, { error: "Connected account not found or access denied." });
      const accountFilter = "social_accounts?id=eq." + encodeURIComponent(accountId) + "&client_id=eq." + encodeURIComponent(account.client_id);
      const deleted = await rest(accountFilter, {
        method: "DELETE",
        prefer: "return=representation"
      }).catch(error => {
        if (!["23001", "23503"].includes(error.databaseCode)) throw error;
        // Posts already sent through this account keep their history, so the row stays:
        // the stored tokens are erased and the account is marked as disconnected.
        return rest(accountFilter, {
          method: "PATCH",
          body: JSON.stringify({
            status: "disconnected",
            access_token_ciphertext: encrypt({ disconnected: true }),
            refresh_token_ciphertext: null,
            token_expires_at: null,
            refresh_expires_at: null,
            scopes: [],
            last_error_code: null,
            updated_at: new Date().toISOString()
          }),
          prefer: "return=representation"
        });
      });
      if (!Array.isArray(deleted) || deleted.length !== 1) {
        return json(409, { error: "Connected account changed before it could be disconnected. Refresh and try again." });
      }
      await audit(user.id, "marketing.social_account.disconnected", "social_account", accountId, { client_id: account.client_id, platform: account.platform });
      return json(200, { ok: true, disconnected: true });
    }

    return json(400, { error: "Unsupported action." });
  } catch (error) {
    const credentialFailure = credentialFailureResponse(error);
    if (credentialFailure) return credentialFailure;
    console.error("Social account manager failed:", error.message);
    const status = error.status && error.status < 500 ? error.status : 500;
    return json(status, { error: status < 500 ? error.message : "Could not manage connected accounts. Check server encryption configuration.", code: error.code || undefined, upgrade: error.upgrade || undefined });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
