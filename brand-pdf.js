(() => {
 "use strict";
 // Client-side, text-based A4 export. Fonts: modified Liberation Sans subsets,
 // distributed under the SIL Open Font License 1.1; license in brand-pdf-fonts.js.
 const ROWS = [
  ["AIVANTA · STRATEGY REPORT","AIVANTA · STRATEGIYA HISOBOTI","AIVANTA · ОТЧЁТ О СТРАТЕГИИ"],
  ["AIVANTA · BRAND BOOK","AIVANTA · BRANDBUK","AIVANTA · БРЕНДБУК"],
  ["30-Day Marketing Strategy","30 kunlik marketing strategiyasi","Маркетинговая стратегия на 30 дней"],
  ["Brand identity guidelines","Brend identifikatori bo‘yicha qo‘llanma","Руководство по фирменному стилю"],
  ["Prepared by AIVANTA","AIVANTA tomonidan tayyorlangan","Подготовлено AIVANTA"],
  ["Brand growth blueprint","Brendni rivojlantirish rejasi","План развития бренда"],
  ["Version","Versiya","Версия"],
  ["PDF downloaded successfully.","PDF muvaffaqiyatli yuklandi.","PDF успешно скачан."],
  ["Create or load a strategy first.","Avval strategiyani yarating yoki yuklang.","Сначала создайте или загрузите стратегию."],
  ["Generate and save a brand identity first.","Avval brend identifikatorini yarating va saqlang.","Сначала создайте и сохраните фирменный стиль."],
  ["Preparing PDF…","PDF tayyorlanmoqda…","Подготовка PDF…"],
  ["Building your brandbook…","Brandbook tayyorlanmoqda…","Создаём брендбук…"],
  ["Download PDF","PDF yuklab olish","Скачать PDF"],
  ["Download brandbook PDF ↓","Brandbook PDF yuklab olish ↓","Скачать брендбук PDF ↓"],
  ["Could not create the PDF. Please try again.","PDF yaratib bo‘lmadi. Qayta urinib ko‘ring.","Не удалось создать PDF. Попробуйте ещё раз."],
  ["The PDF contains a character that the export font does not support: {character}","PDF eksport shrifti ushbu belgini qo‘llab-quvvatlamaydi: {character}","Шрифт экспорта PDF не поддерживает символ: {character}"],
  ["Logo image could not be loaded.","Logo rasmini yuklab bo‘lmadi.","Не удалось загрузить изображение логотипа."],
  ["Positioning","Pozitsiyalash","Позиционирование"],
  ["Value proposition","Qiymat taklifi","Ценностное предложение"],
  ["Audience segments","Auditoriya segmentlari","Сегменты аудитории"],
  ["Content pillars","Kontent yo‘nalishlari","Контентные направления"],
  ["Channel strategy","Kanallar strategiyasi","Стратегия каналов"],
  ["Campaigns","Kampaniyalar","Кампании"],
  ["30-day content calendar","30 kunlik kontent taqvimi","Контент-календарь на 30 дней"],
  ["KPIs","Asosiy ko‘rsatkichlar","Ключевые показатели"],
  ["First week actions","Birinchi haftadagi amallar","Действия на первую неделю"],
  ["Assumptions","Taxminlar","Предположения"],
  ["Day","Kun","День"],
  ["Hook:","E’tiborni tortuvchi kirish:","Цепляющая фраза:"],
  ["CTA:","Harakatga chaqiriq:","Призыв к действию:"],
  ["Goal:","Maqsad:","Цель:"],
  ["Brand essence","Brend mohiyati","Суть бренда"],
  ["Brand foundation","Brend asoslari","Основы бренда"],
  ["Mission","Missiya","Миссия"],
  ["Vision","Kelajak tasavvuri","Видение"],
  ["Values","Qadriyatlar","Ценности"],
  ["Personality","Xarakter","Характер"],
  ["Color system","Ranglar tizimi","Цветовая система"],
  ["Typography","Tipografiya","Типографика"],
  ["Headings","Sarlavhalar","Заголовки"],
  ["Body","Asosiy matn","Основной текст"],
  ["Accent","Urg‘u","Акцент"],
  ["Logo system","Logo tizimi","Система логотипа"],
  ["Symbol","Belgi","Символ"],
  ["Wordmark","Brend yozuvi","Словесный знак"],
  ["Lockups","Logo joylashuvlari","Варианты размещения логотипа"],
  ["Clear space","Himoya maydoni","Охранное поле"],
  ["Do not","Mumkin emas","Запрещено"],
  ["Voice & personality","Ohang va xarakter","Тон общения и характер"],
  ["Use","Tavsiya etiladi","Рекомендуется"],
  ["Avoid","Saqlaning","Избегайте"],
  ["Visual language","Vizual til","Визуальный язык"],
  ["Photography","Fotografiya","Фотография"],
  ["Illustration","Illyustratsiya","Иллюстрация"],
  ["Layout","Maket","Макет"],
  ["Iconography","Ikonkalar","Иконки"],
  ["Motion","Harakat","Анимация"],
  ["Generated logo concepts","Yaratilgan logo g‘oyalari","Созданные концепции логотипа"],
  ["Logo concept","Logo g‘oyasi","Концепция логотипа"],
  ["Brand applications","Brend qo‘llanilishi","Применение бренда"],
  ["Rebrand migration plan","Rebrendingga o‘tish rejasi","План перехода к ребрендингу"],
  ["approved","tasdiqlangan","утверждено"],
  ["rejected","rad etilgan","отклонено"],
  ["generated","yaratilgan","создано"],
  ["brief","tavsif","бриф"]
 ];
 const DICT=Object.fromEntries(ROWS.map(([en,uz,ru])=>[en,{en,uz,ru}]));
 function language(){
   const l=(typeof window!=="undefined"&&window.AIVANTA_I18N?.getLanguage?.())||(typeof document!=="undefined"&&document.documentElement.lang)||"uz";
   return ["uz","en","ru"].includes(l)?l:"uz";
 }
 function tr(key,vars={},lang=language()){
   let s=DICT[key]?.[lang]||key;
   for(const [k,v] of Object.entries(vars))s=s.replaceAll("{"+k+"}",String(v));
   return s;
 }
 const W=595.28,H=841.89,LEFT=44,RIGHT=W-44,WIDTH=RIGHT-LEFT,TOP=58,BOTTOM=H-52;
 const COLORS={black:"#100D1B",violet:"#7045D8",accent:"#BDA6FF",text:"#292536",muted:"#625C70",line:"#E5DFF0",pale:"#F6F3FC",white:"#FFFFFF"};
 const encoder=new TextEncoder();
 const str=v=>v==null?"":String(v);
 const num=n=>Number(n).toFixed(2).replace(/\.?0+$/,"");
 const hex=n=>n.toString(16).padStart(4,"0");
 function color(c){
   let s=str(c).trim();
   if(/^#[0-9a-f]{3}$/i.test(s))s="#"+s.slice(1).split("").map(x=>x+x).join("");
   if(!/^#[0-9a-f]{6}$/i.test(s))s="#8B5CF6";
   return [1,3,5].map(i=>Number((parseInt(s.slice(i,i+2),16)/255).toFixed(3))).join(" ");
 }
 function parseFont(buffer){
   const bytes=buffer instanceof Uint8Array?buffer:new Uint8Array(buffer);
   const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
   const u16=o=>d.getUint16(o),i16=o=>d.getInt16(o),u32=o=>d.getUint32(o);
   const tables={};
   for(let i=0;i<u16(4);i++){
     const p=12+i*16;
     tables[String.fromCharCode(...bytes.subarray(p,p+4))]={offset:u32(p+8),length:u32(p+12)};
   }
   const head=tables.head.offset,hhea=tables.hhea.offset,hmtx=tables.hmtx.offset;
   const units=u16(head+18),metrics=u16(hhea+34),glyphCount=u16(tables.maxp.offset+4);
   const cmap=tables.cmap.offset,map=new Map();
   const choices=[];
   for(let i=0;i<u16(cmap+2);i++){
     const p=cmap+4+i*8,platform=u16(p),encoding=u16(p+2),offset=cmap+u32(p+4);
     if(platform===0||(platform===3&&(encoding===1||encoding===10)))choices.push({offset,format:u16(offset)});
   }
   const chosen=choices.find(c=>c.format===12)||choices.find(c=>c.format===4);
   if(!chosen)throw new Error("Unsupported PDF font.");
   const p=chosen.offset;
   if(chosen.format===12){
     for(let i=0;i<u32(p+12);i++){
       const g=p+16+i*12,start=u32(g),end=u32(g+4),first=u32(g+8);
       for(let c=start;c<=end;c++)map.set(c,first+c-start);
     }
   }else{
     const count=u16(p+6)/2,ends=p+14,starts=ends+count*2+2,deltas=starts+count*2,ranges=deltas+count*2;
     for(let i=0;i<count;i++){
       const start=u16(starts+i*2),end=u16(ends+i*2),delta=i16(deltas+i*2),range=u16(ranges+i*2);
       for(let c=start;c<=end&&c!==65536;c++){
         let g=range?u16(ranges+i*2+range+(c-start)*2):c;
         if(g||!range)g=(g+delta)&65535;
         if(g)map.set(c,g);
       }
     }
   }
   const scale=1000/units;
   const widths=[];
   for(let g=0;g<glyphCount;g++)widths.push(Math.round(u16(hmtx+4*Math.min(g,metrics-1))*scale));
   return {bytes,map,widths,used:new Map(),
     ascent:Math.round(i16(hhea+4)*scale),descent:Math.round(i16(hhea+6)*scale),
     bbox:[i16(head+36),i16(head+38),i16(head+40),i16(head+42)].map(n=>Math.round(n*scale))};
 }

 function normalize(text,font,lang){
   let value=str(text).normalize("NFC").replace(/\r\n?/g,"\n").replace(/\t/g," ").replace(/[\u0000-\u0008\u000B-\u001F\u007F\uFEFF\u200B\uFE0E\uFE0F]/g,"");
   let out="";
   for(const ch of value){
     if(ch==="\n"||font.map.get(ch.codePointAt(0))){out+=ch;continue;}
     if(ch==="\u00A0"||ch==="\u202F"){out+=" ";continue;}
     if(ch==="\u2011"){out+="-";continue;}
     // Keep characters outside the bundled font (for example emoji) by using
     // the browser's installed fonts. Their text is retained as PDF ActualText.
     out+=ch;
   }
   return out;
 }

 const fallbackCache=new Map();
 function fallbackGlyph(ch,bold,c){
   const key=[ch,bold?1:0,c].join("|");
   if(fallbackCache.has(key))return fallbackCache.get(key);
   if(typeof document==="undefined")throw new Error(tr("The PDF contains a character that the export font does not support: {character}",{character:ch}));
   const canvas=document.createElement("canvas");
   canvas.width=96;canvas.height=112;
   const ctx=canvas.getContext("2d");
   const font=(bold?"700 ":"400 ")+"72px Arial, sans-serif";
   ctx.font=font;
   const advance=Math.max(12,ctx.measureText(ch).width);
   canvas.width=Math.ceil(advance)+12;
   ctx.fillStyle=c||"#292536";
   ctx.font=font;ctx.textBaseline="alphabetic";
   ctx.fillText(ch,0,82);
   const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
   const rgb=new Uint8Array(canvas.width*canvas.height*3),alpha=new Uint8Array(canvas.width*canvas.height);
   for(let i=0;i<alpha.length;i++){
     rgb[i*3]=rgba[i*4];rgb[i*3+1]=rgba[i*4+1];rgb[i*3+2]=rgba[i*4+2];alpha[i]=rgba[i*4+3];
   }
   const glyph={width:canvas.width,height:canvas.height,rgb,alpha,advance:advance/72};
   if(fallbackCache.size>1000)fallbackCache.clear();
   fallbackCache.set(key,glyph);return glyph;
 }

 function createDocument({fonts,title,subtitle,eyebrow,meta=[],filename="aivanta.pdf",lang=language()}){
   const pages=[],images=[];
   let page=null,y=TOP;
   const fontFor=bold=>fonts[bold?1:0];
   function rect(x,top,w,h,c,target=page){
     target.ops.push(color(c)+" rg "+[x,H-top-h,w,h].map(num).join(" ")+" re f");
   }
   function line(x1,top,x2,c=COLORS.line,target=page){
     target.ops.push(color(c)+" RG 0.6 w "+num(x1)+" "+num(H-top)+" m "+num(x2)+" "+num(H-top)+" l S");
   }
   function textWidth(text,size,bold=false){
     const f=fontFor(bold);let width=0;
     for(const ch of text){
       const g=f.map.get(ch.codePointAt(0));
       width+=g?(f.widths[g]||0):fallbackGlyph(ch,bold,COLORS.text).advance*1000;
     }
     return width*size/1000;
   }
   function draw(text,x,top,size,bold=false,c=COLORS.text,target=page){
     if(!text)return;
     const f=fontFor(bold);let glyphs="";
     const baseline=H-top-size*0.8;
     const flush=()=>{
       if(!glyphs)return;
       target.ops.push("BT /"+(bold?"F2":"F1")+" "+num(size)+" Tf "+color(c)+" rg 1 0 0 1 "+num(x)+" "+num(baseline)+" Tm <"+glyphs+"> Tj ET");
       glyphs="";
     };
     let run="";
     const finish=()=>{if(run){flush();x+=textWidth(run,size,bold);run="";}};
     for(const ch of text){
       const cp=ch.codePointAt(0),g=f.map.get(cp)||0;
       if(g){
         if(!f.used.has(g))f.used.set(g,ch);
         glyphs+=g.toString(16).padStart(4,"0");run+=ch;
       }else{
         finish();
         const colorHex="#"+color(c).split(" ").map(v=>hex(Math.round(Number(v)*255))).join("");
         const glyph=fallbackGlyph(ch,bold,colorHex);
         let index=images.indexOf(glyph);
         if(index<0){index=images.length;images.push(glyph);}
         let unicode="FEFF";
         for(let i=0;i<ch.length;i++)unicode+=ch.charCodeAt(i).toString(16).padStart(4,"0");
         target.ops.push("/Span << /ActualText <"+unicode+"> >> BDC");
         target.ops.push("q "+[glyph.width*size/72,0,0,glyph.height*size/72,x,baseline-30*size/72].map(num).join(" ")+" cm /Im"+index+" Do Q");
         target.ops.push("EMC");
         x+=glyph.advance*size;
       }
     }
     finish();
   }
   function runsOf(value,bold=false){
     const runs=Array.isArray(value)?value:[{text:str(value),bold}];
     return runs.map(r=>({text:normalize(r.text,fontFor(r.bold||bold),lang),bold:!!(r.bold||bold)}));
   }
   function wrap(value,size,width,bold=false){
     const runs=runsOf(value,bold),paragraphs=[[]];
     let current=null;
     for(const r of runs){
       for(const ch of r.text){
         if(ch==="\n"){paragraphs.push([]);current=null;continue;}
         const kind=/\s/.test(ch)?"space":"word",c=kind==="space"?" ":ch;
         if(!current||current.kind!==kind){current={kind,parts:[]};paragraphs[paragraphs.length-1].push(current);}
         append(current.parts,{text:c,bold:r.bold});
       }
     }
     function append(parts,p){
       const last=parts[parts.length-1];
       if(last&&last.bold===p.bold)last.text+=p.text;
       else parts.push({...p});
     }
     const measure=parts=>parts.reduce((sum,p)=>sum+textWidth(p.text,size,p.bold),0);
     const result=[];
     for(const tokens of paragraphs){
       let parts=[],pending=[];
       const flush=()=>{result.push({parts,width:measure(parts)});parts=[];pending=[];};
       for(const token of tokens){
         if(token.kind==="space"){if(parts.length)pending=[{text:" ",bold:token.parts[0].bold}];continue;}
         const candidate=parts.concat(pending,token.parts);
         if(measure(candidate)<=width){
           for(const p of pending.concat(token.parts))append(parts,p);
           pending=[];continue;
         }
         if(parts.length)flush();
         if(measure(token.parts)<=width){
           for(const p of token.parts)append(parts,p);
         }else{
           for(const p of token.parts)for(const ch of p.text){
             const next={text:ch,bold:p.bold};
             if(parts.length&&measure(parts.concat(next))>width)flush();
             append(parts,next);
           }
         }
       }
       if(parts.length||!tokens.length)flush();
     }
     return result;
   }
   function drawLine(l,x,top,size,c){
     for(const p of l.parts){draw(p.text,x,top,size,p.bold,c);x+=textWidth(p.text,size,p.bold);}
   }
   const styles={
     h2:{size:16,leading:20,before:17,after:9,bold:true,color:COLORS.violet},
     h3:{size:11.5,leading:15,before:7,after:4,bold:true,color:COLORS.black},
     p:{size:10.5,leading:14.7,before:0,after:6,bold:false,color:COLORS.text},
     li:{size:10.5,leading:14.7,before:0,after:4,bold:false,color:COLORS.text},
     small:{size:9,leading:12.5,before:0,after:5,bold:false,color:COLORS.muted}
   };
   function textLayout(b,width=WIDTH){
     const s=styles[b.style]||styles.p,indent=b.style==="li"?17:0;
     return {s,indent,lines:wrap(b.runs,s.size,width-indent,s.bold)};
   }
   function newPage(){
     page={ops:[]};pages.push(page);
     if(pages.length>1){
       const label=wrap(str(title)|| "AIVANTA",8.5,WIDTH-110)[0]||{parts:[]};
       draw("AIVANTA",LEFT,27,8.5,true,COLORS.violet);
       drawLine(label,LEFT+110,27,8.5,COLORS.muted);
       line(LEFT,42,RIGHT);
     }
     y=TOP;
   }
   function ensure(height){
     if(y+height>BOTTOM&&y>TOP+0.1)newPage();
   }
   function imageSize(b){
     if(!b.image)return {w:0,h:0};
     const scale=Math.min(WIDTH/b.image.width,230/b.image.height,1);
     return {w:b.image.width*scale,h:b.image.height*scale};
   }
   function paletteRows(b){
     const gap=10,col=(WIDTH-gap)/2;
     const rows=[];
     for(let i=0;i<b.items.length;i+=2){
       const cells=b.items.slice(i,i+2).map((item,j)=>{
         const ls=wrap(item.text,9.5,col-58);
         return {item,ls,j};
       });
       rows.push({cells,height:Math.max(48,...cells.map(c=>c.ls.length*13+16)),col,gap});
     }
     return rows;
   }
   function heightOf(b){
     if(b.kind==="group")return b.items.reduce((s,x)=>s+heightOf(x),0)+5;
     if(b.kind==="image")return imageSize(b).h+12;
     if(b.kind==="palette")return paletteRows(b).reduce((s,r)=>s+r.height+8,0);
     const l=textLayout(b);return l.s.before+l.lines.length*l.s.leading+l.s.after;
   }
   function render(b,next=null){
     if(b.kind==="group"){
       const h=heightOf(b);
       if(h<BOTTOM-TOP)ensure(h+5);
       for(let i=0;i<b.items.length;i++)render(b.items[i],b.items[i+1]||null);
       ensure(8);line(LEFT,y+1,RIGHT);y+=10;
       return;
     }
     if(b.kind==="image"){
       if(!b.image){render({kind:"text",style:"small",runs:[{text:tr("Logo image could not be loaded.",{},lang)+(b.alt?" "+b.alt:"")} ]});return;}
       const {w,h}=imageSize(b);ensure(h+12);
       const index=images.length;images.push(b.image);
       const x=LEFT+(WIDTH-w)/2;
       rect(LEFT,y,WIDTH,h,COLORS.white);
       page.ops.push("q "+[w,0,0,h,x,H-y-h].map(num).join(" ")+" cm /Im"+index+" Do Q");
       y+=h+12;return;
     }
     if(b.kind==="palette"){
       for(const row of paletteRows(b)){
         if(row.height>BOTTOM-TOP){
           for(const c of row.cells){
             ensure(36);rect(LEFT,y,36,24,toHex(c.item.hex));line(LEFT,y+24,LEFT+36);y+=30;
             render({kind:"text",style:"p",runs:[{text:c.item.text}]});
           }
           continue;
         }
         ensure(row.height+8);
         for(const c of row.cells){
           const x=LEFT+c.j*(row.col+row.gap);
           rect(x,y,row.col,row.height,COLORS.pale);
           rect(x+8.5,y+8.5,33,31,"#CFC7DF");
           rect(x+9,y+9,32,30,toHex(c.item.hex));
           line(x+9,y+39,x+41,"#CFC7DF");
           c.ls.forEach((l,i)=>drawLine(l,x+49,y+9+i*13,9.5,COLORS.text));
         }
         y+=row.height+8;
       }
       return;
     }
     const l=textLayout(b),s=l.s;
     let before=y<=TOP+0.1?0:s.before;
     if(b.style==="h2"||b.style==="h3"){
       let needed=before+l.lines.length*s.leading+s.after;
       let following=next;
       if(following?.kind==="group")following=following.items[0];
       if(following?.kind==="text"){
         const n=textLayout(following);
         needed+=n.s.before+n.s.leading*Math.min(2,n.lines.length);
         if(following.style==="h3")needed+=30;
       }else if(following){
         needed+=Math.min(heightOf(following),100);
       }
       ensure(Math.min(needed,BOTTOM-TOP));
     }else{
       const minimum=Math.min(l.lines.length,2)*s.leading+before;
       ensure(minimum);
     }
     before=y<=TOP+0.1?0:s.before;
     y+=before;
     let i=0;
     while(i<l.lines.length){
       let available=Math.floor((BOTTOM-y+0.01)/s.leading);
       const remaining=l.lines.length-i;
       if(remaining>available){
         if(available<2){newPage();available=Math.floor((BOTTOM-y+0.01)/s.leading);}
         if(l.lines.length-i>available&&l.lines.length-i-available===1&&available>2)available--;
       }
       const count=Math.max(1,Math.min(available,l.lines.length-i));
       for(let j=0;j<count;j++,i++){
         if(i===0&&b.style==="li"&&b.marker)draw(normalize(b.marker,fonts[0],lang),LEFT+1,y,s.size,false,COLORS.violet);
         drawLine(l.lines[i],LEFT+l.indent,y,s.size,s.color);
         y+=s.leading;
       }
       if(i<l.lines.length)newPage();
     }
     if(b.style==="h2"){line(LEFT,y+1,RIGHT,"#D9CEF5");}
     y+=s.after;
   }

   async function build(input){
     const blocks=input.map(b=>({...b}));
     async function preload(list){
       for(const b of list){
         if(b.kind==="group")await preload(b.items=b.items.map(x=>({...x})));
         if(b.kind==="image"&&!b.image){
           try{b.image=await loadImage(b.src);}catch(_){b.image=null;}
         }
       }
     }
     await preload(blocks);
     page=null;pages.length=0;images.length=0;
     newPage();
     y=32;
     const titleSize=Array.from(str(title)).length>70?22:27;
     const titleLines=wrap(title||"AIVANTA",titleSize,WIDTH-40,true);
     const subLines=subtitle?wrap(subtitle,13,WIDTH-40):[];
     const detailLines=wrap([...meta.filter(Boolean),tr("Prepared by AIVANTA",{},lang)+" · "+new Date().toLocaleDateString(({uz:"uz-UZ",ru:"ru-RU",en:"en-GB"})[lang]||"en-GB")].join(" · "),9,WIDTH-40);
     const total=22+18+titleLines.length*(titleSize+4)+8+subLines.length*18+12+detailLines.length*12+20;
     if(total<=BOTTOM-32-100){
       rect(LEFT,y,WIDTH,total,COLORS.black);
       rect(LEFT,y,WIDTH,5,COLORS.violet);
       let cy=y+22;
       const eye=wrap(eyebrow||"AIVANTA",9,WIDTH-40,true);
       if(eye[0])drawLine(eye[0],LEFT+20,cy,9,COLORS.accent);
       cy+=18;
       for(const l of titleLines){drawLine(l,LEFT+20,cy,titleSize,COLORS.white);cy+=titleSize+4;}
       cy+=8;
       for(const l of subLines){drawLine(l,LEFT+20,cy,13,"#E9E3F5");cy+=18;}
       cy+=12;
       for(const l of detailLines){drawLine(l,LEFT+20,cy,9,"#D0C8DF");cy+=12;}
       y+=total+20;
     }else{
       render({kind:"text",style:"h2",runs:[{text:str(title)}]});
       render({kind:"text",style:"p",runs:[{text:str(subtitle)}]});
     }
     blocks.forEach((b,i)=>render(b,blocks[i+1]||null));
     pages.forEach((p,i)=>{
       line(LEFT,H-36,RIGHT,COLORS.line,p);
       draw("AIVANTA",LEFT,H-28,8,true,COLORS.violet,p);
       const label=(i+1)+" / "+pages.length;
       draw(label,RIGHT-textWidth(label,8),H-28,8,false,COLORS.muted,p);
     });
     return serialize();
   }

   async function serialize(){
     const objects=[null];
     const add=(value="")=>{objects.push(value);return objects.length-1;};
     const set=(id,value)=>{objects[id]=value;};
     const catalog=add(),pageTree=add(),info=add();
     const stream=async(data,extra="")=>{
       const bytes=typeof data==="string"?encoder.encode(data):data;
       let compressed=bytes,filter="";
       if(typeof CompressionStream!=="undefined"){
         const cs=new CompressionStream("deflate");
         const writer=cs.writable.getWriter();
         const writing=writer.write(bytes).then(()=>writer.close());
         compressed=new Uint8Array(await new Response(cs.readable).arrayBuffer());
         await writing;filter=" /Filter /FlateDecode";
       }
       return {dict:"<< /Length "+compressed.length+filter+extra+" >>",data:compressed};
     };
     const fontIds=[];
     for(let i=0;i<2;i++){
       const f=fonts[i],name=i?"AivantaPDF-Bold":"AivantaPDF-Regular";
       const file=add(await stream(f.bytes," /Length1 "+f.bytes.length));
       const descriptor=add("<< /Type /FontDescriptor /FontName /"+name+" /Flags 32 /FontBBox ["+f.bbox.join(" ")+"] /ItalicAngle 0 /Ascent "+f.ascent+" /Descent "+f.descent+" /CapHeight "+f.ascent+" /StemV "+(i?120:80)+" /FontFile2 "+file+" 0 R >>");
       const entries=Array.from(f.used.entries()).sort((a,b)=>a[0]-b[0]);
       const widths=entries.map(([g])=>g+" ["+f.widths[g]+"]").join(" ");
       const cid=add("<< /Type /Font /Subtype /CIDFontType2 /BaseFont /"+name+" /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor "+descriptor+" 0 R /DW 1000 /W ["+widths+"] /CIDToGIDMap /Identity >>");
       let cm="/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n";
       for(let k=0;k<entries.length;k+=100){
         const chunk=entries.slice(k,k+100);
         cm+=chunk.length+" beginbfchar\n";
         for(const [g,ch] of chunk){
           let unicode="";
           for(let j=0;j<ch.length;j++)unicode+=ch.charCodeAt(j).toString(16).padStart(4,"0");
           cm+="<"+g.toString(16).padStart(4,"0")+"> <"+unicode+">\n";
         }
         cm+="endbfchar\n";
       }
       cm+="endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend";
       const unicode=add(await stream(cm));
       fontIds.push(add("<< /Type /Font /Subtype /Type0 /BaseFont /"+name+" /Encoding /Identity-H /DescendantFonts ["+cid+" 0 R] /ToUnicode "+unicode+" 0 R >>"));
     }
     const imageIds=[];
     for(const im of images){
       if(im.alpha){
         const mask=add(await stream(im.alpha," /Type /XObject /Subtype /Image /Width "+im.width+" /Height "+im.height+" /ColorSpace /DeviceGray /BitsPerComponent 8"));
         imageIds.push(add(await stream(im.rgb," /Type /XObject /Subtype /Image /Width "+im.width+" /Height "+im.height+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask "+mask+" 0 R")));
       }else imageIds.push(add({dict:"<< /Type /XObject /Subtype /Image /Width "+im.width+" /Height "+im.height+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+im.data.length+" >>",data:im.data}));
     }
     const resources="<< /Font << /F1 "+fontIds[0]+" 0 R /F2 "+fontIds[1]+" 0 R >> /XObject << "+imageIds.map((id,i)=>"/Im"+i+" "+id+" 0 R").join(" ")+" >> >>";
     const pageIds=[];
     for(const p of pages){
       const content=add(await stream(p.ops.join("\n")));
       pageIds.push(add("<< /Type /Page /Parent "+pageTree+" 0 R /MediaBox [0 0 "+W+" "+H+"] /Resources "+resources+" /Contents "+content+" 0 R >>"));
     }
     set(pageTree,"<< /Type /Pages /Count "+pageIds.length+" /Kids ["+pageIds.map(id=>id+" 0 R").join(" ")+"] >>");
     set(catalog,"<< /Type /Catalog /Pages "+pageTree+" 0 R /Lang ("+lang+") >>");
     let docTitle="FEFF";
     const metadata=str(title)+ " - "+str(subtitle);
     for(let i=0;i<metadata.length;i++)docTitle+=metadata.charCodeAt(i).toString(16).padStart(4,"0");
     set(info,"<< /Title <"+docTitle+"> /Author (AIVANTA) /Creator (AIVANTA) >>");
     const chunks=[];let length=0;
     const put=v=>{const b=typeof v==="string"?encoder.encode(v):v;chunks.push(b);length+=b.length;};
     put("%PDF-1.4\n");put(new Uint8Array([37,226,227,207,211,10]));
     const offsets=[0];
     for(let i=1;i<objects.length;i++){
       offsets[i]=length;put(i+" 0 obj\n");
       const o=objects[i];
       if(typeof o==="string")put(o);
       else{put(o.dict+"\nstream\n");put(o.data);put("\nendstream");}
       put("\nendobj\n");
     }
     const xref=length;
     put("xref\n0 "+objects.length+"\n0000000000 65535 f \n");
     for(let i=1;i<objects.length;i++)put(String(offsets[i]).padStart(10,"0")+" 00000 n \n");
     put("trailer\n<< /Size "+objects.length+" /Root "+catalog+" 0 R /Info "+info+" 0 R >>\nstartxref\n"+xref+"\n%%EOF\n");
     const result=new Uint8Array(length);let offset=0;
     for(const c of chunks){result.set(c,offset);offset+=c.length;}
     return result;
   }
   return {build,filename};
 }
 function toHex(value){
   const s=str(value).trim();
   const m=s.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
   if(m)return "#"+m.slice(1,4).map(n=>hex(Number(n))).join("");
   return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)?s:"#8B5CF6";
 }
 async function loadImage(src){
   if(!src)throw new Error("Missing image");
   const url=new URL(src,document.baseURI);
   if(!["https:","http:","data:","blob:"].includes(url.protocol))throw new Error("Unsupported image");
   const controller=new AbortController();
   const timer=setTimeout(()=>controller.abort(),15000);
   let objectUrl=null;
   try{
     const response=await fetch(url.href,{mode:"cors",signal:controller.signal});
     if(!response.ok)throw new Error("Image unavailable");
     objectUrl=URL.createObjectURL(await response.blob());
     const img=new Image();
     await new Promise((resolve,reject)=>{
       const timeout=setTimeout(()=>reject(new Error("Image timeout")),15000);
       img.onload=()=>{clearTimeout(timeout);resolve();};
       img.onerror=()=>{clearTimeout(timeout);reject(new Error("Image unavailable"));};
       img.src=objectUrl;
     });
     const iw=img.naturalWidth||800,ih=img.naturalHeight||600;
     const scale=Math.min(1,1400/Math.max(iw,ih));
     const canvas=document.createElement("canvas");
     canvas.width=Math.max(1,Math.round(iw*scale));canvas.height=Math.max(1,Math.round(ih*scale));
     const ctx=canvas.getContext("2d");
     ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
     ctx.drawImage(img,0,0,canvas.width,canvas.height);
     const jpeg=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error("Image conversion failed")),"image/jpeg",0.93));
     return {width:canvas.width,height:canvas.height,data:new Uint8Array(await jpeg.arrayBuffer())};
   }finally{
     clearTimeout(timer);
     if(objectUrl)URL.revokeObjectURL(objectUrl);
   }
 }
 function loadScript(src){
   return new Promise((resolve,reject)=>{
     const script=document.createElement("script");script.src=src;
     script.onload=()=>resolve();
     script.onerror=()=>{script.remove();reject(new Error(tr("Could not create the PDF. Please try again.")));};
     document.head.appendChild(script);
   });
 }
 function decodeFont(encoded){
   if(typeof DecompressionStream!=="undefined"){
     const raw=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
     return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
   }
   throw new Error(tr("Could not create the PDF. Please try again."));
 }
 let fontPromise=null;
 function loadFonts(){
   if(!fontPromise){
     fontPromise=(async()=>{
       if(!window.AIVANTA_BRAND_PDF_FONTS)await loadScript("/brand-pdf-fonts.js");
       const encoded=window.AIVANTA_BRAND_PDF_FONTS;
       if(!encoded)throw new Error(tr("Could not create the PDF. Please try again."));
       return Promise.all(encoded.map(decodeFont));
     })().catch(e=>{fontPromise=null;throw e;});
   }
   return fontPromise;
 }
 async function download({strategy,identity,assets,...options}){
   const lang=options.lang||language();
   const buffers=await loadFonts();
   const doc=createDocument({...options,lang,fonts:buffers.map(parseFont)});
   const blocks=strategy?strategyBlocks(strategy,lang):identityBlocks(identity,assets||[],lang);
   const bytes=await doc.build(blocks);
   const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));
   const a=document.createElement("a");
   a.href=url;a.download=options.filename||"aivanta.pdf";
   document.body.appendChild(a);
   try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 }
 const T=(style,value,extra={})=>{
   const runs=Array.isArray(value)?value.map(v=>typeof v==="object"&&v!==null?{text:str(v.text),bold:!!v.bold}:{text:str(v)}):[{text:str(value)}];
   return {kind:"text",style,runs,...extra};
 };
 const bold=v=>({text:str(v),bold:true});
 function strategyBlocks(s,lang=language()){
   const t=k=>tr(k,{},lang),b=[],arr=a=>Array.isArray(a)?a:[];
   const heading=k=>b.push(T("h2",t(k)));
   const p=(v,style="p")=>{const empty=Array.isArray(v)?!v.some(x=>str(x?.text??x).trim()):!str(v).trim();if(!empty)b.push(T(style,v));};
   const join=parts=>parts.filter(v=>v!==undefined&&v!==null&&v!=="").map(str).join(" · ");
   heading("Positioning");p(s.positioning);
   if(s.value_proposition){p(t("Value proposition"),"h3");p(s.value_proposition);}
   heading("Audience segments");arr(s.audience_segments).forEach(x=>b.push({kind:"group",items:[
     T("h3",boldLines(x.name)),...[x.needs,x.message].filter(Boolean).map(v=>T("p",v))
   ].filter(v=>v.runs.some(r=>r.text.trim()))}));
   heading("Content pillars");arr(s.content_pillars).forEach(x=>{
     p(join([x.name,x.purpose]).length?[bold(x.name),x.name&&x.purpose?" — ":"",x.purpose||""]:"");
     arr(x.ideas).forEach(v=>b.push(T("li",v,{marker:"•"})));
   });
   heading("Channel strategy");arr(s.channel_strategy).forEach(x=>b.push({kind:"group",items:[
     T("h3",[bold(join([x.channel,x.cadence]))]),...(x.role?[T("p",x.role)]:[])
   ]}));
   heading("Campaigns");arr(s.campaigns).forEach(x=>{
     if(x.name||x.objective)p([bold(x.name),x.name&&x.objective?" — ":"",x.objective||""],"h3");
     p(x.offer);
     arr(x.steps).forEach(v=>b.push(T("li",v,{marker:"•"})));
   });
   heading("30-day content calendar");arr(s.calendar_30_days).forEach(x=>{
     const items=[T("h3",[bold(join([t("Day")+" "+str(x.day),x.channel,x.format]))])];
     if(x.topic)items.push(T("p",x.topic));
     const details=[];
     [["Hook:",x.hook],["CTA:",x.cta],["Goal:",x.objective]].forEach(([k,v])=>{
       if(v!==undefined&&v!==null&&v!==""){if(details.length)details.push({text:"\n"});details.push({text:t(k)+" ",bold:true},{text:str(v)});}
     });
     if(details.length)items.push({kind:"text",style:"p",runs:details});
     b.push({kind:"group",items});
   });
   heading("KPIs");arr(s.kpis).forEach(v=>b.push(T("li",v,{marker:"•"})));
   heading("First week actions");arr(s.first_week_actions).forEach((v,i)=>b.push(T("li",str(v).replace(/^\s*\d+[.)]\s+/,""),{marker:(i+1)+"."})));
   heading("Assumptions");arr(s.assumptions).forEach(v=>b.push(T("li",v,{marker:"•"})));
   return removeEmptySections(b);
 }
 function boldLines(v){return [bold(v)];}
 function removeEmptySections(blocks){
   return blocks.filter((b,i)=>!(b.kind==="text"&&b.style==="h2"&&(i===blocks.length-1||(blocks[i+1].kind==="text"&&blocks[i+1].style==="h2"))));
 }
 function identityBlocks(id,assets=[],lang=language()){
   const t=k=>tr(k,{},lang),b=[];
   const h=k=>b.push(T("h2",k)),sub=k=>b.push(T("h3",t(k)));
   const p=v=>{if(v!==undefined&&v!==null&&str(v).trim())b.push(T("p",v));};
   const field=(k,v)=>{if(v!==undefined&&v!==null&&str(v).trim()){sub(k);p(v);}};
   const list=(k,v)=>{if(Array.isArray(v)&&v.length){if(k)sub(k);v.filter(x=>x!==null&&x!==undefined&&str(x).trim()).forEach(x=>b.push(T("li",x,{marker:"•"})));}};
   const section=(n,k)=>h((n?n+" · ":"")+t(k));
   section("01","Brand foundation");
   field("Brand essence",id.brand_essence);field("Positioning",id.positioning_statement);
   field("Mission",id.mission);field("Vision",id.vision);
   list("Values",id.values);list("Personality",id.personality);
   if(Array.isArray(id.color_palette)&&id.color_palette.length){
     section("02","Color system");
     b.push({kind:"palette",items:id.color_palette.map(c=>({hex:c.hex,text:[str(c.name),[c.hex,c.role].filter(Boolean).join(" · "),str(c.usage)].filter(Boolean).join("\n")}))});
   }
   const ty=id.typography||{};
   section("03","Typography");field("Headings",ty.heading_style);field("Body",ty.body_style);field("Accent",ty.accent_style);p(ty.font_pairing_rationale);
   const lo=id.logo_system||{};
   section("04","Logo system");p(lo.concept);field("Symbol",lo.symbol_direction);field("Wordmark",lo.wordmark_direction);
   list("Lockups",lo.lockups);field("Clear space",lo.clear_space);list("Do not",lo.avoid);
   const vo=id.tone_of_voice||{};
   section("05","Voice & personality");p(vo.description);list("Use",vo.do);list("Avoid",vo.avoid);
   const vi=id.visual_language||{};
   section("06","Visual language");for(const [k,v] of [["Photography",vi.photography],["Illustration",vi.illustration],["Layout",vi.layout],["Iconography",vi.iconography],["Motion",vi.motion]])field(k,v);
   if(assets.length){
     section("07","Generated logo concepts");
     assets.forEach(a=>{
       b.push(T("h3",(a.title||t("Logo concept"))+" · "+(DICT[a.status||"generated"]?t(a.status||"generated"):str(a.status||"generated"))));
       b.push({kind:"image",src:a.preview_url||"",alt:a.title||t("Logo concept")});
       p(a.prompt);
     });
   }
   if(Array.isArray(id.brand_applications)&&id.brand_applications.length){h(t("Brand applications"));list(null,id.brand_applications.map(x=>str(x.asset)+": "+str(x.direction)));}
   if(Array.isArray(id.rebrand_migration)&&id.rebrand_migration.length){h(t("Rebrand migration plan"));list(null,id.rebrand_migration);}
   if(Array.isArray(id.assumptions)&&id.assumptions.length){h(t("Assumptions"));list(null,id.assumptions);}
   return removeEmptySections(b);
 }

 const api={tr,download,createDocument,parseFont,strategyBlocks,identityBlocks,decodeFont};
 if(typeof window!=="undefined")window.AIVANTA_BRAND_PDF=api;
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
})();