const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { reserveUsage, releaseUsage, reserveAiRequest } = require("./_shared/usage-limits");
const crypto=require("node:crypto");
const {json,rest,authenticate,audit}=require("./_shared/aivanta");
const {withObservability,logger,errorFields}=require("./_shared/observability");
const {isClientOwnedPath,encodeStoragePath,clampSignedUrlTtl,resolveSignedStorageUrl,PREVIEW_TTL_SECONDS}=require("./_shared/storage-security");
const {expandVideoScenes}=require("./_shared/video-shots");
const {prepareUserMediaUpload,registerUserMediaUpload}=require("./_shared/creative-upload");
const {estimateAiCostUsd,actualAiCostUsd,getAiProviderRate,getElevenLabsVideoRate,reserveAiCost,settleAiCost,releaseAiCost,releaseConfirmedVideoCost,markAiCostUncertain}=require("./_shared/ai-cost-guard");
const MODEL=process.env.AIVANTA_STRATEGY_MODEL||"gemini-3.8-flash";
const IMAGE_MODEL=process.env.AIVANTA_IMAGE_MODEL||"gemini-3.1-flash-image";
const VIDEO_MODEL=process.env.AIVANTA_VIDEO_MODEL||"veo-3.1-fast-generate-001";
const BUCKET="aivanta-creative-assets";
const WRITE_ROLES=new Set(["owner","admin","editor"]);
const APPROVER_ROLES=new Set(["owner","admin"]);
const IMAGE_ASPECT_RATIOS=new Set(["1:1","4:5","9:16","16:9"]);
const FAILED_VIDEO_STATES=new Set(["failed","timeout","model_error","moderated","invalid_parameters","dependency_failed","charging_failed","internal_error"]);
async function getClient(id,userId,write=false){
 const rows=await rest("workspace_clients?id=eq."+encodeURIComponent(id)+"&select=id,workspace_id,name,brand_profile&limit=1");
 const c=rows?.[0];if(!c)return null;
 const members=await rest("workspace_members?workspace_id=eq."+encodeURIComponent(c.workspace_id)+"&user_id=eq."+encodeURIComponent(userId)+"&select=role&limit=1");
 const role=members?.[0]?.role;return role&&(!write||WRITE_ROLES.has(role))?{...c,role}:null;
}
function clean(v,max=4000){return String(v??"").trim().slice(0,max);}
function dbPatch(table,id,data){return rest(table+"?id=eq."+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify(data)});}
async function dbPatchClient(table,id,clientId,data){
 const rows=await rest(table+"?id=eq."+encodeURIComponent(id)+"&client_id=eq."+encodeURIComponent(clientId),{method:"PATCH",body:JSON.stringify(data)});
 if(!Array.isArray(rows)||rows.length!==1)throw Object.assign(new Error("The saved "+table.replace(/_/g," ")+" record could not be confirmed. Refresh before retrying."),{status:409,code:"CREATIVE_UPDATE_NOT_CONFIRMED"});
 return rows[0];
}
async function gemini(model,parts,generationConfig={},timeout=120000){
 if(!process.env.GEMINI_API_KEY)throw Object.assign(new Error("AI is temporarily unavailable. Please try again later."),{status:503});
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
 try{
  const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(model)+":generateContent?key="+encodeURIComponent(process.env.GEMINI_API_KEY),{
   method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json"},
   body:JSON.stringify({contents:[{role:"user",parts}],generationConfig})
  });
  const p=await r.json().catch(()=>({}));
  if(!r.ok){
   // Quota / rate-limit errors get a clear, non-technical message and HTTP 429 so the UI can show it.
   const quota=r.status===429||p.error?.status==="RESOURCE_EXHAUSTED"||/quota|rate limit|resource[_ ]exhausted/i.test(String(p.error?.message||""));
   if(quota)throw Object.assign(new Error("The AI image provider quota is exhausted or rate-limited, so nothing was generated. Existing assets are not affected. Try again after the provider quota resets, or ask the AIVANTA operator to check the Gemini API quota."),{status:429,code:"provider_quota_exhausted"});
   throw Object.assign(new Error(p.error?.message||"AI provider request failed."),{status:r.status,providerRejected:r.status>=400&&r.status<500});
  }
  return p;
 }catch(error){error.providerRequestStarted=true;throw error;}finally{clearTimeout(timer)}
}
function geminiUsage(payload){
 const usage=payload?.usageMetadata||payload?.usage_metadata;
 const input=Number(usage?.promptTokenCount??usage?.prompt_token_count);
 const output=Number(usage?.candidatesTokenCount??usage?.candidates_token_count);
 const thoughts=Number(usage?.thoughtsTokenCount??usage?.thoughts_token_count??0);
 if(!Number.isSafeInteger(input)||input<0||!Number.isSafeInteger(output)||output<0||!Number.isSafeInteger(thoughts)||thoughts<0){
  throw Object.assign(new Error("Gemini did not return complete billable token usage. The reservation will be held for reconciliation."),{code:"AI_USAGE_METADATA_MISSING"});
 }
 return {inputTokens:input,outputTokens:output+thoughts};
}
async function runGeminiWithCost(workspaceId,referenceKey,model,parts,generationConfig={},timeout=120000){
 const rate=await getAiProviderRate("gemini",model);
 const serialized=JSON.stringify(parts||[]);
 const inputEstimate=Math.ceil(serialized.length/2);
 const outputCap=Math.max(1,Math.min(8192,Number(rate.max_output_tokens||2048)));
 const estimate=estimateAiCostUsd(inputEstimate,outputCap,rate);
 await reserveAiCost(workspaceId,referenceKey,estimate,"gemini",model,"ai_provider_model_rates",rate.rate_id);
 const config={...(generationConfig||{})};
 if(!Array.isArray(config.responseModalities)||!config.responseModalities.includes("IMAGE")){
  const requested=Number(config.maxOutputTokens||outputCap);
  config.maxOutputTokens=Math.max(1,Math.min(outputCap,Number.isFinite(requested)?requested:outputCap));
 }
 let payload;
 try{
  payload=await gemini(model,parts,config,timeout);
 }catch(error){
  try{
   if(error.providerRejected||(error.status>=400&&error.status<500)){await releaseAiCost(workspaceId,referenceKey,"GEMINI_REJECTED_"+(error.status||"4XX"));error.retainUsageReservation=false;}
   else{await markAiCostUncertain(workspaceId,referenceKey,"GEMINI_OUTCOME_UNKNOWN");error.retainUsageReservation=true;}
  }catch(reconcileError){console.error("Creative Studio cost outcome reconciliation failed:",reconcileError.message);}
  throw error;
 }
 try{
  const usage=geminiUsage(payload);
  const actual=actualAiCostUsd(usage.inputTokens,usage.outputTokens,rate);
  await settleAiCost(workspaceId,referenceKey,actual,usage.inputTokens,usage.outputTokens);
 }catch(error){
  try{await markAiCostUncertain(workspaceId,referenceKey,error.code||"GEMINI_USAGE_RECONCILIATION_FAILED");}
  catch(reconcileError){console.error("Creative Studio uncertain cost mark failed:",reconcileError.message);}
  error.retainUsageReservation=true;
  throw error;
 }
 return payload;
}
async function signedUrl(clientId,path){
 if(!isClientOwnedPath(clientId,path))throw new Error("Stored file path is outside this client's private folder.");
 const r=await fetch(process.env.SUPABASE_URL+"/storage/v1/object/sign/"+BUCKET+"/"+encodeStoragePath(path),{
  method:"POST",headers:{apikey:process.env.SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+process.env.SUPABASE_SERVICE_ROLE_KEY,"Content-Type":"application/json"},
  body:JSON.stringify({expiresIn:clampSignedUrlTtl(PREVIEW_TTL_SECONDS)}),redirect:"error"
 });
 const p=await r.json().catch(()=>({}));if(!r.ok)throw new Error(p.message||"Could not create a private media link.");
 return resolveSignedStorageUrl(process.env.SUPABASE_URL,BUCKET,path,p.signedURL||p.signedUrl);
}
async function saveImage(clientId,userId,workspaceId,prompt,title,assetType,aspectRatio="1:1"){
 const assetRows=await rest("brand_assets",{method:"POST",body:JSON.stringify({client_id:clientId,asset_type:assetType,title,status:"generating",prompt,provider:"gemini",metadata:{generation_model:IMAGE_MODEL,aspect_ratio:aspectRatio}})});
 const asset=assetRows?.[0];if(!asset)throw new Error("Could not create the creative asset record.");
 const jobs=await rest("creative_generation_jobs",{method:"POST",body:JSON.stringify({client_id:clientId,asset_id:asset.id,operation:"image_generation",status:"running",provider:"gemini",model:IMAGE_MODEL,request:{prompt,title,asset_type:assetType,aspect_ratio:aspectRatio},created_by:userId,started_at:new Date().toISOString()})});
 const job=jobs?.[0];
 let providerCostSettled=false;
 try{
  const payload=await runGeminiWithCost(workspaceId,"creative-image:"+job.id,IMAGE_MODEL,[{text:prompt+"\nTarget aspect ratio: "+aspectRatio}],{responseModalities:["IMAGE","TEXT"],imageConfig:{aspectRatio}},180000);
  providerCostSettled=true;
  const parts=payload.candidates?.[0]?.content?.parts||[];
  const imagePart=parts.find(x=>x.inlineData?.data||x.inline_data?.data);
  if(!imagePart)throw new Error("The image model returned no image. Check model availability and try again.");
  const inline=imagePart.inlineData||imagePart.inline_data;
  const mime=inline.mimeType||inline.mime_type||"image/png";
  if(!["image/png","image/jpeg","image/webp"].includes(mime))throw new Error("The image provider returned an unsupported file type.");
  const bytes=Buffer.from(inline.data,"base64");
  if(!bytes.length||bytes.length>12*1024*1024)throw new Error("Generated image exceeds the 12 MB storage limit.");
  const ext=mime==="image/jpeg"?"jpg":mime==="image/webp"?"webp":"png";
  const path=clientId+"/"+crypto.randomUUID()+"."+ext;
  const upload=await fetch(process.env.SUPABASE_URL+"/storage/v1/object/"+BUCKET+"/"+path,{
   method:"POST",headers:{apikey:process.env.SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+process.env.SUPABASE_SERVICE_ROLE_KEY,"Content-Type":mime,"x-upsert":"false"},
   body:bytes
  });
  const up=await upload.json().catch(()=>({}));if(!upload.ok)throw new Error(up.message||"Could not store generated image.");
  await dbPatch("brand_assets",asset.id,{status:"review",storage_path:path,provider:"gemini",metadata:{mime_type:mime,size_bytes:bytes.length,generation_model:IMAGE_MODEL,aspect_ratio:aspectRatio,review_required:true}});
  await dbPatch("creative_generation_jobs",job.id,{status:"completed",result:{storage_path:path,mime_type:mime,size_bytes:bytes.length},completed_at:new Date().toISOString()});
  await audit(userId,"creative.image.generated","brand_asset",asset.id,{client_id:clientId,job_id:job.id,model:IMAGE_MODEL});
  return {asset:{...asset,status:"review",storage_path:path,mime_type:mime,preview_url:await signedUrl(clientId,path)},job_id:job.id,message:"Image generated and saved privately. Review it before use."};
 }catch(error){
  if(providerCostSettled)error.retainUsageReservation=true;
  await dbPatch("brand_assets",asset.id,{status:"failed",metadata:{generation_model:IMAGE_MODEL,error:clean(error.message,500)}});
  if(job)await dbPatch("creative_generation_jobs",job.id,{status:"failed",error_message:clean(error.message,500),completed_at:new Date().toISOString()});
  throw error;
 }
}
async function createVideoPlan(clientId,userId,workspaceId,body,profile){
 const title=clean(body.title,160)||"Untitled video";
 const duration=Math.max(1,Math.min(60,Number(body.duration_minutes)||1));
 const format=clean(body.format,60)||"YouTube long-form";
 const brief=clean(body.brief,5000);
 if(!brief)throw Object.assign(new Error("Add a video brief first."),{status:400});
 const rows=await rest("brand_assets",{method:"POST",body:JSON.stringify({client_id:clientId,asset_type:"other",title:"Video plan · "+title,status:"generating",prompt:brief,provider:"gemini",metadata:{duration_minutes:duration,format}})});
 const asset=rows?.[0];
 const jobs=await rest("creative_generation_jobs",{method:"POST",body:JSON.stringify({client_id:clientId,asset_id:asset.id,operation:"video_plan",status:"running",provider:"gemini",model:MODEL,request:{title,duration_minutes:duration,format,brief},created_by:userId,started_at:new Date().toISOString()})});
 const job=jobs?.[0];
 let providerCostSettled=false;
 try{
  const contentLanguage=clean(profile?.language,80)||"Uzbek";
  const prompt="Create a compact production storyboard, not a finished video. Return JSON only with keys title, logline, audience, objective, format, total_duration_seconds, script_outline (5-20 sections with title, duration_seconds, narration, on_screen_text), scenes (5-20 narrative scenes with scene_number, duration_seconds, visual_description, image_or_video_prompt, voiceover, sound_design, transition), production_notes, editing_checklist. The section and narrative-scene durations must each total "+(duration*60)+" seconds. Do NOT create hundreds of shots. Each narrative scene is a story beat; AIVANTA expands it into exact 4/8-second provider clips. Write all human-readable storyboard text in "+contentLanguage+" while keeping JSON keys in English. Brand profile: "+JSON.stringify(profile||{})+". Format: "+format+". Video title: "+title+". Brief: "+brief;
  const p=await runGeminiWithCost(workspaceId,"creative-video-plan:"+job.id,MODEL,[{text:prompt}],{temperature:.45,responseMimeType:"application/json"});
  providerCostSettled=true;
  const raw=(p.candidates?.[0]?.content?.parts||[]).map(x=>x.text||"").join("").trim();
  const plan=JSON.parse(raw);
  if(!Array.isArray(plan.scenes)||!plan.scenes.length||!Array.isArray(plan.script_outline))throw new Error("AI returned an incomplete video plan.");
  const sceneSeconds=plan.scenes.reduce((n,s)=>n+Number(s.duration_seconds||0),0);
  if(Math.abs(sceneSeconds-duration*60)>Math.max(5,duration*3))throw new Error("AI video plan duration does not match the requested runtime. Please regenerate.");
  const narrativeScenes=plan.scenes;
  const shots=expandVideoScenes(narrativeScenes,duration*60);
  plan.source_scenes=narrativeScenes;
  plan.scenes=shots;
  plan.total_duration_seconds=duration*60;
  plan.shot_count=shots.length;
  plan.shot_duration_policy="4_or_8_seconds";
  await dbPatch("brand_assets",asset.id,{status:"review",metadata:{duration_minutes:duration,format,video_plan:plan,render_status:"not_connected",review_required:true,shot_count:shots.length,source_scene_count:narrativeScenes.length}});
  await dbPatch("creative_generation_jobs",job.id,{status:"completed",result:{scene_count:shots.length,source_scene_count:narrativeScenes.length,total_duration_seconds:duration*60,render_status:"not_connected"},completed_at:new Date().toISOString()});
  await audit(userId,"creative.video_plan.generated","brand_asset",asset.id,{client_id:clientId,job_id:job.id,duration_minutes:duration});
  return {asset:{...asset,status:"review",metadata:{duration_minutes:duration,format,video_plan:plan,render_status:"not_connected"}},job_id:job.id,message:"Video plan and scene breakdown saved. Video rendering is not connected yet."};
 }catch(error){
  if(providerCostSettled)error.retainUsageReservation=true;
  await dbPatch("brand_assets",asset.id,{status:"failed",metadata:{duration_minutes:duration,format,error:clean(error.message,500)}});
  if(job)await dbPatch("creative_generation_jobs",job.id,{status:"failed",error_message:clean(error.message,500),completed_at:new Date().toISOString()});
  throw error;
 }
}

