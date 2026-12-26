(() => {
 const db=window.supabase.createClient(window.AIVANTA_SUPABASE_URL,window.AIVANTA_SUPABASE_KEY),$=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 let session=null,workspaces=[],clients=[],profile={},currentStrategy=null;
 async function call(path,method,body,query=""){let r;try{r=await fetch("/.netlify/functions/"+path+query,{method,headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:body?JSON.stringify(body):undefined});}catch(e){throw new Error("Serverga ulanish amalga oshmadi. Internet yoki Netlify deploy holatini tekshiring: "+(e.message||"network error"));}const raw=await r.text();let p={};try{p=raw?JSON.parse(raw):{};}catch{p={};}if(!r.ok){const detail=p.error||p.message||(raw?raw.slice(0,240):"Empty response");const error=new Error("Strategy API HTTP "+r.status+": "+detail);error.code=p.code||null;error.usage=p.usage||null;throw error;}if(!p||typeof p!=="object")throw new Error("Strategy API noto‘g‘ri javob qaytardi.");return p;}
 function say(id,s,error=false){$(id).textContent=s;$(id).classList.toggle("error",error);}
 function current(){return clients.find(c=>c.id===$("client").value);}
 function readForm(){const p={};["business_name","industry","website","location","description","products_services","target_audience","customer_pain_points","competitors","brand_voice","unique_value","marketing_goals","primary_channels","monthly_budget","language","restrictions"].forEach(k=>p[k]=$(k).value.trim());if(!p.language){const locale=window.AIVANTA_I18N?.getLanguage?.()||"uz";p.language=({uz:"Uzbek",en:"English",ru:"Russian"})[locale]||"Uzbek";}return p;}
 const PROFILE_FIELDS=["business_name","industry","website","location","description","products_services","target_audience","customer_pain_points","competitors","brand_voice","unique_value","marketing_goals","primary_channels","monthly_budget","language","restrictions"];
 function fillForm(p={}){const data=p&&typeof p==="object"?p:{};PROFILE_FIELDS.forEach(k=>{if($(k))$(k).value=Array.isArray(data[k])?data[k].join(", "):(data[k]??"");});}
 function renderStrategy(s){currentStrategy=s||null;$("export-pdf").hidden=!s;$("export-pdf").disabled=!s;if(!s){$("strategy").innerHTML='<p class="empty">No strategy generated yet.</p>';return;}const list=(arr,fn)=>Array.isArray(arr)?arr.map(fn).join(""):"";$("strategy").innerHTML=
 '<div class="strategy-section"><h3>Positioning</h3><p>'+esc(s.positioning)+'</p><b>Value proposition</b><p>'+esc(s.value_proposition)+'</p></div>'+
 '<div class="strategy-section"><h3>Audience segments</h3>'+list(s.audience_segments,x=>'<p><b>'+esc(x.name)+'</b><br>'+esc(x.needs)+'<br>'+esc(x.message)+'</p>')+'</div>'+
 '<div class="strategy-section"><h3>Content pillars</h3>'+list(s.content_pillars,x=>'<p><b>'+esc(x.name)+'</b> — '+esc(x.purpose)+'<br>'+list(x.ideas,i=>'<span>• '+esc(i)+'</span><br>')+'</p>')+'</div>'+
 '<div class="strategy-section"><h3>Channel strategy</h3>'+list(s.channel_strategy,x=>'<p><b>'+esc(x.channel)+'</b> · '+esc(x.cadence)+'<br>'+esc(x.role)+'</p>')+'</div>'+
 '<div class="strategy-section"><h3>Campaigns</h3>'+list(s.campaigns,x=>'<p><b>'+esc(x.name)+'</b> — '+esc(x.objective)+'<br>'+esc(x.offer)+'<br>'+list(x.steps,i=>'<span>• '+esc(i)+'</span><br>')+'</p>')+'</div>'+
 '<div class="strategy-section"><h3>30-day content calendar</h3>'+list(s.calendar_30_days,x=>'<div class="calendar-row"><b>Day '+esc(x.day)+' · '+esc(x.channel)+' · '+esc(x.format)+'</b><p>'+esc(x.topic)+'</p><p><b>Hook:</b> '+esc(x.hook)+'<br><b>CTA:</b> '+esc(x.cta)+'<br><b>Goal:</b> '+esc(x.objective)+'</p></div>')+'</div>'+
 '<div class="strategy-section"><h3>KPIs</h3><ul>'+list(s.kpis,x=>'<li>'+esc(x)+'</li>')+'</ul><h3>First week actions</h3><ol>'+list(s.first_week_actions,x=>'<li>'+esc(x)+'</li>')+'</ol><h3>Assumptions</h3><ul>'+list(s.assumptions,x=>'<li>'+esc(x)+'</li>')+'</ul></div>';
 }
 async function loadClients(){const selected=$("workspace").value;let chosen=selected,found=[],failures=[];const ordered=[...workspaces].sort((a,b)=>a.id===selected?-1:b.id===selected?1:0);for(const w of ordered){try{const p=await call("brand-strategy","GET",null,"?workspace_id="+encodeURIComponent(w.id));const rows=Array.isArray(p.clients)?p.clients:[];if(rows.length){chosen=w.id;found=rows;break;}}catch(e){failures.push(w.name+": "+e.message);}try{const {data,error}=await db.from("workspace_clients").select("id,workspace_id,name,slug,brand_profile,status").eq("workspace_id",w.id).order("created_at",{ascending:false});if(error)throw error;if(Array.isArray(data)&&data.length){chosen=w.id;found=data;break;}}catch(e){failures.push(w.name+" direct query: "+(e.message||"query failed"));}}if(chosen!==selected)$("workspace").value=chosen;clients=found;$("client").innerHTML=clients.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.brand_profile?.business_name||c.name)+'</option>').join("");window.AIVANTA_MARKETING_CONTEXT?.restoreClient($("client"),clients,session.user.id);window.AIVANTA_MARKETING_CONTEXT?.rememberWorkspace(session.user.id,$("workspace").value);window.AIVANTA_MARKETING_CONTEXT?.rememberClient(session.user.id,$("workspace").value,$("client").value);if(!clients.length){fillForm({});renderStrategy(null);say("profile-msg",failures.length?"Brandlar yuklanmadi: "+failures.join(" | "):"Bu akkauntga tegishli workspace’larda brand topilmadi. Niners profilingiz bazada saqlangan bo‘lishi mumkin; akkauntni tekshiring.",true);return;}await loadClient();say("profile-msg","Loaded "+clients.length+" brand(s) from "+($("workspace").selectedOptions[0]?.textContent||"workspace")+".");}
 async function loadClient(){const c=current();if(!c)return;profile=c.brand_profile&&typeof c.brand_profile==="object"?c.brand_profile:{};fillForm(profile);renderStrategy(null);try{const p=await call("brand-strategy","GET",null,"?client_id="+encodeURIComponent(c.id));const freshProfile=p.client?.brand_profile||p.profile;if(freshProfile&&typeof freshProfile==="object"&&Object.keys(freshProfile).length){c.brand_profile=freshProfile;profile=freshProfile;fillForm(profile);}const hasSavedFields=PROFILE_FIELDS.some(k=>String(profile[k]||"").trim().length>0);if(p.strategy){renderStrategy(p.strategy.strategy);say("strategy-msg","Saved strategy v"+p.strategy.version+" · "+new Date(p.strategy.created_at).toLocaleString());}else{$("strategy").innerHTML=hasSavedFields?'<p class="muted">Brand profile loaded. Generate your first 30-day strategy.</p>':'<p class="muted">Fill out and save your brand profile to generate your first 30-day strategy.</p>';say("strategy-msg","");}}catch(e){say("strategy-msg",e.message,true);}}
 async function boot(){const {data,error}=await db.auth.getSession();if(error||!data.session){$("login").hidden=false;$("app").hidden=true;document.documentElement.classList.add("aivanta-auth-ready");return;}session=data.session;const {data:m,error:e}=await db.from("workspace_members").select("workspace_id,workspaces(id,name)").eq("user_id",session.user.id);if(e)throw e;workspaces=(m||[]).map(x=>x.workspaces).filter(Boolean);if(!workspaces.length){const {data:created,error:createError}=await db.rpc("aivanta_create_personal_workspace",{workspace_name:"My Agency"});if(createError)throw new Error("Could not create your workspace: "+createError.message);const {data:refreshed,error:refreshError}=await db.from("workspace_members").select("workspace_id,workspaces(id,name)").eq("user_id",session.user.id);if(refreshError)throw refreshError;workspaces=(refreshed||[]).map(x=>x.workspaces).filter(Boolean);if(!workspaces.length)throw new Error("Workspace creation completed but membership could not be loaded. Refresh and try again.");}$("workspace").innerHTML=workspaces.map(w=>'<option value="'+esc(w.id)+'">'+esc(w.name)+'</option>').join("");window.AIVANTA_MARKETING_CONTEXT?.restoreWorkspace($("workspace"),workspaces,session.user.id);$("login").hidden=true;$("app").hidden=false;document.documentElement.classList.add("aivanta-auth-ready");await loadClients();}
 // Self-service sign-up, same flow as Marketing Studio / Creative Studio / Connections.
 const onboarding=window.AIVANTA_MARKETING_ONBOARDING;let authMode="signin";
 function setAuthMode(mode){authMode=mode==="signup"?"signup":"signin";if($("login-title"))$("login-title").textContent=authMode==="signup"?"Create your account":"Sign in";if($("login-submit"))$("login-submit").textContent=authMode==="signup"?"Create account":"Sign in";if($("signup-toggle"))$("signup-toggle").textContent=authMode==="signup"?"Already have an account? Sign in":"New here? Create an account";$("password").autocomplete=authMode==="signup"?"new-password":"current-password";say("login-msg","");}
 if($("signup-toggle"))$("signup-toggle").addEventListener("click",()=>setAuthMode(authMode==="signup"?"signin":"signup"));
 if($("forgot-password"))$("forgot-password").addEventListener("click",async()=>{say("login-msg","Sending password reset email…");try{await onboarding.resetPassword(db,$("email").value);say("login-msg","Password reset link sent. Check your email inbox.");}catch(x){say("login-msg",x.message,true);}});
 $("login-form").addEventListener("submit",async e=>{e.preventDefault();if(authMode==="signup"){say("login-msg","Creating your account…");try{const result=await onboarding.signUp(db,$("email").value,$("password").value);if(result.needsConfirmation){setAuthMode("signin");say("login-msg","Account created. Check your email to confirm it, then sign in here.");return;}}catch(x){return say("login-msg",x.message,true);}try{await boot();}catch(x){say("login-msg",x.message,true);}return;}say("login-msg","Signing in…");const {error}=await db.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});if(error)return say("login-msg",error.message,true);try{await boot();}catch(x){say("login-msg",x.message,true);}});
 $("logout").addEventListener("click",async()=>{await db.auth.signOut();location.reload();});
 $("workspace").addEventListener("change",()=>{window.AIVANTA_MARKETING_CONTEXT?.rememberWorkspace(session?.user?.id,$("workspace").value);loadClients().catch(e=>say("profile-msg",e.message,true));});
 $("client").addEventListener("change",()=>{window.AIVANTA_MARKETING_CONTEXT?.rememberClient(session?.user?.id,$("workspace").value,$("client").value);loadClient();});
 $("new-client").addEventListener("click",async()=>{const name=prompt("New brand / client name");if(!name||name.trim().length<2)return;try{const slug=name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");await call("social-account-manager","POST",{action:"create_client",workspace_id:$("workspace").value,name:name.trim(),slug,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC"});await loadClients();say("profile-msg","New brand created. Complete its profile.");}catch(e){say("profile-msg",e.code==="limit_exceeded"?"Brand limit reached. Select your existing brand from the list and edit/save its profile, or upgrade your plan to add another brand.":e.message,true);}});
 $("brand-form").addEventListener("submit",async e=>{e.preventDefault();const c=current();if(!c)return say("profile-msg","Create or select a brand first.",true);const b=$("save-profile");b.disabled=true;try{const p=await call("brand-strategy","PATCH",{action:"save_profile",client_id:c.id,profile:readForm()});c.brand_profile=p.profile;profile=p.profile;say("profile-msg",p.message||"Saved.");}catch(x){say("profile-msg",x.message,true);}finally{b.disabled=false;}});
 async function ensurePdfLibrary(){
  if(window.html2pdf)return;
  await new Promise((resolve,reject)=>{
   const script=document.createElement("script");
   script.src="https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js";
   script.onload=resolve;script.onerror=()=>reject(new Error("PDF kutubxonasi yuklanmadi. Internetni tekshirib qayta urinib ko‘ring."));
   document.head.appendChild(script);
  });
  if(!window.html2pdf)throw new Error("PDF export kutubxonasi ishga tushmadi.");
 }
 async function exportStrategyPdf(){
  if(!currentStrategy)return say("strategy-msg","Avval strategiyani yarating yoki yuklang.",true);
  const button=$("export-pdf");button.disabled=true;const old=button.textContent;button.textContent="PDF tayyorlanmoqda…";
  let report;
  try{
   await ensurePdfLibrary();
   const c=current(),brand=(c?.brand_profile?.business_name||$("business_name").value.trim()||c?.name||"AIVANTA Client").trim();
   const meta=[c?.brand_profile?.industry||$("industry").value, c?.brand_profile?.location||$("location").value, c?.brand_profile?.monthly_budget||$("monthly_budget").value].filter(Boolean).map(esc).join(" · ");
   report=document.createElement("div");
   report.style.cssText="position:absolute;left:-12000px;top:0;width:718px;background:#fff;color:#171629;z-index:-1;";
   const content=$("strategy").cloneNode(true);
   report.innerHTML=`<style>
    *,*::before,*::after{box-sizing:border-box}
    #aivanta-pdf{font-family:Arial,Helvetica,sans-serif;color:#202033;background:#fff;width:718px;padding:26px 30px;font-size:10.5px;line-height:1.42;overflow:visible}
    #aivanta-pdf .cover{padding:0 0 17px;border-bottom:2px solid #8b5cf6;margin:0 0 14px}
    #aivanta-pdf .logo{font-size:23px;font-weight:900;letter-spacing:-1px;color:#171629;line-height:1.1}
    #aivanta-pdf .logo span{color:#8b5cf6}
    #aivanta-pdf .eyebrow{font-size:8px;letter-spacing:1.7px;font-weight:800;color:#7657d8;margin-top:17px}
    #aivanta-pdf h1{font-size:25px;line-height:1.12;margin:6px 0;color:#171629}
    #aivanta-pdf .meta{color:#66647a;font-size:9px;margin-top:6px}
    #aivanta-pdf .generated{color:#777;font-size:8px;margin-top:8px}
    #aivanta-pdf main{display:block;width:100%;margin:0;padding:0}
    #aivanta-pdf .strategy-section{border-top:1px solid #e8e6ef;padding:10px 0 8px;margin:0;break-inside:auto;page-break-inside:auto;width:100%}
    #aivanta-pdf h3{font-size:13px;line-height:1.2;color:#5137a8;margin:0 0 6px;padding:0;break-after:avoid;page-break-after:avoid}
    #aivanta-pdf p{color:#343247;line-height:1.42;margin:3px 0 6px;overflow-wrap:anywhere}
    #aivanta-pdf li{color:#343247;line-height:1.4;margin:0 0 3px;overflow-wrap:anywhere}
    #aivanta-pdf b{color:#292343}
    #aivanta-pdf ul,#aivanta-pdf ol{padding-left:16px;margin:4px 0 8px}
    #aivanta-pdf .calendar-row{padding:7px 0 6px;margin:0;border-bottom:1px solid #eeedf3;break-inside:auto;page-break-inside:auto;width:100%}
    #aivanta-pdf .calendar-row> b{display:block;color:#6545c4;font-size:9.5px;line-height:1.3;margin-bottom:3px}
    #aivanta-pdf .calendar-row p{margin:2px 0 4px}
    #aivanta-pdf .footer{border-top:1px solid #e5e2ef;margin-top:14px;padding-top:7px;color:#858197;font-size:8px}
    #aivanta-pdf br{line-height:1.25}
   </style><article id="aivanta-pdf"><header class="cover"><div class="logo">AI<span>VANTA</span></div><div class="eyebrow">MARKETING OS · STRATEGY REPORT</div><h1>${esc(brand)}<br>30-Day Marketing Strategy</h1><div class="meta">${meta||"Brand growth blueprint"}</div><div class="generated">Prepared by AIVANTA · ${new Date().toLocaleDateString()}</div></header><main></main><footer class="footer">AIVANTA · AI-powered marketing strategy · Confidential client document</footer></article>`;
   const main=report.querySelector("main");
   main.append(...Array.from(content.childNodes).map(n=>n.cloneNode(true)));
   document.body.appendChild(report);
   const element=report.querySelector("#aivanta-pdf");
   await window.html2pdf().set({
    margin:[7,7,8,7],
    filename:(brand.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"aivanta")+"-30-day-marketing-strategy.pdf",
    image:{type:"jpeg",quality:0.98},
    html2canvas:{scale:2,useCORS:true,backgroundColor:"#ffffff",logging:false,windowWidth:718,scrollX:0,scrollY:0},
    jsPDF:{unit:"mm",format:"a4",orientation:"portrait",compress:true},
    pagebreak:{mode:["css","legacy"],avoid:["h3"]}
   }).from(element).save();
   say("strategy-msg","PDF muvaffaqiyatli yuklandi.");
  }catch(e){say("strategy-msg","PDF yaratishda xato: "+e.message,true);}
  finally{if(report?.parentNode)report.remove();button.disabled=!currentStrategy;button.textContent=old;}
 }
 $("export-pdf").addEventListener("click",exportStrategyPdf);
 $("reset-strategy").addEventListener("click",async()=>{const c=current();if(!c)return say("strategy-msg","Select a brand first.",true);if(!confirm("Ushbu brand uchun saqlangan eski strategiyalar va tugallanmagan AI progressi o‘chirilsinmi? Brand profilingiz saqlanib qoladi."))return;const b=$("reset-strategy");b.disabled=true;try{await call("brand-strategy","DELETE",{action:"clear_strategy_history",client_id:c.id});try{sessionStorage.removeItem("aivanta-strategy-progress:"+c.id);}catch{}renderStrategy(null);say("strategy-msg","Eski strategiyalar tozalandi. Brand profilingiz saqlangan. Endi noldan boshlashingiz mumkin.");}catch(e){say("strategy-msg",e.message,true);}finally{b.disabled=false;}});
 $("generate").addEventListener("click",async()=>{
  const c=current();if(!c)return say("strategy-msg","Create or select a brand first.",true);
  if(!$("business_name").value.trim()||!$("industry").value.trim()||!$("description").value.trim()||!$("target_audience").value.trim())return say("strategy-msg","Fill the required business fields and save the profile first.",true);
  const b=$("generate"),parts=["positioning","content","campaigns","calendar_a","calendar_b","calendar_c","calendar_d","calendar_e","calendar_f","measurement"];
  const progressKey="aivanta-strategy-progress:"+c.id,profileNow=readForm(),profileSnapshot=JSON.stringify(profileNow);
  b.disabled=true;
  try{
    await call("brand-strategy","PATCH",{action:"save_profile",client_id:c.id,profile:profileNow});
    c.brand_profile=profileNow;
    let progress={profileSnapshot,completed:{},model:null};
    try{const cached=JSON.parse(sessionStorage.getItem(progressKey)||"null");if(cached&&cached.profileSnapshot===profileSnapshot&&cached.completed)progress=cached;}catch{}
    const assembled={};
    const mergePart=(result)=>{
      if(!result||typeof result!=="object")return;
      const calendar=Array.isArray(result.calendar_30_days)?result.calendar_30_days:null;
      for(const [key,value] of Object.entries(result)){
        if(key!=="calendar_30_days")assembled[key]=value;
      }
      if(calendar)assembled.calendar_30_days=[...(assembled.calendar_30_days||[]),...calendar];
    };
    for(let i=0;i<parts.length;i++){
      const name=parts[i],saved=progress.completed[name];
      if(saved&&saved.result){mergePart(saved.result);progress.model=saved.model||progress.model;continue;}
      say("strategy-msg","AI strategiya tayyorlayapti… "+(i+1)+"/"+parts.length+" ("+name+")");
      let part;
      try{part=await call("brand-strategy","POST",{action:"generate_strategy_part",client_id:c.id,part:name});}
      catch(err){try{sessionStorage.setItem(progressKey,JSON.stringify(progress));}catch{}throw new Error("Strategiya "+(i+1)+"/"+parts.length+" ("+name+") bosqichida xato. Qayta bosganda shu joydan davom etadi. "+err.message);}
      progress.completed[name]={result:part.result||{},model:part.model||null};
      progress.model=part.model||progress.model;
      mergePart(part.result||{});
      try{sessionStorage.setItem(progressKey,JSON.stringify(progress));}catch{}
    }
    assembled.calendar_30_days=[...(assembled.calendar_30_days||[])].sort((a,b)=>Number(a.day)-Number(b.day));
    const calendarDays=assembled.calendar_30_days.map(item=>Number(item.day));
    const hasAllDays=calendarDays.length===30&&new Set(calendarDays).size===30&&calendarDays.every((day,index)=>day===index+1);
    if(!hasAllDays)throw new Error("30 kunlik kontent kalendari to‘liq yig‘ilmadi: "+calendarDays.length+"/30 kun yoki kun raqamlari takrorlangan. Qayta urinib ko‘ring.");
    say("strategy-msg","Strategiya tayyor. Bazaga saqlanyapti…");
    const p=await call("brand-strategy","POST",{action:"save_generated_strategy",client_id:c.id,strategy:assembled,model:progress.model});
    renderStrategy(p.strategy?.strategy||p.strategy);say("strategy-msg",p.message||"Strategy saved.");
    try{sessionStorage.removeItem(progressKey);}catch{}
  }catch(x){say("strategy-msg",x.message,true);}finally{b.disabled=false;}
 });
 boot().catch(e=>{document.documentElement.classList.add("aivanta-auth-ready");if(!$("app").hidden){say("profile-msg","Brand Strategy yuklash xatosi: "+e.message,true);}else{say("login-msg",e.message,true);}});
})();