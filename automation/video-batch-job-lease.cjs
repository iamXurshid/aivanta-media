"use strict";

async function patchBatchJobWithLease({ batch, jobId, supabase, data }) {
  if (!batch?.id || !batch?.client_id || batch.status !== "running" ||
      !batch.lease_expires_at || !jobId || typeof supabase !== "function" ||
      !data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Video batch job update requires the active batch lease, job, patch and Supabase function.");
  }
  const result = await supabase("rpc/aivanta_patch_video_batch_job_with_lease", {
    method: "POST",
    body: JSON.stringify({
      p_batch_id: batch.id,
      p_client_id: batch.client_id,
      p_job_id: jobId,
      p_lease_expires_at: batch.lease_expires_at,
      p_patch: data
    })
  });
  return result === true;
}

module.exports = { patchBatchJobWithLease };
