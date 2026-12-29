"use strict";
// Wave 5: both brand pages download complete, selectable, paginated A4 PDFs.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const zlib=require("node:zlib");
const root=path.join(__dirname,"..");
const read=f=>fs.readFileSync(path.join(root,f),"utf8");
const {PUBLIC_FILES}=require("./build-public-site");
const tick=()=>new Promise(r=>setTimeout(r,0));
async function settle(){for(let i=0;i<30;i++)await tick();}

const profile={business_name:"Edu Academy",industry:"Education",location:"Tashkent"};
const client={id:"cl-1",workspace_id:"ws-1",name:"Edu Academy",brand_profile:profile};
const strategy={
 positioning:"Saved positioning for Edu Academy.",
 value_proposition:"Practical lessons for adults.",
 audience_segments:[{name:"Adult learners",needs:"Flexible classes",message:"Learn at your pace"}],
 content_pillars:[{name:"Lessons",purpose:"Teach useful English",ideas:["Daily expressions"]}],
 channel_strategy:[{channel:"Instagram",cadence:"Weekly",role:"Educational posts"}],
 campaigns:[{name:"Trial week",objective:"Get bookings",offer:"Free lesson",steps:["Publish invitation"]}],
 calendar_30_days:Array.from({length:30},(_,i)=>({day:i+1,channel:"Instagram",format:"Post",topic:"Calendar entry "+(i+1),hook:"Ready to learn?",cta:"Book now",objective:"Enquiries"})),
 kpis:["Twenty enrolments"],
 first_week_actions:["1. Publish introduction"],
 assumptions:["O‘quvchilar uchun qulay ta’lim.","Доступное обучение для взрослых."]
};
const identity={brand_name:"Edu Academy",brand_essence:"Friendly English education",mission:"Teach every learner",color_palette:[{name:"Violet",hex:"#8B5CF6",role:"Accent",usage:"Highlights"}],assumptions:["Final brandbook content"]};

function inspect(buffer){
 const b=Buffer.from(buffer),s=b.toString("latin1");
 assert.ok(s.startsWith("%PDF-1.4\n"),"PDF header");
 assert.ok(s.trimEnd().endsWith("%%EOF"),"PDF trailer");
 const xref=Number(s.match(/startxref\n(\d+)/)[1]);
 assert.equal(s.slice(xref,xref+4),"xref");
 const count=Number(s.slice(xref).match(/xref\n0 (\d+)/)[1]);
 const table=s.slice(xref).split("\n").slice(2,2+count);
 const objects=new Map();
 for(let i=1;i<count;i++){
   const offset=Number(table[i].slice(0,10));
   assert.ok(s.startsWith(i+" 0 obj\n",offset),"valid xref entry "+i);
   const end=s.indexOf("\nendobj\n",offset);
   let raw=s.slice(offset,end),data=null;
   const start=s.indexOf("\nstream\n",offset);
   if(start>=0&&start<end){
     const dict=s.slice(offset,start),len=Number(dict.match(/\/Length (\d+)/)[1]);
     data=b.subarray(start+8,start+8+len);
     if(dict.includes("/FlateDecode"))data=zlib.inflateSync(data);
     raw=dict;
   }
   objects.set(i,{raw,data});
 }
 const maps={};
 let fi=0;
 for(const o of objects.values()){
   if(o.data&&o.data.toString("latin1").includes("begincmap")){
     const map=new Map();
     for(const m of o.data.toString().matchAll(/<([0-9a-f]{4})> <([0-9a-f]+)>/g)){
       const units=m[2].match(/.{4}/g).map(x=>parseInt(x,16));
       map.set(parseInt(m[1],16),String.fromCharCode(...units));
     }
     maps["F"+(++fi)]=map;
   }
 }
 const pages=[];
 for(const o of objects.values()){
   if(!o.data||!o.raw.includes("/FlateDecode"))continue;
   const content=o.data.toString("latin1");
   if(!content.includes(" Tj ET"))continue;
   const lines=[];
   for(const m of content.matchAll(/BT \/(F[12]) ([\d.]+) Tf .*? 1 0 0 1 ([-\d.]+) ([-\d.]+) Tm <([0-9a-f]*)> Tj ET/g)){
     const text=(m[5].match(/.{4}/g)||[]).map(g=>maps[m[1]].get(parseInt(g,16))||"").join("");
     lines.push({x:Number(m[3]),y:Number(m[4]),size:Number(m[2]),text});
   }
   pages.push({lines,text:lines.map(l=>l.text).join(lines.length?" ":"")});
 }
 const pageCount=(s.match(/\/Type \/Page\s/g)||[]).length;
 assert.equal((s.match(/\/MediaBox \[0 0 595.28 841.89\]/g)||[]).length,pageCount,"every page is A4");
 assert.match(s,/\/FontFile2 /,"embedded font");
 for(const p of pages)for(const l of p.lines){
   assert.ok(l.x>=43&&l.x<=552,"horizontal text position: "+l.text);
   assert.ok(l.y>=10&&l.y<=820,"vertical text position: "+l.text);
 }
 return {pages,pageCount,text:pages.map(p=>p.text).join("\n"),objects};
}

