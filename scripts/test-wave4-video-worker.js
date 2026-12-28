#!/usr/bin/env node
"use strict";
/**
 * Wave 4.2 — Production-Grade Video Worker Test Suite (All 12 Mandatory Scenarios)
 * Exercises real FFmpeg/ffprobe renders, atomic claim race, crash/reaper recovery,
 * error classification, Storage upload failure & success, workspace isolation,
 * signed URL authorization, fail-closed Cost Guard reservation/reuse/release/reconcile,
 * parallel worker concurrency, and graceful shutdown.
 */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { checkFfmpegAvailable, probeMedia } = require("../netlify/functions/_shared/ffmpeg-video-engine");
const runtime = require("../netlify/functions/_shared/video-render-worker-runtime");
const { handleSignedUrlRequest } = require("../netlify/functions/video-render-engine");
const superadmin = require("../netlify/functions/superadmin-control-center");

function generateSyntheticClip(outPath, durationSec = 1.5, color = "0x24143e") {
  const res = spawnSync(
    "ffmpeg",
    [
      "-y",
      "-f", "lavfi",
      "-i", `color=c=${color}:s=640x360:d=${durationSec}:r=24`,
      "-f", "lavfi",
      "-i", `sine=frequency=440:duration=${durationSec}`,
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-pix_fmt", "yuv420p",
      "-c:a", "aac",
      "-shortest",
      outPath
    ],
    { encoding: "utf8" }
  );
  if (res.status !== 0) {
    throw new Error(`Synthetic clip generation failed: ${res.stderr}`);
  }
  return outPath;
}

/**
 * Realistic in-memory Postgres + Storage harness mirroring the exact Wave 4.2 SQL RPCs
 * (FOR UPDATE SKIP LOCKED atomic claim, lease heartbeat, stuck-job reaper, Cost Guard, RLS).
 */
