const crypto=require("node:crypto");
const {json,rest,authenticate,audit}=require("./_shared/aivanta");
const MODEL=process.env.AIVANTA_STRATEGY_MODEL||"gemini-2.5-flash";
const IMAGE_MODEL=process.env.AIVANTA_IMAGE_MODEL||"gemini-2.5-flash-image";
const BUCKET="aivanta-creative-assets";
const WRITE_ROLES=new Set(["owner","admin","editor"]);
async function getClient(id,userId,write=false){
 const rows=await rest("workspace_clients?id=eq."+encodeURIComponent(id)+"&select=id,workspace_id,name,brand_profile&limit=1");
 const c=rows?.[0];if(!c)return null;
 const members=await rest("workspace_members?workspace_id=eq."+encodeURIComponent(c.workspace_id)+"&user_id=eq."+encodeURIComponent(userId)+"&select=role&limit=1");
 const role=members?.[0]?.role;return role&&(!write||WRITE_ROLES.has(role))?c:null;
}
function clean(v,max=4000){return String(v??"").trim().slice(0,max);}
function dbPatch(table,id,data){return rest(table+"?id=eq."+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify(data)});}
async function gemini(model,parts,generationConfig={},timeout=120000){
 if(!process.env.GEMINI_API_KEY)throw Object.assign(new Error("GEMINI_API_KEY is not configured on the server."),{status:503});
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
 try{
  const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(model)+":generateContent?key="+encodeURIComponent(process.env.GEMINI_API_KEY),{
   method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json"},
   body:JSON.stringify({contents:[{role:"user",parts}],generationConfig})
  });
  const p=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(new Error(p.error?.message||"AI provider request failed."),{status:r.status===429?429:502});
  return p;
 }finally{clearTimeout(timer)}
}
async function signedUrl(path){
 const r=await fetch(process.env.SUPABASE_URL+"/storage/v1/object/sign/"+BUCKET+"/"+path,{
  method:"POST",headers:{apikey:process.env.SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+process.env.SUPABASE_SERVICE_ROLE_KEY,"Content-Type":"application/json"},
  body:JSON.stringify({expiresIn:3600})
 });
 const p=await r.json().catch(()=>({}));if(!r.ok)throw new Error(p.message||"Could not create a private media link.");
 return process.env.SUPABASE_URL+"/storage/v1"+(p.signedURL||p.signedUrl||"");
}
async function saveImage(clientId,userId,prompt,title,assetType){
 const assetRows=await rest("brand_assets",{method:"POST",body:JSON.stringify({client_id:clientId,asset_type:assetType,title,status:"generating",prompt,provider:"gemini",metadata:{generation_model:IMAGE_MODEL}})});
 const asset=assetRows?.[0];if(!asset)throw new Error("Could not create the creative asset record.");
 const jobs=await rest("creative_generation_jobs",{method:"POST",body:JSON.stringify({client_id:clientId,asset_id:asset.id,operation:"image_generation",status:"running",provider:"gemini",model:IMAGE_MODEL,request:{prompt,title,asset_type:assetType},created_by:userId,started_at:new Date().toISOString()})});
 const job=jobs?.[0];
 try{
  const payload=await gemini(IMAGE_MODEL,[{text:prompt}],{responseModalities:["IMAGE","TEXT"]},180000);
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
  await dbPatch("brand_assets",asset.id,{status:"review",storage_path:path,provider:"gemini",metadata:{mime_type:mime,size_bytes:bytes.length,generation_model:IMAGE_MODEL,review_required:true}});
  await dbPatch("creative_generation_jobs",job.id,{status:"completed",result:{storage_path:path,mime_type:mime,size_bytes:bytes.length},completed_at:new Date().toISOString()});
  await audit(userId,"creative.image.generated","brand_asset",asset.id,{client_id:clientId,job_id:job.id,model:IMAGE_MODEL});
  return {asset:{...asset,status:"review",storage_path:path,mime_type:mime,preview_url:await signedUrl(path)},job_id:job.id,message:"Image generated and saved privately. Review it before use."};
 }catch(error){
  await dbPatch("brand_assets",asset.id,{status:"failed",metadata:{generation_model:IMAGE_MODEL,error:clean(error.message,500)}});
  if(job)await dbPatch("creative_generation_jobs",job.id,{status:"failed",error_message:clean(error.message,500),completed_at:new Date().toISOString()});
  throw error;
 }
}
async function createVideoPlan(clientId,userId,body,profile){
 const title=clean(body.title,160)||"Untitled video";
 const duration=Math.max(1,Math.min(60,Number(body.duration_minutes)||1));
 const format=clean(body.format,60)||"YouTube long-form";
 const brief=clean(body.brief,5000);
 if(!brief)throw Object.assign(new Error("Add a video brief first."),{status:400});
 const rows=await rest("brand_assets",{method:"POST",body:JSON.stringify({client_id:clientId,asset_type:"other",title:"Video plan · "+title,status:"generating",prompt:brief,provider:"gemini",metadata:{duration_minutes:duration,format}})});
 const asset=rows?.[0];
 const jobs=await rest("creative_generation_jobs",{method:"POST",body:JSON.stringify({client_id:clientId,asset_id:asset.id,operation:"video_plan",status:"running",provider:"gemini",model:MODEL,request:{title,duration_minutes:duration,format,brief},created_by:userId,started_at:new Date().toISOString()})});
 const job=jobs?.[0];
 try{
  const prompt="Create a detailed production plan, not a finished video. Return JSON only with keys title, logline, audience, objective, format, total_duration_seconds, script_outline (array of sections with title, duration_seconds, narration, on_screen_text), scenes (array with scene_number, duration_seconds, visual_description, image_or_video_prompt, voiceover, sound_design, transition), production_notes, editing_checklist. The sum of section durations and scene durations must each equal "+(duration*60)+" seconds. Include enough scenes to make the runtime realistic. Split long narration into scene-sized units. Brand profile: "+JSON.stringify(profile||{})+". Format: "+format+". Video title: "+title+". Brief: "+brief;
  const p=await gemini(MODEL,[{text:prompt}],{temperature:.45,responseMimeType:"application/json"});
  const raw=(p.candidates?.[0]?.content?.parts||[]).map(x=>x.text||"").join("").trim();
  const plan=JSON.parse(raw);
  if(!Array.isArray(plan.scenes)||!plan.scenes.length||!Array.isArray(plan.script_outline))throw new Error("AI returned an incomplete video plan.");
  const sceneSeconds=plan.scenes.reduce((n,s)=>n+Number(s.duration_seconds||0),0);
  if(Math.abs(sceneSeconds-duration*60)>Math.max(5,duration*3))throw new Error("AI video plan duration does not match the requested runtime. Please regenerate.");
  await dbPatch("brand_assets",asset.id,{status:"review",metadata:{duration_minutes:duration,format,video_plan:plan,render_status:"not_connected",review_required:true}});
  await dbPatch("creative_generation_jobs",job.id,{status:"completed",result:{scene_count:plan.scenes.length,total_duration_seconds:sceneSeconds,render_status:"not_connected"},completed_at:new Date().toISOString()});
  await audit(userId,"creative.video_plan.generated","brand_asset",asset.id,{client_id:clientId,job_id:job.id,duration_minutes:duration});
  return {asset:{...asset,status:"review",metadata:{duration_minutes:duration,format,video_plan:plan,render_status:"not_connected"}},job_id:job.id,message:"Video plan and scene breakdown saved. Video rendering is not connected yet."};
 }catch(error){
  await dbPatch("brand_assets",asset.id,{status:"failed",metadata:{duration_minutes:duration,format,error:clean(error.message,500)}});
  if(job)await dbPatch("creative_generation_jobs",job.id,{status:"failed",error_message:clean(error.message,500),completed_at:new Date().toISOString()});
  throw error;
 }
}
exports.handler=async event=>{
 if(event.httpMethod==="OPTIONS")return json(200,{ok:true});
 if(!["GET","POST","PATCH"].includes(event.httpMethod))return json(405,{error:"Method not allowed."});
 try{
  const auth=await authenticate(event);if(auth.error)return auth.error;const user=auth.user;
  if(event.httpMethod==="GET"){
   const clientId=String(event.queryStringParameters?.client_id||"");if(!clientId)return json(400,{error:"client_id is required."});
   if(!await getClient(clientId,user.id))return json(403,{error:"Client access denied."});
   const [assets,jobs]=await Promise.all([
    rest("brand_assets?client_id=eq."+encodeURIComponent(clientId)+"&select=id,asset_type,title,status,prompt,storage_path,provider,metadata,created_at&order=created_at.desc&limit=60"),
    rest("creative_generation_jobs?client_id=eq."+encodeURIComponent(clientId)+"&select=id,operation,status,provider,model,error_message,created_at,completed_at&order=created_at.desc&limit=30")
   ]);
   const enriched=await Promise.all((assets||[]).map(async a=>({...a,preview_url:a.storage_path?await signedUrl(a.storage_path).catch(()=>null):null})));
   return json(200,{assets:enriched,jobs:jobs||[]});
  }
  let body;try{body=JSON.parse(event.body||"{}")}catch{return json(400,{error:"Request body must be valid JSON."})}
  const clientId=String(body.client_id||"");if(!clientId)return json(400,{error:"client_id is required."});
  const client=await getClient(clientId,user.id,event.httpMethod!=="GET");if(!client)return json(403,{error:"Client access denied. Editor role or higher is required."});
  if(event.httpMethod==="PATCH"){
   const id=String(body.asset_id||"");const status=String(body.status||"");
   if(!id||!["approved","rejected"].includes(status))return json(400,{error:"asset_id and approved/rejected status are required."});
   const existing=await rest("brand_assets?id=eq."+encodeURIComponent(id)+"&client_id=eq."+encodeURIComponent(clientId)+"&select=id,status&limit=1");
   if(!existing?.length)return json(404,{error:"Asset not found."});
   if(!["review","brief"].includes(existing[0].status))return json(409,{error:"Only assets awaiting review can be approved or rejected."});
   const saved=await dbPatch("brand_assets",id,{status,updated_at:new Date().toISOString()});
   await audit(user.id,"creative.asset."+status,"brand_asset",id,{client_id:clientId});
   return json(200,{ok:true,asset:saved?.[0]||{id,status}});
  }
  const action=String(body.action||"");
  if(action==="generate_image"){
   const prompt=clean(body.prompt,5000);if(prompt.length<20)return json(400,{error:"Image prompt must be at least 20 characters."});
   const type=["logo","logo_variant","social_template","banner","product_image","ad_creative","other"].includes(body.asset_type)?body.asset_type:"ad_creative";
   const result=await saveImage(clientId,user.id,prompt,clean(body.title,160)||"AI image",type);
   return json(201,result);
  }
  if(action==="create_video_plan"){
   const result=await createVideoPlan(clientId,user.id,body,client.brand_profile||{});
   return json(201,result);
  }
  return json(400,{error:"Unsupported creative action."});
 }catch(error){console.error("AIVANTA Creative Studio error:",error.message);const status=error.status&&error.status<500?error.status:500;return json(status,{error:status===500?"Creative generation failed. Check provider and storage configuration.":error.message});}
};
