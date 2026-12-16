const PAGE_SIZE=10;
const articlesEl=document.querySelector('#articles'),countEl=document.querySelector('#story-count'),loadMoreButton=document.querySelector('#load-more'),loadStatus=document.querySelector('#load-status'),feedError=document.querySelector('#feed-error');
const searchEl=document.querySelector('#story-search'),fromEl=document.querySelector('#date-from'),toEl=document.querySelector('#date-to'),sortEl=document.querySelector('#story-sort');
const categoryButtons=[...document.querySelectorAll('[data-filter]')],heroTitle=document.querySelector('#hero-title'),heroLede=document.querySelector('#hero-lede'),heroLink=document.querySelector('#hero-link'),heroTag=document.querySelector('#hero-tag');
let stories=[],totalStories=0,offset=0,activeFilter='All',requestController=null,searchTimer=null,loading=false;
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function safeImage(value){try{const u=new URL(value||'');return ['http:','https:'].includes(u.protocol)?u.href:''}catch{return ''}}
function storyLink(s){return s.slug?'/article.html?slug='+encodeURIComponent(s.slug):'#latest'}
function dateLabel(v){if(!v)return '';const d=new Date(v);return Number.isNaN(d.getTime())?'':new Intl.DateTimeFormat(undefined,{year:'numeric',month:'short',day:'numeric'}).format(d)}
function params(){const p=new URLSearchParams({limit:String(PAGE_SIZE),offset:String(offset),sort:sortEl.value});if(activeFilter!=='All')p.set('category',activeFilter);if(searchEl.value.trim())p.set('q',searchEl.value.trim());if(fromEl.value)p.set('from',fromEl.value);if(toEl.value)p.set('to',toEl.value);return p}
function updateHero(){const s=stories[0];if(!s)return;heroTag.textContent='LATEST STORY · '+String(s.category||'AI').toUpperCase();heroTitle.textContent=s.title;heroLede.textContent=s.excerpt||'The latest intelligence, decoded.';heroLink.href=storyLink(s);heroLink.innerHTML='Read the story <span aria-hidden="true">↗</span>';const image=document.querySelector('#hero-image'),art=document.querySelector('#hero-art'),url=safeImage(s.image_url);if(image&&art){image.hidden=!url;if(url){image.src=url;image.alt='';art.classList.add('has-image')}else{image.removeAttribute('src');art.classList.remove('has-image')}}const caption=document.querySelector('#hero-image-caption');if(caption)caption.textContent=String(s.category||'AI').toUpperCase()+' · AIVANTA EDITORIAL'}
function render(){if(!stories.length){articlesEl.innerHTML='<div class="empty-state"><div><strong>No stories found.</strong><p>Try another keyword, category or date range.</p></div></div>';return}
articlesEl.innerHTML=stories.map(s=>{const category=escapeHTML(s.category||'AI'),title=escapeHTML(s.title),excerpt=escapeHTML(s.excerpt||''),date=escapeHTML(dateLabel(s.published_at)),image=safeImage(s.image_url);const art=image?'<div class="story-art"><img src="'+escapeHTML(image)+'" alt="" loading="lazy" decoding="async" width="640" height="360"></div>':'<div class="story-art" aria-hidden="true"><span class="story-art-fallback">✦</span></div>';return '<article class="story reveal">'+art+'<div class="story-content"><div class="story-meta">'+category.toUpperCase()+(date?' · '+date:'')+'</div><h3><a href="'+storyLink(s)+'">'+title+'</a></h3><p class="story-excerpt">'+excerpt+'</p><a class="story-read" href="'+storyLink(s)+'">Read story <span aria-hidden="true">↗</span></a></div></article>'}).join('');observeReveals()}
function observeReveals(){const items=articlesEl.querySelectorAll('.reveal:not(.is-visible)');if(!('IntersectionObserver' in window)){items.forEach(item=>item.classList.add('is-visible'));return}const observer=new IntersectionObserver(entries=>{entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add('is-visible');observer.unobserve(entry.target)}})},{threshold:.08,rootMargin:'0px 0px -24px 0px'});items.forEach(item=>observer.observe(item))}
function pagination(hasMore){countEl.textContent=totalStories.toLocaleString()+(totalStories===1?' story found':' stories found');loadMoreButton.hidden=!hasMore;loadMoreButton.disabled=loading;loadMoreButton.textContent=loading?'Loading…':'Load 10 more stories ↓';loadStatus.textContent=stories.length?'Showing '+stories.length.toLocaleString()+' of '+totalStories.toLocaleString()+' stories':''}
function setLoading(value,append){loading=value;articlesEl.setAttribute('aria-busy',String(value));if(value&&!append)articlesEl.innerHTML='<div class="loading-state"><span class="spinner" aria-hidden="true"></span><p>Loading stories…</p></div>';loadMoreButton.disabled=value;if(value)loadMoreButton.textContent='Loading…'}
async function loadStories({append=false}={}){if(loading&&append)return;if(requestController)requestController.abort();loading=false;const controller=new AbortController();requestController=controller;setLoading(true,append);feedError.hidden=true;if(!append){offset=0;stories=[];totalStories=0}
try{const response=await fetch('/.netlify/functions/articles?'+params().toString(),{headers:{Accept:'application/json'},signal:controller.signal});if(!response.ok)throw new Error('News service returned HTTP '+response.status);const data=await response.json();if(!data||!Array.isArray(data.items))throw new Error('Unexpected news response');stories=append?stories.concat(data.items):data.items;offset=stories.length;totalStories=Number(data.total??stories.length);render();if(!append)updateHero();pagination(Boolean(data.hasMore))}
catch(error){if(error.name==='AbortError')return;feedError.hidden=false;feedError.textContent='The news feed is temporarily unavailable. Please try again.';if(!append){articlesEl.innerHTML='<div class="empty-state"><div><strong>We could not load the news.</strong><p>Check your connection and try again.</p><button type="button" class="load-more" id="retry-news">Try again</button></div></div>';document.querySelector('#retry-news')?.addEventListener('click',()=>loadStories())}countEl.textContent='News feed unavailable';loadStatus.textContent='';loadMoreButton.hidden=true;console.error('AIVANTA feed error:',error)}
finally{if(requestController===controller){loading=false;articlesEl.setAttribute('aria-busy','false');loadMoreButton.disabled=false;if(!loadMoreButton.hidden)loadMoreButton.textContent='Load 10 more stories ↓'}}}
function reset(){loadStories()}
categoryButtons.forEach(button=>button.addEventListener('click',()=>{activeFilter=button.dataset.filter;categoryButtons.forEach(item=>{const on=item===button;item.classList.toggle('active',on);item.setAttribute('aria-pressed',String(on))});reset()}));
document.querySelectorAll('[data-nav-filter]').forEach(link=>link.addEventListener('click',()=>{const b=categoryButtons.find(x=>x.dataset.filter===link.dataset.navFilter);if(b)b.click()}));
searchEl.addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(reset,300)});
[fromEl,toEl,sortEl].forEach(el=>el.addEventListener('change',reset));
document.querySelector('#clear-filters').addEventListener('click',()=>{searchEl.value='';fromEl.value='';toEl.value='';sortEl.value='newest';activeFilter='All';categoryButtons.forEach(b=>{const on=b.dataset.filter==='All';b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on))});reset()});
loadMoreButton.addEventListener('click',()=>loadStories({append:true}));
document.querySelector('#signup').addEventListener('submit',e=>{e.preventDefault();document.querySelector('#formmsg').textContent='Newsletter signup is not connected yet.'});
document.querySelector('#news-submit-form').addEventListener('submit',e=>{e.preventDefault();document.querySelector('#tip-form-message').textContent='News tip submission is not connected yet.'});
loadStories();

// Graceful recovery when an article image URL is missing or no longer reachable.
articlesEl.addEventListener('error', event => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;
  const art = image.closest('.story-art');
  if (!art) return;
  art.innerHTML = '<span class="story-art-fallback" aria-hidden="true">✦</span>';
  art.setAttribute('aria-label', 'AIVANTA editorial artwork');
}, true);

const heroImage = document.querySelector('#hero-image');
heroImage?.addEventListener('error', () => {
  heroImage.hidden = true;
  heroImage.removeAttribute('src');
  document.querySelector('#hero-art')?.classList.remove('has-image');
});

