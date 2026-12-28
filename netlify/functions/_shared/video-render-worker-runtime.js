"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { rest } = require("./aivanta");
const { safeStoragePath } = require("./private-video-storage");
const { renderVideo, probeMedia, estimateRenderCostUsd } = require("./ffmpeg-video-engine");
const { reserveAiCost, settleAiCost, releaseAiCost } = require("./ai-cost-guard");

const VIDEO_RENDERS_BUCKET = "video-renders";
const MAX_UPLOAD_BYTES = 524288000; // 500 MB
const ALLOWED_MIME_TYPES = Object.freeze(["video/mp4", "video/webm", "video/quicktime"]);
const DEFAULT_SIGNED_URL_TTL_SEC = 300;
const MAX_SIGNED_URL_TTL_SEC = 300;
const MIN_SIGNED_URL_TTL_SEC = 30;

function clampInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function getWorkerConfig(env = process.env, overrides = {}) {
  return {
    workerId: String(
      overrides.workerId ||
      env.VIDEO_WORKER_ID ||
      `video-worker-${os.hostname()}-${process.pid}-${crypto.randomBytes(3).toString("hex")}`
    ).slice(0, 120),
    hostname: String(overrides.hostname || os.hostname() || "unknown").slice(0, 120),
    pid: Number(overrides.pid || process.pid || 0),
    pollIntervalMs: clampInt(overrides.pollIntervalMs ?? env.POLL_INTERVAL_MS, 2000, 100, 60000),
    concurrencyLimit: clampInt(overrides.concurrencyLimit ?? env.WORKER_CONCURRENCY, 2, 1, 16),
    leaseSeconds: clampInt(overrides.leaseSeconds ?? env.LEASE_SECONDS, 120, 15, 3600),
    heartbeatIntervalMs: clampInt(overrides.heartbeatIntervalMs ?? env.HEARTBEAT_INTERVAL_MS, 30000, 500, 300000),
    jobTimeoutMs: clampInt(overrides.jobTimeoutMs ?? env.JOB_TIMEOUT_MS, 600000, 1000, 3600000),
    reaperIntervalMs: clampInt(overrides.reaperIntervalMs ?? env.REAPER_INTERVAL_MS, 30000, 1000, 300000),
    maxRetries: clampInt(overrides.maxRetries ?? env.MAX_RETRIES, 3, 0, 10),
    baseBackoffSec: clampInt(overrides.baseBackoffSec ?? env.BASE_BACKOFF_SEC, 15, 5, 600),
    shutdownGraceMs: clampInt(overrides.shutdownGraceMs ?? env.SHUTDOWN_GRACE_MS, 30000, 1000, 300000),
    tempDir: String(overrides.tempDir || env.VIDEO_WORKER_TMP_DIR || path.join(os.tmpdir(), "aivanta-video-worker"))
  };
}

function getStorageConfig(overrides = {}) {
  const rawUrl = overrides.supabaseUrl || process.env.SUPABASE_URL;
  const serviceKey = overrides.serviceKey || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!rawUrl || !serviceKey) {
    throw Object.assign(new Error("Private video storage is not configured."), {
      status: 503,
      code: "STORAGE_NOT_CONFIGURED",
      category: "storage_upload_error"
    });
  }
  const base = String(rawUrl).replace(/\/+$/, "");
  const parsed = new URL(base);
  if (parsed.protocol !== "https:") {
    throw Object.assign(new Error("Private video storage requires HTTPS."), {
      status: 503,
      code: "STORAGE_HTTPS_REQUIRED",
      category: "storage_upload_error"
    });
  }
  return { base, origin: parsed.origin, serviceKey };
}

function buildWorkspaceVideoStoragePath(workspaceId, jobId, ext = "mp4") {
  const ws = String(workspaceId || "").trim();
  const job = String(jobId || "").trim();
  const cleanExt = String(ext || "mp4").replace(/[^a-z0-9]/gi, "").toLowerCase() || "mp4";
  if (!/^[0-9a-f-]{8,64}$/i.test(ws) || !/^[0-9a-f-]{8,64}$/i.test(job)) {
    throw Object.assign(new Error("Invalid workspaceId or jobId for video storage path."), {
      status: 400,
      permanent: true,
      category: "file_validation_error"
    });
  }
  return safeStoragePath(`${ws}/${job}/output.${cleanExt}`);
}

