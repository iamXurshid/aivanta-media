import { assertProductionSupabaseUrl } from "./production-supabase-origin.mjs";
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
// Production-only: stop before any Supabase access if SUPABASE_URL is not the production project.
assertProductionSupabaseUrl("Video pipeline");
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
  // Consider only fresh newsroom items and keep a small queue for twice-daily production.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const queued = await db("video_jobs?select=id&status=eq.queued&limit=2");
  const capacity = Math.max(0, 2 - (queued?.length || 0));
  if (!capacity) {
    console.log("Two video jobs are already waiting; not adding more to the queue.");
    return;
  }
  const articles = await db(
    `articles?select=id,title,excerpt,body,category,source_urls,image_url,published_at&status=eq.published&published_at=gte.${encodeURIComponent(since)}&order=published_at.desc&limit=100`,
  );
  if (!articles?.length) return;
  const ids = articles.map(article => article.id);
  const existing = await db(`video_jobs?select=article_id&article_id=in.(${ids.map(encodeURIComponent).join(",")})&limit=200`);
  const known = new Set((existing || []).map(job => String(job.article_id)));
  const fresh = articles.filter(article => !known.has(String(article.id))).slice(0, capacity);
  for (const article of fresh) {
    await db("video_jobs?on_conflict=article_id", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify({ article_id: article.id, status: "queued" }),
    });
  }
  console.log(`Enqueued ${fresh.length} new video jobs; maximum 2 pending jobs for twice-daily production.`);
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
    // Retry brief transient capacity failures before falling back to the next model.
    for (let attempt = 1; attempt <= 2; attempt++) {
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
            signal: AbortSignal.timeout(75000),
          },
        );
      } catch (error) {
        lastError = `Gemini ${model} attempt ${attempt}/2 failed: ${error.name === "TimeoutError" || error.name === "AbortError" ? "request timed out after 75 seconds" : error.message}`;
        console.warn(lastError);
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 2500));
        continue;
      }
      if (response.ok) {
        const data = await response.json();
        const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!raw) throw new Error("Gemini returned no video script.");
        const parsed = JSON.parse(raw);
        if (!parsed.narration || parsed.narration.trim().split(/\s+/).length > 36) {
          throw new Error("Narration is empty or exceeds the 15-second word limit.");
        }
        return parsed;
      }
      const body = (await response.text()).slice(0, 400);
      lastError = `Gemini ${model} attempt ${attempt}/2 HTTP ${response.status}: ${body}`;
      console.warn(lastError);
      if (![408, 429, 500, 502, 503, 504].includes(response.status)) break;
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, response.status === 429 ? 5000 : 3000));
    }
    if (/HTTP (400|401|403|404)\b/.test(lastError)) break;
  }
  throw new Error(lastError || "Gemini script generation failed.");
}


async function geminiScripts(articles) {
  const prompt = [
    "You are AIVANTA's short-form technology news producer.",
    "Create exactly one factual 15-second English vertical-video script for each supplied article.",
    "Return ONLY a JSON array in the same order, with one object per article and keys: hook, narration, title, caption, hashtags.",
    "Rules for every object: narration 24-34 spoken words maximum; hook 3-7 words; no invented details, quotes, numbers or predictions; preserve uncertainty; title max 70 characters; caption max 240 characters; hashtags array of 3-5 relevant strings without #.",
    "The narration must fit a professional neutral-American news voice.",
    "ARTICLES:",
    JSON.stringify(articles.map(article => ({
      id: article.id,
      title: article.title,
      excerpt: article.excerpt,
      body: String(article.body || "").slice(0, 4500),
      category: article.category,
      sources: article.source_urls || [],
    }))),
  ].join("\n");
  const models = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
  let lastError = "";
  for (const model of models) {
    for (let attempt = 1; attempt <= 2; attempt++) {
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
            signal: AbortSignal.timeout(75000),
          },
        );
      } catch (error) {
        lastError = `Gemini batch ${model} attempt ${attempt}/2 failed: ${error.name === "TimeoutError" || error.name === "AbortError" ? "request timed out after 75 seconds" : error.message}`;
        console.warn(lastError);
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 2500));
        continue;
      }
      if (response.ok) {
        const data = await response.json();
        const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!raw) throw new Error("Gemini returned no batch of video scripts.");
        const parsed = JSON.parse(raw);
        const scripts = Array.isArray(parsed) ? parsed : parsed.scripts;
        if (!Array.isArray(scripts) || scripts.length !== articles.length) {
          throw new Error(`Gemini batch returned ${scripts?.length || 0} scripts; expected ${articles.length}.`);
        }
        for (const script of scripts) {
          if (!script.narration || script.narration.trim().split(/\s+/).length > 36) {
            throw new Error("A batch narration is empty or exceeds the 15-second word limit.");
          }
        }
        return scripts;
      }
      const body = (await response.text()).slice(0, 500);
      lastError = `Gemini batch ${model} attempt ${attempt}/2 HTTP ${response.status}: ${body}`;
      console.warn(lastError);
      if (![408, 429, 500, 502, 503, 504].includes(response.status)) break;
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, response.status === 429 ? 5000 : 3000));
    }
    if (/HTTP (400|401|403|404)\b/.test(lastError)) break;
  }
  throw new Error(lastError || "Gemini batch script generation failed.");
}

