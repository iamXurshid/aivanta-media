"use strict";

const { json, rest, decryptCredentialBundle, audit } = require("./_shared/aivanta");
const { ensureFreshAccountCredentials } = require("./_shared/oauth-token-refresh");
const { resolveCreativeMediaForPublish } = require("./_shared/creative-media");

function errorResult(error) {
  const status = Number(error?.status || 0);
  if (status >= 500) return { outcome: "ambiguous", code: "PROVIDER_HTTP_" + status, message: "Provider returned a server error; delivery may have succeeded and must be reconciled." };
  if (status) return { outcome: "failed", code: "PROVIDER_HTTP_" + status, message: String(error.message || "Provider rejected the request.").slice(0, 500) };
  return { outcome: "ambiguous", code: "PROVIDER_OUTCOME_UNKNOWN", message: "The provider request ended without a confirmed response. Reconciliation is required before retrying." };
}

async function telegramPublish(job, credentials) {
  const token = credentials.bot_token || credentials.token || credentials.access_token;
  const chatId = credentials.chat_id || credentials.channel_id || job.external_account_id;
  if (!token || !chatId) throw Object.assign(new Error("Telegram credential bundle must include bot_token and chat_id (or channel_id)."), { status: 422 });
  const variant = job.platform_variant || {};
  const text = String(variant.text || variant.caption || job.content || "").trim();
  const media = Array.isArray(job.media) ? job.media.find(item => item && item.url) : null;
  const method = media?.type === "video" ? "sendVideo" : media ? "sendPhoto" : "sendMessage";
  const payload = method === "sendVideo"
    ? { chat_id: chatId, video: media.url, caption: text.slice(0, 1024) }
    : method === "sendPhoto"
      ? { chat_id: chatId, photo: media.url, caption: text.slice(0, 1024) }
      : { chat_id: chatId, text: text.slice(0, 4096), disable_web_page_preview: false };
  const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw Object.assign(new Error(result.description || "Telegram rejected the publication."), { status: response.status >= 400 ? response.status : 422 });
  const message = result.result || {};
  return { external_post_id: String(message.message_id || ""), permalink: chatId.startsWith("@") ? "https://t.me/" + chatId.slice(1) + "/" + message.message_id : null };
}

