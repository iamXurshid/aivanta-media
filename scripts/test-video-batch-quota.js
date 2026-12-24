"use strict";
const assert = require("node:assert/strict");
const Module = require("node:module");

process.env.AIVANTA_RUNTIME_CONTEXT = "branch-deploy";
process.env.SUPABASE_URL = "https://avzwtwbwzbzsbaknpoxm.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
process.env.ELEVENLABS_API_KEY = "test-provider-key";

let state;
const originalLoad = Module._load;
const originalFetch = global.fetch;
Module._load = function(request, parent, isMain) {
  if (request === "./_shared/runtime-supabase-guard") return { withRuntimeGuard: handler => handler };
  if (request === "./_shared/aivanta") return { rest };
  if (request === "./_shared/usage-limits") return {
    reserveUsage: async (...args) => {
      state.reserveCalls.push(args);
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

function freshState(rejectQuota = false) {
  state = {
    rejectQuota,
    reserveCalls: [],
    releaseCalls: [],
    providerCalls: 0,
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
  if (path.startsWith("video_generation_batches?status=eq.running")) return [];
  if (path.startsWith("video_generation_batches?status=eq.queued")) {
    return state.batch.status === "queued" ? [{ ...state.batch }] : [];
  }
  if (path.startsWith("video_generation_batches?id=eq.batch-1&status=eq.queued") && method === "PATCH") {
    state.batch = { ...state.batch, ...JSON.parse(options.body) };
    return [{ ...state.batch }];
  }
  if (path.startsWith("video_generation_batches?id=eq.batch-1&select=*&limit=1")) return [{ ...state.batch }];
  if (path.startsWith("brand_assets?id=eq.plan-1")) {
    return [{
      id: "plan-1", title: "Demo campaign",
      metadata: { video_plan: { format: "reels", scenes: [{
        scene_number: 1, image_or_video_prompt: "A classroom scene", duration_seconds: 5
      }] } }
    }];
  }
  if (path.startsWith("creative_generation_jobs?client_id=")) return [];
  if (path === "brand_assets" && method === "POST") {
    state.asset = { id: "asset-1", ...JSON.parse(options.body) };
    return [{ ...state.asset }];
  }
  if (path === "creative_generation_jobs" && method === "POST") {
    state.job = { id: "job-1", ...JSON.parse(options.body) };
    return [{ ...state.job }];
  }
  if (path.startsWith("workspace_clients?")) return [{ workspace_id: "workspace-1" }];
  if (path.startsWith("creative_generation_jobs?id=eq.job-1") && method === "PATCH") {
    state.job = { ...state.job, ...JSON.parse(options.body) };
    return [{ ...state.job }];
  }
  if (path.startsWith("brand_assets?id=eq.asset-1") && method === "PATCH") {
    state.asset = { ...state.asset, ...JSON.parse(options.body) };
    return [{ ...state.asset }];
  }
  if (path.startsWith("video_generation_batches?id=eq.batch-1") && method === "PATCH") {
    state.batch = { ...state.batch, ...JSON.parse(options.body) };
    return [{ ...state.batch }];
  }
  throw new Error("Unexpected mocked Supabase request: " + method + " " + path);
}

global.fetch = async (url, options = {}) => {
  if (String(url).startsWith("https://api.elevenlabs.io/")) {
    state.providerCalls += 1;
    assert.equal(options.method, "POST");
    return new Response(JSON.stringify({ id: "provider-job-1", status: "pending" }), { status: 200 });
  }
  throw new Error("Unexpected network request: " + url);
};

const { handler } = require("../netlify/functions/video-batch-worker");

(async () => {
  try {
    freshState(false);
    let response = await handler();
    assert.equal(response.statusCode, 200);
    assert.equal(state.reserveCalls.length, 1, "one quota reservation is required per scene");
    assert.deepEqual(state.reserveCalls[0], ["workspace-1", "monthly_videos", 1, "plan-1:scene:1"]);
    assert.equal(state.providerCalls, 1, "provider must be called only after quota reservation");
    assert.equal(state.releaseCalls.length, 0, "successful provider submission keeps quota reserved");
    assert.equal(state.job.status, "running");
    assert.equal(state.job.provider_job_id, "provider-job-1");
    assert.equal(state.batch.status, "completed");
    assert.equal(state.batch.submitted_count, 1);

    freshState(true);
    response = await handler();
    assert.equal(response.statusCode, 200);
    assert.equal(state.reserveCalls.length, 1);
    assert.equal(state.providerCalls, 0, "quota rejection must prevent paid provider dispatch");
    assert.equal(state.releaseCalls.length, 1, "failed reservation cleanup is idempotently attempted");
    assert.equal(state.job.status, "failed");
    assert.equal(state.batch.status, "failed");
    console.log("Video batch quota integration tests passed: reserve-before-provider, idempotency key, successful submission retention, and fail-closed quota rejection.");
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