async function synthesize(text, outputPath) {
  // Natural Gemini TTS narration. Never silently fall back to robotic local speech.
  const model = process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts";
  const voice = process.env.GEMINI_TTS_VOICE || "Kore";
  const style = process.env.GEMINI_TTS_STYLE || "Professional international English news anchor. Warm, confident, natural broadcast delivery; clear articulation, measured pace, subtle emphasis on key facts. Sound human and composed, not robotic, theatrical, or overly excited.";
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text, speechMetadata: { style } }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { voice } },
        },
      }),
      signal: AbortSignal.timeout(90000),
    },
  );
  if (!response.ok) {
    throw new Error(`Gemini TTS HTTP ${response.status}: ${(await response.text()).slice(0, 700)}`);
  }
  const data = await response.json();
  const audio = data.candidates?.[0]?.content?.parts?.find(part => part.inlineData?.data)?.inlineData?.data;
  if (!audio) throw new Error("Gemini TTS returned no audio data; refusing robotic fallback.");
  const bytes = Buffer.from(audio, "base64");
  if (bytes.length < 12000 || bytes.subarray(0, 4).toString() !== "RIFF") {
    throw new Error("Gemini TTS response was not a valid WAV audio file.");
  }
  await writeFile(outputPath, bytes);
}
async function discoverNewsImages(article, directory) {
  const assets = [];
  const seen = new Set();
  const addImage = async (url, credit, license, source) => {
    if (!url || seen.has(url) || assets.length >= 4) return;
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": "AIVANTA-Newsroom/1.0 (editorial video; contact: newsroom@aivanta.com)" },
        signal: AbortSignal.timeout(20000),
      });
      const type = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
      if (!response.ok || !["image/jpeg", "image/png", "image/webp"].includes(type)) return;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 12000 || bytes.length > 12 * 1024 * 1024) return;
      const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
      const path = join(directory, `slide-${assets.length + 1}.${ext}`);
      await writeFile(path, bytes);
      seen.add(url);
      assets.push({ path, credit: String(credit || "Image source").replace(/<[^>]*>/g, "").slice(0, 120), license: license || "Source image", source });
    } catch (error) {
      console.warn("News image skipped:", error.message);
    }
  };

  // Recover images embedded in article HTML/Markdown before fetching source pages.
  const embedded = [];
  const body = String(article.body || "");
  for (const match of body.matchAll(/!\[[^\]]*\]\((https?:\/\/[^\s)]+)[^)]*\)|<img\b[^>]*src=["'](https?:\/\/[^"']+)["'][^>]*>/gi)) {
    const candidate = match[1] || match[2];
    if (candidate) embedded.push(candidate.replace(/&amp;/g, "&"));
  }
  for (const url of embedded.slice(0, 8)) {
    await addImage(url, "Article image", "Publisher image", "article_body");
    if (assets.length >= 4) break;
  }
  // Prefer the publisher's own article image first.
  if (article.image_url && /^https:\/\//i.test(article.image_url)) {
    await addImage(article.image_url, "Source article", "Publisher image", "article.image_url");
  }

  // Recover Open Graph and editorial images from source pages.
  const sourceUrls = (Array.isArray(article.source_urls) ? article.source_urls : [article.source_urls])
    .map(item => typeof item === "string" ? item : item?.url || item?.href || "")
    .filter(Boolean);
  for (const sourceUrl of sourceUrls.slice(0, 4)) {
    if (assets.length >= 4 || !/^https:\/\//i.test(sourceUrl)) continue;
    try {
      const response = await fetch(sourceUrl, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; AIVANTA-Newsroom/1.0)", Accept: "text/html,application/xhtml+xml" },
        redirect: "follow",
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) continue;
      const html = (await response.text()).slice(0, 1_500_000);
      const tags = [...html.matchAll(/<meta\b[^>]*(?:property|name)=["'](?:og:image|twitter:image|twitter:image:src)["'][^>]*>/gi)].map(m => m[0]);
      const reverseTags = [...html.matchAll(/<meta\b[^>]*content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image|twitter:image:src)["'][^>]*>/gi)].map(m => m[1]);
      const candidates = [];
      for (const tag of tags) {
        const match = tag.match(/content=["']([^"']+)["']/i);
        if (match) candidates.push(match[1]);
      }
      candidates.push(...reverseTags);
      // Include substantive editorial images, excluding logos, avatars and trackers.
      for (const match of html.matchAll(/<img\b([^>]{0,1800})>/gi)) {
        const attrs = match[1];
        const src = attrs.match(/(?:src|data-src|data-original)=["']([^"']+)["']/i)?.[1];
        const alt = attrs.match(/alt=["']([^"']*)["']/i)?.[1] || "";
        const size = attrs.match(/(?:width|height)=["']?(\d{2,4})/i)?.[1];
        if (src && (!size || Number(size) >= 250) && !/logo|avatar|icon|pixel|tracking|author/i.test(alt)) candidates.push(src);
      }
      for (const candidate of candidates) {
        let imageUrl;
        try { imageUrl = new URL(candidate.replace(/&amp;/g, "&"), response.url || sourceUrl).href; } catch { continue; }
        if (/^https:\/\//i.test(imageUrl)) await addImage(imageUrl, new URL(sourceUrl).hostname, "Publisher image", "source_page");
        if (assets.length >= 4) break;
      }
    } catch (error) {
      console.warn("Source-page image extraction skipped:", error.message);
    }
  }

  // Fill remaining slots with explicitly reusable Wikimedia Commons images.
  if (assets.length < 3) {
    const words = String(article.title || "").replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(word => word.length > 2).slice(0, 12);
    const queries = [words.slice(0, 6).join(" "), words.slice(0, 4).join(" "), words.slice(0, 2).join(" "), article.category, "technology artificial intelligence computer"].filter(Boolean);
    for (const query of queries) {
      if (assets.length >= 4) break;
      const endpoint = new URL("https://commons.wikimedia.org/w/api.php");
      endpoint.search = new URLSearchParams({
        action: "query", generator: "search", gsrsearch: query,
        gsrnamespace: "6", gsrlimit: "30", prop: "imageinfo",
        iiprop: "url|extmetadata", iiurlwidth: "1600", format: "json",
      }).toString();
      try {
        const response = await fetch(endpoint, {
          headers: { "User-Agent": "AIVANTA-Newsroom/1.0 (editorial video; contact: newsroom@aivanta.com)" },
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) continue;
        const data = await response.json();
        for (const page of Object.values(data.query?.pages || {})) {
          if (assets.length >= 4) break;
          const info = page.imageinfo?.[0];
          if (!info?.thumburl || !/^image\/(jpeg|png|webp)$/i.test(info.thumbmime || "")) continue;
          const meta = info.extmetadata || {};
          const license = meta.LicenseShortName?.value || "";
          if (!/(creative commons|public domain|cc0|\bcc\s*(by|zero|0|\+|[-a-z0-9. ]*)?)/i.test(license)) continue;
          const artist = (meta.Artist?.value || "").replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").slice(0, 90);
          await addImage(info.thumburl, [artist, license].filter(Boolean).join(" · ") || "Wikimedia Commons", license, "Wikimedia Commons");
        }
      } catch (error) {
        console.warn("Wikimedia image search unavailable:", error.message);
      }
    }
  }
  if (!assets.length) {
    throw new Error("No usable editorial images found. Video was not rendered with a black placeholder.");
  }
  console.log(`Collected ${assets.length} visual assets for article ${article.id}.`);
  return assets;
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
  return lines.join("\n");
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

function captionTimeline(narration, totalSeconds = 15) {
  const words = String(narration || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) throw new Error("Cannot build captions for empty narration.");
  const chunkCount = Math.min(5, Math.max(3, Math.ceil(words.length / 6)));
  const perChunk = Math.ceil(words.length / chunkCount);
  const chunks = [];
  for (let i = 0; i < words.length; i += perChunk) chunks.push(words.slice(i, i + perChunk).join(" "));
  const weights = chunks.map(chunk => chunk.split(/\s+/).length);
  const total = weights.reduce((sum, value) => sum + value, 0) || 1;
  let cursor = 0;
  return chunks.map((text, index) => {
    const start = cursor;
    cursor += totalSeconds * weights[index] / total;
    return { text, start, end: index === chunks.length - 1 ? totalSeconds : cursor };
  });
}
async function render(article, script, directory, audioPath, assets) {
  const videoPath = join(directory, "short.mp4");
  const hookPath = join(directory, "hook.txt");
  const headlinePath = join(directory, "headline.txt");
  script.visual_assets = assets.map(({ credit, license, source }) => ({ credit, license, source }));
  const cleanHook = String(script.hook || article.title || "").replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "").trim();
  const cleanHeadline = String(article.title || "").replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "").trim();
  await writeFile(hookPath, wrapText(cleanHook, 22), "utf8");
  await writeFile(headlinePath, wrapText(cleanHeadline, 34), "utf8");
  const captions = captionTimeline(script.narration, 15);
  const captionFiles = [];
  for (let i = 0; i < captions.length; i++) {
    const path = join(directory, "caption-" + i + ".txt");
    await writeFile(path, wrapText(captions[i].text, 30), "utf8");
    captionFiles.push(path);
  }

  const duration = 15 / assets.length;
  const segments = [];
  for (let i = 0; i < assets.length; i++) {
    const segmentPath = join(directory, `segment-${i}.mp4`);
    const input = ["-loop", "1", "-i", assets[i].path];
    const filters = [
      "scale=1080:1920:force_original_aspect_ratio=increase", "crop=1080:1920",
      `zoompan=z='min(zoom+0.0008,1.08)':d=${Math.ceil(duration*30)}:s=1080x1920:fps=30`,
      "eq=contrast=1.06:saturation=1.02:brightness=-0.06",
      "drawbox=x=0:y=0:w=1080:h=1920:color=0x061225@0.22:t=fill",
      ...captions.flatMap((caption, captionIndex) => {
        const segmentStart = i * duration;
        const localStart = Math.max(0, caption.start - segmentStart);
        const localEnd = Math.min(duration, caption.end - segmentStart);
        if (localEnd <= localStart) return [];
        return [`drawtext=textfile='${captionFiles[captionIndex]}':font='DejaVu Sans':fontcolor=white:fontsize=46:line_spacing=12:x=(w-text_w)/2:y=h*0.57:box=1:boxcolor=0x071426@0.88:boxborderw=24:enable='between(t\\,${localStart.toFixed(2)}\\,${localEnd.toFixed(2)})'`];
      }),
      `drawtext=textfile='${hookPath}':font='DejaVu Sans':fontcolor=white:fontsize=70:line_spacing=16:x=(w-text_w)/2:y=h*0.12:box=1:boxcolor=0x071426@0.58:boxborderw=28`,
      `drawtext=textfile='${headlinePath}':font='DejaVu Sans':fontcolor=white:fontsize=34:line_spacing=10:x=70:y=h*0.68:box=1:boxcolor=0x071426@0.72:boxborderw=22`,
      "drawtext=text='AIVANTA':font='DejaVu Sans':fontcolor=white@0.72:fontsize=22:x=(w-text_w)/2:y=h-82",
      "fade=t=in:st=0:d=0.22", `fade=t=out:st=${Math.max(0.1,duration-0.22)}:d=0.22`,
    ].join(",");
    await run("ffmpeg", ["-y", ...input, "-vf", filters, "-t", String(duration), "-r", "30", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", segmentPath]);
    segments.push(segmentPath);
  }
  const concatPath=join(directory,"slides.txt");
  await writeFile(concatPath,segments.map(path=>`file '${path}'`).join("\n"),"utf8");
  const silent=join(directory,"slides.mp4");
  await run("ffmpeg",["-y","-f","concat","-safe","0","-i",concatPath,"-c","copy",silent]);
  await run("ffmpeg",["-y","-i",silent,"-i",audioPath,"-map","0:v:0","-map","1:a:0","-t","15","-r","30","-c:v","copy","-c:a","aac","-b:a","160k","-af","loudnorm=I=-16:TP=-1.5:LRA=11","-shortest","-movflags","+faststart",videoPath]);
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
  const queueSince = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const jobs = await db(
    `video_jobs?select=id,article_id,status,attempts&status=eq.queued&created_at=gte.${encodeURIComponent(queueSince)}&order=created_at.asc&limit=1`,
  );
  if (!jobs.length) {
    console.log("No fresh queued video jobs.");
    return;
  }

  const batch = [];
  for (const job of jobs) {
    const claimed = await db(`video_jobs?id=eq.${job.id}&status=eq.queued`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ status: "processing", attempts: (job.attempts || 0) + 1, error: null, updated_at: new Date().toISOString() }),
    });
    if (!claimed?.length) continue;
    const rows = await db(`articles?id=eq.${job.article_id}&select=id,title,excerpt,body,category,source_urls,image_url,published_at`);
    const article = rows?.[0];
    if (!article) {
      await db(`video_jobs?id=eq.${job.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "failed", error: "Source article not found.", updated_at: new Date().toISOString() }),
      });
      continue;
    }
    const agentRun = await startAgentRun({
      agentKey: "short-video-producer",
      name: "15-Second Video Producer",
      module: "studio",
      model: "gemini-3.8-flash",
      input: { workflow: "twice-daily-single-video", article_id: article.id, video_job_id: job.id },
    });
    if (agentRun?.disabled) {
      await db(`video_jobs?id=eq.${job.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "queued", updated_at: new Date().toISOString() }),
      });
      continue;
    }
    batch.push({ job, article, agentRun, script: null, directory: null, audioPath: null, assets: null });
  }
  if (!batch.length) {
    console.log("No video jobs could be claimed for this batch.");
    return;
  }

  const retryable = error => /HTTP (408|429|500|502|503|504)\b|quota exceeded|rate.?limit|request timed out|timed out/i.test(error.message || String(error));
  const updateStatus = async (item, status, error) => {
    const message = error ? String(error.message || error).slice(0, 1500) : null;
    await finishAgentRun(item.agentRun, {
      status: status === "rendered" ? "succeeded" : "failed",
      error: message,
      output: { article_id: item.article.id, video_job_id: item.job.id, status, batch_size: batch.length },
    });
    await db(`video_jobs?id=eq.${item.job.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, error: message, updated_at: new Date().toISOString() }),
    });
  };

  // Stage 1: one Gemini request creates all five ideas/scripts together.
  try {
    const scripts = await geminiScripts(batch.map(item => item.article));
    batch.forEach((item, index) => { item.script = scripts[index]; });
    console.log(`Generated ${scripts.length} scripts in one Gemini batch request.`);
  } catch (error) {
    console.error("Script batch failed; returning all claimed jobs to queue:", error.message);
    for (const item of batch) await updateStatus(item, retryable(error) ? "queued" : "failed", error);
    return;
  }

  // Stage 2: synthesize the five narrations, sequentially, to avoid API bursts.
  for (let index = 0; index < batch.length; index++) {
    const item = batch[index];
    try {
      item.directory = await mkdtemp(join(tmpdir(), "aivanta-video-"));
      item.audioPath = join(item.directory, "voice.wav");
      await synthesize(item.script.narration, item.audioPath);
      console.log(`Narration ready ${index + 1}/${batch.length}: ${item.article.title}`);
    } catch (error) {
      console.error("Narration stage failed:", item.article.title, error.message);
      await updateStatus(item, retryable(error) ? "queued" : "failed", error);
      item.skip = true;
      if (retryable(error)) {
        for (const pending of batch.slice(index + 1)) {
          await updateStatus(pending, "queued", new Error("Batch paused after a temporary Gemini/TTS limit; retry next hour."));
          pending.skip = true;
        }
        break;
      }
    }
  }

  // Stage 3: find and download licensed/editorial images for each remaining video.
  for (const item of batch.filter(entry => !entry.skip)) {
    try {
      item.assets = await discoverNewsImages(item.article, item.directory);
      console.log(`Images ready: ${item.article.title}`);
    } catch (error) {
      console.error("Image discovery failed:", item.article.title, error.message);
      await updateStatus(item, retryable(error) ? "queued" : "failed", error);
      item.skip = true;
    }
  }

  // Stage 4: render and store each finished video.
  for (const item of batch.filter(entry => !entry.skip)) {
    try {
      const videoPath = await render(item.article, item.script, item.directory, item.audioPath, item.assets);
      const uploaded = await uploadStorage(videoPath, item.article.id);
      await db(`video_jobs?id=eq.${item.job.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "rendered",
          script: item.script,
          video_url: uploaded.videoUrl,
          storage_path: uploaded.storagePath,
          rendered_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          error: null,
        }),
      });
      await recordVideoAsset(item.agentRun, item.article, uploaded, item.script);
      await updateStatus(item, "rendered", null);
      console.log("Rendered 15-second video:", item.article.title, uploaded.videoUrl);
    } catch (error) {
      console.error("Video render/upload failed:", item.article.title, error.message);
      await updateStatus(item, retryable(error) ? "queued" : "failed", error);
    }
  }

  for (const item of batch) {
    if (item.directory) await rm(item.directory, { recursive: true, force: true });
  }
  console.log(`Hourly batch complete: ${batch.length} jobs claimed; maximum 5 videos.`);
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
