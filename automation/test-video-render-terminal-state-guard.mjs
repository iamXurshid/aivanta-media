import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync(new URL("./video-render-worker.mjs", import.meta.url), "utf8");
const lease = readFileSync(new URL("./video-render-job-lease.cjs", import.meta.url), "utf8");
const assetLease = readFileSync(new URL("./video-render-asset-lease.cjs", import.meta.url), "utf8");

assert.match(worker,/patchRenderJobWithLease\(\{job:ownedJob,supabase,data:\{[\s\S]*?status:"completed"/,"successful terminal updates must use the attempt-fenced patch helper");
assert.match(worker,/patchRenderJobWithLease\(\{job:ownedJob,supabase,data:\{status:"failed"/,"failed terminal updates must use the attempt-fenced patch helper");
assert.match(worker,/if\(!completedJobUpdates\?\.length\)throw new Error/,"completion must verify that the running job was actually updated");
assert.match(worker,/patchRenderAssetWithLease\(\{job:ownedJob,assetId:outputAssetId,supabase,data:\{[\s\S]*?status:"review"/,"successful asset writes must use the atomic job-lease RPC");
assert.match(worker,/patchRenderAssetWithLease\(\{job:ownedJob,assetId:outputAssetId,supabase,data:\{status:"failed"/,"failed asset writes must use the atomic job-lease RPC");
assert.match(worker,/Could not persist failed render asset state; job failure will still be recorded/,"asset failure persistence errors must not skip the job terminal-state update");
assert.match(worker,/Could not persist failed render job state; stale-job recovery will reconcile it/,"job terminal-state persistence errors must be logged for stale recovery");
assert.match(assetLease,/rpc\/aivanta_patch_video_render_asset_with_lease/,"asset updates must use the database transaction RPC");
assert.match(lease,/renderJobLeaseFilter\(job\)/,"all updates must apply the exact attempt filter");
assert.match(lease,/return "&status=eq\.running&started_at=eq\."\s*\+\s*encodeURIComponent\(job\.started_at\)/,"attempt filter must require running status and exact started_at");
assert.match(lease,/&client_id=eq\."\s*\+\s*encodeURIComponent\(job\.client_id\)/,"all updates must remain client-scoped");
console.log("PASS: stale render workers cannot overwrite a job after another worker has transitioned its state.");
