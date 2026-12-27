"use strict";
const assert = require("node:assert/strict");
const { patchRenderAssetWithLease } = require("./video-render-asset-lease.cjs");

const job = { id: "job-1", client_id: "client-1", started_at: "2026-12-27T10:00:00.000Z" };
const patch = { status: "review", storage_path: "client-1/video-renders/final.mp4", provider: "ffmpeg", metadata: { job_id: "job-1", render_status: "review" } };

(async () => {
  let captured;
  const rows = await patchRenderAssetWithLease({
    job, assetId: "asset-1", data: patch,
    supabase: async (resource, options) => {
      captured = { resource, options };
      return true;
    }
  });
  assert.deepEqual(rows, [{ id: "asset-1" }]);
  assert.equal(captured.resource, "rpc/aivanta_patch_video_render_asset_with_lease");
  assert.equal(captured.options.method, "POST");
  assert.deepEqual(JSON.parse(captured.options.body), {
    p_job_id: job.id, p_client_id: job.client_id, p_asset_id: "asset-1",
    p_started_at: job.started_at, p_patch: patch
  });

  const staleRows = await patchRenderAssetWithLease({
    job, assetId: "asset-1", data: patch, supabase: async () => false
  });
  assert.deepEqual(staleRows, [], "a stale attempt must not write its asset state");

  await assert.rejects(() => patchRenderAssetWithLease({
    job: { ...job, started_at: null }, assetId: "asset-1", data: patch, supabase: async () => true
  }), /owned job attempt/);
  console.log("PASS: render asset writes require the atomic current-attempt RPC.");
})().catch(error => { console.error(error); process.exitCode = 1; });
