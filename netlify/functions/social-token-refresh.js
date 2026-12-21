const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { withWorkerAuth } = require("./_shared/internal-trigger-auth");
"use strict";
const crypto=require("node:crypto");
const {rest,decryptCredentialBundle}=require("./_shared/aivanta");
const {
  claimAccountRefreshLease,
  releaseAccountRefreshLease,
  buildFencedAccountFilter,
  safeMarkReauthorizationRequired
}=require("./_shared/oauth-token-refresh");

function encryptionKey(){const key=Buffer.from(process.env.AIVANTA_TOKEN_ENCRYPTION_KEY||"","base64");if(key.length!==32)throw new Error("Token encryption key is not configured.");return key;}
function encrypt(value){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv("aes-256-gcm",encryptionKey(),iv),data=Buffer.concat([cipher.update(JSON.stringify(value),"utf8"),cipher.final()]);return["v1",iv.toString("base64"),cipher.getAuthTag().toString("base64"),data.toString("base64")].join(".");}
async function postForm(url,values,headers={}){const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",...headers},body:new URLSearchParams(values),signal:AbortSignal.timeout(25000)});const data=await response.json().catch(()=>({}));if(!response.ok||data.error) {const error=new Error(String(data.error_description||data.error||"Provider token refresh failed."));error.status=response.status;error.code=data.error;throw error;}return data;}
async function refreshAccount(row,leaseToken){
 const bundle=decryptCredentialBundle(row.access_token_ciphertext);
 const savedRefresh=row.refresh_token_ciphertext?decryptCredentialBundle(row.refresh_token_ciphertext):null;
 const refreshToken=savedRefresh?.refresh_token||bundle.refresh_token||null;
 const provider=row.platform;let next;
 if(provider==="youtube"){
  if(!refreshToken)throw Object.assign(new Error("Reauthorization required"),{reauthorize:true});
  next=await postForm("https://oauth2.googleapis.com/token",{client_id:process.env.YOUTUBE_CLIENT_ID,client_secret:process.env.YOUTUBE_CLIENT_SECRET,refresh_token:refreshToken,grant_type:"refresh_token"});
 }else if(provider==="tiktok"){
  if(!refreshToken)throw Object.assign(new Error("Reauthorization required"),{reauthorize:true});
  next=await postForm("https://open.tiktokapis.com/v2/oauth/token/",{client_key:process.env.TIKTOK_CLIENT_KEY,client_secret:process.env.TIKTOK_CLIENT_SECRET,grant_type:"refresh_token",refresh_token:refreshToken});
  next=next.data||next;
 }else if(provider==="x"){
  if(!refreshToken)throw Object.assign(new Error("Reauthorization required"),{reauthorize:true});
  const id=process.env.X_CLIENT_ID,secret=process.env.X_CLIENT_SECRET||"";
  if(!id)throw new Error("X OAuth app is not configured.");
  const headers=secret?{Authorization:"Basic "+Buffer.from(id+":"+secret).toString("base64")}:{};
  next=await postForm("https://api.x.com/2/oauth2/token",{grant_type:"refresh_token",refresh_token:refreshToken,...(!secret?{client_id:id}:{})},headers);
 }else if(provider==="linkedin"){
  if(!refreshToken)throw Object.assign(new Error("Reauthorization required"),{reauthorize:true});
  next=await postForm("https://www.linkedin.com/oauth/v2/accessToken",{grant_type:"refresh_token",refresh_token:refreshToken,client_id:process.env.LINKEDIN_CLIENT_ID,client_secret:process.env.LINKEDIN_CLIENT_SECRET});
 }else if(provider==="threads"){
  if(!bundle.access_token)throw Object.assign(new Error("Reauthorization required"),{reauthorize:true});
  const url=new URL("https://graph.threads.net/refresh_access_token");url.searchParams.set("grant_type","th_refresh_token");url.searchParams.set("access_token",bundle.access_token);
  const response=await fetch(url,{signal:AbortSignal.timeout(25000)}),data=await response.json().catch(()=>({}));
  if(!response.ok||!data.access_token){const error=new Error("Threads token refresh failed.");error.status=response.status;throw error;}next=data;
 }else{
  throw Object.assign(new Error("Provider refresh is not supported."),{reauthorize:true});
 }
 if(!next?.access_token)throw new Error("Provider did not return a new access token.");
 const updatedBundle={...bundle,access_token:next.access_token,token_type:next.token_type||bundle.token_type||"Bearer",scope:next.scope||bundle.scope||""};
 const expiresIn=Number(next.expires_in||0);
 if(!expiresIn)throw new Error("Provider did not return token expiry.");
 const patch={access_token_ciphertext:encrypt(updatedBundle),token_expires_at:new Date(Date.now()+expiresIn*1000).toISOString(),status:"connected",last_error_code:null,updated_at:new Date().toISOString()};
 if(next.refresh_token){patch.refresh_token_ciphertext=encrypt({refresh_token:next.refresh_token});}
 if(next.refresh_expires_in)patch.refresh_expires_at=new Date(Date.now()+Number(next.refresh_expires_in)*1000).toISOString();
 const filter=buildFencedAccountFilter(row,leaseToken);
 const updated=await rest("social_accounts?"+filter,{method:"PATCH",body:JSON.stringify(patch),prefer:"return=representation"});
 if(Array.isArray(updated)&&updated.length===0&&(leaseToken||row.updated_at))return "skipped";
 return "refreshed";
}
async function runSocialTokenRefresh(options = {}) {
 const timeBudgetMs=typeof options?.timeBudgetMs==="number"&&options.timeBudgetMs>0?options.timeBudgetMs:null;
 const deadline=timeBudgetMs?Date.now()+timeBudgetMs:null;
 const leaseOptions={bypassInProcessLock:Boolean(options?.bypassInProcessLock)};
 const result={checked:0,refreshed:0,reauthorization_required:0,failed:0,skipped:0,deferred:0};
 try{
  if(!process.env.SUPABASE_URL||!process.env.SUPABASE_SERVICE_ROLE_KEY)throw new Error("Database configuration is missing.");
  encryptionKey();
  const cutoff=new Date(Date.now()+7*24*60*60*1000).toISOString();
  const rows=await rest("social_accounts?platform=in.(youtube,tiktok,threads,linkedin,x)&status=eq.connected&auth_method=eq.oauth&token_expires_at=not.is.null&token_expires_at=lt."+encodeURIComponent(cutoff)+"&select=id,client_id,platform,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,updated_at&order=token_expires_at.asc&limit=500");
  for(const row of rows||[]){
   if(deadline&&(deadline-Date.now())<4000){result.deferred++;continue;}
   result.checked++;
   let claim=null;
   try{
    claim=await claimAccountRefreshLease(row.id,row.access_token_ciphertext,leaseOptions);
    if(!claim.claimed){result.skipped++;continue;}
    const status=await refreshAccount(row,claim.leaseToken);
    result[status]=(result[status]||0)+1;
   }catch(error){
    if(error.reauthorize||error.code==="invalid_grant"||error.code==="invalid_token"){
     const outcome=await safeMarkReauthorizationRequired(row,claim?.leaseToken||null,"OAUTH_REAUTH_REQUIRED").catch(()=>({marked:false}));
     if(outcome.marked){result.reauthorization_required++;}
     else{result.skipped++;}
    }else{
     result.failed++;console.error("OAuth refresh failed for account",row.id,row.platform,error.message);
     const filter=buildFencedAccountFilter(row,claim?.leaseToken||null);
     await rest("social_accounts?"+filter,{method:"PATCH",body:JSON.stringify({last_error_code:"OAUTH_REFRESH_TEMPORARY_FAILURE",updated_at:new Date().toISOString()}),prefer:"return=minimal"}).catch(()=>{});
    }
   }finally{
    if(claim)await releaseAccountRefreshLease(row.id,claim);
   }
  }
 }catch(error){result.failed++;console.error("Social token refresh engine failed:",error.message);}
 console.log("Social token refresh summary:",JSON.stringify(result));
 return{statusCode:200,body:JSON.stringify({ok:result.failed===0,...result})};
}

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.runWorker = withRuntimeGuard(runSocialTokenRefresh);
exports.handler = withRuntimeGuard(withWorkerAuth("social-token-refresh", runSocialTokenRefresh));
