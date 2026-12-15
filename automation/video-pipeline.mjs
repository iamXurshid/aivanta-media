import { startAgentRun, finishAgentRun, recordVideoAsset } from "./agent-observability.mjs";
// AIVANTA 15-second vertical video worker.
// Runs on GitHub Actions with Node 20 + ffmpeg. No third-party npm packages required.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const required = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GEMINI_API_KEY"];
for (const key of required) {
  if (!process.env[key]) throw new Error(`Missing required secret: ${key}`);
}
const base = process.env.SUPABASE_URL.replace(/\/+$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

async function db(path, options = {}) {
  const response = await fetch(`${base}/rest/v1/${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) },
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Supabase ${response.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}

async function ensureJobs() {
  const articles = await db("articles?select=id,title,excerpt,body,category,source_urls,image_url,published_at&status=eq.published&order=published_at.desc&limit=40");
  for (const article of articles) {
    await db("video_jobs?on_conflict=article_id", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify({ article_id: article.id, status: "queued" }),
    });
  }
  console.log(`Scanned ${articles.length} published articles and ensured video jobs exist.`);
}

async function geminiScript(article) {
  const prompt = [
    "You are AIVANTA's short-form technology news producer.",
    "Create a factual 15-second English vertical-video script based only on the supplied article.",
    "Return ONLY JSON with keys: hook, narration, title, caption, hashtags.",
    "Rules: narration 24-34 spoken words maximum; hook 3-7 words; concise spoken sentences; no invented details, quotes, numbers or predictions; preserve uncertainty; do not imply independent verification; title max 70 characters; caption max 240 characters; hashtags array of 3-5 relevant strings without #.",
    "The narration should be understandable when heard once and fit a professional neutral-American news voice.",
    "ARTICLE:",
    JSON.stringify({
      title: article.title,
      excerpt: article.excerpt,
      body: String(article.body || "").slice(0, 7000),
      category: article.category,
      sources: article.source_urls || [],
    }),
  ].join("\n");
  const models = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
  let lastError = "";
  for (const model of models) {
    let response;
    try {
      response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.25 },
          }),
          // Give the model time to respond, but continue to the fallback on timeout.
          signal: AbortSignal.timeout(60000),
        },
      );
    } catch (error) {
      lastError = `Gemini ${model} request failed: ${error.name === "TimeoutError" || error.name === "AbortError" ? "request timed out after 60 seconds" : error.message}`;
      console.warn(lastError);
      continue;
    }
    if (response.ok) {
      const data = await response.json();
      const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!raw) throw new Error("Gemini returned no video script.");
      const parsed = JSON.parse(raw);
      if (!parsed.narration || parsed.narration.trim().split(/\\s+/).length > 36) {
        throw new Error("Narration is empty or exceeds the 15-second word limit.");
      }
      return parsed;
    }
    lastError = `Gemini ${model} HTTP ${response.status}: ${(await response.text()).slice(0, 400)}`;
    if (![408, 429, 500, 502, 503, 504].includes(response.status)) break;
  }
  throw new Error(lastError || "Gemini script generation failed.");
}

async function synthesize(text, outputPath) {
  // Local eSpeak NG keeps narration generation independent of paid cloud TTS APIs.
  // The GitHub Actions runner installs espeak-ng; no API key or billing account is needed.
  await run("espeak-ng", [
    "-v", process.env.ESPEAK_VOICE || "en-us",
    "-s", process.env.ESPEAK_SPEED || "158",
    "-p", process.env.ESPEAK_PITCH || "45",
    "-a", "170",
    "-w", outputPath,
    text,
  ]);
}

function wrapText(value, maxChars) {
  const words = String(value || "").trim().split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxChars && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.join("\\n");
}

function escapeDrawtext(value) {
  return String(value || "").replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'").replace(/%/g, "\\%").replace(/\n/g, " ");
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error(`${command} exited ${code}: ${stderr.slice(-1800)}`)));
  });
}

async function render(article, script, directory) {
  const imagePath = join(directory, "cover.jpg");
  const audioPath = join(directory, "voice.wav");
  const videoPath = join(directory, "short.mp4");
  await synthesize(script.narration, audioPath);

  let hasImage = false;
  if (article.image_url && /^https:\/\//i.test(article.image_url)) {
    try {
      const imageResponse = await fetch(article.image_url, { signal: AbortSignal.timeout(15000) });
      const type = imageResponse.headers.get("content-type") || "";
      if (imageResponse.ok && type.startsWith("image/")) {
        await writeFile(imagePath, Buffer.from(await imageResponse.arrayBuffer()));
        hasImage = true;
      }
    } catch (error) {
      console.log("Article image unavailable; using generated motion background:", error.message);
    }
  }

  const hookPath = join(directory, "hook.txt");
  const headlinePath = join(directory, "headline.txt");
  await writeFile(hookPath, wrapText(script.hook || article.title, 18), "utf8");
  await writeFile(headlinePath, wrapText(article.title, 30), "utf8");
  const baseFilter = [
    "scale=1080:1920:force_original_aspect_ratio=increase",
    "crop=1080:1920",
    "zoompan=z='min(zoom+0.0007,1.08)':d=450:s=1080x1920:fps=30",
    "eq=contrast=1.08:saturation=0.9:brightness=-0.08",
    "drawbox=x=0:y=0:w=1080:h=1920:color=0x061225@0.28:t=fill",
    `drawtext=textfile='${hookPath}':font='DejaVu Sans':fontcolor=white:fontsize=78:line_spacing=18:x=(w-text_w)/2:y=h*0.24:box=1:boxcolor=0x071426@0.62:boxborderw=34`,
    `drawtext=textfile='${headlinePath}':font='DejaVu Sans':fontcolor=white:fontsize=42:line_spacing=12:x=80:y=h*0.72:box=1:boxcolor=0x071426@0.72:boxborderw=24`,
    "fade=t=in:st=0:d=0.45",
    "fade=t=out:st=14.4:d=0.6",
  ].join(",");
  const args = hasImage
    ? ["-y", "-loop", "1", "-i", imagePath, "-i", audioPath, "-vf", baseFilter, "-map", "0:v:0", "-map", "1:a:0", "-t", "15", "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", videoPath]
    : ["-y", "-f", "lavfi", "-i", "color=c=#071426:s=1080x1920:r=30:d=15", "-i", audioPath, "-vf", baseFilter, "-map", "0:v:0", "-map", "1:a:0", "-t", "15", "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", videoPath];
  await run("ffmpeg", args);
  return videoPath;
}

async function uploadStorage(filePath, articleId) {
  const bytes = await readFile(filePath);
  const storagePath = `articles/${articleId}/${Date.now()}-${randomUUID()}.mp4`;
  const response = await fetch(`${base}/storage/v1/object/aivanta-videos/${storagePath}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "video/mp4", "x-upsert": "true" },
    body: bytes,
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw new Error(`Supabase Storage ${response.status}: ${(await response.text()).slice(0, 500)}`);
  return {
    storagePath,
    videoUrl: `${base}/storage/v1/object/public/aivanta-videos/${storagePath}`,
  };
}

async function main() {
  await ensureJobs();
  const jobs = await db("video_jobs?select=id,article_id,status,attempts&status=eq.queued&order=created_at.asc&limit=3");
  if (!jobs.length) {
    console.log("No queued video jobs.");
    return;
  }
  for (const job of jobs) {
    const claimed = await db(`video_jobs?id=eq.${job.id}&status=eq.queued`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ status: "processing", attempts: (job.attempts || 0) + 1, error: null, updated_at: new Date().toISOString() }),
    });
    if (!claimed?.length) continue;
    let directory;
    let agentRun = null;
    try {
      agentRun = await startAgentRun({ agentKey: "short-video-producer", name: "15-Second Video Producer", module: "studio", model: "gemini-3.8-flash", input: { workflow: "article-to-short-video", article_id: job.article_id, video_job_id: job.id } });
      if (agentRun?.disabled) {
        await db(`video_jobs?id=eq.${job.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "queued", updated_at: new Date().toISOString() }) });
        console.log("Video Producer agent paused in Agent Manager; returned job to queue.");
        continue;
      }
      const rows = await db(`articles?id=eq.${job.article_id}&select=id,title,excerpt,body,category,source_urls,image_url,published_at`);
      const article = rows?.[0];
      if (!article) throw new Error("Source article not found.");
      const script = await geminiScript(article);
      directory = await mkdtemp(join(tmpdir(), "aivanta-video-"));
      const videoPath = await render(article, script, directory);
      const uploaded = await uploadStorage(videoPath, article.id);
      await db(`video_jobs?id=eq.${job.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "rendered",
          script,
          video_url: uploaded.videoUrl,
          storage_path: uploaded.storagePath,
          rendered_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      });
      await recordVideoAsset(agentRun, article, uploaded, script);
      await finishAgentRun(agentRun, { output: { article_id: article.id, video_url: uploaded.videoUrl, status: "rendered" } });
      console.log("Rendered 15-second video:", article.title, uploaded.videoUrl);
    } catch (error) {
      console.error("Video job failed:", job.id, error.message);
      await finishAgentRun(agentRun, { status: "failed", error: error.message, output: { article_id: job.article_id, video_job_id: job.id } });
      await db(`video_jobs?id=eq.${job.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "failed", error: String(error.message).slice(0, 1500), updated_at: new Date().toISOString() }),
      });
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
