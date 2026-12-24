import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
const dir=await fs.mkdtemp(path.join(os.tmpdir(),"aivanta-render-smoke-"));
const run=args=>execFileSync("ffmpeg",["-hide_banner","-loglevel","error","-y",...args],{stdio:"inherit",timeout:120000});
const probe=file=>JSON.parse(execFileSync("ffprobe",["-v","error","-show_entries","format=duration:stream=codec_type,width,height","-of","json",file],{encoding:"utf8",timeout:30000}));
try{
 const a=path.join(dir,"a.mp4"),b=path.join(dir,"b.mp4");
 run(["-f","lavfi","-i","testsrc2=size=320x240:rate=24:duration=2","-f","lavfi","-i","sine=frequency=440:sample_rate=44100:duration=2","-shortest","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac",a]);
 run(["-f","lavfi","-i","testsrc2=size=640x360:rate=25:duration=2","-an","-c:v","libx264","-pix_fmt","yuv420p",b]);
 const normalized=[];
 for(const [i,source] of [a,b].entries()){
  const meta=probe(source),hasAudio=meta.streams.some(x=>x.codec_type==="audio"),duration=Number(meta.format.duration)||2,out=path.join(dir,"n"+i+".mp4");
  const args=["-ss","0","-i",source];
  if(!hasAudio)args.push("-f","lavfi","-t",String(duration),"-i","anullsrc=channel_layout=stereo:sample_rate=48000");
  args.push("-t",String(duration),"-map","0:v:0");
  if(hasAudio)args.push("-map","0:a:0","-af","aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration="+duration);
  else args.push("-map","1:a:0");
  args.push("-vf","scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p","-c:v","libx264","-preset","ultrafast","-crf","30","-pix_fmt","yuv420p","-r","30","-c:a","aac","-ar","48000","-ac","2","-b:a","128k","-shortest",out);
  run(args);normalized.push(out);
 }
 const concat=path.join(dir,"concat.txt");
 await fs.writeFile(concat,normalized.map(f=>"file '"+f+"'").join("\n")+"\n");
 const voice=path.join(dir,"voice.mp3"),music=path.join(dir,"music.mp3");
 run(["-f","lavfi","-i","sine=frequency=660:sample_rate=44100:duration=3","-c:a","libmp3lame",voice]);
 run(["-f","lavfi","-i","sine=frequency=220:sample_rate=44100:duration=3","-c:a","libmp3lame",music]);
 const srt=path.join(dir,"captions.srt");
 await fs.writeFile(srt,"1\n00:00:00,500 --> 00:00:01,500\nAIVANTA smoke test\n");
 const output=path.join(dir,"render.mp4");
 const graph="[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.8[original];[1:a]adelay=250|250,apad,atrim=duration=4[voice];[2:a]adelay=500|500,volume=0.12,atrim=duration=4[music];[original][voice][music]amix=inputs=3:duration=longest:dropout_transition=2,atrim=duration=4[aout]";
 run(["-f","concat","-safe","0","-i",concat,"-i",voice,"-stream_loop","-1","-i",music,"-filter_complex",graph,"-map","0:v:0","-map","[aout]","-vf","subtitles="+srt,"-t","4","-c:v","libx264","-preset","ultrafast","-crf","30","-pix_fmt","yuv420p","-c:a","aac","-b:a","160k","-movflags","+faststart",output]);
 const result=probe(output),video=result.streams.find(x=>x.codec_type==="video"),audio=result.streams.find(x=>x.codec_type==="audio");
 if(!video||!audio||video.width!==1080||video.height!==1920||Number(result.format.duration)<3.8)throw new Error("Output contract failed: "+JSON.stringify(result));
 console.log("Video render smoke test passed: normalized clips, original audio + voiceover + music, subtitles, portrait 1080x1920, "+result.format.duration+"s.");
}finally{await fs.rm(dir,{recursive:true,force:true});}
