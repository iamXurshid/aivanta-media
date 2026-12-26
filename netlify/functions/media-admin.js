const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize, audit } = require("./_shared/aivanta");
const { deleteVideoObject } = require("./_shared/private-video-storage");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    let body;
    try { body = JSON.parse(event.body || "{}"); }
    catch { return json(400, { error: "Request body must be valid JSON." }); }

    if (body.action === "delete_non_rendered_videos") {
      const jobs = [];
      const pageSize = 100;
      for (let offset = 0; offset < 50000; offset += pageSize) {
        const page = await rest(
          `video_jobs?select=id,storage_path,status&or=(status.neq.rendered,status.is.null)&order=created_at.asc&limit=${pageSize}&offset=${offset}`
        );
        jobs.push(...(page || []));
        if (!page || page.length < pageSize) break;
      }
      for (const job of jobs) {
        if (job.storage_path) await deleteVideoObject(job.storage_path);
      }
      await rest("video_jobs?or=(status.neq.rendered,status.is.null)", {
        method: "DELETE",
        prefer: "return=minimal"
      });
      await audit(auth.user.id, "video.non_rendered_bulk_deleted", "video_job", null, {
        deleted_count: jobs.length,
        statuses_excluded: ["rendered"]
      });
      return json(200, { ok: true, deleted_count: jobs.length });
    }

    if (body.action === "delete_video") {
      const id = String(body.video_id || "");
      if (!UUID.test(id)) return json(400, { error: "A valid video id is required." });
      const jobs = await rest(`video_jobs?id=eq.${id}&select=id,article_id,storage_path,video_url&limit=1`);
      const job = jobs?.[0];
      if (!job) return json(404, { error: "Video record not found." });
      await deleteVideoObject(job.storage_path);
      await rest(`video_jobs?id=eq.${id}`, { method: "DELETE", prefer: "return=minimal" });
      await audit(auth.user.id, "video.deleted", "video_job", id, { article_id: job.article_id });
      return json(200, { ok: true, deleted: "video" });
    }

    if (body.action === "delete_article") {
      const id = String(body.article_id || "");
      if (!UUID.test(id)) return json(400, { error: "A valid article id is required." });
      const rows = await rest(`articles?id=eq.${id}&select=id,title&limit=1`);
      if (!rows?.length) return json(404, { error: "Article not found." });
      const jobs = await rest(`video_jobs?article_id=eq.${id}&select=id,storage_path`);
      for (const job of jobs || []) await deleteVideoObject(job.storage_path);
      // The schema cascades video_jobs and video_publications from articles.
      await rest(`articles?id=eq.${id}`, { method: "DELETE", prefer: "return=minimal" });
      await audit(auth.user.id, "article.deleted", "article", id, { title: rows[0].title, related_videos: jobs?.length || 0 });
      return json(200, { ok: true, deleted: "article", deleted_videos: jobs?.length || 0 });
    }

    return json(400, { error: "Unsupported media action." });
  } catch (error) {
    console.error("AIVANTA media-admin error:", error.message);
    return json(error.status && error.status < 500 ? error.status : 500, {
      error: error.status && error.status < 500 ? error.message : error.message || "Media action failed."
    });
  }
};

// Runtime context guard: blocks Supabase access unless AIVANTA_RUNTIME_CONTEXT
// and SUPABASE_URL match (production -> production project, previews -> test project).
exports.handler = withRuntimeGuard(exports.handler);
