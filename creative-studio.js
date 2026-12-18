(() => {
 const db=window.supabase.createClient(window.AIVANTA_SUPABASE_URL,window.AIVANTA_SUPABASE_KEY),$=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 let session=null,clients=[];
 async function request(method,body,query=""){const r=await fetch("/.netlify/functions/creative-studio"+query,{method,headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:body?JSON.stringify(body):undefined});const p=await r.json().catch(()=>({}));if(!r.ok)throw new Error(p.error||"Request failed.");return p;}
 function current(){return clients.find(c=>c.id===$("client").value);}
 async function load(){const c=current();if(!c){$("assets").innerHTML='<p class="empty">Choose a client.</p>';return;}const p=await request("GET",null,"?client_id="+encodeURIComponent(c.id));render(p.assets||[]);}
 function render(assets){
  const clips=assets.filter(x=>x.metadata?.parent_asset_id);
  $("assets").innerHTML=assets.length?assets.map(a=>{
   const plan=a.metadata?.video_plan,preview=a.preview_url;
   const finalVideo=clips.find(x=>x.metadata?.parent_asset_id===a.id&&!x.metadata?.scene_number);
   const readyForRender=plan&&plan.scenes.length>0&&plan.scenes.every(scene=>clips.some(x=>x.metadata?.parent_asset_id===a.id&&Number(x.metadata?.scene_number)===Number(scene.scene_number)&&x.status==="approved"&&x.storage_path));
   const finalControl=finalVideo? (finalVideo.status==="generating"?'<p class="badge">Final MP4 render queued</p>':finalVideo.status==="review"?'<p class="badge">Final MP4 ready for review</p>':'<p class="badge">Final render: '+esc(finalVideo.status)+'</p>'+(finalVideo.status==="failed"?'<button class="secondary" data-retry-render-job="'+esc(finalVideo.metadata?.job_id||"")+'">Retry final render</button>':'')) : (readyForRender?'<button data-render-video="'+esc(a.id)+'">Render final MP4 ↗</button>':'<p class="muted">Approve one clip for every scene to enable final MP4 rendering.</p>');
   const isVideo=a.metadata?.media_type==="video/mp4";
   const media=preview?(isVideo?'<video controls preload="metadata" src="'+esc(preview)+'"></video>':'<img src="'+esc(preview)+'" alt="'+esc(a.title)+'" loading="lazy">'):'<div class="asset-placeholder">'+(plan?"VIDEO PLAN":"CREATIVE BRIEF")+'</div>';
   let details=plan?'<div class="plan-scenes">'+(plan.scenes||[]).map(scene=>{
    const clip=clips.find(x=>x.metadata?.parent_asset_id===a.id&&Number(x.metadata?.scene_number)===Number(scene.scene_number));
    let clipUi="";
    if(clip?.preview_url)clipUi='<video class="scene-video" controls preload="metadata" src="'+esc(clip.preview_url)+'"></video><span class="badge">Clip ready · review</span>';
    else if(clip?.status==="generating")clipUi='<span class="badge">Generating · '+esc(clip.metadata?.render_status||"pending")+'</span><button class="secondary" data-refresh-job="'+esc(clip.metadata?.job_id||"")+'">Check status</button>';
    else if(clip?.status==="failed")clipUi='<span class="badge">Generation failed · '+esc(clip.metadata?.error||"check provider")+'</span>';
    else clipUi='<button data-render-scene="'+esc(a.id)+'" data-scene-number="'+esc(scene.scene_number)+'">Generate 8-sec clip ↗</button>';
    return '<div class="scene"><b>Scene '+esc(scene.scene_number)+' · '+esc(scene.duration_seconds)+' sec planned</b><p>'+esc(scene.visual_description)+'</p><p><b>Voiceover:</b> '+esc(scene.voiceover)+'</p><p><b>Prompt:</b> '+esc(scene.image_or_video_prompt)+'</p><div class="scene-actions">'+clipUi+'</div></div>';
   }).join("")+'</div>'+finalControl:'<p>'+esc(a.prompt)+'</p>';
   const actions=["review","brief"].includes(a.status)?'<div class="asset-actions"><button data-action="approved" data-id="'+esc(a.id)+'">Approve</button><button class="danger" data-action="rejected" data-id="'+esc(a.id)+'">Reject</button></div>':'';
   return '<article class="asset">'+media+'<div class="asset-body"><div class="top"><b>'+esc(a.title)+'</b><span class="badge">'+esc(a.status)+'</span></div><p>'+esc(a.asset_type)+' · '+esc(a.provider||"—")+'</p>'+details+actions+'</div></article>';
  }).join(""):'<p class="empty">No creative assets yet.</p>';
 }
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
 $("assets").addEventListener("click",async e=>{
  const review=e.target.closest("button[data-action]");
  if(review){review.disabled=true;try{await request("PATCH",{client_id:current().id,asset_id:review.dataset.id,status:review.dataset.action});await load()}catch(x){$("image-status").textContent=x.message}finally{review.disabled=false}return;}
  const retryRender=e.target.closest("button[data-retry-render-job]");
  const renderVideo=e.target.closest("button[data-render-video]");
  const render=e.target.closest("button[data-render-scene]");
  const refresh=e.target.closest("button[data-refresh-job]");
  if(!retryRender&&!renderVideo&&!render&&!refresh)return;
  if(render&&!window.confirm("Generate this 8-second video clip? Your connected video provider may charge credits. Only this one scene will be generated."))return;
  if(renderVideo&&!window.confirm("Assemble the approved scene clips into one MP4? This uses the AIVANTA render worker; the final duration equals the available clips, not necessarily the original planned runtime."))return;
  const button=retryRender||renderVideo||render||refresh;button.disabled=true;$("video-status").textContent=render?"Submitting one video scene…":renderVideo?"Queueing final MP4 assembly…":retryRender?"Retrying final MP4 assembly…":"Checking video provider status…";
  try{
   const c=current();
   const result=retryRender
    ?await request("POST",{client_id:c.id,action:"retry_video_render",job_id:retryRender.dataset.retryRenderJob})
    :render
     ?await request("POST",{client_id:c.id,action:"generate_video_scene",asset_id:render.dataset.renderScene,scene_number:Number(render.dataset.sceneNumber),confirm_cost:true})
     :renderVideo
      ?await request("POST",{client_id:c.id,action:"create_video_render",asset_id:renderVideo.dataset.renderVideo,confirm_render:true})
      :await request("POST",{client_id:c.id,action:"refresh_video_scene",job_id:refresh.dataset.refreshJob});
   $("video-status").textContent=result.message||"Updated.";
   await load();
  }catch(x){$("video-status").textContent=x.message;button.disabled=false}
 });
 boot().catch(e=>$("login-msg").textContent=e.message);
})();