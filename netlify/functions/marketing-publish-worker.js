const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
"use strict";

const { json, rest, decryptCredentialBundle, audit } = require("./_shared/aivanta");
const { canPublish, same } = require("./_shared/post-approval");
const { overridesReviewed } = require("./_shared/platform-text");
const { withObservability, logger, errorFields, hashIdentifier } = require("./_shared/observability");
const { requireFeatureAccess } = require("./_shared/usage-limits");
const { ensureFreshAccountCredentials } = require("./_shared/oauth-token-refresh");
const { resolveCreativeMediaForPublish } = require("./_shared/creative-media");
const { assertAllowedPublishMediaUrl } = require("./_shared/publish-media-url");
const { validateYoutubeResumableUploadUrl } = require("./_shared/youtube-resumable-url");
const { sanitizeProviderErrorMessage } = require("./_shared/publish-error-sanitizer");

// Bounded automatic retry: at most MAX_PUBLISH_ATTEMPTS deliveries per publication
// (the claim function increments attempt_count on every claim).
const MAX_PUBLISH_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = [2 * 60 * 1000, 10 * 60 * 1000];

function retryableError(message, status, code) {
  return Object.assign(new Error(message), { status, retryable: true, ...(code ? { code } : {}) });
}

function errorResult(error) {
  const status = Number(error?.status || 0);
  const message = sanitizeProviderErrorMessage(error?.message);
  if (["SOCIAL_CREDENTIALS_DECRYPTION_FAILED", "CREDENTIAL_ENCRYPTION_CONFIG_INVALID", "OAUTH_REAUTH_REQUIRED", "SOCIAL_ACCOUNT_NOT_CONNECTED"].includes(error?.code)) {
    return { outcome: "failed", code: error.code, message };
  }
  // Only failures that provably happened before anything could be published are retried.
  if (error?.retryable === true && status !== 401 && status !== 403) {
    return { outcome: "retry", code: error.code || (status ? "TEMPORARY_HTTP_" + status : "TEMPORARY_FAILURE"), message };
  }
  // 424 is only raised by the token refresh step, before any publish request is sent.
  if (status === 424) return { outcome: "retry", code: error.code || "OAUTH_REFRESH_TEMPORARY_FAILURE", message };
  if (status === 429) return { outcome: "retry", code: "PROVIDER_HTTP_429", message };
  if (status >= 500) return { outcome: "ambiguous", code: "PROVIDER_HTTP_" + status, message: "Provider returned a server error; delivery may have succeeded and must be reconciled." };
  if (status) return { outcome: "failed", code: "PROVIDER_HTTP_" + status, message };
  return { outcome: "ambiguous", code: "PROVIDER_OUTCOME_UNKNOWN", message: "The provider request ended without a confirmed response. Reconciliation is required before retrying." };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function pollDelayMs(defaultMs) {
  const override = Number(process.env.AIVANTA_PUBLISH_POLL_MS);
  return Number.isFinite(override) && override >= 0 && process.env.AIVANTA_PUBLISH_POLL_MS !== undefined && process.env.AIVANTA_PUBLISH_POLL_MS !== "" ? override : defaultMs;
}

function mediaItems(job) {
  return Array.isArray(job.media) ? job.media.filter(item => item && item.url) : [];
}

function isVideoMedia(item) {
  return item?.type === "video" || item?.kind === "video" || /^video\//i.test(item?.mime_type || "");
}

async function downloadPublishMedia(item, maxBytes, label) {
  let response;
  try {
    response = await fetchApprovedMedia(item.url);
  } catch (error) {
    // Nothing has been sent to the platform yet, so a network failure here is safe to retry.
    if (!error.status) throw retryableError("Could not download the " + label + " media before publishing.", 0, "MEDIA_DOWNLOAD_FAILED");
    throw error;
  }
  if (!response.ok) {
    const temporary = response.status >= 500 || response.status === 429 || response.status === 408;
    const error = Object.assign(new Error("Could not retrieve the source " + label + " media (HTTP " + response.status + ")."), { status: temporary ? 424 : 422 });
    if (temporary) error.retryable = true;
    throw error;
  }

  // This guard is shared by every adapter that downloads media into worker memory.
  // Reject oversized objects from their headers before reading the body, then
  // enforce the same cap while streaming so a missing/false Content-Length
  // cannot cause an unbounded Buffer allocation.
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw Object.assign(new Error(label + " media exceeds the " + Math.round(maxBytes / 1024 / 1024) + " MB size limit."), { status: 422 });
  }

  const responseMime = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const declaredMime = String(item.mime_type || "").split(";")[0].trim().toLowerCase();
  const mime = declaredMime || responseMime;
  const allowedImageMime = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
  const allowedVideoMime = new Set(["video/mp4", "video/quicktime", "video/webm"]);
  const video = isVideoMedia(item);
  const allowed = video ? allowedVideoMime : allowedImageMime;
  if (!allowed.has(mime)) {
    throw Object.assign(new Error(label + " media has an unsupported or missing Content-Type."), { status: 422 });
  }
  if (responseMime && responseMime !== "application/octet-stream" && responseMime !== mime) {
    throw Object.assign(new Error(label + " media Content-Type does not match its declared media type."), { status: 422 });
  }
  if (!video && /^video\//i.test(mime) || video && /^image\//i.test(mime)) {
    throw Object.assign(new Error(label + " media type does not match the selected image/video format."), { status: 422 });
  }

  const chunks = [];
  let total = 0;
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        const chunk = Buffer.from(part.value);
        total += chunk.length;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw Object.assign(new Error(label + " media exceeds the " + Math.round(maxBytes / 1024 / 1024) + " MB size limit."), { status: 422 });
        }
        chunks.push(chunk);
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }
  } else {
    const bytes = Buffer.from(await response.arrayBuffer());
    total = bytes.length;
    if (total > maxBytes) throw Object.assign(new Error(label + " media exceeds the " + Math.round(maxBytes / 1024 / 1024) + " MB size limit."), { status: 422 });
    chunks.push(bytes);
  }
  if (!total) throw Object.assign(new Error(label + " media must not be empty."), { status: 422 });
  return { bytes: Buffer.concat(chunks, total), mime };
}

