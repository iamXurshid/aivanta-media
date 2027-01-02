"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");

process.env.AIVANTA_RUNTIME_CONTEXT = "branch-deploy";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
process.env.ELEVENLABS_API_KEY = "test-provider-key";

let state;
const patchQueries = [];
const originalLoad = Module._load;
const originalFetch = global.fetch;
Module._load = function(request, parent, isMain) {
  if (request === "./_shared/runtime-supabase-guard") return { withRuntimeGuard: handler => handler };
  if (request === "./_shared/aivanta") return { rest };
  if (request === "./_shared/ai-cost-guard") return {
    getElevenLabsVideoRate: async (...args) => {
      state.order.push("rate"); state.rateCalls.push(args);
      if (state.rejectRate) { const error = new Error("No verified video rate."); error.status = 503; error.code = "ELEVENLABS_VIDEO_RATE_NOT_CONFIGURED"; throw error; }
      return { estimated_usd: 0.22 };
    },
    reserveAiCost: async (...args) => {
      state.order.push("cost"); state.costReserveCalls.push(args);
      if (state.rejectCost) { const error = new Error("AI cost budget exceeded."); error.status = 429; error.code = "COST_BUDGET_EXCEEDED"; throw error; }
      return { ok: true };
    },
    markAiCostUncertain: async (...args) => { state.order.push("uncertain"); state.uncertainCalls.push(args); return { ok: true }; },
    releaseAiCost: async (...args) => { state.costReleaseCalls.push(args); return { ok: true }; }
  };
  if (request === "./_shared/usage-limits") return {
    reserveUsage: async (...args) => {
      state.order.push("quota"); state.reserveCalls.push(args);
      if (state.rejectQuota) {
        const error = new Error("Plan limit reached.");
        error.status = 429;
        error.code = "limit_exceeded";
        throw error;
      }
      return { ok: true };
    },
    releaseUsage: async (...args) => {
      state.releaseCalls.push(args);
      return { ok: true };
    }
  };
  return originalLoad.call(this, request, parent, isMain);
};

function freshState(rejectQuota = false, rejectRate = false, rejectCost = false, providerFailure = null) {
  state = {
    rejectQuota, rejectRate, rejectCost, providerFailure,
    order: [], rateCalls: [], costReserveCalls: [], uncertainCalls: [], costReleaseCalls: [],
    reserveCalls: [],
    releaseCalls: [],
    providerCalls: 0,
    sceneCreateCalls: 0,
    sceneCreateAssignments: [],
    batch: {
      id: "batch-1", status: "queued", next_index: 0, submitted_count: 0,
      current_job_id: null, scene_numbers: [1], plan_asset_id: "plan-1",
      client_id: "client-1", created_by: "user-1"
    },
    asset: null,
    job: null
  };
}