async function loadPage(script,lang,options={}){
 const elements=new Map(),downloads=[],blobs=new Map(),requests=[];
 let failModule=!!options.failModule;
 function element(id=""){
   const listeners={};
   return {id,value:"",innerHTML:"",textContent:"",hidden:false,disabled:false,style:{},
     classList:{add(){},remove(){},toggle(){}},
     addEventListener(t,h){(listeners[t]||=[]).push(h);},
     async dispatch(t,e={}){for(const h of listeners[t]||[])await h(e);},
     setAttribute(){},remove(){},
     click(){if(this.tagName==="A"||this.download)downloads.push({filename:this.download,blob:blobs.get(this.href)});}
   };
 }
 const $=id=>{if(!elements.has(id)){const e=element(id);if(id==="workspace"||id==="client"){let v="";Object.defineProperty(e,"value",{get(){return v||(id==="workspace"?"ws-1":"cl-1");},set(x){v=x;}});e.selectedOptions=[{textContent:"Workspace"}];}elements.set(id,e);}return elements.get(id);};
 const documentListeners={};
 const session={access_token:"fixture",user:{id:"user-1"}};
 const db={
   auth:{getSession:async()=>({data:{session},error:null})},
   from:()=>{const q={select(){return q;},eq(){return q;},then(resolve){return Promise.resolve({data:[{workspace_id:"ws-1",workspaces:{id:"ws-1",name:"Workspace"}}],error:null}).then(resolve);}};return q;}
 };
 const window={supabase:{createClient:()=>db},AIVANTA_SUPABASE_URL:"https://fixture.invalid",AIVANTA_SUPABASE_KEY:"fixture",AIVANTA_I18N:{getLanguage:()=>lang}};
 window.location={reload(){},search:""};
 const document={
   documentElement:{lang,classList:{add(){},remove(){},toggle(){}}},
   getElementById:$,querySelectorAll:()=>[],querySelector:()=>null,
   addEventListener(t,h){(documentListeners[t]||=[]).push(h);},
   createElement(tag){const e=element();e.tagName=tag.toUpperCase();return e;},
   head:{appendChild(e){
     assert.ok(["/brand-pdf.js","/brand-pdf-fonts.js"].includes(e.src),"only local export assets are loaded");
     queueMicrotask(()=>{
       if(failModule){failModule=false;e.onerror?.();return;}
       vm.runInContext(read(e.src.slice(1)),ctx);e.onload?.();
     });
   }},
   body:{appendChild(e){return e;}}
 };
 class LocalURL extends URL{
   static createObjectURL(blob){const url="blob:fixture-"+blobs.size;blobs.set(url,blob);return url;}
   static revokeObjectURL(){}
 }
 const fetch=async(url,init={})=>{
   const method=init.method||"GET";requests.push({url:String(url),method});
   assert.equal(method,"GET","export must not write data");
   const identities=[
     {id:"v-2",version:2,status:"approved",created_at:"2026-12-28",identity},
     {id:"v-1",version:1,status:"draft",created_at:"2026-12-27",identity:{...identity,brand_name:"Earlier Edu identity"}}
   ];
   const payload=String(url).includes("brand-os")?{identities:options.empty?[]:identities,assets:[]}:
     {clients:[client],client,strategy:options.empty?null:{version:1,created_at:"2026-12-28",strategy}};
   return {ok:true,status:200,text:async()=>JSON.stringify(payload),json:async()=>payload};
 };
 const ctx=vm.createContext({window,document,fetch,console,URL:LocalURL,URLSearchParams,location:window.location,
   setTimeout:()=>0,clearTimeout:()=>{},prompt:()=>null,Blob,Response,
   CompressionStream,DecompressionStream,TextEncoder,TextDecoder,Uint8Array,DataView,atob});
 vm.runInContext(read(script),ctx);
 await settle();
 return {$,window,downloads,requests,
   async click(id){
     const button=$(id);
     if(script==="brand-os.js"){for(const h of documentListeners.click||[])await h({target:button});}
     else await button.dispatch("click");
     // Compression uses asynchronous streams; wait until the export restores the button.
     for(let i=0;i<200;i++){
       await new Promise(r=>setTimeout(r,5));
       if(!$(id).disabled)break;
     }
   }
 };
}