async function telegramPublish(job, credentials) {
  const token = credentials.bot_token || credentials.token || credentials.access_token;
  const chatId = credentials.chat_id || credentials.channel_id || job.external_account_id;
  if (!token || !chatId) throw Object.assign(new Error("Telegram credential bundle must include bot_token and chat_id (or channel_id)."), { status: 422 });
  const variant = job.platform_variant || {};
  const text = String(variant.text || variant.caption || job.content || "").trim();
  const media = Array.isArray(job.media) ? job.media.find(item => item && item.url) : null;
  const method = media?.type === "video" ? "sendVideo" : media ? "sendPhoto" : "sendMessage";
  if (method === "sendMessage" && !text) throw Object.assign(new Error("Telegram post text is required."), { status: 422 });
  const payload = method === "sendVideo"
    ? { chat_id: chatId, video: media.url, caption: text.slice(0, 1024) }
    : method === "sendPhoto"
      ? { chat_id: chatId, photo: media.url, caption: text.slice(0, 1024) }
      : { chat_id: chatId, text: text.slice(0, 4096), disable_web_page_preview: false };
  const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(30000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw Object.assign(new Error(result.description || "Telegram rejected the publication."), { status: response.status >= 400 ? response.status : 422 });
  const message = result.result || {};
  return { external_post_id: String(message.message_id || ""), permalink: chatId.startsWith("@") && message.message_id ? "https://t.me/" + chatId.slice(1) + "/" + message.message_id : null };
}

async function fetchApprovedMedia(source) {
  let current = assertAllowedPublishMediaUrl(source, "media");
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(30000) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || hop === 3) throw Object.assign(new Error("Video source redirect could not be safely followed."), { status: 422 });
      current = assertAllowedPublishMediaUrl(new URL(location, current).toString(), "redirected media");
      continue;
    }
    return response;
  }
  throw Object.assign(new Error("Video source redirect limit exceeded."), { status: 422 });
}

async function youtubePublish(job, credentials) {
  const token = credentials.access_token || credentials.oauth_access_token;
  if (!token) throw Object.assign(new Error("YouTube credential bundle must include an OAuth access_token."), { status: 422 });
  const media = Array.isArray(job.media) ? job.media.find(item => item && item.url && (item.type === "video" || item.kind === "video" || /video/i.test(item.mime_type || ""))) : null;
  if (!media) throw Object.assign(new Error("YouTube Shorts/video publishing requires a media item with type=video and a public URL."), { status: 422 });
  const { bytes, mime } = await downloadPublishMedia(media, 128 * 1024 * 1024, "YouTube");
  const variant = job.platform_variant || {};
  const title = String(variant.title || job.title || "AIVANTA video").slice(0, 100);
  const description = String(variant.description || job.content || "").slice(0, 5000);
  const privacy = ["private", "unlisted", "public"].includes(variant.privacy_status) ? variant.privacy_status : "private";
  const metadata = {
    snippet: { title, description, categoryId: String(variant.category_id || "22"), tags: Array.isArray(variant.tags) ? variant.tags.slice(0, 20).map(String) : [] },
    status: { privacyStatus: privacy, selfDeclaredMadeForKids: Boolean(variant.made_for_kids) }
  };
  const start = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token, "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String(bytes.length)
    },
    body: JSON.stringify(metadata),
    signal: AbortSignal.timeout(30000)
  });
  if (!start.ok) {
    const detail = await start.text();
    throw Object.assign(new Error("YouTube upload initialization failed: " + detail.slice(0, 300)), { status: start.status });
  }
  const rawUploadUrl = start.headers.get("location");
  if (!rawUploadUrl) throw new Error("YouTube did not return a resumable upload URL.");
  const uploadUrl = validateYoutubeResumableUploadUrl(rawUploadUrl);
  const uploaded = await fetch(uploadUrl, {
    method: "PUT", headers: { "Content-Type": mime }, body: bytes, signal: AbortSignal.timeout(120000)
  });
  const result = await uploaded.json().catch(() => ({}));
  if (!uploaded.ok) throw Object.assign(new Error(result.error?.message || "YouTube upload was not confirmed."), { status: uploaded.status || 502 });
  if (!result.id) throw new Error("YouTube returned success without a video ID; reconcile the upload before retrying.");
  return { external_post_id: result.id, permalink: "https://www.youtube.com/watch?v=" + result.id };
}


async function providerJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(30000) });
  const data = await response.json().catch(() => ({}));
  const providerError = data.error && (typeof data.error !== "object" || data.error.code !== "ok");
  if (!response.ok || providerError) {
    const detail = data.error?.message || data.error?.error_user_msg || data.message || "Provider rejected the publication.";
    throw Object.assign(new Error(String(detail).slice(0, 500)), { status: response.status || 422 });
  }
  return data;
}

function bearerHeaders(token, extra = {}) {
  return { Authorization: "Bearer " + token, ...extra };
}

function publicationText(job) {
  const variant = job.platform_variant || {};
  return String(variant.text || variant.caption || variant.description || job.content || "").trim();
}

async function xPublish(job, credentials) {
  const token = credentials.access_token || credentials.oauth_access_token;
  if (!token) throw Object.assign(new Error("X OAuth access token is missing."), { status: 422 });
  const text = publicationText(job);
  if (!text) throw Object.assign(new Error("X post text is required."), { status: 422 });
  if (Array.from(text).length > 280) throw Object.assign(new Error("X post exceeds the 280-character limit. Shorten the platform-specific text."), { status: 422 });
  const media = mediaItems(job);
  let mediaIds = [];
  if (media.length) mediaIds = await xUploadMedia(media, token, credentials);
  const data = await providerJson("https://api.x.com/2/tweets", {
    method: "POST", headers: bearerHeaders(token, { "Content-Type": "application/json" }),
    body: JSON.stringify(mediaIds.length ? { text, media: { media_ids: mediaIds } } : { text })
  });
  const id = data.data?.id;
  if (!id) throw new Error("X accepted the request without returning a post ID. Reconcile before retrying.");
  return { external_post_id: String(id), permalink: "https://x.com/i/web/status/" + id };
}

