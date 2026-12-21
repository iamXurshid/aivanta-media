const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { resolveOAuthSiteOrigin } = require("./_shared/oauth-site-url");
"use strict";
const crypto=require("node:crypto");
const {json,rest,audit}=require("./_shared/aivanta");
function redirect(s){const site=resolveOAuthSiteOrigin();if(!site.ok)return json(503,{error:"Social account connection is not available on this site.",code:site.code});const u=new URL("/marketing-connections.html",site.origin);u.searchParams.set("social",s);return{statusCode:302,headers:{Location:u.toString(),"Cache-Control":"no-store","Referrer-Policy":"no-referrer"},body:""}}
function encrypt(v){const k=Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY||"","base64");if(k.length!==32)throw Error("Encryption key missing");const iv=crypto.randomBytes(12),c=crypto.createCipheriv("aes-256-gcm",k,iv),d=Buffer.concat([c.update(JSON.stringify(v),"utf8"),c.final()]);return["v1",iv.toString("base64"),c.getAuthTag().toString("base64"),d.toString("base64")].join(".")}
async function form(url,values,auth){const h={"Content-Type":"application/x-www-form-urlencoded"};if(auth)h.Authorization=auth;const r=await fetch(url,{method:"POST",headers:h,body:new URLSearchParams(values),signal:AbortSignal.timeout(30000)}),d=await r.json().catch(()=>({}));if(!r.ok||d.error||d.data?.error)throw Error("OAuth token exchange failed");return d}
async function get(url,token){const r=await fetch(url,{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(25000)}),d=await r.json().catch(()=>({}));if(!r.ok)throw Error("Could not read connected profile");return d}
async function tokenFor(p,code,s){
 const cfg={
 youtube:[process.env.YOUTUBE_CLIENT_ID,process.env.YOUTUBE_CLIENT_SECRET],
 tiktok:[process.env.TIKTOK_CLIENT_KEY,process.env.TIKTOK_CLIENT_SECRET],
 linkedin:[process.env.LINKEDIN_CLIENT_ID,process.env.LINKEDIN_CLIENT_SECRET],
 x:[process.env.X_CLIENT_ID,process.env.X_CLIENT_SECRET||""],
 threads:[process.env.THREADS_APP_ID,process.env.THREADS_APP_SECRET]
 }[p];if(!cfg?.[0]||(!cfg[1]&&p!=="x"))throw Error("Provider app missing");
 const common={code,redirect_uri:s.redirect_uri,grant_type:"authorization_code"};
 if(p==="youtube")return form("https://oauth2.googleapis.com/token",{...common,client_id:cfg[0],client_secret:cfg[1]});
 if(p==="tiktok"){const d=await form("https://open.tiktokapis.com/v2/oauth/token/",{...common,client_key:cfg[0],client_secret:cfg[1]});return d?.data||d;}
 if(p==="linkedin")return form("https://www.linkedin.com/oauth/v2/accessToken",{...common,client_id:cfg[0],client_secret:cfg[1]});
 if(p==="x"){const values={...common,code_verifier:s.code_verifier};if(!cfg[1])values.client_id=cfg[0];return form("https://api.x.com/2/oauth2/token",values,cfg[1]?"Basic "+Buffer.from(cfg[0]+":"+cfg[1]).toString("base64"):null);}
 const short=await form("https://graph.threads.net/oauth/access_token",{...common,client_id:cfg[0],client_secret:cfg[1]});
 const long=await get("https://graph.threads.net/access_token?grant_type=th_exchange_token&client_secret="+encodeURIComponent(cfg[1])+"&access_token="+encodeURIComponent(short.access_token),short.access_token);
 return{...long,user_id:short.user_id};
}
async function profile(p,t){
 if(p==="youtube"){const d=await get("https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true",t),a=d.items?.[0];if(!a)throw Error("No YouTube channel found");return{id:a.id,name:a.snippet?.title,url:"https://www.youtube.com/channel/"+a.id,avatar:a.snippet?.thumbnails?.default?.url}}
 if(p==="tiktok"){const d=await get("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username,avatar_url",t),a=d.data?.user;if(!a?.open_id)throw Error("TikTok profile not found");return{id:a.open_id,name:a.display_name||a.username,url:a.username?"https://www.tiktok.com/@"+a.username:null,handle:a.username?"@"+a.username:null,avatar:a.avatar_url}}
 if(p==="linkedin"){const a=await get("https://api.linkedin.com/v2/userinfo",t);if(!a.sub)throw Error("LinkedIn profile not found");return{id:a.sub,name:a.name||"LinkedIn",avatar:a.picture}}
 if(p==="x"){const a=(await get("https://api.x.com/2/users/me?user.fields=profile_image_url,username,name",t)).data;if(!a?.id)throw Error("X profile not found");return{id:a.id,name:a.name||a.username,handle:a.username?"@"+a.username:null,url:a.username?"https://x.com/"+a.username:null,avatar:a.profile_image_url}}
 const a=await get("https://graph.threads.net/v1.0/me?fields=id,username,name,threads_profile_picture_url",t);if(!a.id)throw Error("Threads profile not found");return{id:a.id,name:a.name||a.username,handle:a.username?"@"+a.username:null,url:a.username?"https://www.threads.net/@"+a.username:null,avatar:a.threads_profile_picture_url};
}
exports.handler=async e=>{
 if(e.httpMethod!=="GET")return json(405,{error:"Method not allowed"});
 const q=new URLSearchParams(e.rawQuery||new URLSearchParams(e.queryStringParameters||{}).toString());
 if(q.has("error"))return redirect("denied");const code=q.get("code"),state=q.get("state");if(!code||!state)return redirect("error");
 try{
  const hash=crypto.createHash("sha256").update(state).digest("hex");
  const rows=await rest("social_oauth_states?state_hash=eq."+hash+"&used_at=is.null&expires_at=gt."+encodeURIComponent(new Date().toISOString())+"&select=state_hash,user_id,client_id,provider,redirect_uri,code_verifier&limit=1");
  const s=rows?.[0];if(!s)return redirect("expired");
  const consumed=await rest("social_oauth_states?state_hash=eq."+hash+"&used_at=is.null",{method:"PATCH",body:JSON.stringify({used_at:new Date().toISOString()})});if(!consumed?.length)return redirect("expired");
  const c=(await rest("workspace_clients?id=eq."+encodeURIComponent(s.client_id)+"&select=id,workspace_id,status&limit=1"))?.[0];if(!c||c.status!=="active")throw Error("Client inactive");
  const m=(await rest("workspace_members?workspace_id=eq."+encodeURIComponent(c.workspace_id)+"&user_id=eq."+encodeURIComponent(s.user_id)+"&select=role&limit=1"))?.[0];if(!["owner","admin","editor"].includes(m?.role))throw Error("Membership changed");
  const t=await tokenFor(s.provider,code,s);if(!t?.access_token)throw Error("OAuth token missing");const a=await profile(s.provider,t.access_token),expires=t.expires_in?new Date(Date.now()+Number(t.expires_in)*1000).toISOString():null;
  const bundle={access_token:t.access_token,token_type:t.token_type||"Bearer",provider:s.provider,scope:t.scope||"",open_id:t.open_id||null};
  const saved=await rest("social_accounts?on_conflict=client_id,platform,external_account_id",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=representation"},body:JSON.stringify({client_id:s.client_id,platform:s.provider,external_account_id:String(a.id),account_name:String(a.name||s.provider).slice(0,160),account_handle:a.handle||null,account_url:a.url||null,avatar_url:a.avatar||null,scopes:String(t.scope||"").split(/[ ,]+/).filter(Boolean),access_token_ciphertext:encrypt(bundle),refresh_token_ciphertext:t.refresh_token?encrypt({refresh_token:t.refresh_token}):null,token_expires_at:expires,refresh_expires_at:t.refresh_expires_in?new Date(Date.now()+Number(t.refresh_expires_in)*1000).toISOString():null,auth_method:"oauth",credential_format:"oauth_bundle",credential_label:"Secure sign-in",status:"connected",connected_by:s.user_id,connected_at:new Date().toISOString(),updated_at:new Date().toISOString()})});
  if(!saved?.[0])throw Error("Account save failed");await audit(s.user_id,"marketing.social_account.connected","social_account",saved[0].id,{client_id:s.client_id,platform:s.provider,auth_method:"oauth"});return redirect("connected");
 }catch(err){console.error("Social OAuth callback:",err.message);return redirect("error")}
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
