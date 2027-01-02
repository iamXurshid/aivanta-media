(() => {
 const db=window.supabase.createClient(window.AIVANTA_SUPABASE_URL,window.AIVANTA_SUPABASE_KEY),$=id=>document.getElementById(id);
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 let session=null,clients=[],assetsCache=[],timelinePreviewItems=[],timelinePreviewIndex=0;
 async function request(method,body,query=""){const r=await fetch("/.netlify/functions/creative-studio"+query,{method,headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:body?JSON.stringify(body):undefined});const p=await r.json().catch(()=>({}));if(!r.ok)throw new Error(p.error||"Request failed.");return p;}
 function current(){return clients.find(c=>c.id===$("client").value);}
 function playTimelineItem(playerBox){const player=playerBox?.querySelector("video"),label=playerBox?.querySelector("[id^='timeline-preview-label']");if(!player||!timelinePreviewItems.length)return;if(timelinePreviewIndex>=timelinePreviewItems.length){label.textContent="Preview finished · "+timelinePreviewItems.length+" shots";player.pause();return;}const item=timelinePreviewItems[timelinePreviewIndex];let advanced=false;const advance=()=>{if(advanced)return;advanced=true;timelinePreviewIndex++;playTimelineItem(playerBox);};label.textContent="Shot "+item.scene_number+" · "+(timelinePreviewIndex+1)+" / "+timelinePreviewItems.length;player.onloadedmetadata=()=>{const start=Math.max(0,Number(item.trim_start_seconds)||0);if(start>0&&start<player.duration)player.currentTime=start;};player.ontimeupdate=()=>{const end=Math.max(0,Number(item.trim_end_seconds)||0);if(end>0&&player.duration-player.currentTime<=end+0.08){player.pause();advance();}};player.onended=advance;player.src=item.url;player.play().catch(()=>{label.textContent+=" · Press play to continue";});}
 async function load(){const c=current();if(!c){$("assets").innerHTML='<p class="empty">Choose a client.</p>';return;}const p=await request("GET",null,"?client_id="+encodeURIComponent(c.id));render(p.assets||[],p.batches||[]);}
 function render(assets,batches=[]){
  assetsCache=assets;
  const musicSelect=$("music-track");
  if(musicSelect){const selected=musicSelect.value;const tracks=assets.filter(a=>a.status==="approved"&&["audio/mpeg","audio/wav","audio/x-wav"].includes(a.metadata?.mime_type));musicSelect.innerHTML='<option value="">No background music</option>'+tracks.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.title)+'</option>').join("");if(tracks.some(a=>a.id===selected))musicSelect.value=selected;}
  const clips=assets.filter(x=>x.metadata?.parent_asset_id);
  $("assets").innerHTML=assets.length?assets.map(a=>{
   const plan=a.metadata?.video_plan,preview=a.preview_url;
   const finalVideo=clips.find(x=>x.metadata?.parent_asset_id===a.id&&!x.metadata?.scene_number&&x.metadata?.render_mode!=="preview");
   const batch=(batches||[]).find(x=>x.plan_asset_id===a.id);
   const readyForRender=plan&&plan.scenes.length>0&&plan.scenes.every(scene=>clips.some(x=>x.metadata?.parent_asset_id===a.id&&Number(x.metadata?.scene_number)===Number(scene.scene_number)&&x.status==="approved"&&x.storage_path));
   const renderButtons='<div class="render-actions"><button class="secondary" data-render-video="'+esc(a.id)+'" data-render-mode="preview">Render preview ↗</button><button data-render-video="'+esc(a.id)+'" data-render-mode="final">Render final MP4 ↗</button></div>';
   const needsNewFinal=!finalVideo||Number(finalVideo.metadata?.edit_revision??-1)!==Number(plan?.edit_revision??0);
   const finalControl=finalVideo? (finalVideo.status==="generating"?'<p class="badge">Final MP4 render queued</p>':finalVideo.status==="review"?'<p class="badge">Final MP4 ready for review</p>': '<p class="badge">Final render: '+esc(finalVideo.status)+'</p>')+(finalVideo.status==="failed"?'<button class="secondary" data-retry-render-job="'+esc(finalVideo.metadata?.job_id||"")+'">Retry final render</button>':'')+(readyForRender&&needsNewFinal?renderButtons:'') : (readyForRender?renderButtons:'<p class="muted">Approve one clip for every scene to enable final MP4 rendering.</p>');
   const batchControls=plan?'<div class="batch-controls"><label>Max new clips (1–10)<input type="number" min="1" max="10" step="1" value="3" data-batch-size="'+esc(a.id)+'"></label><button data-start-video-batch="'+esc(a.id)+'">Start capped batch ↗</button>'+(batch?'<span class="badge">Batch '+esc(batch.status)+' · '+esc(batch.submitted_count)+'/'+esc(batch.scene_numbers?.length||0)+' submitted</span>'+(batch.last_error?'<p class="muted">'+esc(batch.last_error)+'</p>':'')+(batch.status==="queued"?'<button class="secondary" data-pause-video-batch="'+esc(batch.id)+'">Pause batch</button>':batch.status==="paused"&&!batch.current_job_id?'<button class="secondary" data-resume-video-batch="'+esc(batch.id)+'">Resume batch</button>':batch.status==="paused"&&batch.current_job_id?'<p class="muted">Provider submission needs reconciliation. Do not resume to avoid duplicate charges.</p>':''):'')+'</div>':'';
   const isVideo=a.metadata?.media_type==="video/mp4",isAudio=["audio/mpeg","audio/wav","audio/x-wav"].includes(a.metadata?.mime_type);
   const media=preview?(isVideo?'<video controls preload="metadata" src="'+esc(preview)+'"></video>':isAudio?'<audio controls preload="metadata" src="'+esc(preview)+'" style="width:100%;padding:18px"></audio>':'<img src="'+esc(preview)+'" alt="'+esc(a.title)+'" loading="lazy">'):'<div class="asset-placeholder">'+(a.file_missing?"File is missing. Upload it again.":plan?"VIDEO PLAN":"CREATIVE BRIEF")+'</div>';
   const timelineOrder=Array.isArray(plan?.timeline_order)?plan.timeline_order:(plan?.scenes||[]).map(s=>Number(s.scene_number));
   let details=plan?'<section class="timeline-editor"><div class="top"><div><div class="eyebrow">TIMELINE EDITOR</div><b>Edit first 20 shots</b></div><span class="badge">'+esc(plan.total_duration_seconds||0)+' sec</span></div><div class="track-lanes"><div class="track-lane"><b>VIDEO</b><span>Shot sequence · master timeline</span><small>00:00 → '+esc(plan.total_duration_seconds||0)+' sec</small></div><div class="track-lane"><b>VOICEOVER</b><label>Start offset (sec)<input type="number" min="0" max="3600" step="0.1" value="'+esc(plan.track_settings?.voiceover_offset_seconds??0)+'" data-track-offset="voiceover"></label><small>Generated narration track</small></div><div class="track-lane"><b>SUBTITLES</b><label>Start offset (sec)<input type="number" min="0" max="3600" step="0.1" value="'+esc(plan.track_settings?.subtitle_offset_seconds??0)+'" data-track-offset="subtitles"></label><small>Caption timing track</small></div><div class="track-lane"><b>MUSIC</b><label>Start offset (sec)<input type="number" min="0" max="3600" step="0.1" value="'+esc(plan.track_settings?.music_offset_seconds??0)+'" data-track-offset="music"></label><label>Volume <input type="range" min="0" max="100" value="'+esc(plan.music_volume_percent??12)+'" data-music-volume="'+esc(a.id)+'"></label><small>'+esc(plan.music_volume_percent??12)+'% mix level · loops to video end</small></div></div><p class="muted">Change shot order, narration and subtitle text. Generated clips stay unchanged; saved edits apply to final assembly.</p><div class="timeline-preview-controls"><button type="button" class="secondary" data-preview-timeline="'+esc(a.id)+'">▶ Preview approved timeline</button><span class="muted">No new AI generation or render cost.</span></div><div class="timeline-preview" id="timeline-preview-'+esc(a.id)+'" hidden><div class="top"><b id="timeline-preview-label">Ready</b><button type="button" class="secondary" data-stop-timeline-preview>Stop</button></div><video class="timeline-preview-video" controls playsinline preload="metadata"></video></div><div class="plan-scenes">'+(plan.scenes||[]).slice(0,20).map(scene=>{
    const clip=clips.find(x=>x.metadata?.parent_asset_id===a.id&&Number(x.metadata?.scene_number)===Number(scene.scene_number));
    let clipUi="";
    if(clip?.preview_url)clipUi='<video class="scene-video" controls preload="metadata" src="'+esc(clip.preview_url)+'"></video><div class="scene-actions"><span class="badge">Clip ready · review</span><button type="button" class="secondary" data-play-scene="'+esc(a.id)+'" data-scene-number="'+esc(scene.scene_number)+'">▶ Preview this shot</button></div>';
    else if(clip?.status==="generating")clipUi='<span class="badge">Generating · '+esc(clip.metadata?.render_status||"pending")+'</span><button class="secondary" data-refresh-job="'+esc(clip.metadata?.job_id||"")+'">Check status</button>';
    else if(clip?.status==="failed")clipUi='<span class="badge">Generation failed · '+esc(clip.metadata?.error||"check provider")+'</span><button class="secondary" data-retry-scene="'+esc(a.id)+'" data-scene-number="'+esc(scene.scene_number)+'">Retry failed scene</button>';
    else clipUi='<button data-render-scene="'+esc(a.id)+'" data-scene-number="'+esc(scene.scene_number)+'">Generate '+esc(scene.duration_seconds)+'-sec shot ↗</button>';
    const currentPosition=timelineOrder.indexOf(Number(scene.scene_number))+1;
    return '<div class="scene editor-scene" draggable="true" data-editor-scene="'+esc(scene.scene_number)+'"><div class="top"><b><span class="drag-handle" aria-label="Drag to reorder" title="Drag to reorder">⠿</span> Shot '+esc(scene.scene_number)+' · '+esc(scene.duration_seconds)+' sec</b><label class="order-label">Timeline order<input type="number" min="1" max="'+Math.min(20,plan.scenes.length)+'" value="'+esc(currentPosition>0?currentPosition:scene.scene_number)+'" data-scene-order="'+esc(scene.scene_number)+'"></label></div><p>'+esc(scene.visual_description)+'</p><label>Voiceover<textarea rows="3" maxlength="2500" data-scene-voiceover="'+esc(scene.scene_number)+'">'+esc(scene.voiceover||'')+'</textarea></label><label>Subtitle text<textarea rows="2" maxlength="500" data-scene-subtitle="'+esc(scene.scene_number)+'">'+esc(scene.subtitle_text||scene.on_screen_text||'')+'</textarea></label><div class="trim-controls"><label>Trim start (sec)<input type="number" min="0" max="7" step="0.1" value="'+esc(scene.trim_start_seconds||0)+'" data-trim-start="'+esc(scene.scene_number)+'"></label><label>Trim end (sec)<input type="number" min="0" max="7" step="0.1" value="'+esc(scene.trim_end_seconds||0)+'" data-trim-end="'+esc(scene.scene_number)+'"></label><label>Fade in/out (sec)<input type="number" min="0" max="2" step="0.1" value="'+esc(scene.fade_seconds||0)+'" data-fade="'+esc(scene.scene_number)+'"></label></div><p><b>Generation prompt:</b> '+esc(scene.image_or_video_prompt)+'</p><div class="scene-actions">'+clipUi+'</div></div>';
   }).join("")+'</div><button class="save-video-edits" data-save-video-edits="'+esc(a.id)+'">Save timeline edits</button></section>'+(plan.scenes.length>20?'<p class="muted">Showing first 20 of '+esc(plan.scenes.length)+' shots. Batch generation covers the complete timeline; review and approve generated clips in the asset list.</p>':'')+batchControls+finalControl:'<p>'+esc(a.prompt)+'</p>';
   const actions=["review","brief"].includes(a.status)?'<div class="asset-actions"><button data-action="approved" data-id="'+esc(a.id)+'">Approve</button><button class="danger" data-action="rejected" data-id="'+esc(a.id)+'">Reject</button></div>':'';
   // Download an already stored asset through its existing short-lived private link. No generation, no provider call.
   const downloadExt=({"image/png":"png","image/jpeg":"jpg","image/webp":"webp","video/mp4":"mp4","audio/mpeg":"mp3","audio/wav":"wav","audio/x-wav":"wav"})[a.metadata?.mime_type||a.metadata?.media_type]||((String(a.storage_path||"").match(/\.([a-z0-9]{2,5})$/i)||[])[1]||"");
   const downloadName=(String(a.title||"aivanta-asset").replace(/[^\w.-]+/g,"-").replace(/^-+|-+$/g,"").slice(0,80)||"aivanta-asset")+(downloadExt?"."+downloadExt.toLowerCase():"");
   const regenBtn=a.prompt&&!plan?'<button type="button" class="secondary" data-regenerate-asset="'+esc(a.id)+'" title="Loads the prompt of this asset into the Image Generator. It does not edit the existing image; submitting the form generates a new image.">Reuse prompt (new image)</button>':'';
   const download=(preview||regenBtn)?'<div class="asset-actions asset-download">'+(preview?'<a class="secondary" href="'+esc(preview+(preview.includes("?")?"&":"?")+"download="+encodeURIComponent(downloadName))+'" download="'+esc(downloadName)+'" rel="noopener">Download ⤓</a>':'')+regenBtn+'</div>':'';
   return '<article class="asset">'+media+'<div class="asset-body"><div class="top"><b>'+esc(a.title)+'</b><span class="badge">'+esc(a.status)+'</span></div><p>'+esc(a.asset_type)+' · '+esc(a.provider||"—")+'</p>'+details+actions+download+'</div></article>';
  }).join(""):'<p class="empty">No creative assets yet.</p>';
 }
 async function boot(){const {data,error}=await db.auth.getSession();if(error||!data.session){$("login").hidden=false;$("app").hidden=true;document.documentElement.classList.add("aivanta-auth-ready");return;}session=data.session;
  const {data:m,error:e}=await db.from("workspace_members").select("workspace_id,workspaces(id,name)").eq("user_id",session.user.id);if(e)throw e;
  const workspaces=(m||[]).map(x=>x.workspaces).filter(Boolean);if(!workspaces.length){location.assign("/marketing-studio.html");return;}
  $("workspace").innerHTML=workspaces.map(w=>'<option value="'+esc(w.id)+'">'+esc(w.name)+'</option>').join("");window.AIVANTA_MARKETING_CONTEXT?.restoreWorkspace($("workspace"),workspaces,session.user.id);
  const loadClients=async()=>{const r=await fetch("/.netlify/functions/brand-strategy?workspace_id="+encodeURIComponent($("workspace").value),{headers:{Authorization:"Bearer "+session.access_token}});const p=await r.json();if(!r.ok)throw new Error(p.error||"Could not load clients.");clients=p.clients||[];$("client").innerHTML=clients.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>').join("");window.AIVANTA_MARKETING_CONTEXT?.restoreClient($("client"),clients,session.user.id);window.AIVANTA_MARKETING_CONTEXT?.rememberWorkspace(session.user.id,$("workspace").value);window.AIVANTA_MARKETING_CONTEXT?.rememberClient(session.user.id,$("workspace").value,$("client").value);await load();};
  $("login").hidden=true;$("app").hidden=false;document.documentElement.classList.add("aivanta-auth-ready");await loadClients();$("workspace").addEventListener("change",()=>{window.AIVANTA_MARKETING_CONTEXT?.rememberWorkspace(session?.user?.id,$("workspace").value);loadClients().catch(e=>$("login-msg").textContent=e.message)});
 }
 const onboarding=window.AIVANTA_MARKETING_ONBOARDING;let authMode="signin";
function setAuthMode(mode){authMode=mode==="signup"?"signup":"signin";if($("login-title"))$("login-title").textContent=authMode==="signup"?"Create your account":"Sign in";if($("login-submit"))$("login-submit").textContent=authMode==="signup"?"Create account":"Sign in";if($("signup-toggle"))$("signup-toggle").textContent=authMode==="signup"?"Already have an account? Sign in":"New here? Create an account";$("password").autocomplete=authMode==="signup"?"new-password":"current-password";((id,text)=>{$("login-msg").textContent=text;})("login-msg","");}
if($("signup-toggle"))$("signup-toggle").addEventListener("click",()=>setAuthMode(authMode==="signup"?"signin":"signup"));
if($("forgot-password"))$("forgot-password").addEventListener("click",async()=>{$("login-msg").textContent="Sending password reset email…";try{await onboarding.resetPassword(db,$("email").value);$("login-msg").textContent="Password reset link sent. Check your email inbox.";}catch(x){$("login-msg").textContent=x.message;}});
$("login-form").addEventListener("submit",async e=>{e.preventDefault();if(authMode==="signup"){$("login-msg").textContent="Creating your account…";try{const result=await onboarding.signUp(db,$("email").value,$("password").value);if(result.needsConfirmation){setAuthMode("signin");$("login-msg").textContent="Account created. Check your email to confirm it, then sign in here.";return;}}catch(x){$("login-msg").textContent=x.message;return;}try{await boot()}catch(x){$("login-msg").textContent=x.message}return;}$("login-msg").textContent="Signing in…";const {error}=await db.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});if(error){$("login-msg").textContent=error.message;return;}try{await boot()}catch(x){$("login-msg").textContent=x.message}});
 $("logout").addEventListener("click",async()=>{await db.auth.signOut();location.reload()});

