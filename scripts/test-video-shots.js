const assert=require("node:assert/strict");
const {expandVideoScenes}=require("../netlify/functions/_shared/video-shots");
const source=[1,2,3,4,5].map((n)=>({scene_number:n,duration_seconds:12,visual_description:"Scene "+n,image_or_video_prompt:"Cinematic scene "+n,voiceover:"Narration "+n}));
for(const minutes of [1,5,15,50,60]){
 const shots=expandVideoScenes(source,minutes*60);
 assert.equal(shots.reduce((sum,s)=>sum+s.duration_seconds,0),minutes*60);
 assert.ok(shots.every(s=>[4,8].includes(s.duration_seconds)));
 assert.equal(shots.length,minutes*60/8+((minutes*60)%8?1:0));
 assert.deepEqual(shots.map(s=>s.scene_number),shots.map((_,i)=>i+1));
 assert.ok(shots.every(s=>s.timeline_end_seconds>s.timeline_start_seconds));
}
assert.equal(expandVideoScenes(source,300).length,38);
console.log("Video shot expansion tests passed.");
