const $=id=>document.getElementById(id);
const socialClient=window.supabase.createClient(window.AIVANTA_SUPABASE_URL,window.AIVANTA_SUPABASE_KEY);
const state={user:null,profile:null,view:'home',activeConversation:null,personalizedFeedEnabled:true,feed:'for-you',offset:0,loading:false,hasMore:true,commentPost:null,searchTimer:null,authMode:'signin',currentProfile:null,feedLoaded:false,feedLoadedFor:null,forYouCandidates:[],momentsLoaded:false,studioLoaded:false,exploreLoaded:false,followedIds:[],reelObserver:null,recommendationEvents:new Set(),feedObserver:null,mediaPreviewUrl:null,coverBlob:null,coverUrl:null};
function resetSocialSession(){
  feedRequestId++;
  state.view='home';state.feed='for-you';
  state.offset=0;state.loading=false;state.hasMore=true;
  state.feedLoaded=false;state.feedLoadedFor=null;state.forYouCandidates=[];
  state.followedIds=[];state.recommendationEvents=new Set();state.recommendationSignalsCache=null;
  state.momentsLoaded=false;state.studioLoaded=false;state.exploreLoaded=false;state.currentProfile=null;
  state.feedObserver?.disconnect();state.reelObserver?.disconnect();
  $('socialContent').hidden=true;$('profileView').hidden=true;$('momentsView').hidden=true;
  $('exploreView').hidden=true;$('savedView').hidden=true;$('notificationsView').hidden=true;$('studioView').hidden=true;
  $('feed').innerHTML='<div class="loading-card">Loading your feed…</div>';
  $('momentsFeed').innerHTML='';$('creatorGrid').innerHTML='';$('studioContent').innerHTML='';
  $('savedFeed').innerHTML='';$('notificationList').innerHTML='';$('profileView').innerHTML='';
  document.querySelectorAll('[data-feed]').forEach(button=>button.classList.toggle('active',button.dataset.feed==='for-you'));
  document.querySelectorAll('[data-view]').forEach(button=>{button.classList.toggle('active',button.dataset.view==='home');if(button.getAttribute('role')==='tab')button.setAttribute('aria-selected',String(button.dataset.view==='home'));});
}
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const initials=s=>String(s||'A').trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase();
const timeAgo=v=>{const n=Math.max(0,Date.now()-new Date(v).getTime())/1000;if(n<60)return 'just now';if(n<3600)return Math.floor(n/60)+'m';if(n<86400)return Math.floor(n/3600)+'h';if(n<604800)return Math.floor(n/86400)+'d';return new Date(v).toLocaleDateString()};
// The city is private, so it is never part of a normal profile read.
const PROFILE_FIELDS='user_id,username,display_name,bio,avatar_url,website_url,is_verified,discover_nearby,created_at,updated_at';
const profileUrl=u=>'/social.html?u='+encodeURIComponent(u);
const safeHttpUrl=value=>{try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)?url.href:''}catch{return ''}};
function message(id,text){$(id).textContent=text}
function setAuthMode(mode){state.authMode=mode;document.querySelectorAll('[data-auth-mode]').forEach(b=>b.classList.toggle('active',b.dataset.authMode===mode));$('displayNameWrap').hidden=mode!=='signup';$('authSubmit').textContent=mode==='signup'?'Create account':'Log in';message('authMessage','')}
document.querySelectorAll('[data-auth-mode]').forEach(b=>b.addEventListener('click',()=>setAuthMode(b.dataset.authMode)));
$('authForm').addEventListener('submit',async e=>{e.preventDefault();const email=$('authEmail').value.trim(),password=$('authPassword').value;const btn=$('authSubmit');btn.disabled=true;message('authMessage',state.authMode==='signup'?'Creating your account…':'Signing you in…');try{let result;if(state.authMode==='signup')result=await socialClient.auth.signUp({email,password,options:{emailRedirectTo:location.origin+location.pathname,data:{display_name:$('authName').value.trim()}}});else result=await socialClient.auth.signInWithPassword({email,password});if(result.error)throw result.error;if(state.authMode==='signup'&&!result.data.session){message('authMessage','Account created. Check your email to confirm it, then log in here.');return}state.user=result.data.user;resetSocialSession();await boot()}catch(error){message('authMessage',error.message||'Could not authenticate.')}finally{btn.disabled=false}});
if($('forgotPasswordBtn'))$('forgotPasswordBtn').addEventListener('click',async()=>{const email=$('authEmail').value.trim();if(!email){message('authMessage','Enter your email address first, then click Forgot password.');$('authEmail').focus();return;}message('authMessage','Sending password reset email…');try{const{error}=await socialClient.auth.resetPasswordForEmail(email,{redirectTo:location.origin+'/reset-password.html'});if(error)throw error;message('authMessage','Password reset link sent. Check your email inbox.');}catch(err){message('authMessage',err.message||'Could not send password reset email.');}});
window.__aivantaSocialReady=true;
$('accountButton').addEventListener('click',async()=>{if(state.user){if(confirm('Sign out of AIVANTA?'))await socialClient.auth.signOut()}else $('authEmail').focus()});
async function boot(){const{data:{session}}=await socialClient.auth.getSession();state.user=session?.user||null;$('authCard').hidden=!!state.user;$('socialContent').hidden=!state.user;document.querySelector('.right-rail').hidden=!state.user;const mobileNav=document.querySelector('.mobile-nav');if(mobileNav)mobileNav.hidden=!state.user;document.documentElement.classList.add('aivanta-auth-ready');if(!state.user){$('profileMini').innerHTML='';return}await ensureProfile();await loadCreatorPreferences();maybeShowOnboarding();$('accountButton').textContent=initials(state.profile.display_name);$('composerAvatar').textContent=initials(state.profile.display_name);renderMiniProfile();const startupTasks=await Promise.allSettled([loadStories(),loadFeed(),loadNotifications()]);
  startupTasks.forEach((task,index)=>{if(task.status==='rejected')console.error('AIVANTA startup task failed:',index,task.reason)});const params=new URLSearchParams(location.search),target=params.get('u'),postId=params.get('p');if(target)await openProfile(target);else if(postId){const{data:post}=await socialClient.from('social_posts').select('*').eq('id',postId).maybeSingle();if(post){const[hydrated]=await hydratePosts([post]);$('feed').innerHTML=postCard(hydrated,false);bindPostActions()}}}
// Wave 5.3 compatibility: accept a bare path, storage://aivanta-social/<path>, or an old
// full Storage URL (/object/public/, /object/sign/, /object/authenticated/). Never returns
// a public URL; the path is always exchanged for a signed URL. Mirrors
// netlify/functions/_shared/social-media-privacy.js (checked by scripts/test-wave5-3-social-media-privacy.js).
const socialMediaPathFromValue=value=>{
  if(typeof value!=='string')return null;
  let v=value.trim();
  if(!v)return null;
  const ref='storage://aivanta-social/';
  let path=null;
  if(v.startsWith(ref))path=v.slice(ref.length);
  else if(/^https?:\/\//i.test(v)){
    let url;try{url=new URL(v)}catch{return null}
    const m=url.pathname.match(/^\/storage\/v1\/object\/(?:public|sign|authenticated)\/aivanta-social\/(.+)$/);
    if(!m)return null;
    path=m[1];
  }else if(v.includes('://'))return null;
  else path=v.replace(/^\/+/,'');
  try{path=decodeURIComponent(path)}catch{return null}
  path=path.split('?')[0];
  if(!path||path.length>1024||path.includes('\\')||path.includes('\0'))return null;
  if(path.split('/').some(p=>p===''||p==='.'||p==='..'))return null;
  return path;
};
async function hydratePosts(posts){
  if(!posts.length)return [];
  const authorIds=[...new Set(posts.map(post=>post.author_id).filter(Boolean))];
  const {data:profiles,error}=authorIds.length
    ?await socialClient.from('social_profiles').select('user_id,username,display_name,is_verified').in('user_id',authorIds)
    :{data:[],error:null};
  if(error)throw error;
  const byId=new Map((profiles||[]).map(profile=>[profile.user_id,profile]));
  const signMedia=async path=>{
    if(!path)return null;
    const {data,error}=await socialClient.storage.from('aivanta-social').createSignedUrl(path,3600);
    return error?null:data?.signedUrl||null;
  };
  const thumbnailPathFromUrl=socialMediaPathFromValue;
  // Optional server signing (visibility checked server-side). Off unless explicitly enabled,
  // so the default stays the existing client-side signed URL flow.
  const serverSignedMedia=async(post,kind)=>{
    if(window.AIVANTA_SOCIAL_MEDIA_SERVER_SIGNING!==true||!post.id)return undefined;
    try{
      const{data:{session}}=await socialClient.auth.getSession();
      const headers={'Content-Type':'application/json'};
      if(session?.access_token)headers.Authorization='Bearer '+session.access_token;
      const response=await fetch('/.netlify/functions/social-media-url',{method:'POST',headers,body:JSON.stringify({post_id:post.id,kind})});
      if(!response.ok)return null;
      const result=await response.json();
      return typeof result?.url==='string'?result.url:null;
    }catch{return null}
  };
  const resolveMedia=async(post,kind,path)=>{
    if(!path)return null;
    const served=await serverSignedMedia(post,kind);
    if(typeof served==='string')return served;
    return signMedia(path);
  };
  return Promise.all(posts.map(async post=>{
    const mediaPath=socialMediaPathFromValue(post.media_path)||socialMediaPathFromValue(post.media_url);
    const [mediaUrl,thumbnailUrl]=await Promise.all([
      resolveMedia(post,'media',mediaPath),
      resolveMedia(post,'thumbnail',thumbnailPathFromUrl(post.media_thumbnail_url))
    ]);
    return {
      ...post,
      media_url:mediaPath?mediaUrl:null,
      media_thumbnail_url:thumbnailUrl,
      social_profiles:byId.get(post.author_id)||null
    };
  }));
}
async function ensureProfile(){let{data,error}=await socialClient.from('social_profiles').select(PROFILE_FIELDS).eq('user_id',state.user.id).maybeSingle();if(error)throw error;if(!data){const username='creator_'+crypto.randomUUID().replace(/-/g,'').slice(0,12);const created=await socialClient.from('social_profiles').insert({user_id:state.user.id,username,display_name:'AIVANTA Creator'}).select(PROFILE_FIELDS).single();if(created.error)throw created.error;data=created.data}state.profile={...data,...await loadMyCity()}}
// Who follows whom is visible only to those two people; everyone else sees the totals.
async function loadFollowCounts(userId){
  const{data,error}=await socialClient.rpc('aivanta_follow_counts',{p_user:userId});
  if(!error)return{followers:Number(data?.[0]?.followers||0),following:Number(data?.[0]?.following||0)};
  const count=column=>socialClient.from('social_follows').select('*',{count:'exact',head:true}).eq(column,userId);
  const[followers,following]=await Promise.all([count('following_id'),count('follower_id')]);
  if(followers.error||following.error)throw followers.error||following.error;
  return{followers:followers.count||0,following:following.count||0};
}
const actionError=error=>{const text=error?.code==='42501'?'You cannot interact with this person or post.':error?.message||'Something went wrong. Please try again.';return window.AIVANTA_I18N?.t(text)||text};
async function loadMyCity(){const{data,error}=await socialClient.rpc('aivanta_my_location_city');if(!error)return{location_city:data||null,cityLoaded:true};const own=await socialClient.from('social_profiles').select('location_city').eq('user_id',state.user.id).maybeSingle();return own.error?{location_city:null,cityLoaded:false}:{location_city:own.data?.location_city||null,cityLoaded:true}}

