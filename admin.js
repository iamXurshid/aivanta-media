const {createClient}=supabase;
const sb=createClient(window.AIVANTA_SUPABASE_URL,window.AIVANTA_SUPABASE_KEY);
const $=id=>document.getElementById(id);
let currentUser=null,articles=[],videos=[],youtubeUploads=[],articleVisible=20,videoVisible=20;
const ADMIN_PAGE_SIZE=20;
const newestFirst=(a,b)=>new Date(b.published_at||b.created_at||0)-new Date(a.published_at||a.created_at||0);
const newestVideoFirst=(a,b)=>new Date(b.rendered_at||b.created_at||0)-new Date(a.rendered_at||a.created_at||0);
const slugify=s=>String(s||'').toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
function msg(id,t){$(id).textContent=t}
function updateAdminMetrics(){const published=articles.filter(a=>a.status==='published').length,drafts=articles.filter(a=>a.status==='draft').length;$('metricArticles').textContent=articles.length.toLocaleString();$('metricPublished').textContent=published.toLocaleString();$('metricDrafts').textContent=drafts.toLocaleString();$('metricVideos').textContent=videos.length.toLocaleString()}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function safeVideoUrl(value){try{const u=new URL(value);return u.protocol==='https:'?u.href:''}catch{return ''}}
function videoDate(value){if(!value)return 'Date unavailable';const d=new Date(value);return Number.isNaN(d.getTime())?'Date unavailable':d.toLocaleString()}
async function api(path,options={}){const{data:{session}}=await sb.auth.getSession();if(!session?.access_token)throw new Error('Please sign in again.');const response=await fetch(path,{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token,...(options.headers||{})}});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.error||'Request failed');return payload}
function explainAdminError(error){const code=String(error?.code||''),message=String(error?.message||'');if(code==='42P01'||code==='PGRST205'||/admin_users.*(not exist|schema cache)|relation .*admin_users/i.test(message))return 'Administrator table is unavailable. Please contact the system owner.';if(/permission denied|row-level security|policy/i.test(message))return 'Administrator permission check failed. Your session has been preserved.';return 'Unable to verify administrator access: '+message}
async function check(){const{data:{session}}=await sb.auth.getSession();if(!session){currentUser=null;$('authbox').hidden=false;if($('accessDenied'))$('accessDenied').hidden=true;$('dash').hidden=true;document.documentElement.classList.add('aivanta-auth-ready');return}const{data:admin,error:adminError}=await sb.from('admin_users').select('user_id').eq('user_id',session.user.id).maybeSingle();if(adminError||!admin){document.documentElement.classList.add('aivanta-auth-ready');currentUser=null;$('authbox').hidden=true;$('dash').hidden=true;if($('accessDenied')){$('accessDenied').hidden=false;if($('accessDeniedMsg'))$('accessDeniedMsg').textContent=adminError?explainAdminError(adminError):'Your account is signed in, but does not have Newsroom administrator permissions. Your active session has been preserved.'}return}currentUser=session.user;await showDash()}
async function showDash(){$('authbox').hidden=true;if($('accessDenied'))$('accessDenied').hidden=true;$('dash').hidden=false;document.documentElement.classList.add('aivanta-auth-ready');navigateAdmin('overview');await Promise.all([loadList(),loadVideos(),loadYoutubeStatus()]);handleYoutubeReturn()}
async function loadYoutubeAnalytics(){
 const button=$('loadYoutubeAnalytics'),message=$('youtubeAnalyticsMessage'),metrics=$('youtubeAnalyticsMetrics'),daily=$('youtubeAnalyticsDaily');
 if(!button||!message||!metrics||!daily)return;
 button.disabled=true;button.textContent='Loading…';message.textContent='Fetching official channel analytics…';
 try{
  const data=await api('/.netlify/functions/youtube-analytics?days='+encodeURIComponent($('youtubeAnalyticsDays').value));
  const m=data.metrics||{},fmt=value=>Number(value||0).toLocaleString(),duration=Number(m.average_view_duration_seconds||0);
  const mm=Math.floor(duration/60),ss=String(duration%60).padStart(2,'0');
  const cards=[['Views',fmt(m.views)],['Watch time',fmt(m.estimated_hours_watched)+' hrs'],['Net subscribers',(m.net_subscribers>0?'+':'')+fmt(m.net_subscribers)],['Avg. view duration',mm+':'+ss]];
  metrics.innerHTML=cards.map(([label,value])=>'<div><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></div>').join('');
  const rows=data.by_day||[],max=Math.max(1,...rows.map(row=>Number(row.views||0)));
  daily.innerHTML=rows.length?rows.map(row=>'<article class="youtube-analytics-day"><small>'+esc(row.date)+'</small><b>'+esc(fmt(row.views))+' views</b><div class="analytics-track"><div class="analytics-fill" style="height:6px;width:'+Math.max(2,Math.round(Number(row.views||0)/max*100))+'%;background:#8b5cf6;border-radius:99px"></div></div></article>').join(''):'<p class="empty">No daily rows were returned for this period.</p>';
  message.textContent=(data.channel?.title||'YouTube channel')+' · '+data.start_date+' – '+data.end_date+' · official YouTube Analytics data';
 }catch(error){
  metrics.innerHTML='<div><small>Views</small><strong>—</strong></div><div><small>Watch time</small><strong>—</strong></div><div><small>Net subscribers</small><strong>—</strong></div><div><small>Avg. view duration</small><strong>—</strong></div>';
  daily.innerHTML='<p class="empty">'+esc(error.message)+'</p>';message.textContent=error.message;
 }finally{button.disabled=false;button.textContent='Refresh channel analytics'}
}
async function loadYoutubeStatus(){
 try{const data=await api('/.netlify/functions/youtube-oauth-status');$('youtubeConnectionStatus').textContent=data.connected?'Connected: '+(data.channel?.title||'YouTube channel')+' · video publishing permission may need reauthorization.':'Not connected yet.';$('youtubeOverviewStatus').textContent=data.connected?'Connected · '+(data.channel?.title||'YouTube channel'):'Not connected';$('connectYoutube').hidden=false;$('connectYoutube').textContent=data.connected?'Reauthorize YouTube ↗':'Connect YouTube ↗';$('disconnectYoutube').hidden=!data.connected}
 catch(error){$('youtubeConnectionStatus').textContent='Connection status unavailable: '+error.message;$('youtubeOverviewStatus').textContent='Connection status unavailable'}
}
function handleYoutubeReturn(){
 const params=new URLSearchParams(location.search),state=params.get('youtube');
 if(!state)return;
 const messages={connected:'YouTube connected successfully: '+(params.get('channel')||'channel')+'.',denied:'Google authorization was cancelled.',invalid_state:'The connection request expired or was invalid. Please try again.',error:'YouTube connection failed. Check Netlify function logs and OAuth settings.'};
 msg('youtubeConnectionStatus',messages[state]||'YouTube connection status: '+state);
 history.replaceState({},document.title,location.pathname);
}
$('connectYoutube').addEventListener('click',async()=>{
 $('connectYoutube').disabled=true;$('youtubeConnectionStatus').textContent='Opening Google authorization…';
 try{const data=await api('/.netlify/functions/youtube-oauth-start',{method:'POST',body:'{}'});if(!data.authorization_url)throw new Error('Google authorization URL was not returned.');location.assign(data.authorization_url)}
 catch(error){$('youtubeConnectionStatus').textContent='Could not connect: '+error.message;$('connectYoutube').disabled=false}
});
$('disconnectYoutube').addEventListener('click',async()=>{
 if(!confirm('Disconnect the AIVANTA YouTube channel?'))return;
 $('youtubeConnectionStatus').textContent='Disconnecting…';
 try{await api('/.netlify/functions/youtube-oauth-disconnect',{method:'POST',body:'{}'});await loadYoutubeStatus()}
 catch(error){$('youtubeConnectionStatus').textContent='Disconnect failed: '+error.message}
});
$('login').addEventListener('submit',async e=>{e.preventDefault();msg('authmsg','Signing in…');const{error}=await sb.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error)msg('authmsg',error.message);else await check()});
$('logout').onclick=async()=>{await sb.auth.signOut();check()};
async function loadList(){
 msg('status','Loading articles…');
 let all=[],from=0;
 // Supabase may enforce a 100-row API cap; fetch in 100-row pages.
 while(true){
  const{data,error}=await sb.from('articles').select('id,title,slug,category,status,published_at,created_at,excerpt').order('created_at',{ascending:false}).range(from,from+99);
  if(error){msg('status','Load error: '+error.message);return}
  all=all.concat(data||[]);if(!data||data.length<100)break;from+=100;
 }
 articles=all.sort(newestFirst);articleVisible=20;$('articleCount').textContent=articles.length;$('sidebarArticleCount').textContent=articles.length;updateAdminMetrics();msg('status',articles.length+' articles · complete database loaded');renderArticles();
}
function renderArticles(){
 const q=$('articleSearch').value.trim().toLowerCase(),status=$('articleStatus').value,category=$('articleCategory').value;
 const filtered=articles.filter(a=>(status==='all'||a.status===status)&&(category==='all'||a.category===category)&&(!q||[a.title,a.slug,a.excerpt].some(x=>String(x||'').toLowerCase().includes(q)))).sort(newestFirst);
 const rows=filtered.slice(0,articleVisible);
 $('list').innerHTML=(rows.map(a=>'<article class="admin-item"><div class="admin-item-main"><h3>'+esc(a.title)+'</h3><small>'+esc(a.category)+' · '+esc(a.status)+' · '+esc(a.slug)+'</small><small>'+esc(videoDate(a.published_at||a.created_at))+'</small></div><div class="admin-item-actions"><button data-edit="'+esc(a.id)+'">Edit</button><button data-del-article="'+esc(a.id)+'" class="danger">Delete</button></div></article>').join('')||'<div class="empty">No articles match these filters.</div>')+(filtered.length>rows.length?'<button type="button" id="articleLoadMore" class="load-more">Load 20 more</button>':'');
 $('list').querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>edit(b.dataset.edit));
 $('list').querySelectorAll('[data-del-article]').forEach(b=>b.onclick=()=>delArticle(b.dataset.delArticle));
 $('articleLoadMore')?.addEventListener('click',()=>{articleVisible+=ADMIN_PAGE_SIZE;renderArticles()});
 msg('status','Showing '+rows.length+' of '+filtered.length+' matching articles · '+articles.length+' total');
}
['articleSearch','articleStatus','articleCategory'].forEach(id=>$(id).addEventListener(id==='articleSearch'?'input':'change',()=>{articleVisible=20;renderArticles()}));
function clearForm(){$('articleId').value='';$('title').value='';$('slug').value='';$('excerpt').value='';$('category').value='AI';$('body').value='';$('sources').value='';$('state').value='draft';$('editorTitle').textContent='Create article';msg('editmsg','')}
$('new').onclick=()=>{clearForm();navigateAdmin('editor')};$('cancel').onclick=clearForm;
async function edit(id){const{data,error}=await sb.from('articles').select('*').eq('id',id).single();if(error){msg('editmsg',error.message);return}$('articleId').value=data.id;$('title').value=data.title;$('slug').value=data.slug;$('excerpt').value=data.excerpt||'';$('category').value=data.category||'AI';$('body').value=data.body||'';$('sources').value=(data.source_urls||[]).join(', ');$('state').value=data.status;$('editorTitle').textContent='Edit article';navigateAdmin('editor');$('title').focus({preventScroll:true})}
async function delArticle(id){const article=articles.find(a=>a.id===id);if(!confirm('Delete "'+(article?.title||'this article')+'" permanently? Its generated video and stored MP4 will also be deleted.'))return;msg('status','Deleting article and related media…');try{await api('/.netlify/functions/media-admin',{method:'POST',body:JSON.stringify({action:'delete_article',article_id:id})});if($('articleId').value===id)clearForm();await Promise.all([loadList(),loadVideos()]);msg('status','Article and related video deleted.')}catch(e){msg('status','Delete failed: '+e.message)}}
$('editor').addEventListener('submit',async e=>{e.preventDefault();msg('editmsg','Saving…');const title=$('title').value.trim();const payload={title,slug:slugify($('slug').value||title),excerpt:$('excerpt').value.trim(),category:$('category').value,body:$('body').value.trim(),source_urls:$('sources').value.split(',').map(x=>x.trim()).filter(Boolean),status:$('state').value,published_at:$('state').value==='published'?new Date().toISOString():null};const q=$('articleId').value?sb.from('articles').update(payload).eq('id',$('articleId').value):sb.from('articles').insert(payload);const{error}=await q;if(error){msg('editmsg','Save failed: '+error.message);return}msg('editmsg','Saved to database!');clearForm();await loadList()});
async function loadVideos(){
 const target=$('videoList');if(!target)return;msg('videoStatus','Loading video library…');
 try{const statusFilter=$('videoStatusFilter');if(statusFilter){statusFilter.value='rendered';statusFilter.disabled=true}const [payload,uploads]=await Promise.all([api('/.netlify/functions/videos'),api('/.netlify/functions/youtube-private-test-list')]);videos=(payload.videos||[]).filter(v=>v.status==='rendered').sort(newestVideoFirst);videoVisible=20;youtubeUploads=uploads.uploads||[];$('videoCount').textContent=videos.length;updateAdminMetrics();renderVideos();msg('videoStatus',videos.length+' video records loaded')}
 catch(error){msg('videoStatus','Video Library error: '+error.message);target.innerHTML='<div class="empty">Could not load videos.</div>'}
}
function renderVideos(){
 const q=$('videoSearch').value.trim().toLowerCase(),category=$('videoCategoryFilter').value;
 const filtered=videos.filter(v=>{const a=Array.isArray(v.articles)?v.articles[0]:v.articles;return v.status==='rendered'&&(category==='all'||a?.category===category)&&(!q||[a?.title,a?.slug].some(x=>String(x||'').toLowerCase().includes(q)))}).sort(newestVideoFirst);
 const rows=filtered.slice(0,videoVisible);
 const cards=rows.map(v=>{
  const article=Array.isArray(v.articles)?v.articles[0]:v.articles,url=safeVideoUrl(v.video_url),statusText='rendered',title=article?.title||'Article deleted or unavailable';
  const preview=url?'<video controls playsinline preload="metadata" src="'+esc(url)+'">Video playback is unsupported.</video>':'<div class="video-no-preview">'+(v.video_url_error?esc(v.video_url_error):'Preview not available')+'</div>';
  const download=url?'<a class="video-download" href="'+esc(url)+'" download target="_blank" rel="noopener">↓ Download MP4</a>':'';
  const pubs=(v.video_publications||[]).map(p=>'<span class="video-platform">'+esc(p.platform)+' · '+esc(p.status)+'</span>').join('');
  const testUpload=youtubeUploads.find(x=>x.video_job_id===v.id&&x.youtube_video_id&&x.status==='published');
  const privateTest=url&&!testUpload?'<button class="video-private-test" data-private-test="'+esc(v.id)+'" type="button">Publish PUBLIC on YouTube</button>':'';
  const publicRelease='';
  const publishedLink=testUpload?.status==='published'?'<a class="video-platform" href="https://www.youtube.com/shorts/'+esc(testUpload.youtube_video_id)+'" target="_blank" rel="noopener">YouTube · PUBLIC ↗</a>':'';
  return '<article class="video-card" data-video-card="'+esc(v.id)+'"><div class="video-preview">'+preview+'</div><div class="video-card-body"><div class="video-card-top"><span class="video-status video-rendered">rendered</span><span class="video-date">'+esc(videoDate(v.rendered_at||v.created_at))+'</span></div><h3>'+esc(title)+'</h3><p>'+esc(article?.category||'Article')+' · '+esc(v.attempts)+' attempt(s)</p>'+(v.error?'<p class="video-error">'+esc(v.error)+'</p>':'')+'<div class="video-card-footer">'+download+privateTest+publicRelease+publishedLink+'<button class="danger-button" data-del-video="'+esc(v.id)+'" type="button">Delete video</button></div><div class="video-platforms">'+pubs+'</div></div></article>';
 }).join('');
 $('videoList').innerHTML='<button type="button" id="deleteNonRenderedVideos" class="danger-button">Delete all non-rendered video records</button>'+(cards||'<div class="empty">No rendered videos match these filters.</div>')+(filtered.length>rows.length?'<button type="button" id="videoLoadMore" class="load-more">Load 20 more</button>':'');
 $('videoList').querySelectorAll('[data-del-video]').forEach(b=>b.onclick=()=>delVideo(b.dataset.delVideo));
 $('videoList').querySelectorAll('[data-private-test]').forEach(b=>b.onclick=()=>publishYoutubePublicDirect(b.dataset.privateTest,b));

 $('videoLoadMore')?.addEventListener('click',()=>{videoVisible+=ADMIN_PAGE_SIZE;renderVideos()});
 $('deleteNonRenderedVideos')?.addEventListener('click',deleteNonRenderedVideos);
 msg('videoStatus','Showing '+rows.length+' of '+filtered.length+' rendered videos');
}
async function deleteNonRenderedVideos(){
 if(!confirm('PERMANENT DELETE: barcha rendered bo‘lmagan video_jobs yozuvlari (queued, processing, failed va boshqalar) hamda ularga tegishli MP4 fayllari o‘chiriladi. Rendered videolar saqlanadi. Davom etasizmi?'))return;
 const button=$('deleteNonRenderedVideos');if(button){button.disabled=true;button.textContent='Deleting…'}
 msg('videoStatus','Deleting non-rendered video records and stored MP4 files…');
 try{
  const result=await api('/.netlify/functions/media-admin',{method:'POST',body:JSON.stringify({action:'delete_non_rendered_videos'})});
  await loadVideos();
  msg('videoStatus',(result.deleted_count||0)+' non-rendered video records deleted. Rendered videos kept.');
 }catch(error){if(button){button.disabled=false;button.textContent='Retry delete non-rendered records'}msg('videoStatus','Bulk delete failed: '+error.message)}
}
async function publishYoutubePublicDirect(id,button){
 const video=videos.find(v=>v.id===id),article=Array.isArray(video?.articles)?video.articles[0]:video?.articles;
 if(!video||video.status!=='rendered'||!safeVideoUrl(video.video_url)){msg('videoStatus','Only rendered videos with a valid MP4 URL can be published.');return}
 if(!confirm('Publish "'+(article?.title||'this video')+'" PUBLIC on YouTube now? Anyone may watch it.'))return;
 button.disabled=true;button.textContent='Publishing PUBLIC…';msg('videoStatus','Uploading directly as PUBLIC to YouTube…');
 try{
  const started=await api('/.netlify/functions/youtube-private-test-start',{method:'POST',body:JSON.stringify({video_job_id:id})});
  const uploadId=started.upload_id;if(!uploadId)throw new Error('Public upload task was not created.');
  let result=null;
  for(let attempt=0;attempt<90;attempt++){
   await new Promise(resolve=>setTimeout(resolve,4000));
   result=await api('/.netlify/functions/youtube-private-test-status?id='+encodeURIComponent(uploadId));
   if(result.status==='published'||result.status==='failed')break;
   msg('videoStatus','YouTube public upload: '+result.status+'…');
  }
  if(result?.status==='failed')throw new Error(result.error||'YouTube public upload failed.');
  if(result?.status!=='published'||!result.permalink)throw new Error('Upload is still processing. Refresh the video list and check later.');
  await loadVideos();
  msg('videoStatus','Published PUBLIC on YouTube: '+result.video_id);
  const link=document.createElement('a');link.href=result.permalink;link.target='_blank';link.rel='noopener';link.textContent='Open PUBLIC YouTube Short ↗';link.className='video-platform';button.insertAdjacentElement('afterend',link);
 }catch(error){button.disabled=false;button.textContent='Retry PUBLIC YouTube publish';msg('videoStatus','Public upload failed: '+error.message)}
}
async function publishYoutubePublic(uploadId,button){
 const upload=youtubeUploads.find(x=>x.id===uploadId);
 if(!upload||upload.status!=='uploaded'){msg('videoStatus','Only a completed private test upload can be published.');return}
 if(!confirm('FINAL CONFIRMATION: Publish this video PUBLIC on YouTube now? Anyone may watch it. This cannot be undone automatically.'))return;
 button.disabled=true;button.textContent='Publishing PUBLIC…';msg('videoStatus','Changing YouTube visibility to PUBLIC…');
 try{
  const result=await api('/.netlify/functions/youtube-private-test-publish',{method:'POST',body:JSON.stringify({upload_id:uploadId})});
  if(result.status!=='published'||!result.permalink)throw new Error('YouTube did not confirm public visibility.');
  await loadVideos();
  msg('videoStatus','Published PUBLIC on YouTube: '+result.video_id);
 }catch(error){button.disabled=false;button.textContent='Retry public release';msg('videoStatus','Public release failed: '+error.message)}
}
async function delVideo(id){if(!confirm('Delete this video and its MP4 file permanently? The article will remain.'))return;msg('videoStatus','Deleting video…');try{await api('/.netlify/functions/media-admin',{method:'POST',body:JSON.stringify({action:'delete_video',video_id:id})});await loadVideos();msg('videoStatus','Video and MP4 deleted.')}catch(e){msg('videoStatus','Delete failed: '+e.message)}}
['videoSearch','videoCategoryFilter'].forEach(id=>$(id).addEventListener(id==='videoSearch'?'input':'change',()=>{videoVisible=20;renderVideos()}));
$('refreshVideos')?.addEventListener('click',loadVideos);
document.querySelectorAll('[data-tab]').forEach(button=>button.addEventListener('click',()=>{const tab=button.dataset.tab;document.querySelectorAll('[data-tab]').forEach(b=>{const active=b===button;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active))});$('articlesPane').hidden=tab!=='articles';$('videosPane').hidden=tab!=='videos'}));
function navigateAdmin(section){
 const target=section==='videos'?'library':section;
 document.querySelectorAll('[data-admin-nav]').forEach(button=>button.classList.toggle('active',button.dataset.adminNav===section));
 document.querySelectorAll('[data-section]').forEach(panel=>{panel.hidden=panel.dataset.section!==target});
 if(section==='moderation')loadModeration();
 if(section==='ai-cost')loadAiCostManagement();
 if(section==='videos')document.querySelector('[data-tab="videos"]')?.click();
 else if(section==='library')document.querySelector('[data-tab="articles"]')?.click();
 const panel=document.querySelector('[data-section="'+target+'"]');
 if(panel)window.scrollTo({top:0,behavior:'smooth'});
}
document.querySelectorAll('[data-admin-nav]').forEach(button=>button.addEventListener('click',()=>navigateAdmin(button.dataset.adminNav)));
$('loadYoutubeAnalytics')?.addEventListener('click',loadYoutubeAnalytics);$('youtubeAnalyticsDays')?.addEventListener('change',loadYoutubeAnalytics);
$('refreshAdmin')?.addEventListener('click',async()=>{const button=$('refreshAdmin');button.disabled=true;button.textContent='Refreshing…';try{await Promise.all([loadList(),loadVideos(),loadYoutubeStatus()]);msg('status','Workspace refreshed successfully.')}finally{button.disabled=false;button.textContent='↻ Refresh data'}});
check().catch(error=>{document.documentElement.classList.add('aivanta-auth-ready');currentUser=null;$('authbox').hidden=false;$('dash').hidden=true;msg('authmsg',error.message||'Could not restore administrator session.')});

