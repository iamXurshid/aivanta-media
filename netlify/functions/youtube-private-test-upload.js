const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize, audit } = require("./_shared/aivanta");
const { encryptTokenValue, decryptTokenValue } = require("./_shared/token-value-crypto");

async function refreshYoutubeToken() {
  const rows = await rest("video_platform_tokens?platform=eq.youtube&select=refresh_token&limit=1");
  const refreshToken = rows?.[0]?.refresh_token ? decryptTokenValue(rows[0].refresh_token) : null;
  if (!refreshToken || !process.env.YOUTUBE_CLIENT_ID || !process.env.YOUTUBE_CLIENT_SECRET) {
    throw new Error("YouTube is not connected or server OAuth credentials are missing.");
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.YOUTUBE_CLIENT_ID,
      client_secret: process.env.YOUTUBE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    }),
    signal: AbortSignal.timeout(20000)
  });
  const token = await response.json().catch(() => ({}));
  if (!response.ok || !token.access_token) {
    throw new Error("Google could not refresh the YouTube connection. Reconnect YouTube in Admin.");
  }
  await rest("video_platform_tokens?platform=eq.youtube", {
    method: "PATCH",
    body: JSON.stringify({
      access_token: encryptTokenValue(token.access_token),
      expires_at: new Date(Date.now() + (token.expires_in || 3600) * 1000).toISOString(),
      updated_at: new Date().toISOString()
    })
  });
  return token.access_token;
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    const body = JSON.parse(event.body || "{}");
    const jobId = String(body.video_job_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(jobId)) return json(400, { error: "A valid video job ID is required." });

    const jobs = await rest(
      `video_jobs?id=eq.${encodeURIComponent(jobId)}&status=eq.rendered&select=id,video_url,script,articles(title,excerpt)&limit=1`
    );
    const job = jobs?.[0];
    if (!job?.video_url) return json(404, { error: "Rendered video was not found." });

    const source = new URL(job.video_url);
    const supabase = new URL(process.env.SUPABASE_URL);
    if (source.protocol !== "https:" || source.hostname !== supabase.hostname ||
        !source.pathname.includes("/storage/v1/object/")) {
      return json(400, { error: "The video URL is not a trusted AIVANTA Supabase Storage URL." });
    }

    const fileResponse = await fetch(source, { signal: AbortSignal.timeout(25000) });
    if (!fileResponse.ok) throw new Error(`Could not download MP4 from storage (HTTP ${fileResponse.status}).`);
    const declaredSize = Number(fileResponse.headers.get("content-length") || 0);
    const maxBytes = 64 * 1024 * 1024;
    if (declaredSize > maxBytes) return json(413, { error: "This private test uploader supports MP4 files up to 64 MB." });
    const videoBytes = Buffer.from(await fileResponse.arrayBuffer());
    if (!videoBytes.length || videoBytes.length > maxBytes) {
      return json(413, { error: "The MP4 is empty or larger than the 64 MB private-test limit." });
    }

    const token = await refreshYoutubeToken();
    const article = Array.isArray(job.articles) ? job.articles[0] : job.articles;
    const script = job.script || {};
    const title = String(script.title || article?.title || "AIVANTA private test").slice(0, 100);
    const description = String(script.caption || article?.excerpt || "AIVANTA private upload test.").slice(0, 4500);
    const metadata = {
      snippet: { title, description, tags: ["AIVANTA", "Private Test"], categoryId: "28" },
      status: { privacyStatus: "private", selfDeclaredMadeForKids: false }
    };

    const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": "video/mp4",
        "X-Upload-Content-Length": String(videoBytes.length)
      },
      body: JSON.stringify(metadata),
      signal: AbortSignal.timeout(20000)
    });
    if (!init.ok) throw new Error(`YouTube upload initialization failed (HTTP ${init.status}): ${(await init.text()).slice(0, 500)}`);
    const uploadUrl = init.headers.get("location");
    if (!uploadUrl) throw new Error("YouTube did not return a resumable upload URL.");

    const uploaded = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Length": String(videoBytes.length) },
      body: videoBytes,
      signal: AbortSignal.timeout(55000)
    });
    const result = await uploaded.json().catch(() => ({}));
    if (!uploaded.ok || !result.id) {
      throw new Error(`YouTube private upload failed (HTTP ${uploaded.status}): ${JSON.stringify(result).slice(0, 600)}`);
    }

    const permalink = `https://www.youtube.com/watch?v=${result.id}`;
    await audit(auth.user.id, "youtube.private_test.uploaded", "video_job", job.id, {
      youtube_video_id: result.id,
      privacy_status: "private",
      bytes: videoBytes.length
    });
    return json(200, { ok: true, video_id: result.id, permalink, privacy_status: "private" });
  } catch (error) {
    console.error("YouTube private test upload failed:", error.message);
    return json(error.status && error.status < 500 ? error.status : 500, {
      error: error.status && error.status < 500 ? error.message : "Private YouTube test upload failed. Check Netlify function logs."
    });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