function grantedScopes(credentials) {
  const raw = credentials?.scope ?? credentials?.scopes ?? "";
  return (Array.isArray(raw) ? raw : String(raw).split(/[ ,]+/)).map(value => String(value).trim()).filter(Boolean);
}

async function xMediaRequest(url, token, options, stage) {
  let response;
  try {
    response = await fetch(url, { ...options, headers: bearerHeaders(token, options.headers || {}), signal: AbortSignal.timeout(30000) });
  } catch {
    // Upload happens before the post is created, so nothing was published.
    throw retryableError("X media upload " + stage + " ended without a response; the post was not created.", 0, "X_MEDIA_UPLOAD_FAILED");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || (Array.isArray(data.errors) && data.errors.length && !data.data)) {
    const detail = data.detail || data.errors?.[0]?.detail || data.title || "X rejected the media upload.";
    const error = Object.assign(new Error("X media upload " + stage + " failed: " + String(detail).slice(0, 300)), { status: response.ok ? 422 : response.status });
    if (response.status >= 500) { error.status = 424; error.retryable = true; }
    throw error;
  }
  return data;
}

async function xWaitForProcessing(mediaId, token, info) {
  let state = info;
  for (let i = 0; i < 10 && state && ["pending", "in_progress"].includes(state.state); i++) {
    await sleep(pollDelayMs(Math.min(Math.max(Number(state.check_after_secs) || 2, 1), 5) * 1000));
    const status = await xMediaRequest("https://api.x.com/2/media/upload?command=STATUS&media_id=" + encodeURIComponent(mediaId), token, { method: "GET" }, "status");
    state = status.data?.processing_info || null;
  }
  if (state && state.state === "failed") throw Object.assign(new Error("X could not process the uploaded media."), { status: 422 });
  if (state && ["pending", "in_progress"].includes(state.state)) throw retryableError("X media is still processing; the post was not created.", 424, "X_MEDIA_PROCESSING");
}

async function xUploadMedia(media, token, credentials) {
  const scopes = grantedScopes(credentials);
  if (!scopes.includes("media") && !scopes.includes("media.write")) {
    throw Object.assign(new Error("This X connection does not record the media permission, which X requires for media upload. Reconnect X with media access, or publish a text-only post."), { status: 422 });
  }
  if (media.length > 4) throw Object.assign(new Error("X allows at most 4 media items per post."), { status: 422 });
  const videos = media.filter(isVideoMedia);
  if (videos.length && media.length > 1) throw Object.assign(new Error("X posts can include one video or up to 4 images, not both."), { status: 422 });
  const ids = [];
  for (const item of media) {
    const video = isVideoMedia(item);
    const { bytes, mime } = await downloadPublishMedia(item, video ? 64 * 1024 * 1024 : 5 * 1024 * 1024, "X");
    const type = mime || (video ? "video/mp4" : "image/jpeg");
    if (!video && !["image/jpeg", "image/png", "image/gif", "image/webp"].includes(type)) throw Object.assign(new Error("X images must be JPEG, PNG, GIF or WebP."), { status: 422 });
    let uploaded;
    if (!video && type !== "image/gif") {
      uploaded = await xMediaRequest("https://api.x.com/2/media/upload", token, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ media: bytes.toString("base64"), media_type: type, media_category: "tweet_image" })
      }, "upload");
    } else {
      const init = await xMediaRequest("https://api.x.com/2/media/upload/initialize", token, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ media_type: type, total_bytes: bytes.length, media_category: video ? "tweet_video" : "tweet_gif" })
      }, "initialize");
      const id = init.data?.id;
      if (!id) throw Object.assign(new Error("X did not return a media upload ID; the post was not created."), { status: 422 });
      const chunk = 4 * 1024 * 1024;
      for (let offset = 0, segment = 0; offset < bytes.length; offset += chunk, segment++) {
        const form = new FormData();
        form.set("segment_index", String(segment));
        form.set("media", new Blob([bytes.subarray(offset, offset + chunk)], { type }), "chunk");
        await xMediaRequest("https://api.x.com/2/media/upload/" + encodeURIComponent(id) + "/append", token, { method: "POST", body: form }, "append");
      }
      uploaded = await xMediaRequest("https://api.x.com/2/media/upload/" + encodeURIComponent(id) + "/finalize", token, { method: "POST" }, "finalize");
      if (!uploaded.data?.id) uploaded = { data: { ...(uploaded.data || {}), id } };
    }
    const mediaId = uploaded.data?.id;
    if (!mediaId) throw Object.assign(new Error("X did not return a media ID; the post was not created."), { status: 422 });
    if (uploaded.data?.processing_info) await xWaitForProcessing(mediaId, token, uploaded.data.processing_info);
    ids.push(String(mediaId));
  }
  return ids;
}

async function threadsPublish(job, credentials) {
  const token = credentials.access_token || credentials.token;
  const userId = String(credentials.user_id || credentials.threads_user_id || job.external_account_id || "");
  if (!token || !userId) throw Object.assign(new Error("Threads OAuth token or profile ID is missing. Reconnect the account."), { status: 422 });
  const variant = job.platform_variant || {};
  const media = Array.isArray(job.media) ? job.media.find(item => item?.url) : null;
  const text = publicationText(job);
  const payload = { media_type: media ? (media.type === "video" ? "VIDEO" : "IMAGE") : "TEXT" };
  if (media) payload[media.type === "video" ? "video_url" : "image_url"] = media.url;
  if (text) payload.text = text.slice(0, 500);
  if (!media && !text) throw Object.assign(new Error("Threads text or media is required."), { status: 422 });
  if (media && !text && media.type !== "video") payload.text = "";
  const created = await providerJson("https://graph.threads.net/v1.0/" + encodeURIComponent(userId) + "/threads", {
    method: "POST", headers: bearerHeaders(token), body: new URLSearchParams(payload)
  });
  const creationId = created.id;
  if (!creationId) throw new Error("Threads did not return a media container ID.");
  if (media) await waitForThreadsContainer(creationId, token);
  const published = await providerJson("https://graph.threads.net/v1.0/" + encodeURIComponent(userId) + "/threads_publish", {
    method: "POST", headers: bearerHeaders(token),
    body: new URLSearchParams({ creation_id: creationId })
  });
  if (!published.id) throw new Error("Threads publish response did not include a post ID.");
  let permalink = null;
  try {
    const detail = await providerJson("https://graph.threads.net/v1.0/" + encodeURIComponent(published.id) + "?fields=id,permalink", { headers: bearerHeaders(token) });
    permalink = detail.permalink || null;
  } catch {}
  return { external_post_id: String(published.id), permalink };
}