function mediaHostAllowed(url) {
  const allowed = (process.env.AIVANTA_MEDIA_HOSTS || "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  try { if (process.env.SUPABASE_URL) allowed.push(new URL(process.env.SUPABASE_URL).hostname.toLowerCase()); } catch {}
  return url.protocol === "https:" && allowed.includes(url.hostname.toLowerCase());
}

async function fetchApprovedMedia(source) {
  let current;
  try { current = new URL(source); } catch { throw Object.assign(new Error("Invalid media URL."), { status: 422 }); }
  for (let hop = 0; hop < 4; hop++) {
    if (!mediaHostAllowed(current)) throw Object.assign(new Error("Video source host is not allowlisted. Configure AIVANTA_MEDIA_HOSTS for your public media CDN."), { status: 422 });
    const response = await fetch(current, { redirect: "manual" });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || hop === 3) throw Object.assign(new Error("Video source redirect could not be safely followed."), { status: 422 });
      current = new URL(location, current);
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
  const videoResponse = await fetchApprovedMedia(media.url);
  if (!videoResponse.ok) throw Object.assign(new Error("Could not retrieve the source video."), { status: 422 });
  const bytes = Buffer.from(await videoResponse.arrayBuffer());
  if (!bytes.length || bytes.length > 128 * 1024 * 1024) throw Object.assign(new Error("Video must be between 1 byte and 128 MB for this worker."), { status: 422 });
  const mime = media.mime_type || videoResponse.headers.get("content-type") || "video/mp4";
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
    body: JSON.stringify(metadata)
  });
  if (!start.ok) {
    const detail = await start.text();
    throw Object.assign(new Error("YouTube upload initialization failed: " + detail.slice(0, 300)), { status: start.status });
  }
  const uploadUrl = start.headers.get("location");
  if (!uploadUrl) throw new Error("YouTube did not return a resumable upload URL.");
  const uploaded = await fetch(uploadUrl, {
    method: "PUT", headers: { "Content-Type": mime }, body: bytes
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
  if ((job.media || []).some(item => item?.url)) throw Object.assign(new Error("X media upload is not enabled yet; publish a text-only post or remove its media."), { status: 501 });
  const data = await providerJson("https://api.x.com/2/tweets", {
    method: "POST", headers: bearerHeaders(token, { "Content-Type": "application/json" }),
    body: JSON.stringify({ text })
  });
  const id = data.data?.id;
  if (!id) throw new Error("X accepted the request without returning a post ID. Reconcile before retrying.");
  return { external_post_id: String(id), permalink: "https://x.com/i/web/status/" + id };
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

async function linkedinPublish(job, credentials) {
  const token = credentials.access_token || credentials.token;
  if (!token) throw Object.assign(new Error("LinkedIn OAuth access token is missing."), { status: 422 });
  if ((job.media || []).some(item => item?.url)) throw Object.assign(new Error("LinkedIn media upload is not enabled in this publishing stage; use a text-only post."), { status: 501 });
  const authorId = String(credentials.user_id || credentials.sub || job.external_account_id || "");
  if (!authorId) throw Object.assign(new Error("LinkedIn member ID is missing. Reconnect the account."), { status: 422 });
  const version = String(process.env.LINKEDIN_API_VERSION || "");
  if (!/^\d{6}$/.test(version)) throw Object.assign(new Error("Set LINKEDIN_API_VERSION to a currently supported YYYYMM API version before enabling LinkedIn publishing."), { status: 503 });
  const text = publicationText(job);
  if (!text) throw Object.assign(new Error("LinkedIn post text is required."), { status: 422 });
  const response = await fetch("https://api.linkedin.com/rest/posts", {
    method: "POST",
    headers: bearerHeaders(token, { "Content-Type": "application/json", "LinkedIn-Version": version, "X-Restli-Protocol-Version": "2.0.0" }),
    body: JSON.stringify({
      author: "urn:li:person:" + authorId,
      commentary: text.slice(0, 3000),
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false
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
      await new Promise(resolve => setTimeout(resolve, 2500));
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
  if (!mediaHostAllowed(new URL(media.url))) throw Object.assign(new Error("TikTok media URL host must be verified and allowlisted in AIVANTA_MEDIA_HOSTS."), { status: 422 });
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
    await new Promise(resolve => setTimeout(resolve, 2500));
  }
  if (status?.data?.status !== "PUBLISH_COMPLETE") throw Object.assign(new Error("TikTok accepted the video but processing is not confirmed yet. Reconcile the publish ID before retrying."), { status: 502 });
  const videoId = status.data?.publicaly_available_post_id || status.data?.video_id || publishId;
  const handle = String(job.account_handle || credentials.username || "").replace(/^@/, "");
  return { external_post_id: String(videoId), permalink: handle ? "https://www.tiktok.com/@" + handle + "/video/" + videoId : null };
}

async function deliver(job) {
  const credentials = await ensureFreshAccountCredentials(job);
  if (job.platform === "telegram") return telegramPublish(job, credentials);
  if (job.platform === "youtube") return youtubePublish(job, credentials);
  if (job.platform === "x") return xPublish(job, credentials);
  if (job.platform === "threads") return threadsPublish(job, credentials);
  if (job.platform === "linkedin") return linkedinPublish(job, credentials);
  if (job.platform === "facebook") return facebookPublish(job, credentials);
  if (job.platform === "instagram") return instagramPublish(job, credentials);
  if (job.platform === "tiktok") return tiktokPublish(job, credentials);
  throw Object.assign(new Error("Publishing adapter is not yet enabled for " + job.platform + "."), { status: 501 });
}

async function clientPolicy(job) {
  const [clientRows, postRows] = await Promise.all([
    rest("workspace_clients?id=eq." + encodeURIComponent(job.client_id) +
      "&select=id,status,approval_required&limit=1"),
    rest("marketing_posts?id=eq." + encodeURIComponent(job.post_id) +
      "&client_id=eq." + encodeURIComponent(job.client_id) +
      "&select=id,status,approval_status,approved_at&limit=1")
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
    approval_required: Boolean(client.approval_required),
    approval_status: post.approval_status,
    post_approved: post.approval_status === "approved"
  };
}

async function holdForApproval(job) {
  const now = new Date().toISOString();
  const filter = "id=eq." + encodeURIComponent(job.publication_id) +
    "&lease_token=eq." + encodeURIComponent(job.lease_token);
  await rest("marketing_publications?" + filter, {
    method: "PATCH",
    body: JSON.stringify({
      status: "awaiting_approval", lease_token: null, lease_expires_at: null,
      next_attempt_at: null, updated_at: now,
      last_error_code: "CLIENT_APPROVAL_REQUIRED",
      last_error_message: "Client switched to Copilot. Review and approve this post before publishing."
    }),
    prefer: "return=minimal"
  });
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
}

async function finish(job, result) {
  const now = new Date().toISOString();
  const published = result.outcome === "published";
  const state = published ? "published" : result.outcome === "ambiguous" ? "review_required" : "failed";
  const filter = "id=eq." + encodeURIComponent(job.publication_id) + "&lease_token=eq." + encodeURIComponent(job.lease_token);
  const patch = {
    status: state, lease_token: null, lease_expires_at: null, updated_at: now,
    last_error_code: published ? null : result.code,
    last_error_message: published ? null : result.message,
    ...(published ? { external_post_id: result.external_post_id, permalink: result.permalink, published_at: now } : {})
  };
  await rest("marketing_publications?" + filter, { method: "PATCH", body: JSON.stringify(patch), prefer: "return=minimal" });
  await rest("marketing_publication_attempts?publication_id=eq." + encodeURIComponent(job.publication_id) +
    "&attempt_number=eq." + encodeURIComponent(job.attempt_number), {
    method: "PATCH",
    body: JSON.stringify({
      outcome: published ? "published" : result.outcome,
      error_code: published ? null : result.code,
      error_message: published ? null : result.message,
      external_post_id: result.external_post_id || null,
      permalink: result.permalink || null,
      finished_at: now
    }),
    prefer: "return=minimal"
  });
  if (!published && /^PROVIDER_HTTP_(401|403)$/.test(result.code || "")) {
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
  await audit(null, "marketing.publication." + state, "marketing_publication", job.publication_id, {
    client_id: job.client_id, platform: job.platform, attempt: job.attempt_number
  });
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
        const requiresHold = policy.approval_required
          ? !policy.post_approved
          : !["approved", "not_required"].includes(policy.approval_status);
        if (requiresHold) {
          await holdForApproval(job);
          results.push({ publication_id: job.publication_id, status: "awaiting_approval", platform: job.platform });
          continue;
        }
        // Creative Studio references become fresh signed URLs only now, at delivery time.
        job.media = await resolveCreativeMediaForPublish(job.client_id, job.media);
        const delivery = await deliver(job);
        await finish(job, { outcome: "published", ...delivery });
        results.push({ publication_id: job.publication_id, status: "published", platform: job.platform });
      } catch (error) {
        const failure = errorResult(error);
        await finish(job, failure);
        results.push({ publication_id: job.publication_id, status: failure.outcome === "ambiguous" ? "review_required" : "failed", platform: job.platform, code: failure.code });
      }
    }
    return json(200, { processed: results.length, results });
  } catch (error) {
    console.error("Marketing publish worker failed:", error.message);
    return json(500, { error: "Publishing worker failed." });
  }
};

exports.config = { schedule: "* * * * *" };