async function elevenlabs(path,options={}){
 if(!process.env.ELEVENLABS_API_KEY)throw Object.assign(new Error("Voice and music creation is not available yet."),{status:503});
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),options.timeout||45000);
 try{
  let r;
  try{r=await fetch("https://api.elevenlabs.io/v1/flows/video"+path,{
   method:options.method||"GET",signal:controller.signal,
   headers:{"xi-api-key":process.env.ELEVENLABS_API_KEY,"Content-Type":"application/json"},
   body:options.body?JSON.stringify(options.body):undefined
  });}catch(error){error.providerRequestStarted=true;throw error;}
  const payload=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(new Error(payload.detail?.message||payload.message||payload.error||"Video provider request failed."),{status:r.status,providerPayload:payload,providerRequestStarted:r.status===408||r.status>=500});
  return payload;
 }finally{clearTimeout(timer)}
}
async function generateVideoScene(clientId,userId,workspaceId,body){
 if(!process.env.ELEVENLABS_API_KEY)throw Object.assign(new Error("Voice and music creation is not available yet."),{status:503});
 const planId=clean(body.asset_id,80),sceneNo=Number(body.scene_number);
 if(!planId||!Number.isInteger(sceneNo)||sceneNo<1)throw Object.assign(new Error("A video plan and valid scene number are required."),{status:400});
 if(body.confirm_cost!==true)throw Object.assign(new Error("Explicit confirmation is required because video generation may consume paid provider credits."),{status:400});
 const plans=await rest("brand_assets?id=eq."+encodeURIComponent(planId)+"&client_id=eq."+encodeURIComponent(clientId)+"&select=id,title,metadata,status&limit=1");
 const planAsset=plans?.[0],plan=planAsset?.metadata?.video_plan;
 if(!plan||!Array.isArray(plan.scenes))throw Object.assign(new Error("Video plan not found for this client."),{status:404});
 const scene=plan.scenes.find(x=>Number(x.scene_number)===sceneNo);
 if(!scene)throw Object.assign(new Error("Scene not found in this video plan."),{status:404});
 const existing=await rest("creative_generation_jobs?client_id=eq."+encodeURIComponent(clientId)+"&parent_asset_id=eq."+encodeURIComponent(planId)+"&scene_number=eq."+sceneNo+"&operation=eq.video_scene_generation&select=id,status,provider_job_id,provider_status,idempotency_key&order=created_at.desc&limit=20");
 let idempotencyKey=planId+":scene:"+sceneNo;
 if(existing?.length){
  const latest=existing[0];
  const retryable=latest.status==="failed"&&["failed","rejected"].includes(latest.provider_status);
  if(body.retry_failed!==true||!retryable)throw Object.assign(new Error("This scene already has a generation job. Refresh it, or retry only after the provider confirms a terminal failure."),{status:409});
  idempotencyKey=planId+":scene:"+sceneNo+":retry:"+existing.length;
 }
 await reserveUsage(workspaceId,"monthly_videos",1,idempotencyKey);
 let asset=null,job=null,providerJobId=null,providerStatus="submission_unknown",videoCostReserved=false;
 try{
  const title="Scene "+sceneNo+" clip · "+clean(planAsset.title,100);
  const assetRows=await rest("brand_assets",{method:"POST",body:JSON.stringify({
   client_id:clientId,asset_type:"other",title,status:"generating",
   prompt:clean(scene.image_or_video_prompt||scene.visual_description,5000),
   provider:"elevenlabs",metadata:{media_type:"video/mp4",parent_asset_id:planId,scene_number:sceneNo,render_status:"queued"}
  })});
  asset=assetRows?.[0];if(!asset)throw new Error("Could not create the scene asset record.");
  const jobs=await rest("creative_generation_jobs",{method:"POST",body:JSON.stringify({
   client_id:clientId,asset_id:asset.id,parent_asset_id:planId,scene_number:sceneNo,
   operation:"video_scene_generation",status:"queued",provider:"elevenlabs",model:VIDEO_MODEL,
   idempotency_key:idempotencyKey,
   request:{parent_asset_id:planId,scene_number:sceneNo,prompt:clean(scene.image_or_video_prompt||scene.visual_description,5000),duration_secs:Number(scene.duration_seconds)||8,aspect_ratio:/shorts|reels|tiktok/i.test(clean(plan.format))?"9:16":"16:9",resolution:"720p",generate_audio:true},
   created_by:userId
  })});
  job=jobs?.[0];if(!job)throw new Error("Could not create the scene generation job.");
  await dbPatch("brand_assets",asset.id,{metadata:{media_type:"video/mp4",parent_asset_id:planId,scene_number:sceneNo,job_id:job.id,render_status:"submitting"}});
  const videoRate=await getElevenLabsVideoRate(VIDEO_MODEL,"720p",Number(scene.duration_seconds)||8,true);
  const videoCostReference="creative-video-scene:"+job.id;
  const videoCostModel=VIDEO_MODEL+"|720p|"+(Number(scene.duration_seconds)||8)+"s|audio";
  await reserveAiCost(workspaceId,videoCostReference,Number(videoRate.estimated_usd),"elevenlabs",videoCostModel,"elevenlabs_video_cost_rates",videoRate.rate_id);
  videoCostReserved=true;
  const result=await elevenlabs("",{method:"POST",body:{
   model_id:VIDEO_MODEL,
   prompt:clean(scene.image_or_video_prompt||scene.visual_description,5000)+" Cinematic, coherent motion, no captions, no logos, no watermarks.",
   duration_secs:Number(scene.duration_seconds)||8,
   aspect_ratio:/shorts|reels|tiktok/i.test(clean(plan.format))?"9:16":"16:9",
   resolution:"720p",
   generate_audio:true
  }});
  if(!result.id)throw Object.assign(new Error("Video provider did not return a generation ID; reconcile before retrying."),{status:502,providerRequestStarted:true});
  providerJobId=result.id;
  providerStatus=result.status||"pending";
  await dbPatch("creative_generation_jobs",job.id,{status:"running",provider_job_id:providerJobId,provider_status:providerStatus});
  await dbPatch("brand_assets",asset.id,{provider_job_id:providerJobId,metadata:{media_type:"video/mp4",parent_asset_id:planId,scene_number:sceneNo,job_id:job.id,render_status:providerStatus}});
  // ElevenLabs does not return the exact billed credit amount from create/status.
  // Keep the USD estimate committed as uncertain until an admin verifies the provider invoice.
  await markAiCostUncertain(workspaceId,videoCostReference,"ELEVENLABS_CHARGE_AWAITING_VERIFICATION");
  await audit(userId,"creative.video_scene.submitted","brand_asset",asset.id,{client_id:clientId,job_id:job.id,provider_job_id:providerJobId,model:VIDEO_MODEL,estimated_usd:Number(videoRate.estimated_usd)});
  return {asset:{...asset,status:"generating",provider_job_id:providerJobId,metadata:{media_type:"video/mp4",parent_asset_id:planId,scene_number:sceneNo,job_id:job.id,render_status:providerStatus}},job_id:job.id,provider_status:providerStatus,message:"Scene clip submitted. Check status in a moment; no duplicate request will be sent."};
 }catch(error){
  const uncertain=Boolean(providerJobId)||error.providerRequestStarted===true;
  if(videoCostReserved){
   try{
    if(uncertain)await markAiCostUncertain(workspaceId,"creative-video-scene:"+job?.id,"ELEVENLABS_SUBMISSION_OUTCOME_UNKNOWN");
    else await releaseAiCost(workspaceId,"creative-video-scene:"+job?.id,"ELEVENLABS_REJECTED_BEFORE_GENERATION");
   }catch(costError){console.error("ElevenLabs video cost outcome reconciliation failed:",costError.message);}
  }
  if(!uncertain){
   try{await releaseUsage(workspaceId,"monthly_videos",idempotencyKey);}
   catch(releaseError){console.error("Could not release rejected video quota reservation:",releaseError.message);}
  }
  if(job)await dbPatch("creative_generation_jobs",job.id,{status:uncertain?"running":"failed",...(providerJobId?{provider_job_id:providerJobId}:{}),provider_status:providerJobId?providerStatus:(uncertain?"submission_unknown":"rejected"),error_message:clean(error.message,500)});
  if(asset)await dbPatch("brand_assets",asset.id,{status:uncertain?"generating":"failed",metadata:{media_type:"video/mp4",parent_asset_id:planId,scene_number:sceneNo,job_id:job?.id||null,render_status:uncertain?(providerJobId?providerStatus:"submission_unknown"):"failed",error:clean(error.message,500)}});
  throw Object.assign(new Error(uncertain?"The provider submission outcome is unknown or the provider job needs reconciliation. Do not submit this scene again; contact support to reconcile it.":error.message),{status:uncertain?502:(error.status||502)});
 }
}
async function refreshVideoScene(clientId,userId,workspaceId,body){
 const jobId=clean(body.job_id,80);if(!jobId)throw Object.assign(new Error("job_id is required."),{status:400});
 const rows=await rest("creative_generation_jobs?id=eq."+encodeURIComponent(jobId)+"&client_id=eq."+encodeURIComponent(clientId)+"&operation=eq.video_scene_generation&select=id,asset_id,provider_job_id,provider_status,status,last_polled_at,request,model,idempotency_key&limit=1");
 const job=rows?.[0];if(!job)throw Object.assign(new Error("Video scene job not found."),{status:404});
 if(!job.provider_job_id)throw Object.assign(new Error("Provider submission has no confirmed job ID. Do not retry automatically; reconcile with the provider first."),{status:409});
 const last=job.last_polled_at?Date.parse(job.last_polled_at):0;
 if(last&&Date.now()-last<10000)throw Object.assign(new Error("Wait at least 10 seconds between provider status checks."),{status:429});
 await dbPatchClient("creative_generation_jobs",job.id,clientId,{last_polled_at:new Date().toISOString()});
 const result=await elevenlabs("/"+encodeURIComponent(job.provider_job_id));
 const state=String(result.status||"").toLowerCase();
 if(FAILED_VIDEO_STATES.has(state)){
  const message=clean(result.error_message||result.failure_reason||"Video generation failed.",500);
  await dbPatchClient("creative_generation_jobs",job.id,clientId,{status:"failed",provider_status:state,error_message:message,completed_at:new Date().toISOString()});
  await dbPatchClient("brand_assets",job.asset_id,clientId,{status:"failed",metadata:{render_status:"failed",job_id:job.id,error:message}});
  // Refund the plan quota only after the provider confirms a terminal failure.
  if(job.idempotency_key) await releaseUsage(workspaceId,"monthly_videos",job.idempotency_key);
  try{await releaseConfirmedVideoCost(workspaceId,"creative-video-scene:"+job.id);}
  catch(costError){console.error("ElevenLabs confirmed-failure cost release failed:",costError.message);}
  return {status:"failed",message};
 }
 if(state!=="completed"){
  await dbPatchClient("creative_generation_jobs",job.id,clientId,{status:"running",provider_status:state||"generating"});
  return {status:state||"generating",message:"Provider is still generating this scene. Check again later."};
 }
 const url=new URL(result.content_url||"");
 if(url.protocol!=="https:"||url.hostname!=="storage.googleapis.com")throw new Error("Provider returned an unexpected video download host.");
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),180000);
 let bytes,mime=result.content_mime_type||"video/mp4";
 try{
  const download=await fetch(url.toString(),{signal:controller.signal});
  if(!download.ok)throw new Error("Could not download the completed video clip.");
  mime=download.headers.get("content-type")||mime;
  if(!mime.startsWith("video/mp4"))throw new Error("Provider output is not an MP4 video.");
  const buffer=Buffer.from(await download.arrayBuffer());
  if(!buffer.length||buffer.length>300*1024*1024)throw new Error("Generated clip is empty or exceeds the 300 MB storage limit.");
  bytes=buffer;
 }finally{clearTimeout(timer)}
 const path=clientId+"/video-scenes/"+crypto.randomUUID()+".mp4";
 const upload=await fetch(process.env.SUPABASE_URL+"/storage/v1/object/"+BUCKET+"/"+path,{
  method:"POST",headers:{apikey:process.env.SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+process.env.SUPABASE_SERVICE_ROLE_KEY,"Content-Type":"video/mp4","x-upsert":"false"},body:bytes
 });
 const up=await upload.json().catch(()=>({}));if(!upload.ok)throw new Error(up.message||"Could not store the generated video clip.");
 await dbPatchClient("brand_assets",job.asset_id,clientId,{status:"review",storage_path:path,provider:"elevenlabs",metadata:{media_type:"video/mp4",parent_asset_id:job.request.parent_asset_id||null,scene_number:job.request.scene_number||null,job_id:job.id,render_status:"review",duration_secs:job.request.duration_secs||8,size_bytes:bytes.length}});
 await dbPatchClient("creative_generation_jobs",job.id,clientId,{status:"completed",provider_status:state,result:{storage_path:path,mime_type:"video/mp4",size_bytes:bytes.length},completed_at:new Date().toISOString()});
 await audit(userId,"creative.video_scene.completed","brand_asset",job.asset_id,{client_id:clientId,job_id:job.id,provider_job_id:job.provider_job_id});
 return {status:"completed",asset:{id:job.asset_id,preview_url:await signedUrl(clientId,path)},message:"Scene clip is ready for review."};
}


