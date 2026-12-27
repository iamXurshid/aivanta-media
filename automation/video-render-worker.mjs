import { assertProductionSupabaseUrl } from "./production-supabase-origin.mjs";
import { validateClientStoragePath } from "./video-render-storage-paths.mjs";
import { deleteUnreferencedRenderOutput } from "./video-render-output-cleanup.mjs";
import crypto from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { getElevenLabsTtsRate, estimateElevenLabsTtsCostUsd, getVideoRenderRate, estimateVideoRenderCostUsd, reserveAiCost, markAiCostUncertain, releaseAiCost } = require("../netlify/functions/_shared/ai-cost-guard.js");
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const URL_BASE=process.env.SUPABASE_URL;
const SERVICE_KEY=process.env.SUPABASE_SERVICE_ROLE_KEY;
const BUCKET="aivanta-creative-assets";
const MAX_RENDER_BYTES=1024*1024*1024;
const RENDER_RUNNER_LABEL=String(process.env.AIVANTA_RENDER_RUNNER_LABEL||"ubuntu-latest").trim();
const TTS_OUTPUT_FORMAT="mp3_44100_128";
async function supabase(resource,options={}){
 const response=await fetch(URL_BASE+"/rest/v1/"+resource,{
  ...options,
  redirect:"error",
  headers:{
   apikey:SERVICE_KEY,
   Authorization:"Bearer "+SERVICE_KEY,
   "Content-Type":"application/json",
   Prefer:options.prefer||"return=representation",
   ...(options.headers||{})
  }
 });
 const text=await response.text();
 let data=null;try{data=text?JSON.parse(text):null}catch{data=text}
 if(!response.ok)throw new Error(data?.message||data?.hint||"Supabase request failed ("+response.status+").");
 return data;
}
function storageUrl(objectPath){
 return URL_BASE+"/storage/v1/object/"+BUCKET+"/"+objectPath.split("/").map(encodeURIComponent).join("/");
}
function probeMedia(file){
 const raw=execFileSync("ffprobe",["-v","error","-show_entries","format=duration:stream=codec_type,width,height","-of","json",file],{encoding:"utf8"});
 const data=JSON.parse(raw),video=(data.streams||[]).find(x=>x.codec_type==="video");
 if(!video)throw new Error("Scene file has no video stream.");
 return {duration:Number(data.format?.duration)||8,hasAudio:(data.streams||[]).some(x=>x.codec_type==="audio")};
}
async function downloadClip(clip,directory,index,clientId){
 if(!clip.storage_path||clip.status!=="approved"||clip.metadata?.media_type!=="video/mp4")throw new Error("A scene clip is missing, unapproved or not MP4: "+clip.id);
 const objectPath=validateClientStoragePath(clientId,clip.storage_path);
 const response=await fetch(storageUrl(objectPath),{redirect:"error",headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY}});
 if(!response.ok)throw new Error("Could not download approved scene "+clip.metadata?.scene_number+".");
 const bytes=Buffer.from(await response.arrayBuffer());
 if(!bytes.length||bytes.length>300*1024*1024)throw new Error("Scene clip has an invalid or oversized file.");
 const filename=path.join(directory,"scene-"+String(index+1).padStart(4,"0")+".mp4");
 await fs.writeFile(filename,bytes);
 return filename;
}
export function resolveVoiceoverMode(env = process.env) {
  const hasKey = Boolean(env.ELEVENLABS_API_KEY && String(env.ELEVENLABS_API_KEY).trim());
  const hasVoice = Boolean(env.AIVANTA_VOICE_ID && String(env.AIVANTA_VOICE_ID).trim());
  if (hasKey && hasVoice) return { mode: "elevenlabs", missing: [] };
  const missing = [];
  if (!hasKey) missing.push("ELEVENLABS_API_KEY");
  if (!hasVoice) missing.push("AIVANTA_VOICE_ID");
  const allowFallback = String(env.AIVANTA_ALLOW_SILENT_VOICEOVER_FALLBACK || "").toLowerCase() === "true" || env.AIVANTA_ALLOW_SILENT_VOICEOVER_FALLBACK === "1";
  if (allowFallback) {
    return { mode: "fallback_no_voiceover", missing, warning: "Rendering without AI narration because " + missing.join(", ") + " is not configured and AIVANTA_ALLOW_SILENT_VOICEOVER_FALLBACK is enabled." };
  }
  return { mode: "error", missing, error: "Missing " + missing.join(" and ") + ". Configure these secrets for ElevenLabs AI narration, or set AIVANTA_ALLOW_SILENT_VOICEOVER_FALLBACK=true to render with original/music audio only." };
}
async function generateVoiceover(script,directory,onChunkComplete){
 const text=String(script||"").trim();
 if(!text)return null;
 const voiceMode=resolveVoiceoverMode(process.env);
 if(voiceMode.mode==="fallback_no_voiceover"){console.warn(voiceMode.warning);return null;}
 if(voiceMode.mode==="error")throw new Error(voiceMode.error);
 const chunks=[];for(let i=0;i<text.length;i+=4500)chunks.push(text.slice(i,i+4500));
 const files=[];
 for(let i=0;i<chunks.length;i++){
  let response;
  try{response=await fetch("https://api.elevenlabs.io/v1/text-to-speech/"+encodeURIComponent(process.env.AIVANTA_VOICE_ID)+"?output_format="+encodeURIComponent(TTS_OUTPUT_FORMAT),{
   method:"POST",headers:{"xi-api-key":process.env.ELEVENLABS_API_KEY,"Content-Type":"application/json","Accept":"audio/mpeg"},
   body:JSON.stringify({text:chunks[i],model_id:process.env.AIVANTA_TTS_MODEL||"eleven_multilingual_v2",voice_settings:{stability:0.48,similarity_boost:0.78}})
  });}catch(error){error.providerRequestStarted=true;throw error;}
  if(!response.ok){const error=new Error("ElevenLabs voiceover failed ("+response.status+"): "+(await response.text()).slice(0,300));error.status=response.status;error.providerRejected=response.status>=400&&response.status<500;error.providerRequestStarted=response.status===408||response.status>=500;throw error;}
  const bytes=Buffer.from(await response.arrayBuffer());if(!bytes.length||bytes.length>25*1024*1024)throw new Error("Voiceover chunk is empty or too large.");
  const file=path.join(directory,"voice-"+String(i+1).padStart(3,"0")+".mp3");await fs.writeFile(file,bytes);files.push(file);
  if(onChunkComplete)await onChunkComplete();
 }
 if(files.length===1)return files[0];
 const list=path.join(directory,"voice-concat.txt");
 await fs.writeFile(list,files.map(file=>"file '"+file.replace(/'/g,"'\\''")+"'").join("\n")+"\n");
 const output=path.join(directory,"voiceover.mp3");
 execFileSync("ffmpeg",["-hide_banner","-y","-f","concat","-safe","0","-i",list,"-c:a","libmp3lame","-q:a","3",output],{stdio:"inherit"});
 return output;
}
function makeSrt(segments){
 const stamp=value=>{const ms=Math.max(0,Math.round(Number(value||0)*1000)),h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000),s=Math.floor(ms%60000/1000),r=ms%1000;return String(h).padStart(2,"0")+":"+String(m).padStart(2,"0")+":"+String(s).padStart(2,"0")+","+String(r).padStart(3,"0")};
 return (segments||[]).filter(x=>x.text&&Number(x.end_seconds)>Number(x.start_seconds)).map((x,i)=>(i+1)+"\n"+stamp(x.start_seconds)+" --> "+stamp(x.end_seconds)+"\n"+String(x.text).replace(/[\r\n]+/g," ").trim()+"\n").join("\n");
}
async function processOne(){
 const jobs=await supabase("creative_generation_jobs?operation=eq.video_render&status=eq.queued&select=id,client_id,asset_id,request,created_at&order=created_at.asc&limit=1");
 const job=jobs?.[0];if(!job)return false;
 const claimed=await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id)+"&client_id=eq."+encodeURIComponent(job.client_id)+"&status=eq.queued",{
  method:"PATCH",body:JSON.stringify({status:"running",started_at:new Date().toISOString()}),prefer:"return=representation"
 });
 if(!claimed?.length)return true;
 const outputAssetId=job.asset_id;
 let directory=null,renderCostReference=null,renderCostReserved=false,renderCostUncertain=false,ttsCostReference=null,ttsCostReserved=false,ttsCostUncertain=false,ttsChunksCompleted=0,uploadedObjectPath=null,outputAssetPersisted=false;
 const workerStartedAt=Date.now();
 const renderAttempt=Math.max(1,Number(job.request?.render_attempt)||1);
 let workspaceId=null,renderMode=job.request?.render_mode==="preview"?"preview":"final";
 try{
  const workspaceRows=await supabase("workspace_clients?id=eq."+encodeURIComponent(job.client_id)+"&select=workspace_id&limit=1");
  workspaceId=workspaceRows?.[0]?.workspace_id;
  if(!workspaceId)throw new Error("Could not verify the workspace for final render cost reservation.");
  const renderRate=await getVideoRenderRate(RENDER_RUNNER_LABEL,renderMode);
  const renderEstimate=estimateVideoRenderCostUsd(Number(job.request?.duration_seconds),renderRate);
  if(renderEstimate>0){
   renderCostReference="creative-video-render:"+job.id+":attempt:"+renderAttempt;
   await reserveAiCost(workspaceId,renderCostReference,renderEstimate,"github_actions",RENDER_RUNNER_LABEL+"|"+renderMode+"|ffmpeg-libx264","video_render_cost_rates",renderRate.rate_id);
   renderCostReserved=true;
   // Runner minutes accrue even if FFmpeg later fails; keep this estimate held for billing reconciliation.
   await markAiCostUncertain(workspaceId,renderCostReference,"GITHUB_ACTIONS_RENDER_USAGE_AWAITING_BILLING_VERIFICATION");
   renderCostUncertain=true;
  }
  const ids=job.request?.clip_asset_ids;
  if(!Array.isArray(ids)||!ids.length||ids.length>500)throw new Error("Render job contains an invalid clip list.");
  const inList="("+ids.map(x=>String(x)).join(",")+")";
  const clips=await supabase("brand_assets?client_id=eq."+encodeURIComponent(job.client_id)+"&id=in."+encodeURIComponent(inList)+"&select=id,status,storage_path,metadata");
  const byId=new Map((clips||[]).map(x=>[x.id,x]));
  const ordered=ids.map(id=>byId.get(id));
  if(ordered.some(x=>!x))throw new Error("One or more scene clips no longer exist in this client workspace.");
  directory=await fs.mkdtemp(path.join(os.tmpdir(),"aivanta-video-"));
  const localFiles=[];
  const edits=new Map((job.request.scene_edits||[]).map(x=>[Number(x.scene_number),x]));
  for(let i=0;i<ordered.length;i++){
   const clip=ordered[i],source=await downloadClip(clip,directory,i,job.client_id),edit=edits.get(Number(clip.metadata?.scene_number))||{};
   const trimStart=Math.max(0,Number(edit.trim_start_seconds)||0),trimEnd=Math.max(0,Number(edit.trim_end_seconds)||0);
   const probed=probeMedia(source),sourceDuration=probed.duration||Number(clip.metadata?.duration_secs)||8,clipDuration=sourceDuration-trimStart-trimEnd;
   if(clipDuration<0.5)throw new Error("Trim settings leave less than 0.5 seconds in scene "+clip.metadata?.scene_number+".");
   const fade=Math.max(0,Math.min(2,Number(edit.fade_seconds)||0)),output=path.join(directory,"processed-"+String(i+1).padStart(4,"0")+".mp4");
   const vertical=/shorts|reels|tiktok/i.test(String(job.request.format||"")),width=vertical?1080:1920,height=vertical?1920:1080;
   const videoFilters=["scale="+width+":"+height+":force_original_aspect_ratio=decrease","pad="+width+":"+height+":(ow-iw)/2:(oh-ih)/2","setsar=1","fps=30","format=yuv420p"];
   if(fade>0){videoFilters.push("fade=t=in:st=0:d="+Math.min(fade,clipDuration/2));videoFilters.push("fade=t=out:st="+Math.max(0,clipDuration-fade)+":d="+Math.min(fade,clipDuration/2));}
   const ff=["-hide_banner","-y","-ss",String(trimStart),"-i",source];
   if(!probed.hasAudio)ff.push("-f","lavfi","-t",String(clipDuration),"-i","anullsrc=channel_layout=stereo:sample_rate=48000");
   ff.push("-t",String(clipDuration),"-map","0:v:0");
   if(probed.hasAudio)ff.push("-map","0:a:0","-af","aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration="+clipDuration);
   else ff.push("-map","1:a:0");
   ff.push("-vf",videoFilters.join(","),"-c:v","libx264","-preset","veryfast","-crf","25","-pix_fmt","yuv420p","-r","30","-c:a","aac","-ar","48000","-ac","2","-b:a","128k","-shortest",output);
   execFileSync("ffmpeg",ff,{stdio:"inherit"});localFiles.push(output);
  }
  const concatFile=path.join(directory,"concat.txt");
  await fs.writeFile(concatFile,localFiles.map(file=>"file '"+file.replace(/'/g,"'\\''")+"'").join("\n")+"\n");
  const outputFile=path.join(directory,"final.mp4");
  const trimmedDuration=localFiles.reduce((sum,file)=>sum+probeMedia(file).duration,0);
  const duration=Math.max(1,trimmedDuration||Number(job.request.duration_seconds)||8);
  const args=["-hide_banner","-y","-f","concat","-safe","0","-i",concatFile];
  const narration=String(job.request.narration_script||"").trim();
  let voiceFile=null;
  if(narration&&resolveVoiceoverMode(process.env).mode==="elevenlabs"){
   const ttsModel=process.env.AIVANTA_TTS_MODEL||"eleven_multilingual_v2";
   const ttsRate=await getElevenLabsTtsRate(ttsModel,TTS_OUTPUT_FORMAT);
   const ttsEstimate=estimateElevenLabsTtsCostUsd(narration.length,ttsRate);
   ttsCostReference="creative-video-tts:"+job.id+":attempt:"+renderAttempt;
   await reserveAiCost(workspaceId,ttsCostReference,ttsEstimate,"elevenlabs",ttsModel+"|"+TTS_OUTPUT_FORMAT+"|"+narration.length+"chars","elevenlabs_tts_cost_rates",ttsRate.rate_id);
   ttsCostReserved=true;
  }
  voiceFile=await generateVoiceover(narration,directory,async()=>{ttsChunksCompleted++;});
  if(ttsCostReserved){await markAiCostUncertain(workspaceId,ttsCostReference,"ELEVENLABS_TTS_CHARGE_AWAITING_VERIFICATION");ttsCostUncertain=true;}
  if(voiceFile)args.push("-i",voiceFile);
  let musicFile=null;
  if(job.request.music_storage_path){
   const musicPath=validateClientStoragePath(job.client_id,job.request.music_storage_path);
   const musicResponse=await fetch(storageUrl(musicPath),{redirect:"error",headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY}});
   if(!musicResponse.ok)throw new Error("Could not download approved background music.");
   const musicBytes=Buffer.from(await musicResponse.arrayBuffer());if(!musicBytes.length||musicBytes.length>100*1024*1024)throw new Error("Music track is empty or exceeds 100 MB.");
   musicFile=path.join(directory,"background-music"+(musicPath.toLowerCase().endsWith(".wav")?".wav":".mp3"));await fs.writeFile(musicFile,musicBytes);
   args.push("-stream_loop","-1","-i",musicFile);
  }
  const subtitleText=makeSrt(job.request.subtitle_segments);
  let subtitleFile=null;
  if(subtitleText){subtitleFile=path.join(directory,"captions.srt");await fs.writeFile(subtitleFile,subtitleText,"utf8");}
  const musicVolume=Math.max(0,Math.min(1,Number(job.request.music_volume_percent??12)/100));
  const tracks=job.request.track_settings||{},voiceDelay=Math.round(Math.max(0,Number(tracks.voiceover_offset_seconds)||0)*1000),musicDelay=Math.round(Math.max(0,Number(tracks.music_offset_seconds)||0)*1000);
  const audioInputs=["[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.8[original]"];
  const mixLabels=["[original]"];let nextAudioInput=1;
  if(voiceFile){audioInputs.push("["+nextAudioInput+":a]adelay="+voiceDelay+"|"+voiceDelay+",apad,atrim=duration="+duration+"[voice]");mixLabels.push("[voice]");nextAudioInput++;}
  if(musicFile){audioInputs.push("["+nextAudioInput+":a]adelay="+musicDelay+"|"+musicDelay+",volume="+musicVolume+",atrim=duration="+duration+"[music]");mixLabels.push("[music]");}
  audioInputs.push(mixLabels.join("")+"amix=inputs="+mixLabels.length+":duration=longest:dropout_transition=2,atrim=duration="+duration+"[aout]");
  args.push("-filter_complex",audioInputs.join(";"),"-map","0:v:0","-map","[aout]");
  const outputFilters=[];
  if(subtitleFile)outputFilters.push("subtitles="+subtitleFile);
  if(job.request.render_mode==="preview")outputFilters.push("scale='min(640,iw)':-2");
  if(outputFilters.length)args.push("-vf",outputFilters.join(","));
  args.push("-t",String(duration),"-c:v","libx264","-preset","veryfast","-crf",job.request.render_mode==="preview"?"32":"25","-pix_fmt","yuv420p","-c:a","aac","-b:a","160k","-movflags","+faststart",outputFile);
  execFileSync("ffmpeg",args,{stdio:"inherit"});
  const stat=await fs.stat(outputFile);
  if(!stat.size||stat.size>MAX_RENDER_BYTES)throw new Error("Final MP4 is empty or exceeds the 1 GB bucket limit.");
  const objectPath=job.client_id+"/video-renders/"+crypto.randomUUID()+".mp4";
  uploadedObjectPath=objectPath;
  const upload=await fetch(storageUrl(objectPath),{
   method:"POST",
   headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,"Content-Type":"video/mp4","Content-Length":String(stat.size),"x-upsert":"false"},
   body:fs.createReadStream(outputFile),duplex:"half",redirect:"error"
  });
  const uploaded=await upload.json().catch(()=>({}));
  if(!upload.ok)throw new Error(uploaded.message||"Could not upload final MP4 to private storage.");
  const updatedOutputAssets=await supabase("brand_assets?id=eq."+encodeURIComponent(outputAssetId)+"&client_id=eq."+encodeURIComponent(job.client_id),{
   method:"PATCH",
   body:JSON.stringify({
    status:"review",storage_path:objectPath,provider:"ffmpeg",
    metadata:{
     media_type:"video/mp4",job_id:job.id,parent_asset_id:job.request.parent_asset_id,
     render_status:"review",scene_count:ordered.length,
     duration_seconds:duration,render_mode:job.request.render_mode||"final",edit_revision:Number(job.request.edit_revision)||0,width:/shorts|reels|tiktok/i.test(String(job.request.format||""))?1080:1920,height:/shorts|reels|tiktok/i.test(String(job.request.format||""))?1920:1080,fps:30,size_bytes:stat.size,
     review_required:true
    },
    updated_at:new Date().toISOString()
   })
  });
  if(!updatedOutputAssets?.length)throw new Error("Output asset does not belong to this client workspace.");
  outputAssetPersisted=true;
  const completedJobUpdates=await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id)+"&client_id=eq."+encodeURIComponent(job.client_id)+"&status=eq.running",{
   method:"PATCH",
   body:JSON.stringify({
    status:"completed",provider_status:"completed",
    result:{storage_path:objectPath,mime_type:"video/mp4",size_bytes:stat.size,scene_count:ordered.length,render_runner_label:RENDER_RUNNER_LABEL,worker_duration_seconds:Math.ceil((Date.now()-workerStartedAt)/1000)},
    completed_at:new Date().toISOString()
   })
  });
  if(!completedJobUpdates?.length)throw new Error("Render job state changed before completion could be recorded.");
  console.log("Rendered video job "+job.id+" from "+ordered.length+" approved clips.");
 }catch(error){
  if(renderCostReserved&&!renderCostUncertain){
   try{await markAiCostUncertain(workspaceId,renderCostReference,"GITHUB_ACTIONS_RENDER_OUTCOME_UNKNOWN");}
   catch(costError){console.error("Render runner cost reconciliation failed:",costError.message);}
  }
  if(ttsCostReserved){
   try{if((ttsChunksCompleted>0||!error.providerRejected)&&!ttsCostUncertain)await markAiCostUncertain(workspaceId,ttsCostReference,"ELEVENLABS_TTS_OUTCOME_UNKNOWN");
   else await releaseAiCost(workspaceId,ttsCostReference,"ELEVENLABS_TTS_REJECTED_BEFORE_BILLABLE_OUTPUT");}
   catch(costError){console.error("ElevenLabs TTS cost reconciliation failed:",costError.message);}
  }
  if(uploadedObjectPath&&!outputAssetPersisted){
   try{
    const deleted=await deleteUnreferencedRenderOutput({
     base:URL_BASE,key:SERVICE_KEY,clientId:job.client_id,assetId:outputAssetId,objectPath:uploadedObjectPath
    });
    if(deleted)console.warn("Removed unreferenced render upload for job "+job.id+".");
    else console.warn("Kept render upload because the output asset references it for job "+job.id+".");
   }catch(cleanupError){
    console.error("Render output cleanup deferred; reference verification or storage deletion failed:",cleanupError.message);
   }
  }
  console.error("Video render failed:",error.message);
  await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id)+"&client_id=eq."+encodeURIComponent(job.client_id)+"&status=eq.running",{
   method:"PATCH",body:JSON.stringify({status:"failed",provider_status:"failed",error_message:String(error.message).slice(0,500),completed_at:new Date().toISOString()})
  });
  await supabase("brand_assets?id=eq."+encodeURIComponent(outputAssetId)+"&client_id=eq."+encodeURIComponent(job.client_id),{
   method:"PATCH",body:JSON.stringify({status:"failed",metadata:{media_type:"video/mp4",parent_asset_id:job.request.parent_asset_id,job_id:job.id,render_status:"failed",scene_count:job.request.scene_count,duration_seconds:job.request.duration_seconds,error:String(error.message).slice(0,500)}})
  }).catch(()=>{});
 }finally{
  if(directory)await fs.rm(directory,{recursive:true,force:true});
 }
 return true;
}