function assertWorkspaceStoragePath(workspaceId, storagePath) {
  const clean = safeStoragePath(storagePath);
  const ws = String(workspaceId || "").trim();
  if (!ws || !clean.startsWith(`${ws}/`)) {
    throw Object.assign(new Error("Storage path violates workspace isolation boundary."), {
      status: 403,
      code: "WORKSPACE_STORAGE_ISOLATION_VIOLATION",
      permanent: true,
      category: "workspace_isolation_error"
    });
  }
  return clean;
}

function encodeStoragePath(storagePath) {
  return safeStoragePath(storagePath).split("/").map(encodeURIComponent).join("/");
}

function validateRenderedFile(filePath, options = {}) {
  const mimeType = String(options.mimeType || "video/mp4").toLowerCase();
  const maxBytes = Number(options.maxBytes || MAX_UPLOAD_BYTES);
  const probeFn = options.probeMedia || probeMedia;

  if (!ALLOWED_MIME_TYPES.includes(mimeType)) {
    throw Object.assign(new Error(`MIME type not allowed: ${mimeType}`), {
      permanent: true,
      category: "file_validation_error"
    });
  }
  if (!filePath || !fs.existsSync(filePath)) {
    throw Object.assign(new Error("Rendered output file does not exist."), {
      permanent: false,
      category: "ffmpeg_transient_error"
    });
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size <= 0) {
    throw Object.assign(new Error("Rendered output file is empty."), {
      permanent: true,
      category: "file_validation_error"
    });
  }
  if (stat.size > maxBytes) {
    throw Object.assign(new Error(`Rendered output file exceeds max size (${stat.size} > ${maxBytes} bytes).`), {
      permanent: true,
      category: "file_validation_error"
    });
  }

  const probe = probeFn(filePath);
  if (!probe || !probe.valid || !(probe.width > 0) || !(probe.height > 0)) {
    throw Object.assign(new Error("FFprobe validation failed: rendered file has no valid video stream."), {
      permanent: true,
      category: "file_validation_error"
    });
  }

  return {
    sizeBytes: stat.size,
    mimeType,
    probe
  };
}

async function uploadRenderedVideoToPrivateStorage({
  filePath,
  workspaceId,
  jobId,
  mimeType = "video/mp4",
  maxBytes = MAX_UPLOAD_BYTES,
  probeMediaFn = probeMedia,
  supabaseUrl,
  serviceKey,
  fetchFn = global.fetch
}) {
  const validated = validateRenderedFile(filePath, { mimeType, maxBytes, probeMedia: probeMediaFn });
  const storagePath = buildWorkspaceVideoStoragePath(workspaceId, jobId, mimeType === "video/webm" ? "webm" : "mp4");
  const { base, serviceKey: key } = getStorageConfig({ supabaseUrl, serviceKey });
  const bytes = fs.readFileSync(filePath);
  const url = `${base}/storage/v1/object/${VIDEO_RENDERS_BUCKET}/${encodeStoragePath(storagePath)}`;

  const response = await fetchFn(url, {
    method: "POST",
    redirect: "error",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": validated.mimeType,
      "x-upsert": "true",
      "cache-control": "private, max-age=0, no-store"
    },
    body: bytes,
    signal: AbortSignal.timeout(120000)
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw Object.assign(
      new Error(`Private storage upload failed (HTTP ${response.status}): ${errText.slice(0, 200)}`),
      {
        status: response.status,
        code: "STORAGE_UPLOAD_FAILED",
        category: "storage_upload_error",
        permanent: false
      }
    );
  }

  return {
    ok: true,
    bucket: VIDEO_RENDERS_BUCKET,
    storagePath,
    sizeBytes: validated.sizeBytes,
    mimeType: validated.mimeType,
    probe: validated.probe
  };
}

