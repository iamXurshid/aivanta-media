"use strict";
const assert = require("node:assert/strict");
const { leaseFilter, patchBatchWithLease, renewBatchLease } = require("./video-batch-lease.cjs");

(async () => {
  const batch = {
    id: "batch-1",
    client_id: "client-1",
    status: "running",
    lease_expires_at: "2026-12-27T10:05:00.000Z"
  };
  assert.equal(
    leaseFilter(batch),
    "&status=eq.running&lease_expires_at=eq.2026-12-27T10%3A05%3A00.000Z"
  );

  let currentLease = batch.lease_expires_at;
  const calls = [];
  const patch = async (table, id, clientId, data, conditions) => {
    calls.push({ table, id, clientId, data, conditions });
    if (conditions !== leaseFilter({ ...batch, lease_expires_at: currentLease })) return [];
    currentLease = data.lease_expires_at || currentLease;
    return [{ id }];
  };

  assert.equal(await patchBatchWithLease({ batch, patch, data: { status: "paused" } }), true);
  assert.ok(calls[0].conditions.includes("status=eq.running"));
  assert.ok(calls[0].conditions.includes("lease_expires_at=eq."));

  currentLease = "2026-12-27T10:06:00.000Z";
  assert.equal(await patchBatchWithLease({ batch, patch, data: { status: "queued" } }), false,
    "stale recovery must not overwrite a batch after another worker changed its lease");

  currentLease = batch.lease_expires_at;
  const renewed = await renewBatchLease({ batch, patch, now: Date.parse("2026-12-27T10:01:00.000Z") });
  assert.equal(renewed.lease_expires_at, "2026-12-27T10:06:00.000Z");
  assert.equal(calls.at(-1).data.lease_expires_at, "2026-12-27T10:06:00.000Z");

  const expired = await renewBatchLease({ batch, patch, now: Date.parse("2026-12-27T10:05:00.000Z") });
  assert.equal(expired, null, "an expired worker must not renew its lease");
  console.log("Video batch lease tests passed: compare-and-set recovery and live lease renewal.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
