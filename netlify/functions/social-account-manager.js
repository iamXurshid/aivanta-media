const crypto = require("node:crypto");
const { json, rest, authenticate, audit, decryptCredentialBundle } = require("./_shared/aivanta");

const PLATFORMS = new Set(["instagram","facebook","threads","tiktok","youtube","telegram","linkedin","x"]);
const WRITE_ROLES = new Set(["owner","admin","editor"]);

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
function safeAccount(row) {
  return {
    id: row.id, client_id: row.client_id, platform: row.platform,
    external_account_id: row.external_account_id, account_name: row.account_name,
    account_handle: row.account_handle, account_url: row.account_url,
    avatar_url: row.avatar_url, scopes: row.scopes, status: row.status,
    auth_method: row.auth_method, credential_format: row.credential_format,
    credential_label: row.credential_label, token_expires_at: row.token_expires_at,
    last_verified_at: row.last_verified_at, last_error_code: row.last_error_code,
    connected_at: row.connected_at, updated_at: row.updated_at
  };
}
async function membership(workspaceId, userId, write = false) {
  const rows = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(workspaceId) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  const role = rows?.[0]?.role;
  return Boolean(role && (!write || WRITE_ROLES.has(role)));
}
async function clientAccess(clientId, userId, write = false) {
  const clients = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) +
    "&select=id,workspace_id,name,slug,status,timezone,brand_profile,approval_required&limit=1");
  const client = clients?.[0];
  if (!client || !(await membership(client.workspace_id, userId, write))) return null;
  return client;
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (!["GET","POST","DELETE"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });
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
      let accounts = [];
      for (const clientId of clientIds) {
        const rows = await rest("social_accounts?client_id=eq." + encodeURIComponent(clientId) +
          "&select=id,client_id,platform,external_account_id,account_name,account_handle,account_url,avatar_url,scopes,status,auth_method,credential_format,credential_label,token_expires_at,last_verified_at,last_error_code,connected_at,updated_at&order=platform.asc");
        accounts.push(...(rows || []));
      }
      return json(200, { clients, accounts });
    }

    let body;
    try { body = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "Request body must be valid JSON." }); }

    if (event.httpMethod === "POST" && body.action === "create_client") {
      const workspaceId = String(body.workspace_id || "");
      const name = String(body.name || "").trim().slice(0,160);
      const slug = String(body.slug || name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")).slice(0,160);
      if (!workspaceId || name.length < 2 || !/^[a-z0-9]+([_-][a-z0-9]+)*$/.test(slug)) return json(400, { error: "Valid workspace, client name and slug are required." });
      if (!(await membership(workspaceId, user.id, true))) return json(403, { error: "Workspace owner, admin or editor access is required." });
      const rows = await rest("workspace_clients", { method:"POST", body:JSON.stringify({
        workspace_id:workspaceId, name, slug, timezone:String(body.timezone || "UTC").slice(0,80),
        brand_profile:body.brand_profile && typeof body.brand_profile === "object" ? body.brand_profile : {},
        approval_required:body.approval_required !== false, created_by:user.id
      })});
      await audit(user.id,"marketing.client.created","workspace_client",rows[0]?.id,{workspace_id:workspaceId});
      return json(201,{client:rows[0]});
    }

    if (event.httpMethod === "POST" && body.action === "update_client_ai_mode") {
      const clientId = String(body.client_id || "");
      if (typeof body.approval_required !== "boolean") return json(400, { error: "Choose a valid AI control mode." });
      const client = await clientAccess(clientId, user.id, true);
      if (!client || client.status !== "active") return json(404, { error: "Client not found or access denied." });
      const rows = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId), {
        method: "PATCH",
        body: JSON.stringify({ approval_required: body.approval_required, updated_at: new Date().toISOString() }),
        prefer: "return=representation"
      });
      if (!rows?.[0]) return json(500, { error: "Could not save the AI control mode." });
      await audit(user.id, "marketing.client.ai_mode.updated", "workspace_client", clientId, {
        mode: body.approval_required ? "copilot_approval_required" : "autopilot_permission_gated"
      });
      return json(200, { client: { id: rows[0].id, approval_required: rows[0].approval_required } });
    }

    if (event.httpMethod === "POST" && body.action === "verify_account") {
      const accountId = String(body.account_id || "");
      const rows = await rest("social_accounts?id=eq." + encodeURIComponent(accountId) +
        "&select=id,client_id,platform,external_account_id,access_token_ciphertext&limit=1");
      const account = rows?.[0];
      if (!account || !(await clientAccess(account.client_id, user.id, true))) return json(404, { error: "Connected account not found or access denied." });
      const credentials = decryptCredentialBundle(account.access_token_ciphertext);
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
          if (response.status === 401) await rest("social_accounts?id=eq." + encodeURIComponent(accountId), {
            method: "PATCH", body: JSON.stringify({ status: "reauthorization_required", last_error_code: "INSTAGRAM_TOKEN_INVALID", updated_at: new Date().toISOString() }), prefer: "return=minimal"
          });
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
          if (response.status === 401) await rest("social_accounts?id=eq." + encodeURIComponent(accountId), {
            method: "PATCH", body: JSON.stringify({ status: "reauthorization_required", last_error_code: "FACEBOOK_PAGE_TOKEN_INVALID", updated_at: new Date().toISOString() }), prefer: "return=minimal"
          });
          return json(response.status === 401 ? 401 : 422, { error: data.error?.message || "Facebook Page could not be verified. Check Page access and permissions." });
        }
        verified = {
          external_account_id: data.id, account_name: data.name || account.account_name,
          account_url: "https://www.facebook.com/" + data.id,
          avatar_url: data.picture?.data?.url || account.avatar_url
        };
      } else if (account.platform === "tiktok") {
        const token = credentials.access_token || credentials.token;
        if (!token) return json(422, { error: "TikTok connection needs a valid access token." });
        const response = await fetch("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username,avatar_url", { headers:{Authorization:"Bearer "+token} });
        const data = await response.json().catch(()=>({}));
        const profile = data.data?.user;
        if (!response.ok || !profile?.open_id) return json(422,{error:"TikTok account could not be verified."});
        verified={external_account_id:profile.open_id,account_name:profile.display_name||profile.username||account.account_name,account_handle:profile.username?"@"+profile.username:null,account_url:profile.username?"https://www.tiktok.com/@"+profile.username:null,avatar_url:profile.avatar_url||account.avatar_url};
      } else if (account.platform === "threads") {
        const token = credentials.access_token || credentials.token;
        if (!token) return json(422,{error:"Threads connection needs a valid access token."});
        const response=await fetch("https://graph.threads.net/v1.0/me?fields=id,username,name,threads_profile_picture_url",{headers:{Authorization:"Bearer "+token}});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.id)return json(422,{error:"Threads account could not be verified."});
        verified={external_account_id:String(data.id),account_name:data.name||data.username||account.account_name,account_handle:data.username?"@"+data.username:null,account_url:data.username?"https://www.threads.net/@"+data.username:null,avatar_url:data.threads_profile_picture_url||account.avatar_url};
      } else if (account.platform === "linkedin") {
        const token=credentials.access_token||credentials.token;
        if(!token)return json(422,{error:"LinkedIn connection needs a valid access token."});
        const response=await fetch("https://api.linkedin.com/v2/userinfo",{headers:{Authorization:"Bearer "+token}});
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.sub)return json(422,{error:"LinkedIn account could not be verified."});
        verified={external_account_id:String(data.sub),account_name:data.name||account.account_name,avatar_url:data.picture||account.avatar_url};
      } else if (account.platform === "x") {
        const token=credentials.access_token||credentials.token;
        if(!token)return json(422,{error:"X connection needs a valid access token."});
        const response=await fetch("https://api.x.com/2/users/me?user.fields=profile_image_url,username,name",{headers:{Authorization:"Bearer "+token}});
        const data=(await response.json().catch(()=>({}))).data;
        if(!response.ok||!data?.id)return json(422,{error:"X account could not be verified."});
        verified={external_account_id:String(data.id),account_name:data.name||data.username||account.account_name,account_handle:data.username?"@"+data.username:null,account_url:data.username?"https://x.com/"+data.username:null,avatar_url:data.profile_image_url||account.avatar_url};
      } else if (account.platform === "youtube") {
        const token = credentials.access_token || credentials.oauth_access_token;
        if (!token) return json(422, { error: "YouTube credentials need a valid OAuth access_token." });
        const response = await fetch("https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true", {
          headers: { Authorization: "Bearer " + token }
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.items?.length) {
          if (response.status === 401) await rest("social_accounts?id=eq." + encodeURIComponent(accountId), {
            method: "PATCH", body: JSON.stringify({ status: "reauthorization_required", last_error_code: "YOUTUBE_TOKEN_INVALID", updated_at: new Date().toISOString() }), prefer: "return=minimal"
          });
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
      await rest("social_accounts?id=eq." + encodeURIComponent(accountId), {
        method: "PATCH",
        body: JSON.stringify({ ...verified, status: "connected", last_verified_at: now, last_error_code: null, updated_at: now }),
        prefer: "return=minimal"
      });
      await audit(user.id, "marketing.social_account.verified", "social_account", accountId, { client_id: account.client_id, platform: account.platform });
      return json(200, { ok: true, account_id: accountId, platform: account.platform, verified, message: "Platform account and publishing access verified." });
    }

    if (event.httpMethod === "POST" && body.action === "connect_account") {
      const clientId = String(body.client_id || "");
      const client = await clientAccess(clientId,user.id,true);
      if (!client) return json(403,{error:"Client access denied. Workspace editor role or higher is required."});
      const platform = String(body.platform || "").toLowerCase();
      const accountName = String(body.account_name || "").trim().slice(0,160);
      const externalId = String(body.external_account_id || "").trim().slice(0,200);
      const credentials = body.credentials;
      if (!PLATFORMS.has(platform)) return json(400,{error:"Unsupported platform."});
      if (!accountName || !externalId) return json(400,{error:"Account name and platform account ID/handle are required."});
      if (!credentials || typeof credentials !== "object" || Array.isArray(credentials) || !Object.keys(credentials).length) return json(400,{error:"Enter a credential object containing the token or API credentials."});
      const encoded = JSON.stringify(credentials);
      if (Buffer.byteLength(encoded,"utf8") > 16000) return json(413,{error:"Credential bundle is too large (maximum 16 KB)."});
      const encrypted = encrypt(credentials);
      const rows = await rest("social_accounts?on_conflict=client_id,platform,external_account_id",{
        method:"POST",
        headers:{Prefer:"resolution=merge-duplicates,return=representation"},
        body:JSON.stringify({
          client_id:clientId,platform,external_account_id:externalId,account_name:accountName,
          account_handle:body.account_handle ? String(body.account_handle).slice(0,160) : null,
          account_url:body.account_url ? String(body.account_url).slice(0,1000) : null,
          scopes:Array.isArray(body.scopes) ? body.scopes.map(x=>String(x).slice(0,120)).slice(0,40) : [],
          access_token_ciphertext:encrypted,refresh_token_ciphertext:null,
          auth_method:"manual_token",credential_format:"json",
          credential_label:String(body.credential_label || "User-provided credentials").slice(0,100),
          status:"connected",connected_by:user.id,connected_at:new Date().toISOString(),updated_at:new Date().toISOString()
        })
      });
      const row = rows?.[0];
      await audit(user.id,"marketing.social_account.connected","social_account",row?.id,{client_id:clientId,platform,auth_method:"manual_token"});
      return json(201,{account:row ? safeAccount(row) : null,message:"Credentials encrypted and stored. Platform permissions and token validity still need verification."});
    }

    if (event.httpMethod === "DELETE") {
      const accountId = String(body.id || "");
      if (!accountId) return json(400,{error:"Account id is required."});
      const rows = await rest("social_accounts?id=eq."+encodeURIComponent(accountId)+"&select=id,client_id,platform&limit=1");
      const account = rows?.[0];
      if (!account || !(await clientAccess(account.client_id,user.id,true))) return json(404,{error:"Connected account not found or access denied."});
      await rest("social_accounts?id=eq."+encodeURIComponent(accountId),{method:"DELETE",prefer:"return=minimal"});
      await audit(user.id,"marketing.social_account.disconnected","social_account",accountId,{client_id:account.client_id,platform:account.platform});
      return json(200,{ok:true,disconnected:true});
    }
    return json(400,{error:"Unsupported action."});
  } catch (error) {
    console.error("Social account manager failed:",error.message);
    const status = error.status && error.status < 500 ? error.status : 500;
    return json(status,{error:status < 500 ? error.message : "Could not manage connected accounts. Check server encryption configuration."});
  }
};