function maybeShowOnboarding(){
  if(!state.profile)return;
  const key='aivanta-onboarding-complete:'+state.user.id;
  if(!localStorage.getItem(key)&&(!state.profile.bio||state.profile.display_name==='AIVANTA Creator')){
    $('onboardingName').value=state.profile.display_name||'';
    $('onboardingUsername').value=state.profile.username||'';
    $('onboardingBio').value=state.profile.bio||'';
    $('onboardingDialog').showModal();
  }
}
$('skipOnboarding').addEventListener('click',()=>{
  localStorage.setItem('aivanta-onboarding-complete:'+state.user.id,'1');
  $('onboardingDialog').close();
});
$('onboardingForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const display_name=$('onboardingName').value.trim();
  const username=$('onboardingUsername').value.trim().toLowerCase();
  const bio=$('onboardingBio').value.trim();
  if(!display_name){message('onboardingMessage','Enter your name.');$('onboardingName').focus();return;}
  const btn=$('finishOnboarding');btn.disabled=true;message('onboardingMessage','Setting up your creator profile…');
  try{
    const{data,error}=await socialClient.from('social_profiles').update({display_name,username,bio}).eq('user_id',state.user.id).select(PROFILE_FIELDS).single();
    if(error)throw error;
    state.profile={...state.profile,...data};localStorage.setItem('aivanta-onboarding-complete:'+state.user.id,'1');
    $('onboardingDialog').close();$('accountButton').textContent=initials(data.display_name);$('composerAvatar').textContent=initials(data.display_name);renderMiniProfile();
    if(state.view==='profile')await openProfile(data.username);
  }catch(error){message('onboardingMessage',error.message||'Could not save your profile.');}
  finally{btn.disabled=false;}
});

