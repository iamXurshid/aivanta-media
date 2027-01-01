const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authorize } = require("./_shared/aivanta");
const { createSignedVideoUrlForJob, mapWithConcurrency } = require("./_shared/private-video-storage");
const { withObservability, logger, errorFields } = require("./_shared/observability");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });

  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    const videos = [];
    const pageSize = 100;
    for (let offset = 0; offset < 50000; offset += pageSize) {
      const page = await rest(
        `video_jobs?select=id,article_id,status,video_url,storage_path,error,attempts,created_at,updated_at,rendered_at,published_at,articles(title,slug,category,status,published_at),video_publications(platform,status,permalink,error)&order=created_at.desc&limit=${pageSize}&offset=${offset}`
      );
      videos.push(...(page || []));
      if (!page || page.length < pageSize) break;
    }

    // Supabase signing is an outbound request per rendered object. Keep the fan-out
    // bounded so a large library cannot create thousands of concurrent requests.
    const responseVideos = await mapWithConcurrency(videos, 8, async (video) => {
      // Never pass through a persisted public URL. The browser receives only a
      // short-lived, server-created signed URL for rendered videos.
      let videoUrl = null;
      let videoUrlError = null;
      if (video.status === "rendered" && (video.storage_path || video.video_url)) {
        try {
          // The browser receives only a short-lived URL after admin authorization.
          videoUrl = await createSignedVideoUrlForJob(video, 300);
        } catch (error) {
          videoUrl = null;
          videoUrlError = "A temporary video link could not be created. Refresh and try again.";
          console.error("AIVANTA signed video URL failed:", error.message);
          logger.category("storage_failure", "storage.signed_url_failed", { ...errorFields(error), bucket: "aivanta-videos" }, "warn");
        }
      }
      const { storage_path, ...safeVideo } = video;
      return { ...safeVideo, video_url: videoUrl, video_url_error: videoUrlError };
    });
    return json(200, { videos: responseVideos });
  } catch (error) {
    console.error("AIVANTA Video Library error:", error.message);
    logger.category("runtime_error", "videos.request_failed", errorFields(error), error.status && error.status < 500 ? "warn" : "error");
    return json(error.status && error.status < 500 ? error.status : 500, {
      error: error.status && error.status < 500 ? error.message : "Video Library request failed."
    });
  }
};

exports.handler = withObservability("videos", withRuntimeGuard(exports.handler));
