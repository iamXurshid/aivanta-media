const { json, rest, authorize } = require("./_shared/aivanta");

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return json(200, { ok: true });
  if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed." });

  try {
    const auth = await authorize(event);
    if (auth.error) return auth.error;
    const videos = await rest(
      "video_jobs?select=id,article_id,status,video_url,storage_path,error,attempts,created_at,updated_at,rendered_at,published_at,articles(title,slug,category,status,published_at),video_publications(platform,status,permalink,error)&order=created_at.desc&limit=1000"
    );
    return json(200, { videos: videos || [] });
  } catch (error) {
    console.error("AIVANTA Video Library error:", error.message);
    return json(error.status && error.status < 500 ? error.status : 500, {
      error: error.status && error.status < 500 ? error.message : "Video Library request failed."
    });
  }
};