function renderMiniProfile(){if(!state.profile)return;$('profileMini').innerHTML='<div class="mini-profile"><div class="post-avatar">'+esc(initials(state.profile.display_name))+'</div><div><strong>'+esc(state.profile.display_name)+'</strong><small>@'+esc(state.profile.username)+'</small></div></div><button class="text-button" data-view="profile">View your profile ↗</button>';bindViewButtons()}
function bindViewButtons(){document.querySelectorAll('[data-view]').forEach(b=>{if(b.dataset.bound)return;b.dataset.bound='1';b.addEventListener('click',()=>navigate(b.dataset.view))})}
function navigate(view){if(!state.user||!state.profile){if($('authGate'))$('authGate').hidden=false;if($('authEmail'))$('authEmail').focus();return;}state.view=view;document.querySelectorAll('[data-view]').forEach(b=>{b.classList.toggle('active',b.dataset.view===view);if(b.getAttribute('role')==='tab')b.setAttribute('aria-selected',String(b.dataset.view===view));});$('socialContent').hidden=view!=='home';$('profileView').hidden=view!=='profile';$('momentsView').hidden=view!=='reels';$('exploreView').hidden=view!=='explore';$('savedView').hidden=view!=='saved';$('notificationsView').hidden=view!=='notifications';$('studioView').hidden=view!=='studio';$('messagesView').hidden=view!=='messages';$('viewTitle').textContent=({home:'Signal',reels:'Moments',profile:'Your profile',explore:'Discover',saved:'Your library',notifications:'Notifications',studio:'Creator Studio',messages:'Messages'})[view]||'AIVANTA';if(view==='home'){state.feed=state.feed==='reels'?'for-you':state.feed;document.querySelectorAll('[data-feed]').forEach(b=>b.classList.toggle('active',b.dataset.feed===state.feed));if(!state.feedLoaded||state.feedLoadedFor!==state.feed)loadFeed(true)}if(view==='reels'&&!state.momentsLoaded)loadMoments();if(view==='profile'){const u=state.profile&&state.profile.username?state.profile.username:'';if($('profileView').dataset.username!==u)openProfile(u);}if(view==='explore'&&!state.exploreLoaded)loadCreators();if(view==='saved')loadSaved();if(view==='studio'&&!state.studioLoaded)loadStudio();if(view==='messages')loadConversations()}
bindViewButtons();
document.querySelectorAll('[data-feed]').forEach(b=>b.addEventListener('click',()=>{state.feed=b.dataset.feed;document.querySelectorAll('[data-feed]').forEach(x=>x.classList.toggle('active',x===b));state.view='home';loadFeed(true,true)}));
$('feedTabs').addEventListener('click',e=>{if(e.target.closest('[data-feed]'))state.view='home'});
document.addEventListener('click',event=>{const avatar=event.target.closest('.post-card .post-avatar[data-profile]');if(avatar?.dataset.profile)openProfile(avatar.dataset.profile)});
function openComposer(type){if(!state.user||!state.profile){if($('authGate'))$('authGate').hidden=false;message('authMessage','Please sign in to create a post.');if($('authEmail'))$('authEmail').focus();return;}$('postForm').reset();$('postType').value=type||'text';syncComposerFields();message('postMessage','');$('composerDialog').showModal()}
$('openComposer')?.addEventListener('click',()=>openComposer());$('composerAvatar').addEventListener('click',()=>navigate('profile'));$('composerPrompt').addEventListener('click',()=>openComposer());$('mobileCreate').addEventListener('click',()=>openComposer());$('quickPhoto').addEventListener('click',()=>openComposer('photo'));$('quickVideo').addEventListener('click',()=>openComposer('reel'));document.querySelectorAll('[data-close-dialog]').forEach(b=>b.addEventListener('click',()=>b.closest('dialog').close()));
$('postType').addEventListener('change',syncComposerFields);
function clearMediaStudio(){if(state.mediaPreviewUrl)URL.revokeObjectURL(state.mediaPreviewUrl);state.mediaPreviewUrl=null;state.coverBlob=null;state.coverUrl=null;$('mediaStudio').hidden=true;$('mediaImagePreview').hidden=true;$('mediaVideoPreview').hidden=true;$('mediaVideoPreview').removeAttribute('src');$('mediaImagePreview').src='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';$('mediaPreviewEmpty').hidden=false;$('coverTools').hidden=true;$('coverStatus').textContent='Move the slider to choose a frame.'}
function syncComposerFields(){const t=$('postType').value;$('mediaField').hidden=!['photo','reel','video'].includes(t);$('mediaStudio').hidden=true;$('postTitleWrap').hidden=!['article','video'].includes(t);$('sourceField').hidden=t!=='article';$('postMedia').accept=t==='photo'?'image/jpeg,image/png,image/webp,image/gif':'video/mp4,video/webm,video/quicktime';$('mediaHint').textContent=t==='photo'?'JPG, PNG, WebP or GIF · up to 100 MB.':t==='reel'?'MP4, WebM or MOV · vertical 9:16 recommended · up to 100 MB.':'MP4, WebM or MOV · up to 100 MB.'}
function formatBytes(bytes){if(!bytes)return '0 B';const units=['B','KB','MB','GB'];const i=Math.min(units.length-1,Math.floor(Math.log(bytes)/Math.log(1024)));return (bytes/Math.pow(1024,i)).toFixed(i?1:0)+' '+units[i]}
function updateVideoMeta(){const video=$('mediaVideoPreview');if(!video.videoWidth||!video.videoHeight)return;const w=video.videoWidth,h=video.videoHeight,ratio=w/h,orientation=ratio<.8?'Portrait':ratio>1.2?'Landscape':'Square';$('mediaFileMeta').textContent=w+' × '+h+' px · '+orientation+' · '+(Number.isFinite(video.duration)?Math.floor(video.duration/60)+':'+String(Math.floor(video.duration%60)).padStart(2,'0'):'Duration unavailable');$('mediaFormatHint').textContent=$('postType').value==='reel'&&ratio>=1?'For Reels, a portrait 9:16 video usually fills the screen best.':'Video preview is ready.';$('coverTools').hidden=false;$('coverFrame').max=String(Math.max(1,Math.floor(video.duration*100)));$('coverFrame').value='0'}
$('postMedia').addEventListener('change',()=>{clearMediaStudio();const file=$('postMedia').files[0];if(!file)return;state.mediaPreviewUrl=URL.createObjectURL(file);$('mediaStudio').hidden=false;$('mediaPreviewEmpty').hidden=true;$('mediaFileName').textContent=file.name;$('mediaFileMeta').textContent=formatBytes(file.size)+' · '+(file.type||'Unknown format');$('mediaFormatHint').textContent='';if(file.type.startsWith('image/')){$('mediaImagePreview').src=state.mediaPreviewUrl;$('mediaImagePreview').hidden=false;$('mediaFileMeta').textContent=formatBytes(file.size)+' · '+file.type;$('mediaFormatHint').textContent='Image preview ready.'}else if(file.type.startsWith('video/')){$('mediaVideoPreview').src=state.mediaPreviewUrl;$('mediaVideoPreview').hidden=false;$('mediaVideoPreview').onloadedmetadata=updateVideoMeta;$('mediaVideoPreview').load()}else{$('mediaStudio').hidden=true;message('postMessage','This file type is not supported.')}});
$('coverFrame').addEventListener('input',()=>{const video=$('mediaVideoPreview');if(video.duration)video.currentTime=Math.min(video.duration,Number($('coverFrame').value)/100)});
$('captureCover').addEventListener('click',()=>{const video=$('mediaVideoPreview');if(!video.videoWidth||!video.videoHeight){message('postMessage','Wait until the video preview is ready.');return}const canvas=document.createElement('canvas'),scale=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight));canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);canvas.toBlob(blob=>{if(!blob){$('coverStatus').textContent='Could not capture this frame on this device.';return}state.coverBlob=blob;$('coverStatus').textContent='Cover selected · '+formatBytes(blob.size)},'image/jpeg',.86)});
$('composerDialog').addEventListener('close',()=>{clearMediaStudio();$('postMedia').value=''});
$('postForm').addEventListener('submit',async e=>{
 e.preventDefault();if(!state.user)return;
 const type=$('postType').value,file=$('postMedia').files[0],body=$('postBody').value.trim(),title=$('postTitle').value.trim();
 if(!body&&!file&&!title){message('postMessage','Add text, a title or a media file first.');return}
 if(['photo','reel','video'].includes(type)&&!file){message('postMessage','Choose a media file to continue.');return}
 if(file&&file.size>100*1024*1024){message('postMessage','This file is over the 100 MB upload limit.');return}
 if(type==='photo'&&file&&!file.type.startsWith('image/')){message('postMessage','Photo posts need an image file.');return}
 if(['reel','video'].includes(type)&&file&&!file.type.startsWith('video/')){message('postMessage','Video posts need a video file.');return}
 const btn=$('publishPost');btn.disabled=true;message('postMessage','Preparing your post…');
 let mediaPath=null,coverPath=null;
 try{
  let mediaUrl=null,coverUrl=null;
  if(file){
   const ext=(file.name.split('.').pop()||'bin').toLowerCase().replace(/[^a-z0-9]/g,'')||'bin';
   mediaPath=state.user.id+'/'+crypto.randomUUID()+'.'+ext;$('uploadProgress').hidden=false;message('postMessage','Uploading media…');
   const{error:uploadError}=await socialClient.storage.from('aivanta-social').upload(mediaPath,file,{contentType:file.type,upsert:false,cacheControl:'31536000'});if(uploadError)throw uploadError;
   mediaUrl=null;
   if(state.coverBlob&&type==='reel'){
    coverPath=state.user.id+'/'+crypto.randomUUID()+'-cover.jpg';
    const{error:coverError}=await socialClient.storage.from('aivanta-social').upload(coverPath,state.coverBlob,{contentType:'image/jpeg',upsert:false,cacheControl:'31536000'});if(coverError)throw coverError;
    coverUrl='storage://aivanta-social/'+coverPath;
   }
  }
  message('postMessage','Publishing your post…');
  const postPayload={author_id:state.user.id,post_type:type,body,title:title||null,media_path:mediaPath,media_url:mediaUrl,media_mime:file?.type||null,media_size:file?.size||null,source_url:$('postSource').value.trim()||null,visibility:$('postVisibility').value,status:'published'};if(coverUrl)postPayload.media_thumbnail_url=coverUrl;
  const{error}=await socialClient.from('social_posts').insert(postPayload);if(error)throw error;
  $('composerDialog').close();await loadFeed(true,true);
 }catch(error){const cleanup=[mediaPath,coverPath].filter(Boolean);if(cleanup.length)await socialClient.storage.from('aivanta-social').remove(cleanup);message('postMessage',error.message||'Upload failed. Please try again.')}
 finally{btn.disabled=false;$('uploadProgress').hidden=true}
});
async function loadStories(){const{data,error}=await socialClient.from('social_profiles').select('user_id,username,display_name').order('created_at',{ascending:false}).limit(14);if(error)return;$('storiesStrip').innerHTML=(data||[]).map(p=>'<button class="story-bubble" data-profile="'+esc(p.username)+'"><span class="story-ring"><span>'+esc(initials(p.display_name))+'</span></span>'+esc(p.display_name.split(' ')[0])+'</button>').join('');$('storiesStrip').querySelectorAll('[data-profile]').forEach(b=>b.addEventListener('click',()=>openProfile(b.dataset.profile)))}

const recommendationEventWeight={impression:.1,view_3s:1,watch_25:1.5,watch_50:2,watch_95:3,like:4,comment:5,share:5,save:6,skip:-2,hide:-8};
async function recordRecommendationEvent(postId,eventType,watchMs=0){
  if(!state.user||!postId||!recommendationEventWeight.hasOwnProperty(eventType))return;
  const key=postId+':'+eventType;
  if(state.recommendationEvents.has(key))return;
  state.recommendationEvents.add(key);
  const{error}=await socialClient.from('social_recommendation_events').insert({user_id:state.user.id,post_id:postId,event_type:eventType,watch_ms:Math.max(0,Math.min(3600000,Math.round(watchMs||0)))});
  if(error){state.recommendationEvents.delete(key);console.warn('Recommendation event was not stored:',error.message)}else state.recommendationSignalsCache=null;
}
function observeFeedEngagement(){
  if(state.feedObserver)state.feedObserver.disconnect();
  if(!('IntersectionObserver'in window))return;
  state.feedObserver=new IntersectionObserver(entries=>{
    entries.forEach(entry=>{
      const card=entry.target,postId=card.dataset.post;
      if(!postId)return;
      if(entry.isIntersecting&&entry.intersectionRatio>=.55){
        recordRecommendationEvent(postId,'impression');
        if(!card.dataset.viewTimer&&!state.recommendationEvents.has(postId+':view_3s')){
          card.dataset.viewTimer='1';
          setTimeout(()=>{
            delete card.dataset.viewTimer;
            if(card.isConnected&&card.getBoundingClientRect().top<innerHeight&&card.getBoundingClientRect().bottom>0)recordRecommendationEvent(postId,'view_3s');
          },3000);
        }
        const video=card.querySelector('video');
        if(video&&!video.dataset.recommendationBound){
          video.dataset.recommendationBound='1';
          const milestones=[25,50,95];
          video.addEventListener('timeupdate',()=>{
            if(!video.duration||!Number.isFinite(video.duration))return;
            const pct=video.currentTime/video.duration*100;
            milestones.forEach(mark=>{if(pct>=mark)recordRecommendationEvent(postId,'watch_'+mark,video.currentTime*1000)});
          });
        }
      }else if(card.dataset.viewTimer){delete card.dataset.viewTimer;if(state.recommendationEvents.has(postId+':impression')&&!state.recommendationEvents.has(postId+':view_3s'))recordRecommendationEvent(postId,'skip')}
    });
  },{threshold:[.55,.8]});
  document.querySelectorAll('#feed .post-card').forEach(card=>state.feedObserver.observe(card));
}
async function buildRecommendationSignals(followedIds){
  if(state.recommendationSignalsCache)return state.recommendationSignalsCache;
  const signals={authors:new Map(),types:new Map(),seen:new Map()};
  const{data:events,error}=await socialClient.from('social_recommendation_events').select('post_id,event_type,watch_ms,created_at').eq('user_id',state.user.id).order('created_at',{ascending:false}).limit(500);
  if(error)throw error;
  const history=events||[];
  const postIds=[...new Set(history.map(e=>e.post_id).filter(Boolean))];
  let historyPosts=[];
  if(postIds.length){
    const{data,error:postsError}=await socialClient.from('social_posts').select('id,author_id,post_type').in('id',postIds);
    if(postsError)throw postsError;
    historyPosts=data||[];
  }
  const meta=new Map(historyPosts.map(p=>[p.id,p]));
  const now=Date.now();
  history.forEach(event=>{
    const post=meta.get(event.post_id);if(!post)return;
    const ageDays=Math.max(0,(now-new Date(event.created_at).getTime())/86400000);
    const decay=Math.exp(-ageDays/10);
    const weight=(recommendationEventWeight[event.event_type]??0)*decay;
    signals.authors.set(post.author_id,(signals.authors.get(post.author_id)||0)+weight);
    signals.types.set(post.post_type,(signals.types.get(post.post_type)||0)+weight);
    if(event.event_type==='impression'||event.event_type==='view_3s')signals.seen.set(post.id,(signals.seen.get(post.id)||0)+(event.event_type==='view_3s'?2:1)*decay);else if(event.event_type==='skip')signals.seen.set(post.id,(signals.seen.get(post.id)||0)+5*decay);
  });
  signals.followed=new Set(followedIds||[]);
  state.recommendationSignalsCache=signals;
  return signals;
}
function rankRecommendedPosts(posts,signals){
  const now=Date.now(),remaining=posts.map(post=>{
    const ageHours=Math.max(0,(now-new Date(post.published_at||post.created_at).getTime())/3600000);
    const popularity=Math.log1p(Number(post.like_count||0))*1.7+Math.log1p(Number(post.comment_count||0))*2.2+Math.log1p(Number(post.view_count||0))*.45;
    const creatorAffinity=Math.min(12,signals.authors.get(post.author_id)||0);
    const formatAffinity=Math.min(7,signals.types.get(post.post_type)||0);
    const seenPenalty=Math.min(5,signals.seen.get(post.id)||0);
    const followBoost=signals.followed.has(post.author_id)?5:0;
    const freshness=5*Math.exp(-ageHours/48);
    return {...post,_recommendationScore:followBoost+creatorAffinity+formatAffinity+popularity+freshness-seenPenalty};
  });
  const ranked=[];
  while(remaining.length){
    remaining.sort((a,b)=>b._recommendationScore-a._recommendationScore);
    const next=remaining.shift();ranked.push(next);
    // Small creator-diversity penalty: avoid a feed dominated by one account.
    remaining.forEach(item=>{if(item.author_id===next.author_id)item._recommendationScore-=2.5});
  }
  return ranked;
}