async function loadModeration(){
 const status=$('moderationStatus')?.value||'open';$('moderationList').innerHTML='<div class="empty">Loading reports…</div>';
 try{const data=await api('/.netlify/functions/social-moderation?status='+encodeURIComponent(status));const rows=data.reports||[];
 $('moderationList').innerHTML=rows.map(r=>'<article class="admin-item"><div class="admin-item-main"><h3>'+esc(r.target_type.toUpperCase())+' · '+esc(r.reason)+'</h3><small>Reporter: '+esc(r.reporter?.display_name||'Unknown')+' · '+esc(r.reporter?.username||'')+'</small><small>Target ID: '+esc(r.target_id)+' · '+esc(videoDate(r.created_at))+'</small>'+(r.details?'<p>'+esc(r.details)+'</p>':'')+'</div><div class="admin-item-actions">'+(r.status==='open'?'<button data-report-status="reviewing" data-report-id="'+esc(r.id)+'">Review</button>':'')+(r.status!=='actioned'?'<button data-report-status="actioned" data-report-id="'+esc(r.id)+'">Actioned</button>':'')+(r.status!=='dismissed'?'<button data-report-status="dismissed" data-report-id="'+esc(r.id)+'" class="danger">Dismiss</button>':'')+'</div></article>').join('')||'<div class="empty">No reports in this queue.</div>';
 $('moderationList').querySelectorAll('[data-report-status]').forEach(b=>b.addEventListener('click',async()=>{b.disabled=true;try{await api('/.netlify/functions/social-moderation',{method:'PATCH',body:JSON.stringify({report_id:b.dataset.reportId,status:b.dataset.reportStatus})});await loadModeration()}catch(e){msg('moderationMessage',e.message);b.disabled=false}}));
 }catch(error){$('moderationList').innerHTML='<div class="empty">'+esc(error.message)+'</div>';}
}
$('refreshModeration')?.addEventListener('click',loadModeration);$('moderationStatus')?.addEventListener('change',loadModeration);


