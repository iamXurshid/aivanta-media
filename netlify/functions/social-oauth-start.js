const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { resolveOAuthSiteOrigin } = require("./_shared/oauth-site-url");
"use strict";
const crypto=require("node:crypto");
const {json,rest,authenticate,audit}=require("./_shared/aivanta");
const P={
 youtube:{id:()=>process.env.YOUTUBE_CLIENT_ID,secret:()=>process.env.YOUTUBE_CLIENT_SECRET,url:"https://accounts.google.com/o/oauth2/v2/auth",scopes:["https://www.googleapis.com/auth/youtube.upload","https://www.googleapis.com/auth/youtube.readonly","https://www.googleapis.com/auth/yt-analytics.readonly"],extra:{access_type:"offline",prompt:"consent",include_granted_scopes:"true"}},
 tiktok:{id:()=>process.env.TIKTOK_CLIENT_KEY,secret:()=>process.env.TIKTOK_CLIENT_SECRET,url:"https://www.tiktok.com/v2/auth/authorize/",scopes:["user.info.basic","video.publish","video.upload"],sep:","},
 linkedin:{id:()=>process.env.LINKEDIN_CLIENT_ID,secret:()=>process.env.LINKEDIN_CLIENT_SECRET,url:"https://www.linkedin.com/oauth/v2/authorization",scopes:["openid","profile","w_member_social"]},
 x:{id:()=>process.env.X_CLIENT_ID,secret:()=>process.env.X_CLIENT_SECRET||"",url:"https://x.com/i/oauth2/authorize",scopes:["tweet.read","tweet.write","users.read","media.write","offline.access"],pkce:true},
 threads:{id:()=>process.env.THREADS_APP_ID,secret:()=>process.env.THREADS_APP_SECRET,url:"https://threads.net/oauth/authorize",scopes:["threads_basic","threads_content_publish","threads_manage_insights"],sep:","}
};
exports.handler=async e=>{
 if(e.httpMethod==="OPTIONS")return json(204,{});
 if(e.httpMethod!=="POST")return json(405,{error:"Method not allowed."});
 try{
  const auth=await authenticate(e);if(auth.error)return auth.error;
  let b;try{b=JSON.parse(e.body||"{}")}catch{return json(400,{error:"Invalid request."})}
  const provider=String(b.provider||"").toLowerCase(),clientId=String(b.client_id||""),oauthEnvironment=provider==="tiktok"&&b.environment==="sandbox"?"sandbox":"production",c=P[provider];
  if(!c||!clientId)return json(400,{error:"Choose a platform and client."});
  const client=(await rest("workspace_clients?id=eq."+encodeURIComponent(clientId)+"&select=id,workspace_id,status&limit=1"))?.[0];
  if(!client||client.status!=="active")return json(404,{error:"Client not found."});
  const member=(await rest("workspace_members?workspace_id=eq."+encodeURIComponent(client.workspace_id)+"&user_id=eq."+encodeURIComponent(auth.user.id)+"&select=role&limit=1"))?.[0];
  if(!["owner","admin","editor"].includes(member?.role))return json(403,{error:"You cannot connect accounts for this client."});
  const id=provider==="tiktok"?(oauthEnvironment==="sandbox"?process.env.TIKTOK_SANDBOX_CLIENT_KEY:process.env.TIKTOK_CLIENT_KEY):c.id(),secret=provider==="tiktok"?(oauthEnvironment==="sandbox"?process.env.TIKTOK_SANDBOX_CLIENT_SECRET:process.env.TIKTOK_CLIENT_SECRET):c.secret();if(!id||(!secret&&provider!=="x"))return json(503,{error:provider==="tiktok"&&oauthEnvironment==="sandbox"?"TikTok Sandbox credentials are not configured yet. Add TIKTOK_SANDBOX_CLIENT_KEY and TIKTOK_SANDBOX_CLIENT_SECRET in Netlify.":"This connection is not configured yet. Please try another platform."});
  const site=resolveOAuthSiteOrigin();
  if(!site.ok)return json(503,{error:"Social account connection is not available on this site.",code:site.code});
  const base=site.origin;
  const redirectUri=new URL("/.netlify/functions/social-oauth-callback",base).toString();
  const state=crypto.randomBytes(32).toString("base64url"),hash=crypto.createHash("sha256").update(state).digest("hex");
  const verifier=c.pkce?crypto.randomBytes(48).toString("base64url"):null;
  await rest("social_oauth_states",{method:"POST",body:JSON.stringify({state_hash:hash,user_id:auth.user.id,client_id:clientId,provider:provider==="tiktok"&&oauthEnvironment==="sandbox"?"tiktok_sandbox":provider,redirect_uri:redirectUri,code_verifier:verifier,expires_at:new Date(Date.now()+600000).toISOString()})});
  const u=new URL(c.url);u.searchParams.set(provider==="tiktok"?"client_key":"client_id",id);u.searchParams.set("redirect_uri",redirectUri);u.searchParams.set("response_type","code");u.searchParams.set("state",state);u.searchParams.set("scope",c.scopes.join(c.sep||" "));
  if(c.pkce){u.searchParams.set("code_challenge",crypto.createHash("sha256").update(verifier).digest("base64url"));u.searchParams.set("code_challenge_method","S256")}
  for(const [k,v] of Object.entries(c.extra||{}))u.searchParams.set(k,v);
  await audit(auth.user.id,"social.oauth.started","workspace_client",clientId,{provider});
  return json(200,{authorization_url:u.toString()});
 }catch(err){console.error("Social OAuth start:",err.message);return json(500,{error:"Could not start the secure connection. Please try again."})}
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