let feedRequestId=0;
async function loadFeed(reset=true,force=false){
  const feedKey=state.feed;
  if(reset&&!force&&state.feedLoaded&&state.feedLoadedFor===feedKey)return;
  if(!reset&&(state.loading||!state.hasMore))return;
  if(reset){
    feedRequestId++;
    state.offset=0;
    state.hasMore=true;
    if(feedKey==='for-you')state.forYouCandidates=[];
    $('feed').innerHTML='';
  }
  const requestId=feedRequestId;
  const hasVisiblePosts=!!$('feed').querySelector('.post-card');
  state.loading=true;
  if(!hasVisiblePosts&&!$('feed').querySelector('[data-feed-loading]')){
    $('feed').insertAdjacentHTML('beforeend','<div class="loading-card" data-feed-loading>Loading posts…</div>');
  }
  try{
    let posts=[];
    if(feedKey==='for-you'&&state.personalizedFeedEnabled&&!reset&&state.forYouCandidates.length){
      // Keep one ranked candidate snapshot while paging so new posts cannot shift pages.
      posts=state.forYouCandidates.slice(state.offset,state.offset+10);
    }else{
      let query=socialClient.from('social_posts').select('*').eq('status','published');
      let followedIds=state.followedIds;
      if(feedKey!=='latest'&&!followedIds.length){
        const {data:follows,error:fErr}=await socialClient.from('social_follows').select('following_id').eq('follower_id',state.user.id);
        if(fErr)throw fErr;followedIds=(follows||[]).map(x=>x.following_id);state.followedIds=followedIds;
      }
      if(feedKey==='following'){
        query=query.in('author_id',followedIds.length?followedIds:['00000000-0000-0000-0000-000000000000']);
        query=query.order('published_at',{ascending:false}).range(state.offset,state.offset+9);
      }else if(feedKey==='nearby'){
        const city=String(state.profile.location_city||'').trim();
        if(!city){$('feed').innerHTML='<div class="empty-card">Add your city in Edit profile and enable Nearby discovery to see creators around you.</div>';state.hasMore=false;return}
        const {data:locals,error:localError}=await socialClient.rpc('aivanta_nearby_creators');
        if(localError)throw localError;
        const ids=(locals||[]).map(x=>x?.user_id||x);
        query=query.in('author_id',ids.length?ids:['00000000-0000-0000-0000-000000000000']).order('published_at',{ascending:false}).range(state.offset,state.offset+9);
      }else if(feedKey==='for-you'){
        query=query.order('published_at',{ascending:false});
        if(state.personalizedFeedEnabled)query=query.limit(100);else query=query.range(state.offset,state.offset+9);
      }else{
        query=query.order('published_at',{ascending:false}).range(state.offset,state.offset+9);
      }
      if(feedKey==='reels')query=query.eq('post_type','reel');
      const {data,error}=await query;
      if(error)throw error;
      const fetched=await hydratePosts(data||[]);
      if(feedKey==='for-you'&&state.personalizedFeedEnabled){
        try{
          const signals=await buildRecommendationSignals(followedIds);
          state.forYouCandidates=rankRecommendedPosts(fetched,signals);
        }catch(recommendationError){
          console.warn('AIVANTA recommendation fallback:',recommendationError.message);
          state.forYouCandidates=fetched.map(p=>({...p,_recommendationScore:
            Math.log1p(Number(p.like_count||0))*2+
            Math.log1p(Number(p.comment_count||0))*2+
            Math.log1p(Number(p.view_count||0))*.5+
            Math.max(0,72-(Date.now()-new Date(p.published_at||p.created_at).getTime())/3600000)*.3
          })).sort((a,b)=>b._recommendationScore-a._recommendationScore);
        }
        posts=state.forYouCandidates.slice(state.offset,state.offset+10);
      }else{
        posts=fetched;
      }
    }
    const {data:likes,error:likesError}=posts.length
      ?await socialClient.from('social_likes').select('post_id').eq('user_id',state.user.id).in('post_id',posts.map(p=>p.id))
      :{data:[],error:null};
    if(likesError)throw likesError;
    if(requestId!==feedRequestId)return;
    const liked=new Set((likes||[]).map(x=>x.post_id));
    state.offset+=posts.length;
    state.hasMore=feedKey==='for-you'&&state.personalizedFeedEnabled?state.offset<state.forYouCandidates.length:posts.length===10;
    if(reset&&state.feedLoadedFor!==feedKey)$('feed').innerHTML='';
    if(!posts.length&&reset&&!hasVisiblePosts){
      $('feed').innerHTML='<div class="empty-card">No posts yet. Be the first to share something with the world.</div>';
    }else if(posts.length){
      if(reset)$('feed').innerHTML='';
      $('feed').insertAdjacentHTML('beforeend',posts.map(p=>postCard(p,liked.has(p.id))).join(''));
      bindPostActions();observeFeedEngagement();
    }
    state.feedLoaded=true;
    state.feedLoadedFor=feedKey;
  }catch(error){
    console.error('AIVANTA feed load failed:',error);
    if(requestId===feedRequestId&&!hasVisiblePosts)$('feed').insertAdjacentHTML('beforeend','<div class="empty-card">Posts could not load. Check your connection and try again.</div>');
  }finally{
    if(requestId===feedRequestId){$('feed').querySelector('[data-feed-loading]')?.remove();state.loading=false}
  }
}

