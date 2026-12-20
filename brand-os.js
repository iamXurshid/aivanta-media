(() => {
 const db=window.supabase.createClient(window.AIVANTA_SUPABASE_URL,window.AIVANTA_SUPABASE_KEY),$=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 let session=null,workspaces=[],clients=[];
 async function call(method,body,query=""){const r=await fetch("/.netlify/functions/brand-os"+query,{method,headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:body?JSON.stringify(body):undefined});const raw=await r.text();let p={};try{p=raw?JSON.parse(raw):{}}catch{}if(!r.ok){const message=p.error||p.message||("Brand OS request failed (HTTP "+r.status+"). "+raw.slice(0,220));throw new Error(message)}return p;}
 function current(){return clients.find(c=>c.id===$("client").value);}
 function renderIdentity(id){
  if(!id){$("identity").innerHTML='<p class="empty">No identity created yet.</p>';return;}
  const arr=(a,fn)=>Array.isArray(a)?a.map(fn).join(""):"";
  $("identity").innerHTML='<div class="version-row"><h2>'+esc(id.brand_name)+'</h2><span class="tag">Version '+esc(id.version||"")+'</span></div>'+
  '<div class="section"><h3>Brand essence</h3><p>'+esc(id.brand_essence)+'</p><b>Positioning</b><p>'+esc(id.positioning_statement)+'</p><b>Mission</b><p>'+esc(id.mission)+'</p><b>Vision</b><p>'+esc(id.vision)+'</p></div>'+
  '<div class="section"><h3>Values & personality</h3>'+arr(id.values,x=>'<span class="tag">'+esc(x)+'</span>')+arr(id.personality,x=>'<span class="tag">'+esc(x)+'</span>')+'</div>'+
  '<div class="section"><h3>Color palette</h3><div class="palette">'+arr(id.color_palette,c=>'<div class="swatch"><div class="swatch-color" style="background:'+esc(c.hex)+'"></div><div><b>'+esc(c.name)+'</b><small>'+esc(c.hex)+' · '+esc(c.role)+'</small><small>'+esc(c.usage)+'</small></div></div>')+'</div></div>'+
  '<div class="section"><h3>Typography</h3><p><b>Headings:</b> '+esc(id.typography?.heading_style)+'</p><p><b>Body:</b> '+esc(id.typography?.body_style)+'</p><p><b>Accent:</b> '+esc(id.typography?.accent_style)+'</p><p>'+esc(id.typography?.font_pairing_rationale)+'</p></div>'+
  '<div class="section"><h3>Logo system</h3><p>'+esc(id.logo_system?.concept)+'</p><p><b>Symbol:</b> '+esc(id.logo_system?.symbol_direction)+'</p><p><b>Wordmark:</b> '+esc(id.logo_system?.wordmark_direction)+'</p><b>Lockups</b><ul>'+arr(id.logo_system?.lockups,x=>'<li>'+esc(x)+'</li>')+'</ul><b>Clear space</b><p>'+esc(id.logo_system?.clear_space)+'</p><b>Avoid</b><ul>'+arr(id.logo_system?.avoid,x=>'<li>'+esc(x)+'</li>')+'</ul></div>'+
  '<div class="section"><h3>Voice & visual language</h3><p>'+esc(id.tone_of_voice?.description)+'</p><b>Do</b><ul>'+arr(id.tone_of_voice?.do,x=>'<li>'+esc(x)+'</li>')+'</ul><b>Avoid</b><ul>'+arr(id.tone_of_voice?.avoid,x=>'<li>'+esc(x)+'</li>')+'</ul><p><b>Photography:</b> '+esc(id.visual_language?.photography)+'</p><p><b>Illustration:</b> '+esc(id.visual_language?.illustration)+'</p><p><b>Layout:</b> '+esc(id.visual_language?.layout)+'</p><p><b>Iconography:</b> '+esc(id.visual_language?.iconography)+'</p><p><b>Motion:</b> '+esc(id.visual_language?.motion)+'</p></div>'+
  '<div class="section"><h3>Brandbook outline</h3><ol>'+arr(id.brandbook_outline,x=>'<li>'+esc(x)+'</li>')+'</ol><h3>Rebrand migration plan</h3><ol>'+arr(id.rebrand_migration,x=>'<li>'+esc(x)+'</li>')+'</ol><h3>Assumptions</h3><ul>'+arr(id.assumptions,x=>'<li>'+esc(x)+'</li>')+'</ul></div>';
 }
 function renderAssets(assets){
  window.__brandOsAssets=assets||[];
  $("assets").innerHTML=assets?.length?assets.map(a=>{
   const generated=Boolean(a.preview_url);
   return '<article class="prompt-card">'+
    '<div class="asset-heading"><b>'+esc(a.title)+'</b><span class="tag">'+esc(a.status)+'</span></div>'+
    (generated?'<img class="logo-preview" src="'+esc(a.preview_url)+'" alt="'+esc(a.title)+' preview" loading="lazy">':'')+
    '<p>'+esc(a.prompt)+'</p>'+
    (generated?'<small class="muted">AI image · Review before publishing</small>':
      a.provider==="prompt_only"?'<button class="generate-logo" type="button" data-asset-id="'+esc(a.id)+'">Generate logo image ↗</button>':
      '<small class="muted">Rendering adapter: '+esc(a.provider||"not connected")+'</small>')+
   '</article>';
  }).join(""):'<p class="empty">No asset briefs yet.</p>';
 }
 async function load(){const c=current();if(!c){renderIdentity(null);renderAssets([]);return;}const p=await call("GET",null,"?client_id="+encodeURIComponent(c.id));const latest=p.identities?.[0];renderIdentity(latest?{...latest.identity,version:latest.version}:null);renderAssets(p.assets||[]);}
 async function loadWorkspaceClients(preferredId){let selected=preferredId||workspaces[0]?.id||"",found=[];const ordered=[...workspaces].sort((a,b)=>a.id===selected?-1:b.id===selected?1:0);for(const w of ordered){const response=await fetch("/.netlify/functions/brand-strategy?workspace_id="+encodeURIComponent(w.id),{headers:{Authorization:"Bearer "+session.access_token}});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.error||"Could not load brands (HTTP "+response.status+").");const rows=Array.isArray(payload.clients)?payload.clients:[];if(rows.length){selected=w.id;found=rows;break;}}if(selected)$("workspace").value=selected;clients=found;$("client").innerHTML=clients.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.brand_profile?.business_name||x.name)+'</option>').join("");}
 async function boot(){const {data,error}=await db.auth.getSession();if(error||!data.session){$("login").hidden=false;$("app").hidden=true;return;}session=data.session;const {data:m,error:e}=await db.from("workspace_members").select("workspace_id,workspaces(id,name)").eq("user_id",session.user.id);if(e)throw e;workspaces=(m||[]).map(x=>x.workspaces).filter(Boolean);if(!workspaces.length){const {data:created,error:createError}=await db.rpc("aivanta_create_personal_workspace",{workspace_name:"My Agency"});if(createError)throw new Error("Could not create your workspace: "+createError.message);const {data:refreshed,error:refreshError}=await db.from("workspace_members").select("workspace_id,workspaces(id,name)").eq("user_id",session.user.id);if(refreshError)throw refreshError;workspaces=(refreshed||[]).map(x=>x.workspaces).filter(Boolean);if(!workspaces.length)throw new Error("Workspace creation completed but membership could not be loaded. Refresh and try again.");}$("workspace").innerHTML=workspaces.map(w=>'<option value="'+esc(w.id)+'">'+esc(w.name)+'</option>').join("");$("login").hidden=true;$("app").hidden=false;await loadWorkspaceClients(workspaces[0].id);await load();}
 $("login-form").addEventListener("submit",async e=>{e.preventDefault();$("login-msg").textContent="Signing in…";const {error}=await db.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});if(error){$("login-msg").textContent=error.message;return;}try{await boot()}catch(x){$("login-msg").textContent=x.message}});
 $("assets").addEventListener("click",async e=>{
  const button=e.target.closest(".generate-logo");if(!button)return;
  const assetId=button.dataset.assetId;
  const asset=window.__brandOsAssets?.find(x=>x.id===assetId);
  if(!asset)return;
  button.disabled=true;button.textContent="Generating logo…";
  try{
   const response=await fetch("/.netlify/functions/creative-studio",{
    method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},
    body:JSON.stringify({action:"generate_image",client_id:current()?.id,prompt:asset.prompt+"\\n\\nCreate a polished, original brand logo concept. Keep the composition clean, scalable and professionally art-directed. Do not imitate existing trademarks.",title:asset.title,asset_type:"logo"})
   });
   const raw=await response.text();let payload={};try{payload=raw?JSON.parse(raw):{}}catch{}
   if(!response.ok)throw new Error(payload.error||"Logo generation failed (HTTP "+response.status+").");
   await load();
   $("status").textContent=payload.message||"Logo image generated and saved for review.";
  }catch(error){$("status").textContent=error.message;button.disabled=false;button.textContent="Try logo generation again";}
 });
 $("logout").addEventListener("click",async()=>{await db.auth.signOut();location.reload()});
 $("workspace").addEventListener("change",async()=>{try{await loadWorkspaceClients($("workspace").value);await load()}catch(e){$("status").textContent=e.message}});
 $("client").addEventListener("change",()=>load().catch(e=>$("status").textContent=e.message));
 $("generate").addEventListener("click",async()=>{const c=current();if(!c){$("status").textContent="Create a client in Brand Strategy first.";return;}const b=$("generate");b.disabled=true;$("status").textContent="Creating your visual identity…";try{const p=await call("POST",{client_id:c.id});renderIdentity({...p.identity_version.identity,version:p.identity_version.version});$("status").textContent=p.message;await load()}catch(e){$("status").textContent=e.message}finally{b.disabled=false}});
 boot().catch(e=>$("login-msg").textContent=e.message);
})();