// Threads processes image/video containers asynchronously. Publishing before the
// container is FINISHED fails or drops the media, so poll with a bounded wait.
// Nothing is published while waiting, so a timeout is safe to retry later.
async function waitForThreadsContainer(creationId, token) {
  const maxChecks = 10;
  for (let i = 0; i < maxChecks; i++) {
    const status = await providerJson("https://graph.threads.net/v1.0/" + encodeURIComponent(creationId) + "?fields=status,error_message", { headers: bearerHeaders(token) });
    const state = String(status.status || "").toUpperCase();
    if (state === "FINISHED" || state === "PUBLISHED") return;
    if (state === "ERROR" || state === "EXPIRED") throw Object.assign(new Error("Threads media processing failed: " + String(status.error_message || state).slice(0, 300)), { status: 422 });
    if (i < maxChecks - 1) await sleep(pollDelayMs(2000));
  }
  throw retryableError("Threads media was still processing after the bounded wait; nothing was published.", 424, "THREADS_MEDIA_NOT_READY");
}

async function linkedinPublish(job, credentials) {
  const token = credentials.access_token || credentials.token;
  if (!token) throw Object.assign(new Error("LinkedIn OAuth access token is missing."), { status: 422 });
  const media = mediaItems(job);
  const authorId = String(credentials.user_id || credentials.sub || job.external_account_id || "");
  if (!authorId) throw Object.assign(new Error("LinkedIn member ID is missing. Reconnect the account."), { status: 422 });
  const version = String(process.env.LINKEDIN_API_VERSION || "");
  if (!/^\d{6}$/.test(version)) throw Object.assign(new Error("Set LINKEDIN_API_VERSION to a currently supported YYYYMM API version before enabling LinkedIn publishing."), { status: 503 });
  const text = publicationText(job);
  if (!text && !media.length) throw Object.assign(new Error("LinkedIn post text is required."), { status: 422 });
  let imageUrn = null;
  if (media.length) imageUrn = await linkedinUploadImage(media, token, "urn:li:person:" + authorId, version);
  const response = await fetch("https://api.linkedin.com/rest/posts", {
    method: "POST",
    headers: bearerHeaders(token, { "Content-Type": "application/json", "LinkedIn-Version": version, "X-Restli-Protocol-Version": "2.0.0" }),
    body: JSON.stringify({
      author: "urn:li:person:" + authorId,
      commentary: text.slice(0, 3000),
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
      ...(imageUrn ? { content: { media: { id: imageUrn, ...(media[0].title ? { altText: String(media[0].title).slice(0, 300) } : {}) } } } : {})
    }),
    signal: AbortSignal.timeout(30000)
  });
  const responseText = await response.text();
  let data = {};
  try { data = responseText ? JSON.parse(responseText) : {}; } catch {}
  if (!response.ok) throw Object.assign(new Error(data.message || data.error || "LinkedIn rejected the publication."), { status: response.status });
  const id = data.id || response.headers.get("x-restli-id") || "";
  if (!id) throw new Error("LinkedIn accepted the request without returning a post ID. Reconcile before retrying.");
  return { external_post_id: String(id), permalink: "https://www.linkedin.com/feed/update/" + encodeURIComponent(id) };
}

function linkedinUploadHostAllowed(url) {
  return url.protocol === "https:" && (url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"));
}

async function linkedinUploadImage(media, token, owner, version) {
  if (media.length > 1) throw Object.assign(new Error("LinkedIn publishing currently supports one image per post."), { status: 422 });
  if (isVideoMedia(media[0])) throw Object.assign(new Error("LinkedIn video upload is not enabled yet; use an image or a text-only post."), { status: 422 });
  const { bytes, mime } = await downloadPublishMedia(media[0], 10 * 1024 * 1024, "LinkedIn");
  if (mime && !["image/jpeg", "image/png", "image/gif"].includes(mime)) throw Object.assign(new Error("LinkedIn images must be JPEG, PNG or GIF."), { status: 422 });
  const headers = bearerHeaders(token, { "LinkedIn-Version": version, "X-Restli-Protocol-Version": "2.0.0" });
  let init;
  try {
    init = await fetch("https://api.linkedin.com/rest/images?action=initializeUpload", {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ initializeUploadRequest: { owner } }), signal: AbortSignal.timeout(30000)
    });
  } catch {
    throw retryableError("LinkedIn image upload could not be initialized; the post was not created.", 0, "LINKEDIN_MEDIA_UPLOAD_FAILED");
  }
  const initData = await init.json().catch(() => ({}));
  if (!init.ok) {
    const error = Object.assign(new Error("LinkedIn image upload initialization failed: " + String(initData.message || init.status).slice(0, 300)), { status: init.status });
    if (init.status >= 500) { error.status = 424; error.retryable = true; }
    throw error;
  }
  const uploadUrl = initData.value?.uploadUrl;
  const urn = initData.value?.image;
  if (!uploadUrl || !urn) throw Object.assign(new Error("LinkedIn did not return an image upload URL; the post was not created."), { status: 422 });
  let target;
  try { target = new URL(uploadUrl); } catch { target = null; }
  if (!target || !linkedinUploadHostAllowed(target)) throw Object.assign(new Error("LinkedIn returned an unexpected upload host; the post was not created."), { status: 422 });
  let put;
  try {
    put = await fetch(target, { method: "PUT", headers: { Authorization: "Bearer " + token, "Content-Type": mime || "application/octet-stream" }, body: bytes, signal: AbortSignal.timeout(30000) });
  } catch {
    throw retryableError("LinkedIn image upload ended without a response; the post was not created.", 0, "LINKEDIN_MEDIA_UPLOAD_FAILED");
  }
  if (!put.ok) {
    const error = Object.assign(new Error("LinkedIn image upload failed (HTTP " + put.status + "); the post was not created."), { status: put.status });
    if (put.status >= 500 || put.status === 429) { error.status = 424; error.retryable = true; }
    throw error;
  }
  return String(urn);
}

