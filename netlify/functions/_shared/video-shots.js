// Deterministically turn a compact narrative storyboard into provider-sized shots.
// Provider clips are limited to 4 or 8 seconds; every requested runtime is a multiple of 4.
function expandVideoScenes(sourceScenes,totalSeconds){
 const totalUnits=Math.round(Number(totalSeconds)/4);
 if(!Number.isInteger(totalUnits)||totalUnits<1)throw new Error("Video duration must be divisible into 4-second clips.");
 if(!Array.isArray(sourceScenes)||!sourceScenes.length||sourceScenes.length>Math.min(40,totalUnits))throw new Error("Storyboard must contain between 1 and 40 narrative scenes.");
 const weights=sourceScenes.map(s=>Math.max(1,Number(s.duration_seconds)||1));
 const weightSum=weights.reduce((a,b)=>a+b,0);
 const exact=weights.map(w=>totalUnits*w/weightSum);
 const units=exact.map(Math.floor);
 let left=totalUnits-units.reduce((a,b)=>a+b,0);
 exact.map((v,i)=>({i,remainder:v-Math.floor(v)})).sort((a,b)=>b.remainder-a.remainder).slice(0,left).forEach(x=>units[x.i]++);
 let timeline=0,sceneNumber=0;
 const shots=[];
 sourceScenes.forEach((source,index)=>{
  const sceneStart=timeline,sceneUnits=units[index],sceneDuration=sceneUnits*4;
  const sourcePrompt=String(source.image_or_video_prompt||source.visual_description||"").trim();
  let remaining=sceneDuration,shotIndex=0;
  while(remaining>0){
   const seconds=remaining>=8?8:4;
   const start=timeline;timeline+=seconds;remaining-=seconds;shotIndex++;sceneNumber++;
   const cameraVariation=["wide establishing composition","medium cinematic composition","close-up detail composition","slow tracking composition"][((shotIndex-1)%4)];
   shots.push({
    scene_number:sceneNumber,duration_seconds:seconds,source_scene_number:Number(source.scene_number)||index+1,
    shot_index:shotIndex,timeline_start_seconds:start,timeline_end_seconds:timeline,
    visual_description:String(source.visual_description||"").slice(0,1200),
    image_or_video_prompt:(sourcePrompt+" Shot "+shotIndex+" of narrative scene "+(Number(source.scene_number)||index+1)+". "+cameraVariation+". Preserve subject, wardrobe, location, lighting and visual continuity from adjacent shots.").slice(0,5000),
    voiceover:shotIndex===1?String(source.voiceover||"").slice(0,1600):"",
    sound_design:String(source.sound_design||"").slice(0,500),
    transition:shotIndex===Math.ceil(sceneDuration/8)?String(source.transition||"").slice(0,300):"Match cut / continuity edit"
   });
  }
 });
 if(timeline!==Number(totalSeconds))throw new Error("Shot expansion failed to match the requested runtime.");
 return shots;
}
module.exports={expandVideoScenes};