$("media-upload-form").addEventListener("submit",async e=>{
 e.preventDefault();const file=$("media-file").files?.[0],client=current();if(!file||!client)return;
 const allowed={"image/png":"png","image/jpeg":"jpg","image/webp":"webp","video/mp4":"mp4"};
 if(!allowed[file.type]){$("media-upload-status").textContent="Choose a PNG, JPG, WebP image or MP4 video.";return;}
 if(file.size<1||file.size>100*1024*1024){$("media-upload-status").textContent="File must be smaller than 100 MB.";return;}
 const button=$("media-upload-button");button.disabled=true;$("media-upload-status").textContent="Uploading to this client’s private media library…";
 const path=client.id+"/uploads/"+crypto.randomUUID()+"."+allowed[file.type];
 try{
  const {error}=await db.storage.from("aivanta-creative-assets").upload(path,file,{cacheControl:"3600",contentType:file.type,upsert:false});
  if(error)throw error;
  try{
   const result=await request("POST",{client_id:client.id,action:"register_media_upload",storage_path:path,title:$("media-title").value||file.name,mime_type:file.type,size_bytes:file.size});
   $("media-upload-status").textContent=result.message;$("media-file").value="";$("media-title").value="";await load();
  }catch(error){await db.storage.from("aivanta-creative-assets").remove([path]).catch(()=>{});throw error;}
 }catch(error){$("media-upload-status").textContent=error.message||"Media upload failed.";}
 finally{button.disabled=false;}
});