async function facebookPublish(job, credentials) {
  const token = credentials.page_access_token || credentials.access_token || credentials.token;
  const pageId = String(credentials.page_id || credentials.facebook_page_id || job.external_account_id || "");
  if (!token || !pageId) throw Object.assign(new Error("Facebook Page access token and Page ID are required. Reconnect the Facebook Page."), { status: 422 });
  const version = String(process.env.META_GRAPH_API_VERSION || "v27.0").replace(/^v?/, "v");
  if (!/^v\d+\.\d+$/.test(version)) throw Object.assign(new Error("META_GRAPH_API_VERSION is invalid."), { status: 503 });
  const variant = job.platform_variant || {};
  const media = Array.isArray(job.media) ? job.media.find(item => item?.url) : null;
  const text = publicationText(job);
  let endpoint = "feed", payload;
  if (media?.type === "image" || media?.type === "photo") {
    endpoint = "photos"; payload = { url: media.url, caption: text };
  } else if (media?.type === "video") {
    endpoint = "videos"; payload = { file_url: media.url, description: text, title: String(variant.title || job.title || "").slice(0, 255) };
  } else {
    if (!text) throw Object.assign(new Error("Facebook post text is required."), { status: 422 });
    payload = { message: text };
  }
  const data = await providerJson("https://graph.facebook.com/" + version + "/" + encodeURIComponent(pageId) + "/" + endpoint, {
    method: "POST", headers: bearerHeaders(token), body: new URLSearchParams(payload)
  });
  const id = data.post_id || data.id;
  if (!id) throw new Error("Facebook accepted the request without returning a post ID. Reconcile before retrying.");
  return { external_post_id: String(id), permalink: "https://www.facebook.com/" + encodeURIComponent(String(id).replace("_", "/posts/")) };
}

async function instagramPublish(job, credentials) {
  const token = credentials.access_token || credentials.instagram_access_token || credentials.token;
  const accountId = String(credentials.instagram_user_id || credentials.ig_user_id || job.external_account_id || "");
  if (!token || !accountId) throw Object.assign(new Error("Instagram professional account ID and access token are required."), { status: 422 });
  const loginType = String(credentials.login_type || "instagram_login").toLowerCase();
  const host = loginType === "facebook_login" ? "graph.facebook.com" : loginType === "instagram_login" ? "graph.instagram.com" : null;
  if (!host) throw Object.assign(new Error("Instagram login type is not supported."), { status: 422 });
  const version = String(process.env.META_GRAPH_API_VERSION || "v27.0").replace(/^v?/, "v");
  const media = Array.isArray(job.media) ? job.media.find(item => item?.url) : null;
  if (!media) throw Object.assign(new Error("Instagram publishing requires a publicly accessible image or video URL."), { status: 422 });
  const variant = job.platform_variant || {};
  const text = publicationText(job);
  const isVideo = media.type === "video";
  const isReel = isVideo || job.content_type === "reel";
  const payload = isVideo
    ? { media_type: isReel ? "REELS" : "VIDEO", video_url: media.url, caption: text }
    : { image_url: media.url, caption: text };
  const created = await providerJson("https://" + host + "/" + version + "/" + encodeURIComponent(accountId) + "/media", {
    method: "POST", headers: bearerHeaders(token), body: new URLSearchParams(payload)
  });
  if (!created.id) throw new Error("Instagram did not return a media container ID.");
  if (isVideo) {
    let ready = false;
    for (let i = 0; i < 12; i++) {
      const status = await providerJson("https://" + host + "/" + version + "/" + encodeURIComponent(created.id) + "?fields=status_code", { headers: bearerHeaders(token) });
      if (status.status_code === "FINISHED") { ready = true; break; }
      if (status.status_code === "ERROR" || status.status_code === "EXPIRED") throw Object.assign(new Error("Instagram video processing failed: " + status.status_code), { status: 422 });
      await sleep(pollDelayMs(2500));
    }
    if (!ready) throw Object.assign(new Error("Instagram video is still processing. Reconcile the container before retrying."), { status: 502 });
  }
  const published = await providerJson("https://" + host + "/" + version + "/" + encodeURIComponent(accountId) + "/media_publish", {
    method: "POST", headers: bearerHeaders(token), body: new URLSearchParams({ creation_id: created.id })
  });
  if (!published.id) throw new Error("Instagram publish response did not include a media ID.");
  let permalink = null;
  try {
    const detail = await providerJson("https://" + host + "/" + version + "/" + encodeURIComponent(published.id) + "?fields=id,permalink", { headers: bearerHeaders(token) });
    permalink = detail.permalink || null;
  } catch {}
  return { external_post_id: String(published.id), permalink };
}

