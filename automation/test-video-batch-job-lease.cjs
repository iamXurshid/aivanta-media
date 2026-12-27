"use strict";
const assert=require("node:assert/strict");
const {patchBatchJobWithLease}=require("./video-batch-job-lease.cjs");
const batch={id:"batch-1",client_id:"client-1",status:"running",lease_expires_at:"2026-12-27T11:05:00.000Z"};
const data={status:"running",provider_job_id:"provider-1",provider_status:"pending"};
(async()=>{
 let call;
 const ok=await patchBatchJobWithLease({batch,jobId:"job-1",data,supabase:async(resource,options)=>{call={resource,options};return true;}});
 assert.equal(ok,true);
 assert.equal(call.resource,"rpc/aivanta_patch_video_batch_job_with_lease");
 assert.equal(call.options.method,"POST");
 assert.deepEqual(JSON.parse(call.options.body),{p_batch_id:batch.id,p_client_id:batch.client_id,p_job_id:"job-1",p_lease_expires_at:batch.lease_expires_at,p_patch:data});
 const stale=await patchBatchJobWithLease({batch,jobId:"job-1",data,supabase:async()=>false});
 assert.equal(stale,false,"database must reject a stale batch attempt");
 await assert.rejects(()=>patchBatchJobWithLease({batch:{...batch,lease_expires_at:null},jobId:"job-1",data,supabase:async()=>true}),/active batch lease/);
 console.log("PASS: video batch job writes require the current atomic batch lease.");
})().catch(error=>{console.error(error);process.exitCode=1;});