async function uploadMusicAsset(clientId,userId,body){
 const title=clean(body.title,160)||"Background music";
 const mime=clean(body.mime_type,40).toLowerCase();
 if(!["audio/mpeg","audio/wav","audio/x-wav"].includes(mime))throw Object.assign(new Error("Upload an MP3 or WAV audio file."),{status:400});
 const encoded=String(body.data_base64||"");
 if(!encoded||encoded.length>4*1024*1024)throw Object.assign(new Error("Audio file must be no larger than 3 MB."),{status:413});
 const bytes=Buffer.from(encoded,"base64");
 if(!bytes.length||bytes.length>3*1024*1024)throw Object.assign(new Error("Audio file is empty or exceeds 3 MB."),{status:413});
 const validMp3=mime==="audio/mpeg"&&(bytes.subarray(0,3).toString()==="ID3"||(bytes[0]===0xff&&(bytes[1]&0xe0)===0xe0));
 const validWav=["audio/wav","audio/x-wav"].includes(mime)&&bytes.subarray(0,4).toString()==="RIFF"&&bytes.subarray(8,12).toString()==="WAVE";
 if(!validMp3&&!validWav)throw Object.assign(new Error("The selected file does not match its MP3/WAV format."),{status:400});
 const ext=mime==="audio/mpeg"?"mp3":"wav",path=clientId+"/music/"+crypto.randomUUID()+"."+ext;
 const upload=await fetch(process.env.SUPABASE_URL+"/storage/v1/object/"+BUCKET+"/"+path,{
  method:"POST",headers:{apikey:process.env.SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+process.env.SUPABASE_SERVICE_ROLE_KEY,"Content-Type":mime,"x-upsert":"false"},body:bytes
 });
 const result=await upload.json().catch(()=>({}));if(!upload.ok)throw new Error(result.message||"Could not save background music.");
 const rows=await rest("brand_assets",{method:"POST",body:JSON.stringify({client_id:clientId,asset_type:"other",title,status:"review",prompt:"User-provided background music. Confirm usage rights before approval.",provider:"user_upload",storage_path:path,metadata:{media_type:"audio",mime_type:mime,size_bytes:bytes.length,review_required:true}})});
 const asset=rows?.[0];if(!asset)throw new Error("Audio uploaded but asset record could not be created. Contact support before uploading again.");
 await audit(userId,"creative.music.uploaded","brand_asset",asset.id,{client_id:clientId,size_bytes:bytes.length,mime_type:mime});
 return {asset:{...asset,preview_url:await signedUrl(clientId,path)},message:"Background music uploaded privately. Approve the asset before using it in a final video."};
}
async function saveVideoEdits(clientId,userId,body){
 const planId=clean(body.asset_id,80),updates=Array.isArray(body.scene_edits)?body.scene_edits:[];
 if(!planId)throw Object.assign(new Error("Video plan is required."),{status:400});
 if(updates.length>20)throw Object.assign(new Error("Edit up to 20 visible shots at a time."),{status:400});
 const rows=await rest("brand_assets?id=eq."+encodeURIComponent(planId)+"&client_id=eq."+encodeURIComponent(clientId)+"&select=id,title,status,metadata&limit=1");
 const asset=rows?.[0],metadata=asset?.metadata||{},plan=metadata.video_plan;
 if(!plan||!Array.isArray(plan.scenes))throw Object.assign(new Error("Video plan not found."),{status:404});
 const scenes=plan.scenes.map(s=>({...s})),seen=new Set();
 for(const edit of updates){
  const number=Number(edit.scene_number),scene=scenes.find(s=>Number(s.scene_number)===number);
  if(!scene||seen.has(number))throw Object.assign(new Error("Invalid or duplicate shot number."),{status:400});
  seen.add(number);scene.voiceover=clean(edit.voiceover,2500);scene.subtitle_text=clean(edit.subtitle_text,500);scene.edit_note=clean(edit.edit_note,500);
  const trimStart=Number(edit.trim_start_seconds??0),trimEnd=Number(edit.trim_end_seconds??0),fade=Number(edit.fade_seconds??0);
  const clipDuration=Number(scene.duration_seconds)||8;
  if(!Number.isFinite(trimStart)||!Number.isFinite(trimEnd)||trimStart<0||trimEnd<0||trimStart+trimEnd>=clipDuration-0.5)throw Object.assign(new Error("Trim values must leave at least 0.5 seconds of the original shot."),{status:400});
  if(!Number.isFinite(fade)||fade<0||fade>2||fade*2>=clipDuration-trimStart-trimEnd)throw Object.assign(new Error("Fade duration must be 0–2 seconds and fit inside the trimmed shot."),{status:400});
  scene.trim_start_seconds=trimStart;scene.trim_end_seconds=trimEnd;scene.fade_seconds=fade;
 }
 const order=Array.isArray(body.timeline_order)?body.timeline_order.map(Number):scenes.map(s=>Number(s.scene_number));
 if(order.length!==scenes.length||new Set(order).size!==scenes.length||order.some(n=>!scenes.some(s=>Number(s.scene_number)===n)))throw Object.assign(new Error("Timeline order must include every shot exactly once."),{status:400});
 const musicVolume=Number(body.music_volume_percent??12);
 if(!Number.isFinite(musicVolume)||musicVolume<0||musicVolume>100)throw Object.assign(new Error("Music volume must be between 0 and 100 percent."),{status:400});
 const suppliedTracks=body.track_settings&&typeof body.track_settings==="object"?body.track_settings:{};
 const trackSettings={voiceover_offset_seconds:Number(suppliedTracks.voiceover_offset_seconds??plan.track_settings?.voiceover_offset_seconds??0),subtitle_offset_seconds:Number(suppliedTracks.subtitle_offset_seconds??plan.track_settings?.subtitle_offset_seconds??0),music_offset_seconds:Number(suppliedTracks.music_offset_seconds??plan.track_settings?.music_offset_seconds??0)};
 const timelineDuration=Number(plan.total_duration_seconds)||scenes.reduce((sum,scene)=>sum+(Number(scene.duration_seconds)||8),0);
 if(Object.values(trackSettings).some(v=>!Number.isFinite(v)||v<0||v>Math.min(3600,timelineDuration)))throw Object.assign(new Error("Track start offsets must be between 0 and the video duration (maximum 3600 seconds)."),{status:400});
 const updatedPlan={...plan,scenes,timeline_order:order,music_volume_percent:musicVolume,track_settings:trackSettings,edit_revision:(Number(plan.edit_revision)||0)+1,edited_at:new Date().toISOString()};
 await dbPatchClient("brand_assets",planId,clientId,{metadata:{...metadata,video_plan:updatedPlan,editor_version:1},updated_at:new Date().toISOString()});
 await audit(userId,"creative.video_plan.edited","brand_asset",planId,{client_id:clientId,edited_shots:updates.length,music_volume_percent:musicVolume});
 return {ok:true,plan:updatedPlan,message:"Timeline edits saved. They will be used when the final MP4 is rendered."};
}
async function createVideoRender(clientId,userId,body){
 const planId=clean(body.asset_id,80);
 if(!planId)throw Object.assign(new Error("A video plan is required."),{status:400});
 const plans=await rest("brand_assets?id=eq."+encodeURIComponent(planId)+"&client_id=eq."+encodeURIComponent(clientId)+"&select=id,title,metadata&limit=1");
 const planAsset=plans?.[0],plan=planAsset?.metadata?.video_plan;
 if(!plan||!Array.isArray(plan.scenes)||!plan.scenes.length)throw Object.assign(new Error("Video plan not found."),{status:404});
 const clips=await rest("brand_assets?client_id=eq."+encodeURIComponent(clientId)+"&metadata->>parent_asset_id=eq."+encodeURIComponent(planId)+"&select=id,status,storage_path,metadata&order=created_at.asc&limit=500");
 const selected=(clips||[]).filter(x=>x.metadata?.media_type==="video/mp4");
 const missing=plan.scenes.filter(scene=>!selected.some(clip=>Number(clip.metadata?.scene_number)===Number(scene.scene_number)&&clip.status==="approved"&&clip.storage_path));
 if(missing.length)throw Object.assign(new Error("Approve a generated clip for every scene before final rendering. Missing or unapproved scenes: "+missing.map(x=>x.scene_number).join(", ")),{status:409});
 if(body.confirm_render!==true)throw Object.assign(new Error("Confirm final video rendering first."),{status:400});
 const timelineOrder=Array.isArray(plan.timeline_order)?plan.timeline_order:plan.scenes.map(scene=>Number(scene.scene_number));
  const orderedScenes=timelineOrder.map(number=>plan.scenes.find(scene=>Number(scene.scene_number)===Number(number))).filter(Boolean);
  const ordered=orderedScenes.map(scene=>selected.find(clip=>Number(clip.metadata?.scene_number)===Number(scene.scene_number)));
 if(ordered.length>500)throw Object.assign(new Error("Final montage is limited to 500 scene clips per render."),{status:400});
 const renderMode=body.render_mode==="preview"?"preview":"final";
 const revision=Math.max(0,Number(plan.edit_revision)||0);
 const idempotency=planId+":video-render:"+renderMode+":r"+revision;
 const prior=await rest("creative_generation_jobs?client_id=eq."+encodeURIComponent(clientId)+"&idempotency_key=eq."+encodeURIComponent(idempotency)+"&operation=eq.video_render&select=id,asset_id,status&limit=1");
 if(prior?.length){
  const existing=prior[0];
  if(existing.status!=="failed")return {asset:{id:existing.asset_id,status:existing.status},job_id:existing.id,message:"A render already exists for this video plan. Refresh its status instead of creating a duplicate."};
  throw Object.assign(new Error("A failed final render already exists. Use Retry final render to safely requeue it."),{status:409});
 }
 const trimFor=scene=>({start:Math.max(0,Number(scene.trim_start_seconds)||0),end:Math.max(0,Number(scene.trim_end_seconds)||0)});
 const durationFor=(scene,clip)=>Number(clip.metadata?.duration_secs)||Number(scene.duration_seconds)||8;
 const outputSeconds=orderedScenes.reduce((sum,scene,index)=>{const trim=trimFor(scene),duration=durationFor(scene,ordered[index]),remaining=duration-trim.start-trim.end;if(remaining<0.5)throw Object.assign(new Error("Trim settings leave less than 0.5 seconds in shot "+scene.scene_number+"."),{status:400});return sum+remaining;},0);
 const sceneNarration=orderedScenes.map(x=>clean(x.voiceover,2500)).filter(Boolean).join("\n\n");
 const sectionNarration=(plan.script_outline||[]).map(x=>clean(x.narration,5000)).filter(Boolean).join("\n\n");
 const narrationScript=(sceneNarration||sectionNarration||(plan.source_scenes||[]).map(x=>clean(x.voiceover,5000)).filter(Boolean).join("\n\n")).slice(0,80000);
 const subtitleSegments=[];let subtitleCursor=0;
 for(let sceneIndex=0;sceneIndex<orderedScenes.length;sceneIndex++){
  const section=orderedScenes[sceneIndex],duration=durationFor(section,ordered[sceneIndex]),trim=trimFor(section),effectiveDuration=duration-trim.start-trim.end;
  const caption=clean(section.subtitle_text||section.on_screen_text||section.voiceover,500);
  if(caption){
   const words=caption.split(/\s+/),lines=[];let line="";
   for(const word of words){if((line+" "+word).trim().length>42&&line){lines.push(line);line=word;}else line=(line+" "+word).trim();}
   if(line)lines.push(line);
   const groups=[];for(let i=0;i<lines.length;i+=2)groups.push(lines.slice(i,i+2).join("\n"));
   groups.forEach((text,index)=>{const rawStart=duration*index/groups.length,rawEnd=duration*(index+1)/groups.length,start=Math.max(rawStart,trim.start),end=Math.min(rawEnd,duration-trim.end);if(end>start)subtitleSegments.push({start_seconds:subtitleCursor+start-trim.start,end_seconds:subtitleCursor+end-trim.start,text});});
  }
  subtitleCursor+=effectiveDuration;
 }
 const trackSettings={voiceover_offset_seconds:Number(plan.track_settings?.voiceover_offset_seconds)||0,subtitle_offset_seconds:Number(plan.track_settings?.subtitle_offset_seconds)||0,music_offset_seconds:Number(plan.track_settings?.music_offset_seconds)||0};
 const musicAssetId=clean(body.music_asset_id,80);
 let musicStoragePath=null;
 if(musicAssetId){
  const musicRows=await rest("brand_assets?id=eq."+encodeURIComponent(musicAssetId)+"&client_id=eq."+encodeURIComponent(clientId)+"&status=eq.approved&select=id,storage_path,metadata&limit=1");
  const music=musicRows?.[0];
  if(!music||!music.storage_path||!["audio/mpeg","audio/wav","audio/x-wav"].includes(music.metadata?.mime_type))throw Object.assign(new Error("Choose an approved MP3/WAV music asset belonging to this client."),{status:400});
  musicStoragePath=music.storage_path;
 }
 for(const segment of subtitleSegments){segment.start_seconds+=trackSettings.subtitle_offset_seconds;segment.end_seconds+=trackSettings.subtitle_offset_seconds;}
 const title="Final video · "+clean(planAsset.title,120);
 const outputRows=await rest("brand_assets",{method:"POST",body:JSON.stringify({
  client_id:clientId,asset_type:"other",title,status:"generating",prompt:"FFmpeg montage assembled from approved scene clips.",
  provider:"ffmpeg",metadata:{media_type:"video/mp4",parent_asset_id:planId,render_status:"queued",scene_count:ordered.length,duration_seconds:outputSeconds,edit_revision:revision}
 })});
 const output=outputRows?.[0];if(!output)throw new Error("Could not create final video asset.");
 const jobs=await rest("creative_generation_jobs",{method:"POST",body:JSON.stringify({
  client_id:clientId,asset_id:output.id,parent_asset_id:planId,operation:"video_render",status:"queued",provider:"ffmpeg",model:"ffmpeg-libx264",
  idempotency_key:idempotency,
  request:{parent_asset_id:planId,clip_asset_ids:ordered.map(x=>x.id),scene_count:ordered.length,duration_seconds:outputSeconds,edit_revision:revision,format:clean(plan.format,80),narration_script:narrationScript,subtitle_segments:subtitleSegments,music_storage_path:musicStoragePath,music_volume_percent:Number(plan.music_volume_percent??12),track_settings:trackSettings,render_mode:renderMode,
   scene_edits:orderedScenes.map(scene=>({scene_number:Number(scene.scene_number),trim_start_seconds:Number(scene.trim_start_seconds)||0,trim_end_seconds:Number(scene.trim_end_seconds)||0,fade_seconds:Number(scene.fade_seconds)||0}))},
  created_by:userId
 })});
 const job=jobs?.[0];if(!job)throw new Error("Could not queue the final render.");
 await dbPatchClient("brand_assets",output.id,clientId,{metadata:{media_type:"video/mp4",parent_asset_id:planId,render_status:"queued",scene_count:ordered.length,duration_seconds:outputSeconds,render_mode:renderMode,edit_revision:revision,job_id:job.id}});
 await audit(userId,"creative.video_render.queued","brand_asset",output.id,{client_id:clientId,job_id:job.id,scene_count:ordered.length,duration_seconds:outputSeconds});
 return {asset:{...output,status:"generating",metadata:{media_type:"video/mp4",parent_asset_id:planId,render_status:"queued",scene_count:ordered.length,duration_seconds:outputSeconds,render_mode:renderMode,edit_revision:revision,job_id:job.id}},job_id:job.id,message:(renderMode==="preview"?"Preview":"Final MP4")+" render queued with "+(narrationScript?"AI voiceover and timed subtitles":"no narration script")+(musicStoragePath?", plus selected music track":"")+". FFmpeg will assemble "+ordered.length+" approved shots."};
}


