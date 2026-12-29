(() => {
 const db=window.supabase.createClient(window.AIVANTA_SUPABASE_URL,window.AIVANTA_SUPABASE_KEY),$=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 let session=null,workspaces=[],clients=[];
 async function call(method,body,query=""){const r=await fetch("/.netlify/functions/brand-os"+query,{method,headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:body?JSON.stringify(body):undefined});const raw=await r.text();let p={};try{p=raw?JSON.parse(raw):{}}catch{}if(!r.ok){const message=p.error||p.message||("Brand OS request failed (HTTP "+r.status+"). "+raw.slice(0,220));throw new Error(message)}return p;}
 function current(){return clients.find(c=>c.id===$("client").value);}
 let versions=[];
 // Keep every loaded asset: renderAssets() only stores the currently displayed subset.
 let allAssets=[];
 function renderHistory(rows){
  versions=rows||[];const root=$("version-history");if(!root)return;
  root.innerHTML=versions.length?versions.map(v=>'<article class="history-item"><div><b>Version '+esc(v.version)+'</b><span class="tag">'+esc(v.status)+'</span><small>'+esc(new Date(v.created_at).toLocaleString())+'</small></div><div class="history-actions"><button type="button" class="view-version secondary" data-version-id="'+esc(v.id)+'">View</button><button type="button" class="restore-version" data-version-id="'+esc(v.id)+'">Restore</button></div></article>').join(""):'<p class="empty">No saved versions yet.</p>';
 }
 function renderIdentity(id){
  window.__brandOsIdentity=id||null;
  if(!id){$("identity").innerHTML='<p class="empty">No identity created yet.</p>';return;}
  const arr=(a,fn)=>Array.isArray(a)?a.map(fn).join(""):"";
  $("identity").innerHTML='<div class="version-row"><h2>'+esc(id.brand_name)+'</h2><span class="tag">Version '+esc(id.version||"")+'</span></div><div class="brandbook-action"><button id="export-brandbook" type="button">Download brandbook PDF ↓</button></div>'+
  '<div class="section"><h3>Brand essence</h3><p>'+esc(id.brand_essence)+'</p><b>Positioning</b><p>'+esc(id.positioning_statement)+'</p><b>Mission</b><p>'+esc(id.mission)+'</p><b>Vision</b><p>'+esc(id.vision)+'</p></div>'+
  '<div class="section"><h3>Values & personality</h3>'+arr(id.values,x=>'<span class="tag">'+esc(x)+'</span>')+arr(id.personality,x=>'<span class="tag">'+esc(x)+'</span>')+'</div>'+
  '<div class="section"><h3>Color palette</h3><div class="palette">'+arr(id.color_palette,c=>'<div class="swatch"><div class="swatch-color" style="background:'+esc(c.hex)+'"></div><div><b>'+esc(c.name)+'</b><small>'+esc(c.hex)+' · '+esc(c.role)+'</small><small>'+esc(c.usage)+'</small></div></div>')+'</div></div>'+
  '<div class="section"><h3>Typography</h3><p><b>Headings:</b> '+esc(id.typography?.heading_style)+'</p><p><b>Body:</b> '+esc(id.typography?.body_style)+'</p><p><b>Accent:</b> '+esc(id.typography?.accent_style)+'</p><p>'+esc(id.typography?.font_pairing_rationale)+'</p></div>'+
  '<div class="section"><h3>Logo system</h3><p>'+esc(id.logo_system?.concept)+'</p><p><b>Symbol:</b> '+esc(id.logo_system?.symbol_direction)+'</p><p><b>Wordmark:</b> '+esc(id.logo_system?.wordmark_direction)+'</p><b>Lockups</b><ul>'+arr(id.logo_system?.lockups,x=>'<li>'+esc(x)+'</li>')+'</ul><b>Clear space</b><p>'+esc(id.logo_system?.clear_space)+'</p><b>Avoid</b><ul>'+arr(id.logo_system?.avoid,x=>'<li>'+esc(x)+'</li>')+'</ul></div>'+
  '<div class="section"><h3>Voice & visual language</h3><p>'+esc(id.tone_of_voice?.description)+'</p><b>Do</b><ul>'+arr(id.tone_of_voice?.do,x=>'<li>'+esc(x)+'</li>')+'</ul><b>Avoid</b><ul>'+arr(id.tone_of_voice?.avoid,x=>'<li>'+esc(x)+'</li>')+'</ul><p><b>Photography:</b> '+esc(id.visual_language?.photography)+'</p><p><b>Illustration:</b> '+esc(id.visual_language?.illustration)+'</p><p><b>Layout:</b> '+esc(id.visual_language?.layout)+'</p><p><b>Iconography:</b> '+esc(id.visual_language?.iconography)+'</p><p><b>Motion:</b> '+esc(id.visual_language?.motion)+'</p></div>'+
  '<div class="section"><h3>Brandbook outline</h3><ol>'+arr(id.brandbook_outline,x=>'<li>'+esc(x)+'</li>')+'</ol><h3>Rebrand migration plan</h3><ol>'+arr(id.rebrand_migration,x=>'<li>'+esc(x)+'</li>')+'</ol><h3>Assumptions</h3><ul>'+arr(id.assumptions,x=>'<li>'+esc(x)+'</li>')+'</ul></div>';
 }
 const freeLogoCache=new Map();
 const freeLogoEdits=new Map();
 function makeFreeLogoSvg(asset){
  const identity=window.__brandOsIdentity||{};
  const edit=freeLogoEdits.get(asset.id)||{};
  const name=String(edit.name||identity.brand_name||current()?.brand_profile?.business_name||"Brand").trim();
  const words=name.split(/\s+/).filter(Boolean);
  const initials=(words.length>1?words.slice(0,2).map(w=>w[0]):[...name].slice(0,2)).join("").toUpperCase().replace(/[^A-Z0-9]/g,"")||"B";
  const palette=Array.isArray(identity.color_palette)?identity.color_palette.map(x=>String(x.hex||"").trim()).filter(x=>/^#[0-9a-f]{6}$/i.test(x)): [];
  const primary=edit.primary||palette[0]||"#2457D6",accent=edit.accent||palette[1]||"#19B7A5",ink=edit.ink||"#14213D";
  const variant=(asset.title||"").toLowerCase();
  const shape=edit.shape|| (variant.includes("monogram")?"monogram":variant.includes("icon")?"icon":"mark");
  const font=edit.font||"Arial";
  const fontFamily=font==="Georgia"?"Georgia,serif":font==="Trebuchet MS"?"Trebuchet MS,sans-serif":"Arial,sans-serif";
  const safeName=name.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  const symbol=shape==="monogram"
   ?'<rect x="92" y="55" width="176" height="150" rx="42" fill="'+primary+'"/><text x="180" y="151" text-anchor="middle" font-family="'+fontFamily+'" font-size="66" font-weight="800" fill="#fff">'+initials+'</text>'
   :shape==="icon"
   ?'<circle cx="180" cy="126" r="82" fill="'+primary+'"/><path d="M132 158V98l48 36 48-36v60" fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/><circle cx="180" cy="80" r="9" fill="'+accent+'"/>'
   :'<path d="M180 42 270 92v88l-90 50-90-50V92z" fill="'+primary+'"/><path d="m132 165 37-39 26 24 38-48" fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/><path d="M233 102h-38m38 0v38" fill="none" stroke="'+accent+'" stroke-width="10" stroke-linecap="round"/>';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="480" viewBox="0 0 360 240" role="img" aria-label="'+safeName+' logo"><rect width="360" height="240" rx="22" fill="#fff"/>'+symbol+'<text x="180" y="222" text-anchor="middle" font-family="'+fontFamily+'" font-size="17" font-weight="700" letter-spacing="1" fill="'+ink+'">'+safeName+'</text></svg>';
 }
 function showFreeLogo(asset){
  const svg=makeFreeLogoSvg(asset),blob=new Blob([svg],{type:"image/svg+xml;charset=utf-8"}),url=URL.createObjectURL(blob);
  const old=freeLogoCache.get(asset.id);if(old)URL.revokeObjectURL(old.url);
  freeLogoCache.set(asset.id,{svg,url});
  const card=Array.from($("assets").querySelectorAll(".prompt-card")).find(el=>el.querySelector('[data-asset-id="'+asset.id+'"]'));
  if(card){
   let img=card.querySelector(".free-logo-preview");
   if(!img){img=document.createElement("img");img.className="logo-preview free-logo-preview";img.alt=asset.title+" free SVG logo preview";card.insertBefore(img,card.querySelector("p"));}
   img.src=url;
   let actions=card.querySelector(".free-logo-actions");
   if(!actions){actions=document.createElement("div");actions.className="free-logo-actions review-actions";card.appendChild(actions);}
   actions.innerHTML='<div class="logo-editor" data-editor-id="'+esc(asset.id)+'"><label>Brand name<input class="logo-edit-name" data-asset-id="'+esc(asset.id)+'" value="'+esc((freeLogoEdits.get(asset.id)||{}).name||window.__brandOsIdentity?.brand_name||current()?.brand_profile?.business_name||"Brand")+'" maxlength="48"></label><label>Mark style<select class="logo-edit-shape" data-asset-id="'+esc(asset.id)+'"><option value="mark">Geometric mark</option><option value="monogram">Monogram</option><option value="icon">Icon</option></select></label><label>Typography<select class="logo-edit-font" data-asset-id="'+esc(asset.id)+'"><option>Arial</option><option>Georgia</option><option>Trebuchet MS</option></select></label><label>Primary color<input type="color" class="logo-edit-primary" data-asset-id="'+esc(asset.id)+'" value="'+((freeLogoEdits.get(asset.id)||{}).primary||primary)+'"></label><label>Accent color<input type="color" class="logo-edit-accent" data-asset-id="'+esc(asset.id)+'" value="'+((freeLogoEdits.get(asset.id)||{}).accent||accent)+'"></label><label>Text color<input type="color" class="logo-edit-ink" data-asset-id="'+esc(asset.id)+'" value="'+((freeLogoEdits.get(asset.id)||{}).ink||ink)+'"></label></div><button type="button" class="save-free-svg" data-asset-id="'+esc(asset.id)+'">Save to Brand Assets ✓</button><button type="button" class="download-free-svg secondary" data-asset-id="'+esc(asset.id)+'">Download SVG ↓</button><button type="button" class="download-free-png secondary" data-asset-id="'+esc(asset.id)+'">Download PNG ↓</button>';
  }
 }
 function downloadFreeLogo(assetId,format){
  const item=freeLogoCache.get(assetId);if(!item)return;
  const asset=window.__brandOsAssets?.find(a=>a.id===assetId);const base=String(asset?.title||"brand-logo").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"brand-logo";
  if(format==="svg"){const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([item.svg],{type:"image/svg+xml;charset=utf-8"}));a.download=base+".svg";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return;}
  const image=new Image(),url=URL.createObjectURL(new Blob([item.svg],{type:"image/svg+xml;charset=utf-8"}));
  image.onload=()=>{const canvas=document.createElement("canvas");canvas.width=1440;canvas.height=960;const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);canvas.toBlob(blob=>{if(blob){const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=base+".png";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}URL.revokeObjectURL(url);},"image/png");};image.onerror=()=>URL.revokeObjectURL(url);image.src=url;
 }
 function renderAssets(assets){
  window.__brandOsAssets=assets||[];
  $("assets").innerHTML=assets?.length?assets.map(a=>{
   const generated=Boolean(a.preview_url);
   return '<article class="prompt-card">'+
    '<div class="asset-heading"><b>'+esc(a.title)+'</b><span class="tag">'+esc(a.status)+'</span></div>'+
    (generated?'<img class="logo-preview" src="'+esc(a.preview_url)+'" alt="'+esc(a.title)+' preview" loading="lazy">':'')+
    '<p>'+esc(a.prompt)+'</p>'+
    (generated?'<div class="asset-review"><small class="muted">'+(a.status==="approved"?"Approved logo":a.status==="rejected"?"Rejected · Can be regenerated":"AI image · Awaiting review")+'</small><div class="review-actions">'+
      (a.status==="approved"?'<span class="tag">Selected</span>':'<button class="approve-logo" type="button" data-asset-id="'+esc(a.id)+'">Approve logo ✓</button>')+
      (a.status==="rejected"?'':'<button class="reject-logo secondary" type="button" data-asset-id="'+esc(a.id)+'">Reject</button>')+
     '</div></div>':
      '<button class="generate-free-logo" type="button" data-asset-id="'+esc(a.id)+'">Create free vector logo ✦</button>'+
      (a.provider==="prompt_only"?'<button class="generate-logo" type="button" data-asset-id="'+esc(a.id)+'">Try AI image generation ↗</button>':''))+
   '</article>';
  }).join(""):'<p class="empty">No asset briefs yet.</p>';
 }
 async function load(){const c=current();if(!c){allAssets=[];renderIdentity(null);renderAssets([]);renderHistory([]);return;}const p=await call("GET",null,"?client_id="+encodeURIComponent(c.id));renderHistory(p.identities||[]);const latest=p.identities?.[0];window.__brandOsSelectedVersion=latest||null;renderIdentity(latest?{...latest.identity,version:latest.version}:null);allAssets=p.assets||[];window.__brandOsAssets=allAssets;renderAssets(allAssets);}
 async function loadWorkspaceClients(preferredId){const saved=window.AIVANTA_MARKETING_CONTEXT?.read(session.user.id)||{};let selected=preferredId||saved.workspaceId||workspaces[0]?.id||"",found=[];const ordered=[...workspaces].sort((a,b)=>a.id===selected?-1:b.id===selected?1:0);for(const w of ordered){const response=await fetch("/.netlify/functions/brand-strategy?workspace_id="+encodeURIComponent(w.id),{headers:{Authorization:"Bearer "+session.access_token}});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.error||"Could not load brands (HTTP "+response.status+").");const rows=Array.isArray(payload.clients)?payload.clients:[];if(rows.length){selected=w.id;found=rows;break;}}if(selected)$("workspace").value=selected;clients=found;$("client").innerHTML=clients.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.brand_profile?.business_name||x.name)+'</option>').join("");window.AIVANTA_MARKETING_CONTEXT?.restoreClient($("client"),clients,session.user.id);window.AIVANTA_MARKETING_CONTEXT?.rememberWorkspace(session.user.id,$("workspace").value);window.AIVANTA_MARKETING_CONTEXT?.rememberClient(session.user.id,$("workspace").value,$("client").value);}
 async function boot(){const {data,error}=await db.auth.getSession();if(error||!data.session){$("login").hidden=false;$("app").hidden=true;document.documentElement.classList.add("aivanta-auth-ready");return;}session=data.session;const {data:m,error:e}=await db.from("workspace_members").select("workspace_id,workspaces(id,name)").eq("user_id",session.user.id);if(e)throw e;workspaces=(m||[]).map(x=>x.workspaces).filter(Boolean);if(!workspaces.length){const {data:created,error:createError}=await db.rpc("aivanta_create_personal_workspace",{workspace_name:"My Agency"});if(createError)throw new Error("Could not create your workspace: "+createError.message);const {data:refreshed,error:refreshError}=await db.from("workspace_members").select("workspace_id,workspaces(id,name)").eq("user_id",session.user.id);if(refreshError)throw refreshError;workspaces=(refreshed||[]).map(x=>x.workspaces).filter(Boolean);if(!workspaces.length)throw new Error("Workspace creation completed but membership could not be loaded. Refresh and try again.");}$("workspace").innerHTML=workspaces.map(w=>'<option value="'+esc(w.id)+'">'+esc(w.name)+'</option>').join("");window.AIVANTA_MARKETING_CONTEXT?.restoreWorkspace($("workspace"),workspaces,session.user.id);$("login").hidden=true;$("app").hidden=false;document.documentElement.classList.add("aivanta-auth-ready");await loadWorkspaceClients();await load();}
 // Self-service sign-up, same flow as Marketing Studio / Creative Studio / Connections.
 const onboarding=window.AIVANTA_MARKETING_ONBOARDING;let authMode="signin";
 function setAuthMode(mode){authMode=mode==="signup"?"signup":"signin";if($("login-title"))$("login-title").textContent=authMode==="signup"?"Create your account":"Sign in";if($("login-submit"))$("login-submit").textContent=authMode==="signup"?"Create account":"Sign in";if($("signup-toggle"))$("signup-toggle").textContent=authMode==="signup"?"Already have an account? Sign in":"New here? Create an account";$("password").autocomplete=authMode==="signup"?"new-password":"current-password";$("login-msg").textContent="";}
 if($("signup-toggle"))$("signup-toggle").addEventListener("click",()=>setAuthMode(authMode==="signup"?"signin":"signup"));
