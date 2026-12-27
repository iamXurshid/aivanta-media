"use strict";

async function patchRenderAssetWithLease({ job, assetId, supabase, data }) {
  if (!job?.id || !job?.client_id || !job?.started_at || !assetId ||
      typeof supabase !== "function" || !data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Video render asset update requires an owned job attempt, asset ID, patch data and Supabase function.");
  }
  const result = await supabase("rpc/aivanta_patch_video_render_asset_with_lease", {
    method: "POST",
    body: JSON.stringify({
      p_job_id: job.id,
      p_client_id: job.client_id,
      p_asset_id: assetId,
      p_started_at: job.started_at,
      p_patch: data
    })
  });
  return result === true ? [{ id: assetId }] : [];
}

module.exports = { patchRenderAssetWithLease };
