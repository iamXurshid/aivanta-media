const crypto = require("node:crypto");
const { json, rest, authenticate, audit } = require("./_shared/aivanta");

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
