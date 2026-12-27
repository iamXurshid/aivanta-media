"use strict";
const assert = require("node:assert/strict");

process.env.AIVANTA_RUNTIME_CONTEXT = "production";
process.env.SUPABASE_URL = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";

const jobs = [
  { id: "job-no-cost", asset_id: "asset-no-cost", client_id: "123e4567-e89b-42d3-a456-426614174000", request: { render_attempt: 1 }, started_at: "2026-12-27T10:00:00.000Z" },
  { id: "job-uncertain", asset_id: "asset-uncertain", client_id: "123e4567-e89b-42d3-a456-426614174000", request: { render_attempt: 1 }, started_at: "2026-12-27T10:00:00.000Z" },
  { id: "job-settled", asset_id: "asset-settled", client_id: "123e4567-e89b-42d3-a456-426614174000", request: { render_attempt: 2 }, started_at: "2026-12-27T10:00:00.000Z" },
  { id: "job-released", asset_id: "asset-released", client_id: "123e4567-e89b-42d3-a456-426614174000", request: { render_attempt: 1 }, started_at: "2026-12-27T10:00:00.000Z" },
  { id: "job-query-error", asset_id: "asset-query-error", client_id: "123e4567-e89b-42d3-a456-426614174000", request: { render_attempt: 1 }, started_at: "2026-12-27T10:00:00.000Z" },
  { id: "job-complete", asset_id: "asset-complete", client_id: "123e4567-e89b-42d3-a456-426614174000", request: { render_attempt: 1 }, started_at: "2026-12-27T10:00:00.000Z" }
];
const updates = new Map();
const eventQueries = [];
const assetQueries = [];
const jobPatchQueries = [];
let staleJobQuery = "";

global.fetch = async (input, options = {}) => {
  const url = String(input);
  const method = options.method || "GET";
  if (url.includes("/rest/v1/creative_generation_jobs?operation=eq.video_render")) {
    staleJobQuery = url;
    return new Response(JSON.stringify(jobs), { status: 200 });
  }
  if (url.includes("/rest/v1/brand_assets?id=eq.")) {
    assetQueries.push(url);
    if (url.includes("asset-complete")) return new Response(JSON.stringify([{ id: "asset-complete", status: "review", storage_path: "123e4567-e89b-42d3-a456-426614174000/video-renders/final.mp4", metadata: { job_id: "job-complete", media_type: "video/mp4", render_status: "review" } }]), { status: 200 });
    if (url.includes("asset-no-cost")) return new Response(JSON.stringify([{ id: "asset-no-cost", status: "review", storage_path: "123e4567-e89b-42d3-a456-426614174000/video-renders/old.mp4", metadata: { job_id: "previous-job", media_type: "video/mp4", render_status: "review" } }]), { status: 200 });
    return new Response(JSON.stringify([]), { status: 200 });
  }
  if (url.includes("/rest/v1/workspace_clients?")) {
    assert.ok(url.includes("select=workspace_id"));
    return new Response(JSON.stringify([{ workspace_id: "ws-test" }]), { status: 200 });
  }
  if (url.includes("/rest/v1/workspace_ai_cost_events?")) {
    eventQueries.push(url);
    if (url.includes("job-query-error")) return new Response(JSON.stringify({ message: "simulated query failure" }), { status: 500 });
    if (url.includes("job-uncertain")) return new Response(JSON.stringify([{ reference_key: "creative-video-render:job-uncertain:attempt:1", status: "uncertain" }]), { status: 200 });
    if (url.includes("job-settled")) return new Response(JSON.stringify([{ reference_key: "creative-video-render:job-settled:attempt:2", status: "settled" }]), { status: 200 });
    if (url.includes("job-released")) return new Response(JSON.stringify([{ reference_key: "creative-video-render:job-released:attempt:1", status: "released" }]), { status: 200 });
    return new Response(JSON.stringify([]), { status: 200 });
  }
  if (method === "PATCH" && url.includes("/rest/v1/creative_generation_jobs?id=eq.")) {
    jobPatchQueries.push(url);
    const match = url.match(/creative_generation_jobs\?id=eq\.([^&]+)/);
    const id = decodeURIComponent(match?.[1] || "");
    updates.set(id, JSON.parse(options.body || "{}"));
    return new Response(JSON.stringify([]), { status: 200 });
  }
  throw new Error("Unexpected test fetch: " + method + " " + url);
};

(async () => {
  const { recoverExpiredJobs } = await import("../automation/video-render-worker.mjs");
  await recoverExpiredJobs();

  assert.equal(updates.get("job-no-cost")?.status, "queued", "a stale asset from another render job must not be mistaken for this job output");
  assert.equal(updates.get("job-no-cost")?.provider_status, "requeued_after_worker_timeout");
  assert.equal(updates.get("job-uncertain")?.status, "failed", "uncertain charges must block automatic retry");
  assert.equal(updates.get("job-uncertain")?.provider_status, "cost_reconciliation_required_after_worker_timeout");
  assert.equal(updates.get("job-settled")?.status, "failed", "settled provider charges must block automatic duplicate render");
  assert.equal(updates.get("job-settled")?.provider_status, "cost_reconciliation_required_after_worker_timeout");
  assert.equal(updates.get("job-released")?.status, "queued", "a definitively released prior reservation can be retried");
  assert.equal(updates.get("job-query-error")?.status, "failed", "failure to verify cost history must fail closed");
  assert.equal(updates.get("job-query-error")?.provider_status, "cost_reconciliation_required");
  assert.equal(updates.get("job-complete")?.status, "completed", "an uploaded output is reconciled without re-rendering");
  assert.ok(staleJobQuery.includes("&status=eq.running") && staleJobQuery.includes("started_at=lt."), "recovery must only scan stale running attempts with a captured attempt token");
  assert.ok(assetQueries.length === jobs.length && assetQueries.every(url => url.includes("&client_id=eq.123e4567-e89b-42d3-a456-426614174000&")),
    "recovery must verify output assets inside the owning client workspace");
  assert.ok(jobPatchQueries.length === jobs.length && jobPatchQueries.every(url => url.includes("&client_id=eq.123e4567-e89b-42d3-a456-426614174000") && url.includes("&status=eq.running") && url.includes("&started_at=eq.2026-12-27T10%3A00%3A00.000Z")),
    "every stale recovery update must be scoped to the exact running worker attempt");
  assert.ok(eventQueries.every(url => url.includes("workspace_id=eq.ws-test")), "cost history lookup must use the workspace resolved from client_id");
  assert.ok(eventQueries.some(url => url.includes("reference_key=like.*job-uncertain*")),
    "recovery must check all render and TTS cost events across every attempt");
  console.log("PASS: stale video render recovery blocks duplicate charges and only requeues safe attempts.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