let momentsRequestId=0;
async function loadMoments(){
  const requestId=++momentsRequestId;
  const root=$('momentsFeed');
  root.innerHTML='<div class="loading-card">Finding fresh Moments…</div>';
  try{
    const {data,error}=await socialClient.from('social_posts').select('*').eq('status','published').eq('post_type','reel').not('media_path','is',null).order('published_at',{ascending:false}).limit(30);
    if(error)throw error;
    const posts=await hydratePosts(data||[]);
    if(requestId!==momentsRequestId)return;
    if(!posts.length){root.innerHTML='<div class="empty-card">No Moments yet. Share the first short video with your circle.</div>';return}
    const {data:likes,error:likesError}=await socialClient.from('social_likes').select('post_id').eq('user_id',state.user.id).in('post_id',posts.map(p=>p.id));
    if(likesError)throw likesError;
    if(requestId!==momentsRequestId)return;
    const liked=new Set((likes||[]).map(x=>x.post_id));
    root.innerHTML=posts.map(p=>{
      const author=p.social_profiles||{};
      return '<article class="moment-card" data-post="'+p.id+'"><video class="reel-video" src="'+esc(p.media_url)+'" '+(p.media_thumbnail_url?'poster="'+esc(p.media_thumbnail_url)+'" ':'')+'muted playsinline webkit-playsinline preload="metadata" loop></video><button class="reel-play-toggle" data-player-action="toggle" aria-label="Play or pause">▶</button><div class="reel-gradient"></div><div class="reel-meta"><a href="'+profileUrl(author.username||'')+'">@'+esc(author.username||'creator')+'</a><p>'+esc(p.body||'')+'</p></div><div class="reel-side-actions"><button class="post-action '+(liked.has(p.id)?'active':'')+'" data-action="like" data-id="'+p.id+'">♥ <small>'+Number(p.like_count||0)+'</small></button><button class="post-action" data-action="comments" data-id="'+p.id+'">● <small>Comment</small></button><button class="post-action" data-action="share" data-id="'+p.id+'">↗ <small>Share</small></button></div><div class="reel-controls"><button data-player-action="mute">Sound on</button><input data-player-progress type="range" min="0" max="100" value="0" aria-label="Video progress"><button data-player-action="fullscreen">⛶</button></div></article>';
    }).join('');
    bindPostActions();bindReelPlayers();state.momentsLoaded=true;
  }catch(error){
    state.momentsLoaded=false;
    console.error('AIVANTA Moments load failed:',error);
    if(requestId===momentsRequestId)root.innerHTML='<div class="empty-card">Moments could not load. '+esc(error.message||'Check your connection and try again.')+' <button class="secondary-button" id="retryMoments">Try again</button></div>';
    $('retryMoments')?.addEventListener('click',loadMoments);
  }
}


function bindReelPlayers(){
  const cards=[...$('momentsFeed').querySelectorAll('.moment-card')];
  if(state.reelObserver)state.reelObserver.disconnect();
  if(!('IntersectionObserver'in window))return;
  state.reelObserver=new IntersectionObserver(entries=>{
    entries.forEach(entry=>{
      const video=entry.target.querySelector('video');
      if(!video)return;
      if(entry.isIntersecting&&entry.intersectionRatio>.72){
        const postId=entry.target.dataset.post;
        recordRecommendationEvent(postId,'impression');
        if(!entry.target.dataset.reelViewTimer&&!state.recommendationEvents.has(postId+':view_3s')){
          entry.target.dataset.reelViewTimer='1';
          setTimeout(()=>{delete entry.target.dataset.reelViewTimer;if(entry.target.isConnected&&entry.target.getBoundingClientRect().top<innerHeight&&entry.target.getBoundingClientRect().bottom>0)recordRecommendationEvent(postId,'view_3s')},3000);
        }
        cards.forEach(card=>{const other=card.querySelector('video');if(other&&other!==video)other.pause()});
        video.play().catch(()=>{});
      }else{delete entry.target.dataset.reelViewTimer;if(state.recommendationEvents.has(entry.target.dataset.post+':impression')&&!state.recommendationEvents.has(entry.target.dataset.post+':view_3s'))recordRecommendationEvent(entry.target.dataset.post,'skip');video.pause();}
    });
  },{threshold:[.25,.72,.9]});
  cards.forEach(card=>state.reelObserver.observe(card));
  $('momentsFeed').querySelectorAll('[data-player-action]').forEach(button=>{
    button.addEventListener('click',async()=>{
      const card=button.closest('.moment-card'),video=card.querySelector('video'),action=button.dataset.playerAction;
      if(action==='toggle'){if(video.paused)await video.play().catch(()=>{});else video.pause();button.textContent=video.paused?'▶':'Ⅱ'}
      if(action==='mute'){video.muted=!video.muted;button.textContent=video.muted?'Sound on':'Sound off'}
      if(action==='fullscreen'){if(card.requestFullscreen)await card.requestFullscreen();else if(video.webkitEnterFullscreen)video.webkitEnterFullscreen()}
    });
  });
  $('momentsFeed').querySelectorAll('[data-player-progress]').forEach(input=>{
    const video=input.closest('.moment-card').querySelector('video');
    video.addEventListener('timeupdate',()=>{if(!input.matches(':active')&&video.duration)input.value=String(video.currentTime/video.duration*100);if(video.duration){const pct=video.currentTime/video.duration*100,postId=input.closest('.moment-card').dataset.post;[25,50,95].forEach(mark=>{if(pct>=mark)recordRecommendationEvent(postId,'watch_'+mark,video.currentTime*1000)})}});
    input.addEventListener('input',()=>{if(video.duration)video.currentTime=video.duration*Number(input.value)/100});
  });
  cards.forEach(card=>{
    const video=card.querySelector('video'),toggle=card.querySelector('[data-player-action="toggle"]');
    video.addEventListener('play',()=>toggle.textContent='Ⅱ');video.addEventListener('pause',()=>toggle.textContent='▶');
    video.addEventListener('loadedmetadata',()=>{let size=card.querySelector('.reel-dimensions');if(!size){size=document.createElement('span');size.className='reel-dimensions';card.querySelector('.reel-controls').prepend(size)}size.textContent=Math.round(video.videoWidth)+' × '+Math.round(video.videoHeight)});
  });
}