(async()=>{
 for(const file of ["brand-pdf.js","brand-pdf-fonts.js"])assert.ok(PUBLIC_FILES.includes(file),file+" must be published");
 for(const file of ["brand-strategy.js","brand-os.js"]){
   assert.doesNotMatch(read(file),/html2pdf|html2canvas|cdnjs\.cloudflare\.com.*pdf/i,file+" no longer rasterizes reports");
 }
 const success={en:"PDF downloaded successfully.",uz:"PDF muvaffaqiyatli yuklandi.",ru:"PDF успешно скачан."};
 for(const lang of ["en","uz","ru"]){
   const a=await loadPage("brand-strategy.js",lang);
   const before=JSON.stringify(strategy);
   await a.click("export-pdf");
   assert.equal(a.downloads.length,1,a.$("strategy-msg").textContent);
   assert.equal(a.downloads[0].filename,"edu-academy-30-day-marketing-strategy.pdf");
   assert.equal(a.downloads[0].blob.type,"application/pdf");
   const pdf=inspect(await a.downloads[0].blob.arrayBuffer());
   assert.ok(pdf.pageCount>=3&&pdf.pageCount<=8,"sensible calendar pagination: "+pdf.pageCount);
   for(const text of ["Edu Academy","Saved positioning for Edu Academy.","Calendar entry 30","Доступное обучение для взрослых.","O‘quvchilar uchun qulay ta’lim."])
     assert.ok(pdf.text.includes(text),"strategy PDF contains "+text);
   assert.equal(a.$("strategy-msg").textContent,success[lang]);
   assert.equal(a.$("export-pdf").disabled,false);
   assert.equal(JSON.stringify(strategy),before,"saved strategy unchanged");

   const b=await loadPage("brand-os.js",lang);
   await b.click("export-brandbook");
   assert.equal(b.downloads.length,1,b.$("status").textContent);
   assert.equal(b.downloads[0].filename,"edu-academy-brandbook.pdf");
   const book=inspect(await b.downloads[0].blob.arrayBuffer());
   assert.equal(book.pageCount,1);
   assert.ok(book.text.includes("Final brandbook content"));
   assert.ok(book.text.includes("#8B5CF6"));
   assert.equal(b.$("export-brandbook").disabled,false);

   await b.$("version-history").dispatch("click",{target:{closest:sel=>sel===".view-version"?{dataset:{versionId:"v-1"}}:null}});
   await b.click("export-brandbook");
   assert.equal(b.downloads.length,2);
   assert.ok(inspect(await b.downloads[1].blob.arrayBuffer()).text.includes("Earlier Edu identity"),"exports selected version");
 }

 const retry=await loadPage("brand-strategy.js","en",{failModule:true});
 await retry.click("export-pdf");
 assert.equal(retry.downloads.length,0);
 assert.equal(retry.$("strategy-msg").textContent,"Could not create the PDF. Please try again.");
 assert.equal(retry.$("export-pdf").disabled,false);
 await retry.click("export-pdf");
 assert.equal(retry.downloads.length,1,"retry succeeds after loading failure");

 const empty=await loadPage("brand-strategy.js","ru",{empty:true});
 await empty.click("export-pdf");
 assert.equal(empty.downloads.length,0);
 assert.equal(empty.$("strategy-msg").textContent,"Сначала создайте или загрузите стратегию.");

 const api=require("../brand-pdf");
 const encoded=require("../brand-pdf-fonts");
 const fonts=await Promise.all(encoded.map(async e=>api.parseFont(await api.decodeFont(e))));
 const long={positioning:Array.from({length:900},(_,i)=>"Segment"+i).join(" ")+"\n"+"X".repeat(600)+" ENDLONGCONTENT",assumptions:["Last paragraph"]};
 const doc=api.createDocument({fonts,title:"Long report",subtitle:"Test",lang:"en"});
 const result=inspect(await doc.build(api.strategyBlocks(long,"en")));
 assert.ok(result.pageCount>=3&&result.pageCount<8,"long content pages: "+result.pageCount);
 assert.ok(result.text.includes("Segment899"));
 assert.ok(result.text.includes("ENDLONGCONTENT"));
 assert.ok(result.text.includes("Last paragraph"));
 assert.equal((result.text.match(/X/g)||[]).length,600,"long unbroken text is preserved");
 console.log("Wave 5 PDF export: PASS (both pages, EN/UZ/RU, selected version, long content, retry)");
})().catch(e=>{console.error(e);process.exitCode=1;});
