import { assertProductionSupabaseUrl } from "./production-supabase-origin.mjs";
import { findArticleImage, imageFromRssItem } from "./image-intelligence.mjs";
import { startAgentRun, finishAgentRun, recordArticleAsset } from "./agent-observability.mjs";
import { createArticleIdentityIndex, isDuplicateArticle, addArticleToIdentityIndex, articleSlug } from "./newsroom-dedupe.mjs";
// AIVANTA Newsroom AI: RSS scout -> Gemini multi-article editor -> Supabase publishing
const feeds=[
 ["Reuters Tech","https://news.google.com/rss/search?q=when:7d+site:reuters.com/technology&ceid=US:en&hl=en-US&gl=US","AI"],
 ["Reuters Business","https://news.google.com/rss/search?q=when:7d+site:reuters.com/business&ceid=US:en&hl=en-US&gl=US","Business"],
 ["BBC Business","https://feeds.bbci.co.uk/news/business/rss.xml","Business"],
 ["CNBC Finance","https://www.cnbc.com/id/10000664/device/rss/rss.html","Finance"],
 ["The Verge","https://www.theverge.com/rss/index.xml","AI"],
 ["TechCrunch","https://techcrunch.com/feed/","Business"],
 ["MIT News AI","https://news.mit.edu/rss/topic/artificial-intelligence2","AI"],
 ["OpenAI","https://openai.com/blog/rss.xml","AI"]
];
for(const k of ["GEMINI_API_KEY","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY"])if(!process.env[k]){console.error("Missing secret:",k);process.exit(1)}
const supabase=process.env.SUPABASE_URL.replace(/\/+$/, ""),key=process.env.SUPABASE_SERVICE_ROLE_KEY;
// Production-only: stop before any Supabase access if SUPABASE_URL is not the production project.
assertProductionSupabaseUrl("Newsroom");
const agentRun=await startAgentRun({agentKey:"newsroom-scout-writer",name:"Newsroom Scout & Writer",module:"newsroom",model:"gemini-3.8-flash",input:{workflow:"rss-scout-and-publish",feed_count:feeds.length,window_hours:24,categories:["AI","Business","Finance"]}});
if(agentRun?.disabled){console.log("Newsroom agent paused in Agent Manager; skipping this scheduled run.");process.exit(0)}
let publishedCount=0;
const cutoff=Date.now()-24*60*60*1000;
function decode(s){return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1").replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#39;/g,"'")}
function getTag(xml,tag){const m=xml.match(new RegExp("<"+tag+"[^>]*>([\\s\\S]*?)</"+tag+">","i"));return m?decode(m[1].replace(/<[^>]*>/g,"").trim()):""}
function parseFeed(xml,source,category){
 const items=xml.match(new RegExp("<(item|entry)[\\s\\S]*?</(item|entry)>","gi"))||[];
 return items.map(item=>{
  const link=(item.match(/<link[^>]*>([^<]+)<\/link>/i)||item.match(/<link[^>]+href=["']([^"']+)/i)||[])[1];
  const entry={source,title:getTag(item,"title"),link,date:["pubDate","published","updated","dc:date","date"].map(t=>getTag(item,t)).find(v=>v&&Number.isFinite(Date.parse(v)))||"",desc:getTag(item,"description")||getTag(item,"summary")||getTag(item,"content")};
  const image=imageFromRssItem(item,link);
  return {...entry,...(image?{image}:{}),category};
 }).filter(x=>x.title&&x.link&&Date.parse(x.date)>cutoff)
}
const collected=[];
for(const [name,url,category] of feeds){try{const r=await fetch(url,{headers:{"user-agent":"AIVANTA-NewsBot/0.1"},signal:AbortSignal.timeout(12000)});if(!r.ok){console.log("feed skipped",name,"HTTP",r.status);continue}const xml=await r.text(),parsed=parseFeed(xml,name,category);console.log("feed diagnostics",name,"HTTP",r.status,"items",(xml.match(new RegExp("<(item|entry)\\b","gi"))||[]).length,"recent",parsed.length);collected.push(...parsed)}catch(e){console.log("feed skipped",name,e.message)}}
console.log("recent feed items:",collected.length);if(!collected.length){await finishAgentRun(agentRun,{output:{feed_items:0,articles_published:0,note:"No recent RSS items found."}});process.exit(0)}
const existingArticles=[];
for(let offset=0;offset<100000;offset+=100){
 const known=await fetch(supabase+`/rest/v1/articles?select=slug,title,source_urls&order=created_at.desc&limit=100&offset=${offset}`,{headers:{apikey:key,Authorization:"Bearer "+key},signal:AbortSignal.timeout(20000)});
 if(!known.ok){console.error("DB read failed",known.status,await known.text());process.exit(1)}
 const page=await known.json();existingArticles.push(...page);
 if(page.length<100)break;
}
const candidateIndex=createArticleIdentityIndex(existingArticles);
const publishIndex=createArticleIdentityIndex(existingArticles);
const picked=[];
for(const n of collected){const candidate={title:n.title,slug:articleSlug(n.title,80),source_urls:[n.link]};if(!isDuplicateArticle(candidate,candidateIndex)){addArticleToIdentityIndex(candidate,candidateIndex);picked.push(n)}}
if(!picked.length){console.log("No unseen news candidates");await finishAgentRun(agentRun,{output:{feed_items:collected.length,unique_candidates:0,articles_published:0}});process.exit(0)}
const candidate=picked.slice(0,40);
const prompt="You are AIVANTA's global AI, Business and Finance news editor. Select and write UP TO 15 distinct, timely, genuinely newsworthy stories from the candidates. Cover all three desks when good candidates exist; do not force weak stories merely to fill a category. Prefer authoritative sources, material developments, clear business impact and financial relevance. Avoid duplicate angles, promotional fluff and speculative claims. The candidate feed category is a hint, not a fact; classify each story as exactly one of AI, Business, Finance, or Technology. Return ONLY valid JSON as an array (empty array if nothing is worth publishing). Each object fields: title (max 90 chars), slug (lowercase hyphenated), excerpt (1-2 concise sentences), body (Markdown, 180-260 words), category (AI, Business, Finance, Technology), source_urls (array containing exact candidate URLs used), image_url (use only an image URL explicitly present in candidate data; otherwise empty string). Strict factuality: use only information stated in the supplied headline and RSS description. Do not invent quotes, numbers, dates, product capabilities, launch status, financial results or context. If the RSS description lacks detail, write a shorter, cautious report and explicitly say the source has not provided further details. Attribute claims to the source. Do not claim independent verification. Candidates:\\n"+candidate.map(n=>JSON.stringify({source:n.source,feed_category:n.category,title:n.title,url:n.link,summary:n.desc.slice(0,1800),image:n.image||null})).join("\\n");
let ai=null;
const transientStatuses=new Set([408,429,500,502,503,504]);
const retryDelays=[1500,4000,8000];
for(const model of ["gemini-3.8-flash","gemini-3.5-flash-lite"]){
 const api="https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent?key="+encodeURIComponent(process.env.GEMINI_API_KEY);
 for(let attempt=0;attempt<=retryDelays.length;attempt++){
  try{
   ai=await fetch(api,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{responseMimeType:"application/json",temperature:0.35}}),signal:AbortSignal.timeout(30000)});
  }catch(e){
   console.error("Gemini",model,"attempt",attempt+1,"network/timeout error",e.message);
   if(attempt<retryDelays.length){await new Promise(resolve=>setTimeout(resolve,retryDelays[attempt]));continue}
   break;
  }
  if(ai.ok){console.log("Gemini model used:",model,"attempt",attempt+1);break}
  const err=await ai.text();
  console.error("Gemini",model,"attempt",attempt+1,"HTTP",ai.status,err.slice(0,900));
  if(ai.status===429&&/daily|per.day|quota exceeded|GenerateRequestsPerDay|limit: 20/i.test(err)){console.log("Gemini daily quota exhausted; skip publishing");await finishAgentRun(agentRun,{status:"failed",output:{feed_items:collected.length,reason:"Gemini daily quota exhausted"}});process.exit(0)}
  if(!transientStatuses.has(ai.status))process.exit(1);
  if(attempt<retryDelays.length)await new Promise(resolve=>setTimeout(resolve,retryDelays[attempt]));
 }
 if(ai?.ok)break;
}
if(!ai?.ok){console.error("All Gemini models failed after transient-error retries; no articles were published");process.exit(1)}
const raw=(await ai.json()).candidates?.[0]?.content?.parts?.[0]?.text;if(!raw){console.log("AI declined/no content");await finishAgentRun(agentRun,{output:{feed_items:collected.length,articles_published:0,note:"AI returned no content"}});process.exit(0)}
let articles;try{articles=JSON.parse(raw)}catch{console.error("Invalid JSON from Gemini",raw);process.exit(1)}
if(!Array.isArray(articles)){console.error("Gemini response must be an array");await finishAgentRun(agentRun,{status:"failed",output:{reason:"Gemini response was not an array"}});process.exit(1)}
const allowed=new Set(candidate.map(x=>x.link));let published=0;
for(const a of articles.slice(0,15)){
 if(!a.title||!a.body||!Array.isArray(a.source_urls)||!a.source_urls.length||!a.source_urls.every(u=>allowed.has(u))){console.error("Skip invalid/incomplete article");continue}
 a.slug=articleSlug(a.slug||a.title,100);
 if(isDuplicateArticle(a,publishIndex)){console.log("Duplicate article identity skip:",a.slug);continue}
 const check=await fetch(supabase+"/rest/v1/articles?slug=eq."+encodeURIComponent(a.slug)+"&select=id",{headers:{apikey:key,Authorization:"Bearer "+key}});
 if(!check.ok){console.error("Slug check failed",check.status);continue}if((await check.json()).length){console.log("Duplicate slug skip:",a.slug);continue}
 if(!a.image_url){const candidateImage=candidate.find(item=>a.source_urls.includes(item.link)&&item.image)?.image;if(candidateImage){const checked=await findArticleImage({...a,image_url:candidateImage.url,image_credit:candidateImage.credit,image_source_url:candidateImage.sourceUrl,image_rights_status:candidateImage.rightsStatus});if(checked){a.image_url=checked.url;a.image_credit=checked.credit;a.image_source_url=checked.sourceUrl;a.image_rights_status=checked.rightsStatus}}}
 if(!a.image_url){const image=await findArticleImage(a);if(image){a.image_url=image.url;a.image_credit=image.credit;a.image_source_url=image.sourceUrl;a.image_rights_status=image.rightsStatus;a.image_checked_at=new Date().toISOString()}}
 a.status="published";a.published_at=new Date().toISOString();
 const write=await fetch(supabase+"/rest/v1/articles",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"return=representation"},body:JSON.stringify(a)});
 if(!write.ok){console.error("Publish failed",write.status,await write.text());continue}
 published++;publishedCount++;addArticleToIdentityIndex(a,publishIndex);await recordArticleAsset(agentRun,a);console.log("Published:",a.title)
}
console.log("Articles published this run:",published);await finishAgentRun(agentRun,{output:{feed_items:collected.length,unique_candidates:picked.length,articles_published:publishedCount}});
