(() => {
 const db=window.supabase.createClient(window.AIVANTA_SUPABASE_URL,window.AIVANTA_SUPABASE_KEY),$=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 let session=null,workspaces=[],clients=[],profile={};
 async function call(path,method,body,query=""){let r;try{r=await fetch("/.netlify/functions/"+path+query,{method,headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:body?JSON.stringify(body):undefined});}catch(e){throw new Error("Serverga ulanish amalga oshmadi. Internet yoki Netlify deploy holatini tekshiring: "+(e.message||"network error"));}const raw=await r.text();let p={};try{p=raw?JSON.parse(raw):{};}catch{p={};}if(!r.ok){const detail=p.error||p.message||(raw?raw.slice(0,240):"Empty response");throw new Error("Strategy API HTTP "+r.status+": "+detail);}if(!p||typeof p!=="object")throw new Error("Strategy API noto‘g‘ri javob qaytardi.");return p;}
 function say(id,s,error=false){$(id).textContent=s;$(id).classList.toggle("error",error);}
 function current(){return clients.find(c=>c.id===$("client").value);}
 function readForm(){const p={};["business_name","industry","website","location","description","products_services","target_audience","customer_pain_points","competitors","brand_voice","unique_value","marketing_goals","primary_channels","monthly_budget","language","restrictions"].forEach(k=>p[k]=$(k).value.trim());if(!p.language){const locale=window.AIVANTA_I18N?.getLanguage?.()||"uz";p.language=({uz:"Uzbek",en:"English",ru:"Russian"})[locale]||"Uzbek";}return p;}
 function fillForm(p={}){Object.keys(p).forEach(k=>{if($(k))$(k).value=Array.isArray(p[k])?p[k].join(", "):p[k]||"";});}
 function renderStrategy(s){if(!s){$("strategy").innerHTML='<p class="empty">No strategy generated yet.</p>';return;}const list=(arr,fn)=>Array.isArray(arr)?arr.map(fn).join(""):"";$("strategy").innerHTML=
 '<div class="strategy-section"><h3>Positioning</h3><p>'+esc(s.positioning)+'</p><b>Value proposition</b><p>'+esc(s.value_proposition)+'</p></div>'+
 '<div class="strategy-section"><h3>Audience segments</h3>'+list(s.audience_segments,x=>'<p><b>'+esc(x.name)+'</b><br>'+esc(x.needs)+'<br>'+esc(x.message)+'</p>')+'</div>'+
 '<div class="strategy-section"><h3>Content pillars</h3>'+list(s.content_pillars,x=>'<p><b>'+esc(x.name)+'</b> — '+esc(x.purpose)+'<br>'+list(x.ideas,i=>'<span>• '+esc(i)+'</span><br>')+'</p>')+'</div>'+
 '<div class="strategy-section"><h3>Channel strategy</h3>'+list(s.channel_strategy,x=>'<p><b>'+esc(x.channel)+'</b> · '+esc(x.cadence)+'<br>'+esc(x.role)+'</p>')+'</div>'+
 '<div class="strategy-section"><h3>Campaigns</h3>'+list(s.campaigns,x=>'<p><b>'+esc(x.name)+'</b> — '+esc(x.objective)+'<br>'+esc(x.offer)+'<br>'+list(x.steps,i=>'<span>• '+esc(i)+'</span><br>')+'</p>')+'</div>'+
 '<div class="strategy-section"><h3>30-day content calendar</h3>'+list(s.calendar_30_days,x=>'<div class="calendar-row"><b>Day '+esc(x.day)+' · '+esc(x.channel)+' · '+esc(x.format)+'</b><p>'+esc(x.topic)+'</p><p><b>Hook:</b> '+esc(x.hook)+'<br><b>CTA:</b> '+esc(x.cta)+'<br><b>Goal:</b> '+esc(x.objective)+'</p></div>')+'</div>'+
 '<div class="strategy-section"><h3>KPIs</h3><ul>'+list(s.kpis,x=>'<li>'+esc(x)+'</li>')+'</ul><h3>First week actions</h3><ol>'+list(s.first_week_actions,x=>'<li>'+esc(x)+'</li>')+'</ol><h3>Assumptions</h3><ul>'+list(s.assumptions,x=>'<li>'+esc(x)+'</li>')+'</ul></div>';
 }
 async function loadClients(){const selected=$("workspace").value;let chosen=selected,found=[],failures=[];const ordered=[...workspaces].sort((a,b)=>a.id===selected?-1:b.id===selected?1:0);for(const w of ordered){try{const p=await call("brand-strategy","GET",null,"?workspace_id="+encodeURIComponent(w.id));const rows=Array.isArray(p.clients)?p.clients:[];if(rows.length){chosen=w.id;found=rows;break;}}catch(e){failures.push(w.name+": "+e.message);}try{const {data,error}=await db.from("workspace_clients").select("id,workspace_id,name,slug,brand_profile,status").eq("workspace_id",w.id).order("created_at",{ascending:false});if(error)throw error;if(Array.isArray(data)&&data.length){chosen=w.id;found=data;break;}}catch(e){failures.push(w.name+" direct query: "+(e.message||"query failed"));}}if(chosen!==selected)$("workspace").value=chosen;clients=found;$("client").innerHTML=clients.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.brand_profile?.business_name||c.name)+'</option>').join("");if(!clients.length){fillForm({});renderStrategy(null);say("profile-msg",failures.length?"Brandlar yuklanmadi: "+failures.join(" | "):"Bu akkauntga tegishli workspace’larda brand topilmadi. Niners profilingiz bazada saqlangan bo‘lishi mumkin; akkauntni tekshiring.",true);return;}await loadClient();say("profile-msg","Loaded "+clients.length+" brand(s) from "+($("workspace").selectedOptions[0]?.textContent||"workspace")+".");}
 async function loadClient(){const c=current();if(!c)return;profile=c.brand_profile||{};fillForm(profile);renderStrategy(null);try{const p=await call("brand-strategy","GET",null,"?client_id="+encodeURIComponent(c.id));if(p.strategy){renderStrategy(p.strategy.strategy);say("strategy-msg","Saved strategy v"+p.strategy.version+" · "+new Date(p.strategy.created_at).toLocaleString());}else{$("strategy").innerHTML='<p class="muted">Brand profile loaded. Generate your first 30-day strategy.</p>';say("strategy-msg","");}}catch(e){say("strategy-msg",e.message,true);}}
 async function boot(){const {data,error}=await db.auth.getSession();if(error||!data.session){$("login").hidden=false;$("app").hidden=true;return;}session=data.session;const {data:m,error:e}=await db.from("workspace_members").select("workspace_id,workspaces(id,name)").eq("user_id",session.user.id);if(e)throw e;workspaces=(m||[]).map(x=>x.workspaces).filter(Boolean);if(!workspaces.length){const {data:created,error:createError}=await db.rpc("aivanta_create_personal_workspace",{workspace_name:"My Agency"});if(createError)throw new Error("Could not create your workspace: "+createError.message);const {data:refreshed,error:refreshError}=await db.from("workspace_members").select("workspace_id,workspaces(id,name)").eq("user_id",session.user.id);if(refreshError)throw refreshError;workspaces=(refreshed||[]).map(x=>x.workspaces).filter(Boolean);if(!workspaces.length)throw new Error("Workspace creation completed but membership could not be loaded. Refresh and try again.");}$("workspace").innerHTML=workspaces.map(w=>'<option value="'+esc(w.id)+'">'+esc(w.name)+'</option>').join("");$("login").hidden=true;$("app").hidden=false;await loadClients();}
 $("login-form").addEventListener("submit",async e=>{e.preventDefault();say("login-msg","Signing in…");const {error}=await db.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});if(error)return say("login-msg",error.message,true);try{await boot();}catch(x){say("login-msg",x.message,true);}});
 $("logout").addEventListener("click",async()=>{await db.auth.signOut();location.reload();});
 $("workspace").addEventListener("change",()=>loadClients().catch(e=>say("profile-msg",e.message,true)));
 $("client").addEventListener("change",loadClient);
 $("new-client").addEventListener("click",async()=>{const name=prompt("New brand / client name");if(!name||name.trim().length<2)return;try{const slug=name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");await call("social-account-manager","POST",{action:"create_client",workspace_id:$("workspace").value,name:name.trim(),slug,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC"});await loadClients();say("profile-msg","New brand created. Complete its profile.");}catch(e){say("profile-msg",e.message,true);}});
 $("brand-form").addEventListener("submit",async e=>{e.preventDefault();const c=current();if(!c)return say("profile-msg","Create or select a brand first.",true);const b=$("save-profile");b.disabled=true;try{const p=await call("brand-strategy","PATCH",{action:"save_profile",client_id:c.id,profile:readForm()});c.brand_profile=p.profile;profile=p.profile;say("profile-msg",p.message||"Saved.");}catch(x){say("profile-msg",x.message,true);}finally{b.disabled=false;}});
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
 boot().catch(e=>{if(!$("app").hidden){say("profile-msg","Brand Strategy yuklash xatosi: "+e.message,true);}else{say("login-msg",e.message,true);}});
})();