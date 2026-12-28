"use strict";
const { json, rest, authenticate } = require("./_shared/aivanta");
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

async function assertWorkspaceMember(workspaceId, userId) {
  const rows = await rest(
    `workspace_members?workspace_id=eq.${encodeURIComponent(workspaceId)}&user_id=eq.${encodeURIComponent(userId)}&select=workspace_id,role&limit=1`
  );
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });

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
          operation: async () => {
            const created = await rest("video_render_jobs", {
              method: "POST",
              body: JSON.stringify({
                workspace_id: workspaceId,
                created_by: auth.user.id,
                ...check.normalized,
                status: "queued",
                progress_pct: 0,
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
        const patch = action === "retry"
          ? { status: "queued", next_retry_at: null, error_message: null }
          : { status: "cancelled" };
        const updated = await rest(
          `video_render_jobs?id=eq.${encodeURIComponent(jobId)}&workspace_id=eq.${encodeURIComponent(workspaceId)}`,
          { method: "PATCH", body: JSON.stringify(patch) }
        );
        return json(200, { ok: true, job: Array.isArray(updated) ? updated[0] : updated });
      }

      return json(400, { error: `Unsupported action: ${action}` });
    }

    return json(405, { error: "Method not allowed." });
  } catch (err) {
    return json(err.status || err.guard?.status || 500, { error: err.message || "Video render engine error.", code: err.code || null, upgrade: err.upgrade || null });
  }
};
