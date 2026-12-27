"use strict";
const assert = require("node:assert/strict");
const { advanceBatchState } = require("./video-batch-state.cjs");

(async () => {
  const batch={id:"batch-1",client_id:"client-1",status:"running",
    lease_expires_at:new Date(Date.now()+5*60_000).toISOString(),current_job_id:"job-1",
    next_index:0,submitted_count:0,scene_numbers:[1,2]};
  let live={...batch}; const calls=[];
  const supabase=async(path,options)=>{
    assert.equal(path,"rpc/aivanta_patch_video_batch_with_lease");
    const args=JSON.parse(options.body); calls.push(args);
    if(live.status!=="running" || live.current_job_id!==args.p_expected_job_id ||
       live.lease_expires_at!==args.p_lease_expires_at) return false;
    if(args.p_mode==="active" && Date.parse(live.lease_expires_at)<=Date.now()) return false;
    if(args.p_mode==="recovery" && Date.parse(live.lease_expires_at)>Date.now()) return false;
    live={...live,...args.p_patch}; return true;
  };
  const first=await advanceBatchState({batch,job:{id:"job-1"},supabase});
  assert.equal(first,true,"the active worker advances the current scene");
  const stale=await advanceBatchState({batch,job:{id:"job-1"},supabase});
  assert.equal(stale,false,"duplicate workers cannot advance the same scene");
  assert.equal(live.next_index,1); assert.equal(live.submitted_count,1);
  assert.equal(live.status,"queued"); assert.equal(live.current_job_id,null);
  assert.equal(calls[0].p_expected_job_id,"job-1");
  assert.equal(calls[0].p_mode,"active");
  const wrong=await advanceBatchState({batch:{...batch,current_job_id:"job-2"},
    job:{id:"job-2"},supabase});
  assert.equal(wrong,false,"a mismatched current job cannot advance progress");
  console.log("Video batch state tests passed: expected-job CAS and atomic lease transition.");
})().catch(error=>{console.error(error);process.exitCode=1;});
