import { assertProductionSupabaseUrl } from "./production-supabase-origin.mjs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { encryptTokenValue, decryptTokenValue } = require("../netlify/functions/_shared/token-value-crypto.js");
// AIVANTA X News Publisher Agent
// Publishes one image-led news teaser with a link to the full AIVANTA article.
// Required GitHub secrets: GEMINI_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
// X_CLIENT_ID, X_CLIENT_SECRET, X_REFRESH_TOKEN (OAuth 2.0 user context).
const base=(process.env.SUPABASE_URL||"").replace(/\/+$/,"");
const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
for(const name of ["GEMINI_API_KEY","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","X_CLIENT_ID","X_REFRESH_TOKEN"]){if(!process.env[name])throw new Error("Missing required secret: "+name)}
// Production-only: never publish to the real X account from a non-production Supabase project.
assertProductionSupabaseUrl("X news publishing");
const headers={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
async function db(path,options={}){const r=await fetch(base+"/rest/v1/"+path,{...options,headers:{...headers,Prefer:"return=representation",...(options.headers||{})},signal:AbortSignal.timeout(20000)});const t=await r.text();if(!r.ok)throw new Error("Supabase "+r.status+": "+t.slice(0,500));return t?JSON.parse(t):null}
async function startAgentRun(){
 const workspaces=await db("workspaces?slug=eq.aivanta&select=id&limit=1"),workspaceId=workspaces?.[0]?.id;
 if(!workspaceId)throw new Error("AIVANTA workspace is missing; apply the Agent Manager migration first.");
 let rows=await db("ai_agents?workspace_id=eq."+workspaceId+"&agent_key=eq.x-news-publisher&select=id,status&limit=1"),agent=rows?.[0];
 if(agent&&agent.status!=="active"){console.log("X News Publisher Agent is paused; no posts will be sent.");return null}
 if(!agent){rows=await db("ai_agents",{method:"POST",body:JSON.stringify({workspace_id:workspaceId,agent_key:"x-news-publisher",name:"X News Publisher",module:"distribution",description:"Creates concise image-led X news posts that drive readers to full AIVANTA articles. Never publishes video.",provider:"gemini",model:"gemini-3.8-flash",config:{managed_workflow:true,system_prompt:"Write factual news teasers that drive clicks to the full article."},status:"active"})});agent=rows?.[0]}
 if(!agent?.id)throw new Error("Could not initialize X News Publisher Agent.");
 const runs=await db("agent_runs",{method:"POST",body:JSON.stringify({workspace_id:workspaceId,agent_id:agent.id,trigger_type:"schedule",status:"running",started_at:new Date().toISOString(),worker_id:"github-actions:x-news-publisher",provider:"gemini",model:"gemini-3.8-flash",input_summary:{workflow:"x-image-news-distribution",max_posts:1}})});
 return {workspaceId,agentId:agent.id,runId:runs?.[0]?.id};
}
async function finish(ctx,status,output,error){if(!ctx?.runId)return;try{await db("agent_runs?id=eq."+ctx.runId,{method:"PATCH",body:JSON.stringify({status,output_summary:output,error_code:error?"X_PUBLISH_FAILED":null,error_message:error?String(error).slice(0,900):null,finished_at:new Date().toISOString()})})}catch(e){console.warn("Agent run tracking failed:",e.message)}}
async function xToken(){
 const cached=await db("video_platform_tokens?platform=eq.x&select=access_token,refresh_token,expires_at&limit=1");
 let token=cached?.[0],access=token?.access_token?decryptTokenValue(token.access_token):null,refresh=token?.refresh_token?decryptTokenValue(token.refresh_token):process.env.X_REFRESH_TOKEN;
 if(!access||!token?.expires_at||Date.parse(token.expires_at)<Date.now()+5*60*1000){
  const body=new URLSearchParams({grant_type:"refresh_token",refresh_token:refresh,client_id:process.env.X_CLIENT_ID});
  const auth=process.env.X_CLIENT_SECRET?"Basic "+Buffer.from(process.env.X_CLIENT_ID+":"+process.env.X_CLIENT_SECRET).toString("base64"):null;
  const response=await fetch("https://api.x.com/2/oauth2/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",...(auth?{Authorization:auth}:{})},body,signal:AbortSignal.timeout(30000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.access_token)throw new Error("X token refresh failed: "+JSON.stringify(data).slice(0,700));
  access=data.access_token;refresh=data.refresh_token||refresh;
  await db("video_platform_tokens?on_conflict=platform",{method:"POST",headers:{"Content-Type":"application/json",Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({platform:"x",access_token:encryptTokenValue(access),refresh_token:encryptTokenValue(refresh),expires_at:new Date(Date.now()+(data.expires_in||7200)*1000).toISOString(),updated_at:new Date().toISOString()})});
 }
 return access;
}
async function makePostText(article,url){
 const prompt="Write ONE compelling but accurate X post for AIVANTA news. Maximum 210 characters before the URL. No hashtags unless essential. No invented facts, no clickbait that exaggerates, no fake numbers. Mention what happened and why it matters. The linked article contains the full story. Return ONLY the post text.\n\nTITLE: "+article.title+"\nEXCERPT: "+(article.excerpt||"")+"\nARTICLE: "+String(article.body||"").slice(0,5000);
 const response=await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key="+encodeURIComponent(process.env.GEMINI_API_KEY),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{temperature:0.35,maxOutputTokens:120}}),signal:AbortSignal.timeout(45000)});
 const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error("Gemini teaser generation "+response.status+": "+JSON.stringify(data).slice(0,500));
 const text=data.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("").trim();if(!text)throw new Error("Gemini returned an empty X teaser.");
 return text.replace(/^["']|["']$/g,"").replace(/\s+/g," ").slice(0,220);
}
async function uploadImage(access,imageUrl){
 const u=new URL(imageUrl);if(!["https:","http:"].includes(u.protocol))throw new Error("Invalid article image URL.");
 const r=await fetch(u,{signal:AbortSignal.timeout(30000),headers:{"user-agent":"AIVANTA-X-NewsPublisher/1.0"}});if(!r.ok)throw new Error("Article image download failed: HTTP "+r.status);
 const type=(r.headers.get("content-type")||"").split(";")[0].toLowerCase();if(!["image/jpeg","image/png","image/webp"].includes(type))throw new Error("Unsupported X image type: "+type);
 const bytes=Buffer.from(await r.arrayBuffer());if(!bytes.length||bytes.length>5*1024*1024)throw new Error("X image must be between 1 byte and 5 MB.");
 const form=new FormData();form.append("media",new Blob([bytes],{type}),"aivanta-news."+({ "image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[type]));
 form.append("media_category","tweet_image");
 const response=await fetch("https://api.x.com/2/media/upload",{method:"POST",headers:{Authorization:"Bearer "+access},body:form,signal:AbortSignal.timeout(60000)});
 const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error("X media upload "+response.status+": "+JSON.stringify(data).slice(0,700));
 const id=data.data?.id||data.data?.media_id_string||data.media_id_string;if(!id)throw new Error("X did not return an uploaded media ID.");return String(id);
}
async function main(){
 const ctx=await startAgentRun();if(!ctx)return;
 let reservation=null;
 try{
  const articles=await db("articles?status=eq.published&select=id,title,slug,excerpt,body,image_url,category,published_at,source_urls&order=published_at.desc&limit=40");
  const existing=await db("x_publications?select=article_id,status&limit=1000");
  const done=new Set((existing||[]).filter(x=>["publishing","published"].includes(x.status)).map(x=>x.article_id));
  const article=articles.find(a=>!done.has(a.id)&&a.image_url&&a.slug);
  if(!article){await finish(ctx,"succeeded",{checked:articles.length,published:0,reason:"No new published article with an image is ready."});console.log("No eligible article (article must be published and have image_url).");return}
  const permalink="https://aivanta-news.netlify.app/article.html?slug="+encodeURIComponent(article.slug);
  const prior=(existing||[]).find(x=>x.article_id===article.id&&x.status==="failed");
  const rows=prior
   ? await db("x_publications?article_id=eq."+article.id,{method:"PATCH",body:JSON.stringify({status:"publishing",article_url:permalink,attempts:(prior.attempts||0)+1,error:null,started_at:new Date().toISOString(),updated_at:new Date().toISOString()})})
   : await db("x_publications",{method:"POST",body:JSON.stringify({article_id:article.id,status:"publishing",article_url:permalink,attempts:1,started_at:new Date().toISOString()})});
  reservation=rows?.[0];if(!reservation)throw new Error("Could not reserve article for X publishing.");
  const access=await xToken(),mediaId=await uploadImage(access,article.image_url),teaser=await makePostText(article,permalink);
  const postText=(teaser+"\n\n"+permalink).slice(0,280);
  const response=await fetch("https://api.x.com/2/tweets",{method:"POST",headers:{Authorization:"Bearer "+access,"Content-Type":"application/json"},body:JSON.stringify({text:postText,media:{media_ids:[mediaId]}}),signal:AbortSignal.timeout(30000)});
  const result=await response.json().catch(()=>({}));if(!response.ok||!result.data?.id)throw new Error("X post creation "+response.status+": "+JSON.stringify(result).slice(0,900));
  const postId=result.data.id,postUrl="https://x.com/i/web/status/"+postId;
  await db("x_publications?id=eq."+reservation.id,{method:"PATCH",body:JSON.stringify({status:"published",x_post_id:postId,permalink:postUrl,published_at:new Date().toISOString(),updated_at:new Date().toISOString()})});
  await finish(ctx,"succeeded",{article_id:article.id,post_id:postId,permalink:postUrl,published:1});
  console.log("Published X news post:",postUrl);
 }catch(error){
  if(reservation?.id){try{await db("x_publications?id=eq."+reservation.id,{method:"PATCH",body:JSON.stringify({status:"failed",error:String(error).slice(0,900),updated_at:new Date().toISOString()})})}catch{}}
  await finish(ctx,"failed",{published:0},error);throw error;
 }
}
main().catch(error=>{console.error("AIVANTA X Publisher failed:",error.message);process.exitCode=1});