async function createWorkspaceSignedVideoUrl({
  workspaceId,
  storagePath,
  expiresIn = DEFAULT_SIGNED_URL_TTL_SEC,
  supabaseUrl,
  serviceKey,
  fetchFn = global.fetch
}) {
  const cleanPath = assertWorkspaceStoragePath(workspaceId, storagePath);
  const ttl = clampInt(expiresIn, DEFAULT_SIGNED_URL_TTL_SEC, MIN_SIGNED_URL_TTL_SEC, MAX_SIGNED_URL_TTL_SEC);
  const { base, origin, serviceKey: key } = getStorageConfig({ supabaseUrl, serviceKey });
  const url = `${base}/storage/v1/object/sign/${VIDEO_RENDERS_BUCKET}/${encodeStoragePath(cleanPath)}`;

  const response = await fetchFn(url, {
    method: "POST",
    redirect: "error",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ expiresIn: ttl }),
    signal: AbortSignal.timeout(15000)
  });

  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }

  if (!response.ok || !data?.signedURL) {
    throw Object.assign(new Error(`Failed to create signed video URL (HTTP ${response.status}).`), {
      status: response.status >= 400 && response.status < 500 ? response.status : 502,
      code: "SIGNED_URL_FAILED"
    });
  }

  const rel = String(data.signedURL);
  const signedUrl = rel.startsWith("http")
    ? rel
    : `${origin}/storage/v1${rel.startsWith("/") ? rel : "/" + rel}`;

  return {
    ok: true,
    bucket: VIDEO_RENDERS_BUCKET,
    storagePath: cleanPath,
    signedUrl,
    expiresIn: ttl,
    expiresAt: new Date(Date.now() + ttl * 1000).toISOString()
  };
}

function classifyRenderError(err) {
  const msg = String(err?.message || err || "");
  if (err?.category === "storage_upload_error" || err?.code === "STORAGE_UPLOAD_FAILED") {
    return { retryable: true, category: "storage_upload_error" };
  }
  if (err?.code === "JOB_TIMEOUT") {
    return { retryable: true, category: "job_timeout" };
  }
  if (
    err?.code === "COST_BUDGET_EXCEEDED" ||
    err?.code === "BUDGET_NOT_CONFIGURED" ||
    err?.code === "COST_GUARD_UNAVAILABLE" ||
    err?.code === "RATE_VERSION_NOT_ACTIVE"
  ) {
    return { retryable: false, category: "cost_guard_blocked" };
  }
  if (err?.permanent === true) {
    return { retryable: false, category: err.category || "permanent_error" };
  }
  const permanentPatterns = [
    /Invalid data found when processing input/i,
    /No such file or directory/i,
    /ENOENT/i,
    /Input video.*(not found|unreadable|invalid|missing)/i,
    /does not exist/i,
    /Unknown (encoder|decoder|format)/i,
    /Unsupported codec/i,
    /Invalid argument/i,
    /Option .* not found/i,
    /MIME type not allowed/i,
    /exceeds max size/i,
    /output file is empty/i,
    /no valid video stream/i,
    /violates workspace isolation/i
  ];
  if (permanentPatterns.some((re) => re.test(msg))) {
    return { retryable: false, category: "permanent_ffmpeg_input_error" };
  }
  return { retryable: true, category: err?.category || "ffmpeg_transient_error" };
}

function computeExponentialBackoff(retryCount, maxRetries = 3, baseBackoffSec = 15, nowMs = Date.now()) {
  const nextRetry = Number(retryCount || 0) + 1;
  const max = clampInt(maxRetries, 3, 0, 10);
  if (nextRetry >= max) {
    return { status: "failed", retryCount: nextRetry, nextRetryAt: null, backoffSec: 0 };
  }
  const base = clampInt(baseBackoffSec, 15, 5, 600);
  const backoffSec = Math.min(3600, base * Math.pow(2, Math.min(nextRetry, 10)));
  return {
    status: "retrying",
    retryCount: nextRetry,
    nextRetryAt: new Date(nowMs + backoffSec * 1000).toISOString(),
    backoffSec
  };
}

function runWithTimeout(fn, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(Object.assign(new Error(`Video render job timed out after ${timeoutMs}ms`), {
          code: "JOB_TIMEOUT",
          category: "job_timeout"
        }));
      }
    }, timeoutMs);
    if (typeof timer.unref === "function") timer.unref();

    Promise.resolve()
      .then(() => fn())
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch((err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
  });
}