async function rest(path, options = {}) {
  const method = options.method || "GET";
  if (method === "PATCH") patchQueries.push(path);
  if (path.startsWith("video_generation_batches?status=eq.running")) return [];
  if (path.startsWith("video_generation_batches?status=eq.queued")) {
    return state.batch.status === "queued" ? [{ ...state.batch }] : [];
  }
  if (path.startsWith("video_generation_batches?id=eq.batch-1&client_id=eq.client-1&status=eq.queued") && method === "PATCH") {
    state.batch = { ...state.batch, ...JSON.parse(options.body) };
    return [{ ...state.batch }];
  }
  if (path.startsWith("video_generation_batches?id=eq.batch-1&client_id=eq.client-1&select=*&limit=1")) return [{ ...state.batch }];
  if (path.startsWith("brand_assets?id=eq.plan-1")) {
    return [{
      id: "plan-1", title: "Demo campaign",
      metadata: { video_plan: { format: "reels", scenes: [{
        scene_number: 1, image_or_video_prompt: "A classroom scene", duration_seconds: 5
      }] } }
    }];
  }
  if (path.startsWith("creative_generation_jobs?client_id=")) return [];
  if (path === "rpc/aivanta_create_video_batch_scene_with_lease" && method === "POST") {
    state.sceneCreateCalls += 1;
    const args = JSON.parse(options.body);
    if (state.batch.status !== "running" || state.batch.client_id !== args.p_client_id ||
        state.batch.lease_expires_at !== args.p_lease_expires_at ||
        state.batch.current_job_id !== null || Date.parse(state.batch.lease_expires_at) <= Date.now()) {
      return { lease_lost: true };
    }
    state.asset = { id: "asset-1", client_id: args.p_client_id, ...args.p_asset };
    state.job = { id: "job-1", client_id: args.p_client_id, asset_id: "asset-1",
      parent_asset_id: "plan-1", scene_number: args.p_scene_number, batch_id: args.p_batch_id,
      ...args.p_job };
    state.asset.metadata = { ...state.asset.metadata, job_id: state.job.id };
    state.batch.current_job_id = state.job.id;
    state.sceneCreateAssignments.push(state.batch.current_job_id);
    return { asset: { ...state.asset }, job: { ...state.job }, reused: false };
  }
  if (path.startsWith("workspace_clients?")) return [{ workspace_id: "workspace-1" }];
  if (path.startsWith("creative_generation_jobs?id=eq.job-1&client_id=eq.client-1") && method === "PATCH") {
    state.job = { ...state.job, ...JSON.parse(options.body) };
    return [{ ...state.job }];
  }
  if (path.startsWith("brand_assets?id=eq.asset-1&client_id=eq.client-1") && method === "PATCH") {
    state.asset = { ...state.asset, ...JSON.parse(options.body) };
    return [{ ...state.asset }];
  }
  if (path === "rpc/aivanta_patch_video_batch_job_with_lease" && method === "POST") {
    const args = JSON.parse(options.body);
    if (state.batch.status !== "running" || state.batch.current_job_id !== args.p_job_id ||
        state.batch.lease_expires_at !== args.p_lease_expires_at ||
        state.batch.client_id !== args.p_client_id ||
        state.job?.id !== args.p_job_id || state.job?.batch_id !== args.p_batch_id) return false;
    state.job = { ...state.job, ...args.p_patch };
    return true;
  }
  if (path === "rpc/aivanta_patch_video_batch_asset_with_lease" && method === "POST") {
    const args = JSON.parse(options.body);
    if (state.batch.status !== "running" || state.batch.current_job_id !== args.p_job_id ||
        state.batch.lease_expires_at !== args.p_lease_expires_at ||
        state.batch.client_id !== args.p_client_id ||
        state.job?.id !== args.p_job_id || state.job?.asset_id !== args.p_asset_id ||
        state.job?.batch_id !== args.p_batch_id || state.asset?.metadata?.batch_id !== args.p_batch_id) return false;
    if (state.asset.metadata.job_id && state.asset.metadata.job_id !== args.p_job_id) return false;
    state.asset = { ...state.asset, ...args.p_patch };
    return true;
  }
  if (path === "rpc/aivanta_patch_video_batch_with_lease" && method === "POST") {
    const args = JSON.parse(options.body);
    if (state.batch.status !== "running" || state.batch.id !== args.p_batch_id ||
        state.batch.client_id !== args.p_client_id ||
        state.batch.lease_expires_at !== args.p_lease_expires_at ||
        (state.batch.current_job_id || null) !== (args.p_expected_job_id || null)) return false;
    if (args.p_mode === "active" && Date.parse(state.batch.lease_expires_at) <= Date.now()) return false;
    if (args.p_mode === "recovery" && Date.parse(state.batch.lease_expires_at) > Date.now()) return false;
    state.batch = { ...state.batch, ...args.p_patch };
    return true;
  }
  throw new Error("Unexpected mocked Supabase request: " + method + " " + path);
}

global.fetch = async (url, options = {}) => {
  if (String(url).startsWith("https://api.elevenlabs.io/")) {
    state.order.push("provider");
    state.providerCalls += 1;
    assert.equal(options.method, "POST");
    if (state.providerFailure === "network") throw new Error("network timeout");
    if (state.providerFailure === "rejected") return new Response(JSON.stringify({ message: "Rejected" }), { status: 400 });
    return new Response(JSON.stringify({ id: "provider-job-1", status: "pending" }), { status: 200 });
  }
  throw new Error("Unexpected network request: " + url);
};

const creativeStudioSource = fs.readFileSync(require.resolve("../netlify/functions/creative-studio"), "utf8");
assert.ok(creativeStudioSource.includes('"&client_id=eq."+encodeURIComponent(clientId)+"&status=eq."+batch.status'),
  "video batch pause/resume updates must stay scoped to the selected client");
assert.ok(creativeStudioSource.includes("!Array.isArray(changed)||changed.length!==1"),
  "video batch pause/resume must confirm exactly one persisted row before reporting success");

const creativeStudioSource = fs.readFileSync(require.resolve("../netlify/functions/creative-studio"), "utf8");
assert.ok(creativeStudioSource.includes("async function dbPatchClient(table,id,clientId,data)"), "scene status updates must be scoped to the owning client and confirm one returned row");
assert.ok(creativeStudioSource.includes('"&client_id=eq."+encodeURIComponent(clientId),{method:"PATCH"'), "creative scene updates must include client ownership");
assert.ok(creativeStudioSource.includes('"&status=eq.failed",{method:"PATCH"'), "final render retries must use a failed-state compare-and-set");
assert.ok(creativeStudioSource.includes("if(!Array.isArray(jobSaved)||jobSaved.length!==1)"), "render retry must not report success unless the job transition is confirmed");
assert.ok(creativeStudioSource.includes('await dbPatchClient("brand_assets",planId,clientId,{metadata:{...metadata,video_plan:updatedPlan'), "video timeline edits must confirm the client-owned plan update");
assert.ok(creativeStudioSource.includes('const saved=await dbPatchClient("brand_assets",id,clientId,{status,updated_at:'), "asset approval must confirm the client-owned database update before success");
assert.ok(creativeStudioSource.includes('await dbPatchClient("brand_assets",output.id,clientId,{metadata:{media_type:"video/mp4",parent_asset_id:planId,render_status:"queued"'), "final render queueing must confirm its output asset metadata update");

