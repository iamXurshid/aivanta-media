"use strict";

function renderJobLeaseFilter(job) {
  if (!job?.id || !job?.client_id || !job?.started_at) {
    throw new Error("Video render job attempt token is required.");
  }
  return "&status=eq.running&started_at=eq." + encodeURIComponent(job.started_at);
}

async function patchRenderJobWithLease({ job, supabase, data }) {
  if (typeof supabase !== "function" || !data || typeof data !== "object") {
    throw new Error("Video render job update requires a Supabase patch function and data.");
  }
  const query = "creative_generation_jobs?id=eq." + encodeURIComponent(job.id) +
    "&client_id=eq." + encodeURIComponent(job.client_id) + renderJobLeaseFilter(job);
  return supabase(query, { method: "PATCH", body: JSON.stringify(data) });
}

module.exports = { renderJobLeaseFilter, patchRenderJobWithLease };
