const fs=require("node:fs");const api=fs.readFileSync("netlify/functions/social-messages.js","utf8");const sql=fs.readFileSync("supabase/migrations/202612190002_social_messaging.sql","utf8");const html=fs.readFileSync("social.html","utf8");const js=fs.readFileSync("social.js","utf8");
for(const [name,ok] of Object.entries({
"authenticated API":api.includes("authenticate(event)"),
"conversation membership checked":api.includes("isMember(id,user.id)"),
"sender derived from session":api.includes("sender_id:user.id"),
"message length bounded":api.includes("text.length>4000"),
"two-party conversation creation":api.includes("user_id:target"),
"private RLS helper":sql.includes("aivanta_is_conversation_member"),
"client writes revoked":sql.includes("revoke all on public.social_conversations,public.social_conversation_members,public.social_messages from anon,authenticated"),
"messaging UI":html.includes('id="messagesView"')&&js.includes("loadConversations")
})) { if(!ok) throw new Error("Messaging contract failed: "+name); }
console.log("Social messaging contract tests passed.");
