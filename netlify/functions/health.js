const json = (statusCode, body) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  },
  body: JSON.stringify(body)
});

exports.handler = async (event) => {
  if (event.httpMethod !== "GET") {
    return {
      ...json(405, { ok: false, error: "method_not_allowed" }),
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Allow": "GET",
        "X-Content-Type-Options": "nosniff"
      }
    };
  }

  return json(200, {
    ok: true,
    service: "aivanta-core",
    version: "0.1.0",
    status: "operational",
    timestamp: new Date().toISOString(),
    modules: {
      newsroom: "existing",
      aiStudio: "planned",
      distribution: "existing_pipeline_in_progress",
      earn: "foundation_pending",
      analytics: "existing",
      trust: "existing_moderation"
    }
  });
};