async function defaultRecordJobEvent(restFn, { jobId, workspaceId, fromStatus, toStatus, stage, workerId, details }) {
  try {
    await restFn("video_render_job_events", {
      method: "POST",
      body: JSON.stringify({
        job_id: jobId,
        workspace_id: workspaceId,
        from_status: fromStatus || null,
        to_status: toStatus,
        stage: stage || null,
        worker_id: workerId || null,
        details_json: details || {}
      })
    });
  } catch {
    // Audit logging must not mask primary transition, but caller still receives primary error
  }
}

async function defaultEnsureCostReservation(job, deps = {}) {
  const restFn = deps.rest || rest;
  const reserveCostFn = deps.reserveAiCost || reserveAiCost;
  const getRateFn = deps.getRenderRate || null;

  // Reuse existing reservation on retry -> NEVER double-reserve!
  if (job.cost_reference_key) {
    return {
      reused: true,
      reservationId: job.cost_reservation_id || null,
      referenceKey: job.cost_reference_key,
      estimatedUsd: Number(job.estimated_cost_usd || 0)
    };
  }

  const refKey = `video-render:${job.id}`;
  const estUsd = Math.max(
    0.001,
    Number(job.estimated_cost_usd) ||
      estimateRenderCostUsd({
        durationSec: Math.max(5, Number(job.trim_end_sec || 15) - Number(job.trim_start_sec || 0)),
        preset: job.preset || "reels_hd",
        hasVoiceover: Boolean(job.voiceover_url),
        hasSubtitles: Boolean(job.subtitles_srt && job.subtitle_lang !== "none")
      })
  );

  // Fail-closed: require active server-managed rate version from DB or injected resolver
  let rateCatalog = deps.rateCatalog || "ai_provider_model_rates";
  let rateVersionId = deps.rateVersionId || null;
  let provider = deps.provider || "ffmpeg";
  let model = deps.model || "local-render";

  if (!rateVersionId && getRateFn) {
    const rate = await getRateFn(provider, model);
    rateVersionId = rate?.rate_id || rate?.id || null;
    if (rate?.rate_catalog) rateCatalog = rate.rate_catalog;
  }
  if (!rateVersionId) {
    const rows = await restFn(
      `ai_provider_model_rates?provider=eq.${encodeURIComponent(provider)}&model=eq.${encodeURIComponent(model)}&enabled=eq.true&select=id&limit=1`
    );
    rateVersionId = Array.isArray(rows) && rows[0]?.id ? rows[0].id : null;
  }
  if (!rateVersionId) {
    throw Object.assign(new Error("Video render Cost Guard rate is not configured; paid render blocked (fail-closed)."), {
      status: 503,
      code: "COST_GUARD_UNAVAILABLE",
      permanent: true,
      category: "cost_guard_blocked"
    });
  }

  const reserved = await reserveCostFn(
    job.workspace_id,
    refKey,
    Number(estUsd.toFixed(6)),
    provider,
    model,
    rateCatalog,
    rateVersionId
  );

  const reservationId = reserved?.event_id || reserved?.id || null;
  await restFn(`video_render_jobs?id=eq.${encodeURIComponent(job.id)}`, {
    method: "PATCH",
    body: JSON.stringify({
      cost_reservation_id: reservationId,
      cost_reference_key: refKey,
      cost_reconciled: false,
      estimated_cost_usd: Number(estUsd.toFixed(6)),
      updated_at: new Date().toISOString()
    })
  });

  return {
    reused: false,
    reservationId,
    referenceKey: refKey,
    estimatedUsd: Number(estUsd.toFixed(6))
  };
}