if($("forgot-password"))$("forgot-password").addEventListener("click",async()=>{$("login-msg").textContent="Sending password reset email…";try{await onboarding.resetPassword(db,$("email").value);$("login-msg").textContent="Password reset link sent. Check your email inbox.";}catch(x){$("login-msg").textContent=x.message;}});
 $("login-form").addEventListener("submit",async e=>{e.preventDefault();if(authMode==="signup"){$("login-msg").textContent="Creating your account…";try{const result=await onboarding.signUp(db,$("email").value,$("password").value);if(result.needsConfirmation){setAuthMode("signin");$("login-msg").textContent="Account created. Check your email to confirm it, then sign in here.";return;}}catch(x){$("login-msg").textContent=x.message;return;}try{await boot()}catch(x){$("login-msg").textContent=x.message}return;}$("login-msg").textContent="Signing in…";const {error}=await db.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});if(error){$("login-msg").textContent=error.message;return;}try{await boot()}catch(x){$("login-msg").textContent=x.message}});
 async function exportBrandbook(){
  const identity=window.__brandOsIdentity;
  if(!identity)throw new Error("Generate and save a brand identity first.");
  const selected=window.__brandOsSelectedVersion;const assets=(window.__brandOsAssets||[]).filter(a=>["logo","logo_variant"].includes(a.asset_type)&&(a.preview_url||freeLogoCache.has(a.id))&&(!selected||a.identity_version_id===selected.id)).map(a=>freeLogoCache.has(a.id)?{...a,preview_url:"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(freeLogoCache.get(a.id).svg),is_local_svg:true}:a);
  const list=(items)=>Array.isArray(items)&&items.length?'<ul>'+items.map(x=>'<li>'+esc(x)+'</li>').join("")+'</ul>':'<p>—</p>';
  const para=(value)=>value?'<p>'+esc(value)+'</p>':'';
  const palette=Array.isArray(identity.color_palette)?identity.color_palette.map(c=>'<div class="book-swatch"><i style="background:'+esc(c.hex)+'"></i><span><b>'+esc(c.name)+'</b><br>'+esc(c.hex)+' · '+esc(c.role)+'<br>'+esc(c.usage)+'</span></div>').join(""):'';
  const logos=assets.map((a,i)=>'<div class="book-logo-card"><div class="book-logo-heading"><h3>'+esc(a.title||("Logo concept "+(i+1)))+'</h3><span>'+esc(a.status||"generated")+'</span></div><img class="book-logo" '+(a.is_local_svg?'':'crossorigin="anonymous"')+' src="'+esc(a.preview_url)+'" alt="'+esc(a.title||"Generated brand logo")+'"><p>'+esc(a.prompt||"Generated logo concept") + '</p></div>').join("");
  const html='<article class="brandbook-export"><section class="book-cover"><div><div class="mark">AIVANTA · BRAND SYSTEM</div><h1>'+esc(identity.brand_name||"Brand identity")+'</h1><p style="font-size:20px">'+esc(identity.brand_essence||"")+'</p></div><div><p>Brand identity guidelines</p><p>Version '+esc(identity.version||"1")+' · '+new Date().toLocaleDateString()+'</p></div></section>'+
   '<section class="book-section"><h2>01 · Brand foundation</h2><h3>Positioning</h3>'+para(identity.positioning_statement)+'<h3>Mission</h3>'+para(identity.mission)+'<h3>Vision</h3>'+para(identity.vision)+'<h3>Values</h3>'+list(identity.values)+'<h3>Personality</h3>'+list(identity.personality)+'</section>'+
   '<section class="book-section"><h2>02 · Color system</h2><div class="book-palette">'+palette+'</div></section>'+
   '<section class="book-section"><h2>03 · Typography</h2><h3>Headings</h3>'+para(identity.typography?.heading_style)+'<h3>Body</h3>'+para(identity.typography?.body_style)+'<h3>Accent</h3>'+para(identity.typography?.accent_style)+para(identity.typography?.font_pairing_rationale)+'</section>'+
   '<section class="book-section"><h2>04 · Logo system</h2>'+para(identity.logo_system?.concept)+'<h3>Symbol</h3>'+para(identity.logo_system?.symbol_direction)+'<h3>Wordmark</h3>'+para(identity.logo_system?.wordmark_direction)+'<h3>Lockups</h3>'+list(identity.logo_system?.lockups)+'<h3>Clear space</h3>'+para(identity.logo_system?.clear_space)+'<h3>Do not</h3>'+list(identity.logo_system?.avoid)+'</section>'+
   '<section class="book-section"><h2>05 · Voice & personality</h2>'+para(identity.tone_of_voice?.description)+'<h3>Use</h3>'+list(identity.tone_of_voice?.do)+'<h3>Avoid</h3>'+list(identity.tone_of_voice?.avoid)+'</section>'+
   '<section class="book-section"><h2>06 · Visual language</h2><h3>Photography</h3>'+para(identity.visual_language?.photography)+'<h3>Illustration</h3>'+para(identity.visual_language?.illustration)+'<h3>Layout</h3>'+para(identity.visual_language?.layout)+'<h3>Iconography</h3>'+para(identity.visual_language?.iconography)+'<h3>Motion</h3>'+para(identity.visual_language?.motion)+'</section>'+
   (logos?'<section class="book-section"><h2>07 · Generated logo concepts</h2>'+logos+'</section>':'')+
   '<section class="book-section"><h2>Brand applications</h2>'+list((identity.brand_applications||[]).map(x=>x.asset+": "+x.direction))+'<h2>Rebrand migration plan</h2>'+list(identity.rebrand_migration)+'<h2>Assumptions</h2>'+list(identity.assumptions)+'</section></article>';
  const wrap=document.createElement("div");wrap.innerHTML=html;
  // iOS Safari html2canvas cannot reliably rasterize content positioned far outside the viewport.
  // Keep the export surface in the visible layout while the PDF is being built.
  Object.assign(wrap.style,{position:"fixed",inset:"0",zIndex:"2147483647",overflow:"auto",background:"#fff",padding:"12px",boxSizing:"border-box"});
  const exportNode=wrap.firstElementChild;
  Object.assign(exportNode.style,{position:"relative",left:"auto",top:"auto",zIndex:"auto",width:"794px",maxWidth:"none",margin:"0 auto",boxSizing:"border-box"});
  document.body.appendChild(wrap);
  try{
   if(!window.html2pdf){await new Promise((resolve,reject)=>{const script=document.createElement("script");script.src="https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js";script.onload=resolve;script.onerror=()=>reject(new Error("PDF library could not be loaded."));document.head.appendChild(script);});}
   await Promise.all(Array.from(wrap.querySelectorAll("img")).map(img=>img.complete?Promise.resolve():new Promise(resolve=>{img.onload=resolve;img.onerror=resolve;})));
   if(document.fonts?.ready)await document.fonts.ready;
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   await window.html2pdf().set({margin:[8,8,10,8],filename:(String(identity.brand_name||"brand").replace(/[^a-z0-9-_]+/gi,"-").toLowerCase()||"brand")+"-brandbook.pdf",image:{type:"jpeg",quality:0.94},html2canvas:{scale:1.5,useCORS:true,allowTaint:false,backgroundColor:"#ffffff",windowWidth:794,scrollX:0,scrollY:0},jsPDF:{unit:"mm",format:"a4",orientation:"portrait",compress:true},pagebreak:{mode:["css","legacy"],avoid:[".book-swatch"]}}).from(exportNode).save();
  }finally{wrap.remove();}
 }
 $("version-history").addEventListener("click",async e=>{
  const view=e.target.closest(".view-version");
  if(view){const row=versions.find(v=>v.id===view.dataset.versionId);if(!row)return;window.__brandOsSelectedVersion=row;renderIdentity({...row.identity,version:row.version});renderAssets(allAssets.filter(a=>a.identity_version_id===row.id));$("status").textContent="Viewing saved version "+row.version+".";return;}
  const restore=e.target.closest(".restore-version");
  if(restore){restore.disabled=true;try{const result=await call("PATCH",{client_id:current()?.id,action:"restore_version",version_id:restore.dataset.versionId});await load();$("status").textContent=result.message;}catch(error){$("status").textContent=error.message;restore.disabled=false;}}
 });
 $("assets").addEventListener("input",e=>{
  const el=e.target;if(!el.matches(".logo-edit-name,.logo-edit-primary,.logo-edit-accent,.logo-edit-ink,.logo-edit-shape,.logo-edit-font"))return;
  const id=el.dataset.assetId,edit={...(freeLogoEdits.get(id)||{})};
  const key=el.classList.contains("logo-edit-name")?"name":el.classList.contains("logo-edit-primary")?"primary":el.classList.contains("logo-edit-accent")?"accent":el.classList.contains("logo-edit-ink")?"ink":el.classList.contains("logo-edit-shape")?"shape":"font";
  edit[key]=el.value;freeLogoEdits.set(id,edit);
  const asset=window.__brandOsAssets?.find(a=>a.id===id);if(asset){const svg=makeFreeLogoSvg(asset),old=freeLogoCache.get(id);if(old)URL.revokeObjectURL(old.url);const url=URL.createObjectURL(new Blob([svg],{type:"image/svg+xml;charset=utf-8"}));freeLogoCache.set(id,{svg,url});const card=el.closest(".prompt-card"),img=card?.querySelector(".free-logo-preview");if(img)img.src=url;}
 });
 $("assets").addEventListener("change",e=>{if(e.target.matches(".logo-edit-shape,.logo-edit-font")){const id=e.target.dataset.assetId,asset=window.__brandOsAssets?.find(a=>a.id===id);if(asset)showFreeLogo(asset);}});
 $("assets").addEventListener("click",async e=>{
  const saveFree=e.target.closest(".save-free-svg");
  if(saveFree){
   const assetId=saveFree.dataset.assetId,item=freeLogoCache.get(assetId);
   if(!item){$("status").textContent="Create the free logo preview first.";return;}
   saveFree.disabled=true;saveFree.textContent="Saving…";
   try{const bytes=new TextEncoder().encode(item.svg);let binary="";for(let i=0;i<bytes.length;i++)binary+=String.fromCharCode(bytes[i]);const result=await call("PATCH",{action:"save_svg_logo",client_id:current()?.id,asset_id:assetId,svg_base64:btoa(binary)});await load();$("status").textContent=result.message||"SVG saved to Brand Assets.";}
   catch(error){$("status").textContent=error.message;saveFree.disabled=false;saveFree.textContent="Save to Brand Assets ✓";}
   return;
  }
  const free=e.target.closest(".generate-free-logo");
  if(free){const asset=window.__brandOsAssets?.find(x=>x.id===free.dataset.assetId);if(asset){showFreeLogo(asset);$("status").textContent="Free vector logo created on this device. Download SVG or PNG below; no API or credits used.";}return;}
  const downloadSvg=e.target.closest(".download-free-svg");if(downloadSvg){downloadFreeLogo(downloadSvg.dataset.assetId,"svg");return;}
  const downloadPng=e.target.closest(".download-free-png");if(downloadPng){downloadFreeLogo(downloadPng.dataset.assetId,"png");return;}

  const review=e.target.closest(".approve-logo,.reject-logo");
  if(review){
   const assetId=review.dataset.assetId,status=review.classList.contains("approve-logo")?"approved":"rejected";
   review.disabled=true;review.textContent=status==="approved"?"Approving…":"Rejecting…";
   try{const result=await call("PATCH",{client_id:current()?.id,asset_id:assetId,status});await load();$("status").textContent=result.message;}
   catch(error){$("status").textContent=error.message;review.disabled=false;review.textContent=status==="approved"?"Approve logo ✓":"Reject";}
   return;
  }

  const button=e.target.closest(".generate-logo");if(!button)return;
  const assetId=button.dataset.assetId;
  const asset=window.__brandOsAssets?.find(x=>x.id===assetId);
  if(!asset)return;
  button.disabled=true;button.textContent="Generating logo…";
  try{const payload=await generateLogoImage(asset);await load();$("status").textContent=payload.message||"Logo image generated and saved for review.";}
  catch(error){$("status").textContent=error.message;button.disabled=false;button.textContent="Try logo generation again";}
 });
 async function generateLogoImage(asset){
  const response=await fetch("/.netlify/functions/creative-studio",{
   method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},
   body:JSON.stringify({action:"generate_image",client_id:current()?.id,prompt:asset.prompt+"\\n\\nCreate a polished, original brand logo concept. Keep the composition clean, scalable and professionally art-directed. Do not imitate existing trademarks. Output a clean logo presentation on a plain light background, centered with generous whitespace.",title:asset.title,asset_type:"logo"})
  });
  const raw=await response.text();let payload={};try{payload=raw?JSON.parse(raw):{}}catch{}
  if(!response.ok)throw new Error(payload.error||"Logo generation failed (HTTP "+response.status+").");
  return payload;
 }
 document.addEventListener("click",async e=>{if(e.target?.id!=="export-brandbook")return;const button=e.target;button.disabled=true;button.textContent="Preparing PDF…";$("status").textContent="Building your brandbook…";try{await exportBrandbook();$("status").textContent="Brandbook PDF downloaded.";}catch(error){$("status").textContent=error.message;}finally{button.disabled=false;button.textContent="Download brandbook PDF ↓";}});
 $("logout").addEventListener("click",async()=>{await db.auth.signOut();location.reload()});
 $("workspace").addEventListener("change",async()=>{window.AIVANTA_MARKETING_CONTEXT?.rememberWorkspace(session?.user?.id,$("workspace").value);try{await loadWorkspaceClients($("workspace").value);await load()}catch(e){$("status").textContent=e.message}});
 $("client").addEventListener("change",()=>{window.AIVANTA_MARKETING_CONTEXT?.rememberClient(session?.user?.id,$("workspace").value,$("client").value);load().catch(e=>$("status").textContent=e.message)});
 $("generate").addEventListener("click",async()=>{const c=current();if(!c){$("status").textContent="Create a client in Brand Strategy first.";return;}const b=$("generate");b.disabled=true;$("status").textContent="Creating your visual identity…";try{const p=await call("POST",{client_id:c.id});renderIdentity({...p.identity_version.identity,version:p.identity_version.version});$("status").textContent=p.message;await load();const firstLogo=(window.__brandOsAssets||[]).find(a=>["logo","logo_variant"].includes(a.asset_type)&&!a.preview_url&&a.status==="brief");if(firstLogo){showFreeLogo(firstLogo);$("status").textContent="Brand identity saved. A free vector logo is ready; download SVG or PNG from Brand Assets.";}}catch(e){$("status").textContent=e.message}finally{b.disabled=false}});
 boot().catch(e=>{document.documentElement.classList.add("aivanta-auth-ready");$("login-msg").textContent=e.message;});
})();