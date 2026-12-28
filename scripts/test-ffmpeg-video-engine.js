"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const {
  EXPORT_PRESETS,
  generateSrtFromSegments,
  estimateRenderCostUsd,
  computeNextRetry,
  checkFfmpegAvailable,
  probeMedia,
  renderVideo
} = require("../netlify/functions/_shared/ffmpeg-video-engine");
const { processSingleJob } = require("../scripts/video-render-worker");

async function main() {
  const avail = checkFfmpegAvailable();
  assert.equal(avail.ffmpegAvailable, true, "ffmpeg must be installed");
  assert.equal(avail.ffprobeAvailable, true, "ffprobe must be installed");
  assert.ok(Object.keys(EXPORT_PRESETS).length >= 5, "Must expose at least 5 export presets");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aivanta-ffmpeg-test-"));
  try {
    const srcVideo = path.join(tmpDir, "source-16x9.mp4");
    const bgmAudio = path.join(tmpDir, "bgm.wav");
    const outReels = path.join(tmpDir, "out-reels-9x16.mp4");
    const outSquare = path.join(tmpDir, "out-square-1x1.mp4");

    // 1. Generate a REAL 3-second 16:9 source video with 2 distinct scenes (purple -> emerald at 1.5s) + 440Hz audio
    const genSrc = spawnSync("ffmpeg", [
      "-y", "-hide_banner",
      "-f", "lavfi", "-i", "color=c=#4c1d95:s=1280x720:d=1.5:r=30",
      "-f", "lavfi", "-i", "color=c=#10b981:s=1280x720:d=1.5:r=30",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=3.0",
      "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
      "-map", "[v]", "-map", "2:a",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "128k",
      srcVideo
    ], { encoding: "utf8" });
    assert.equal(genSrc.status, 0, "Failed to generate test source video: " + genSrc.stderr);

    // Generate a 2s background music WAV (220Hz sine)
    const genBgm = spawnSync("ffmpeg", [
      "-y", "-hide_banner",
      "-f", "lavfi", "-i", "sine=frequency=220:duration=2.0",
      bgmAudio
    ], { encoding: "utf8" });
    assert.equal(genBgm.status, 0, "Failed to generate test BGM: " + genBgm.stderr);

    // 2. Generate multilingual UZ / RU / EN UTF-8 SRT subtitles
    const uzSrt = generateSrtFromSegments([
      { start: 0.0, end: 1.1, text: "AIVANTA — O‘zbekiston uchun AI Marketing OS" },
      { start: 1.1, end: 2.3, text: "Тезкор 9:16 Reels ва TikTok видео тайёрлаш" }
    ], "uz");
    assert.equal(uzSrt.cueCount, 2);
    assert.ok(uzSrt.srt.includes("00:00:00,000 --> 00:00:01,100"));

    // 3. Execute REAL FFmpeg render: trim (0.2s -> 2.6s) + 9:16 smart crop (1080x1920) + SRT burn-in + BGM mix + loudnorm + scene detection
    const renderRes = renderVideo({
      inputPath: srcVideo,
      outputPath: outReels,
      preset: "reels_hd",
      aspectRatio: "9:16",
      trimStartSec: 0.2,
      trimEndSec: 2.6,
      subtitlesSrt: uzSrt.srt,
      subtitleLang: "uz",
      backgroundMusicPath: bgmAudio,
      normalizeAudio: true,
      runSceneDetection: true,
      sceneThreshold: 0.2
    });

    assert.equal(renderRes.ok, true);
    assert.equal(renderRes.subtitlesBurnedIn, true);
    assert.ok(renderRes.scenes.length >= 1, "Scene detection must find the 1.5s color cut");
    assert.ok(renderRes.actualCostUsd > 0, "Render cost must be > 0");

    // 4. Independent ffprobe verification of rendered MP4
    const verified = probeMedia(outReels);
    assert.equal(verified.valid, true);
    assert.equal(verified.width, 1080, "Reels HD width must be 1080");
    assert.equal(verified.height, 1920, "Reels HD height must be 1920");
    assert.equal(verified.videoCodec, "h264", "Video codec must be h264");
    assert.equal(verified.audioCodec, "aac", "Audio codec must be aac");
    assert.ok(verified.sizeBytes > 10000, "Rendered MP4 must be non-trivial size");
    assert.ok(verified.durationSec >= 2.0 && verified.durationSec <= 2.8, `Trimmed duration expected ~2.4s, got ${verified.durationSec}s`);

    // 5. Verify worker queue lifecycle on a 1:1 square preset
    const updates = [];
    const workerOut = await processSingleJob({
      id: "job-square-1",
      source_local_path: srcVideo,
      output_local_path: outSquare,
      preset: "square_feed",
      aspect_ratio: "1:1",
      trim_start_sec: 0,
      trim_end_sec: 1.5,
      subtitle_lang: "en",
      subtitles_srt: generateSrtFromSegments([{ start: 0, end: 1.2, text: "AIVANTA Real Render" }], "en").srt,
      normalize_audio: true
    }, {
      updateJob: async (id, patch) => updates.push({ id, ...patch })
    });

    assert.equal(workerOut.ok, true);
    assert.equal(workerOut.status, "completed");
    assert.equal(workerOut.result.probe.width, 1080);
    assert.equal(workerOut.result.probe.height, 1080);
    assert.ok(updates.some((u) => u.status === "processing"));
    assert.ok(updates.some((u) => u.status === "completed" && u.progress_pct === 100));

    // 6. Negative test: missing source MUST fail & schedule retry (NEVER simulate success!)
    const failUpdates = [];
    const failOut = await processSingleJob({
      id: "job-missing-src",
      source_local_path: path.join(tmpDir, "does-not-exist.mp4"),
      retry_count: 0,
      max_retries: 3
    }, {
      updateJob: async (id, patch) => failUpdates.push({ id, ...patch })
    });
    assert.equal(failOut.ok, false);
    assert.equal(failOut.status, "retry_scheduled");
    assert.equal(computeNextRetry(3, 3).status, "failed");
    assert.ok(estimateRenderCostUsd({ durationSec: 60, preset: "youtube_hd" }) >= 0.05);

    console.log("REAL FFmpeg Video Engine PASS:", JSON.stringify({
      reels_probe: verified,
      scenes_detected: renderRes.scenes,
      square_probe: workerOut.result.probe,
      render_ms: renderRes.renderMs
    }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