async function executeClaimedJob(job, deps = {}) {
  const restFn = deps.rest || rest;
  const config = deps.config || getWorkerConfig();
  const workerId = deps.workerId || config.workerId;
  const runRender = deps.renderVideo || renderVideo;
  const uploadFn = deps.uploadVideo || uploadRenderedVideoToPrivateStorage;
  const ensureReservationFn = deps.ensureCostReservation || ((j) => defaultEnsureCostReservation(j, deps));
  const settleCostFn = deps.settleAiCost || settleAiCost;
  const releaseCostFn = deps.releaseAiCost || releaseAiCost;
  const recordEventFn = deps.recordJobEvent || ((ev) => defaultRecordJobEvent(restFn, ev));
  const heartbeatRpc = deps.heartbeatJob || (async (payload) => {
    const res = await restFn("rpc/aivanta_heartbeat_video_render_job", {
      method: "POST",
      body: JSON.stringify(payload)
    });
    return Array.isArray(res) ? res[0] : res;
  });

  const startedMs = Date.now();
  const tempDir = deps.tempDir || config.tempDir;
  fs.mkdirSync(tempDir, { recursive: true });
  const localOutPath = job.output_local_path || path.join(tempDir, `${job.id}-${Date.now()}.mp4`);
  const cleanupLocalOutput = deps.cleanupLocalOutput !== false && !job.output_local_path;

  let currentStatus = "processing";
  let currentStage = "rendering";
  let currentProgress = 15;
  let canceledByUser = false;
  let reservation = {
    reused: Boolean(job.cost_reference_key),
    reservationId: job.cost_reservation_id || null,
    referenceKey: job.cost_reference_key || null,
    estimatedUsd: Number(job.estimated_cost_usd || 0)
  };

  const hbTimer = setInterval(() => {
    heartbeatRpc({
      p_job_id: job.id,
      p_worker_id: workerId,
      p_lease_seconds: config.leaseSeconds,
      p_progress_pct: currentProgress,
      p_stage: currentStage
    })
      .then((hb) => {
        if (hb && hb.canceled === true) canceledByUser = true;
      })
      .catch(() => {});
  }, Math.max(500, Math.min(config.heartbeatIntervalMs, Math.floor((config.leaseSeconds * 1000) / 3))));
  if (typeof hbTimer.unref === "function") hbTimer.unref();

  try {
    // 1. Check cancellation before starting paid work
    const preHb = await heartbeatRpc({
      p_job_id: job.id,
      p_worker_id: workerId,
      p_lease_seconds: config.leaseSeconds,
      p_progress_pct: 10,
      p_stage: "cost_guard_check"
    });
    if (preHb?.canceled === true || job.status === "canceled" || job.status === "cancelled") {
      canceledByUser = true;
      throw Object.assign(new Error("Job was canceled before render started."), { code: "JOB_CANCELED" });
    }

    // 2. Fail-closed Cost Guard reservation (reuses existing reservation on retry!)
    reservation = await ensureReservationFn(job);

    // 3. Execute FFmpeg render under job timeout
    currentStage = "rendering";
    currentProgress = 35;
    await restFn(`video_render_jobs?id=eq.${encodeURIComponent(job.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: "processing",
        stage: "rendering",
        progress_pct: 35,
        updated_at: new Date().toISOString()
      })
    });

    const renderResult = await runWithTimeout(
      () =>
        runRender({
          inputPath: job.source_local_path || job.source_url,
          outputPath: localOutPath,
          preset: job.preset || "reels_hd",
          aspectRatio: job.aspect_ratio || "9:16",
          trimStartSec: Number(job.trim_start_sec || 0),
          trimEndSec: job.trim_end_sec ?? null,
          subtitlesSrt: job.subtitles_srt || null,
          subtitleLang: job.subtitle_lang || "uz",
          backgroundMusicPath: job.background_music_local_path || null,
          voiceoverPath: job.voiceover_local_path || null,
          normalizeAudio: job.normalize_audio !== false
        }),
      config.jobTimeoutMs
    );

    // Re-check cancellation before upload
    const midHb = await heartbeatRpc({
      p_job_id: job.id,
      p_worker_id: workerId,
      p_lease_seconds: config.leaseSeconds,
      p_progress_pct: 75,
      p_stage: "uploading"
    });
    if (canceledByUser || midHb?.canceled === true) {
      canceledByUser = true;
      throw Object.assign(new Error("Job was canceled before storage upload."), { code: "JOB_CANCELED" });
    }

    // 4. Transition to uploading (MUST succeed before marking completed!)
    currentStatus = "uploading";
    currentStage = "uploading";
    currentProgress = 80;
    await restFn(`video_render_jobs?id=eq.${encodeURIComponent(job.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: "uploading",
        stage: "uploading",
        progress_pct: 80,
        updated_at: new Date().toISOString()
      })
    });
    await recordEventFn({
      jobId: job.id,
      workspaceId: job.workspace_id,
      fromStatus: "processing",
      toStatus: "uploading",
      stage: "uploading",
      workerId,
      details: { render_ms: renderResult.renderMs || (Date.now() - startedMs) }
    });

    const uploadResult = await uploadFn({
      filePath: renderResult.outputPath || localOutPath,
      workspaceId: job.workspace_id,
      jobId: job.id,
      mimeType: "video/mp4",
      supabaseUrl: deps.supabaseUrl,
      serviceKey: deps.serviceKey,
      fetchFn: deps.fetchFn
    });

    // 5. Settle Cost Guard actual cost on completion
    const actualCostUsd = Number.isFinite(Number(renderResult.actualCostUsd))
      ? Math.max(0, Number(renderResult.actualCostUsd))
      : Number(reservation.estimatedUsd || 0);

    let costReconciled = Boolean(job.cost_reconciled);
    if (reservation.referenceKey && !costReconciled) {
      await settleCostFn(job.workspace_id, reservation.referenceKey, Number(actualCostUsd.toFixed(6)), 0, 0);
      costReconciled = true;
    }

    const durationMs = Math.max(1, Date.now() - startedMs);
    const completedAt = new Date().toISOString();

    await restFn(`video_render_jobs?id=eq.${encodeURIComponent(job.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: "completed",
        stage: "completed",
        progress_pct: 100,
        output_storage_path: uploadResult.storagePath,
        output_mime_type: uploadResult.mimeType,
        output_size_bytes: uploadResult.sizeBytes,
        scene_timestamps_json: renderResult.scenes || [],
        output_metadata_json: uploadResult.probe || renderResult.probe || {},
        actual_cost_usd: Number(actualCostUsd.toFixed(6)),
        cost_reconciled: costReconciled,
        render_duration_ms: durationMs,
        completed_at: completedAt,
        worker_id: null,
        lease_expires_at: null,
        error_message: null,
        error_category: null,
        updated_at: completedAt
      })
    });

    await recordEventFn({
      jobId: job.id,
      workspaceId: job.workspace_id,
      fromStatus: "uploading",
      toStatus: "completed",
      stage: "completed",
      workerId,
      details: {
        output_storage_path: uploadResult.storagePath,
        output_size_bytes: uploadResult.sizeBytes,
        output_mime_type: uploadResult.mimeType,
        render_duration_ms: durationMs,
        actual_cost_usd: Number(actualCostUsd.toFixed(6)),
        cost_reconciled: costReconciled
      }
    });

    return {
      ok: true,
      status: "completed",
      jobId: job.id,
      storagePath: uploadResult.storagePath,
      sizeBytes: uploadResult.sizeBytes,
      mimeType: uploadResult.mimeType,
      renderDurationMs: durationMs,
      actualCostUsd: Number(actualCostUsd.toFixed(6)),
      reservationReused: reservation.reused,
      costReconciled,
      probe: uploadResult.probe
    };
  } catch (err) {
    if (canceledByUser || err?.code === "JOB_CANCELED") {
      let costReconciled = Boolean(job.cost_reconciled);
      if (reservation.referenceKey && !costReconciled) {
        await releaseCostFn(job.workspace_id, reservation.referenceKey, "JOB_CANCELED").catch(() => {});
        costReconciled = true;
      }
      const nowIso = new Date().toISOString();
      await restFn(`video_render_jobs?id=eq.${encodeURIComponent(job.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: "canceled",
          stage: "canceled",
          canceled_at: nowIso,
          worker_id: null,
          lease_expires_at: null,
          cost_reconciled: costReconciled,
          updated_at: nowIso
        })
      }).catch(() => {});
      await recordEventFn({
        jobId: job.id,
        workspaceId: job.workspace_id,
        fromStatus: currentStatus,
        toStatus: "canceled",
        stage: "canceled",
        workerId,
        details: { cost_reconciled: costReconciled }
      });
      return { ok: false, status: "canceled", jobId: job.id, costReconciled };
    }

    const classification = classifyRenderError(err);
    const maxRetries = job.max_retries ?? config.maxRetries;
    const retryPlan = classification.retryable
      ? computeExponentialBackoff(job.retry_count || 0, maxRetries, config.baseBackoffSec)
      : { status: "failed", retryCount: Number(job.retry_count || 0) + 1, nextRetryAt: null, backoffSec: 0 };

    // Release Cost Guard reservation ONLY on terminal failure (preserve on retry so we don't double-reserve!)
    let costReconciled = Boolean(job.cost_reconciled);
    if (retryPlan.status === "failed" && reservation.referenceKey && !costReconciled) {
      await releaseCostFn(
        job.workspace_id,
        reservation.referenceKey,
        String(classification.category || "RENDER_FAILED").toUpperCase().slice(0, 80)
      ).catch(() => {});
      costReconciled = true;
    }

    const nowIso = new Date().toISOString();
    await restFn(`video_render_jobs?id=eq.${encodeURIComponent(job.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        status: retryPlan.status,
        stage: retryPlan.status === "failed" ? "failed" : "retry_scheduled",
        retry_count: retryPlan.retryCount,
        next_retry_at: retryPlan.nextRetryAt,
        error_category: classification.category,
        error_message: String(err?.message || err).slice(0, 1000),
        cost_reconciled: costReconciled,
        worker_id: null,
        lease_expires_at: null,
        updated_at: nowIso
      })
    }).catch(() => {});

    await recordEventFn({
      jobId: job.id,
      workspaceId: job.workspace_id,
      fromStatus: currentStatus,
      toStatus: retryPlan.status,
      stage: retryPlan.status === "failed" ? "failed" : "retry_scheduled",
      workerId,
      details: {
        error_category: classification.category,
        retryable: classification.retryable,
        retry_count: retryPlan.retryCount,
        next_retry_at: retryPlan.nextRetryAt,
        cost_reconciled: costReconciled
      }
    });

    return {
      ok: false,
      status: retryPlan.status,
      jobId: job.id,
      errorCategory: classification.category,
      retryable: classification.retryable,
      error: String(err?.message || err),
      retryPlan,
      costReconciled
    };
  } finally {
    clearInterval(hbTimer);
    if (cleanupLocalOutput && localOutPath && fs.existsSync(localOutPath)) {
      try { fs.unlinkSync(localOutPath); } catch {}
    }
  }
}

async function reconcileReapedJobs(reapedResult, deps = {}) {
  const restFn = deps.rest || rest;
  const releaseCostFn = deps.releaseAiCost || releaseAiCost;
  const jobs = Array.isArray(reapedResult?.jobs) ? reapedResult.jobs : [];
  const reconciled = [];

  for (const j of jobs) {
    if (j.to_status === "failed" && !j.cost_reconciled && j.cost_reference_key) {
      await releaseCostFn(j.workspace_id, j.cost_reference_key, "WORKER_CRASH_LEASE_EXPIRED").catch(() => {});
      await restFn(`video_render_jobs?id=eq.${encodeURIComponent(j.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ cost_reconciled: true, updated_at: new Date().toISOString() })
      }).catch(() => {});
      reconciled.push(j.id);
    }
  }
  return reconciled;
}

