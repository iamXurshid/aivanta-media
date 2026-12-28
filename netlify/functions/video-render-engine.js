"use strict";
const { json, rest, authenticate, handleCorsPreflight } = require("./_shared/aivanta");
const { checkRateLimit } = require("./_shared/rate-limiter");
const {
  EXPORT_PRESETS,
  validateRenderJobInput,
  estimateRenderCostUsd,
  generateSrtFromSegments,
  checkFfmpegAvailable,
  getVideoProviderCapabilities
} = require("./_shared/ffmpeg-video-engine");
const { executeWithFailClosedCostGuard } = require("./_shared/fail-closed-cost-guard");
const { releaseAiCost } = require("./_shared/ai-cost-guard");
const {
  VIDEO_RENDERS_BUCKET,
  DEFAULT_SIGNED_URL_TTL_SEC,
  createWorkspaceSignedVideoUrl
} = require("./_shared/video-render-worker-runtime");

async function assertWorkspaceMember(workspaceId, userId, restFn = rest) {
  const rows = await restFn(
    `workspace_members?workspace_id=eq.${encodeURIComponent(workspaceId)}&user_id=eq.${encodeURIComponent(userId)}&select=workspace_id,role&limit=1`
  );
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

async function handleSignedUrlRequest({ workspaceId, jobId, expiresIn, userId, restFn = rest, signFn = createWorkspaceSignedVideoUrl }) {
  if (!workspaceId || !jobId) {
    return json(400, { error: "workspace_id and job_id are required." });
  }
  const member = await assertWorkspaceMember(workspaceId, userId, restFn);
  if (!member) {
    return json(403, { error: "Workspace access denied." });
  }
  const rows = await restFn(
    `video_render_jobs?id=eq.${encodeURIComponent(jobId)}&workspace_id=eq.${encodeURIComponent(workspaceId)}&select=id,workspace_id,status,output_storage_path,output_mime_type,output_size_bytes&limit=1`
  );
  const job = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  if (!job) {
    return json(404, { error: "Video render job not found in this workspace." });
  }
  if (job.status !== "completed" || !job.output_storage_path) {
    return json(409, { error: "Signed URL is only available for completed video render jobs.", status: job.status });
  }
  const signed = await signFn({
    workspaceId,
    storagePath: job.output_storage_path,
    expiresIn: expiresIn ?? DEFAULT_SIGNED_URL_TTL_SEC
  });
  return json(200, {
    ok: true,
    job_id: job.id,
    workspace_id: job.workspace_id,
    bucket: signed.bucket || VIDEO_RENDERS_BUCKET,
    storage_path: signed.storagePath,
    mime_type: job.output_mime_type || "video/mp4",
    size_bytes: job.output_size_bytes || null,
    signed_url: signed.signedUrl,
    expires_in: signed.expiresIn,
    expires_at: signed.expiresAt
  });
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return handleCorsPreflight(event);

  const ipLimit = checkRateLimit({ endpoint: "video-render-engine", event, limit: 40, windowMs: 60_000 });
  if (!ipLimit.allowed) return ipLimit.response;
  try {
    const auth = await authenticate(event);
    if (auth.error) return auth.error;

    const userLimit = checkRateLimit({ endpoint: "video-render-engine", userId: auth.user.id, limit: 30, windowMs: 60_000 });
    if (!userLimit.allowed) return userLimit.response;

    if (event.httpMethod === "GET") {
      const qs = event.queryStringParameters || {};
      const workspaceId = String(qs.workspace_id || "").trim();

      if (String(qs.action || "") === "signed_url") {
        return await handleSignedUrlRequest({
          workspaceId,
          jobId: String(qs.job_id || "").trim(),
          expiresIn: qs.expires_in ? Number(qs.expires_in) : DEFAULT_SIGNED_URL_TTL_SEC,
          userId: auth.user.id
        });
      }

      const response = {
        ok: true,
        presets: Object.values(EXPORT_PRESETS),
        ffmpeg: checkFfmpegAvailable(),
        providers: getVideoProviderCapabilities(process.env),
        jobs: []
      };
      if (workspaceId) {
        const member = await assertWorkspaceMember(workspaceId, auth.user.id);
        if (!member) return json(403, { error: "Workspace access denied." });
        response.jobs = await rest(
          `video_render_jobs?workspace_id=eq.${encodeURIComponent(workspaceId)}&order=created_at.desc&limit=30`
        );
      }
      return json(200, response);
    }

    if (event.httpMethod === "POST") {
      const body = JSON.parse(event.body || "{}");
      const action = String(body.action || "enqueue");

      if (action === "generate_srt") {
        const srt = generateSrtFromSegments(body.segments, body.subtitle_lang || "uz");
        return json(200, { ok: true, ...srt });
      }

      const workspaceId = String(body.workspace_id || "").trim();
      if (!workspaceId) return json(400, { error: "workspace_id is required." });

      if (action === "signed_url") {
        return await handleSignedUrlRequest({
          workspaceId,
          jobId: String(body.job_id || "").trim(),
          expiresIn: body.expires_in ? Number(body.expires_in) : DEFAULT_SIGNED_URL_TTL_SEC,
          userId: auth.user.id
        });
      }

      const member = await assertWorkspaceMember(workspaceId, auth.user.id);
      if (!member) return json(403, { error: "Workspace access denied." });

      if (action === "enqueue") {
        const check = validateRenderJobInput(body);
        if (!check.valid) return json(400, { error: "Invalid render job parameters.", details: check.errors });
        const estCost = estimateRenderCostUsd({
          durationSec: body.duration_sec || 30,
          preset: check.normalized.preset,
          hasVoiceover: Boolean(check.normalized.voiceover_url),
          hasSubtitles: Boolean(check.normalized.subtitles_srt && check.normalized.subtitle_lang !== "none")
        });
        const guarded = await executeWithFailClosedCostGuard({
          workspaceId,
          userId: auth.user.id,
          endpoint: "video-render-engine:enqueue",
          metric: "monthly_videos",
          units: 1,
          provider: "ffmpeg_worker",
          model: check.normalized.preset || "reels_hd",
          rateKind: "video_render",
          estimatedUsd: Math.max(0.005, estCost),
          referenceKey: body.idempotency_key || null,
          dryRun: body.dry_run === true,
          operation: async ({ referenceKey, costReservation }) => {
            const created = await rest("video_render_jobs", {
              method: "POST",
              body: JSON.stringify({
                workspace_id: workspaceId,
                created_by: auth.user.id,
                ...check.normalized,
                status: "queued",
                stage: "queued",
                progress_pct: 0,
                idempotency_key: body.idempotency_key ? String(body.idempotency_key).slice(0, 128) : null,
                cost_reservation_id: costReservation?.event_id || costReservation?.id || null,
                cost_reference_key: referenceKey || null,
                cost_reconciled: false,
                estimated_cost_usd: estCost
              })
            });
            return { job: Array.isArray(created) ? created[0] : created, actual_cost_usd: estCost };
          }
        });
        if (guarded.dry_run) return json(200, guarded);
        return json(201, {
          ok: true,
          job: guarded.result.job,
          cost_guard: { reference_key: guarded.reference_key, estimated_cost_usd: guarded.estimated_cost_usd },
          note: "Job queued for real FFmpeg worker execution; status remains queued until actual render completes."
        });
      }

      if (action === "retry" || action === "cancel") {
        const jobId = String(body.job_id || "").trim();
        if (!jobId) return json(400, { error: "job_id is required." });

        const existingRows = await rest(
          `video_render_jobs?id=eq.${encodeURIComponent(jobId)}&workspace_id=eq.${encodeURIComponent(workspaceId)}&limit=1`
        );
        const existing = Array.isArray(existingRows) && existingRows.length > 0 ? existingRows[0] : null;
        if (!existing) return json(404, { error: "Video render job not found in this workspace." });

        const nowIso = new Date().toISOString();
        let patch;
        if (action === "retry") {
          patch = {
            status: "queued",
            stage: "queued",
            next_retry_at: null,
            error_message: null,
            error_category: null,
            worker_id: null,
            lease_expires_at: null,
            updated_at: nowIso
          };
        } else {
          let costReconciled = Boolean(existing.cost_reconciled);
          if (existing.cost_reference_key && !costReconciled) {
            await releaseAiCost(workspaceId, existing.cost_reference_key, "JOB_CANCELED").catch(() => {});
            costReconciled = true;
          }
          patch = {
            status: "canceled",
            stage: "canceled",
            canceled_at: nowIso,
            worker_id: null,
            lease_expires_at: null,
            cost_reconciled: costReconciled,
            updated_at: nowIso
          };
        }

        const updated = await rest(
          `video_render_jobs?id=eq.${encodeURIComponent(jobId)}&workspace_id=eq.${encodeURIComponent(workspaceId)}`,
          { method: "PATCH", body: JSON.stringify(patch) }
        );
        await rest("video_render_job_events", {
          method: "POST",
          body: JSON.stringify({
            job_id: jobId,
            workspace_id: workspaceId,
            from_status: existing.status,
            to_status: patch.status,
            stage: patch.stage,
            worker_id: null,
            details_json: { action, actor_user_id: auth.user.id }
          })
        }).catch(() => {});
        return json(200, { ok: true, job: Array.isArray(updated) ? updated[0] : updated });
      }

      return json(400, { error: `Unsupported action: ${action}` });
    }

    return json(405, { error: "Method not allowed." });
  } catch (err) {
    return json(err.status || err.guard?.status || 500, {
      error: err.message || "Video render engine error.",
      code: err.code || null,
      upgrade: err.upgrade || null
    });
  }
};

exports.handleSignedUrlRequest = handleSignedUrlRequest;
