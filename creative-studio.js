(() => {
 const db=window.supabase.createClient(window.AIVANTA_SUPABASE_URL,window.AIVANTA_SUPABASE_KEY),$=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 let session=null,clients=[];
 async function request(method,body,query=""){const r=await fetch("/.netlify/functions/creative-studio"+query,{method,headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:body?JSON.stringify(body):undefined});const p=await r.json().catch(()=>({}));if(!r.ok)throw new Error(p.error||"Request failed.");return p;}
 function current(){return clients.find(c=>c.id===$("client").value);}
 async function load(){const c=current();if(!c){$("assets").innerHTML='<p class="empty">Choose a client.</p>';return;}const p=await request("GET",null,"?client_id="+encodeURIComponent(c.id));render(p.assets||[]);}
 function render(assets){$("assets").innerHTML=assets.length?assets.map(a=>{
  const plan=a.metadata?.video_plan,preview=a.preview_url;
  const image=preview?'<img src="'+esc(preview)+'" alt="'+esc(a.title)+'" loading="lazy">':'<div style="aspect-ratio:4/3;display:grid;place-items:center;background:#17182a;color:#a99aff"> '+(plan?"VIDEO PLAN":"CREATIVE BRIEF")+' </div>';
  const details=plan?'<div class="plan-scenes">'+(plan.scenes||[]).map(s=>'<div class="scene"><b>Scene '+esc(s.scene_number)+' · '+esc(s.duration_seconds)+' sec</b><p>'+esc(s.visual_description)+'</p><p><b>Voiceover:</b> '+esc(s.voiceover)+'</p><p><b>Prompt:</b> '+esc(s.image_or_video_prompt)+'</p></div>').join("")+'</div>':'<p>'+esc(a.prompt)+'</p>';
  const actions=["review","brief"].includes(a.status)?'<div class="asset-actions"><button data-action="approved" data-id="'+esc(a.id)+'">Approve</button><button class="danger" data-action="rejected" data-id="'+esc(a.id)+'">Reject</button></div>':'';
  return '<article class="asset">'+image+'<div class="asset-body"><div class="top"><b>'+esc(a.title)+'</b><span class="badge">'+esc(a.status)+'</span></div><p>'+esc(a.asset_type)+' · '+esc(a.provider||"—")+'</p>'+details+actions+'</div></article>';
 }).join(""):'<p class="empty">No creative assets yet.</p>';}
 async function boot(){const {data,error}=await db.auth.getSession();if(error||!data.session){$("login").hidden=false;$("app").hidden=true;return;}session=data.session;
  const {data:m,error:e}=await db.from("workspace_members").select("workspace_id,workspaces(id,name)").eq("user_id",session.user.id);if(e)throw e;
  const workspaces=(m||[]).map(x=>x.workspaces).filter(Boolean);if(!workspaces.length)throw new Error("No workspace membership found.");
  $("workspace").innerHTML=workspaces.map(w=>'<option value="'+esc(w.id)+'">'+esc(w.name)+'</option>').join("");
  const loadClients=async()=>{const r=await fetch("/.netlify/functions/brand-strategy?workspace_id="+encodeURIComponent($("workspace").value),{headers:{Authorization:"Bearer "+session.access_token}});const p=await r.json();if(!r.ok)throw new Error(p.error||"Could not load clients.");clients=p.clients||[];$("client").innerHTML=clients.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>').join("");await load();};
  $("login").hidden=true;$("app").hidden=false;await loadClients();$("workspace").addEventListener("change",()=>loadClients().catch(e=>$("login-msg").textContent=e.message));
 }
 $("login-form").addEventListener("submit",async e=>{e.preventDefault();$("login-msg").textContent="Signing in…";const {error}=await db.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});if(error){$("login-msg").textContent=error.message;return;}try{await boot()}catch(x){$("login-msg").textContent=x.message}});
 $("logout").addEventListener("click",async()=>{await db.auth.signOut();location.reload()});
 $("client").addEventListener("change",()=>load().catch(e=>$("image-status").textContent=e.message));$("refresh").addEventListener("click",()=>load().catch(e=>$("image-status").textContent=e.message));
 $("image-form").addEventListener("submit",async e=>{e.preventDefault();const c=current();if(!c)return;const b=$("image-button");b.disabled=true;$("image-status").textContent="Generating image and saving to private storage…";try{const p=await request("POST",{client_id:c.id,action:"generate_image",title:$("image-title").value,asset_type:$("asset-type").value,prompt:$("image-prompt").value});$("image-status").textContent=p.message;await load()}catch(x){$("image-status").textContent=x.message}finally{b.disabled=false}});
 $("video-form").addEventListener("submit",async e=>{e.preventDefault();const c=current();if(!c)return;const b=$("video-button");b.disabled=true;$("video-status").textContent="Creating timed script and scene breakdown…";try{const p=await request("POST",{client_id:c.id,action:"create_video_plan",title:$("video-title").value,duration_minutes:Number($("duration").value),format:$("video-format").value,brief:$("video-brief").value});$("video-status").textContent=p.message;await load()}catch(x){$("video-status").textContent=x.message}finally{b.disabled=false}});
 $("assets").addEventListener("click",async e=>{const b=e.target.closest("button[data-action]");if(!b)return;b.disabled=true;try{await request("PATCH",{client_id:current().id,asset_id:b.dataset.id,status:b.dataset.action});await load()}catch(x){$("image-status").textContent=x.message}finally{b.disabled=false}});
 boot().catch(e=>$("login-msg").textContent=e.message);
})();