$("music-upload-form").addEventListener("submit",async e=>{
  e.preventDefault();const file=$("music-file").files?.[0],client=current();if(!file||!client)return;
  if(file.size>3*1024*1024){$("music-upload-status").textContent="Audio file must be 3 MB or smaller.";return;}
  const button=$("music-upload-button");button.disabled=true;$("music-upload-status").textContent="Uploading private audio asset…";
  try{
   const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]||"");reader.onerror=()=>reject(new Error("Could not read audio file."));reader.readAsDataURL(file);});
   const result=await request("POST",{client_id:client.id,action:"upload_music",title:$("music-title").value||file.name,mime_type:file.type,data_base64:data});
   $("music-upload-status").textContent=result.message; $("music-file").value="";await load();
  }catch(error){$("music-upload-status").textContent=error.message;}
  finally{button.disabled=false;}
 });
  $("client").addEventListener("change",()=>{window.AIVANTA_MARKETING_CONTEXT?.rememberClient(session?.user?.id,$("workspace").value,$("client").value);load().catch(e=>$("image-status").textContent=e.message)});$("refresh").addEventListener("click",()=>load().catch(e=>$("image-status").textContent=e.message));
 $("image-form").addEventListener("submit",async e=>{e.preventDefault();const c=current();if(!c)return;const b=$("image-button");b.disabled=true;$("image-status").textContent="Generating image and saving to private storage…";try{const p=await request("POST",{client_id:c.id,action:"generate_image",title:$("image-title").value,asset_type:$("asset-type").value,aspect_ratio:$("image-aspect-ratio")?.value||"1:1",prompt:$("image-prompt").value});$("image-status").textContent=p.message;await load()}catch(x){$("image-status").textContent=x.message}finally{b.disabled=false}});
 $("video-form").addEventListener("submit",async e=>{e.preventDefault();const c=current();if(!c)return;const b=$("video-button");b.disabled=true;$("video-status").textContent="Creating timed script and scene breakdown…";try{const p=await request("POST",{client_id:c.id,action:"create_video_plan",title:$("video-title").value,duration_minutes:Number($("duration").value),format:$("video-format").value,brief:$("video-brief").value});$("video-status").textContent=p.message;await load()}catch(x){$("video-status").textContent=x.message}finally{b.disabled=false}});
 $("assets").addEventListener("dragstart",e=>{const card=e.target.closest("[data-editor-scene]");if(!card)return;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",card.dataset.editorScene);card.classList.add("dragging");});
 $("assets").addEventListener("dragend",e=>{const card=e.target.closest("[data-editor-scene]");if(card)card.classList.remove("dragging");});
 $("assets").addEventListener("dragover",e=>{const target=e.target.closest("[data-editor-scene]");if(!target)return;e.preventDefault();e.dataTransfer.dropEffect="move";});
 $("assets").addEventListener("drop",e=>{const target=e.target.closest("[data-editor-scene]");if(!target)return;e.preventDefault();const sourceId=e.dataTransfer.getData("text/plain"),source=$("assets").querySelector('[data-editor-scene="'+CSS.escape(sourceId)+'"]');if(!source||source===target)return;const rect=target.getBoundingClientRect(),after=e.clientY>rect.top+rect.height/2;target.parentNode.insertBefore(source,after?target.nextSibling:target);Array.from(target.parentNode.querySelectorAll("[data-editor-scene]")).forEach((node,index)=>{const input=node.querySelector("[data-scene-order]");if(input)input.value=index+1;});});
 $("assets").addEventListener("click",async e=>{
  const regen=e.target.closest("button[data-regenerate-asset]");
  if(regen){const item=assetsCache.find(x=>x.id===regen.dataset.regenerateAsset);if(item){if($("image-title"))$("image-title").value=item.title||"";if($("asset-type")&&item.asset_type)$("asset-type").value=item.asset_type;if($("image-aspect-ratio")&&item.metadata?.aspect_ratio)$("image-aspect-ratio").value=item.metadata.aspect_ratio;if($("image-prompt"))$("image-prompt").value=item.prompt||"";$("image-status").textContent="Loaded prompt into Image Generator. Edit and submit to regenerate.";$("image-form")?.scrollIntoView({behavior:"smooth"});}return;}
  const playScene=e.target.closest("button[data-play-scene]");
  if(playScene){const planAsset=assetsCache.find(x=>x.id===playScene.dataset.playScene),scene=planAsset?.metadata?.video_plan?.scenes?.find(x=>Number(x.scene_number)===Number(playScene.dataset.sceneNumber));const clip=assetsCache.find(x=>x.metadata?.parent_asset_id===playScene.dataset.playScene&&Number(x.metadata?.scene_number)===Number(playScene.dataset.sceneNumber)&&x.status==="approved"&&x.preview_url);if(!clip){$("video-status").textContent="This shot has no approved playable clip.";return;}timelinePreviewItems=[{scene_number:Number(playScene.dataset.sceneNumber),url:clip.preview_url,trim_start_seconds:scene?.trim_start_seconds||0,trim_end_seconds:scene?.trim_end_seconds||0}];timelinePreviewIndex=0;const playerBox=$("timeline-preview-"+playScene.dataset.playScene);playerBox.hidden=false;playTimelineItem(playerBox);return;}
  const previewTimeline=e.target.closest("button[data-preview-timeline]");
  if(previewTimeline){
   const planAsset=assetsCache.find(x=>x.id===previewTimeline.dataset.previewTimeline),root=previewTimeline.closest(".timeline-editor");
   if(!planAsset||!root)return;
   const plan=planAsset.metadata?.video_plan,scenes=plan?.scenes||[];
   const visible=Array.from(root.querySelectorAll("[data-scene-order]")).map(el=>({scene_number:Number(el.dataset.sceneOrder),position:Number(el.value)})).sort((a,b)=>a.position-b.position).map(x=>x.scene_number);
   const order=[...visible,...(Array.isArray(plan.timeline_order)?plan.timeline_order:scenes.map(x=>Number(x.scene_number))).filter(n=>!visible.includes(Number(n)))];
   timelinePreviewItems=order.map(n=>{const scene=scenes.find(x=>Number(x.scene_number)===Number(n));const clip=assetsCache.find(x=>x.metadata?.parent_asset_id===planAsset.id&&Number(x.metadata?.scene_number)===Number(n)&&x.status==="approved"&&x.preview_url);return scene&&clip?{scene_number:Number(n),url:clip.preview_url,trim_start_seconds:scene.trim_start_seconds||0,trim_end_seconds:scene.trim_end_seconds||0}:null;}).filter(Boolean);
   if(!timelinePreviewItems.length){$("video-status").textContent="No approved clips with playable preview URLs yet. Generate and approve scene clips first.";return;}
   timelinePreviewIndex=0;const playerBox=$("timeline-preview-"+planAsset.id);playerBox.hidden=false;playTimelineItem(playerBox);
   const player=playerBox.querySelector("video");
   const stop=playerBox.querySelector("[data-stop-timeline-preview]");stop.onclick=()=>{player.pause();player.removeAttribute("src");player.load();playerBox.hidden=true;timelinePreviewItems=[];timelinePreviewIndex=0;};
   const missing=scenes.length-timelinePreviewItems.length;$("video-status").textContent="Playing "+timelinePreviewItems.length+" approved shots in timeline order."+(missing>0?" "+missing+" shot(s) are not yet approved and were skipped.":"");return;
  }
  const saveEdits=e.target.closest("button[data-save-video-edits]");
  if(saveEdits){
   const planAsset=assetsCache.find(x=>x.id===saveEdits.dataset.saveVideoEdits);
   if(!planAsset){$("video-status").textContent="Refresh the asset list and try again.";return;}
   const root=saveEdits.closest(".asset-body");
   const sceneEdits=Array.from(root.querySelectorAll("[data-editor-scene]")).map(el=>({scene_number:Number(el.dataset.editorScene),voiceover:el.querySelector("[data-scene-voiceover]")?.value||"",subtitle_text:el.querySelector("[data-scene-subtitle]")?.value||"",trim_start_seconds:Number(el.querySelector("[data-trim-start]")?.value||0),trim_end_seconds:Number(el.querySelector("[data-trim-end]")?.value||0),fade_seconds:Number(el.querySelector("[data-fade]")?.value||0)}));
   const positions=Array.from(root.querySelectorAll("[data-scene-order]")).map(el=>({scene_number:Number(el.dataset.sceneOrder),position:Number(el.value)}));
   if(positions.some(x=>!Number.isInteger(x.position)||x.position<1||x.position>20)||new Set(positions.map(x=>x.position)).size!==positions.length){$("video-status").textContent="Use a unique timeline position from 1 to 20 for each visible shot.";return;}
   const visibleOrder=positions.sort((x,y)=>x.position-y.position).map(x=>x.scene_number);
   const plan=planAsset.metadata.video_plan;
   const existingOrder=Array.isArray(plan.timeline_order)?plan.timeline_order:plan.scenes.map(x=>Number(x.scene_number));
   const visibleSet=new Set(visibleOrder),timeline_order=[...visibleOrder,...existingOrder.filter(n=>!visibleSet.has(Number(n)))];
   const music_volume_percent=Number(root.querySelector("[data-music-volume]")?.value??12);
   const track_settings={voiceover_offset_seconds:Number(root.querySelector('[data-track-offset="voiceover"]')?.value??0),subtitle_offset_seconds:Number(root.querySelector('[data-track-offset="subtitles"]')?.value??0),music_offset_seconds:Number(root.querySelector('[data-track-offset="music"]')?.value??0)};
   saveEdits.disabled=true;$("video-status").textContent="Saving timeline edits…";
   try{const result=await request("POST",{client_id:current().id,action:"save_video_edits",asset_id:planAsset.id,scene_edits:sceneEdits,timeline_order,music_volume_percent,track_settings});$("video-status").textContent=result.message;await load();}
   catch(error){$("video-status").textContent=error.message;saveEdits.disabled=false;}return;
  }
  const review=e.target.closest("button[data-action]");
  if(review){review.disabled=true;try{await request("PATCH",{client_id:current().id,asset_id:review.dataset.id,status:review.dataset.action});await load()}catch(x){$("image-status").textContent=x.message}finally{review.disabled=false}return;}
  const startBatch=e.target.closest("button[data-start-video-batch]");
  const pauseBatch=e.target.closest("button[data-pause-video-batch]");
  const resumeBatch=e.target.closest("button[data-resume-video-batch]");
  const retryRender=e.target.closest("button[data-retry-render-job]");
  const renderVideo=e.target.closest("button[data-render-video]");
  const retryScene=e.target.closest("button[data-retry-scene]");
  const render=e.target.closest("button[data-render-scene]");
  const refresh=e.target.closest("button[data-refresh-job]");
  if(!startBatch&&!pauseBatch&&!resumeBatch&&!retryRender&&!renderVideo&&!retryScene&&!render&&!refresh)return;
  if((render||retryScene)&&!window.confirm((retryScene?"Retry this previously failed video shot?":"Generate this video shot?")+" Your connected video provider may charge credits. Only this one scene will be generated."))return;
  if(renderVideo&&!window.confirm((renderVideo.dataset.renderMode==="preview"?"Create a lower-resolution preview?":"Assemble the final MP4?")+" This may consume ElevenLabs TTS credits. Saved trim and fade edits will be applied."))return;
  const batchSize=startBatch?Number($( "assets").querySelector('[data-batch-size="'+startBatch.dataset.startVideoBatch+'"]')?.value||3):0;
  if(startBatch&&(!Number.isInteger(batchSize)||batchSize<1||batchSize>10)){ $("video-status").textContent="Batch size must be between 1 and 10.";return;}
  if(startBatch&&!window.confirm("Queue up to "+batchSize+" new 4/8-second video shots? This can consume ElevenLabs credits. AIVANTA will submit one clip every two minutes and stop at this cap."))return;
  const button=startBatch||pauseBatch||resumeBatch||retryRender||renderVideo||retryScene||render||refresh;button.disabled=true;$("video-status").textContent=startBatch?"Queueing capped video batch…":pauseBatch?"Pausing video batch…":resumeBatch?"Resuming video batch…":retryScene?"Retrying failed scene…":render?"Submitting one video scene…":renderVideo?"Queueing final MP4 assembly…":retryRender?"Retrying final MP4 assembly…":"Checking video provider status…";
  try{
   const c=current();
   const result=startBatch
    ?await request("POST",{client_id:c.id,action:"start_video_batch",asset_id:startBatch.dataset.startVideoBatch,max_clips:batchSize})
    :pauseBatch
     ?await request("POST",{client_id:c.id,action:"pause_video_batch",batch_id:pauseBatch.dataset.pauseVideoBatch})
     :resumeBatch
      ?await request("POST",{client_id:c.id,action:"resume_video_batch",batch_id:resumeBatch.dataset.resumeVideoBatch})
      :retryRender
       ?await request("POST",{client_id:c.id,action:"retry_video_render",job_id:retryRender.dataset.retryRenderJob})
       :retryScene
        ?await request("POST",{client_id:c.id,action:"generate_video_scene",asset_id:retryScene.dataset.retryScene,scene_number:Number(retryScene.dataset.sceneNumber),confirm_cost:true,retry_failed:true})
        :render
         ?await request("POST",{client_id:c.id,action:"generate_video_scene",asset_id:render.dataset.renderScene,scene_number:Number(render.dataset.sceneNumber),confirm_cost:true})
     :renderVideo
      ?await request("POST",{client_id:c.id,action:"create_video_render",asset_id:renderVideo.dataset.renderVideo,confirm_render:true,render_mode:renderVideo.dataset.renderMode||"final",music_asset_id:$("music-track")?.value||null})
      :await request("POST",{client_id:c.id,action:"refresh_video_scene",job_id:refresh.dataset.refreshJob});
   $("video-status").textContent=result.message||"Updated.";
   await load();
  }catch(x){$("video-status").textContent=x.message;button.disabled=false}
 });
 boot().catch(e=>{document.documentElement.classList.add("aivanta-auth-ready");$("login-msg").textContent=e.message;});
})();