const fs=require("node:fs");const api=fs.readFileSync("netlify/functions/social-earnings.js","utf8");const sql=fs.readFileSync("supabase/migrations/202612190004_social_preferences.sql","utf8");
if(!api.includes("authenticate(event)")||!api.includes("user_id=eq.")||!api.includes("reward_ledger"))throw new Error("Earnings endpoint must authenticate and scope to the current user.");
if(!api.includes("withdrawable balance")||!api.includes('row.status==="available"'))throw new Error("Earnings display must distinguish ledger status from cash payout.");
if(!sql.includes("user_id=auth.uid()")||!sql.includes("personalized_feed_enabled"))throw new Error("Creator preference privacy policy missing.");
console.log("Social monetization and preference contract tests passed.");
