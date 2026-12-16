// Public, read-only, paginated article API. Never expose the Supabase service-role key.
exports.handler=async function handler(event){
 const headers={"Content-Type":"application/json; charset=utf-8","Cache-Control":"public, max-age=30, s-maxage=60, stale-while-revalidate=300","X-Content-Type-Options":"nosniff","Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"Content-Type"};
 if(event.httpMethod==="OPTIONS")return{statusCode:204,headers,body:""};
 if(event.httpMethod!=="GET")return{statusCode:405,headers:{...headers,Allow:"GET, OPTIONS"},body:JSON.stringify({error:"Method not allowed"})};
 const supabaseUrl=process.env.SUPABASE_URL,anonKey=process.env.SUPABASE_ANON_KEY||process.env.SUPABASE_PUBLISHABLE_KEY;
 if(!supabaseUrl||!anonKey)return{statusCode:503,headers,body:JSON.stringify({error:"Article service is not configured"})};
 try{
  const p=event.queryStringParameters||{},limit=Math.min(10,Math.max(1,Number.parseInt(p.limit,10)||10)),offset=Math.max(0,Math.min(10000,Number.parseInt(p.offset,10)||0));
  const slug=typeof p.slug==="string"?p.slug.trim().slice(0,180):"",category=typeof p.category==="string"?p.category.trim().slice(0,40):"";
  const query=typeof p.q==="string"?p.q.split(/[,*()%]/).join(" ").split(String.fromCharCode(92)).join(" ").trim().slice(0,100):"";
  const validDate=value=>typeof value==="string"&&value.length===10&&value[4]==="-"&&value[7]==="-"&&!Number.isNaN(Date.parse(value+"T00:00:00Z"));
  const from=validDate(p.from)?p.from:"",to=validDate(p.to)?p.to:"",sort=["oldest","popular"].includes(p.sort)?p.sort:"newest";
  let base=supabaseUrl;while(base.endsWith("/"))base=base.slice(0,-1);
  const url=new URL(base+"/rest/v1/articles");
  url.searchParams.set("select",slug?"slug,title,excerpt,body,category,source_urls,source_label,image_url,image_credit,image_source_url,image_rights_status,published_at,views":"slug,title,excerpt,category,image_url,image_credit,image_source_url,image_rights_status,published_at,views");
  url.searchParams.set("status","eq.published");if(slug)url.searchParams.set("slug","eq."+slug);
  if(category&&category.toLowerCase()!=="all")url.searchParams.set("category","eq."+category);
  if(query)url.searchParams.set("or","(title.ilike.*"+query+"*,excerpt.ilike.*"+query+"*,body.ilike.*"+query+"*)");
  if(from&&to)url.searchParams.set("and","(published_at.gte."+from+"T00:00:00.000Z,published_at.lte."+to+"T23:59:59.999Z)");else if(from)url.searchParams.set("published_at","gte."+from+"T00:00:00.000Z");else if(to)url.searchParams.set("published_at","lte."+to+"T23:59:59.999Z");
  url.searchParams.set("order",sort==="oldest"?"published_at.asc":sort==="popular"?"views.desc,published_at.desc":"published_at.desc");
  url.searchParams.set("limit",String(slug?1:limit));url.searchParams.set("offset",String(slug?0:offset));
  const requestHeaders={apikey:anonKey,Authorization:"Bearer "+anonKey,Prefer:"count=exact"};
  let response=await fetch(url,{headers:requestHeaders,signal:AbortSignal.timeout(10000)});
  // Older Supabase projects may not yet have the optional image-provenance migration.
  // Retry with the original public columns so a schema rollout never takes the whole feed offline.
  if(!response.ok&&response.status===400){
   const legacyUrl=new URL(url);
   legacyUrl.searchParams.set("select",slug?"slug,title,excerpt,body,category,source_urls,source_label,image_url,published_at,views":"slug,title,excerpt,category,image_url,published_at,views");
   response=await fetch(legacyUrl,{headers:requestHeaders,signal:AbortSignal.timeout(10000)});
  }
  if(!response.ok){console.error("Supabase articles query failed with HTTP",response.status);return{statusCode:502,headers,body:JSON.stringify({error:"Article service temporarily unavailable"})}}
  const data=await response.json(),range=response.headers.get("content-range")||"",totalText=range.slice(range.lastIndexOf("/")+1),parsedTotal=Number.parseInt(totalText,10),total=Number.isFinite(parsedTotal)?parsedTotal:offset+data.length;
  return{statusCode:200,headers,body:JSON.stringify({items:Array.isArray(data)?data:[],total,limit:slug?1:limit,offset:slug?0:offset,hasMore:!slug&&offset+data.length<total})};
 }catch(error){console.error("Articles API request failed:",error?.message||"Unknown error");return{statusCode:502,headers,body:JSON.stringify({error:"Article service temporarily unavailable"})}}
};