function postCard(p,liked=false){const author=p.social_profiles||{},type=String(p.post_type||'post');let media='';if(p.media_url){if(p.media_mime?.startsWith('video/'))media='<video class="post-media '+(type==='video'?'long-video':'video')+'" src="'+esc(p.media_url)+'" '+(p.media_thumbnail_url?'poster="'+esc(p.media_thumbnail_url)+'" ':'')+'controls playsinline preload="none"></video>';else media='<img class="post-media" src="'+esc(p.media_url)+'" alt="" loading="lazy">'}const title=p.title?'<h3 class="post-title">'+esc(p.title)+'</h3>':'';const safeSource=safeHttpUrl(p.source_url);const source=safeSource?'<a class="post-source" href="'+esc(safeSource)+'" target="_blank" rel="noopener noreferrer" data-i18n-ui>Open source ↗</a>':'';return '<article class="post-card" data-post="'+p.id+'"><div class="post-head"><button class="post-avatar" data-profile="'+esc(author.username||'')+'">'+esc(initials(author.display_name))+'</button><div class="post-author"><strong><a href="'+profileUrl(author.username||'')+'">'+esc(author.display_name||'AIVANTA Creator')+'</a> '+(author.is_verified?'✦':'')+'</strong><span>@'+esc(author.username||'creator')+' · <time data-i18n-ui>'+timeAgo(p.published_at)+'</time></span></div><span class="post-more" data-i18n-ui>'+esc(type.toUpperCase())+'</span></div>'+title+(p.body?'<div class="post-copy">'+esc(p.body)+'</div>':'')+media+source+'<div class="post-actions"><button class="post-action '+(liked?'active':'')+'" data-action="like" data-id="'+p.id+'"><span>♥</span> '+(p.like_count||0)+'</button><button class="post-action" data-action="comments" data-id="'+p.id+'"><span>♡</span> '+(p.comment_count||0)+'</button><button class="post-action" data-action="share" data-id="'+p.id+'" data-i18n-ui><span>↗</span> Share</button><button class="post-action" data-action="bookmark" data-id="'+p.id+'"><span>▤</span></button>'+(p.author_id===state.user?.id?'<button class="post-action" data-action="delete-post" data-id="'+p.id+'" data-i18n-ui>Delete</button>':'<button class="post-action" data-action="report-post" data-id="'+p.id+'" data-i18n-ui>Report</button>')+'</div></article>'}
async function deleteOwnPost(id,button){
  if(!confirm('Delete this post? This cannot be undone.'))return;
  button.disabled=true;
  try{
    const own=()=>socialClient.from('social_posts');
    const {data:post,error:readError}=await own().select('media_path,media_url,media_thumbnail_url').eq('id',id).eq('author_id',state.user.id).maybeSingle();
    if(readError)throw readError;
    if(post){
      // Files go first: storage only lets the author see them while the post exists.
      const files=[...new Set([post.media_path,post.media_url,post.media_thumbnail_url].map(socialMediaPathFromValue).filter(path=>path&&path.startsWith(state.user.id+'/')))];
      if(files.length){
        const {error:mediaError}=await socialClient.storage.from('aivanta-social').remove(files);
        if(mediaError)throw mediaError;
      }
      const {error}=await own().delete().eq('id',id).eq('author_id',state.user.id);
      if(error)throw error;
    }
    state.forYouCandidates=state.forYouCandidates.filter(item=>item.id!==id);
    document.querySelectorAll('[data-post="'+CSS.escape(id)+'"]').forEach(card=>card.remove());
  }catch(error){button.disabled=false;alert(actionError(error))}
}
function bindPostActions(){document.querySelectorAll('[data-action]').forEach(b=>{if(b.dataset.bound)return;b.dataset.bound='1';b.addEventListener('click',async()=>{const id=b.dataset.id,action=b.dataset.action;if(action==='report-post'){const reason=prompt('Why are you reporting this post? (spam, harassment, misinformation, other)');if(!reason)return;try{const {data:{session}}=await socialClient.auth.getSession();const response=await fetch('/.netlify/functions/social-moderation',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+session.access_token},body:JSON.stringify({action:'report',target_type:'post',target_id:id,reason})});const result=await response.json();if(!response.ok)throw new Error(result.error||'Report failed.');b.textContent='Reported';b.disabled=true;}catch(error){alert(error.message)}}else if(action==='delete-post'){await deleteOwnPost(id,b)}else if(action==='like'){const exists=b.classList.contains('active');const result=exists?await socialClient.from('social_likes').delete().eq('post_id',id).eq('user_id',state.user.id):await socialClient.from('social_likes').insert({post_id:id,user_id:state.user.id});if(result.error){alert(actionError(result.error));return}b.classList.toggle('active',!exists);const n=Math.max(0,Number(b.textContent.match(/\d+/)?.[0]||0)+(exists?-1:1));b.innerHTML='<span>♥</span> '+n;if(!exists)recordRecommendationEvent(id,'like')}else if(action==='comments'){openComments(id)}else if(action==='share'){const url=location.origin+'/social.html?p='+id;await navigator.clipboard?.writeText(url);recordRecommendationEvent(id,'share');b.textContent='Link copied'}else if(action==='bookmark'){const{data}=await socialClient.from('social_bookmarks').select('post_id').eq('post_id',id).eq('user_id',state.user.id).maybeSingle();const r=data?await socialClient.from('social_bookmarks').delete().eq('post_id',id).eq('user_id',state.user.id):await socialClient.from('social_bookmarks').insert({post_id:id,user_id:state.user.id});if(r.error)alert(actionError(r.error));else{b.classList.toggle('active',!data);if(!data)recordRecommendationEvent(id,'save')}}})})}
let activeCommentPost=null;async function openComments(id){activeCommentPost=id;$('commentsDialog').showModal();$('commentsList').innerHTML='<div class="loading-card">Loading comments…</div>';const{data,error}=await socialClient.from('social_comments').select('*').eq('post_id',id).eq('status','published').order('created_at',{ascending:true}).limit(100);const comments=data||[];const ids=[...new Set(comments.map(c=>c.author_id))];const{data:authors}=ids.length?await socialClient.from('social_profiles').select('user_id,display_name').in('user_id',ids):{data:[]};const byId=new Map((authors||[]).map(a=>[a.user_id,a]));$('commentsList').innerHTML=error?'<div class="empty-card">Could not load comments.</div>':comments.map(c=>'<div class="comment-item"><div class="post-avatar">'+esc(initials(byId.get(c.author_id)?.display_name))+'</div><div class="comment-body"><small>'+esc(byId.get(c.author_id)?.display_name||'Creator')+' · '+timeAgo(c.created_at)+'</small>'+esc(c.body)+'</div></div>').join('')||'<div class="empty-card">No comments yet. Start the conversation.</div>'}
$('commentForm').addEventListener('submit',async e=>{e.preventDefault();const body=$('commentInput').value.trim();if(!body||!activeCommentPost)return;const{error}=await socialClient.from('social_comments').insert({post_id:activeCommentPost,author_id:state.user.id,body});if(error){alert(actionError(error));return}recordRecommendationEvent(activeCommentPost,'comment');$('commentInput').value='';await openComments(activeCommentPost);await loadFeed(true)});
async function openProfile(username){
  const root=$('profileView');
  if(!username){root.innerHTML='<div class="empty-card">Profile not found. Please try again.</div>';return}
  root.hidden=false;
  $('socialContent').hidden=true;
  $('studioView').hidden=true;
  $('momentsView').hidden=true;
  $('exploreView').hidden=true;
  $('savedView').hidden=true;
  $('notificationsView').hidden=true;
  $('messagesView').hidden=true;
  $('viewTitle').textContent='Profile';
  root.innerHTML='<div class="loading-card">Loading profile…</div>';
  state.view='profile';
  try{
    const {data:profile,error:profileError}=await socialClient.from('social_profiles').select(PROFILE_FIELDS).eq('username',username).maybeSingle();
    if(profileError)throw profileError;
    if(!profile)throw new Error('This profile could not be found or is not available.');
    state.currentProfile=profile;
    const [followCounts,postsResult]=await Promise.all([
      loadFollowCounts(profile.user_id),
      socialClient.from('social_posts').select('*',{count:'exact'}).eq('author_id',profile.user_id).eq('status','published').order('published_at',{ascending:false}).limit(30)
    ]);
    if(postsResult.error)throw postsResult.error;
    const posts=await hydratePosts(postsResult.data||[]);
    let isFollowing=false;
    if(profile.user_id!==state.user.id){
      const {data:followRow,error:followError}=await socialClient.from('social_follows').select('follower_id').eq('follower_id',state.user.id).eq('following_id',profile.user_id).maybeSingle();
      if(followError)throw followError;
      isFollowing=!!followRow;
    }
    const ownProfile=profile.user_id===state.user.id;
    root.innerHTML='<div class="profile-cover"></div><div class="profile-header"><div class="profile-large-avatar">'+esc(initials(profile.display_name))+'</div><div class="profile-name-row"><div><h2>'+esc(profile.display_name)+(profile.is_verified?' ✦':'')+'</h2><span class="post-time">@'+esc(profile.username)+'</span></div>'+(ownProfile?'<button class="secondary-button" id="editProfile">Edit profile</button>':'<div class="profile-actions"><button class="primary-button" id="followButton" '+(state.followBusy?'disabled':'')+'>'+(isFollowing?'Following':'Follow')+'</button><button class="secondary-button" id="messageCreator">Message</button></div>')+'</div><p class="profile-bio">'+esc(profile.bio||'Sharing stories on AIVANTA.')+'</p><div class="profile-stats"><span><strong>'+(postsResult.count||0)+'</strong> posts</span><span><strong>'+(followCounts.followers)+'</strong> followers</span><span><strong>'+(followCounts.following)+'</strong> following</span></div></div><div class="profile-posts feed-list">'+(posts.length?posts.map(post=>postCard(post,false)).join(''):'<div class="empty-card">No published posts yet.</div>')+'</div>';
    $('viewTitle').textContent=ownProfile?'Your profile':profile.display_name;
    document.querySelectorAll('[data-view]').forEach(button=>{button.classList.toggle('active',button.dataset.view==='profile');if(button.getAttribute('role')==='tab')button.setAttribute('aria-selected',String(button.dataset.view==='profile'));});
    if(ownProfile){
      $('editProfile').addEventListener('click',editProfile);
    }else{
      $('messageCreator').addEventListener('click',async()=>{try{const result=await messagingRequest('POST',{action:'start',user_id:profile.user_id});state.activeConversation=result.conversation_id;navigate('messages');}catch(error){alert(error.message);}});
      $('followButton').addEventListener('click',async()=>{
        const button=$('followButton');
        if(!button||button.disabled)return;
        button.disabled=true;
        const result=isFollowing
          ?await socialClient.from('social_follows').delete().eq('follower_id',state.user.id).eq('following_id',profile.user_id)
          :await socialClient.from('social_follows').insert({follower_id:state.user.id,following_id:profile.user_id});
        if(result.error){
          button.disabled=false;
          let errorBox=root.querySelector('.profile-action-error');
          if(!errorBox){errorBox=document.createElement('p');errorBox.className='form-message profile-action-error';button.closest('.profile-name-row').after(errorBox)}
          errorBox.textContent=actionError(result.error);
          return;
        }
        state.followedIds=[];state.recommendationSignalsCache=null;state.forYouCandidates=[];state.feedLoaded=false;
        await openProfile(username);
      });
    }
    bindPostActions();
  }catch(error){
    console.error('AIVANTA profile load failed:',error);
    root.innerHTML='<div class="empty-card"><strong>Profile could not load.</strong><p>'+esc(error.message||'Check your connection and try again.')+'</p><button class="secondary-button" id="retryProfile">Try again</button></div>';
    $('retryProfile')?.addEventListener('click',()=>openProfile(username));
  }
}

