const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authenticate, audit } = require("./_shared/aivanta");
const { isClientOwnedPath, encodeStoragePath, clampSignedUrlTtl, resolveSignedStorageUrl, PREVIEW_TTL_SECONDS } = require("./_shared/storage-security");
const { reserveAiRequest } = require("./_shared/usage-limits");
const { requestAiProviderWithCostGuard } = require("./_shared/ai-cost-guard");
const WRITE_ROLES = new Set(["owner","admin","editor"]);
const APPROVER_ROLES = new Set(["owner","admin"]);
const MODEL = process.env.AIVANTA_BRAND_MODEL || process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
async function membership(workspaceId,userId,write=false){
 const rows=await rest("workspace_members?workspace_id=eq."+encodeURIComponent(workspaceId)+"&user_id=eq."+encodeURIComponent(userId)+"&select=role&limit=1");
 const role=rows?.[0]?.role; return role&&(!write||WRITE_ROLES.has(role))?role:null;
}
async function getClient(clientId,userId,write=false){
 const rows=await rest("workspace_clients?id=eq."+encodeURIComponent(clientId)+"&select=id,workspace_id,name,brand_profile&limit=1");
 const c=rows?.[0]; if(!c)return null; const role=await membership(c.workspace_id,userId,write); return role?{...c,role}:null;
}
function clean(value,max=1800){return String(value??"").trim().slice(0,max);}
async function signedUrl(clientId,path){
 if(!isClientOwnedPath(clientId,path))throw new Error("Stored file path is outside this client's private folder.");
 const r=await fetch(process.env.SUPABASE_URL+"/storage/v1/object/sign/aivanta-creative-assets/"+encodeStoragePath(path),{
  method:"POST",headers:{apikey:process.env.SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+process.env.SUPABASE_SERVICE_ROLE_KEY,"Content-Type":"application/json"},
  body:JSON.stringify({expiresIn:clampSignedUrlTtl(PREVIEW_TTL_SECONDS)}),redirect:"error"
 });
 const p=await r.json().catch(()=>({}));
 if(!r.ok)throw new Error(p.message||"Could not create a private logo preview link.");
 return resolveSignedStorageUrl(process.env.SUPABASE_URL,"aivanta-creative-assets",path,p.signedURL||p.signedUrl);
}
function schema(){
 return {type:"OBJECT",properties:{
  brand_name:{type:"STRING"},brand_essence:{type:"STRING"},positioning_statement:{type:"STRING"},
  mission:{type:"STRING"},vision:{type:"STRING"},values:{type:"ARRAY",items:{type:"STRING"}},
  personality:{type:"ARRAY",items:{type:"STRING"}},tone_of_voice:{type:"OBJECT",properties:{description:{type:"STRING"},do:{type:"ARRAY",items:{type:"STRING"}},avoid:{type:"ARRAY",items:{type:"STRING"}}},required:["description","do","avoid"]},
  color_palette:{type:"ARRAY",items:{type:"OBJECT",properties:{name:{type:"STRING"},hex:{type:"STRING"},role:{type:"STRING"},usage:{type:"STRING"}},required:["name","hex","role","usage"]}},
  typography:{type:"OBJECT",properties:{heading_style:{type:"STRING"},body_style:{type:"STRING"},accent_style:{type:"STRING"},font_pairing_rationale:{type:"STRING"}},required:["heading_style","body_style","accent_style","font_pairing_rationale"]},
  logo_system:{type:"OBJECT",properties:{concept:{type:"STRING"},symbol_direction:{type:"STRING"},wordmark_direction:{type:"STRING"},lockups:{type:"ARRAY",items:{type:"STRING"}},clear_space:{type:"STRING"},avoid:{type:"ARRAY",items:{type:"STRING"}}},required:["concept","symbol_direction","wordmark_direction","lockups","clear_space","avoid"]},
  visual_language:{type:"OBJECT",properties:{photography:{type:"STRING"},illustration:{type:"STRING"},layout:{type:"STRING"},iconography:{type:"STRING"},motion:{type:"STRING"}},required:["photography","illustration","layout","iconography","motion"]},
  brand_applications:{type:"ARRAY",items:{type:"OBJECT",properties:{asset:{type:"STRING"},direction:{type:"STRING"}},required:["asset","direction"]}},
  brandbook_outline:{type:"ARRAY",items:{type:"STRING"}},rebrand_migration:{type:"ARRAY",items:{type:"STRING"}},
  logo_generation_prompts:{type:"ARRAY",items:{type:"OBJECT",properties:{variant:{type:"STRING"},prompt:{type:"STRING"}},required:["variant","prompt"]}},
  assumptions:{type:"ARRAY",items:{type:"STRING"}}
 },required:["brand_name","brand_essence","positioning_statement","mission","vision","values","personality","tone_of_voice","color_palette","typography","logo_system","visual_language","brand_applications","brandbook_outline","rebrand_migration","logo_generation_prompts","assumptions"]};
}
exports.handler=async event=>{
 if(event.httpMethod==="OPTIONS")return json(200,{ok:true});
 if(!["GET","POST","PATCH"].includes(event.httpMethod))return json(405,{error:"Method not allowed."});
 try{
  const auth=await authenticate(event);if(auth.error)return auth.error;const user=auth.user;
  if(event.httpMethod==="GET"){
   const clientId=String(event.queryStringParameters?.client_id||"");
   if(!clientId)return json(400,{error:"client_id is required."});
   const client=await getClient(clientId,user.id);if(!client)return json(403,{error:"Client access denied."});
   const [identities,assets]=await Promise.all([
    rest("brand_identity_versions?client_id=eq."+encodeURIComponent(clientId)+"&select=id,version,identity,status,created_at&order=version.desc&limit=10"),
    rest("brand_assets?client_id=eq."+encodeURIComponent(clientId)+"&select=id,identity_version_id,asset_type,title,status,prompt,public_url,storage_path,provider,metadata,created_at&order=created_at.desc&limit=50")
   ]);
   const visibleAssets=await Promise.all((assets||[]).map(async asset=>({
    ...asset,
    preview_url:asset.storage_path?await signedUrl(clientId,asset.storage_path).catch(()=>null):null
   })));
   return json(200,{identities:identities||[],assets:visibleAssets});
  }
  let body;try{body=JSON.parse(event.body||"{}")}catch{return json(400,{error:"Request body must be valid JSON."})}
  const clientId=String(body.client_id||"");if(!clientId)return json(400,{error:"client_id is required."});
  const client=await getClient(clientId,user.id,true);if(!client)return json(403,{error:"Client access denied. Editor role or higher is required."});
  if(event.httpMethod==="PATCH" && body.action==="restore_version"){
   const sourceId=String(body.version_id||"");
   if(!sourceId)return json(400,{error:"version_id is required."});
   const sourceRows=await rest("brand_identity_versions?id=eq."+encodeURIComponent(sourceId)+"&client_id=eq."+encodeURIComponent(clientId)+"&select=id,version,identity,input_snapshot&limit=1");
   const source=sourceRows?.[0];if(!source)return json(404,{error:"Brand version not found for this client."});
   const latest=await rest("brand_identity_versions?client_id=eq."+encodeURIComponent(clientId)+"&select=version&order=version.desc&limit=1");
   const nextVersion=Number(latest?.[0]?.version||0)+1;
   const restored=await rest("brand_identity_versions",{method:"POST",body:JSON.stringify({client_id:clientId,version:nextVersion,identity:source.identity,input_snapshot:source.input_snapshot||{},status:"draft",created_by:user.id})});
   const row=restored?.[0];if(!row)return json(500,{error:"Could not restore this brand version."});
   await audit(user.id,"marketing.brand_identity.restored","brand_identity_version",row.id,{client_id:clientId,source_version:source.version,version:nextVersion});
   return json(201,{ok:true,identity_version:row,message:"Restored as a new draft version. Previous versions were preserved."});
  }
  if(event.httpMethod==="PATCH" && body.action==="save_svg_logo"){
   const assetId=String(body.asset_id||"");
   const encoded=String(body.svg_base64||"");
   if(!assetId||!encoded)return json(400,{error:"asset_id and svg_base64 are required."});
   if(encoded.length>2*1024*1024)return json(413,{error:"SVG file exceeds the 1.5 MB limit."});
   let svg;try{svg=Buffer.from(encoded,"base64").toString("utf8")}catch{return json(400,{error:"Invalid SVG encoding."})}
   if(!svg.trim().startsWith("<svg")||!svg.includes("</svg>")||/<(script|foreignObject|iframe|object|embed)\b/i.test(svg)||/\son[a-z]+\s*=|javascript:|<\?xml-stylesheet|https?:\/\//i.test(svg)||/\b(?:href|xlink:href)\s*=\s*["'](?!#)/i.test(svg))
    return json(422,{error:"SVG contains unsupported or unsafe markup."});
   const rows=await rest("brand_assets?id=eq."+encodeURIComponent(assetId)+"&client_id=eq."+encodeURIComponent(clientId)+"&select=id,identity_version_id,asset_type,title,status&limit=1");
   const asset=rows?.[0];if(!asset)return json(404,{error:"Logo asset not found for this client."});
   if(!["logo","logo_variant"].includes(asset.asset_type))return json(422,{error:"Only logo assets can be saved here."});
   const bytes=Buffer.from(svg,"utf8");
   const path=clientId+"/"+require("node:crypto").randomUUID()+".svg";
   const upload=await fetch(process.env.SUPABASE_URL+"/storage/v1/object/aivanta-creative-assets/"+path,{
    method:"POST",headers:{apikey:process.env.SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+process.env.SUPABASE_SERVICE_ROLE_KEY,"Content-Type":"image/svg+xml","x-upsert":"false"},body:bytes
   });
   const up=await upload.json().catch(()=>({}));if(!upload.ok)throw Object.assign(new Error(up.message||"Could not store the SVG logo."),{status:upload.status});
   await rest("brand_assets?id=eq."+encodeURIComponent(assetId)+"&client_id=eq."+encodeURIComponent(clientId),{method:"PATCH",body:JSON.stringify({status:"review",storage_path:path,provider:"local_svg",metadata:{mime_type:"image/svg+xml",size_bytes:bytes.length,generation_model:"aivanta-free-svg-engine",review_required:true,persisted:true},updated_at:new Date().toISOString()})});
   await audit(user.id,"marketing.brand_logo.svg_saved","brand_asset",assetId,{client_id:clientId,identity_version_id:asset.identity_version_id,storage_path:path});
   return json(200,{ok:true,asset_id:assetId,storage_path:path,message:"Free SVG logo saved to the client asset library."});
  }
  if(event.httpMethod==="PATCH"){
   if(!APPROVER_ROLES.has(client.role))return json(403,{error:"Only workspace owners and admins can approve or reject brand assets."});
   const assetId=String(body.asset_id||"");
   const nextStatus=String(body.status||"");
   if(!assetId||!["approved","rejected"].includes(nextStatus))return json(400,{error:"asset_id and a valid review status are required."});
   const rows=await rest("brand_assets?id=eq."+encodeURIComponent(assetId)+"&client_id=eq."+encodeURIComponent(clientId)+"&select=id,status,identity_version_id,asset_type&limit=1");
   const asset=rows?.[0];if(!asset)return json(404,{error:"Logo asset not found for this client."});
   if(!["logo","logo_variant"].includes(asset.asset_type))return json(422,{error:"Only logo assets can be reviewed here."});
   if(nextStatus==="approved"){
    await rest("brand_assets?id=eq."+encodeURIComponent(assetId)+"&client_id=eq."+encodeURIComponent(clientId),{method:"PATCH",body:JSON.stringify({status:"approved",updated_at:new Date().toISOString()})});
    await rest("brand_assets?client_id=eq."+encodeURIComponent(clientId)+"&asset_type=in.(logo,logo_variant)&status=eq.approved&id=neq."+encodeURIComponent(assetId),{method:"PATCH",body:JSON.stringify({status:"review",updated_at:new Date().toISOString()})});
    if(asset.identity_version_id)await rest("brand_identity_versions?id=eq."+encodeURIComponent(asset.identity_version_id)+"&client_id=eq."+encodeURIComponent(clientId),{method:"PATCH",body:JSON.stringify({status:"approved",approved_by:user.id,approved_at:new Date().toISOString()})});
   }else{
    await rest("brand_assets?id=eq."+encodeURIComponent(assetId)+"&client_id=eq."+encodeURIComponent(clientId),{method:"PATCH",body:JSON.stringify({status:"rejected",updated_at:new Date().toISOString()})});
   }
   await audit(user.id,"marketing.brand_logo."+nextStatus,"brand_asset",assetId,{client_id:clientId,identity_version_id:asset.identity_version_id});
   return json(200,{ok:true,status:nextStatus,message:nextStatus==="approved"?"Logo approved.":"Logo rejected."});
  }
  const profile=client.brand_profile||{};
  if(!profile.business_name||!profile.industry||!profile.description||!profile.target_audience)
   return json(422,{error:"Complete and save the required brand profile in Brand Strategy before generating a visual identity."});
  if(!process.env.GEMINI_API_KEY)return json(503,{error:"AI is temporarily unavailable. Please try again later."});
  await reserveAiRequest(client.workspace_id, "brand-os:" + require("node:crypto").randomUUID());
  const prompt=[
   "Act as a senior brand strategist and identity designer. Create a coherent, production-ready brand identity system.",
   "Use the business profile as truth. Do not invent customer research or claim trademark availability. Treat font suggestions as style directions unless exact licensing is verified.",
   "Provide accessible color contrast guidance, practical logo directions and clear do/don't rules. Return valid JSON only.",
   "For every color include a six-digit HEX code. Make palettes coherent and explain semantic roles. Include primary, secondary, accent, background and text roles.",
   "Logo prompts must describe original, simple, scalable vector-like marks on clean backgrounds and must not imitate existing brands.",
   "Business profile:",JSON.stringify(profile)
  ].join("\n\n");
  const maxAttempts=3;
  let payload=null,lastStatus=502,lastProviderCode="PROVIDER_ERROR",lastProviderMessage="Brand identity provider request failed.";
  for(let attempt=1;attempt<=maxAttempts;attempt++){
   const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),90000);
   try{
    const guarded=await requestAiProviderWithCostGuard({
     workspaceId:client.workspace_id,provider:"gemini",model:MODEL,prompt,maxOutputTokens:8192,
     request:outputLimit=>fetch("https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(MODEL)+":generateContent?key="+encodeURIComponent(process.env.GEMINI_API_KEY),{
      method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json"},
      body:JSON.stringify({contents:[{role:"user",parts:[{text:prompt}]}],generationConfig:{temperature:.35,maxOutputTokens:outputLimit,responseMimeType:"application/json",responseSchema:schema()}})
     })
    });
    const response=guarded.response;
    payload=guarded.payload;
    if(response.ok){lastStatus=response.status;break;}
    lastStatus=response.status;
    lastProviderCode=payload.error?.status||"PROVIDER_ERROR";
    lastProviderMessage=payload.error?.message||payload.message||"Brand identity provider request failed.";
    console.error("AIVANTA Brand OS provider error (attempt "+attempt+"/"+maxAttempts+"):",response.status,lastProviderMessage);
    const isTransient=false; // Ambiguous 408/5xx outcomes are held for reconciliation by the cost guard; never retry them.
    if(response.status===429||!isTransient||attempt===maxAttempts){
     if(response.status===429){
      return json(429,{error:"The AI brand generator quota is currently exhausted or rate-limited. Please try again later after quota resets.",code:"PROVIDER_QUOTA_EXHAUSTED",retryable:false});
     }
     if(isTransient){
      return json(503,{error:"The AI brand generator is temporarily experiencing high demand. Please wait a moment and try again.",code:"PROVIDER_TEMPORARILY_UNAVAILABLE",retryable:true});
     }
     return json(502,{error:"Brand identity generation could not be completed right now. Please try again.",code:lastProviderCode,retryable:false});
    }
    await new Promise(resolve=>setTimeout(resolve,attempt*1000));
   }finally{clearTimeout(timer)}
  }
  const raw=(payload.candidates?.[0]?.content?.parts||[]).map(x=>x.text||"").join("").trim();
  let identity;try{identity=JSON.parse(raw)}catch{return json(502,{error:"AI returned an invalid brand identity format. Please retry."})}
  if(!Array.isArray(identity.color_palette)||identity.color_palette.length<4||!Array.isArray(identity.logo_generation_prompts))
   return json(502,{error:"AI did not return a complete visual identity. Please retry."});
  for(const color of identity.color_palette){if(!/^#[0-9A-Fa-f]{6}$/.test(color.hex||""))return json(502,{error:"Brand palette contains an invalid HEX color. Please regenerate."})}
  const prev=await rest("brand_identity_versions?client_id=eq."+encodeURIComponent(clientId)+"&select=version&order=version.desc&limit=1");
  const version=Number(prev?.[0]?.version||0)+1;
  const saved=await rest("brand_identity_versions",{method:"POST",body:JSON.stringify({client_id:clientId,version,identity,input_snapshot:profile,created_by:user.id})});
  const versionId=saved?.[0]?.id;
  const assets=[];
  for(const item of identity.logo_generation_prompts.slice(0,6)){
   assets.push({client_id:clientId,identity_version_id:versionId,asset_type:"logo",title:"Logo concept · "+clean(item.variant,80),status:"brief",prompt:clean(item.prompt,4000),provider:"prompt_only",metadata:{generation_ready:false,reason:"Image-generation provider adapter is not connected yet."},created_by:user.id});
  }
  if(assets.length)await rest("brand_assets",{method:"POST",body:JSON.stringify(assets)});
  await audit(user.id,"marketing.brand_identity.generated","brand_identity_version",versionId,{client_id:clientId,version,model:MODEL});
  return json(201,{identity_version:saved?.[0]||{id:versionId,version,identity},message:"Brand identity system generated and saved as a draft. Logo prompts are ready to use in Creative Studio; image output still requires review."});
 }catch(error){
  console.error("AIVANTA Brand OS error:",error.message);
  if(error.name==="AbortError")return json(504,{error:"Brand identity generation timed out. Please try again."});
  const status=error.status&&error.status<500?error.status:500;
  return json(status,{error:status<500?error.message:"Brand identity generation could not be completed right now. Please try again.",code:error.code||undefined,upgrade:error.upgrade||undefined});
 }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