async function retryVideoRender(clientId,userId,body){
 const jobId=clean(body.job_id,80);
 if(!jobId)throw Object.assign(new Error("job_id is required."),{status:400});
 const rows=await rest("creative_generation_jobs?id=eq."+encodeURIComponent(jobId)+"&client_id=eq."+encodeURIComponent(clientId)+"&operation=eq.video_render&status=eq.failed&select=id,asset_id,request&limit=1");
 const job=rows?.[0];if(!job)throw Object.assign(new Error("Failed render job not found or not retryable."),{status:404});
 const output=await rest("brand_assets?id=eq."+encodeURIComponent(job.asset_id)+"&client_id=eq."+encodeURIComponent(clientId)+"&select=id,metadata&limit=1");
 if(!output?.length)throw Object.assign(new Error("Final video asset not found."),{status:404});
 const assetSaved=await rest("brand_assets?id=eq."+encodeURIComponent(job.asset_id)+"&client_id=eq."+encodeURIComponent(clientId),{method:"PATCH",body:JSON.stringify({status:"generating",metadata:{...(output[0].metadata||{}),render_status:"queued",error:null}})});
 if(!Array.isArray(assetSaved)||assetSaved.length!==1)throw Object.assign(new Error("Final video asset could not be requeued. Refresh before retrying."),{status:409});
 const jobSaved=await rest("creative_generation_jobs?id=eq."+encodeURIComponent(job.id)+"&client_id=eq."+encodeURIComponent(clientId)+"&status=eq.failed",{method:"PATCH",body:JSON.stringify({status:"queued",provider_status:"retry_queued",error_message:null,started_at:null,completed_at:null,result:{},request:{...(job.request||{}),render_attempt:Math.max(1,Number(job.request?.render_attempt)||1)+1}})});
 if(!Array.isArray(jobSaved)||jobSaved.length!==1)throw Object.assign(new Error("Render job state changed before retry could be confirmed. Refresh the render status."),{status:409});
 await audit(userId,"creative.video_render.retried","brand_asset",job.asset_id,{client_id:clientId,job_id:job.id});
 return {ok:true,message:"Final MP4 render has been queued again."};
}


