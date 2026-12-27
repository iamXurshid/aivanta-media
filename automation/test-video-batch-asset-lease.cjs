"use strict";
const assert = require("node:assert/strict");
const { patchBatchAssetWithLease } = require("./video-batch-asset-lease.cjs");

const batch = { id:"batch-1", client_id:"client-1", status:"running", lease_expires_at:"2026-12-27T11:05:00.000Z" };
const data = { status:"generating", provider_job_id:"provider-1", metadata:{ batch_id:"batch-1", job_id:"job-1", render_status:"pending" } };

(async()=>{
 let call;
 const ok=await patchBatchAssetWithLease({batch,jobId:"job-1",assetId:"asset-1",data,supabase:async(resource,options)=>{call={resource,options};return true;}});
 assert.equal(ok,true);
 assert.equal(call.resource,"rpc/aivanta_patch_video_batch_asset_with_lease");
 assert.equal(call.options.method,"POST");
 assert.deepEqual(JSON.parse(call.options.body),{
  p_batch_id:batch.id,p_client_id:batch.client_id,p_job_id:"job-1",p_asset_id:"asset-1",
  p_lease_expires_at:batch.lease_expires_at,p_patch:data
 });
 const stale=await patchBatchAssetWithLease({batch,jobId:"job-1",assetId:"asset-1",data,supabase:async()=>false});
 assert.equal(stale,false,"database must reject stale lease writes");
 await assert.rejects(()=>patchBatchAssetWithLease({batch:{...batch,lease_expires_at:null},jobId:"job-1",assetId:"asset-1",data,supabase:async()=>true}),/active batch lease/);
 console.log("PASS: batch scene asset writes require the current atomic batch lease.");
})().catch(error=>{console.error(error);process.exitCode=1;});