class VideoRenderWorkerDaemon {
  constructor(options = {}) {
    this.config = getWorkerConfig(process.env, options);
    this.deps = options.deps || {};
    this.restFn = this.deps.rest || rest;
    this.activeJobs = new Map();
    this.running = false;
    this.draining = false;
    this.processedCount = 0;
    this.failedCount = 0;
    this.pollTimer = null;
    this.heartbeatTimer = null;
    this.reaperTimer = null;
    this.startedAt = new Date().toISOString();
    this.lastResults = [];
  }

  async upsertHeartbeat(status) {
    const nowIso = new Date().toISOString();
    try {
      await this.restFn("video_worker_heartbeats?on_conflict=worker_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: JSON.stringify({
          worker_id: this.config.workerId,
          hostname: this.config.hostname,
          pid: this.config.pid,
          status,
          concurrency_limit: this.config.concurrencyLimit,
          active_jobs: this.activeJobs.size,
          processed_count: this.processedCount,
          failed_count: this.failedCount,
          last_heartbeat_at: nowIso,
          started_at: this.startedAt,
          updated_at: nowIso
        })
      });
    } catch {
      // Heartbeat failure should not crash an in-flight worker loop
    }
  }

  async claimOneJob() {
    if (this.deps.claimJob) {
      return this.deps.claimJob(this.config.workerId, this.config.leaseSeconds);
    }
    const rows = await this.restFn("rpc/aivanta_claim_video_render_job", {
      method: "POST",
      body: JSON.stringify({
        p_worker_id: this.config.workerId,
        p_lease_seconds: this.config.leaseSeconds
      })
    });
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  }

  async reapOnce() {
    const reaped = this.deps.reapJobs
      ? await this.deps.reapJobs(50, this.config.baseBackoffSec)
      : await this.restFn("rpc/aivanta_reap_stuck_video_render_jobs", {
          method: "POST",
          body: JSON.stringify({ p_limit: 50, p_base_backoff_sec: this.config.baseBackoffSec })
        });
    const payload = Array.isArray(reaped) ? reaped[0] : reaped;
    const reconciledIds = await reconcileReapedJobs(payload, { ...this.deps, rest: this.restFn });
    return { reaped: payload || { ok: true, reaped_count: 0, jobs: [] }, reconciledIds };
  }

  async pollOnce() {
    if (this.draining) return 0;
    let launched = 0;
    while (!this.draining && this.activeJobs.size < this.config.concurrencyLimit) {
      const job = await this.claimOneJob();
      if (!job) break;
      launched++;
      const promise = executeClaimedJob(job, {
        ...this.deps,
        rest: this.restFn,
        config: this.config,
        workerId: this.config.workerId
      })
        .then((res) => {
          this.lastResults.push(res);
          if (res.ok) this.processedCount++;
          else this.failedCount++;
          return res;
        })
        .catch((err) => {
          this.failedCount++;
          return { ok: false, status: "failed", jobId: job.id, error: String(err?.message || err) };
        })
        .finally(() => {
          this.activeJobs.delete(job.id);
        });
      this.activeJobs.set(job.id, promise);
    }
    return launched;
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this.draining = false;
    await this.upsertHeartbeat("running");
    await this.reapOnce().catch(() => {});
    await this.pollOnce().catch(() => {});

    this.pollTimer = setInterval(() => {
      if (!this.draining) this.pollOnce().catch(() => {});
    }, this.config.pollIntervalMs);
    this.heartbeatTimer = setInterval(() => {
      this.upsertHeartbeat(this.draining ? "draining" : "running").catch(() => {});
    }, this.config.heartbeatIntervalMs);
    this.reaperTimer = setInterval(() => {
      if (!this.draining) this.reapOnce().catch(() => {});
    }, this.config.reaperIntervalMs);

    if (typeof this.pollTimer.unref === "function") this.pollTimer.unref();
    if (typeof this.heartbeatTimer.unref === "function") this.heartbeatTimer.unref();
    if (typeof this.reaperTimer.unref === "function") this.reaperTimer.unref();
  }

  async shutdown(reason = "SIGTERM") {
    if (!this.running && this.draining) {
      return { ok: true, reason, inFlightDrained: 0, timedOut: false };
    }
    this.draining = true;
    if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
    if (this.reaperTimer) { clearInterval(this.reaperTimer); this.reaperTimer = null; }
    await this.upsertHeartbeat("draining");

    const inFlightCount = this.activeJobs.size;
    let timedOut = false;
    if (inFlightCount > 0) {
      const waitAll = Promise.allSettled(Array.from(this.activeJobs.values()));
      const grace = new Promise((resolve) => {
        const t = setTimeout(() => { timedOut = true; resolve("timeout"); }, this.config.shutdownGraceMs);
        if (typeof t.unref === "function") t.unref();
      });
      await Promise.race([waitAll, grace]);
    }

    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
    this.running = false;
    await this.upsertHeartbeat("stopped");

    return {
      ok: true,
      reason,
      workerId: this.config.workerId,
      inFlightDrained: inFlightCount,
      remainingActive: this.activeJobs.size,
      processedCount: this.processedCount,
      failedCount: this.failedCount,
      timedOut
    };
  }
}

module.exports = {
  VIDEO_RENDERS_BUCKET,
  MAX_UPLOAD_BYTES,
  ALLOWED_MIME_TYPES,
  DEFAULT_SIGNED_URL_TTL_SEC,
  MAX_SIGNED_URL_TTL_SEC,
  getWorkerConfig,
  buildWorkspaceVideoStoragePath,
  assertWorkspaceStoragePath,
  validateRenderedFile,
  uploadRenderedVideoToPrivateStorage,
  createWorkspaceSignedVideoUrl,
  classifyRenderError,
  computeExponentialBackoff,
  executeClaimedJob,
  reconcileReapedJobs,
  VideoRenderWorkerDaemon
};
