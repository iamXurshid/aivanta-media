const fs=require("node:fs");const api=fs.readFileSync("netlify/functions/social-moderation.js","utf8");const sql=fs.readFileSync("supabase/migrations/202612190003_social_moderation.sql","utf8");
for(const [name,ok] of Object.entries({
"session authentication":api.includes("authenticate(event)"),
"admin queue authorization":api.includes("if(!await admin(user.id))"),
"report target validation":api.includes('["post","user","comment"].includes(type)'),
"self-block prevention":api.includes("target===user.id"),
"report length limits":api.includes("slice(0,1000)"),
"audited moderation":api.includes("social_report.status_changed"),
"private report table":sql.includes("revoke all on public.social_reports,public.social_user_blocks from anon,authenticated")
})){if(!ok)throw new Error("Moderation contract failed: "+name)}
console.log("Social moderation contract tests passed.");
