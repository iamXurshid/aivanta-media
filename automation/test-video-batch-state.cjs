"use strict";
const assert = require("node:assert/strict");
const { advanceBatchState } = require("./video-batch-state.cjs");

(async () => {
  const batch = {
    id: "batch-1",
    client_id: "client-1",
    status: "running",
    lease_expires_at: "2026-12-27T10:05:00.000Z",
    current_job_id: "job-1",
    next_index: 0,
    submitted_count: 0,
    scene_numbers: [1, 2]
  };
  let live = { ...batch };
  const filters = [];
  const patch = async (table, id, clientId, data, conditions) => {
    assert.equal(table, "video_generation_batches");
    assert.equal(id, "batch-1");
    assert.equal(clientId, "client-1");
    filters.push(conditions);
    if (live.status !== "running" || live.current_job_id !== "job-1") return [];
    live = { ...live, ...data };
    return [{ ...live }];
  };

  const first = await advanceBatchState({ batch, job: { id: "job-1" }, patch });
  const stale = await advanceBatchState({ batch, job: { id: "job-1" }, patch });
  assert.equal(first, true, "the current worker should advance the batch");
  assert.equal(stale, false, "a duplicate/stale worker must not advance the same scene twice");
  assert.equal(live.next_index, 1);
  assert.equal(live.submitted_count, 1);
  assert.equal(live.status, "queued");
  assert.equal(live.current_job_id, null);
  assert.ok(filters.every(value => value.includes("&status=eq.running&current_job_id=eq.job-1&lease_expires_at=eq.2026-12-27T10%3A05%3A00.000Z")));

  const wrongJob = await advanceBatchState({
    batch: { ...batch, current_job_id: "job-2" },
    job: { id: "job-2" },
    patch
  });
  assert.equal(wrongJob, false, "a worker for a different job must not advance the batch");
  assert.equal(live.next_index, 1, "a stale job must not change progress");
  console.log("Video batch state tests passed: compare-and-set prevents duplicate scene advancement.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
