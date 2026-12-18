// Product sitemap: public Marketing OS product routes only.
exports.handler = async function(event) {
  const host = event.headers?.host || event.headers?.Host || "";
  if (!host || !/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) {
    return { statusCode: 400, body: "Invalid host" };
  }
  const origin = "https://" + host;
  const routes = [
    "/", "/brand-strategy.html", "/brand-os.html", "/creative-studio.html",
    "/marketing-connections.html", "/marketing-studio.html"
  ];
  const urls = routes.map(path => "<url><loc>" + origin + path + "</loc></url>").join("");
  const xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" +
    "<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">" +
    urls + "</urlset>";
  return {
    statusCode: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff"
    },
    body: xml
  };
};
