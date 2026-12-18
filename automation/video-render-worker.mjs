import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const URL_BASE=process.env.SUPABASE_URL;
const SERVICE_KEY=process.env.SUPABASE_SERVICE_ROLE_KEY;
const BUCKET="aivanta-creative-assets";
const MAX_RENDER_BYTES=1024*1024*1024;

if(!URL_BASE||!SERVICE_KEY)throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");

async function supabase(resource,options={}){
 const response=await fetch(URL_BASE+"/rest/v1/"+resource,{
  ...options,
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
async function downloadClip(clip,directory,index){
 if(!clip.storage_path||clip.status!=="approved"||clip.metadata?.media_type!=="video/mp4")throw new Error("A scene clip is missing, unapproved or not MP4: "+clip.id);
 const response=await fetch(storageUrl(clip.storage_path),{headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY}});
 if(!response.ok)throw new Error("Could not download approved scene "+clip.metadata?.scene_number+".");
 const bytes=Buffer.from(await response.arrayBuffer());
 if(!bytes.length||bytes.length>300*1024*1024)throw new Error("Scene clip has an invalid or oversized file.");
 const filename=path.join(directory,"scene-"+String(index+1).padStart(4,"0")+".mp4");
 await fs.writeFile(filename,bytes);
 return filename;
}
async function processOne(){
 const jobs=await supabase("creative_generation_jobs?operation=eq.video_render&status=eq.queued&select=id,client_id,asset_id,request,created_at&order=created_at.asc&limit=1");
 const job=jobs?.[0];if(!job)return false;
 const claimed=await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id)+"&status=eq.queued",{
  method:"PATCH",body:JSON.stringify({status:"running",started_at:new Date().toISOString()}),prefer:"return=representation"
 });
 if(!claimed?.length)return true;
 const outputAssetId=job.asset_id;
 let directory=null;
 try{
  const ids=job.request?.clip_asset_ids;
  if(!Array.isArray(ids)||!ids.length||ids.length>500)throw new Error("Render job contains an invalid clip list.");
  const inList="("+ids.map(x=>String(x)).join(",")+")";
  const clips=await supabase("brand_assets?client_id=eq."+encodeURIComponent(job.client_id)+"&id=in."+encodeURIComponent(inList)+"&select=id,status,storage_path,metadata");
  const byId=new Map((clips||[]).map(x=>[x.id,x]));
  const ordered=ids.map(id=>byId.get(id));
  if(ordered.some(x=>!x))throw new Error("One or more scene clips no longer exist in this client workspace.");
  directory=await fs.mkdtemp(path.join(os.tmpdir(),"aivanta-video-"));
  const localFiles=[];
  for(let i=0;i<ordered.length;i++)localFiles.push(await downloadClip(ordered[i],directory,i));
  const concatFile=path.join(directory,"concat.txt");
  await fs.writeFile(concatFile,localFiles.map(file=>"file '"+file.replace(/'/g,"'\\''")+"'").join("\n")+"\n");
  const outputFile=path.join(directory,"final.mp4");
  execFileSync("ffmpeg",[
   "-hide_banner","-y","-f","concat","-safe","0","-i",concatFile,
   "-c:v","libx264","-preset","veryfast","-crf","25",
   "-pix_fmt","yuv420p","-c:a","aac","-b:a","128k",
   "-movflags","+faststart",outputFile
  ],{stdio:"inherit"});
  const stat=await fs.stat(outputFile);
  if(!stat.size||stat.size>MAX_RENDER_BYTES)throw new Error("Final MP4 is empty or exceeds the 1 GB bucket limit.");
  const bytes=await fs.readFile(outputFile);
  const objectPath=job.client_id+"/video-renders/"+crypto.randomUUID()+".mp4";
  const upload=await fetch(storageUrl(objectPath),{
   method:"POST",
   headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,"Content-Type":"video/mp4","x-upsert":"false"},
   body:bytes
  });
  const uploaded=await upload.json().catch(()=>({}));
  if(!upload.ok)throw new Error(uploaded.message||"Could not upload final MP4 to private storage.");
  await supabase("brand_assets?id=eq."+encodeURIComponent(outputAssetId),{
   method:"PATCH",
   body:JSON.stringify({
    status:"review",storage_path:objectPath,provider:"ffmpeg",
    metadata:{
     media_type:"video/mp4",parent_asset_id:job.request.parent_asset_id,
     render_status:"review",scene_count:ordered.length,
     duration_seconds:job.request.duration_seconds,size_bytes:stat.size,
     review_required:true
    },
    updated_at:new Date().toISOString()
   })
  });
  await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id),{
   method:"PATCH",
   body:JSON.stringify({
    status:"completed",provider_status:"completed",
    result:{storage_path:objectPath,mime_type:"video/mp4",size_bytes:stat.size,scene_count:ordered.length},
    completed_at:new Date().toISOString()
   })
  });
  console.log("Rendered video job "+job.id+" from "+ordered.length+" approved clips.");
 }catch(error){
  console.error("Video render failed:",error.message);
  await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id),{
   method:"PATCH",body:JSON.stringify({status:"failed",provider_status:"failed",error_message:String(error.message).slice(0,500),completed_at:new Date().toISOString()})
  });
  await supabase("brand_assets?id=eq."+encodeURIComponent(outputAssetId),{
   method:"PATCH",body:JSON.stringify({status:"failed",metadata:{media_type:"video/mp4",parent_asset_id:job.request.parent_asset_id,job_id:job.id,render_status:"failed",scene_count:job.request.scene_count,duration_seconds:job.request.duration_seconds,error:String(error.message).slice(0,500)}})
  }).catch(()=>{});
 }finally{
  if(directory)await fs.rm(directory,{recursive:true,force:true});
 }
 return true;
}


async function recoverExpiredJobs(){
 const cutoff=new Date(Date.now()-6*60*60*1000).toISOString();
 const stale=await supabase("creative_generation_jobs?operation=eq.video_render&status=eq.running&started_at=lt."+encodeURIComponent(cutoff)+"&select=id,asset_id&limit=10");
 for(const job of stale||[]){
  const assets=await supabase("brand_assets?id=eq."+encodeURIComponent(job.asset_id)+"&select=id,storage_path&limit=1");
  if(assets?.[0]?.storage_path){
   await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id),{
    method:"PATCH",body:JSON.stringify({status:"completed",provider_status:"reconciled_after_worker_timeout",completed_at:new Date().toISOString()})
   });
  }else{
   await supabase("creative_generation_jobs?id=eq."+encodeURIComponent(job.id),{
    method:"PATCH",body:JSON.stringify({status:"queued",started_at:null,provider_status:"requeued_after_worker_timeout"})
   });
  }
 }
}

await recoverExpiredJobs();
let processed=0;
for(let i=0;i<2;i++){
 const found=await processOne();
 if(!found)break;
 processed++;
}
console.log("Video render worker finished. Jobs claimed: "+processed+".");
