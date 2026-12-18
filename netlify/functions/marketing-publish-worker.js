"use strict";

const { json, rest, decryptCredentialBundle, audit } = require("./_shared/aivanta");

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

async function deliver(job) {
  let credentials;
  try { credentials = decryptCredentialBundle(job.credentials_ciphertext); }
  catch { throw Object.assign(new Error("Stored credentials could not be decrypted. Check the server encryption key and reconnect the account if needed."), { status: 422 }); }
  if (job.platform === "telegram") return telegramPublish(job, credentials);
  if (job.platform === "youtube") return youtubePublish(job, credentials);
  throw Object.assign(new Error("Publishing adapter is not yet enabled for " + job.platform + "."), { status: 501 });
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
