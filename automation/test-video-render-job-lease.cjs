"use strict";
const assert = require("node:assert/strict");
const { renderJobLeaseFilter, patchRenderJobWithLease } = require("./video-render-job-lease.cjs");

const job = {
  id: "job-1",
  client_id: "client-1",
  started_at: "2026-12-27T10:00:00.000Z"
};

assert.equal(
  renderJobLeaseFilter(job),
  "&status=eq.running&started_at=eq.2026-12-27T10%3A00%3A00.000Z",
  "the worker attempt timestamp must be part of the compare-and-set filter"
);
assert.throws(() => renderJobLeaseFilter({ ...job, started_at: null }), /attempt token is required/);

(async () => {
  let captured = null;
  const supabase = async (resource, options) => {
    captured = { resource, options };
    return [{ id: job.id }];
  };
  const rows = await patchRenderJobWithLease({ job, supabase, data: { status: "completed" } });
  assert.equal(rows.length, 1);
  assert.ok(captured.resource.includes("&client_id=eq.client-1"));
  assert.ok(captured.resource.includes("&status=eq.running"));
  assert.ok(captured.resource.includes("&started_at=eq.2026-12-27T10%3A00%3A00.000Z"));
  assert.equal(captured.options.method, "PATCH");
  assert.deepEqual(JSON.parse(captured.options.body), { status: "completed" });

  let staleWrite = false;
  await patchRenderJobWithLease({
    job,
    supabase: async (resource) => {
      assert.ok(resource.includes("started_at=eq."));
      return [];
    },
    data: { status: "failed" }
  }).then(result => { staleWrite = result.length > 0; });
  assert.equal(staleWrite, false, "a replaced attempt must not update the newer job state");
  console.log("PASS: video render job writes are fenced by the exact running attempt.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
