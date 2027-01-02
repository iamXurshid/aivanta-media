const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const {json,rest,authenticate,audit}=require("./_shared/aivanta");
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const parse=e=>{try{return JSON.parse(e.body||"{}")}catch{return {}}};
async function admin(userId){const rows=await rest("admin_users?user_id=eq."+encodeURIComponent(userId)+"&select=user_id&limit=1");return !!rows?.length}
exports.handler=async event=>{
 if(event.httpMethod==="OPTIONS")return {statusCode:204,headers:{"Content-Type":"application/json"},body:""};
 const auth=await authenticate(event);if(auth.error)return auth.error;const user=auth.user;
 try{
  if(event.httpMethod==="GET"){
   if(!await admin(user.id))return json(403,{error:"Administrator access required."});
   const status=["open","reviewing","actioned","dismissed"].includes(event.queryStringParameters?.status)?event.queryStringParameters.status:"open";
   const reports=await rest("social_reports?status=eq."+status+"&select=*&order=created_at.asc&limit=100");
   const ids=[...new Set((reports||[]).map(r=>r.reporter_id))];
   const profiles=ids.length?await rest("social_profiles?user_id=in.("+ids.join(",")+")&select=user_id,username,display_name"): [];
   return json(200,{reports:(reports||[]).map(r=>({...r,reporter:(profiles||[]).find(p=>p.user_id===r.reporter_id)||null}))});
  }
  const input=parse(event);
  if(event.httpMethod==="POST"&&input.action==="report"){
   const type=String(input.target_type||""),id=String(input.target_id||""),reason=String(input.reason||"").trim().slice(0,80),details=String(input.details||"").trim().slice(0,1000);
   if(!["post","user","comment"].includes(type)||!UUID.test(id)||reason.length<3)return json(400,{error:"Choose valid content and a report reason."});
   if(type==="user"&&id===user.id)return json(400,{error:"You cannot report your own account."});
   const result=await rest("social_reports",{method:"POST",body:JSON.stringify({reporter_id:user.id,target_type:type,target_id:id,reason,details}),headers:{"Prefer":"return=representation,resolution=ignore-duplicates"}});
   await audit(user.id,"social_content.reported",type,id,{reason});
   return json(201,{ok:true,duplicate:!result?.length});
  }
  if(event.httpMethod==="POST"&&input.action==="block"){
   const target=String(input.user_id||"");if(!UUID.test(target)||target===user.id)return json(400,{error:"Choose another valid account."});
   await rest("social_user_blocks",{method:"POST",body:JSON.stringify({blocker_id:user.id,blocked_id:target}),headers:{"Prefer":"resolution=ignore-duplicates,return=minimal"}});
   await audit(user.id,"social_user.blocked","user",target);return json(200,{ok:true});
  }
  if(event.httpMethod==="DELETE"){
   const target=String(event.queryStringParameters?.user_id||"");if(!UUID.test(target))return json(400,{error:"A valid account is required."});
   await rest("social_user_blocks?blocker_id=eq."+encodeURIComponent(user.id)+"&blocked_id=eq."+encodeURIComponent(target),{method:"DELETE",prefer:"return=minimal"});
   return json(200,{ok:true});
  }
  if(event.httpMethod==="PATCH"){
   if(!await admin(user.id))return json(403,{error:"Administrator access required."});
   const id=String(input.report_id||""),status=String(input.status||"");
   if(!UUID.test(id)||!["reviewing","actioned","dismissed"].includes(status))return json(400,{error:"Invalid moderation update."});
   const updated=await rest("social_reports?id=eq."+encodeURIComponent(id)+"&status=neq."+status,{
    method:"PATCH",body:JSON.stringify({status,reviewed_by:user.id,reviewed_at:new Date().toISOString()}),prefer:"return=representation"
   });
   if(!Array.isArray(updated)||updated.length!==1)return json(409,{error:"Report changed or was already reviewed. Refresh the moderation queue."});
   await audit(user.id,"social_report.status_changed","social_report",id,{status});return json(200,{ok:true,report:updated[0]});
  }
  return json(405,{error:"Method not allowed."});
 }catch(error){console.error("Social moderation error:",error.message);return json(error.status||500,{error:error.status?error.message:"Moderation request failed."});}
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
