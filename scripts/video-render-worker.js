#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {
  renderVideo,
  computeNextRetry,
  checkFfmpegAvailable
} = require("../netlify/functions/_shared/ffmpeg-video-engine");

async function processSingleJob(job, deps = {}) {
  const updateJob = deps.updateJob || (async () => {});
  const runRender = deps.renderVideo || renderVideo;
  const outputDir = deps.outputDir || path.join("/tmp", "aivanta-renders");
  fs.mkdirSync(outputDir, { recursive: true });

  await updateJob(job.id, { status: "processing", progress_pct: 15, error_message: null });

  try {
    const outPath = job.output_local_path || path.join(outputDir, `${job.id || "render"}.mp4`);
    await updateJob(job.id, { status: "processing", progress_pct: 40 });

    const result = runRender({
      inputPath: job.source_local_path || job.source_url,
      outputPath: outPath,
      preset: job.preset || "reels_hd",
      aspectRatio: job.aspect_ratio || "9:16",
      trimStartSec: job.trim_start_sec || 0,
      trimEndSec: job.trim_end_sec ?? null,
      subtitlesSrt: job.subtitles_srt || null,
      subtitleLang: job.subtitle_lang || "uz",
      backgroundMusicPath: job.background_music_local_path || null,
      voiceoverPath: job.voiceover_local_path || null,
      normalizeAudio: job.normalize_audio !== false
    });

    await updateJob(job.id, {
      status: "completed",
      progress_pct: 100,
      output_storage_path: result.outputPath,
      scene_timestamps_json: result.scenes,
      output_metadata_json: result.probe,
      actual_cost_usd: result.actualCostUsd,
      error_message: null
    });

    return { ok: true, status: "completed", result };
  } catch (err) {
    const retryPlan = computeNextRetry(job.retry_count || 0, job.max_retries ?? 3);
    await updateJob(job.id, {
      status: retryPlan.status,
      retry_count: retryPlan.retryCount,
      next_retry_at: retryPlan.nextRetryAt,
      error_message: String(err.message || err).slice(0, 1000)
    });
    return { ok: false, status: retryPlan.status, error: err.message, retryPlan };
  }
}

if (require.main === module) {
  const status = checkFfmpegAvailable();
  if (!status.ffmpegAvailable || !status.ffprobeAvailable) {
    console.error("FFmpeg/FFprobe binary not available on this host.");
    process.exit(1);
  }
  const argIdx = process.argv.indexOf("--single-job");
  if (argIdx !== -1 && process.argv[argIdx + 1]) {
    const job = JSON.parse(fs.readFileSync(process.argv[argIdx + 1], "utf8"));
    processSingleJob(job).then((out) => {
      console.log(JSON.stringify(out, null, 2));
      process.exit(out.ok ? 0 : 1);
    });
  } else {
    console.log(JSON.stringify({ ready: true, worker: "aivanta-ffmpeg-render-worker", ...status }));
  }
}

module.exports = { processSingleJob };
