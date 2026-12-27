const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const {rest}=require("./_shared/aivanta");
const {reserveUsage,releaseUsage}=require("./_shared/usage-limits");
const {getElevenLabsVideoRate,reserveAiCost,markAiCostUncertain,releaseAiCost}=require("./_shared/ai-cost-guard");
const {advanceBatchState}=require("../../automation/video-batch-state.cjs");
const {patchBatchWithLease,renewBatchLease}=require("../../automation/video-batch-lease.cjs");
const {patchBatchAssetWithLease}=require("../../automation/video-batch-asset-lease.cjs");
const {patchBatchJobWithLease}=require("../../automation/video-batch-job-lease.cjs");
const VIDEO_MODEL=process.env.AIVANTA_VIDEO_MODEL||"veo-3.1-fast-generate-001";
const BUCKET="aivanta-creative-assets";
const clean=(v,n=4000)=>String(v??"").trim().slice(0,n);
const patch=(table,id,clientId,data,conditions="")=>rest(table+"?id=eq."+encodeURIComponent(id)+"&client_id=eq."+encodeURIComponent(clientId)+conditions,{method:"PATCH",body:JSON.stringify(data)});

async function provider(path,options={}){
 if(!process.env.ELEVENLABS_API_KEY)throw Object.assign(new Error("ELEVENLABS_API_KEY is not configured."),{status:503});
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
 try{
  let r;
  try{r=await fetch("https://api.elevenlabs.io/v1/flows/video"+path,{
   method:options.method||"GET",signal:controller.signal,
   headers:{"xi-api-key":process.env.ELEVENLABS_API_KEY,"Content-Type":"application/json"},
   body:options.body?JSON.stringify(options.body):undefined
  });}catch(error){error.providerRequestStarted=true;throw error;}
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(new Error(data.detail?.message||data.message||data.error||"Video provider request failed."),{status:r.status,providerRejected:r.status>=400&&r.status<500,providerRequestStarted:r.status===408||r.status>=500});
  return data;
 }finally{clearTimeout(timer)}
}

async function advanceBatch(batch,job,mode="active"){
 return advanceBatchState({batch,job,supabase:rest,mode});
}

async function patchOwnedBatch(batch,data,mode="active"){
 return patchBatchWithLease({batch,supabase:rest,data,mode,expectedJobId:batch.current_job_id||null});
}