const { handler } = require("../netlify/functions/video-batch-worker");

(async () => {
  try {
    freshState(false);
    let response = await handler();
    assert.equal(response.statusCode, 200);
    assert.equal(state.reserveCalls.length, 1, "one quota reservation is required per scene");
    assert.deepEqual(state.reserveCalls[0], ["workspace-1", "monthly_videos", 1, "plan-1:scene:1"]);
    assert.equal(state.sceneCreateCalls, 1, "scene asset and job must be created in one atomic RPC");
    assert.deepEqual(state.sceneCreateAssignments, ["job-1"], "the job must be attached to the batch inside that same transaction");
    assert.equal(state.asset.metadata.job_id, "job-1", "the asset must be linked to its job before provider submission");
    assert.equal(state.providerCalls, 1, "provider must be called only after quota and USD cost reservation");
    assert.equal(state.rateCalls.length, 1, "exact provider price tuple must be checked");
    assert.equal(state.costReserveCalls.length, 1, "workspace USD budget must be reserved");
    assert.equal(state.uncertainCalls.length, 1, "accepted provider charge remains uncertain until billing reconciliation");
    assert.deepEqual(state.order, ["quota", "rate", "cost", "provider", "uncertain"]);
    assert.deepEqual(state.costReserveCalls[0].slice(0, 3), ["workspace-1", "creative-video-scene:job-1", 0.22]);
    assert.equal(state.releaseCalls.length, 0, "successful provider submission keeps quota reserved");
    assert.equal(state.job.status, "running");
    assert.equal(state.job.provider_job_id, "provider-job-1");
    assert.equal(state.batch.status, "completed");
    assert.equal(state.batch.submitted_count, 1);
    assert.ok(patchQueries.length > 0 && patchQueries.every(query => query.includes("&client_id=eq.client-1")),
      "every video batch, asset and job update must include the owning client ID");

    freshState(true);
    response = await handler();
    assert.equal(response.statusCode, 200);
    assert.equal(state.reserveCalls.length, 1);
    assert.equal(state.providerCalls, 0, "quota rejection must prevent paid provider dispatch");
    assert.equal(state.rateCalls.length, 0, "provider price lookup must not happen after quota rejection");
    assert.equal(state.costReserveCalls.length, 0, "USD cost must not be reserved after quota rejection");
    assert.equal(state.releaseCalls.length, 1, "failed reservation cleanup is idempotently attempted");
    assert.equal(state.job.status, "failed");
    assert.equal(state.batch.status, "failed");

    freshState(false, true);
    response = await handler();
    assert.equal(response.statusCode, 200);
    assert.equal(state.rateCalls.length, 1);
    assert.equal(state.costReserveCalls.length, 0);
    assert.equal(state.providerCalls, 0, "missing exact price must fail closed before provider dispatch");
    assert.equal(state.releaseCalls.length, 1, "quota reservation is released when price is missing");

    freshState(false, false, true);
    response = await handler();
    assert.equal(response.statusCode, 200);
    assert.equal(state.costReserveCalls.length, 1);
    assert.equal(state.providerCalls, 0, "workspace budget rejection must prevent provider dispatch");
    assert.equal(state.releaseCalls.length, 1, "video quota is released when cost budget rejects");

    freshState(false, false, false, "rejected");
    response = await handler();
    assert.equal(response.statusCode, 200);
    assert.equal(state.providerCalls, 1);
    assert.equal(state.costReleaseCalls.length, 1, "definitive provider rejection releases the pre-dispatch cost reservation");
    assert.equal(state.releaseCalls.length, 1, "definitive provider rejection releases video quota");
    assert.equal(state.batch.status, "failed");

    freshState(false, false, false, "network");
    response = await handler();
    assert.equal(response.statusCode, 200);
    assert.equal(state.providerCalls, 1);
    assert.equal(state.costReleaseCalls.length, 0, "ambiguous provider outcome must not release cost reservation");
    assert.equal(state.releaseCalls.length, 0, "ambiguous provider outcome must not refund video quota");
    assert.equal(state.uncertainCalls.length, 1);
    assert.equal(state.batch.status, "paused", "ambiguous provider outcome pauses batch for reconciliation");
    console.log("Video batch integration tests passed: quota + USD reservation before provider, missing-rate/budget fail-closed, definitive rejection release and uncertain-outcome retention.");
  } finally {
    Module._load = originalLoad;
    global.fetch = originalFetch;
  }
})().catch(error => {
  Module._load = originalLoad;
  global.fetch = originalFetch;
  console.error(error);
  process.exitCode = 1;
});
