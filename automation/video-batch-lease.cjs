"use strict";

function leaseFilter(batch) {
  if (!batch?.lease_expires_at) {
    throw new Error("Video batch lease token is required.");
  }
  return "&status=eq.running&lease_expires_at=eq." + encodeURIComponent(batch.lease_expires_at);
}

async function patchBatchWithLease({ batch, patch, data }) {
  if (!batch?.id || !batch?.client_id || typeof patch !== "function") {
    throw new Error("Video batch lease update requires batch ownership and patch function.");
  }
  const rows = await patch(
    "video_generation_batches",
    batch.id,
    batch.client_id,
    data,
    leaseFilter(batch)
  );
  return Array.isArray(rows) && rows.length > 0;
}

async function renewBatchLease({ batch, patch, now = Date.now(), leaseMs = 5 * 60 * 1000 }) {
  const expiry = Date.parse(batch?.lease_expires_at || "");
  if (!Number.isFinite(expiry) || expiry <= now) return null;
  const nextExpiry = new Date(now + leaseMs).toISOString();
  const ok = await patchBatchWithLease({
    batch,
    patch,
    data: { lease_expires_at: nextExpiry, updated_at: new Date(now).toISOString() }
  });
  return ok ? { ...batch, lease_expires_at: nextExpiry } : null;
}

module.exports = { leaseFilter, patchBatchWithLease, renewBatchLease };