function createHarness() {
  const jobs = new Map();
  const events = [];
  const heartbeats = new Map();
  const storageObjects = new Map();
  const members = new Map(); // workspaceId -> Set(userId)
  const costEvents = new Map(); // referenceKey -> { id, workspace_id, status, reserved_usd, actual_usd }
  let budgetUsd = 10.0;
  let costDbDown = false;
  let storageShouldFail = false;

  function addMember(wsId, userId) {
    if (!members.has(wsId)) members.set(wsId, new Set());
    members.get(wsId).add(userId);
  }

  function insertJob(partial) {
    const id = partial.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const row = {
      id,
      workspace_id: partial.workspace_id,
      created_by: partial.created_by || null,
      source_url: partial.source_url,
      source_local_path: partial.source_local_path || partial.source_url,
      output_storage_path: null,
      preset: partial.preset || "preview_fast",
      aspect_ratio: partial.aspect_ratio || "9:16",
      trim_start_sec: partial.trim_start_sec || 0,
      trim_end_sec: partial.trim_end_sec ?? null,
      subtitle_lang: "none",
      subtitles_srt: null,
      normalize_audio: true,
      status: partial.status || "queued",
      stage: partial.stage || "queued",
      progress_pct: 0,
      retry_count: partial.retry_count || 0,
      max_retries: partial.max_retries ?? 3,
      next_retry_at: partial.next_retry_at || null,
      worker_id: partial.worker_id || null,
      lease_expires_at: partial.lease_expires_at || null,
      heartbeat_at: null,
      started_at: null,
      completed_at: null,
      canceled_at: null,
      idempotency_key: partial.idempotency_key || null,
      cost_reservation_id: partial.cost_reservation_id || null,
      cost_reference_key: partial.cost_reference_key || null,
      cost_reconciled: Boolean(partial.cost_reconciled),
      estimated_cost_usd: partial.estimated_cost_usd ?? 0.02,
      actual_cost_usd: 0,
      error_category: null,
      error_message: null,
      output_mime_type: null,
      output_size_bytes: null,
      render_duration_ms: null,
      created_at: partial.created_at || now,
      updated_at: now
    };
    jobs.set(id, row);
    return row;
  }

  // Atomic synchronous claim matching FOR UPDATE SKIP LOCKED
  function claimJob(workerId, leaseSeconds = 120) {
    const nowMs = Date.now();
    const candidates = Array.from(jobs.values())
      .filter((j) =>
        (j.status === "queued" || j.status === "retrying") &&
        (!j.next_retry_at || Date.parse(j.next_retry_at) <= nowMs)
      )
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    if (candidates.length === 0) return null;
    const job = candidates[0];
    const prev = job.status;
    job.status = "processing";
    job.stage = "claimed";
    job.worker_id = workerId;
    job.lease_expires_at = new Date(nowMs + leaseSeconds * 1000).toISOString();
    job.heartbeat_at = new Date(nowMs).toISOString();
    job.started_at = job.started_at || new Date(nowMs).toISOString();
    job.progress_pct = Math.max(job.progress_pct, 5);
    events.push({ job_id: job.id, workspace_id: job.workspace_id, from_status: prev, to_status: "processing", stage: "claimed", worker_id: workerId });
    return { ...job };
  }

  function reapJobs(limit = 50, baseBackoffSec = 15) {
    const nowMs = Date.now();
    const reaped = [];
    for (const job of jobs.values()) {
      if (reaped.length >= limit) break;
      if ((job.status === "processing" || job.status === "uploading") && job.lease_expires_at && Date.parse(job.lease_expires_at) < nowMs) {
        const from = job.status;
        const nextRetry = (job.retry_count || 0) + 1;
        const terminal = nextRetry >= (job.max_retries ?? 3);
        const to = terminal ? "failed" : "retrying";
        const backoffSec = terminal ? 0 : Math.min(3600, baseBackoffSec * Math.pow(2, nextRetry));
        job.status = to;
        job.stage = terminal ? "reaped_failed" : "reaped_retrying";
        job.retry_count = nextRetry;
        job.next_retry_at = terminal ? null : new Date(nowMs + backoffSec * 1000).toISOString();
        job.worker_id = null;
        job.lease_expires_at = null;
        job.error_category = "worker_lease_expired";
        job.error_message = "Worker lease expired before job completed";
        events.push({ job_id: job.id, workspace_id: job.workspace_id, from_status: from, to_status: to, stage: job.stage });
        reaped.push({
          id: job.id,
          workspace_id: job.workspace_id,
          from_status: from,
          to_status: to,
          retry_count: nextRetry,
          max_retries: job.max_retries,
          cost_reservation_id: job.cost_reservation_id,
          cost_reference_key: job.cost_reference_key,
          cost_reconciled: job.cost_reconciled,
          estimated_cost_usd: job.estimated_cost_usd
        });
      }
    }
    return { ok: true, reaped_count: reaped.length, jobs: reaped };
  }

  async function restFn(reqPath, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const body = options.body ? JSON.parse(options.body) : null;

    if (reqPath === "rpc/aivanta_claim_video_render_job") {
      const claimed = claimJob(body.p_worker_id, body.p_lease_seconds);
      return claimed ? [claimed] : [];
    }
    if (reqPath === "rpc/aivanta_heartbeat_video_render_job") {
      const j = jobs.get(body.p_job_id);
      if (!j) return { ok: false, reason: "job_not_found" };
      if (j.status === "canceled" || j.status === "cancelled") return { ok: false, canceled: true, status: j.status };
      if (j.worker_id !== body.p_worker_id) return { ok: false, canceled: false, reason: "lease_not_owned" };
      j.lease_expires_at = new Date(Date.now() + (body.p_lease_seconds || 120) * 1000).toISOString();
      j.heartbeat_at = new Date().toISOString();
      if (body.p_progress_pct != null) j.progress_pct = body.p_progress_pct;
      if (body.p_stage) j.stage = body.p_stage;
      return { ok: true, canceled: false, status: j.status, lease_expires_at: j.lease_expires_at };
    }
    if (reqPath === "rpc/aivanta_reap_stuck_video_render_jobs") {
      return reapJobs(body.p_limit, body.p_base_backoff_sec);
    }
    if (reqPath.startsWith("video_worker_heartbeats")) {
      if (method === "POST") {
        heartbeats.set(body.worker_id, { ...body });
        return [body];
      }
      return Array.from(heartbeats.values());
    }
    if (reqPath.startsWith("video_render_job_events")) {
      if (method === "POST") {
        events.push({ id: crypto.randomUUID(), ...body, created_at: new Date().toISOString() });
        return [body];
      }
      return events;
    }
    if (reqPath.startsWith("ai_provider_model_rates")) {
      if (costDbDown) throw Object.assign(new Error("Cost Guard DB unavailable"), { status: 503, code: "COST_GUARD_UNAVAILABLE" });
      return [{ id: "11111111-1111-4111-8111-111111111111" }];
    }
    if (reqPath.startsWith("workspace_members?")) {
      const wsMatch = reqPath.match(/workspace_id=eq\.([^&]+)/);
      const userMatch = reqPath.match(/user_id=eq\.([^&]+)/);
      const ws = wsMatch ? decodeURIComponent(wsMatch[1]) : "";
      const uid = userMatch ? decodeURIComponent(userMatch[1]) : "";
      return members.get(ws)?.has(uid) ? [{ workspace_id: ws, role: "owner" }] : [];
    }
    if (reqPath.startsWith("video_render_jobs")) {
      const idMatch = reqPath.match(/id=eq\.([^&]+)/);
      const wsMatch = reqPath.match(/workspace_id=eq\.([^&]+)/);
      const id = idMatch ? decodeURIComponent(idMatch[1]) : null;
      const ws = wsMatch ? decodeURIComponent(wsMatch[1]) : null;
      if (method === "PATCH" && id) {
        const j = jobs.get(id);
        if (!j || (ws && j.workspace_id !== ws)) return [];
        Object.assign(j, body);
        return [{ ...j }];
      }
      if (method === "GET") {
        return Array.from(jobs.values()).filter((j) => (!id || j.id === id) && (!ws || j.workspace_id === ws));
      }
    }
    return [];
  }

  async function reserveAiCostFn(wsId, refKey, estUsd) {
    if (costDbDown) {
      throw Object.assign(new Error("Cost Guard DB unreachable"), { status: 503, code: "COST_GUARD_UNAVAILABLE" });
    }
    if (costEvents.has(refKey)) {
      throw Object.assign(new Error("Duplicate cost reservation"), { status: 409, code: "COST_RESERVATION_DUPLICATE" });
    }
    let committed = 0;
    for (const ev of costEvents.values()) {
      if (ev.workspace_id === wsId && (ev.status === "reserved" || ev.status === "settled")) {
        committed += ev.status === "settled" ? ev.actual_usd : ev.reserved_usd;
      }
    }
    if (committed + estUsd > budgetUsd) {
      throw Object.assign(new Error("Workspace monthly AI/render budget exceeded"), { status: 429, code: "COST_BUDGET_EXCEEDED" });
    }
    const id = crypto.randomUUID();
    costEvents.set(refKey, { id, workspace_id: wsId, reference_key: refKey, status: "reserved", reserved_usd: estUsd, actual_usd: null });
    return { ok: true, id, event_id: id };
  }

  async function settleAiCostFn(wsId, refKey, actualUsd) {
    const ev = costEvents.get(refKey);
    if (!ev || ev.workspace_id !== wsId) throw new Error("Cost event not found");
    ev.status = "settled";
    ev.actual_usd = actualUsd;
    return { ok: true };
  }

  async function releaseAiCostFn(wsId, refKey, errorCode) {
    const ev = costEvents.get(refKey);
    if (!ev || ev.workspace_id !== wsId) return { ok: false, released: false };
    if (ev.status === "reserved") {
      ev.status = "released";
      ev.error_code = errorCode;
      return { ok: true, released: true };
    }
    return { ok: false, released: false };
  }

  async function uploadVideoFn({ filePath, workspaceId, jobId, mimeType }) {
    const validated = runtime.validateRenderedFile(filePath, { mimeType });
    const storagePath = runtime.buildWorkspaceVideoStoragePath(workspaceId, jobId, "mp4");
    if (storageShouldFail) {
      throw Object.assign(new Error("Simulated Storage HTTP 503 failure"), {
        status: 503,
        code: "STORAGE_UPLOAD_FAILED",
        category: "storage_upload_error"
      });
    }
    storageObjects.set(storagePath, { bytes: fs.readFileSync(filePath), mimeType: validated.mimeType, sizeBytes: validated.sizeBytes });
    return {
      ok: true,
      bucket: runtime.VIDEO_RENDERS_BUCKET,
      storagePath,
      sizeBytes: validated.sizeBytes,
      mimeType: validated.mimeType,
      probe: validated.probe
    };
  }

  return {
    jobs,
    events,
    heartbeats,
    storageObjects,
    costEvents,
    addMember,
    insertJob,
    restFn,
    reserveAiCostFn,
    settleAiCostFn,
    releaseAiCostFn,
    uploadVideoFn,
    setBudgetUsd: (v) => { budgetUsd = v; },
    setCostDbDown: (v) => { costDbDown = v; },
    setStorageShouldFail: (v) => { storageShouldFail = v; }
  };
}

