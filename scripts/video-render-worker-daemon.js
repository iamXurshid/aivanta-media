#!/usr/bin/env node
"use strict";
const { checkFfmpegAvailable } = require("../netlify/functions/_shared/ffmpeg-video-engine");
const { VideoRenderWorkerDaemon, getWorkerConfig } = require("../netlify/functions/_shared/video-render-worker-runtime");

async function main() {
  const ffStatus = checkFfmpegAvailable();
  if (!ffStatus.ffmpegAvailable || !ffStatus.ffprobeAvailable) {
    console.error(JSON.stringify({ ok: false, error: "FFmpeg/FFprobe binary not available on this host.", ...ffStatus }));
    process.exit(1);
  }

  const onceMode = process.argv.includes("--once");
  const config = getWorkerConfig(process.env);
  const daemon = new VideoRenderWorkerDaemon(config);

  if (onceMode) {
    await daemon.upsertHeartbeat("running");
    const reapSummary = await daemon.reapOnce();
    const launched = await daemon.pollOnce();
    const shutdownSummary = await daemon.shutdown("ONCE_COMPLETE");
    console.log(JSON.stringify({
      ok: true,
      mode: "once",
      workerId: config.workerId,
      launched,
      reapedCount: reapSummary.reaped?.reaped_count || 0,
      reconciledCostCount: reapSummary.reconciledIds.length,
      shutdown: shutdownSummary
    }));
    process.exit(0);
  }

  let shuttingDown = false;
  const handleSignal = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(JSON.stringify({ event: "worker_shutdown_started", signal, workerId: config.workerId }));
    const summary = await daemon.shutdown(signal);
    console.log(JSON.stringify({ event: "worker_shutdown_complete", ...summary }));
    process.exit(0);
  };

  process.on("SIGINT", () => { handleSignal("SIGINT"); });
  process.on("SIGTERM", () => { handleSignal("SIGTERM"); });

  console.log(JSON.stringify({
    event: "worker_starting",
    workerId: config.workerId,
    concurrencyLimit: config.concurrencyLimit,
    pollIntervalMs: config.pollIntervalMs,
    leaseSeconds: config.leaseSeconds,
    jobTimeoutMs: config.jobTimeoutMs
  }));
  await daemon.start();
}

if (require.main === module) {
  main().catch((err) => {
    console.error(JSON.stringify({ ok: false, error: String(err?.message || err) }));
    process.exit(1);
  });
}

module.exports = { main };
