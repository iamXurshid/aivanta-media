"use strict";

async function patchBatchWithLease({ batch, supabase, data, mode = "active", expectedJobId = null }) {
  if (!batch?.id || !batch?.client_id || batch.status !== "running" ||
      !batch.lease_expires_at || typeof supabase !== "function" ||
      !data || typeof data !== "object" || Array.isArray(data) ||
      !["active", "recovery"].includes(mode)) {
    throw new Error("Video batch update requires an owned running batch, lease, mode, patch and Supabase function.");
  }
  const result = await supabase("rpc/aivanta_patch_video_batch_with_lease", {
    method: "POST",
    body: JSON.stringify({
      p_batch_id: batch.id,
      p_client_id: batch.client_id,
      p_lease_expires_at: batch.lease_expires_at,
      p_expected_job_id: expectedJobId,
      p_mode: mode,
      p_patch: data
    })
  });
  return result === true;
}

async function renewBatchLease({ batch, supabase, now = Date.now(), leaseMs = 5 * 60 * 1000 }) {
  const expiry = Date.parse(batch?.lease_expires_at || "");
  if (!Number.isFinite(expiry) || expiry <= now) return null;
  const nextExpiry = new Date(now + leaseMs).toISOString();
  const ok = await patchBatchWithLease({
    batch,
    supabase,
    mode: "active",
    expectedJobId: batch.current_job_id || null,
    data: { lease_expires_at: nextExpiry, updated_at: new Date(now).toISOString() }
  });
  return ok ? { ...batch, lease_expires_at: nextExpiry } : null;
}

module.exports = { patchBatchWithLease, renewBatchLease };
