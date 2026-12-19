// Deterministically turn a compact narrative storyboard into provider-sized shots.
// Global shot boundaries stay at 8 seconds (4 seconds for the final remainder), even
// when a shot crosses a narrative-scene boundary.
function expandVideoScenes(sourceScenes,totalSeconds){
 const total=Number(totalSeconds),totalUnits=Math.round(total/4);
 if(!Number.isInteger(totalUnits)||totalUnits<1)throw new Error("Video duration must be divisible into 4-second clips.");
 if(!Array.isArray(sourceScenes)||!sourceScenes.length||sourceScenes.length>Math.min(40,totalUnits))throw new Error("Storyboard must contain between 1 and 40 narrative scenes.");
 const weights=sourceScenes.map(s=>Math.max(1,Number(s.duration_seconds)||1));
 const weightSum=weights.reduce((a,b)=>a+b,0);
 const exact=weights.map(w=>totalUnits*w/weightSum),units=exact.map(Math.floor);
 let left=totalUnits-units.reduce((a,b)=>a+b,0);
 exact.map((v,i)=>({i,remainder:v-Math.floor(v)})).sort((a,b)=>b.remainder-a.remainder).slice(0,left).forEach(x=>units[x.i]++);
 let cursor=0;
 const timeline=sourceScenes.map((source,index)=>{const start=cursor;cursor+=units[index]*4;return {source,index,start,end:cursor};});
 const shots=[],shotCounters=new Map();
 for(let start=0,number=1;start<total;number++){
  const seconds=Math.min(8,total-start);
  const end=start+seconds,mid=(start+end)/2;
  const segment=timeline.find(x=>mid>=x.start&&mid<x.end)||timeline[timeline.length-1];
  const source=segment.source,sourceNo=Number(source.scene_number)||segment.index+1;
  const shotIndex=(shotCounters.get(sourceNo)||0)+1;shotCounters.set(sourceNo,shotIndex);
  const sourcePrompt=String(source.image_or_video_prompt||source.visual_description||"").trim();
  const camera=["wide establishing composition","medium cinematic composition","close-up detail composition","slow tracking composition"][(number-1)%4];
  shots.push({
   scene_number:number,duration_seconds:seconds,source_scene_number:sourceNo,shot_index:shotIndex,
   timeline_start_seconds:start,timeline_end_seconds:end,
   visual_description:String(source.visual_description||"").slice(0,1200),
   image_or_video_prompt:(sourcePrompt+" Timeline shot "+number+"; narrative scene "+sourceNo+". "+camera+". Preserve subject, wardrobe, location, lighting and visual continuity across adjacent shots.").slice(0,5000),
   voiceover:shotIndex===1?String(source.voiceover||"").slice(0,1600):"",
   sound_design:String(source.sound_design||"").slice(0,500),
   transition:String(source.transition||"").slice(0,300)
  });
  start=end;
 }
 if(shots.reduce((sum,s)=>sum+s.duration_seconds,0)!==total)throw new Error("Shot expansion failed to match the requested runtime.");
 return shots;
}
module.exports={expandVideoScenes};