async function runAll12Tests() {
  const ff = checkFfmpegAvailable();
  assert.equal(ff.ffmpegAvailable, true, "FFmpeg must be installed");
  assert.equal(ff.ffprobeAvailable, true, "FFprobe must be installed");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aivanta-wave42-test-"));
  const clipA = generateSyntheticClip(path.join(tmpDir, "clip-a.mp4"), 1.2, "0x2a1448");
  const clipB = generateSyntheticClip(path.join(tmpDir, "clip-b.mp4"), 1.2, "0x143a48");
  const wsA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const wsB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const userA = "11111111-aaaa-4aaa-8aaa-111111111111";
  const userB = "22222222-bbbb-4bbb-8bbb-222222222222";

  try {
    const h = createHarness();
    h.addMember(wsA, userA);
    h.addMember(wsB, userB);

    const commonDeps = {
      rest: h.restFn,
      uploadVideo: h.uploadVideoFn,
      reserveAiCost: h.reserveAiCostFn,
      settleAiCost: h.settleAiCostFn,
      releaseAiCost: h.releaseAiCostFn,
      tempDir: path.join(tmpDir, "worker-out")
    };

    // TEST 1: Single worker executes multiple jobs sequentially
    const j1 = h.insertJob({ workspace_id: wsA, source_url: clipA, preset: "preview_fast", aspect_ratio: "9:16" });
    const j2 = h.insertJob({ workspace_id: wsA, source_url: clipB, preset: "preview_fast", aspect_ratio: "1:1" });
    const singleWorker = new runtime.VideoRenderWorkerDaemon({
      workerId: "worker-seq-1",
      concurrencyLimit: 1,
      pollIntervalMs: 100,
      deps: commonDeps
    });
    assert.equal(await singleWorker.pollOnce(), 1);
    await Promise.all(singleWorker.activeJobs.values());
    assert.equal(await singleWorker.pollOnce(), 1);
    await Promise.all(singleWorker.activeJobs.values());
    assert.equal(h.jobs.get(j1.id).status, "completed");
    assert.equal(h.jobs.get(j2.id).status, "completed");
    assert.ok(h.jobs.get(j1.id).output_size_bytes > 0);
    assert.equal(h.jobs.get(j1.id).output_mime_type, "video/mp4");

    // TEST 2: Two workers race to claim the same job -> exactly 1 claims, 0 double-claim
    const jRace = h.insertJob({ workspace_id: wsA, source_url: clipA, preset: "preview_fast" });
    const [claim1, claim2] = await Promise.all([
      h.restFn("rpc/aivanta_claim_video_render_job", { method: "POST", body: JSON.stringify({ p_worker_id: "w-race-1", p_lease_seconds: 60 }) }),
      h.restFn("rpc/aivanta_claim_video_render_job", { method: "POST", body: JSON.stringify({ p_worker_id: "w-race-2", p_lease_seconds: 60 }) })
    ]);
    const claimedList = [...claim1, ...claim2];
    assert.equal(claimedList.length, 1, "Exactly one worker must claim the job");
    assert.equal(claimedList[0].id, jRace.id);

    // TEST 3 & 4: Worker crash (expired lease) + Stuck job reaper + recovery + Cost Guard crash reconciliation
    const jCrashRecover = h.jobs.get(jRace.id);
    jCrashRecover.lease_expires_at = new Date(Date.now() - 10_000).toISOString();
    jCrashRecover.retry_count = 0;
    jCrashRecover.max_retries = 3;

    const jCrashTerminal = h.insertJob({
      workspace_id: wsA,
      source_url: clipA,
      status: "uploading",
      worker_id: "dead-worker",
      lease_expires_at: new Date(Date.now() - 20_000).toISOString(),
      retry_count: 2,
      max_retries: 3,
      cost_reference_key: "video-render:crash-terminal-ref"
    });
    await h.reserveAiCostFn(wsA, "video-render:crash-terminal-ref", 0.05);

    const reaperRes = await singleWorker.reapOnce();
    assert.equal(reaperRes.reaped.reaped_count, 2);
    assert.equal(h.jobs.get(jRace.id).status, "retrying", "Recoverable crashed job moves to retrying");
    assert.equal(h.jobs.get(jCrashTerminal.id).status, "failed", "Exhausted crashed job moves to failed");
    assert.equal(h.jobs.get(jCrashTerminal.id).error_category, "worker_lease_expired");
    assert.equal(h.jobs.get(jCrashTerminal.id).cost_reconciled, true, "Crash reaper must reconcile Cost Guard");
    assert.equal(h.costEvents.get("video-render:crash-terminal-ref").status, "released");

    // Make recovered job eligible immediately and verify healthy worker completes it
    h.jobs.get(jRace.id).next_retry_at = new Date(Date.now() - 1000).toISOString();
    await singleWorker.pollOnce();
    await Promise.all(singleWorker.activeJobs.values());
    assert.equal(h.jobs.get(jRace.id).status, "completed");

    // TEST 5: FFmpeg error classification (retryable vs permanent)
    const retryableErr = runtime.classifyRenderError(new Error("FFmpeg render failed: temporary resource busy"));
    const permErr = runtime.classifyRenderError(new Error("Invalid data found when processing input"));
    assert.equal(retryableErr.retryable, true);
    assert.equal(permErr.retryable, false);

    const jBadInput = h.insertJob({ workspace_id: wsA, source_url: path.join(tmpDir, "missing-nonexistent.mp4"), max_retries: 3 });
    await singleWorker.pollOnce();
    await Promise.all(singleWorker.activeJobs.values());
    assert.equal(h.jobs.get(jBadInput.id).status, "failed", "Permanent input error must fail immediately without wasting retries");
    assert.equal(h.jobs.get(jBadInput.id).cost_reconciled, true);

    // TEST 6 & 7: Storage upload failure -> NOT completed; then upload succeeds -> completed with verified metadata
    const jUpload = h.insertJob({ workspace_id: wsA, source_url: clipA, preset: "preview_fast", max_retries: 3 });
    h.setStorageShouldFail(true);
    await singleWorker.pollOnce();
    await Promise.all(singleWorker.activeJobs.values());
    assert.equal(h.jobs.get(jUpload.id).status, "retrying", "Storage upload failure MUST NOT mark job completed");
    assert.equal(h.jobs.get(jUpload.id).error_category, "storage_upload_error");
    const preservedRefKey = h.jobs.get(jUpload.id).cost_reference_key;
    assert.ok(preservedRefKey, "Reservation must be preserved for retry reuse");
    assert.equal(h.costEvents.get(preservedRefKey).status, "reserved");

    // Now Storage recovers -> retry reuses reservation (no double reservation!) and completes!
    h.setStorageShouldFail(false);
    h.jobs.get(jUpload.id).next_retry_at = new Date(Date.now() - 1000).toISOString();
    await singleWorker.pollOnce();
    await Promise.all(singleWorker.activeJobs.values());
    const completedUploadJob = h.jobs.get(jUpload.id);
    assert.equal(completedUploadJob.status, "completed");
    assert.equal(completedUploadJob.output_storage_path, `${wsA}/${jUpload.id}/output.mp4`);
    assert.equal(h.costEvents.get(preservedRefKey).status, "settled", "Reused reservation must settle once");
    const verifiedProbe = probeMedia(clipA);
    assert.equal(verifiedProbe.valid, true);

    // TEST 8 & 9: Workspace isolation & Signed URL authorization
    assert.throws(
      () => runtime.assertWorkspaceStoragePath(wsB, completedUploadJob.output_storage_path),
      /workspace isolation/i
    );
    const signedOk = await handleSignedUrlRequest({
      workspaceId: wsA,
      jobId: jUpload.id,
      expiresIn: 9999, // must be clamped to <= 300!
      userId: userA,
      restFn: h.restFn,
      signFn: async ({ workspaceId, storagePath, expiresIn }) => {
        const clamped = Math.min(300, Math.max(30, Number(expiresIn) || 300));
        return {
          bucket: runtime.VIDEO_RENDERS_BUCKET,
          storagePath: runtime.assertWorkspaceStoragePath(workspaceId, storagePath),
          signedUrl: `https://staging.example/storage/v1/object/sign/video-renders/${storagePath}?token=short`,
          expiresIn: clamped,
          expiresAt: new Date(Date.now() + clamped * 1000).toISOString()
        };
      }
    });
    assert.equal(signedOk.statusCode, 200);
    const signedBody = JSON.parse(signedOk.body);
    assert.equal(signedBody.expires_in, 300, "Signed URL TTL must be clamped to <= 300s");
    assert.equal(signedBody.bucket, "video-renders");

    const signedForbidden = await handleSignedUrlRequest({
      workspaceId: wsA,
      jobId: jUpload.id,
      userId: userB, // non-member!
      restFn: h.restFn
    });
    assert.equal(signedForbidden.statusCode, 403, "Non-member must receive 403 on signed URL");

    // TEST 10: Cost Guard fail-closed when DB/budget unavailable -> paid render blocked
    h.setCostDbDown(true);
    const jBlocked = h.insertJob({ workspace_id: wsA, source_url: clipA, preset: "preview_fast" });
    await singleWorker.pollOnce();
    await Promise.all(singleWorker.activeJobs.values());
    assert.equal(h.jobs.get(jBlocked.id).status, "failed");
    assert.equal(h.jobs.get(jBlocked.id).error_category, "cost_guard_blocked");
    assert.equal(h.storageObjects.has(`${wsA}/${jBlocked.id}/output.mp4`), false, "Blocked job must NOT render or upload");
    h.setCostDbDown(false);

    // TEST 11: Parallel worker concurrency (concurrency = 2 running 2 real FFmpeg jobs concurrently)
    const jPar1 = h.insertJob({ workspace_id: wsA, source_url: clipA, preset: "preview_fast", aspect_ratio: "9:16" });
    const jPar2 = h.insertJob({ workspace_id: wsB, source_url: clipB, preset: "preview_fast", aspect_ratio: "16:9" });
    const parallelWorker = new runtime.VideoRenderWorkerDaemon({
      workerId: "worker-parallel-2",
      concurrencyLimit: 2,
      pollIntervalMs: 500,
      deps: commonDeps
    });
    const launched = await parallelWorker.pollOnce();
    assert.equal(launched, 2, "Parallel worker must launch 2 concurrent jobs");
    assert.equal(parallelWorker.activeJobs.size, 2);
    await Promise.all(parallelWorker.activeJobs.values());
    assert.equal(h.jobs.get(jPar1.id).status, "completed");
    assert.equal(h.jobs.get(jPar2.id).status, "completed");

    // TEST 12: Graceful shutdown drains in-flight job, stops claiming new jobs, sets heartbeat to stopped
    const jShut1 = h.insertJob({ workspace_id: wsA, source_url: clipA, preset: "preview_fast" });
    const jShut2 = h.insertJob({ workspace_id: wsA, source_url: clipB, preset: "preview_fast" });
    const shutWorker = new runtime.VideoRenderWorkerDaemon({
      workerId: "worker-shutdown-1",
      concurrencyLimit: 1,
      pollIntervalMs: 500,
      shutdownGraceMs: 15000,
      deps: commonDeps
    });
    await shutWorker.start();
    const shutSummary = await shutWorker.shutdown("SIGTERM");
    assert.equal(shutSummary.ok, true);
    assert.equal(shutSummary.remainingActive, 0);
    assert.equal(h.heartbeats.get("worker-shutdown-1").status, "stopped");
    assert.equal(h.jobs.get(jShut1.id).status, "completed", "In-flight job must drain cleanly");
    assert.equal(h.jobs.get(jShut2.id).status, "queued", "Draining worker must NOT claim new jobs");

    // Verify Superadmin video_worker_monitoring integration without breaking financial formulas
    const report = superadmin.computeSuperadminFinancials({
      videoRenderJobs: Array.from(h.jobs.values()),
      workerHeartbeats: [
        { worker_id: "w-live", status: "running", concurrency_limit: 2, active_jobs: 1, processed_count: 5, failed_count: 1, last_heartbeat_at: new Date().toISOString() },
        h.heartbeats.get("worker-shutdown-1")
      ]
    });
    assert.equal(report.video_worker_monitoring.active_workers, 1);
    assert.equal(report.video_worker_monitoring.completed_jobs, 7);
    assert.ok(report.video_worker_monitoring.avg_render_duration_ms > 0);
    assert.equal(report.video_worker_monitoring.queue_depth, 1);

    console.log(JSON.stringify({
      ok: true,
      suite: "Wave 4.2 Production-Grade Video Worker (12/12 PASS)",
      completed_real_ffmpeg_renders: report.video_worker_monitoring.completed_jobs,
      avg_render_duration_ms: report.video_worker_monitoring.avg_render_duration_ms,
      audit_events_recorded: h.events.length,
      storage_objects_uploaded: h.storageObjects.size
    }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runAll12Tests().catch((err) => {
  console.error("Wave 4.2 Video Worker Test FAILED:", err);
  process.exit(1);
});