async function recoverExpiredJobs(){
 const cutoff=new Date(Date.now()-6*60*60*1000).toISOString();
 const stale=await supabase("creative_generation_jobs?operation=eq.video_render&status=eq.running&started_at=lt."+encodeURIComponent(cutoff)+"&select=id,client_id,asset_id,request&limit=10");
 for(const job of stale||[]){
  const assets=await supabase("brand_assets?id=eq."+encodeURIComponent(job.asset_id)+"&client_id=eq."+encodeURIComponent(job.client_id)+"&select=id,status,storage_path,metadata&limit=1");
  const recoveredAsset=assets?.[0];
  let recoveredPathValid=false;
  if(recoveredAsset?.storage_path && recoveredAsset?.metadata?.job_id===job.id && recoveredAsset?.metadata?.media_type==="video/mp4" && recoveredAsset?.metadata?.render_status==="review"){
   try{validateClientStoragePath(job.client_id,recoveredAsset.storage_path);recoveredPathValid=true;}catch{}
  }
  if(recoveredPathValid){
   await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id)+"&client_id=eq."+encodeURIComponent(job.client_id),{
    method:"PATCH",body:JSON.stringify({status:"completed",provider_status:"reconciled_after_worker_timeout",completed_at:new Date().toISOString()})
   });
   continue;
  }
  try{
   const workspaceRows=await supabase("workspace_clients?id=eq."+encodeURIComponent(job.client_id)+"&select=workspace_id&limit=1");
   const workspaceId=workspaceRows?.[0]?.workspace_id;
   if(!workspaceId)throw new Error("Missing workspace mapping; cost history cannot be verified.");
   const events=await supabase(
    "workspace_ai_cost_events?workspace_id=eq."+encodeURIComponent(workspaceId)+
    "&reference_key=like.*"+encodeURIComponent(job.id)+"*"+
    "&select=reference_key,status&limit=50"
   );
   const unresolved=(events||[]).some(event=>event.status!=="released");
   if(unresolved){
    await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id)+"&client_id=eq."+encodeURIComponent(job.client_id),{
     method:"PATCH",body:JSON.stringify({
      status:"failed",provider_status:"cost_reconciliation_required_after_worker_timeout",
      error_message:"A prior render attempt has a reserved, uncertain, or settled provider cost. Manual reconciliation is required before retry.",
      completed_at:new Date().toISOString()
     })
    });
    continue;
   }
  }catch(error){
   await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id)+"&client_id=eq."+encodeURIComponent(job.client_id),{
    method:"PATCH",body:JSON.stringify({
     status:"failed",provider_status:"cost_reconciliation_required",
     error_message:"Cost history could not be verified after worker timeout; automatic retry was blocked.",
     completed_at:new Date().toISOString()
    })
   });
   continue;
  }
  await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id)+"&client_id=eq."+encodeURIComponent(job.client_id),{
   method:"PATCH",body:JSON.stringify({status:"queued",started_at:null,provider_status:"requeued_after_worker_timeout"})
  });
 }
}

export { recoverExpiredJobs };

import { pathToFileURL } from "node:url";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
await recoverExpiredJobs();
let processed=0;
for(let i=0;i<2;i++){
 const found=await processOne();
 if(!found)break;
 processed++;
}
console.log("Video render worker finished. Jobs claimed: "+processed+".");

}
