const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize, audit } = require("./_shared/aivanta");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PLATFORMS = new Set(["youtube", "instagram", "tiktok"]);
const KEY = (jobId, platform) => jobId + ":" + platform;

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (!["GET", "POST"].includes(event.httpMethod)) return json(405, { error: "Method not allowed." });

  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    const user = auth.user;

    if (event.httpMethod === "GET") {
      const claims = await rest("social_publish_claims?status=in.(claimed,review_required)&select=idempotency_key,job_id,platform,status,external_id,permalink,error_message,claimed_at,updated_at&order=claimed_at.desc&limit=100");
      if (!claims?.length) return json(200, { items: [] });

      const jobIds = [...new Set(claims.map((row) => row.job_id).filter((id) => UUID.test(id)))];
      if (!jobIds.length) return json(200, { items: claims.map((claim) => ({ ...claim, title: "Unknown video job" })) });

      const inFilter = "(" + jobIds.join(",") + ")";
      const jobs = await rest("video_jobs?id=in." + encodeURIComponent(inFilter) + "&select=id,article_id,status,video_url");
      const articleIds = [...new Set((jobs || []).map((job) => job.article_id).filter((id) => UUID.test(id)))];
      const articles = articleIds.length
        ? await rest("articles?id=in." + encodeURIComponent("(" + articleIds.join(",") + ")") + "&select=id,title,slug")
        : [];
      const jobById = new Map((jobs || []).map((job) => [job.id, job]));
      const articleById = new Map((articles || []).map((article) => [article.id, article]));

      const items = claims.map((claim) => {
        const job = jobById.get(claim.job_id);
        const article = job ? articleById.get(job.article_id) : null;
        return {
          ...claim,
          job_status: job?.status || null,
          video_url: job?.video_url || null,
          title: article?.title || "Article title unavailable",
          article_slug: article?.slug || null,
          is_stale: Date.now() - Date.parse(claim.claimed_at) >= 15 * 60 * 1000
        };
      });
      return json(200, { items });
    }

    let body;
    try { body = JSON.parse(event.body || "{}"); }
    catch { return json(400, { error: "Request body must be valid JSON." }); }

    const jobId = String(body.job_id || "");
    const platform = String(body.platform || "");
    if (!UUID.test(jobId) || !PLATFORMS.has(platform)) {
      return json(400, { error: "A valid video job and platform are required." });
    }
    const idempotencyKey = KEY(jobId, platform);
    const claims = await rest("social_publish_claims?idempotency_key=eq." + encodeURIComponent(idempotencyKey) + "&select=idempotency_key,status,claimed_at&limit=1");
    const claim = claims?.[0];
    if (!claim) return json(404, { error: "Publication claim not found. Refresh the review queue." });

    if (body.action === "mark_published") {
      if (!["claimed", "review_required"].includes(claim.status)) {
        return json(409, { error: "Only an unresolved publication can be reconciled." });
      }
      const externalId = String(body.external_id || "").trim().slice(0, 300);
      const permalink = String(body.permalink || "").trim().slice(0, 1000);
      if (!externalId && !permalink) return json(400, { error: "Enter a platform post ID or permalink to confirm publication." });
      if (permalink && !/^https:\/\//i.test(permalink)) return json(400, { error: "Permalink must be an HTTPS URL." });

      const now = new Date().toISOString();
      await rest("social_publish_claims?idempotency_key=eq." + encodeURIComponent(idempotencyKey), {
        method: "PATCH",
        body: JSON.stringify({ status: "published", external_id: externalId || null, permalink: permalink || null, error_message: null, completed_at: now, updated_at: now })
      });
      await rest("video_publications?job_id=eq." + encodeURIComponent(jobId) + "&platform=eq." + platform, {
        method: "PATCH",
        body: JSON.stringify({ status: "published", external_id: externalId || null, permalink: permalink || null, error: null, published_at: now, updated_at: now })
      });
      const publications = await rest("video_publications?job_id=eq." + encodeURIComponent(jobId) + "&select=platform,status");
      const complete = publications?.length > 0 && publications.every((row) => row.status === "published");
      await rest("video_jobs?id=eq." + encodeURIComponent(jobId), {
        method: "PATCH",
        body: JSON.stringify({ status: complete ? "published" : "partial_failed", published_at: complete ? now : null, updated_at: now })
      });
      await audit(user.id, "social_publication.reconciled_published", "video_job", jobId, { platform, external_id: externalId || null, permalink: permalink || null });
      return json(200, { ok: true, message: "Publication marked as confirmed." });
    }

    if (body.action === "release_for_retry") {
      if (body.confirm_no_post !== true) return json(400, { error: "Explicit confirmation that no post exists is required." });
      if (!["claimed", "review_required"].includes(claim.status)) return json(409, { error: "This publication is not awaiting review." });
      const age = Date.now() - Date.parse(claim.claimed_at);
      if (!Number.isFinite(age) || age < 15 * 60 * 1000) {
        return json(409, { error: "This claim is less than 15 minutes old. Wait for the platform operation to settle before retrying." });
      }
      await rest("social_publish_claims?idempotency_key=eq." + encodeURIComponent(idempotencyKey), { method: "DELETE", prefer: "return=minimal" });
      const now = new Date().toISOString();
      await rest("video_publications?job_id=eq." + encodeURIComponent(jobId) + "&platform=eq." + platform, {
        method: "PATCH",
        body: JSON.stringify({ status: "failed", error: "Manually released after administrator confirmed no post exists.", updated_at: now })
      });
      await rest("video_jobs?id=eq." + encodeURIComponent(jobId), {
        method: "PATCH",
        body: JSON.stringify({ status: "partial_failed", published_at: null, updated_at: now })
      });
      await audit(user.id, "social_publication.retry_released", "video_job", jobId, { platform, claim_age_minutes: Math.floor(age / 60000), administrator_confirmed_no_post: true });
      return json(200, { ok: true, message: "Claim released. The scheduled publisher may attempt this platform again." });
    }

    return json(400, { error: "Unsupported action." });
  } catch (error) {
    console.error("AIVANTA social review error:", error.message);
    return json(error.status && error.status < 500 ? error.status : 500, {
      error: error.status && error.status < 500 ? error.message : "Social review request failed. Confirm the social idempotency migration is applied."
    });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
