const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const {json,rest,authenticate}=require("./_shared/aivanta");
exports.handler=async event=>{
 if(event.httpMethod==="OPTIONS")return {statusCode:204,headers:{"Content-Type":"application/json"},body:""};
 if(event.httpMethod!=="GET")return json(405,{error:"Method not allowed."});
 const auth=await authenticate(event);if(auth.error)return auth.error;
 try{
  const rows=await rest("reward_ledger?user_id=eq."+encodeURIComponent(auth.user.id)+"&select=id,workspace_id,entry_type,amount,currency,status,policy_version,description,created_at&order=created_at.desc&limit=100");
  const totals=new Map();
  for(const row of rows||[]){
   const currency=String(row.currency||"").toUpperCase();
   if(!currency)continue;
   const bucket=totals.get(currency)||{currency,available:0,pending:0,paid:0,debits:0};
   const amount=Number(row.amount||0);
   if(row.entry_type==="debit"||row.entry_type==="adjustment"&&row.status==="reversed")bucket.debits+=amount;
   else if(row.status==="available")bucket.available+=amount;
   else if(row.status==="pending")bucket.pending+=amount;
   else if(row.status==="paid")bucket.paid+=amount;
   totals.set(currency,bucket);
  }
  return json(200,{balances:[...totals.values()],entries:rows||[],note:"Ledger totals are informational. They do not represent a confirmed cash payout or withdrawable balance."});
 }catch(error){console.error("Creator earnings error:",error.message);return json(500,{error:"Creator earnings are temporarily unavailable. The reward ledger may not be configured."});}
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
