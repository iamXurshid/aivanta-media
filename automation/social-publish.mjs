import { assertProductionSupabaseUrl } from "./production-supabase-origin.mjs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { encryptTokenValue, decryptTokenValue } = require("../netlify/functions/_shared/token-value-crypto.js");
// Publish each rendered AIVANTA short independently to YouTube Shorts, Instagram Reels and TikTok.
// Node 20; no third-party packages. All credentials are server-side GitHub Actions secrets / private Supabase token cache.
const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!base || !serviceKey) throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
// Production-only: never publish to real social accounts from a non-production Supabase project.
assertProductionSupabaseUrl("Social publishing");
const dbHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
const graphVersion = process.env.META_GRAPH_API_VERSION || "v27.0";

async function db(path, options = {}) {
  const response = await fetch(`${base}/rest/v1/${path}`, {
    ...options,
    headers: { ...dbHeaders, "Content-Type": "application/json", Accept: "application/json", Prefer: options.prefer || "return=representation", ...(options.headers || {}) },
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Supabase ${response.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}
async function form(url, values, headers = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(values),
    signal: AbortSignal.timeout(60000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${JSON.stringify(data).slice(0, 700)}`);
  return data;
}
async function jsonPost(url, token, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error?.code && data.error.code !== "ok") {
    throw new Error(`HTTP ${response.status}: ${JSON.stringify(data).slice(0, 900)}`);
  }
  return data;
}
async function saveToken(platform, token) {
  await db("video_platform_tokens?on_conflict=platform", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      platform,
      access_token: encryptTokenValue(token.access_token),
      ...(token.refresh_token ? { refresh_token: encryptTokenValue(token.refresh_token) } : {}),
      expires_at: token.expires_in ? new Date(Date.now() + token.expires_in * 1000).toISOString() : null,
      refresh_expires_at: token.refresh_expires_in ? new Date(Date.now() + token.refresh_expires_in * 1000).toISOString() : null,
      updated_at: new Date().toISOString(),
    }),
  });
}
async function cachedToken(platform) {
  const rows = await db(`video_platform_tokens?platform=eq.${platform}&select=access_token,refresh_token,expires_at,refresh_expires_at`);
  const row = rows?.[0];
  if (!row) return null;
  return {
    ...row,
    access_token: decryptTokenValue(row.access_token),
    refresh_token: row.refresh_token ? decryptTokenValue(row.refresh_token) : null,
  };
}


async function startDistributionRun() {
  try {
    const workspaces = await db("workspaces?slug=eq.aivanta&select=id&limit=1");
    const workspaceId = workspaces?.[0]?.id;
    if (!workspaceId) return { disabled: true, reason: "AIVANTA workspace is not initialized; social publishing is blocked." };
    let agents = await db(`ai_agents?workspace_id=eq.${workspaceId}&agent_key=eq.social-distributor&select=id,status&limit=1`);
    let agentId = agents?.[0]?.id;
    if (agentId && agents[0].status !== "active") {
      console.log("Social Distributor is paused in Agent Manager; skipping publication.");
      return { disabled: true };
    }
    if (!agentId) {
      const created = await db("ai_agents", {
        method: "POST",
        body: JSON.stringify({
          workspace_id: workspaceId, agent_key: "social-distributor",
          name: "Social Media Distributor", module: "distribution",
          description: "System-managed publisher for YouTube Shorts, Facebook Reels, Instagram Reels, TikTok and Telegram.",
          provider: "platform-api", model: "native-platform-apis",
          config: { managed_workflow: true }, status: "active"
        })
      });
      agentId = created?.[0]?.id;
    }
    if (!agentId) return { disabled: true, reason: "Social Distributor agent could not be initialized; social publishing is blocked." };
    const runs = await db("agent_runs", {
      method: "POST",
      body: JSON.stringify({
        workspace_id: workspaceId, agent_id: agentId,
        trigger_type: "schedule", status: "running",
        started_at: new Date().toISOString(),
        worker_id: "github-actions:social-publish",
        provider: "platform-api", model: "native-platform-apis",
        input_summary: { workflow: "social-video-distribution" }
      })
    });
    if (!runs?.[0]?.id) return { disabled: true, reason: "Social distribution run could not be recorded; social publishing is blocked." };
    return { runId: runs[0].id };
  } catch (error) {
    console.error("Social distribution control plane unavailable; refusing to publish:", error.message);
    return { disabled: true, reason: "Agent Manager control plane unavailable." };
  }
}
async function finishDistributionRun(context, status, output, error = null) {
  if (!context?.runId) return;
  try {
    await db(`agent_runs?id=eq.${context.runId}`, {
      method: "PATCH",
      body: JSON.stringify({
        status, output_summary: output,
        error_code: error ? "DISTRIBUTION_FAILED" : null,
        error_message: error ? String(error).slice(0, 1000) : null,
        finished_at: new Date().toISOString()
      })
    });
  } catch (trackingError) {
    console.warn("Social distribution completion tracking failed:", trackingError.message);
  }
}

async function youtubeAccessToken() {
  const cached = await cachedToken("youtube");
  const refreshToken = cached?.refresh_token || process.env.YOUTUBE_REFRESH_TOKEN;
  if (!process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET || !refreshToken) {
    throw new Error("Connect the YouTube channel in AIVANTA Admin and ensure YOUTUBE_CLIENT_ID/YOUTUBE_CLIENT_SECRET are configured.");
  }
  const data = await form("https://oauth2.googleapis.com/token", {
    client_id: process.env.YOUTUBE_CLIENT_ID,
    client_secret: process.env.YOUTUBE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  if (!data.access_token) throw new Error("Google did not return a YouTube access token.");
  await saveToken("youtube", { access_token: data.access_token, expires_in: data.expires_in });
  return data.access_token;
}
async function publishYoutube(job, article, script, videoBytes) {
  const token = await youtubeAccessToken();
  const title = (script.title || article.title).slice(0, 100);
  const description = [script.caption || article.excerpt || "", (script.hashtags || []).map(x => "#" + String(x).replace(/^#/, "")).join(" "), "Sources:", ...(article.source_urls || [])].filter(Boolean).join("\n\n").slice(0, 5000);
  const metadata = {
    snippet: { title, description, tags: ["AIVANTA", "AI", "Technology", "Shorts"], categoryId: "28" },
    status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
  };
  const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": "video/mp4",
      "X-Upload-Content-Length": String(videoBytes.length),
    },
    body: JSON.stringify(metadata),
    signal: AbortSignal.timeout(30000),
  });
  if (!init.ok) throw new Error(`YouTube upload init ${init.status}: ${(await init.text()).slice(0, 600)}`);
  const uploadUrl = init.headers.get("location");
  if (!uploadUrl) throw new Error("YouTube did not return a resumable upload URL.");
  const upload = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "video/mp4", "Content-Length": String(videoBytes.length) },
    body: videoBytes,
    signal: AbortSignal.timeout(180000),
  });
  const data = await upload.json().catch(() => ({}));
  if (!upload.ok) throw new Error(`YouTube upload ${upload.status}: ${JSON.stringify(data).slice(0, 700)}`);
  return { external_id: data.id, permalink: data.id ? `https://www.youtube.com/shorts/${data.id}` : null };
}

async function publishTelegram(job, article, script, videoBytes) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) throw new Error("Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID.");
  if (videoBytes.length > 50 * 1024 * 1024) {
    throw new Error("Telegram Bot API sendVideo currently supports uploads up to 50 MB; this rendered video is larger.");
  }
  const caption = [
    script.caption || article.excerpt || article.title,
    (script.hashtags || []).map(x => "#" + String(x).replace(/^#/, "")).join(" "),
    "Full story: " + (article.slug ? "https://aivanta-news.netlify.app/article.html?slug=" + encodeURIComponent(article.slug) : "https://aivanta-news.netlify.app"),
  ].filter(Boolean).join("\n\n").slice(0, 1024);
  const formData = new FormData();
  formData.append("chat_id", chatId);
  formData.append("caption", caption);
  formData.append("supports_streaming", "true");
  formData.append("video", new Blob([videoBytes], { type: "video/mp4" }), "aivanta-short.mp4");
  const response = await fetch(`https://api.telegram.org/bot${token}/sendVideo`, {
    method: "POST",
    body: formData,
    signal: AbortSignal.timeout(180000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok || !data.result?.message_id) {
    throw new Error(`Telegram sendVideo ${response.status}: ${JSON.stringify(data).slice(0, 900)}`);
  }
  const channel = chatId.startsWith("@") ? chatId.slice(1) : null;
  return {
    external_id: String(data.result.message_id),
    permalink: channel ? `https://t.me/${channel}/${data.result.message_id}` : null,
  };
}

async function facebookPageToken() {
  const cached = await cachedToken("facebook");
  const token = cached?.access_token || process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
  if (!token) throw new Error("Missing FACEBOOK_PAGE_ACCESS_TOKEN. Connect a Facebook Page with publishing permissions.");
  return token;
}
async function publishFacebookReel(job, article, script, videoBytes) {
  const pageId = process.env.FACEBOOK_PAGE_ID;
  if (!pageId) throw new Error("Missing FACEBOOK_PAGE_ID.");
  const token = await facebookPageToken();
  const title = String(script.title || article.title || "AIVANTA").slice(0, 90);
  const description = [
    script.caption || article.excerpt || article.title,
    (script.hashtags || []).map(x => "#" + String(x).replace(/^#/, "")).join(" "),
    "Sources:",
    ...(article.source_urls || []),
  ].filter(Boolean).join("\n\n").slice(0, 5000);

  // Meta Page Reels flow: START -> upload bytes to returned upload_url -> FINISH.
  const start = await form(`https://graph.facebook.com/${graphVersion}/${pageId}/video_reels`, {
    upload_phase: "START",
    access_token: token,
    title,
    description,
    is_ai_generated: "true",
  });
  if (!start.video_id) {
    throw new Error(`Facebook Reels upload start failed: ${JSON.stringify(start).slice(0, 700)}`);
  }

  const upload = await fetch(`https://rupload.facebook.com/video-upload/${graphVersion}/${start.video_id}`, {
    method: "POST",
    headers: {
      Authorization: `OAuth ${token}`,
      offset: "0",
      file_size: String(videoBytes.length),
      "Content-Type": "application/octet-stream",
    },
    body: videoBytes,
    signal: AbortSignal.timeout(180000),
  });
  const uploadData = await upload.json().catch(async () => ({ raw: (await upload.text().catch(() => "")).slice(0, 500) }));
  if (!upload.ok || uploadData.success === false) {
    throw new Error(`Facebook Reels binary upload ${upload.status}: ${JSON.stringify(uploadData).slice(0, 700)}`);
  }

  const finish = await form(`https://graph.facebook.com/${graphVersion}/${pageId}/video_reels`, {
    upload_phase: "FINISH",
    access_token: token,
    video_id: String(start.video_id),
    video_state: "PUBLISHED",
    description,
    is_ai_generated: "true",
  });
  if (finish.success === false || !finish.success && !finish.post_id) {
    throw new Error(`Facebook Reels publish failed: ${JSON.stringify(finish).slice(0, 700)}`);
  }
  const postId = finish.post_id || finish.video_id || start.video_id;
  return {
    external_id: String(postId),
    permalink: `https://www.facebook.com/reel/${start.video_id}`,
  };
}

async function instagramAccessToken() {
  const cached = await cachedToken("instagram");
  let access = cached?.access_token || process.env.INSTAGRAM_ACCESS_TOKEN;
  if (!access) throw new Error("Missing INSTAGRAM_ACCESS_TOKEN.");
  const expiry = cached?.expires_at ? Date.parse(cached.expires_at) : 0;
  if (expiry && expiry - Date.now() < 7 * 24 * 60 * 60 * 1000) {
    const response = await fetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(access)}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) throw new Error(`Instagram token refresh failed: ${JSON.stringify(data).slice(0, 600)}`);
    access = data.access_token;
    await saveToken("instagram", { access_token: access, expires_in: data.expires_in });
  }
  return access;
}
async function publishInstagram(job, article, script) {
  const token = await instagramAccessToken();
  const igId = process.env.INSTAGRAM_USER_ID;
  if (!igId) throw new Error("Missing INSTAGRAM_USER_ID.");
  const caption = [script.caption || article.excerpt || article.title, (script.hashtags || []).map(x => "#" + String(x).replace(/^#/, "")).join(" "), "Read more at AIVANTA."].filter(Boolean).join("\n\n").slice(0, 2200);
  const create = await form(`https://graph.facebook.com/${graphVersion}/${igId}/media`, {
    media_type: "REELS",
    video_url: job.video_url,
    caption,
    share_to_feed: "true",
    access_token: token,
  });
  if (!create.id) throw new Error(`Instagram container creation failed: ${JSON.stringify(create)}`);
  let ready = false;
  for (let i = 0; i < 18; i++) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    const statusResponse = await fetch(`https://graph.facebook.com/${graphVersion}/${create.id}?fields=status_code,status&access_token=${encodeURIComponent(token)}`);
    const status = await statusResponse.json().catch(() => ({}));
    if (!statusResponse.ok) throw new Error(`Instagram status check failed: ${JSON.stringify(status).slice(0, 500)}`);
    if (status.status_code === "FINISHED") { ready = true; break; }
    if (status.status_code === "ERROR" || status.status_code === "EXPIRED") throw new Error(`Instagram media processing: ${JSON.stringify(status)}`);
  }
  if (!ready) throw new Error("Instagram media processing timed out.");
  const published = await form(`https://graph.facebook.com/${graphVersion}/${igId}/media_publish`, {
    creation_id: create.id,
    access_token: token,
  });
  if (!published.id) throw new Error(`Instagram publish failed: ${JSON.stringify(published)}`);
  return { external_id: published.id, permalink: null };
}

async function tiktokAccessToken() {
  const cached = await cachedToken("tiktok");
  let access = cached?.access_token || process.env.TIKTOK_ACCESS_TOKEN;
  const refresh = cached?.refresh_token || process.env.TIKTOK_REFRESH_TOKEN;
  const expiry = cached?.expires_at ? Date.parse(cached.expires_at) : 0;
  if ((!access || expiry && expiry - Date.now() < 60 * 60 * 1000) && refresh) {
    const { TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET } = process.env;
    if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET) throw new Error("TikTok refresh requires TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET.");
    const data = await form("https://open.tiktokapis.com/v2/oauth/token/", {
      client_key: TIKTOK_CLIENT_KEY,
      client_secret: TIKTOK_CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: refresh,
    });
    if (!data.access_token) throw new Error(`TikTok token refresh failed: ${JSON.stringify(data).slice(0, 600)}`);
    await saveToken("tiktok", data);
    access = data.access_token;
  }
  if (!access) throw new Error("Missing TIKTOK_ACCESS_TOKEN or TIKTOK_REFRESH_TOKEN.");
  return access;
}
async function publishTikTok(job, article, script, videoBytes) {
  const token = await tiktokAccessToken();
  const creator = await jsonPost("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", token, {});
  const options = creator.data?.privacy_level_options || [];
  if (!options.includes("PUBLIC_TO_EVERYONE")) {
    throw new Error("TikTok account/API does not currently allow PUBLIC_TO_EVERYONE. Check account privacy and app audit status.");
  }
  const size = videoBytes.length;
  const init = await jsonPost("https://open.tiktokapis.com/v2/post/publish/video/init/", token, {
    post_info: {
      title: (script.caption || script.title || article.title).slice(0, 2200),
      privacy_level: "PUBLIC_TO_EVERYONE",
      disable_duet: false,
      disable_comment: false,
      disable_stitch: false,
      video_cover_timestamp_ms: 1000,
    },
    source_info: { source: "FILE_UPLOAD", video_size: size, chunk_size: Math.max(5 * 1024 * 1024, size), total_chunk_count: 1 },
  });
  const uploadUrl = init.data?.upload_url;
  const publishId = init.data?.publish_id;
  if (!uploadUrl || !publishId) throw new Error(`TikTok upload init failed: ${JSON.stringify(init).slice(0, 700)}`);
  const upload = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "video/mp4", "Content-Length": String(size), "Content-Range": `bytes 0-${size - 1}/${size}` },
    body: videoBytes,
    signal: AbortSignal.timeout(180000),
  });
  if (!upload.ok && upload.status !== 201) throw new Error(`TikTok file upload ${upload.status}: ${(await upload.text()).slice(0, 700)}`);
  let finalStatus = null;
  for (let i = 0; i < 12; i++) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    const status = await jsonPost("https://open.tiktokapis.com/v2/post/publish/status/fetch/", token, { publish_id: publishId });
    finalStatus = status.data?.status;
    if (finalStatus === "PUBLISH_COMPLETE") {
      return { external_id: publishId, permalink: status.data?.share_url || null };
    }
    if (finalStatus === "FAILED") throw new Error(`TikTok publish failed: ${JSON.stringify(status.data).slice(0, 700)}`);
  }
  throw new Error(`TikTok publish is still processing (publish_id ${publishId}, status ${finalStatus || "unknown"}).`);
}

// Platforms accepted by social_publish_claims and aivanta_claim_social_publication.
const CLAIM_REGISTRY_PLATFORMS = new Set(["youtube", "instagram", "tiktok", "facebook", "linkedin", "threads", "x"]);

// Idempotency claim for platforms outside the social_publish_claims registry.
// Inserts the video_publications row as "publishing"; a concurrent runner hits the
// unique (job_id, platform) constraint and does not publish. A previously failed row
// is re-claimed only while attempts remain (the caller already skips attempts >= 5).
async function claimViaPublicationRow(jobId, platform) {
  const existing = await db(`video_publications?job_id=eq.${jobId}&platform=eq.${platform}&select=id,status,attempts`);
  if (!existing.length) {
    try {
      const inserted = await db("video_publications", {
        method: "POST",
        body: JSON.stringify({ job_id: jobId, platform, status: "publishing", attempts: 0 }),
      });
      return Array.isArray(inserted) ? inserted.length > 0 : Boolean(inserted);
    } catch (error) {
      if (/duplicate key|23505|HTTP 409|Supabase 409/i.test(error.message)) return false;
      throw error;
    }
  }
  const row = existing[0];
  if (row.status === "published" || row.status === "publishing" || (row.attempts || 0) >= 5) return false;
  const updated = await db(`video_publications?id=eq.${row.id}&status=eq.${encodeURIComponent(row.status)}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "publishing", updated_at: new Date().toISOString() }),
  });
  return Array.isArray(updated) && updated.length > 0;
}

async function setPublication(jobId, platform, patch) {
  const existing = await db(`video_publications?job_id=eq.${jobId}&platform=eq.${platform}&select=id,attempts,status`);
  if (!existing.length) {
    await db("video_publications", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ job_id: jobId, platform, ...patch }),
    });
  } else {
    await db(`video_publications?id=eq.${existing[0].id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...patch, attempts: (existing[0].attempts || 0) + (patch.status === "publishing" ? 1 : 0), updated_at: new Date().toISOString() }),
    });
  }
}
async function main() {
  const youtubeOnly = process.env.YOUTUBE_ONLY === "true";
  // Keep the YouTube cap platform-specific: reaching it must NOT block
  // Facebook, Instagram, TikTok or Telegram distribution in the same run.
  let youtubeDailyCapReached = false;
  if (process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET) {
    const youtubeCache = await cachedToken("youtube");
    if (youtubeCache?.refresh_token || process.env.YOUTUBE_REFRESH_TOKEN) {
      const now = new Date();
      const local = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tashkent", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now).map(part => [part.type, part.value]));
      const elapsed = ((Number(local.hour) * 60 + Number(local.minute)) * 60 + Number(local.second)) * 1000;
      const dayStart = new Date(now.getTime() - elapsed).toISOString();
      const uploadsToday = await db(`video_publications?platform=eq.youtube&status=eq.published&published_at=gte.${encodeURIComponent(dayStart)}&select=id&limit=2`);
      if (uploadsToday.length >= 2) {
        youtubeDailyCapReached = true;
        console.log("YouTube daily upload cap reached (2); continuing distribution to other connected platforms.");
      }
    }
  }
  const jobs = await db("video_jobs?select=id,article_id,video_url,script,status&status=in.(rendered,partial_failed)&order=rendered_at.asc&limit=1");
  if (!jobs.length) {
    console.log("No rendered videos waiting for social publication.");
    return;
  }
  const distributionRun = youtubeOnly ? { runId: null } : await startDistributionRun();
  if (distributionRun?.disabled) return;
  let postsPublished = 0, postsFailed = 0;
  try {
  for (const job of jobs) {
    if (!job.video_url || !job.script) continue;
    const articleRows = await db(`articles?id=eq.${job.article_id}&select=title,excerpt,source_urls`);
    const article = articleRows?.[0];
    if (!article) continue;
    const bytesResponse = await fetch(job.video_url, { signal: AbortSignal.timeout(60000) });
    if (!bytesResponse.ok) throw new Error(`Could not download rendered video: HTTP ${bytesResponse.status}`);
    const videoBytes = Buffer.from(await bytesResponse.arrayBuffer());
    const youtubeCache = await cachedToken("youtube");
    const [instagramCache, tiktokCache, facebookCache] = youtubeOnly ? [null, null, null] : await Promise.all([cachedToken("instagram"), cachedToken("tiktok"), cachedToken("facebook")]);
    const platforms = [
      ...(!youtubeDailyCapReached && process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET && (youtubeCache?.refresh_token || process.env.YOUTUBE_REFRESH_TOKEN)
        ? [["youtube", () => publishYoutube(job, article, job.script, videoBytes)]] : []),
      ...(!youtubeOnly && process.env.FACEBOOK_PAGE_ID && (process.env.FACEBOOK_PAGE_ACCESS_TOKEN || facebookCache?.access_token) 
        ? [["facebook", () => publishFacebookReel(job, article, job.script, videoBytes)]] : []),
      ...(!youtubeOnly && process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID
        ? [["telegram", () => publishTelegram(job, article, job.script, videoBytes)]] : []),
      ...(!youtubeOnly && process.env.INSTAGRAM_USER_ID && (process.env.INSTAGRAM_ACCESS_TOKEN || instagramCache?.access_token)
        ? [["instagram", () => publishInstagram(job, article, job.script)]] : []),
      ...(!youtubeOnly && (process.env.TIKTOK_ACCESS_TOKEN || process.env.TIKTOK_REFRESH_TOKEN || tiktokCache?.access_token || tiktokCache?.refresh_token)
        ? [["tiktok", () => publishTikTok(job, article, job.script, videoBytes)]] : []),
    ];
    if (!platforms.length) {
      if (youtubeOnly) throw new Error("YouTube publishing is enabled, but no YouTube refresh token is available. Connect YouTube in AIVANTA Admin or configure YOUTUBE_REFRESH_TOKEN in GitHub Actions secrets.");
      console.log("Video rendered; no social platform credentials configured yet.");
      continue;
    }
    for (const [platform, publish] of platforms) {
      const existing = await db(`video_publications?job_id=eq.${job.id}&platform=eq.${platform}&select=status,attempts`);
      if (existing[0]?.status === "published" || existing[0]?.status === "publishing" || (existing[0]?.attempts || 0) >= 5) {
        if (existing[0]?.status === "publishing") {
          console.warn(`Existing ${platform} publication is still marked publishing; manual reconciliation is required.`);
        }
        continue;
      }

      // A 400 uploadLimitExceeded response is an explicit rejection before the
      // resumable upload starts. It is safe to release that stale claim and retry
      // on the next scheduled day; ambiguous network outcomes remain blocked.
      const priorClaims = await db(`social_publish_claims?idempotency_key=eq.${encodeURIComponent(String(job.id) + ":" + platform)}&select=status,error_message,external_id`);
      const priorClaim = priorClaims?.[0];
      if (platform === "youtube" && priorClaim?.status === "review_required"
          && !priorClaim.external_id
          && /uploadLimitExceeded|exceeded the number of videos/i.test(priorClaim.error_message || "")) {
        await db(`social_publish_claims?idempotency_key=eq.${encodeURIComponent(String(job.id) + ":" + platform)}`, {
          method: "DELETE",
          headers: { Prefer: "return=minimal" },
        });
        console.log(`Released rejected YouTube upload-limit claim for job ${job.id}; it can retry on the next schedule.`);
      }

      // Atomic, durable claim. If another runner already claimed this job/platform,
      // or a prior attempt has an ambiguous outcome, never send it again automatically.
      let claimed;
      try {
        if (!CLAIM_REGISTRY_PLATFORMS.has(platform)) {
          // Telegram is allowed in video_publications but not in the
          // social_publish_claims registry (its CHECK constraint and
          // aivanta_claim_social_publication reject it with
          // "Unsupported social platform"). Claim it atomically on the
          // unique (job_id, platform) row in video_publications instead.
          claimed = await claimViaPublicationRow(job.id, platform);
        } else claimed = await db("rpc/aivanta_claim_social_publication", {
          method: "POST",
          body: JSON.stringify({ p_job_id: String(job.id), p_platform: platform }),
        });
      } catch (error) {
        // Older PostgREST schema caches may not expose the RPC yet even when
        // the idempotency table migration has been applied. Use the table's
        // unique(job_id, platform) constraint as an atomic claim fallback.
        if (!/PGRST202/.test(error.message)) throw error;
        const fallback = await db("social_publish_claims?on_conflict=job_id,platform", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Prefer: "resolution=ignore-duplicates,return=representation",
          },
          body: JSON.stringify({
            idempotency_key: String(job.id) + ":" + platform,
            job_id: String(job.id),
            platform,
            status: "claimed",
          }),
        });
        claimed = Array.isArray(fallback) && fallback.length > 0;
      }
      if (claimed !== true) {
        console.log(`Skipping ${platform}: an idempotency claim already exists for job ${job.id}.`);
        continue;
      }

      await setPublication(job.id, platform, { status: "publishing", error: null, updated_at: new Date().toISOString() });
      let result;
      try {
        result = await publish();
      } catch (error) {
        postsFailed++;
        console.error(`Publish outcome requires review on ${platform}:`, error.message);
        const message = String(error.message || error);
        const rejectedByUploadLimit = platform === "youtube"
          && /upload init 400:.*uploadLimitExceeded|exceeded the number of videos/i.test(message);
        if (rejectedByUploadLimit) {
          // YouTube explicitly rejected the upload-init request; no video was accepted.
          // Release the claim so a later scheduled attempt can retry after the limit resets.
          await db(`social_publish_claims?idempotency_key=eq.${encodeURIComponent(String(job.id) + ":" + platform)}`, {
            method: "DELETE",
            headers: { Prefer: "return=minimal" },
          });
          console.warn(`YouTube upload limit reached for job ${job.id}; safely released for a later retry.`);
        } else {
          // The request may have reached the platform even if the response was lost.
          // Keep ambiguous outcomes blocked from automatic retries until reconciled.
          await db(`social_publish_claims?idempotency_key=eq.${encodeURIComponent(String(job.id) + ":" + platform)}`, {
            method: "PATCH",
            body: JSON.stringify({
              status: "review_required",
              error_message: message.slice(0, 1500),
              updated_at: new Date().toISOString(),
            }),
          });
        }
        await setPublication(job.id, platform, { status: "failed", error: message.slice(0, 1500), updated_at: new Date().toISOString() });
        continue;
      }

      // Persist confirmed external success separately from the network request catch.
      // A database write failure must never trigger a second platform publish.
      if (CLAIM_REGISTRY_PLATFORMS.has(platform)) await db(`social_publish_claims?idempotency_key=eq.${encodeURIComponent(String(job.id) + ":" + platform)}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: "published",
          external_id: result.external_id || null,
          permalink: result.permalink || null,
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          error_message: null,
        }),
      });
      await setPublication(job.id, platform, {
        status: "published",
        external_id: result.external_id || null,
        permalink: result.permalink || null,
        error: null,
        published_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      postsPublished++;
      console.log(`Published ${platform}:`, result.permalink || result.external_id);
    }
    const states = await db(`video_publications?job_id=eq.${job.id}&select=platform,status`);
    const configuredPlatforms = new Set(platforms.map(([platform]) => platform));
    const relevantStates = states.filter((item) => configuredPlatforms.has(item.platform));
    const allConfiguredPlatformsPublished = platforms.length > 0
      && relevantStates.length === platforms.length
      && relevantStates.every((item) => item.status === "published");
    const status = allConfiguredPlatformsPublished ? "published" : "partial_failed";
    await db(`video_jobs?id=eq.${job.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status,
        published_at: allConfiguredPlatformsPublished ? new Date().toISOString() : null,
        updated_at: new Date().toISOString()
      }),
    });
  }
  } catch (error) {
    if (!youtubeOnly) await finishDistributionRun(distributionRun, "failed", { jobs_processed: jobs.length, posts_published: postsPublished, posts_failed: postsFailed }, error.message);
    throw error;
  }
  if (!youtubeOnly) await finishDistributionRun(distributionRun, "succeeded", { jobs_processed: jobs.length, posts_published: postsPublished, posts_failed: postsFailed });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