async function tiktokPublish(job, credentials) {
  const token = credentials.access_token || credentials.token;
  if (!token) throw Object.assign(new Error("TikTok OAuth access token is missing."), { status: 422 });
  const media = Array.isArray(job.media) ? job.media.find(item => item?.url && item.type === "video") : null;
  if (!media) throw Object.assign(new Error("TikTok Direct Post currently requires a video media item."), { status: 422 });
  assertAllowedPublishMediaUrl(media.url, "TikTok");
  const variant = job.platform_variant || {};
  const privacy = String(variant.tiktok_privacy_level || "");
  if (!privacy) throw Object.assign(new Error("TikTok requires the user to select a privacy level before publishing. Set platform_variants.tiktok.tiktok_privacy_level from the creator's available privacy options."), { status: 422 });
  const creator = await providerJson("https://open.tiktokapis.com/v2/post/publish/creator_info/query/", {
    method: "POST", headers: bearerHeaders(token, { "Content-Type": "application/json; charset=UTF-8" }), body: "{}"
  });
  const allowed = creator.data?.privacy_level_options || [];
  if (!allowed.includes(privacy)) throw Object.assign(new Error("Selected TikTok privacy level is not available for this creator. Refresh creator settings and choose an allowed option."), { status: 422 });
  const text = publicationText(job);
  const init = await providerJson("https://open.tiktokapis.com/v2/post/publish/video/init/", {
    method: "POST", headers: bearerHeaders(token, { "Content-Type": "application/json; charset=UTF-8" }),
    body: JSON.stringify({
      post_info: {
        title: text.slice(0, 2200), privacy_level: privacy,
        disable_duet: Boolean(variant.disable_duet),
        disable_comment: Boolean(variant.disable_comment),
        disable_stitch: Boolean(variant.disable_stitch)
      },
      source_info: { source: "PULL_FROM_URL", video_url: media.url }
    })
  });
  const publishId = init.data?.publish_id;
  if (!publishId) throw new Error("TikTok did not return a publish ID.");
  let status = null;
  for (let i = 0; i < 12; i++) {
    status = await providerJson("https://open.tiktokapis.com/v2/post/publish/status/fetch/", {
      method: "POST", headers: bearerHeaders(token, { "Content-Type": "application/json; charset=UTF-8" }),
      body: JSON.stringify({ publish_id: publishId })
    });
    const state = status.data?.status;
    if (state === "PUBLISH_COMPLETE") break;
    if (["FAILED", "SEND_TO_USER_INBOX"].includes(state)) throw Object.assign(new Error("TikTok did not complete Direct Post: " + state), { status: 422 });
    await sleep(pollDelayMs(2500));
  }
  if (status?.data?.status !== "PUBLISH_COMPLETE") throw Object.assign(new Error("TikTok accepted the video but processing is not confirmed yet. Reconcile the publish ID before retrying."), { status: 502 });
  const rawPostId = status.data?.publicaly_available_post_id;
  const publicPostId = Array.isArray(rawPostId) ? rawPostId[0] : rawPostId;
  const videoId = publicPostId || status.data?.video_id || publishId;
  const handle = String(job.account_handle || credentials.username || "").replace(/^@/, "");
  return { external_post_id: String(videoId), permalink: handle ? "https://www.tiktok.com/@" + handle + "/video/" + videoId : null };
}

async function deliver(job) {
  // All providers that fetch media by URL (including Telegram, Meta and Threads)
  // must receive an HTTPS URL on an explicitly approved media host.
  for (const item of mediaItems(job)) assertAllowedPublishMediaUrl(item.url, job.platform);
  const credentials = await ensureFreshAccountCredentials(job);
  if (job.platform === "telegram") return telegramPublish(job, credentials);
  if (job.platform === "youtube") return youtubePublish(job, credentials);
  if (job.platform === "x") return xPublish(job, credentials);
  if (job.platform === "threads") return threadsPublish(job, credentials);
  if (job.platform === "facebook") return facebookPublish(job, credentials);
  if (job.platform === "instagram") return instagramPublish(job, credentials);
  if (job.platform === "tiktok") return tiktokPublish(job, credentials);
  throw Object.assign(new Error("Publishing adapter is not yet enabled for " + job.platform + "."), { status: 422, code: "PLATFORM_ADAPTER_DISABLED" });
}

async function clientPolicy(job) {
  const [clientRows, postRows, connectedAccounts] = await Promise.all([
    rest("workspace_clients?id=eq." + encodeURIComponent(job.client_id) +
      "&select=id,workspace_id,status,approval_required&limit=1"),
    rest("marketing_posts?id=eq." + encodeURIComponent(job.post_id) +
      "&client_id=eq." + encodeURIComponent(job.client_id) +
      "&select=id,status,approval_status,approved_at&limit=1"),
    rest("social_accounts?client_id=eq." + encodeURIComponent(job.client_id) +
      "&status=eq.connected&select=id&limit=20")
  ]);
  const client = clientRows?.[0];
  if (!client || client.status !== "active") {
    throw Object.assign(new Error("Client is inactive or unavailable; publication was not sent."), { status: 409 });
  }
  const post = postRows?.[0];
  if (!post || ["rejected", "archived"].includes(post.status) || post.approval_status === "rejected") {
    throw Object.assign(new Error("Post is rejected, archived, or unavailable; publication was not sent."), { status: 409 });
  }
  return {
    workspace_id: client.workspace_id || job.workspace_id || null,
    connected_accounts_count: (connectedAccounts || []).length,
    approval_required: Boolean(client.approval_required),
    approval_status: post.approval_status,
    post_approved: post.approval_status === "approved",
    approved_at: post.approved_at
  };
}

// Final delivery gate: verify that the claimed content is still the approved content.
async function finalContentState(job) {
  const rows = await rest("marketing_posts?id=eq." + encodeURIComponent(job.post_id) +
    "&client_id=eq." + encodeURIComponent(job.client_id) + "&select=*&limit=1");
  const post = Array.isArray(rows) ? rows[0] : null;
  if (!post) throw Object.assign(new Error("Post is unavailable; publication was not sent."), { status: 409 });
  const publications = await rest("marketing_publications?id=eq." + encodeURIComponent(job.publication_id) +
    "&post_id=eq." + encodeURIComponent(job.post_id) +
    "&select=id,post_id,client_id,social_account_id,platform,scheduled_at,status,lease_token&limit=1");
  const publication = Array.isArray(publications) ? publications[0] : null;
  if (!publication || publication.status !== "publishing" || publication.lease_token !== job.lease_token) {
    throw Object.assign(new Error("Publication lease is no longer active; publication was not sent."), { status: 409, code: "PUBLICATION_LEASE_LOST" });
  }
  const unchanged =
    ["content", "title", "content_type", "media"].every(f => Object.prototype.hasOwnProperty.call(post, f) && same(f, post[f], job[f])) &&
    Object.prototype.hasOwnProperty.call(post, "platform_variants") &&
    same("platform_variants", post.platform_variants?.[job.platform] ?? {}, job.platform_variant ?? {}) &&
    publication.post_id === job.post_id && publication.client_id === job.client_id &&
    publication.social_account_id === job.social_account_id && publication.platform === job.platform;
  const future = publication.scheduled_at && Date.parse(publication.scheduled_at) > Date.now();
  return { unchanged: unchanged && !future, approval_status: post.approval_status, text_reviewed: overridesReviewed(post, job.platform) };
}