let aiCostSnapshot = null;
const moneyUsd = value => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:4}).format(Number(value||0));
const effectiveFromValue = id => { const value=$(id)?.value; return value ? new Date(value).toISOString() : new Date().toISOString(); };
const rateWindowLabel = row => 'From '+new Date(row.effective_from||row.updated_at||Date.now()).toLocaleString()+' · '+(row.effective_until?'until '+new Date(row.effective_until).toLocaleString():'open-ended');
async function loadAiCostManagement(){
 const message=$('aiCostMessage'); if(!message)return;
 message.textContent='Loading secure AI cost controls…';
 ['aiCostBudgetList','aiCostRateList','aiCostVideoRateList','aiCostTtsRateList','aiCostRenderRateList','aiCostEventList'].forEach(id=>{if($(id))$(id).innerHTML='<div class="empty">Loading…</div>'});
 try{
  const data=await api('/.netlify/functions/ai-cost-management');
  aiCostSnapshot=data;
  const workspaces=data.workspaces||[],budgets=data.budgets||[],rates=data.rates||[],videoRates=data.video_rates||[],ttsRates=data.tts_rates||[],renderRates=data.render_rates||[],events=data.events||[],totals=data.totals||{};
  const workspaceById=Object.fromEntries(workspaces.map(w=>[w.id,w]));
  const budgetById=Object.fromEntries(budgets.map(b=>[b.workspace_id,b]));
  $('aiCostWorkspaceCount').textContent=workspaces.length.toLocaleString();
  $('aiCostBudgetCount').textContent=budgets.filter(b=>b.enabled).length.toLocaleString();
  $('aiCostCommitted').textContent=moneyUsd(Object.values(totals).reduce((sum,row)=>sum+Number(row.committed_usd||0),0));
  $('aiCostUncertain').textContent=Object.values(totals).reduce((sum,row)=>sum+Number(row.uncertain_count||0),0).toLocaleString();
  const select=$('aiCostWorkspace'),selected=select.value;
  select.innerHTML='<option value="">Select workspace</option>'+workspaces.map(w=>'<option value="'+esc(w.id)+'">'+esc(w.name||w.slug||w.id)+'</option>').join('');
  if(selected&&workspaces.some(w=>w.id===selected))select.value=selected;
  $('aiCostBudgetList').innerHTML=workspaces.map(w=>{
   const b=budgetById[w.id],t=totals[w.id]||{},spent=Number(t.committed_usd||0),limit=Number(b?.monthly_budget_usd||0),pct=limit?Math.min(100,spent/limit*100):0;
   return '<article class="ai-cost-row"><div><strong>'+esc(w.name||w.slug||w.id)+'</strong><small>'+esc(w.slug||w.id)+'</small></div><div class="ai-cost-row-meta"><b>'+(b?moneyUsd(limit):'Not configured')+'</b><small>'+(b?(b.enabled?'Enforced':'Disabled'):'No budget')+' · '+moneyUsd(spent)+' committed</small></div><div class="ai-cost-progress"><span style="width:'+pct.toFixed(1)+'%"></span></div><button type="button" class="admin-secondary-button" data-ai-budget="'+esc(w.id)+'">Edit</button></article>';
  }).join('')||'<div class="empty">No workspaces found.</div>';
  $('aiCostRateList').innerHTML=rates.map(r=>'<article class="ai-cost-row"><div><strong>'+esc(r.provider)+' · '+esc(r.model)+'</strong><small>Input '+moneyUsd(r.input_cost_per_1m_usd)+' / 1M · Output '+moneyUsd(r.output_cost_per_1m_usd)+' / 1M</small></div><div class="ai-cost-row-meta"><b>'+(r.enabled?'Enabled':'Disabled')+'</b><small>Max output '+Number(r.max_output_tokens).toLocaleString()+'</small><small>'+esc(rateWindowLabel(r))+'</small></div><button type="button" class="admin-secondary-button" data-ai-rate="'+esc(r.provider)+'" data-ai-model="'+esc(r.model)+'">Edit</button></article>').join('')||'<div class="empty">No provider model prices configured.</div>';
  $('aiCostVideoRateList').innerHTML=videoRates.map(r=>'<article class="ai-cost-row"><div><strong>ElevenLabs · '+esc(r.model)+'</strong><small>'+esc(r.resolution)+' · '+Number(r.duration_secs)+'s · audio '+(r.generate_audio?'on':'off')+'</small><small>'+moneyUsd(r.estimated_usd)+' estimate · '+esc(r.billing_basis||'')+'</small><small>'+esc(rateWindowLabel(r))+'</small></div><div class="ai-cost-row-meta"><b>'+(r.enabled?'Enabled':'Disabled')+'</b></div><button type="button" class="admin-secondary-button" data-ai-video-model="'+esc(r.model)+'" data-ai-video-resolution="'+esc(r.resolution)+'" data-ai-video-duration="'+esc(r.duration_secs)+'" data-ai-video-audio="'+String(Boolean(r.generate_audio))+'">Edit</button></article>').join('')||'<div class="empty">No verified ElevenLabs video rates configured.</div>';
  $('aiCostTtsRateList').innerHTML=ttsRates.map(r=>'<article class="ai-cost-row"><div><strong>ElevenLabs · '+esc(r.model)+'</strong><small>'+esc(r.output_format)+' · '+moneyUsd(r.usd_per_1000_characters)+' / 1,000 chars</small><small>'+esc(r.billing_basis||'')+'</small><small>'+esc(rateWindowLabel(r))+'</small></div><div class="ai-cost-row-meta"><b>'+(r.enabled?'Enabled':'Disabled')+'</b></div><button type="button" class="admin-secondary-button" data-ai-tts-model="'+esc(r.model)+'" data-ai-tts-format="'+esc(r.output_format)+'">Edit</button></article>').join('')||'<div class="empty">No verified ElevenLabs TTS rates configured.</div>';
  $('aiCostRenderRateList').innerHTML=renderRates.map(r=>'<article class="ai-cost-row"><div><strong>'+esc(r.runner_label)+' · '+esc(r.render_mode)+'</strong><small>'+moneyUsd(r.usd_per_runner_minute)+' / runner minute · '+Number(r.estimated_runner_minutes_per_output_minute).toFixed(2)+' runner min / output min</small><small>'+esc(r.billing_basis||'')+'</small><small>'+esc(rateWindowLabel(r))+'</small></div><div class="ai-cost-row-meta"><b>'+(r.enabled?'Enabled':'Disabled')+'</b></div><button type="button" class="admin-secondary-button" data-ai-render-runner="'+esc(r.runner_label)+'" data-ai-render-mode="'+esc(r.render_mode)+'">Edit</button></article>').join('')||'<div class="empty">No verified render runner rates configured.</div>';
  const openEvents=events.filter(e=>['uncertain','reserved'].includes(e.status));
  $('aiCostEventList').innerHTML=openEvents.map(e=>{
   const w=workspaceById[e.workspace_id];
   return '<article class="ai-cost-row ai-cost-event"><div><strong>'+esc(e.provider)+' · '+esc(e.model)+'</strong><small>'+esc(w?.name||e.workspace_id)+' · '+esc(e.reference_key)+'</small></div><div class="ai-cost-row-meta"><b>'+moneyUsd(e.reserved_usd)+'</b><small>'+esc(e.status.toUpperCase())+' · '+esc(e.error_code||'Awaiting outcome')+'</small><small>Rate version: '+esc(e.rate_catalog||'legacy')+' · '+esc(e.rate_version_id||'not recorded')+'</small></div><small>'+esc(new Date(e.updated_at||e.created_at).toLocaleString())+'</small>'+(e.status==='uncertain'?'<button type="button" class="admin-secondary-button" data-ai-reconcile="'+esc(e.workspace_id)+'" data-ai-reference="'+esc(e.reference_key)+'" data-ai-provider="'+esc(e.provider)+'">Reconcile verified usage</button>':'')+'</article>';
  }).join('')||'<div class="empty">No reserved or uncertain provider events this month.</div>';
  message.textContent='Loaded '+workspaces.length+' workspaces, '+rates.length+' model rates, '+videoRates.length+' video rates, '+ttsRates.length+' TTS rates, '+renderRates.length+' render rates and '+events.length+' current-month cost events.'+(data.events_truncated?' Showing the 1,000 newest events; totals include all current-period events.':'');
  $('aiCostBudgetList').querySelectorAll('[data-ai-budget]').forEach(button=>button.addEventListener('click',()=>{
   const w=button.dataset.aiBudget,b=budgetById[w];select.value=w;$('aiCostBudgetAmount').value=b?.monthly_budget_usd||'';$('aiCostBudgetEnabled').checked=b?.enabled!==false;
   $('aiCostBudgetForm').scrollIntoView({behavior:'smooth',block:'center'});
  }));
  $('aiCostEventList').querySelectorAll('[data-ai-reconcile]').forEach(button=>button.addEventListener('click',async()=>{
   if(!confirm('Only continue after checking this exact request in the provider usage/billing records. Enter the provider-reported actual usage; do not estimate it.'))return;
   const actual=window.prompt('Verified actual provider cost in USD (example: 0.00125):');if(actual===null)return;
   let inputTokens=0,outputTokens=0;
   if(button.dataset.aiProvider==='gemini'){
    const input=window.prompt('Provider-reported input tokens (integer):');if(input===null)return;
    const output=window.prompt('Provider-reported output tokens (integer, include billable thinking tokens):');if(output===null)return;
    inputTokens=Number(input);outputTokens=Number(output);
   }
   const actualUsd=Number(actual);
   if(!Number.isFinite(actualUsd)||actualUsd<0||!Number.isSafeInteger(inputTokens)||inputTokens<0||!Number.isSafeInteger(outputTokens)||outputTokens<0){
    message.textContent='Invalid reconciliation values. No changes were made.';return;
   }
   button.disabled=true;message.textContent='Reconciling provider-verified usage…';
   try{
    await api('/.netlify/functions/ai-cost-management',{method:'POST',body:JSON.stringify({
     action:'settle_event',workspace_id:button.dataset.aiReconcile,reference_key:button.dataset.aiReference,
     actual_usd:actualUsd,input_tokens:inputTokens,output_tokens:outputTokens
    })});
    message.textContent='Verified provider usage recorded and reservation settled.';await loadAiCostManagement();
   }catch(error){message.textContent='Reconciliation failed: '+error.message;button.disabled=false}
  }));
  $('aiCostRateList').querySelectorAll('[data-ai-rate]').forEach(button=>button.addEventListener('click',()=>{
   const r=rates.find(x=>x.provider===button.dataset.aiRate&&x.model===button.dataset.aiModel);if(!r)return;
   $('aiCostProvider').value=r.provider;$('aiCostModel').value=r.model;$('aiCostInputRate').value=r.input_cost_per_1m_usd;$('aiCostOutputRate').value=r.output_cost_per_1m_usd;$('aiCostMaxOutput').value=r.max_output_tokens;$('aiCostRateEnabled').checked=r.enabled;
   $('aiCostRateForm').scrollIntoView({behavior:'smooth',block:'center'});
  }));
  $('aiCostVideoRateList').querySelectorAll('[data-ai-video-model]').forEach(button=>button.addEventListener('click',()=>{
   const r=videoRates.find(x=>x.model===button.dataset.aiVideoModel&&x.resolution===button.dataset.aiVideoResolution&&String(x.duration_secs)===button.dataset.aiVideoDuration&&String(Boolean(x.generate_audio))===button.dataset.aiVideoAudio);if(!r)return;
   $('aiCostVideoModel').value=r.model;$('aiCostVideoResolution').value=r.resolution;$('aiCostVideoDuration').value=r.duration_secs;$('aiCostVideoAudio').checked=r.generate_audio;$('aiCostVideoRate').value=r.estimated_usd;$('aiCostVideoBasis').value=r.billing_basis||'';$('aiCostVideoSource').value=r.source_reference||'';$('aiCostVideoEnabled').checked=r.enabled;
   $('aiCostVideoRateForm').scrollIntoView({behavior:'smooth',block:'center'});
  }));
  $('aiCostTtsRateList').querySelectorAll('[data-ai-tts-model]').forEach(button=>button.addEventListener('click',()=>{
   const r=ttsRates.find(x=>x.model===button.dataset.aiTtsModel&&x.output_format===button.dataset.aiTtsFormat);if(!r)return;
   $('aiCostTtsModel').value=r.model;$('aiCostTtsFormat').value=r.output_format;$('aiCostTtsRate').value=r.usd_per_1000_characters;$('aiCostTtsBasis').value=r.billing_basis||'';$('aiCostTtsSource').value=r.source_reference||'';$('aiCostTtsEnabled').checked=r.enabled;
   $('aiCostTtsRateForm').scrollIntoView({behavior:'smooth',block:'center'});
  }));
  $('aiCostRenderRateList').querySelectorAll('[data-ai-render-runner]').forEach(button=>button.addEventListener('click',()=>{
   const r=renderRates.find(x=>x.runner_label===button.dataset.aiRenderRunner&&x.render_mode===button.dataset.aiRenderMode);if(!r)return;
   $('aiCostRenderRunner').value=r.runner_label;$('aiCostRenderMode').value=r.render_mode;$('aiCostRenderMinuteRate').value=r.usd_per_runner_minute;$('aiCostRenderFactor').value=r.estimated_runner_minutes_per_output_minute;$('aiCostRenderBasis').value=r.billing_basis||'';$('aiCostRenderSource').value=r.source_reference||'';$('aiCostRenderEnabled').checked=r.enabled;
   $('aiCostRenderRateForm').scrollIntoView({behavior:'smooth',block:'center'});
  }));
 }catch(error){
  message.textContent='Could not load AI cost controls: '+error.message;
  ['aiCostBudgetList','aiCostRateList','aiCostVideoRateList','aiCostTtsRateList','aiCostRenderRateList','aiCostEventList'].forEach(id=>{if($(id))$(id).innerHTML='<div class="empty">'+esc(error.message)+'</div>'});
 }
}
$('aiCostBudgetForm')?.addEventListener('submit',async event=>{
 event.preventDefault();const button=$('aiCostBudgetForm').querySelector('button[type="submit"]');button.disabled=true;
 try{
  await api('/.netlify/functions/ai-cost-management',{method:'POST',body:JSON.stringify({action:'save_budget',workspace_id:$('aiCostWorkspace').value,monthly_budget_usd:Number($('aiCostBudgetAmount').value),enabled:$('aiCostBudgetEnabled').checked})});
  $('aiCostMessage').textContent='Workspace budget saved.';await loadAiCostManagement();
 }catch(error){$('aiCostMessage').textContent='Budget save failed: '+error.message}
 finally{button.disabled=false}
});

