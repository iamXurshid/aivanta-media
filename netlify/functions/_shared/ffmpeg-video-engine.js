"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

let providerAbstraction = null;
try {
  providerAbstraction = require("./ai-provider-abstraction");
} catch {
  providerAbstraction = null;
}

const EXPORT_PRESETS = Object.freeze({
  reels_hd: {
    id: "reels_hd",
    label: "Instagram Reels HD (9:16)",
    aspectRatio: "9:16",
    width: 1080,
    height: 1920,
    fps: 30,
    videoCodec: "libx264",
    preset: "veryfast",
    crf: 21,
    audioCodec: "aac",
    audioBitrate: "128k",
    costPerMinuteUsd: 0.04
  },
  tiktok_hd: {
    id: "tiktok_hd",
    label: "TikTok Vertical HD (9:16)",
    aspectRatio: "9:16",
    width: 1080,
    height: 1920,
    fps: 30,
    videoCodec: "libx264",
    preset: "veryfast",
    crf: 21,
    audioCodec: "aac",
    audioBitrate: "128k",
    costPerMinuteUsd: 0.04
  },
  youtube_hd: {
    id: "youtube_hd",
    label: "YouTube Full HD (16:9)",
    aspectRatio: "16:9",
    width: 1920,
    height: 1080,
    fps: 30,
    videoCodec: "libx264",
    preset: "veryfast",
    crf: 20,
    audioCodec: "aac",
    audioBitrate: "192k",
    costPerMinuteUsd: 0.05
  },
  square_feed: {
    id: "square_feed",
    label: "Square Feed (1:1)",
    aspectRatio: "1:1",
    width: 1080,
    height: 1080,
    fps: 30,
    videoCodec: "libx264",
    preset: "veryfast",
    crf: 21,
    audioCodec: "aac",
    audioBitrate: "128k",
    costPerMinuteUsd: 0.035
  },
  preview_fast: {
    id: "preview_fast",
    label: "Fast Preview (9:16)",
    aspectRatio: "9:16",
    width: 540,
    height: 960,
    fps: 24,
    videoCodec: "libx264",
    preset: "ultrafast",
    crf: 28,
    audioCodec: "aac",
    audioBitrate: "96k",
    costPerMinuteUsd: 0.01
  }
});

const ASPECT_DIMENSIONS = Object.freeze({
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "16:9": { width: 1920, height: 1080 }
});