async function requeueStale(job) {
  const now = new Date().toISOString();
  const rows = await rest("marketing_publications?id=eq." + encodeURIComponent(job.publication_id) +
    "&lease_token=eq." + encodeURIComponent(job.lease_token) +
    "&lease_expires_at=gt." + encodeURIComponent(now), {
    method: "PATCH",
    prefer: "return=representation",
    body: JSON.stringify({ status: "queued", lease_token: null, lease_expires_at: null, updated_at: now })
  });
  if (!Array.isArray(rows) || rows.length !== 1) return false;
  // An edit may have reset approval after the final check. Keep that edit held.
  const posts = await rest("marketing_posts?id=eq." + encodeURIComponent(job.post_id) +
    "&client_id=eq." + encodeURIComponent(job.client_id) + "&select=approval_status&limit=1");
  if (!["approved", "not_required"].includes(posts?.[0]?.approval_status)) {
    await rest("marketing_publications?id=eq." + encodeURIComponent(job.publication_id) + "&status=eq.queued", {
      method: "PATCH", prefer: "return=minimal",
      body: JSON.stringify({ status: "awaiting_approval", updated_at: new Date().toISOString() })
    });
  }
  return true;
}

const COPILOT_HOLD = {
  code: "CLIENT_APPROVAL_REQUIRED",
  message: "Client switched to Copilot. Review and approve this post before publishing."
};

async function holdForApproval(job, reason = COPILOT_HOLD) {
  const now = new Date().toISOString();
  const filter = "id=eq." + encodeURIComponent(job.publication_id) +
    "&lease_token=eq." + encodeURIComponent(job.lease_token) +
    "&lease_expires_at=gt." + encodeURIComponent(now);
  const updated = await rest("marketing_publications?" + filter, {
    method: "PATCH",
    body: JSON.stringify({
      status: "awaiting_approval", lease_token: null, lease_expires_at: null,
      next_attempt_at: null, updated_at: now,
      last_error_code: reason.code,
      last_error_message: reason.message
    }),
    prefer: "return=representation"
  });
  // A zero-row PATCH means this worker no longer owns the lease. Never change
  // the post's approval state from a stale worker.
  if (!Array.isArray(updated) || updated.length !== 1 ||
      updated[0].id !== job.publication_id || updated[0].status !== "awaiting_approval") {
    await audit(null, "marketing.publication.lease_lost", "marketing_publication", job.publication_id, {
      client_id: job.client_id, platform: job.platform, stage: "approval_hold"
    });
    return false;
  }
  await rest("marketing_posts?id=eq." + encodeURIComponent(job.post_id), {
    method: "PATCH",
    body: JSON.stringify({
      status: "in_review", approval_status: "pending",
      approved_by: null, approved_at: null, updated_at: now
    }),
    prefer: "return=minimal"
  });
  await audit(null, "marketing.publication.held_for_client_approval", "marketing_publication", job.publication_id, {
    client_id: job.client_id, platform: job.platform
  });
  return true;
}

async function finish(job, result) {
  const now = new Date().toISOString();
  const published = result.outcome === "published";
  const attempt = Number(job.attempt_number || 1);
  const safeMessage = sanitizeProviderErrorMessage(result.message);
  const retryLater = result.outcome === "retry" && attempt < MAX_PUBLISH_ATTEMPTS;
  const state = published ? "published" : result.outcome === "ambiguous" ? "review_required" : retryLater ? "queued" : "failed";
  const exhausted = result.outcome === "retry" && !retryLater;

  // The attempt record describes the provider result, even if the lease expired
  // while the request was in flight. Keep this separate from publication state.
  await rest("marketing_publication_attempts?publication_id=eq." + encodeURIComponent(job.publication_id) +
    "&attempt_number=eq." + encodeURIComponent(job.attempt_number) + "&outcome=in.(started,ambiguous)", {
    method: "PATCH",
    body: JSON.stringify({
      outcome: published ? "published" : result.outcome === "retry" ? "failed" : result.outcome,
      error_code: published ? null : result.code,
      error_message: published ? null : safeMessage,
      external_post_id: result.external_post_id || null,
      permalink: result.permalink || null,
      finished_at: now
    }),
    prefer: "return=minimal"
  });

  const filter = "id=eq." + encodeURIComponent(job.publication_id) +
    "&lease_token=eq." + encodeURIComponent(job.lease_token) +
    "&lease_expires_at=gt." + encodeURIComponent(now);
  const patch = {
    status: state, lease_token: null, lease_expires_at: null, updated_at: now,
    last_error_code: published ? null : result.code,
    last_error_message: published ? null : sanitizeProviderErrorMessage(exhausted ? safeMessage + " Automatic retries exhausted after " + attempt + " attempts." : safeMessage),
    ...(retryLater ? { next_attempt_at: new Date(Date.now() + RETRY_BACKOFF_MS[Math.min(attempt - 1, RETRY_BACKOFF_MS.length - 1)]).toISOString() } : {}),
    ...(!retryLater && !published ? { next_attempt_at: null } : {}),
    ...(published ? { external_post_id: result.external_post_id, permalink: result.permalink, published_at: now } : {})
  };
  const updated = await rest("marketing_publications?" + filter, {
    method: "PATCH", body: JSON.stringify(patch), prefer: "return=representation"
  });
  if (!Array.isArray(updated) || updated.length !== 1 ||
      updated[0].id !== job.publication_id || updated[0].status !== state) {
    // Lease was reclaimed/expired. Preserve the RPC's review_required state and
    // never let this stale worker mutate the parent post or a newer account state.
    await audit(null, "marketing.publication.lease_lost", "marketing_publication", job.publication_id, {
      client_id: job.client_id, platform: job.platform, attempt: job.attempt_number,
      provider_outcome: result.outcome
    });
    return { lease_lost: true, state: "review_required" };
  }

  const requiresReauthorization = /^PROVIDER_HTTP_(401|403)$/.test(result.code || "") ||
    result.code === "SOCIAL_CREDENTIALS_DECRYPTION_FAILED" ||
    result.code === "OAUTH_REAUTH_REQUIRED";
  if (!published && requiresReauthorization) {
    await rest("social_accounts?id=eq." + encodeURIComponent(job.social_account_id), {
      method: "PATCH",
      body: JSON.stringify({ status: "reauthorization_required", last_error_code: result.code, updated_at: now }),
      prefer: "return=minimal"
    });
  }
  if (published) {
    const pending = await rest("marketing_publications?post_id=eq." + encodeURIComponent(job.post_id) +
      "&status=not.eq.published&select=id&limit=1");
    if (!pending?.length) await rest("marketing_posts?id=eq." + encodeURIComponent(job.post_id), {
      method: "PATCH", body: JSON.stringify({ status: "published", updated_at: now }), prefer: "return=minimal"
    });
  }
  await audit(null, "marketing.publication." + (retryLater ? "retry_scheduled" : state), "marketing_publication", job.publication_id, {
    client_id: job.client_id, platform: job.platform, attempt: job.attempt_number
  });
  return { lease_lost: false, state };
}