$('aiCostVideoRateForm')?.addEventListener('submit',async event=>{
 event.preventDefault();const button=$('aiCostVideoRateForm').querySelector('button[type="submit"]');button.disabled=true;
 try{
  await api('/.netlify/functions/ai-cost-management',{method:'POST',body:JSON.stringify({
   action:'save_video_rate',model:$('aiCostVideoModel').value.trim(),resolution:$('aiCostVideoResolution').value,
   duration_secs:Number($('aiCostVideoDuration').value),generate_audio:$('aiCostVideoAudio').checked,
   estimated_usd:Number($('aiCostVideoRate').value),billing_basis:$('aiCostVideoBasis').value.trim(),
   source_reference:$('aiCostVideoSource').value.trim(),enabled:$('aiCostVideoEnabled').checked,effective_from:effectiveFromValue('aiCostVideoEffectiveFrom')
  })});
  $('aiCostMessage').textContent='Verified ElevenLabs video rate saved.';await loadAiCostManagement();
 }catch(error){$('aiCostMessage').textContent='Video rate save failed: '+error.message}
 finally{button.disabled=false}
});

$('aiCostTtsRateForm')?.addEventListener('submit',async event=>{
 event.preventDefault();const button=$('aiCostTtsRateForm').querySelector('button[type="submit"]');button.disabled=true;
 try{
  await api('/.netlify/functions/ai-cost-management',{method:'POST',body:JSON.stringify({
   action:'save_tts_rate',model:$('aiCostTtsModel').value.trim(),output_format:$('aiCostTtsFormat').value.trim(),
   usd_per_1000_characters:Number($('aiCostTtsRate').value),billing_basis:$('aiCostTtsBasis').value.trim(),
   source_reference:$('aiCostTtsSource').value.trim(),enabled:$('aiCostTtsEnabled').checked,effective_from:effectiveFromValue('aiCostTtsEffectiveFrom')
  })});
  $('aiCostMessage').textContent='Verified ElevenLabs TTS rate saved.';await loadAiCostManagement();
 }catch(error){$('aiCostMessage').textContent='TTS rate save failed: '+error.message}
 finally{button.disabled=false}
});
$('aiCostRenderRateForm')?.addEventListener('submit',async event=>{
 event.preventDefault();const button=$('aiCostRenderRateForm').querySelector('button[type="submit"]');button.disabled=true;
 try{
  await api('/.netlify/functions/ai-cost-management',{method:'POST',body:JSON.stringify({
   action:'save_render_rate',runner_label:$('aiCostRenderRunner').value.trim(),render_mode:$('aiCostRenderMode').value,
   usd_per_runner_minute:Number($('aiCostRenderMinuteRate').value),
   estimated_runner_minutes_per_output_minute:Number($('aiCostRenderFactor').value),
   billing_basis:$('aiCostRenderBasis').value.trim(),source_reference:$('aiCostRenderSource').value.trim(),
   enabled:$('aiCostRenderEnabled').checked,effective_from:effectiveFromValue('aiCostRenderEffectiveFrom')
  })});
  $('aiCostMessage').textContent='Verified final render runner rate saved.';await loadAiCostManagement();
 }catch(error){$('aiCostMessage').textContent='Render rate save failed: '+error.message}
 finally{button.disabled=false}
});

$('aiCostRateForm')?.addEventListener('submit',async event=>{
 event.preventDefault();const button=$('aiCostRateForm').querySelector('button[type="submit"]');button.disabled=true;
 try{
  await api('/.netlify/functions/ai-cost-management',{method:'POST',body:JSON.stringify({action:'save_rate',provider:$('aiCostProvider').value.trim(),model:$('aiCostModel').value.trim(),input_cost_per_1m_usd:Number($('aiCostInputRate').value),output_cost_per_1m_usd:Number($('aiCostOutputRate').value),max_output_tokens:Number($('aiCostMaxOutput').value),enabled:$('aiCostRateEnabled').checked,effective_from:effectiveFromValue('aiCostRateEffectiveFrom')})});
  $('aiCostMessage').textContent='Provider model pricing saved.';await loadAiCostManagement();
 }catch(error){$('aiCostMessage').textContent='Pricing save failed: '+error.message}
 finally{button.disabled=false}
});
$('refreshAiCosts')?.addEventListener('click',loadAiCostManagement);