async function startVideoBatch(clientId,userId,workspaceId,body){
 const planId=clean(body.asset_id,80);
 const maxClips=Number(body.max_clips);
 if(!planId||!Number.isInteger(maxClips)||maxClips<1||maxClips>10)throw Object.assign(new Error("Choose a batch size from 1 to 10 clips."),{status:400});
 const rows=await rest("brand_assets?id=eq."+encodeURIComponent(planId)+"&client_id=eq."+encodeURIComponent(clientId)+"&select=id,title,metadata&limit=1");
 const asset=rows?.[0],plan=asset?.metadata?.video_plan;
 if(!plan||!Array.isArray(plan.scenes)||!plan.scenes.length)throw Object.assign(new Error("Video plan not found."),{status:404});
 const active=await rest("video_generation_batches?client_id=eq."+encodeURIComponent(clientId)+"&plan_asset_id=eq."+encodeURIComponent(planId)+"&status=in.(queued,running,paused)&select=id,status&limit=1");
 if(active?.length)throw Object.assign(new Error("This video already has an active batch ("+active[0].status+"). Finish, pause or reconcile it before creating another batch."),{status:409});
 const jobs=await rest("creative_generation_jobs?client_id=eq."+encodeURIComponent(clientId)+"&parent_asset_id=eq."+encodeURIComponent(planId)+"&operation=eq.video_scene_generation&select=scene_number,status,provider_job_id,idempotency_key&limit=500");
 const already=new Set((jobs||[]).map(x=>Number(x.scene_number)));
 const remaining=plan.scenes.map(x=>Number(x.scene_number)).filter(x=>Number.isInteger(x)&&x>0&&!already.has(x)).sort((a,b)=>a-b);
 if(!remaining.length)throw Object.assign(new Error("Every scene already has a generation job. Refresh or review existing clips first."),{status:409});
 const sceneNumbers=remaining.slice(0,maxClips);
 // Each scene reserves one video immediately before its provider request in generateVideoScene().
 const created=await rest("video_generation_batches",{method:"POST",body:JSON.stringify({
  client_id:clientId,plan_asset_id:planId,scene_numbers:sceneNumbers,next_index:0,
  clip_limit:sceneNumbers.length,submitted_count:0,status:"queued",created_by:userId
 })});
 const batch=created?.[0];if(!batch)throw new Error("Could not create the video batch.");
 await audit(userId,"creative.video_batch.queued","video_generation_batch",batch.id,{client_id:clientId,plan_asset_id:planId,clip_limit:sceneNumbers.length,scene_numbers:sceneNumbers});
 return {batch,message:"Batch queued: up to "+sceneNumbers.length+" new 8-second clips. The worker submits one clip every two minutes; the batch stops at this limit. Actual provider credit use depends on model settings."};
}
async function setVideoBatchStatus(clientId,userId,body){
 const batchId=clean(body.batch_id,80),action=clean(body.action,20);
 if(!batchId||!["pause_video_batch","resume_video_batch"].includes(action))throw Object.assign(new Error("A valid batch action is required."),{status:400});
 const rows=await rest("video_generation_batches?id=eq."+encodeURIComponent(batchId)+"&client_id=eq."+encodeURIComponent(clientId)+"&select=id,status,plan_asset_id&limit=1");
 const batch=rows?.[0];if(!batch)throw Object.assign(new Error("Video batch not found."),{status:404});
 if(action==="pause_video_batch"&&batch.status!=="queued")throw Object.assign(new Error("Only a queued batch can be paused. Running or completed batches cannot be interrupted."),{status:409});
 if(action==="resume_video_batch"&&batch.status!=="paused")throw Object.assign(new Error("Only a paused batch can be resumed. If a provider submission was uncertain, reconcile it first."),{status:409});
 const status=action==="pause_video_batch"?"paused":"queued";
 const changed=await rest("video_generation_batches?id=eq."+encodeURIComponent(batchId)+"&client_id=eq."+encodeURIComponent(clientId)+"&status=eq."+batch.status,{method:"PATCH",body:JSON.stringify({status,updated_at:new Date().toISOString()})});
 if(!Array.isArray(changed)||changed.length!==1)throw Object.assign(new Error("Batch state changed while you were updating it. Refresh and try again."),{status:409});
 await audit(userId,"creative.video_batch."+status,"video_generation_batch",batchId,{client_id:clientId});
 return {ok:true,status,message:status==="paused"?"Batch paused. Already submitted clips continue generating.":"Batch resumed and will submit the next scene on the next worker run."};
}