exports.handler = async () => {
  try {
    const jobs = await rest("rpc/aivanta_claim_marketing_publications", {
      method: "POST", body: JSON.stringify({ batch_size: 5 })
    });
    const results = [];
    for (const job of jobs || []) {
      try {
        const policy = await clientPolicy(job);
        const requiresHold = !canPublish(policy);
        if (requiresHold) {
          const held = await holdForApproval(job);
          results.push({ publication_id: job.publication_id, status: held ? "awaiting_approval" : "review_required",
            platform: job.platform, ...(held ? {} : { code: "PUBLICATION_LEASE_LOST" }) });
          continue;
        }
        // Re-check the subscription at execution time so queued posts cannot publish
        // after a workspace loses the required plan.
        await requireFeatureAccess(policy.workspace_id, "social_publishing");
        if (policy.connected_accounts_count > 1) {
          await requireFeatureAccess(policy.workspace_id, "multi_account_management");
        }
        // Creative Studio references become fresh signed URLs only now, at delivery time.
        const claimedMedia = job.media;
        job.media = await resolveCreativeMediaForPublish(job.client_id, job.media);
        const finalPolicy = await clientPolicy(job);
        const finalState = canPublish(finalPolicy) ? await finalContentState({ ...job, media: claimedMedia }) : null;
        const textNotReviewed = Boolean(finalState && finalPolicy.approval_required && !finalState.text_reviewed);
        if (!canPublish(finalPolicy) || !canPublish({ ...finalPolicy, approval_status: finalState.approval_status }) || textNotReviewed) {
          const held = await holdForApproval(job, textNotReviewed ? {
            code: "PLATFORM_TEXT_REVIEW_REQUIRED",
            message: "This post uses different text on this channel. Review that text and approve the post again."
          } : undefined);
          results.push({ publication_id: job.publication_id, status: held ? "awaiting_approval" : "review_required",
            platform: job.platform, ...(held ? {} : { code: "PUBLICATION_LEASE_LOST" }) });
          continue;
        }
        if (!finalState.unchanged || (policy.approved_at || null) !== (finalPolicy.approved_at || null)) {
          const requeued = await requeueStale(job);
          results.push({ publication_id: job.publication_id, status: requeued ? "queued" : "review_required",
            platform: job.platform, code: "PUBLICATION_CONTENT_CHANGED" });
          continue;
        }
        const delivery = await deliver(job);
        const finalized = await finish(job, { outcome: "published", ...delivery });
        results.push({ publication_id: job.publication_id, status: finalized.lease_lost ? "review_required" : "published",
          platform: job.platform, ...(finalized.lease_lost ? { code: "PUBLICATION_LEASE_LOST" } : {}) });
      } catch (error) {
        const failure = errorResult(error);
        const finalized = await finish(job, failure);
        logger.category("publishing_failure", "publishing.job_failed", {
          publication_hash: hashIdentifier(job.publication_id), platform: job.platform,
          attempt: job.attempt_number, outcome: failure.outcome, error_code: failure.code,
          error_message: failure.message || (error && error.message), lease_lost: Boolean(finalized.lease_lost)
        }, failure.outcome === "retry" ? "warn" : "error");
        const status = finalized.lease_lost ? "review_required"
          : failure.outcome === "ambiguous" ? "review_required"
          : failure.outcome === "retry" && Number(job.attempt_number || 1) < MAX_PUBLISH_ATTEMPTS ? "retry_scheduled" : "failed";
        results.push({ publication_id: job.publication_id, status, platform: job.platform,
          code: finalized.lease_lost ? "PUBLICATION_LEASE_LOST" : failure.code });
      }
    }
    return json(200, { processed: results.length, results });
  } catch (error) {
    console.error("Marketing publish worker failed:", error.message);
    logger.category("publishing_failure", "publishing.worker_failed", errorFields(error));
    return json(500, { error: "Publishing worker failed." });
  }
};

exports.config = { schedule: "* * * * *" };

// Private test seam: lets isolated Node tests exercise the real provider adapters
// without invoking the scheduled handler or making live provider requests.
exports.__test = Object.freeze({
  telegramPublish, youtubePublish, xPublish, threadsPublish,
  facebookPublish, instagramPublish, tiktokPublish, errorResult, downloadPublishMedia
});

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withObservability("marketing-publish-worker", withRuntimeGuard(exports.handler), { serverErrorCategory: "publishing_failure" });