async function loadStudio(){
 if(!state.user)return;
 const root=$('studioContent');root.innerHTML='<div class="loading-card">Updating your creator analytics…</div>';
 const [{data:posts,error:pe},{count:followers,error:fe},{count:following,error:ge},{data:analytics,error:ae}]=await Promise.all([
  socialClient.from('social_posts').select('id,post_type,title,body,like_count,comment_count,visibility,status,published_at').eq('author_id',state.user.id).order('published_at',{ascending:false}).limit(100),
  socialClient.from('social_follows').select('*',{count:'exact',head:true}).eq('following_id',state.user.id),
  socialClient.from('social_follows').select('*',{count:'exact',head:true}).eq('follower_id',state.user.id),
  socialClient.rpc('get_creator_analytics',{p_days:30})
 ]);
 if(pe||fe||ge){root.innerHTML='<div class="empty-card">Creator stats could not load. Please refresh and try again.</div>';return}
 const all=posts||[],published=all.filter(p=>p.status==='published'),likes=published.reduce((n,p)=>n+Number(p.like_count||0),0),comments=published.reduce((n,p)=>n+Number(p.comment_count||0),0);
 const types=['text','photo','reel','video','article'].map(type=>({type,count:published.filter(p=>p.post_type===type).length})).filter(x=>x.count),maxType=Math.max(1,...types.map(x=>x.count));
 const recent=all.slice(0,10);
 const fmt=n=>Number(n||0).toLocaleString();
 const insights=analytics||{};
 const cards=[
  ['Published posts',published.length,'Your live content'],
  ['Impressions',insights.impressions,'Times content entered view'],
  ['Unique viewers',insights.reach,'Accounts with a meaningful view'],
  ['3-second views',insights.views_3s,'Meaningful video / post views'],
  ['95% completions',insights.watch_95,'Videos watched almost to the end'],
  ['Followers',followers||0,'People in your circle']
 ];
 const daily=Array.isArray(insights.daily)?insights.daily:[];
 const maxDaily=Math.max(1,...daily.map(x=>Number(x.views||0)));
 const top=Array.isArray(insights.top_posts)?insights.top_posts:[];
 const dailyMarkup=daily.length?'<div class="studio-chart" role="img" aria-label="Daily meaningful views over the last 30 days">'+daily.map(x=>'<div class="studio-chart-day" title="'+esc(x.day)+': '+fmt(x.views)+' views"><i style="height:'+Math.max(3,Math.round(Number(x.views||0)/maxDaily*100))+'%"></i><span>'+esc(String(x.day||'').slice(5))+'</span></div>').join('')+'</div>':'<p class="studio-empty">Daily analytics will appear after viewers interact with your posts.</p>';
 const topMarkup=top.length?'<div class="studio-top-posts">'+top.map(p=>'<article class="studio-top-post"><div><strong>'+esc(p.title||'Untitled post').slice(0,72)+'</strong><span>'+esc(p.post_type||'post')+' · '+fmt(p.reach)+' viewers</span></div><b>'+fmt(p.views_3s)+' views</b></article>').join('')+'</div>':'<p class="studio-empty">Your top-performing posts will appear here.</p>';
 root.innerHTML='<div class="studio-metrics studio-metrics-wide">'+cards.map(x=>'<article class="studio-metric"><span>'+x[0]+'</span><strong>'+fmt(x[1])+'</strong><small>'+x[2]+'</small></article>').join('')+'</div>'+
 '<div class="studio-panels"><section class="studio-panel"><div class="studio-panel-head"><div><span class="eyebrow">AUDIENCE ACTIVITY</span><h3>Meaningful views · 30 days</h3></div></div>'+dailyMarkup+'<p class="studio-note">A meaningful view is recorded after a post stays in view for 3 seconds. Unique viewers count distinct signed-in accounts.</p></section>'+
 '<section class="studio-panel"><div class="studio-panel-head"><div><span class="eyebrow">TOP CONTENT</span><h3>What is resonating</h3></div></div>'+topMarkup+'<div class="studio-network"><div><strong>'+fmt(followers)+'</strong><span>Followers</span></div><div><strong>'+fmt(following)+'</strong><span>Following</span></div><div><strong>'+fmt(published.length?Math.round((likes+comments)/published.length):0)+'</strong><span>Interactions / post</span></div></div></section></div>'+
 '<div class="studio-panels"><section class="studio-panel"><div class="studio-panel-head"><div><span class="eyebrow">CONTENT MIX</span><h3>What you publish</h3></div></div>'+(types.length?types.map(t=>'<div class="studio-type"><div><span>'+t.type+'</span><strong>'+t.count+'</strong></div><div class="studio-bar"><i style="width:'+Math.round(t.count/maxType*100)+'%"></i></div></div>').join(''):'<p class="studio-empty">Your content breakdown will appear after your first post.</p>')+'</section>'+
 '<section class="studio-panel"><div class="studio-panel-head"><div><span class="eyebrow">ENGAGEMENT</span><h3>Community response</h3></div></div><div class="studio-network"><div><strong>'+fmt(likes)+'</strong><span>Likes</span></div><div><strong>'+fmt(comments)+'</strong><span>Comments</span></div><div><strong>'+fmt(insights.watch_95)+'</strong><span>Near-completions</span></div></div><p class="studio-note">Analytics use first-party AIVANTA events. '+(ae?'Audience analytics need the Creator Analytics SQL migration. Apply the new migration in Supabase to enable views and reach.':'View counts are not estimates; only recorded events are included.')+'</p></section></div>'+
 '<section class="studio-panel studio-posts-panel"><div class="studio-panel-head"><div><span class="eyebrow">PUBLISHING HISTORY</span><h3>Your recent posts</h3></div><span class="studio-count">'+all.length+' loaded</span></div>'+(recent.length?'<div class="studio-post-list">'+recent.map(p=>'<article class="studio-post"><div class="studio-post-main"><strong>'+esc(p.title||p.body||'Untitled post').slice(0,100)+'</strong><span>'+esc(p.post_type)+' · '+esc(p.visibility)+' · '+(p.published_at?new Date(p.published_at).toLocaleDateString():'Draft')+'</span></div><div class="studio-post-stats"><span>♥ '+Number(p.like_count||0)+'</span><span>♡ '+Number(p.comment_count||0)+'</span></div><span class="studio-status '+(p.status==='published'?'is-live':'')+'">'+esc(p.status)+'</span></article>').join('')+'</div>':'<p class="studio-empty">You have not published anything yet. Share your first update to start building your creator presence.</p>')+'</section>';
}

async function loadCreatorPreferences(){
 const {data,error}=await socialClient.from('social_creator_preferences').select('personalized_feed_enabled').eq('user_id',state.user.id).maybeSingle();
 if(error&&error.code!=='PGRST116'){console.warn('Creator preferences unavailable:',error.message);return}
 state.personalizedFeedEnabled=data?.personalized_feed_enabled!==false;
 const toggle=$('personalizedFeedToggle');if(toggle)toggle.checked=state.personalizedFeedEnabled;
}
$('personalizedFeedToggle')?.addEventListener('change',async()=>{
 const toggle=$('personalizedFeedToggle');toggle.disabled=true;
 try{
  const {error}=await socialClient.from('social_creator_preferences').upsert({user_id:state.user.id,personalized_feed_enabled:toggle.checked},{onConflict:'user_id'});
  if(error)throw error;state.personalizedFeedEnabled=toggle.checked;state.feedLoaded=false;state.forYouCandidates=[];await loadFeed(true,true);
 }catch(error){toggle.checked=state.personalizedFeedEnabled;alert('Could not save recommendation preference: '+error.message)}
 finally{toggle.disabled=false;}
});
async function loadCreatorEarnings(){
 const root=$('creatorEarnings');if(!root)return;root.innerHTML='<p class="studio-empty">Loading ledger…</p>';
 try{
  const {data:{session}}=await socialClient.auth.getSession();
  const response=await fetch('/.netlify/functions/social-earnings',{headers:{Authorization:'Bearer '+session.access_token}});
  const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not load ledger.');
  const fmt=n=>Number(n||0).toLocaleString(undefined,{maximumFractionDigits:4});
  root.innerHTML=(result.balances||[]).map(b=>'<div class="studio-network"><div><strong>'+fmt(b.available)+' '+esc(b.currency)+'</strong><span>Available in ledger</span></div><div><strong>'+fmt(b.pending)+' '+esc(b.currency)+'</strong><span>Pending</span></div><div><strong>'+fmt(b.paid)+' '+esc(b.currency)+'</strong><span>Marked paid</span></div></div>').join('')||'<p class="studio-empty">No reward ledger entries yet. Verified revenue allocations will appear here when enabled.</p>';
  root.insertAdjacentHTML('beforeend','<p class="studio-note">'+esc(result.note||'Ledger information only.')+'</p>');
 }catch(error){root.innerHTML='<p class="studio-empty">'+esc(error.message)+'</p>';}
}

$('refreshStudio').addEventListener('click',loadStudio);

