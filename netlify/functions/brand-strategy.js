const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authenticate, audit } = require("./_shared/aivanta");
const { reserveAiRequest, releaseUsage } = require("./_shared/usage-limits");
const { requestAiProviderWithCostGuard } = require("./_shared/ai-cost-guard");
const WRITE_ROLES = new Set(["owner", "admin", "editor"]);
const MAX_PROFILE_BYTES = 12000;
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

async function membership(workspaceId, userId, write = false) {
  const rows = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(workspaceId) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  const role = rows?.[0]?.role;
  return Boolean(role && (!write || WRITE_ROLES.has(role)));
}
async function getClient(clientId, userId, write = false) {
  const rows = await rest("workspace_clients?id=eq." + encodeURIComponent(clientId) +
    "&select=id,workspace_id,name,slug,brand_profile&limit=1");
  const client = rows?.[0];
  if (!client || !(await membership(client.workspace_id, userId, write))) return null;
  return client;
}
const STRATEGY_PARTS = {
  positioning:{required:["positioning","value_proposition","audience_segments"],properties:{
    positioning:{type:"STRING"},value_proposition:{type:"STRING"},
    audience_segments:{type:"ARRAY",items:{type:"OBJECT",properties:{name:{type:"STRING"},needs:{type:"STRING"},message:{type:"STRING"}},required:["name","needs","message"]}}
  }},
  content:{required:["content_pillars","channel_strategy"],properties:{
    content_pillars:{type:"ARRAY",items:{type:"OBJECT",properties:{name:{type:"STRING"},purpose:{type:"STRING"},ideas:{type:"ARRAY",items:{type:"STRING"}}},required:["name","purpose","ideas"]}},
    channel_strategy:{type:"ARRAY",items:{type:"OBJECT",properties:{channel:{type:"STRING"},role:{type:"STRING"},cadence:{type:"STRING"}},required:["channel","role","cadence"]}}
  }},
  campaigns:{required:["campaigns"],properties:{
    campaigns:{type:"ARRAY",items:{type:"OBJECT",properties:{name:{type:"STRING"},objective:{type:"STRING"},offer:{type:"STRING"},steps:{type:"ARRAY",items:{type:"STRING"}}},required:["name","objective","offer","steps"]}}
  }},
  calendar_a:{required:["calendar_30_days"],properties:{calendar_30_days:{type:"ARRAY",items:{type:"OBJECT",properties:{day:{type:"INTEGER"},channel:{type:"STRING"},format:{type:"STRING"},topic:{type:"STRING"},hook:{type:"STRING"},cta:{type:"STRING"},objective:{type:"STRING"}},required:["day","channel","format","topic","hook","cta","objective"]}}}},
  calendar_b:{required:["calendar_30_days"],properties:{calendar_30_days:{type:"ARRAY",items:{type:"OBJECT",properties:{day:{type:"INTEGER"},channel:{type:"STRING"},format:{type:"STRING"},topic:{type:"STRING"},hook:{type:"STRING"},cta:{type:"STRING"},objective:{type:"STRING"}},required:["day","channel","format","topic","hook","cta","objective"]}}}},
  calendar_c:{required:["calendar_30_days"],properties:{calendar_30_days:{type:"ARRAY",items:{type:"OBJECT",properties:{day:{type:"INTEGER"},channel:{type:"STRING"},format:{type:"STRING"},topic:{type:"STRING"},hook:{type:"STRING"},cta:{type:"STRING"},objective:{type:"STRING"}},required:["day","channel","format","topic","hook","cta","objective"]}}}},
  calendar_d:{required:["calendar_30_days"],properties:{calendar_30_days:{type:"ARRAY",items:{type:"OBJECT",properties:{day:{type:"INTEGER"},channel:{type:"STRING"},format:{type:"STRING"},topic:{type:"STRING"},hook:{type:"STRING"},cta:{type:"STRING"},objective:{type:"STRING"}},required:["day","channel","format","topic","hook","cta","objective"]}}}},
  calendar_e:{required:["calendar_30_days"],properties:{calendar_30_days:{type:"ARRAY",items:{type:"OBJECT",properties:{day:{type:"INTEGER"},channel:{type:"STRING"},format:{type:"STRING"},topic:{type:"STRING"},hook:{type:"STRING"},cta:{type:"STRING"},objective:{type:"STRING"}},required:["day","channel","format","topic","hook","cta","objective"]}}}},
  calendar_f:{required:["calendar_30_days"],properties:{calendar_30_days:{type:"ARRAY",items:{type:"OBJECT",properties:{day:{type:"INTEGER"},channel:{type:"STRING"},format:{type:"STRING"},topic:{type:"STRING"},hook:{type:"STRING"},cta:{type:"STRING"},objective:{type:"STRING"}},required:["day","channel","format","topic","hook","cta","objective"]}}}},
  measurement:{required:["kpis","assumptions","first_week_actions"],properties:{kpis:{type:"ARRAY",items:{type:"STRING"}},assumptions:{type:"ARRAY",items:{type:"STRING"}},first_week_actions:{type:"ARRAY",items:{type:"STRING"}}}}
};
function parseModelJson(raw) {
  const text = String(raw || "").trim().replace(/^\uFEFF/, "");
  if (!text) throw new Error("AI returned an empty response.");
  const unfenced = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
  try { return JSON.parse(unfenced); } catch {}
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try { return JSON.parse(unfenced.slice(start, end + 1)); } catch {}
  }
  throw new Error("AI response was not valid JSON: " + unfenced.slice(0, 180));
}
function cleanProfile(input) {
  const p = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const fields = ["business_name","industry","website","location","description","products_services",
    "target_audience","customer_pain_points","competitors","brand_voice","unique_value",
    "marketing_goals","primary_channels","monthly_budget","language","restrictions"];
  const out = {};
  for (const key of fields) {
    const value = p[key];
    out[key] = Array.isArray(value) ? value.map(v => String(v).trim().slice(0,240)).filter(Boolean).slice(0,20)
      : String(value ?? "").trim().slice(0,2000);
  }
  if (Buffer.byteLength(JSON.stringify(out), "utf8") > MAX_PROFILE_BYTES) throw new Error("Brand profile is too large.");
  if (!out.business_name || !out.industry || !out.description || !out.target_audience) {
    throw new Error("Business name, industry, description and target audience are required.");
  }
  return out;
}
exports.handler = async event => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (!["GET","POST","PATCH","DELETE"].includes(event.httpMethod)) return json(405,{error:"Method not allowed."});
  try {
    const auth = await authenticate(event);
    if (auth.error) return auth.error;
    const user = auth.user;
    if (event.httpMethod === "GET") {
      const clientId = String(event.queryStringParameters?.client_id || "");
      if (clientId) {
        const client = await getClient(clientId,user.id);
        if (!client) return json(403,{error:"Client access denied."});
        const strategies = await rest("marketing_strategies?client_id=eq."+encodeURIComponent(clientId)+
          "&select=id,version,model,strategy,created_at&order=version.desc&limit=1");
        return json(200,{strategy:strategies?.[0]||null});
      }
      const workspaceId = String(event.queryStringParameters?.workspace_id || "");
      if (!workspaceId || !(await membership(workspaceId,user.id))) return json(403,{error:"Workspace access denied."});
      const clients = await rest("workspace_clients?workspace_id=eq."+encodeURIComponent(workspaceId)+
        "&select=id,workspace_id,name,slug,brand_profile,status&order=created_at.desc");
      return json(200,{clients:clients||[]});
    }
    let body;
    try { body=JSON.parse(event.body||"{}"); } catch { return json(400,{error:"Request body must be valid JSON."}); }
    const clientId=String(body.client_id||"");
    if (!clientId) return json(400,{error:"client_id is required."});
    const client=await getClient(clientId,user.id,true);
    if (!client) return json(403,{error:"Client access denied. Editor role or higher is required."});

    if (body.action === "clear_strategy_history" && event.httpMethod === "DELETE") {
      const deleted = await rest("marketing_strategies?client_id=eq." + encodeURIComponent(clientId), { method: "DELETE" });
      await audit(user.id, "marketing.strategy.history_cleared", "workspace_client", clientId, { scope: "marketing_strategies_only" });
      return json(200, { ok: true, message: "Saved strategy history cleared. Brand profile preserved." });
    }
    if (body.action === "save_profile" && event.httpMethod === "PATCH") {
      const profile=cleanProfile(body.profile);
      const rows=await rest("workspace_clients?id=eq."+encodeURIComponent(clientId),{
        method:"PATCH",body:JSON.stringify({brand_profile:profile,updated_at:new Date().toISOString()})
      });
      await audit(user.id,"marketing.brand_profile.updated","workspace_client",clientId,{fields:Object.keys(profile)});
      return json(200,{profile:rows?.[0]?.brand_profile||profile,message:"Brand profile saved."});
    }
    if (body.action === "generate_strategy_part" && event.httpMethod === "POST") {
      const profile=cleanProfile(client.brand_profile);
      if (!process.env.GEMINI_API_KEY) return json(503,{error:"AI is temporarily unavailable. Please try again later."});
      const part=String(body.part||"");
      const spec=STRATEGY_PARTS[part];
      if(!spec) return json(400,{error:"Unknown strategy generation part."});
      const aiRequestKey = "brand-strategy-part:" + require("node:crypto").randomUUID();
      await reserveAiRequest(client.workspace_id, aiRequestKey);
      const ranges={calendar_a:[1,5],calendar_b:[6,10],calendar_c:[11,15],calendar_d:[16,20],calendar_e:[21,25],calendar_f:[26,30]};
      const range=ranges[part];
      const task=part==="positioning"?"Create a concise positioning statement, value proposition and exactly 3 audience segments.":part==="content"?"Create exactly 4 content pillars and a practical channel strategy for the supplied channels.":part==="campaigns"?"Create exactly 3 realistic marketing campaigns with objective, offer and 3 concise steps each.":
        range?"Create exactly 5 compact actionable calendar entries for days "+range[0]+" through "+range[1]+". Each field must be brief (max 12 words); avoid explanations, markdown and extra keys.":
        "Create 5 measurable KPIs, 5 clearly labeled assumptions, and 7 prioritized first-week actions.";
      const prompt=["Create this section of a practical marketing strategy. Return ONLY JSON matching the schema. Do not invent market statistics or competitor facts. Use the business profile as source of truth; keep the plan realistic for its budget, location, language and channels.",task,"Write human-readable fields in "+(profile.language||"Uzbek")+".","Business profile:",JSON.stringify(profile)].join("\n\n");
      // Use current, known Gemini model IDs for the chunked generator. Do not append a stale GEMINI_MODEL override here.
      const models=["gemini-3.5-flash-lite","gemini-3.8-flash"];
      let result=null,lastMessage="Provider temporarily unavailable.",lastStatus=503,usedModel=null,providerDispatched=false;
      for(const model of models){
        for(let attempt=0;attempt<1;attempt++){
          const controller=new AbortController();
          const timer=setTimeout(()=>controller.abort(),8000);
          let guarded;
          try{
            guarded=await requestAiProviderWithCostGuard({
              workspaceId:client.workspace_id,model,prompt:prompt+(attempt?"\\n\\nReturn compact JSON only. Keep every value concise and complete.":""),
              maxOutputTokens:part.startsWith("calendar")?900:800,
              request:outputLimit=>{
                providerDispatched=true;
                return fetch("https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(model)+":generateContent?key="+encodeURIComponent(process.env.GEMINI_API_KEY),{
                  method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json"},
                  body:JSON.stringify({contents:[{role:"user",parts:[{text:prompt+(attempt?"\\n\\nReturn compact JSON only. Keep every value concise and complete.":"")}]}],generationConfig:{temperature:0.2,maxOutputTokens:outputLimit,responseMimeType:"application/json",responseSchema:{type:"OBJECT",properties:spec.properties,required:spec.required}}})
                });
              }
            });
          }catch(e){
            clearTimeout(timer);
            if(e.code==="AI_MODEL_RATE_NOT_CONFIGURED"){lastMessage=e.message;lastStatus=503;continue;}
            if(["COST_RESERVATION_FAILED","COST_RESERVATION_DUPLICATE","AI_COST_ALREADY_SETTLED","AI_COST_RATES_NOT_CONFIGURED"].includes(e.code)){
              if(!providerDispatched)await releaseUsage(client.workspace_id,"monthly_ai_requests",aiRequestKey);
              throw e;
            }
            if(["AI_COST_OUTCOME_UNCERTAIN","AI_COST_STATE_UPDATE_FAILED","AI_COST_SETTLEMENT_FAILED","AI_COST_UNCERTAIN_MARK_FAILED"].includes(e.code))throw e;
            if(["COST_BUDGET_EXCEEDED","BUDGET_NOT_CONFIGURED"].includes(e.code)){
              if(!providerDispatched)await releaseUsage(client.workspace_id,"monthly_ai_requests",aiRequestKey);
              throw e;
            }
            lastMessage=e.message||lastMessage;lastStatus=e.status||503;continue;
          }
          clearTimeout(timer);
          const response=guarded.response;
          const providerResult=guarded.payload;
          if(!response.ok){
            lastStatus=response.status;
            lastMessage=providerResult.error?.message||("HTTP "+response.status);
            if(response.status===404 || (response.status===400 && /model|not found|not available/i.test(lastMessage))) break;
            if([408,429,500,502,503,504].includes(response.status)) continue;
            return json(502,{error:"AI provider error: "+lastMessage.slice(0,220)});
          }
          const raw=(providerResult.candidates?.[0]?.content?.parts||[]).map(p=>p.text||"").join("").trim();
          try{
            const candidate=parseModelJson(raw);
            if(!spec.required.every(key=>Object.prototype.hasOwnProperty.call(candidate,key)))throw new Error("Required JSON fields are missing.");
            if(range&&(!Array.isArray(candidate.calendar_30_days)||candidate.calendar_30_days.length!==5||candidate.calendar_30_days.some((x,i)=>Number(x.day)!==range[0]+i)))throw new Error("Calendar entries are incomplete.");
            result=candidate;usedModel=model;break;
          }catch(e){
            lastMessage=e.message+" Finish reason: "+String(providerResult.candidates?.[0]?.finishReason||"unknown");
            lastStatus=502;
            console.error("AIVANTA strategy part retry:",part,model,"attempt",attempt+1,lastMessage);
          }
        }
        if(result)break;
      }
      if(!result){if(!providerDispatched)await releaseUsage(client.workspace_id,"monthly_ai_requests",aiRequestKey);return json(lastStatus===429?429:502,{error:"AI "+part+" bo‘limini to‘liq JSON formatida yarata olmadi. Oxirgi sabab: "+lastMessage.slice(0,180)});}
      if(range&&(!Array.isArray(result.calendar_30_days)||result.calendar_30_days.length!==5||result.calendar_30_days.some((x,i)=>Number(x.day)!==range[0]+i)))return json(502,{error:"Kontent kalendari bo‘limi to‘liq emas. Qayta urinib ko‘ring."});
      return json(200,{part,result,model:usedModel});
    }
    if (body.action === "save_generated_strategy" && event.httpMethod === "POST") {
      const profile=cleanProfile(client.brand_profile);
      const strategy=body.strategy;
      if(!strategy||!Array.isArray(strategy.calendar_30_days)||strategy.calendar_30_days.length!==30||new Set(strategy.calendar_30_days.map(x=>Number(x?.day))).size!==30||strategy.calendar_30_days.some((x,i)=>!x||Number(x.day)<1||Number(x.day)>30)||Array.from({length:30},(_,i)=>i+1).some(day=>!strategy.calendar_30_days.some(x=>Number(x.day)===day)))return json(400,{error:"Complete calendar with unique days 1–30 is required."});
      const previous=await rest("marketing_strategies?client_id=eq."+encodeURIComponent(clientId)+"&select=version&order=version.desc&limit=1");
      const version=Number(previous?.[0]?.version||0)+1;
      const saved=await rest("marketing_strategies",{method:"POST",body:JSON.stringify({client_id:clientId,version,model:String(body.model||MODEL),strategy,input_snapshot:profile,created_by:user.id})});
      await audit(user.id,"marketing.strategy.generated","marketing_strategy",saved?.[0]?.id,{client_id:clientId,version,model:body.model||MODEL});
      return json(201,{strategy:saved?.[0]||{id:null,version,strategy},message:"30-day marketing strategy generated and saved."});
    }
    if (body.action === "generate_strategy" && event.httpMethod === "POST") {
      const profile=cleanProfile(client.brand_profile);
      if (!process.env.GEMINI_API_KEY) return json(503,{error:"AI is temporarily unavailable. Please try again later."});
      const aiRequestKey = "brand-strategy:" + require("node:crypto").randomUUID();
      await reserveAiRequest(client.workspace_id, aiRequestKey);
      const prompt=[
        "Create a practical, evidence-aware marketing strategy for this business.",
        "Return ONLY valid JSON matching the requested schema. Do not invent market statistics, competitor facts, or performance guarantees.",
        "Use the supplied business profile as source of truth. Clearly label assumptions and recommend low-cost tests.",
        "Create a 30-day calendar with one actionable item per day, platform-specific content formats, a hook, CTA and objective.",
        "Keep the plan realistic for the stated budget, location, language and channels.",
        "Write every human-readable strategy field in the requested content language: "+(profile.language||"Uzbek")+". Keep JSON property names and schema keys in English.",
        "Business profile:",JSON.stringify(profile)
      ].join("\n\n");
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),90000);
      let payload, usedModel=null, lastProviderMessage="The AI provider is temporarily unavailable.", lastProviderStatus=503, providerDispatched=false;
      const models=[...new Set(["gemini-3.5-flash-lite","gemini-3.8-flash",MODEL])];
      const requestBody={
        contents:[{role:"user",parts:[{text:prompt}]}],
        generationConfig:{maxOutputTokens:4096,responseMimeType:"application/json",
          responseSchema:{type:"OBJECT",properties:{
            positioning:{type:"STRING"},value_proposition:{type:"STRING"},
            audience_segments:{type:"ARRAY",items:{type:"OBJECT",properties:{name:{type:"STRING"},needs:{type:"STRING"},message:{type:"STRING"}},required:["name","needs","message"]}},
            content_pillars:{type:"ARRAY",items:{type:"OBJECT",properties:{name:{type:"STRING"},purpose:{type:"STRING"},ideas:{type:"ARRAY",items:{type:"STRING"}}},required:["name","purpose","ideas"]}},
            channel_strategy:{type:"ARRAY",items:{type:"OBJECT",properties:{channel:{type:"STRING"},role:{type:"STRING"},cadence:{type:"STRING"}},required:["channel","role","cadence"]}},
            campaigns:{type:"ARRAY",items:{type:"OBJECT",properties:{name:{type:"STRING"},objective:{type:"STRING"},offer:{type:"STRING"},steps:{type:"ARRAY",items:{type:"STRING"}}},required:["name","objective","offer","steps"]}},
            calendar_30_days:{type:"ARRAY",items:{type:"OBJECT",properties:{day:{type:"INTEGER"},channel:{type:"STRING"},format:{type:"STRING"},topic:{type:"STRING"},hook:{type:"STRING"},cta:{type:"STRING"},objective:{type:"STRING"}},required:["day","channel","format","topic","hook","cta","objective"]}},
            kpis:{type:"ARRAY",items:{type:"STRING"}},assumptions:{type:"ARRAY",items:{type:"STRING"}},first_week_actions:{type:"ARRAY",items:{type:"STRING"}}
          },required:["positioning","value_proposition","audience_segments","content_pillars","channel_strategy","campaigns","calendar_30_days","kpis","assumptions","first_week_actions"]}
        }
      };
      try {
        for (const model of models) {
          const attempts=model===MODEL?2:1;
          for (let attempt=0;attempt<attempts;attempt++) {
            try {
              const guarded=await requestAiProviderWithCostGuard({
                workspaceId:client.workspace_id,model,prompt,maxOutputTokens:4096,
                request:outputLimit=>{
                  providerDispatched=true;
                  return fetch("https://generativelanguage.googleapis.com/v1beta/models/"+encodeURIComponent(model)+":generateContent?key="+encodeURIComponent(process.env.GEMINI_API_KEY),{
                    method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json"},
                    body:JSON.stringify({...requestBody,generationConfig:{...requestBody.generationConfig,maxOutputTokens:outputLimit}})
                  });
                }
              });
              const response=guarded.response;
              const result=guarded.payload;
              if (response.ok) { payload=result; usedModel=model; break; }
              lastProviderStatus=response.status;
              lastProviderMessage=result.error?.message||"The AI provider rejected the request.";
              if(response.status===404 || (response.status===400 && /model|not found|not available/i.test(lastProviderMessage)))break;
              const retryable=[429].includes(response.status);
              if (!retryable) return json(502,{error:"AI provider error: "+lastProviderMessage});
              if (attempt+1<attempts) {
                await new Promise(resolve=>setTimeout(resolve,700));
                continue;
              }
              break;
            } catch (error) {
              if(error.code==="AI_MODEL_RATE_NOT_CONFIGURED"){lastProviderMessage=error.message;lastProviderStatus=503;break;}
              if(["COST_RESERVATION_FAILED","COST_RESERVATION_DUPLICATE","AI_COST_ALREADY_SETTLED","AI_COST_RATES_NOT_CONFIGURED"].includes(error.code)){
                if(!providerDispatched)await releaseUsage(client.workspace_id,"monthly_ai_requests",aiRequestKey);
                throw error;
              }
              if(["AI_COST_OUTCOME_UNCERTAIN","AI_COST_STATE_UPDATE_FAILED","AI_COST_SETTLEMENT_FAILED","AI_COST_UNCERTAIN_MARK_FAILED"].includes(error.code))throw error;
              if(["COST_BUDGET_EXCEEDED","BUDGET_NOT_CONFIGURED"].includes(error.code)){
                if(!providerDispatched)await releaseUsage(client.workspace_id,"monthly_ai_requests",aiRequestKey);
                throw error;
              }
              if (controller.signal.aborted) throw error;
              lastProviderMessage=error.message||lastProviderMessage;
              lastProviderStatus=503;
              if (attempt+1<attempts) await new Promise(resolve=>setTimeout(resolve,700));
            }
          }
          if (usedModel) break;
        }
        if (!usedModel) {
          if(!providerDispatched)await releaseUsage(client.workspace_id,"monthly_ai_requests",aiRequestKey);
          console.error("AIVANTA strategy provider exhausted fallback models:",lastProviderStatus,lastProviderMessage);
          return json(lastProviderStatus===429?429:503,{error:"AI strategiya xizmati hozir band. Bir necha daqiqadan keyin qayta urinib ko‘ring. Zaxira modellar ham vaqtincha javob bermadi."});
        }
      } finally { clearTimeout(timer); }
      const raw=(payload.candidates?.[0]?.content?.parts||[]).map(p=>p.text||"").join("").trim();
      let strategy;
      try { strategy=parseModelJson(raw); } catch(error) {
        console.error("AIVANTA full strategy JSON parse failed:",error.message,"finishReason:",payload.candidates?.[0]?.finishReason);
        return json(502,{error:"AI strategiyani to‘liq JSON formatida qaytarmadi. Qayta urinib ko‘ring."});
      }
      if(!Array.isArray(strategy.calendar_30_days)||strategy.calendar_30_days.length!==30) {
        return json(502,{error:"AI did not return a complete 30-day calendar. Please generate again."});
      }
      const previous=await rest("marketing_strategies?client_id=eq."+encodeURIComponent(clientId)+"&select=version&order=version.desc&limit=1");
      const version=Number(previous?.[0]?.version||0)+1;
      const saved=await rest("marketing_strategies",{
        method:"POST",body:JSON.stringify({client_id:clientId,version,model:usedModel,strategy,input_snapshot:profile,created_by:user.id})
      });
      await audit(user.id,"marketing.strategy.generated","marketing_strategy",saved?.[0]?.id,{client_id:clientId,version,model:usedModel});
      return json(201,{strategy:saved?.[0]||{id:null,version,strategy},message:"30-day marketing strategy generated and saved."});
    }
    return json(400,{error:"Unsupported action."});
  } catch(error) {
    console.error("AIVANTA brand strategy error:",error.stack||error.message);
    const status=error.status&&error.status<600?error.status:500;
    const safeMessage=String(error.message||"Unexpected server error.").slice(0,500);
    return json(status,{error:status<500||status===503?safeMessage:"Strategy backend error: "+safeMessage,code:error.code||undefined,upgrade:error.upgrade||undefined});
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
