"use strict";

async function advanceBatchState({ batch, job, patch }) {
  if (!batch?.id || !batch?.client_id || !batch?.lease_expires_at || !job?.id || typeof patch !== "function") {
    throw new Error("Video batch advance requires a batch, owning job and patch function.");
  }
  const next = Number(batch.next_index) + 1;
  const submitted = Number(batch.submitted_count) + 1;
  const sceneCount = Array.isArray(batch.scene_numbers) ? batch.scene_numbers.length : 0;
  if (!Number.isInteger(next) || !Number.isInteger(submitted) || next > sceneCount) {
    throw new Error("Video batch progress is invalid.");
  }
  const done = next >= sceneCount;
  const rows = await patch(
    "video_generation_batches",
    batch.id,
    batch.client_id,
    {
      next_index: next,
      submitted_count: submitted,
      current_job_id: null,
      status: done ? "completed" : "queued",
      lease_expires_at: null,
      last_error: null,
      updated_at: new Date().toISOString()
    },
    "&status=eq.running&current_job_id=eq." + encodeURIComponent(job.id) + "&lease_expires_at=eq." + encodeURIComponent(batch.lease_expires_at || "")
  );
  // The current-job/status predicate is a compare-and-set lease. Only one
  // worker (including stale-lease recovery) may advance this scene.
  return Array.isArray(rows) && rows.length > 0;
}

module.exports = { advanceBatchState };