function editProfile(){
  $('profileDisplayName').value=state.profile.display_name||'';
  $('profileUsername').value=state.profile.username||'';
  $('profileBio').value=state.profile.bio||'';
  $('profileCity').value=state.profile.location_city||'';
  $('profileNearby').checked=!!state.profile.discover_nearby;
  message('profileMessage','');
  $('profileDialog').showModal();
}
$('profileForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const display_name=$('profileDisplayName').value.trim();
  const username=$('profileUsername').value.trim().toLowerCase();
  const bio=$('profileBio').value.trim();
  const location_city=$('profileCity').value.trim().replace(/\\s+/g,' ');
  const discover_nearby=$('profileNearby').checked;
  if(!display_name){message('profileMessage','Enter your name.');$('profileDisplayName').focus();return;}
  const btn=$('saveProfile');btn.disabled=true;message('profileMessage','Saving your profile…');
  try{
    const{data,error}=await socialClient.from('social_profiles').update({display_name,bio,username,discover_nearby,...(location_city||state.profile.cityLoaded?{location_city:location_city||null}:{})}).eq('user_id',state.user.id).select(PROFILE_FIELDS).single();
    if(error)throw error;
    state.profile={...state.profile,...data,...(location_city||state.profile.cityLoaded?{location_city:location_city||null,cityLoaded:true}:{})};$('profileDialog').close();renderMiniProfile();await openProfile(data.username);
  }catch(error){message('profileMessage',error.message||'Could not save your profile.');}
  finally{btn.disabled=false;}
});
async function loadCreators(){if(!state.user)return;const{data,error}=await socialClient.from('social_profiles').select(PROFILE_FIELDS).neq('user_id',state.user.id).order('created_at',{ascending:false}).limit(40);$('creatorGrid').innerHTML=error?'<div class="empty-card">Could not load creators.</div>':(data||[]).map(p=>'<article class="creator-card"><div class="creator-avatar">'+esc(initials(p.display_name))+'</div><strong>'+esc(p.display_name)+'</strong><small>@'+esc(p.username)+'</small><button class="text-button" data-profile="'+esc(p.username)+'" data-i18n-ui>View profile ↗</button></article>').join('')||'<div class="empty-card">No creators to show yet.</div>';$('creatorGrid').querySelectorAll('[data-profile]').forEach(b=>b.addEventListener('click',()=>openProfile(b.dataset.profile)))}
async function loadSaved(){if(!state.user)return;const{data,error}=await socialClient.from('social_bookmarks').select('post_id').eq('user_id',state.user.id).order('created_at',{ascending:false}).limit(40);const ids=(data||[]).map(x=>x.post_id);const{data:raw}=ids.length?await socialClient.from('social_posts').select('*').in('id',ids):{data:[]};const posts=await hydratePosts(raw||[]);const ordered=ids.map(id=>posts.find(p=>p.id===id)).filter(Boolean);$('savedFeed').innerHTML=error?'<div class="empty-card">Could not load saved posts.</div>':ordered.map(p=>postCard(p,false)).join('')||'<div class="empty-card">Your saved posts will appear here.</div>';bindPostActions()}
async function loadNotifications(){if(!state.user)return;const{data,error}=await socialClient.from('social_notifications').select('*').eq('recipient_id',state.user.id).order('created_at',{ascending:false}).limit(30);if(error)return;const rows=data||[];const ids=[...new Set(rows.map(n=>n.actor_id).filter(Boolean))];const{data:actors}=ids.length?await socialClient.from('social_profiles').select('user_id,display_name').in('user_id',ids):{data:[]};const byId=new Map((actors||[]).map(a=>[a.user_id,a]));const unread=rows.filter(n=>!n.is_read).length;if($('notificationDot'))$('notificationDot').hidden=!unread;$('notificationList').innerHTML=rows.map(n=>'<div class="notification-item '+(!n.is_read?'unread':'')+'">'+esc(byId.get(n.actor_id)?.display_name||'Someone')+' '+({like:'liked your post',comment:'commented on your post',reply:'replied to a comment',follow:'followed you'}[n.notification_type]||'interacted with you')+' · '+timeAgo(n.created_at)+'</div>').join('')||'<div class="empty-card">You are all caught up.</div>'}
$('notificationsButton').addEventListener('click',()=>navigate('notifications'));$('markNotificationsRead').addEventListener('click',async()=>{await socialClient.from('social_notifications').update({is_read:true}).eq('recipient_id',state.user.id);await loadNotifications()});
$('globalSearch').addEventListener('input',()=>{clearTimeout(state.searchTimer);state.searchTimer=setTimeout(()=>searchEverywhere($('globalSearch').value.trim()),300)});
const VIEW_IDS={home:'socialContent',profile:'profileView',reels:'momentsView',explore:'exploreView',saved:'savedView',notifications:'notificationsView',studio:'studioView',messages:'messagesView'};
function showSearchView(view,title){state.view=view;Object.entries(VIEW_IDS).forEach(([name,id])=>{$(id).hidden=name!==view});$('viewTitle').textContent=title;document.querySelectorAll('[data-view]').forEach(b=>{b.classList.toggle('active',b.dataset.view===view);if(b.getAttribute('role')==='tab')b.setAttribute('aria-selected',String(b.dataset.view===view));});}
async function searchEverywhere(q){const sequence=state.searchSequence=(state.searchSequence||0)+1;const stale=()=>sequence!==state.searchSequence;if(!state.user||!state.profile)return;const safeQ=q.replace(/[%,()]/g,' ').trim();if(!safeQ){if(state.searching){state.searching=false;navigate(state.view)}return}const[{data:names},{data:handles}]=await Promise.all([socialClient.from('social_profiles').select('username,display_name').ilike('display_name','%'+safeQ+'%').limit(10),socialClient.from('social_profiles').select('username,display_name').ilike('username','%'+safeQ+'%').limit(10)]);if(stale())return;state.searching=true;const people=[...(names||[]),...(handles||[])].filter((p,i,a)=>a.findIndex(x=>x.username===p.username)===i).slice(0,15);if(people.length){$('creatorGrid').innerHTML=people.map(p=>'<article class="creator-card"><div class="creator-avatar">'+esc(initials(p.display_name))+'</div><strong>'+esc(p.display_name)+'</strong><small>@'+esc(p.username)+'</small><button class="text-button" data-profile="'+esc(p.username)+'" data-i18n-ui>View profile ↗</button></article>').join('');state.exploreLoaded=false;showSearchView('explore','Discover');$('creatorGrid').querySelectorAll('[data-profile]').forEach(b=>b.addEventListener('click',()=>openProfile(b.dataset.profile)))}else{const{data:raw}=await socialClient.from('social_posts').select('*').eq('status','published').ilike('body','%'+safeQ+'%').limit(20);const posts=await hydratePosts(raw||[]);if(stale())return;$('feed').innerHTML=posts.map(p=>postCard(p,false)).join('')||'<div class="empty-card">No results found.</div>';state.feedLoaded=false;showSearchView('home','Signal');bindPostActions()}}

async function messagingRequest(method,payload){
 const {data:{session}}=await socialClient.auth.getSession();
 const response=await fetch('/.netlify/functions/social-messages',{method,headers:{'Content-Type':'application/json','Authorization':'Bearer '+session.access_token},body:payload?JSON.stringify(payload):undefined});
 const result=await response.json();if(!response.ok)throw new Error(result.error||'Messaging request failed.');return result;
}
function otherMember(conversation){return (conversation.members||[]).find(m=>m.user_id!==state.user.id)?.profile||{display_name:'AIVANTA Creator',username:'creator'};}
async function loadConversations(){
 if(!state.user)return;
 $('conversationList').innerHTML='<div class="loading-card">Loading conversations…</div>';
 try{const result=await messagingRequest('GET');const rows=result.conversations||[];
 $('conversationList').innerHTML=rows.map(c=>{const p=otherMember(c);return '<button class="conversation-item '+(state.activeConversation===c.id?'active':'')+'" data-conversation="'+c.id+'"><span class="post-avatar">'+esc(initials(p.display_name))+'</span><span><strong>'+esc(p.display_name)+'</strong><small>'+esc(c.last_message?.body||'Start a conversation')+'</small></span></button>'}).join('')||'<div class="conversation-empty">No conversations yet. Open a creator profile and start a conversation.</div>';
 $('conversationList').querySelectorAll('[data-conversation]').forEach(b=>b.addEventListener('click',()=>openConversation(b.dataset.conversation,rows.find(c=>c.id===b.dataset.conversation))));
 if(state.activeConversation){const active=rows.find(c=>c.id===state.activeConversation);if(active)await openConversation(active.id,active);}
 }catch(error){$('conversationList').innerHTML='<div class="conversation-empty">'+esc(error.message)+'</div>';}
}
async function openConversation(id,conversation){
 state.activeConversation=id;const p=otherMember(conversation||{});
 $('messageHeading').textContent=p.display_name+' · @'+p.username;
 $('messageInput').disabled=false;$('messageForm').querySelector('button').disabled=false;
 document.querySelectorAll('[data-conversation]').forEach(b=>b.classList.toggle('active',b.dataset.conversation===id));
 $('messageHistory').innerHTML='<div class="loading-card">Loading messages…</div>';
 try{const result=await messagingRequest('GET');const c=(result.conversations||[]).find(x=>x.id===id);const msgs=c?.messages||[];
 $('messageHistory').innerHTML=msgs.map(m=>'<div class="message-bubble '+(m.sender_id===state.user.id?'own':'')+'">'+esc(m.body)+'<time>'+timeAgo(m.created_at)+'</time></div>').join('')||'<div class="empty-card">Say hello and start the conversation.</div>';
 $('messageHistory').scrollTop=$('messageHistory').scrollHeight;
 await messagingRequest('PATCH',{action:'read',conversation_id:id});
 }catch(error){$('messageHistory').innerHTML='<div class="empty-card">'+esc(error.message)+'</div>';}
}
$('messageForm').addEventListener('submit',async e=>{e.preventDefault();const body=$('messageInput').value.trim();if(!body||!state.activeConversation)return;const button=$('messageForm').querySelector('button');button.disabled=true;try{await messagingRequest('POST',{action:'send',conversation_id:state.activeConversation,body});$('messageInput').value='';await loadConversations();}catch(error){alert(error.message);}finally{button.disabled=false;}});
$('refreshMessages').addEventListener('click',loadConversations);

let observer;if('IntersectionObserver'in window){observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)&&state.view==='home'&&state.hasMore&&!state.loading)loadFeed(false)},{rootMargin:'400px'});observer.observe($('feedSentinel'))}
socialClient.auth.onAuthStateChange((event)=>{if(event==='SIGNED_OUT'){state.user=null;state.profile=null;resetSocialSession();boot().catch(error=>console.error('AIVANTA sign-out refresh failed:',error))}});
$('quickMediaInput').addEventListener('change',()=>{const file=$('quickMediaInput').files[0];if(!file)return;openComposer(file.type.startsWith('image/')?'photo':'reel');const transfer=new DataTransfer();transfer.items.add(file);$('postMedia').files=transfer.files});
boot().catch(error=>{document.documentElement.classList.add('aivanta-auth-ready');console.error(error);$('authCard').hidden=false;message('authMessage','AIVANTA Social is not ready yet. Apply the social database migration and reload.')});