exports.handler=async event=>{
 if(event.httpMethod==="OPTIONS")return json(200,{ok:true});
 if(!["GET","POST","PATCH"].includes(event.httpMethod))return json(405,{error:"Method not allowed."});
 try{
  const auth=await authenticate(event);if(auth.error)return auth.error;const user=auth.user;
  if(event.httpMethod==="GET"){
   const clientId=String(event.queryStringParameters?.client_id||"");if(!clientId)return json(400,{error:"client_id is required."});
   if(!await getClient(clientId,user.id))return json(403,{error:"Client access denied."});
   const [assets,jobs,batches]=await Promise.all([
    rest("brand_assets?client_id=eq."+encodeURIComponent(clientId)+"&select=id,asset_type,title,status,prompt,storage_path,provider,provider_job_id,metadata,created_at&order=created_at.desc&limit=500"),
    rest("creative_generation_jobs?client_id=eq."+encodeURIComponent(clientId)+"&select=id,operation,status,provider,model,error_message,created_at,completed_at&order=created_at.desc&limit=30"),
    rest("video_generation_batches?client_id=eq."+encodeURIComponent(clientId)+"&select=id,plan_asset_id,scene_numbers,next_index,clip_limit,submitted_count,status,last_error,current_job_id,created_at,updated_at&order=created_at.desc&limit=20")
   ]);
   const previewCandidates=(assets||[]).filter(a=>a.storage_path).slice(0,40);const previewIds=new Set(previewCandidates.map(a=>a.id));const enriched=await Promise.all((assets||[]).map(async a=>{let file_missing=false;const preview_url=a.storage_path&&previewIds.has(a.id)?await signedUrl(clientId,a.storage_path).catch(signError=>{file_missing=/not.?found/i.test(signError.message||"");logger.category("storage_failure","storage.signed_url_failed",{...errorFields(signError),bucket:BUCKET},"warn");return null;}):null;return {...a,preview_url,file_missing};}));
   return json(200,{assets:enriched,jobs:jobs||[],batches:batches||[]});
  }
  let body;try{body=JSON.parse(event.body||"{}")}catch{return json(400,{error:"Request body must be valid JSON."})}
  const clientId=String(body.client_id||"");if(!clientId)return json(400,{error:"client_id is required."});
  const client=await getClient(clientId,user.id,event.httpMethod!=="GET");if(!client)return json(403,{error:"Client access denied. Editor role or higher is required."});
  if(event.httpMethod==="PATCH"){
   if(!APPROVER_ROLES.has(client.role))return json(403,{error:"Only workspace owners and admins can approve or reject creative assets."});
   const id=String(body.asset_id||"");const status=String(body.status||"");
   if(!id||!["approved","rejected"].includes(status))return json(400,{error:"asset_id and approved/rejected status are required."});
   const existing=await rest("brand_assets?id=eq."+encodeURIComponent(id)+"&client_id=eq."+encodeURIComponent(clientId)+"&select=id,status&limit=1");
   if(!existing?.length)return json(404,{error:"Asset not found."});
   if(!["review","brief"].includes(existing[0].status))return json(409,{error:"Only assets awaiting review can be approved or rejected."});
   const saved=await dbPatchClient("brand_assets",id,clientId,{status,updated_at:new Date().toISOString()});
   await audit(user.id,"creative.asset."+status,"brand_asset",id,{client_id:clientId});
   return json(200,{ok:true,asset:saved});
  }
  const action=String(body.action||"");
  if(action==="start_video_batch"){
   const result=await startVideoBatch(clientId,user.id,client.workspace_id,body);
   return json(202,result);
  }
  if(action==="pause_video_batch"||action==="resume_video_batch"){
   const result=await setVideoBatchStatus(clientId,user.id,body);
   return json(200,result);
  }
  if(action==="retry_video_render"){
   const result=await retryVideoRender(clientId,user.id,body);
   return json(202,result);
  }
  if(action==="save_video_edits"){
   const result=await saveVideoEdits(clientId,user.id,body);
   return json(200,result);
  }
  if(action==="create_video_render"){
   const result=await createVideoRender(clientId,user.id,body);
   return json(202,result);
  }
  if(action==="generate_video_scene"){
   const result=await generateVideoScene(clientId,user.id,client.workspace_id,body);
   return json(202,result);
  }
  if(action==="refresh_video_scene"){
   const result=await refreshVideoScene(clientId,user.id,client.workspace_id,body);
   return json(200,result);
  }
  if(action==="prepare_media_upload"){
   return json(200,await prepareUserMediaUpload(clientId,body));
  }
  if(action==="register_media_upload"){
   return json(201,await registerUserMediaUpload(clientId,user.id,body));
  }
  if(action==="upload_music"){
   const result=await uploadMusicAsset(clientId,user.id,body);
   return json(201,result);
  }
  if(action==="generate_image"){
   const prompt=clean(body.prompt,5000);if(prompt.length<20)return json(400,{error:"Image prompt must be at least 20 characters."});
   const type=["logo","logo_variant","social_template","banner","product_image","ad_creative","other"].includes(body.asset_type)?body.asset_type:"ad_creative";
   const aspectRatio=body.aspect_ratio===undefined||body.aspect_ratio===""?"1:1":clean(body.aspect_ratio,16);
   if(!IMAGE_ASPECT_RATIOS.has(aspectRatio))return json(400,{error:"Unsupported aspect ratio. Use 1:1, 4:5, 9:16, or 16:9."});
   const imageUsageKey="image:"+crypto.randomUUID();
   await reserveUsage(client.workspace_id,"monthly_images",1,imageUsageKey);
   let result;
   try{
    result=await saveImage(clientId,user.id,client.workspace_id,prompt,clean(body.title,160)||"AI image",type,aspectRatio);
   }catch(error){
    if(!error.retainUsageReservation){try{await releaseUsage(client.workspace_id,"monthly_images",imageUsageKey);}
    catch(releaseError){console.error("Could not release failed image quota reservation:",releaseError.message);}}
    throw error;
   }
   return json(201,result);
  }
  if(action==="create_video_plan"){
   if(!clean(body.brief,5000))return json(400,{error:"Add a video brief first."});
   if(!process.env.GEMINI_API_KEY)return json(503,{error:"AI is temporarily unavailable. Please try again later."});
   const videoPlanUsageKey="creative-video-plan:"+crypto.randomUUID();
   await reserveAiRequest(client.workspace_id,videoPlanUsageKey);
   try{
    const result=await createVideoPlan(clientId,user.id,client.workspace_id,body,client.brand_profile||{});
    return json(201,result);
   }catch(error){
    if(!error.retainUsageReservation){try{await releaseUsage(client.workspace_id,"monthly_ai_requests",videoPlanUsageKey);}
     catch(releaseError){console.error("Could not release failed video-plan AI request reservation:",releaseError.message);}}
    throw error;
   }
  }
  return json(400,{error:"Unsupported creative action."});
 }catch(error){
  console.error("AIVANTA Creative Studio error:",error.message);
  {
   const observedStatus=Number.isInteger(error.status)&&error.status>=400&&error.status<=599?error.status:500;
   const providerStatus=Boolean(error.providerRequestStarted||error.providerRejected);
   logger.category(providerStatus?"api_failure":"ai_generation_failure","creative.request_failed",{...errorFields(error),method:event.httpMethod,status:observedStatus},observedStatus<500?"warn":"error");
  }
  const status=Number.isInteger(error.status)&&error.status>=400&&error.status<=599?error.status:500;
  const safeCostError=["AI_MODEL_RATE_NOT_CONFIGURED","AI_COST_RATES_NOT_CONFIGURED","BUDGET_NOT_CONFIGURED","COST_BUDGET_EXCEEDED","COST_RESERVATION_FAILED","COST_RESERVATION_DUPLICATE","ELEVENLABS_VIDEO_RATE_NOT_CONFIGURED","ELEVENLABS_TTS_RATE_NOT_CONFIGURED","VIDEO_RENDER_RATE_NOT_CONFIGURED"].includes(error.code);
  return json(status,{error:status>=500&&!safeCostError?"Creative generation failed. Check provider and storage configuration.":error.message,code:error.code||undefined,upgrade:error.upgrade||undefined});
 }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(withObservability("creative-studio", exports.handler, { serverErrorCategory: "ai_generation_failure" }));