async function processBatch(batch){
 const now=new Date().toISOString();
 const claim=await rest("video_generation_batches?id=eq."+encodeURIComponent(batch.id)+"&client_id=eq."+encodeURIComponent(batch.client_id)+"&status=eq.queued",{
  method:"PATCH",body:JSON.stringify({status:"running",lease_expires_at:new Date(Date.now()+5*60*1000).toISOString(),updated_at:now})
 });
 if(!claim?.length)return false;
 const current=await rest("video_generation_batches?id=eq."+encodeURIComponent(batch.id)+"&client_id=eq."+encodeURIComponent(batch.client_id)+"&select=*&limit=1");
 let live=current?.[0];if(!live)return true;

 if(live.current_job_id){
  const prior=await rest("creative_generation_jobs?id=eq."+encodeURIComponent(live.current_job_id)+"&client_id=eq."+encodeURIComponent(live.client_id)+"&select=id,client_id,provider_job_id,provider_status,status&limit=1");
  const job=prior?.[0];
  if(job?.provider_job_id){
   await advanceBatch(live,job);
   return true;
  }
  await patchOwnedBatch(live,{
   status:"paused",lease_expires_at:null,
   last_error:"A scene submission may have reached the provider, but its generation ID was not saved. Reconcile this job before resuming to avoid duplicate charges.",
   updated_at:new Date().toISOString()
  });
  return true;
 }

 if(live.next_index>=live.scene_numbers.length){
  await patchOwnedBatch(live,{status:"completed",lease_expires_at:null,updated_at:new Date().toISOString()});
  return true;
 }

 const sceneNo=Number(live.scene_numbers[live.next_index]);
 const planRows=await rest("brand_assets?id=eq."+encodeURIComponent(live.plan_asset_id)+"&client_id=eq."+encodeURIComponent(live.client_id)+"&select=id,title,metadata&limit=1");
 const planAsset=planRows?.[0],plan=planAsset?.metadata?.video_plan;
 if(!plan||!Array.isArray(plan.scenes)){
  await patchOwnedBatch(live,{status:"failed",lease_expires_at:null,last_error:"Video plan is missing.",updated_at:new Date().toISOString()});
  return true;
 }
 const scene=plan.scenes.find(x=>Number(x.scene_number)===sceneNo);
 if(!scene){
  await patchOwnedBatch(live,{status:"failed",lease_expires_at:null,last_error:"Scene "+sceneNo+" is missing from the plan.",updated_at:new Date().toISOString()});
  return true;
 }
 const idempotency=live.plan_asset_id+":scene:"+sceneNo;
 const existing=await rest("creative_generation_jobs?client_id=eq."+encodeURIComponent(live.client_id)+"&idempotency_key=eq."+encodeURIComponent(idempotency)+"&select=id,client_id,asset_id,provider_job_id,provider_status,status&limit=1");
 if(existing?.length){
  const prior=existing[0];
  if(prior.provider_job_id){
   const attached=await patchOwnedBatch(live,{current_job_id:prior.id,updated_at:new Date().toISOString()});
   if(attached)await advanceBatch({...live,current_job_id:prior.id},prior);
  }else{
   await patchOwnedBatch(live,{status:"paused",lease_expires_at:null,current_job_id:prior.id,last_error:"A previous scene job has no confirmed provider ID. Reconcile before resuming.",updated_at:new Date().toISOString()});
  }
  return true;
 }

 const title="Shot "+sceneNo+" clip · "+clean(planAsset.title,100);
 const prompt=clean(scene.image_or_video_prompt||scene.visual_description,5000);
 const aspect=/shorts|reels|tiktok/i.test(clean(plan.format))?"9:16":"16:9";
 const assetRows=await rest("brand_assets",{method:"POST",body:JSON.stringify({
  client_id:live.client_id,asset_type:"other",title,status:"generating",prompt,provider:"elevenlabs",
  metadata:{media_type:"video/mp4",parent_asset_id:live.plan_asset_id,scene_number:sceneNo,render_status:"batch_queued",batch_id:live.id}
 })});
 const asset=assetRows?.[0];if(!asset)throw new Error("Could not create scene asset.");
 const jobRows=await rest("creative_generation_jobs",{method:"POST",body:JSON.stringify({
  client_id:live.client_id,asset_id:asset.id,parent_asset_id:live.plan_asset_id,scene_number:sceneNo,batch_id:live.id,
  operation:"video_scene_generation",status:"queued",provider:"elevenlabs",model:VIDEO_MODEL,idempotency_key:idempotency,
  request:{parent_asset_id:live.plan_asset_id,scene_number:sceneNo,prompt,duration_secs:Number(scene.duration_seconds)||8,aspect_ratio:aspect,resolution:"720p",generate_audio:true,batch_id:live.id},
  created_by:live.created_by,started_at:new Date().toISOString()
 })});
 const job=jobRows?.[0];if(!job)throw new Error("Could not create scene generation job.");
 const attached=await patchOwnedBatch(live,{current_job_id:job.id,updated_at:new Date().toISOString()});
 if(!attached)throw Object.assign(new Error("Video batch lease was lost before provider submission."),{code:"batch_lease_lost"});
 const assetClaimed=await patchBatchAssetWithLease({batch:live,jobId:job.id,assetId:asset.id,supabase:rest,data:{status:"generating",metadata:{media_type:"video/mp4",parent_asset_id:live.plan_asset_id,scene_number:sceneNo,job_id:job.id,render_status:"submitting",batch_id:live.id}}});
 if(!assetClaimed)throw Object.assign(new Error("Video batch lease was lost before scene asset ownership was recorded."),{code:"batch_lease_lost"});
 let videoCostReserved=false,providerAccepted=false;
 try{
  // Verify workspace and reserve the clip before the paid provider request.
  const clientRows=await rest("workspace_clients?id=eq."+encodeURIComponent(live.client_id)+"&select=workspace_id&limit=1");
  const workspaceId=clientRows?.[0]?.workspace_id;
  if(!workspaceId)throw Object.assign(new Error("Workspace could not be verified for video quota."),{code:"workspace_missing"});
  await reserveUsage(workspaceId,"monthly_videos",1,idempotency);
  const videoRate=await getElevenLabsVideoRate(VIDEO_MODEL,"720p",Number(scene.duration_seconds)||8,true);
  const videoCostReference="creative-video-scene:"+job.id;
  await reserveAiCost(workspaceId,videoCostReference,Number(videoRate.estimated_usd),"elevenlabs",VIDEO_MODEL+"|720p|"+(Number(scene.duration_seconds)||8)+"s|audio","elevenlabs_video_cost_rates",videoRate.rate_id);
  videoCostReserved=true;
  const renewed=await renewBatchLease({batch:{...live,current_job_id:job.id},supabase:rest});
  if(!renewed)throw Object.assign(new Error("Video batch lease expired or was replaced before provider submission."),{code:"batch_lease_lost"});
  live=renewed;
  const result=await provider("",{method:"POST",body:{
   model_id:VIDEO_MODEL,prompt:prompt+" Cinematic, coherent motion, no captions, no logos, no watermarks.",
   duration_secs:Number(scene.duration_seconds)||8,aspect_ratio:aspect,resolution:"720p",generate_audio:true
  }});
  if(!result.id)throw Object.assign(new Error("Video provider did not return a generation ID; reconcile before retrying."),{status:502,providerRequestStarted:true});
  providerAccepted=true;
  await markAiCostUncertain(workspaceId,videoCostReference,"ELEVENLABS_CHARGE_AWAITING_VERIFICATION");
  const jobSaved=await patchBatchJobWithLease({batch:live,jobId:job.id,supabase:rest,data:{status:"running",provider_job_id:result.id,provider_status:result.status||"pending"}});
  if(!jobSaved)throw Object.assign(new Error("Provider accepted the scene, but the batch lease was lost before its job could be updated."),{code:"batch_lease_lost"});
  const assetProviderSaved=await patchBatchAssetWithLease({batch:live,jobId:job.id,assetId:asset.id,supabase:rest,data:{status:"generating",provider_job_id:result.id,metadata:{media_type:"video/mp4",parent_asset_id:live.plan_asset_id,scene_number:sceneNo,job_id:job.id,render_status:result.status||"pending",batch_id:live.id}}});
  if(!assetProviderSaved)throw Object.assign(new Error("Provider accepted the scene, but the batch lease was lost before its asset could be updated."),{code:"batch_lease_lost"});
  await advanceBatch(live,job);
  return true;
 }catch(error){
  const uncertain=providerAccepted||error.providerRequestStarted===true;
  if(videoCostReserved){
   const clientRows=await rest("workspace_clients?id=eq."+encodeURIComponent(live.client_id)+"&select=workspace_id&limit=1");
   const workspaceId=clientRows?.[0]?.workspace_id;
   if(workspaceId){
    try{if(uncertain)await markAiCostUncertain(workspaceId,"creative-video-scene:"+job.id,"ELEVENLABS_BATCH_SUBMISSION_UNKNOWN");
    else await releaseAiCost(workspaceId,"creative-video-scene:"+job.id,"ELEVENLABS_BATCH_REJECTED_BEFORE_GENERATION");}
    catch(costError){console.error("Video batch cost reconciliation failed:",costError.message);}
   }
  }
  if(!uncertain&&error.code!=="workspace_missing"){
   const clientRows=await rest("workspace_clients?id=eq."+encodeURIComponent(live.client_id)+"&select=workspace_id&limit=1");
   const workspaceId=clientRows?.[0]?.workspace_id;
   if(workspaceId)await releaseUsage(workspaceId,"monthly_videos",idempotency);
  }
  await patchBatchAssetWithLease({batch:live,jobId:job.id,assetId:asset.id,supabase:rest,data:{status:uncertain?"generating":"failed",metadata:{media_type:"video/mp4",parent_asset_id:live.plan_asset_id,scene_number:sceneNo,job_id:job.id,render_status:uncertain?"submission_unknown":"failed",batch_id:live.id,error:clean(error.message,500)}}}).catch(()=>false);
  await patchBatchJobWithLease({batch:live,jobId:job.id,supabase:rest,data:{status:uncertain?"running":"failed",provider_status:uncertain?"submission_unknown":"rejected",error_message:clean(error.message,500)}}).catch(()=>false);
  if(error.code!=="batch_lease_lost")await patchOwnedBatch({...live,current_job_id:job.id},{
   status:uncertain?"paused":"failed",lease_expires_at:null,current_job_id:job.id,
   last_error:uncertain?"Provider outcome unknown. Do not resume until this scene is reconciled.":clean(error.message,500),
   updated_at:new Date().toISOString()
  });
  return true;
 }
}

