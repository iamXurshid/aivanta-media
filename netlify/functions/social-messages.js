const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authenticate } = require("./_shared/aivanta");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const headers = { "Content-Type":"application/json" };
const bodyOf = event => { try { return JSON.parse(event.body || "{}"); } catch { return {}; } };
async function isMember(conversationId,userId) {
  const rows=await rest("social_conversation_members?conversation_id=eq."+encodeURIComponent(conversationId)+"&user_id=eq."+encodeURIComponent(userId)+"&select=user_id&limit=1");
  return !!rows?.length;
}
// True when either person blocked the other.
async function blockedBetween(userId,otherIds) {
  const ids=otherIds.filter(id=>uuid.test(String(id))&&id!==userId); if(!ids.length)return false;
  const list="in.("+ids.join(",")+")", me="eq."+encodeURIComponent(userId);
  const [byThem,byMe]=await Promise.all([
    rest("social_user_blocks?blocker_id="+list+"&blocked_id="+me+"&select=blocker_id&limit=1"),
    rest("social_user_blocks?blocker_id="+me+"&blocked_id="+list+"&select=blocker_id&limit=1")
  ]);
  return Boolean(byThem?.length||byMe?.length);
}
const BLOCKED_MESSAGE="You cannot send messages to this person.";
exports.handler=async event=>{
  if(event.httpMethod==="OPTIONS") return {statusCode:204,headers,body:""};
  const auth=await authenticate(event); if(auth.error)return auth.error;
  const user=auth.user;
  try {
    if(event.httpMethod==="GET") {
      const memberships=await rest("social_conversation_members?user_id=eq."+encodeURIComponent(user.id)+"&select=conversation_id,last_read_at&order=joined_at.desc&limit=100");
      const ids=(memberships||[]).map(x=>x.conversation_id); if(!ids.length)return json(200,{conversations:[]});
      const [conversations,members,messages]=await Promise.all([
        rest("social_conversations?id=in.("+ids.join(",")+")&select=id,last_message_at,created_at&order=last_message_at.desc"),
        rest("social_conversation_members?conversation_id=in.("+ids.join(",")+")&select=conversation_id,user_id"),
        rest("social_messages?conversation_id=in.("+ids.join(",")+")&select=id,conversation_id,sender_id,body,created_at&order=created_at.desc&limit=300")
      ]);
      const userIds=[...new Set((members||[]).map(x=>x.user_id))];
      const profiles=userIds.length?await rest("social_profiles?user_id=in.("+userIds.join(",")+")&select=user_id,username,display_name,avatar_url"): [];
      return json(200,{conversations:(conversations||[]).map(c=>({...c,members:(members||[]).filter(m=>m.conversation_id===c.id).map(m=>({...m,profile:(profiles||[]).find(p=>p.user_id===m.user_id)||null})),last_message:(messages||[]).find(m=>m.conversation_id===c.id)||null,messages:(messages||[]).filter(m=>m.conversation_id===c.id).reverse()}))});
    }
    const input=bodyOf(event);
    if(event.httpMethod==="POST" && input.action==="start") {
      const target=input.user_id;
      if(!uuid.test(String(target||""))||target===user.id)return json(400,{error:"Choose another valid creator."});
      const profiles=await rest("social_profiles?user_id=eq."+encodeURIComponent(target)+"&select=user_id&limit=1");
      if(!profiles?.length)return json(404,{error:"Creator not found."});
      if(await blockedBetween(user.id,[target]))return json(403,{error:BLOCKED_MESSAGE});
      const existing=await rest("social_conversation_members?user_id=eq."+encodeURIComponent(user.id)+"&select=conversation_id");
      const ids=(existing||[]).map(x=>x.conversation_id);
      if(ids.length){
        const pairs=await rest("social_conversation_members?user_id=eq."+encodeURIComponent(target)+"&conversation_id=in.("+ids.join(",")+")&select=conversation_id");
        for(const pair of pairs||[]){
          const all=await rest("social_conversation_members?conversation_id=eq."+pair.conversation_id+"&select=user_id");
          if(all.length===2 && all.some(x=>x.user_id===user.id))return json(200,{conversation_id:pair.conversation_id,existing:true});
        }
      }
      const created=await rest("social_conversations",{method:"POST",body:JSON.stringify({created_by:user.id}),headers:{"Prefer":"return=representation"}});
      const conversation=created?.[0]; if(!conversation)throw new Error("Could not create conversation.");
      let added;
      try {
        added=await rest("social_conversation_members",{
          method:"POST",
          body:JSON.stringify([{conversation_id:conversation.id,user_id:user.id},{conversation_id:conversation.id,user_id:target}]),
          headers:{"Prefer":"return=representation"}
        });
      } catch (error) {
        await rest("social_conversation_members?conversation_id=eq."+encodeURIComponent(conversation.id),{method:"DELETE",prefer:"return=minimal"}).catch(()=>{});
        await rest("social_conversations?id=eq."+encodeURIComponent(conversation.id)+"&created_by=eq."+encodeURIComponent(user.id),{method:"DELETE",prefer:"return=minimal"}).catch(()=>{});
        throw error;
      }
      if(!Array.isArray(added)||added.length!==2) {
        await rest("social_conversation_members?conversation_id=eq."+encodeURIComponent(conversation.id),{method:"DELETE",prefer:"return=minimal"}).catch(()=>{});
        await rest("social_conversations?id=eq."+encodeURIComponent(conversation.id)+"&created_by=eq."+encodeURIComponent(user.id),{method:"DELETE",prefer:"return=minimal"}).catch(()=>{});
        return json(503,{error:"Conversation could not be initialized. Please try again."});
      }
      return json(201,{conversation_id:conversation.id});
    }
    if(event.httpMethod==="POST" && input.action==="send") {
      const id=input.conversation_id, text=String(input.body||"").trim();
      if(!uuid.test(String(id||""))||!text||text.length>4000)return json(400,{error:"Message must be 1–4000 characters."});
      if(!await isMember(id,user.id))return json(403,{error:"You are not a participant in this conversation."});
      const members=await rest("social_conversation_members?conversation_id=eq."+encodeURIComponent(id)+"&select=user_id");
      if(await blockedBetween(user.id,(members||[]).map(m=>m.user_id)))return json(403,{error:BLOCKED_MESSAGE});
      const inserted=await rest("social_messages",{method:"POST",body:JSON.stringify({conversation_id:id,sender_id:user.id,body:text}),headers:{"Prefer":"return=representation"}});
      if(!inserted?.[0])throw new Error("Message could not be saved.");
      let conversationUpdated=true;
      try {
        const updated=await rest("social_conversations?id=eq."+encodeURIComponent(id),{
          method:"PATCH",body:JSON.stringify({last_message_at:new Date().toISOString()}),prefer:"return=representation"
        });
        conversationUpdated=Array.isArray(updated)&&updated.length===1;
      } catch { conversationUpdated=false; }
      return json(201,{message:inserted[0],conversation_updated:conversationUpdated});
    }
    if(event.httpMethod==="PATCH" && input.action==="read") {
      const id=input.conversation_id;
      if(!uuid.test(String(id||""))||!await isMember(id,user.id))return json(403,{error:"Conversation not available."});
      const updated=await rest("social_conversation_members?conversation_id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id),{
        method:"PATCH",body:JSON.stringify({last_read_at:new Date().toISOString()}),prefer:"return=representation"
      });
      if(!Array.isArray(updated)||updated.length!==1)return json(409,{error:"Conversation membership changed. Reload and try again."});
      return json(200,{ok:true});
    }
    return json(405,{error:"Method not allowed."});
  } catch(error) {
    // Raised by the social_message_guard trigger.
    if(error.databaseMessage==="MESSAGE_BLOCKED")return json(403,{error:BLOCKED_MESSAGE});
    if(error.databaseMessage==="MESSAGE_RATE_LIMIT")return json(429,{error:"You are sending messages too quickly. Please wait a minute and try again."});
    console.error("Social messaging error:",error.message); return json(error.status||500,{error:error.status?error.message:"Messaging is temporarily unavailable."}); }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