function formatSrtTime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  const pad = (n, len = 2) => String(n).padStart(len, "0");
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)},${pad(Math.min(999, ms), 3)}`;
}

function generateSrtFromSegments(segments, lang = "uz") {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new Error("At least one subtitle segment is required.");
  }
  const normalizedLang = ["uz", "ru", "en"].includes(lang) ? lang : "uz";
  const blocks = segments.map((seg, idx) => {
    const start = Number(seg.start ?? seg.startSec ?? 0);
    const end = Number(seg.end ?? seg.endSec ?? start + 2);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      throw new Error(`Invalid subtitle timing at segment ${idx + 1}`);
    }
    const text = String(seg.text || "").trim();
    if (!text) throw new Error(`Empty subtitle text at segment ${idx + 1}`);
    return `${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${text}`;
  });
  return {
    language: normalizedLang,
    srt: blocks.join("\n\n") + "\n",
    cueCount: blocks.length
  };
}

function buildSmartCropFilter(aspectRatio, customWidth, customHeight) {
  const dims = ASPECT_DIMENSIONS[aspectRatio] || ASPECT_DIMENSIONS["9:16"];
  const w = Number(customWidth) || dims.width;
  const h = Number(customHeight) || dims.height;
  return `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`;
}

function escapeSubtitlePath(filePath) {
  return String(filePath)
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'");
}

function estimateRenderCostUsd({ durationSec = 30, preset = "reels_hd", hasVoiceover = false, hasSubtitles = false } = {}) {
  const p = EXPORT_PRESETS[preset] || EXPORT_PRESETS.reels_hd;
  const mins = Math.max(0.1, (Number(durationSec) || 30) / 60);
  const base = mins * p.costPerMinuteUsd;
  const extra = (hasVoiceover ? 0.015 : 0) + (hasSubtitles ? 0.005 : 0);
  return Number((base + extra).toFixed(4));
}

function computeNextRetry(retryCount, maxRetries = 3, nowMs = Date.now()) {
  const nextCount = Number(retryCount || 0) + 1;
  if (nextCount > Number(maxRetries ?? 3)) {
    return { canRetry: false, status: "failed", retryCount: nextCount, nextRetryAt: null };
  }
  const backoffSec = Math.min(900, 30 * Math.pow(2, nextCount - 1));
  return {
    canRetry: true,
    status: "retry_scheduled",
    retryCount: nextCount,
    nextRetryAt: new Date(nowMs + backoffSec * 1000).toISOString(),
    backoffSec
  };
}

function checkFfmpegAvailable(ffmpegBin = "ffmpeg", ffprobeBin = "ffprobe") {
  const ff = spawnSync(ffmpegBin, ["-version"], { encoding: "utf8" });
  const fp = spawnSync(ffprobeBin, ["-version"], { encoding: "utf8" });
  return {
    ffmpegAvailable: ff.status === 0,
    ffprobeAvailable: fp.status === 0,
    ffmpegVersion: ff.status === 0 ? (ff.stdout.split("\n")[0] || "").trim() : null,
    ffprobeVersion: fp.status === 0 ? (fp.stdout.split("\n")[0] || "").trim() : null
  };
}

function probeMedia(filePath, { ffprobeBin = "ffprobe" } = {}) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`Media file does not exist: ${filePath}`);
  }
  const stat = fs.statSync(filePath);
  if (!stat.size) {
    throw new Error(`Media file is empty (0 bytes): ${filePath}`);
  }
  const res = spawnSync(
    ffprobeBin,
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", filePath],
    { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }
  );
  if (res.status !== 0) {
    throw new Error(`ffprobe failed: ${(res.stderr || res.error?.message || "unknown error").trim()}`);
  }
  const parsed = JSON.parse(res.stdout || "{}");
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const vStream = streams.find((s) => s.codec_type === "video") || null;
  const aStream = streams.find((s) => s.codec_type === "audio") || null;
  const durationSec = Number(parsed.format?.duration || vStream?.duration || 0);

  return {
    valid: Boolean(vStream && stat.size > 0 && durationSec > 0),
    sizeBytes: stat.size,
    durationSec: Number(durationSec.toFixed(3)),
    width: vStream ? Number(vStream.width) : 0,
    height: vStream ? Number(vStream.height) : 0,
    videoCodec: vStream ? vStream.codec_name : null,
    audioCodec: aStream ? aStream.codec_name : null,
    hasVideo: Boolean(vStream),
    hasAudio: Boolean(aStream),
    bitRate: Number(parsed.format?.bit_rate || 0)
  };
}

function detectScenes(inputPath, { threshold = 0.3, ffmpegBin = "ffmpeg" } = {}) {
  if (!inputPath || !fs.existsSync(inputPath)) {
    throw new Error(`Cannot detect scenes; input missing: ${inputPath}`);
  }
  const t = Math.min(0.95, Math.max(0.05, Number(threshold) || 0.3));
  const res = spawnSync(
    ffmpegBin,
    ["-hide_banner", "-i", inputPath, "-vf", `select='gt(scene,${t})',showinfo`, "-f", "null", "-"],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }
  );
  if (res.status !== 0) {
    throw new Error(`Scene detection failed: ${(res.stderr || "").slice(-400)}`);
  }
  const scenes = [];
  const re = /pts_time:([0-9]+(?:\.[0-9]+)?)/g;
  let m;
  while ((m = re.exec(res.stderr || "")) !== null) {
    scenes.push(Number(Number(m[1]).toFixed(3)));
  }
  return scenes;
}

function validateRenderJobInput(payload) {
  const errors = [];
  if (!payload || typeof payload !== "object") {
    return { valid: false, errors: ["Payload must be a JSON object."] };
  }
  const sourceUrl = String(payload.source_url || payload.sourceUrl || "").trim();
  if (!sourceUrl) errors.push("source_url is required.");
  const preset = String(payload.preset || "reels_hd");
  if (!EXPORT_PRESETS[preset]) errors.push(`Unsupported preset: ${preset}`);
  const aspectRatio = String(payload.aspect_ratio || payload.aspectRatio || EXPORT_PRESETS[preset]?.aspectRatio || "9:16");
  if (!ASPECT_DIMENSIONS[aspectRatio]) errors.push(`Unsupported aspect_ratio: ${aspectRatio}`);
  const trimStart = Number(payload.trim_start_sec ?? payload.trimStartSec ?? 0);
  const trimEnd = payload.trim_end_sec ?? payload.trimEndSec ?? null;
  if (!Number.isFinite(trimStart) || trimStart < 0) errors.push("trim_start_sec must be >= 0.");
  if (trimEnd !== null && trimEnd !== undefined && trimEnd !== "") {
    const endNum = Number(trimEnd);
    if (!Number.isFinite(endNum) || endNum <= trimStart) {
      errors.push("trim_end_sec must be greater than trim_start_sec.");
    }
  }
  const subtitleLang = String(payload.subtitle_lang || payload.subtitleLang || "uz");
  if (!["uz", "ru", "en", "none"].includes(subtitleLang)) {
    errors.push(`Unsupported subtitle_lang: ${subtitleLang}`);
  }
  return {
    valid: errors.length === 0,
    errors,
    normalized: {
      source_url: sourceUrl,
      preset,
      aspect_ratio: aspectRatio,
      trim_start_sec: trimStart,
      trim_end_sec: trimEnd === null || trimEnd === undefined || trimEnd === "" ? null : Number(trimEnd),
      subtitle_lang: subtitleLang,
      subtitles_srt: payload.subtitles_srt ? String(payload.subtitles_srt) : null,
      background_music_url: payload.background_music_url ? String(payload.background_music_url).trim() : null,
      voiceover_url: payload.voiceover_url ? String(payload.voiceover_url).trim() : null,
      normalize_audio: payload.normalize_audio !== false
    }
  };
}

/**
 * Executes a REAL FFmpeg render. Never simulates success when FFmpeg fails or output is invalid.
 */
function renderVideo({
  inputPath,
  outputPath,
  preset = "reels_hd",
  aspectRatio = null,
  trimStartSec = 0,
  trimEndSec = null,
  subtitlesSrt = null,
  subtitleSegments = null,
  subtitleLang = "uz",
  backgroundMusicPath = null,
  voiceoverPath = null,
  normalizeAudio = true,
  runSceneDetection = true,
  sceneThreshold = 0.3,
  ffmpegBin = "ffmpeg",
  ffprobeBin = "ffprobe"
} = {}) {
  const startedAt = Date.now();
  if (!inputPath || !fs.existsSync(inputPath)) {
    throw new Error(`Render aborted: input video not found at ${inputPath}`);
  }
  if (!outputPath) {
    throw new Error("Render aborted: outputPath is required.");
  }
  const presetCfg = EXPORT_PRESETS[preset] || EXPORT_PRESETS.reels_hd;
  const targetAspect = aspectRatio || presetCfg.aspectRatio;
  const targetDims = preset === "preview_fast"
    ? { width: presetCfg.width, height: presetCfg.height }
    : (ASPECT_DIMENSIONS[targetAspect] || { width: presetCfg.width, height: presetCfg.height });

  const inputProbe = probeMedia(inputPath, { ffprobeBin });
  if (!inputProbe.hasVideo) {
    throw new Error("Render aborted: input file has no video stream.");
  }

  let tempSrtPath = null;
  let srtText = subtitlesSrt;
  if (!srtText && Array.isArray(subtitleSegments) && subtitleSegments.length > 0 && subtitleLang !== "none") {
    srtText = generateSrtFromSegments(subtitleSegments, subtitleLang).srt;
  }

  try {
    const args = ["-y", "-hide_banner"];

    if (Number(trimStartSec) > 0) {
      args.push("-ss", String(Number(trimStartSec)));
    }
    if (trimEndSec !== null && trimEndSec !== undefined && Number(trimEndSec) > Number(trimStartSec || 0)) {
      args.push("-to", String(Number(trimEndSec)));
    }
    args.push("-i", inputPath);

    let nextInputIdx = 1;
    let bgmIdx = null;
    let voIdx = null;
    if (backgroundMusicPath && fs.existsSync(backgroundMusicPath)) {
      args.push("-stream_loop", "-1", "-i", backgroundMusicPath);
      bgmIdx = nextInputIdx++;
    }
    if (voiceoverPath && fs.existsSync(voiceoverPath)) {
      args.push("-i", voiceoverPath);
      voIdx = nextInputIdx++;
    }

    const vFilters = [buildSmartCropFilter(targetAspect, targetDims.width, targetDims.height), `fps=${presetCfg.fps}`];
    if (srtText && subtitleLang !== "none") {
      tempSrtPath = path.join(os.tmpdir(), `aivanta-sub-${crypto.randomUUID()}.srt`);
      fs.writeFileSync(tempSrtPath, srtText, "utf8");
      const escaped = escapeSubtitlePath(tempSrtPath);
      vFilters.push(`subtitles='${escaped}':charenc=UTF-8:force_style='FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00120A1E,Outline=2'`);
    }

    const filterComplexParts = [`[0:v]${vFilters.join(",")}[vout]`];
    const audioInputs = [];

    if (inputProbe.hasAudio) {
      audioInputs.push("[0:a]");
    }
    if (bgmIdx !== null) {
      filterComplexParts.push(`[${bgmIdx}:a]volume=0.22[bgm]`);
      audioInputs.push("[bgm]");
    }
    if (voIdx !== null) {
      filterComplexParts.push(`[${voIdx}:a]volume=1.0[vo]`);
      audioInputs.push("[vo]");
    }

    let audioMap = null;
    if (audioInputs.length === 1) {
      if (normalizeAudio) {
        filterComplexParts.push(`${audioInputs[0]}loudnorm=I=-16:TP=-1.5:LRA=11[aout]`);
        audioMap = "[aout]";
      } else {
        audioMap = audioInputs[0].replace(/^\[/, "").replace(/\]$/, "");
      }
    } else if (audioInputs.length > 1) {
      const mixChain = `${audioInputs.join("")}amix=inputs=${audioInputs.length}:duration=first:dropout_transition=2`;
      if (normalizeAudio) {
        filterComplexParts.push(`${mixChain},loudnorm=I=-16:TP=-1.5:LRA=11[aout]`);
      } else {
        filterComplexParts.push(`${mixChain}[aout]`);
      }
      audioMap = "[aout]";
    }

    args.push("-filter_complex", filterComplexParts.join(";"));
    args.push("-map", "[vout]");
    if (audioMap) {
      args.push("-map", audioMap);
      args.push("-c:a", presetCfg.audioCodec, "-b:a", presetCfg.audioBitrate);
    } else {
      args.push("-an");
    }

    args.push(
      "-c:v", presetCfg.videoCodec,
      "-preset", presetCfg.preset,
      "-crf", String(presetCfg.crf),
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      outputPath
    );

    const ffRes = spawnSync(ffmpegBin, args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    if (ffRes.status !== 0) {
      throw new Error(`FFmpeg render failed (exit ${ffRes.status}): ${(ffRes.stderr || ffRes.error?.message || "").slice(-600)}`);
    }

    const outProbe = probeMedia(outputPath, { ffprobeBin });
    if (!outProbe.valid) {
      throw new Error("Render verification failed: output MP4 is invalid or has no video stream.");
    }

    const scenes = runSceneDetection ? detectScenes(inputPath, { threshold: sceneThreshold, ffmpegBin }) : [];
    const actualCostUsd = estimateRenderCostUsd({
      durationSec: outProbe.durationSec,
      preset,
      hasVoiceover: voIdx !== null,
      hasSubtitles: Boolean(srtText && subtitleLang !== "none")
    });

    return {
      ok: true,
      outputPath,
      preset: presetCfg.id,
      aspectRatio: targetAspect,
      probe: outProbe,
      scenes,
      actualCostUsd,
      renderMs: Date.now() - startedAt,
      subtitlesBurnedIn: Boolean(tempSrtPath)
    };
  } finally {
    if (tempSrtPath && fs.existsSync(tempSrtPath)) {
      try { fs.unlinkSync(tempSrtPath); } catch {}
    }
  }
}

function getVideoProviderCapabilities(env = process.env) {
  if (providerAbstraction && typeof providerAbstraction.getProviderRegistry === "function") {
    return providerAbstraction.getProviderRegistry(env);
  }
  return {
    local_ffmpeg: checkFfmpegAvailable()
  };
}

module.exports = {
  EXPORT_PRESETS,
  ASPECT_DIMENSIONS,
  formatSrtTime,
  generateSrtFromSegments,
  buildSmartCropFilter,
  estimateRenderCostUsd,
  computeNextRetry,
  checkFfmpegAvailable,
  probeMedia,
  detectScenes,
  validateRenderJobInput,
  renderVideo,
  getVideoProviderCapabilities
};
