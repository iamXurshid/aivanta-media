"use strict";
const { patchBatchWithLease } = require("./video-batch-lease.cjs");

async function advanceBatchState({ batch, job, supabase, mode = "active" }) {
  if (!batch?.id || !batch?.client_id || !batch?.lease_expires_at ||
      !job?.id || typeof supabase !== "function" || !["active", "recovery"].includes(mode)) {
    throw new Error("Video batch advance requires a batch, owning job, lease mode and Supabase function.");
  }
  const next = Number(batch.next_index) + 1;
  const submitted = Number(batch.submitted_count) + 1;
  const sceneCount = Array.isArray(batch.scene_numbers) ? batch.scene_numbers.length : 0;
  if (!Number.isInteger(next) || !Number.isInteger(submitted) || next > sceneCount) {
    throw new Error("Video batch progress is invalid.");
  }
  const done = next >= sceneCount;
  return patchBatchWithLease({
    batch,
    supabase,
    mode,
    expectedJobId: job.id,
    data: {
      next_index: next,
      submitted_count: submitted,
      current_job_id: null,
      status: done ? "completed" : "queued",
      lease_expires_at: null,
      last_error: null,
      updated_at: new Date().toISOString()
    }
  });
}

module.exports = { advanceBatchState };