exports.handler=async()=>{
 if(!process.env.ELEVENLABS_API_KEY){console.error("Video batch worker paused: ELEVENLABS_API_KEY is not configured.");return {statusCode:503,body:"Video provider is not configured."};}
 try{
  const stale=await rest("video_generation_batches?status=eq.running&lease_expires_at=lt."+encodeURIComponent(new Date().toISOString())+"&select=id,client_id,status,current_job_id,lease_expires_at&limit=10");
  for(const batch of stale||[]){
   if(batch.current_job_id){
    const jobs=await rest("creative_generation_jobs?id=eq."+encodeURIComponent(batch.current_job_id)+"&client_id=eq."+encodeURIComponent(batch.client_id)+"&select=id,client_id,provider_job_id&limit=1");
    if(jobs?.[0]?.provider_job_id){
     const rows=await rest("video_generation_batches?id=eq."+encodeURIComponent(batch.id)+"&client_id=eq."+encodeURIComponent(batch.client_id)+"&select=*&limit=1");
     if(rows?.[0])await advanceBatch(rows[0],jobs[0],"recovery");
    }else{
     await patchOwnedBatch(batch,{status:"paused",lease_expires_at:null,last_error:"Worker lease expired while a provider submission was in flight. Reconcile before resuming.",updated_at:new Date().toISOString()},"recovery");
    }
   }else{
    await patchOwnedBatch(batch,{status:"queued",lease_expires_at:null,updated_at:new Date().toISOString()},"recovery");
   }
  }
  const batches=await rest("video_generation_batches?status=eq.queued&select=*&order=created_at.asc&limit=5");
  for(const batch of batches||[]){if(await processBatch(batch))break;}
  return {statusCode:200,body:"Video batch worker finished."};
 }catch(error){
  console.error("AIVANTA video batch worker:",error.message);
  return {statusCode:500,body:"Video batch worker failed."};
 }
};
exports.config={schedule:"*/2 * * * *"};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
