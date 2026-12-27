"use strict";
const assert = require("node:assert/strict");
const { patchBatchWithLease, renewBatchLease } = require("./video-batch-lease.cjs");

(async () => {
  const batch={id:"batch-1",client_id:"client-1",status:"running",
    lease_expires_at:new Date(Date.now()+5*60_000).toISOString(),current_job_id:null};
  const calls=[]; let liveExpiry=batch.lease_expires_at; let liveMode="active";
  const supabase=async(path,options)=>{
    calls.push({path,args:JSON.parse(options.body)});
    assert.equal(path,"rpc/aivanta_patch_video_batch_with_lease");
    const args=JSON.parse(options.body);
    if(args.p_lease_expires_at!==liveExpiry || args.p_mode!==liveMode) return false;
    if(args.p_mode==="active" && Date.parse(liveExpiry)<=Date.now()) return false;
    if(args.p_mode==="recovery" && Date.parse(liveExpiry)>Date.now()) return false;
    if(Object.hasOwn(args.p_patch,"lease_expires_at")) liveExpiry=args.p_patch.lease_expires_at;
    return true;
  };
  assert.equal(await patchBatchWithLease({batch,supabase,data:{status:"paused"}}),true);
  assert.equal(calls[0].args.p_mode,"active");
  assert.equal(calls[0].args.p_expected_job_id,null);

  liveMode="recovery";
  assert.equal(await patchBatchWithLease({batch,supabase,mode:"recovery",data:{status:"queued"}}),false,
    "recovery must not mutate a lease that is still live");
  liveExpiry=new Date(Date.now()-60_000).toISOString();
  const expiredBatch={...batch,lease_expires_at:liveExpiry};
  assert.equal(await patchBatchWithLease({batch:expiredBatch,supabase,mode:"recovery",data:{status:"queued"}}),true);
  assert.equal(calls.at(-1).args.p_mode,"recovery");

  liveExpiry=new Date(Date.now()+5*60_000).toISOString(); liveMode="active";
  const now=Date.now();
  const renewed=await renewBatchLease({batch:{...batch,lease_expires_at:liveExpiry},supabase,now});
  assert.equal(renewed.lease_expires_at,new Date(now+5*60_000).toISOString());
  assert.equal(calls.at(-1).args.p_patch.lease_expires_at,renewed.lease_expires_at);
  assert.equal(await renewBatchLease({batch,supabase,now:Date.parse(batch.lease_expires_at)}),null,
    "an expired worker must not renew its lease");
  console.log("Video batch lease tests passed: atomic active/recovery mode and live lease renewal.");
})().catch(error=>{console.error(error);process.exitCode=1;});
